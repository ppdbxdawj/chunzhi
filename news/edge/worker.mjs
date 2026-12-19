// Cloudflare Worker + R2 Transactional Zero-Deploy Data Plane for Chunzhi (春至).
// Separates mutable Data Plane (*.json, *.xml, *.ics in R2) from low-frequency UI Plane (HTML/CSS/JS).
// Atomic transactional commits:
//   1. Immutable content-addressed blobs (blobs/sha256/<sha256>)
//   2. Complete immutable version manifests (manifests/<version>.json)
//   3. Single atomic pointer switch via R2 conditional put onlyIf CAS (current.json)
// Zero hardcoded secrets: requires env.CHUNZHI_PUBLISH_TOKEN via `wrangler secret put CHUNZHI_PUBLISH_TOKEN`.
// Rollback is disabled by default; requires env.CHUNZHI_ALLOW_ROLLBACK=1 and explicit target version.

import {
  DATA_ARTIFACTS,
  MAX_ARTIFACT_BYTES,
  MAX_BATCH_BODY_BYTES,
  MAX_BATCH_ITEMS,
  MAX_ROLLBACK_BODY_BYTES,
  isAllowedArtifact,
  isAllowedUploadContentType,
  isImmutableMusicPublicArtifact,
  isJsonContentType,
  isMusicPublicArtifact,
  isMusicSnapshotArtifact,
  resolveArtifactFromPath,
  validateArtifact,
} from '../../infra/edge/artifacts.mjs'
import {
  BLOB_PREFIX,
  CURRENT_POINTER_KEY,
  MANIFEST_PREFIX,
  commitRollback,
  commitTransaction,
  detectLegacyKeys,
  listVersions,
  readArtifactFromStore,
  readCurrentPointer,
  readVersionManifest,
} from '../../infra/edge/store.mjs'

export {
  BLOB_PREFIX,
  CURRENT_POINTER_KEY,
  DATA_ARTIFACTS,
  MANIFEST_PREFIX,
  MAX_ARTIFACT_BYTES,
  MAX_BATCH_BODY_BYTES,
  MAX_BATCH_ITEMS,
  isAllowedArtifact,
  isImmutableMusicPublicArtifact,
  isMusicPublicArtifact,
  isMusicSnapshotArtifact,
  validateArtifact,
}

const DEFAULT_UPSTREAM = 'https://ppdbxdawj.github.io/chunzhi'

function isRollbackEnabled(env) {
  const v = String(env?.CHUNZHI_ALLOW_ROLLBACK ?? '').trim().toLowerCase()
  return v === '1' || v === 'true'
}

async function verifyBearerToken(authHeader, secret) {
  if (typeof secret !== 'string' || secret.length < 16) return { configured: false, valid: false }
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return { configured: true, valid: false }
  const candidate = authHeader.slice(7).trim()
  if (!candidate) return { configured: true, valid: false }
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(candidate)),
    crypto.subtle.digest('SHA-256', enc.encode(secret)),
  ])
  const va = new Uint8Array(a)
  const vb = new Uint8Array(b)
  let diff = va.length ^ vb.length
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i]
  return { configured: true, valid: diff === 0 }
}

function corsHeaders(request, env, isControl = false) {
  const origin = request.headers.get('Origin') || ''
  const allowed = new Set(['https://ppdbxdawj.github.io'])
  if (env?.ALLOWED_ORIGIN) {
    for (const o of String(env.ALLOWED_ORIGIN).split(',').map((s) => s.trim()).filter(Boolean)) allowed.add(o)
  }
  const headers = {
    'X-Content-Type-Options': 'nosniff',
  }
  if (!isControl) {
    if (origin && (allowed.has(origin) || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin))) {
      headers['Access-Control-Allow-Origin'] = origin
      headers['Vary'] = 'Origin'
    } else if (!origin) {
      headers['Access-Control-Allow-Origin'] = 'https://ppdbxdawj.github.io'
      headers['Vary'] = 'Origin'
    }
    headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS'
    headers['Access-Control-Expose-Headers'] =
      'ETag, X-Chunzhi-Layer, X-Chunzhi-Stamp, X-Chunzhi-Sha256, X-Chunzhi-Version, X-Chunzhi-Generation'
  } else if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Methods'] = 'GET, HEAD, PUT, POST, OPTIONS'
    headers['Access-Control-Allow-Headers'] =
      'Authorization, Content-Type, If-Match, X-Chunzhi-Expected-Version, X-Chunzhi-Expected-Generation, X-Chunzhi-Expected-Current-Etag'
    headers['Vary'] = 'Origin'
  }
  return headers
}

function jsonResponse(status, body, extraHeaders = {}, method = 'GET') {
  return new Response(method === 'HEAD' ? null : JSON.stringify(body) + '\n', {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  })
}

async function readBoundedText(request, maxBytes) {
  const clHeader = request.headers.get('Content-Length')
  if (clHeader != null && clHeader !== '') {
    const declared = Number(clHeader)
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: '请求体过大' }
    }
  }
  const buf = await request.arrayBuffer()
  if (buf.byteLength > maxBytes) {
    return { ok: false, status: 413, error: '请求体过大' }
  }
  return { ok: true, text: new TextDecoder().decode(buf), bytes: buf.byteLength }
}

async function requireControlAuth(request, env, baseHeaders, { useRollbackToken = false } = {}) {
  if (!env?.DATA_BUCKET) {
    return jsonResponse(503, { ok: false, error: '未绑定 R2 存储桶 DATA_BUCKET' }, baseHeaders, request.method)
  }
  const secret =
    useRollbackToken && typeof env?.CHUNZHI_ROLLBACK_TOKEN === 'string' && env.CHUNZHI_ROLLBACK_TOKEN.length >= 16
      ? env.CHUNZHI_ROLLBACK_TOKEN
      : env?.CHUNZHI_PUBLISH_TOKEN
  const auth = await verifyBearerToken(request.headers.get('Authorization'), secret)
  if (!auth.configured) {
    return jsonResponse(503, { ok: false, error: '服务端未配置 CHUNZHI_PUBLISH_TOKEN 密钥' }, baseHeaders, request.method)
  }
  if (!auth.valid) {
    return jsonResponse(
      401,
      { ok: false, error: '发布鉴权失败' },
      { ...baseHeaders, 'WWW-Authenticate': 'Bearer' },
      request.method,
    )
  }
  return null
}

async function handleControlRead(request, env, url) {
  const baseHeaders = corsHeaders(request, env, true)
  const authErr = await requireControlAuth(request, env, baseHeaders)
  if (authErr) return authErr

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { ok: false, error: '仅支持 GET / HEAD' }, baseHeaders, request.method)
  }

  if (url.pathname === '/_edge/current') {
    try {
      const [current, hasLegacyKeys] = await Promise.all([
        readCurrentPointer(env.DATA_BUCKET),
        detectLegacyKeys(env.DATA_BUCKET),
      ])
      return jsonResponse(
        200,
        {
          ok: true,
          hasCurrent: current.hasCurrent,
          hasLegacyKeys,
          version: current.version,
          generation: current.generation,
          currentEtag: current.currentEtag || (current.hasCurrent ? '' : 'none'),
          manifestKey: current.pointer?.manifestKey || null,
          manifestSha256: current.pointer?.manifestSha256 || null,
          publishedAt: current.pointer?.publishedAt || null,
          kind: current.pointer?.kind || null,
          parentVersion: current.pointer?.parentVersion || null,
          rollbackFrom: current.pointer?.rollbackFrom || null,
          rollbackTarget: current.pointer?.rollbackTarget || null,
          rollbackArtifacts: current.pointer?.rollbackArtifacts || null,
          artifacts: current.artifacts,
        },
        baseHeaders,
        request.method,
      )
    } catch (e) {
      return jsonResponse(500, { ok: false, error: e.message || '读取 current 指针失败' }, baseHeaders, request.method)
    }
  }

  if (url.pathname === '/_edge/versions') {
    try {
      const limit = url.searchParams.get('limit') || '50'
      const listed = await listVersions(env.DATA_BUCKET, { limit })
      return jsonResponse(200, listed, baseHeaders, request.method)
    } catch (e) {
      return jsonResponse(500, { ok: false, error: e.message || '查询版本列表失败' }, baseHeaders, request.method)
    }
  }

  if (url.pathname.startsWith('/_edge/versions/')) {
    let version
    try {
      version = decodeURIComponent(url.pathname.slice('/_edge/versions/'.length))
    } catch {
      return jsonResponse(400, { ok: false, error: '非法版本路径编码' }, baseHeaders, request.method)
    }
    const verifyBlobs = url.searchParams.get('verify') === '1'
    const [current, loaded] = await Promise.all([
      readCurrentPointer(env.DATA_BUCKET).catch(() => ({ version: null })),
      readVersionManifest(env.DATA_BUCKET, version, { verifyBlobs }),
    ])
    if (!loaded.ok) {
      return jsonResponse(loaded.status, { ok: false, error: loaded.error, version }, baseHeaders, request.method)
    }
    return jsonResponse(
      200,
      {
        ok: true,
        version: loaded.version,
        manifestKey: loaded.manifestKey,
        manifestSha256: loaded.manifestSha256,
        isCurrent: current.version === loaded.version,
        manifest: loaded.manifest,
        ...(loaded.verification ? { verification: loaded.verification } : {}),
      },
      baseHeaders,
      request.method,
    )
  }

  return jsonResponse(404, { ok: false, error: '未知控制面路径' }, baseHeaders, request.method)
}

async function handlePublish(request, env, url) {
  const baseHeaders = corsHeaders(request, env, true)
  const authErr = await requireControlAuth(request, env, baseHeaders)
  if (authErr) return authErr

  const force = url.searchParams.get('force') === '1'

  if (request.method === 'PUT' && url.pathname.startsWith('/_edge/publish/')) {
    let name
    try {
      name = decodeURIComponent(url.pathname.slice('/_edge/publish/'.length))
    } catch {
      return jsonResponse(400, { ok: false, error: '非法路径编码' }, baseHeaders)
    }
    if (!isAllowedArtifact(name)) {
      return jsonResponse(422, { ok: false, name, error: '不允许发布的文件名: ' + name }, baseHeaders)
    }
    const ctHeader = request.headers.get('Content-Type') || ''
    if (!isAllowedUploadContentType(name, ctHeader, { allowTextPlain: true, required: false })) {
      return jsonResponse(415, { ok: false, name, error: `不支持的 Content-Type: ${ctHeader}` }, baseHeaders)
    }
    const raw = await readBoundedText(request, MAX_ARTIFACT_BYTES)
    if (!raw.ok) {
      return jsonResponse(raw.status, { ok: false, name, error: raw.error }, baseHeaders)
    }

    const genHeader = request.headers.get('X-Chunzhi-Expected-Generation')
    const expectedGeneration = genHeader != null && genHeader !== '' ? Number(genHeader) : null
    if (expectedGeneration != null && (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0)) {
      return jsonResponse(400, { ok: false, name, error: 'X-Chunzhi-Expected-Generation 必须为非负整数' }, baseHeaders)
    }

    const commit = await commitTransaction(env.DATA_BUCKET, {
      items: [
        {
          name,
          body: raw.text,
          ifMatch: request.headers.get('If-Match') || '',
          contentType: ctHeader,
        },
      ],
      force,
      expectedVersion: request.headers.get('X-Chunzhi-Expected-Version') || null,
      expectedGeneration,
      expectedCurrentEtag: request.headers.get('X-Chunzhi-Expected-Current-Etag') || '',
      allowTextPlainContentType: true,
    })

    if (!commit.ok) {
      return jsonResponse(commit.status || 500, commit, baseHeaders)
    }
    const single = commit.results[0]
    return jsonResponse(
      200,
      {
        ...single,
        version: commit.version,
        generation: commit.generation,
        manifestKey: commit.manifestKey,
        manifestSha256: commit.manifestSha256,
        currentEtag: commit.currentEtag,
      },
      baseHeaders,
    )
  }

  if (request.method === 'POST' && url.pathname === '/_edge/publish') {
    const ctHeader = request.headers.get('Content-Type') || ''
    if (!isJsonContentType(ctHeader)) {
      return jsonResponse(415, { ok: false, error: 'POST /_edge/publish 要求 Content-Type: application/json' }, baseHeaders)
    }
    const raw = await readBoundedText(request, MAX_BATCH_BODY_BYTES)
    if (!raw.ok) {
      return jsonResponse(raw.status, { ok: false, error: raw.error }, baseHeaders)
    }
    let payload
    try {
      payload = JSON.parse(raw.text)
    } catch {
      return jsonResponse(400, { ok: false, error: '请求体必须是合法 JSON' }, baseHeaders)
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return jsonResponse(400, { ok: false, error: '请求体必须为 JSON 对象' }, baseHeaders)
    }

    const commit = await commitTransaction(env.DATA_BUCKET, {
      items: payload.items,
      preconditions: payload.preconditions ?? [],
      force,
      expectedVersion: payload.expectedVersion ?? null,
      expectedGeneration: payload.expectedGeneration ?? null,
      expectedCurrentEtag: payload.expectedCurrentEtag || '',
      allowTextPlainContentType: false,
    })
    return jsonResponse(commit.status || (commit.ok ? 200 : 500), commit, baseHeaders)
  }

  return jsonResponse(405, { ok: false, error: '不支持的发布路径或方法' }, baseHeaders)
}

async function handleRollback(request, env) {
  const baseHeaders = corsHeaders(request, env, true)
  if (request.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: '回滚接口仅支持 POST' }, baseHeaders)
  }
  if (!isRollbackEnabled(env)) {
    return jsonResponse(
      403,
      {
        ok: false,
        code: 'ROLLBACK_DISABLED',
        error: '服务端默认禁止回滚（需显式开启环境变量 CHUNZHI_ALLOW_ROLLBACK=1 并指定目标版本）',
      },
      baseHeaders,
    )
  }
  const authErr = await requireControlAuth(request, env, baseHeaders, { useRollbackToken: true })
  if (authErr) return authErr

  const ctHeader = request.headers.get('Content-Type') || ''
  if (!isJsonContentType(ctHeader)) {
    return jsonResponse(415, { ok: false, error: 'POST /_edge/rollback 要求 Content-Type: application/json' }, baseHeaders)
  }
  const raw = await readBoundedText(request, MAX_ROLLBACK_BODY_BYTES)
  if (!raw.ok) {
    return jsonResponse(raw.status, { ok: false, error: raw.error }, baseHeaders)
  }
  let payload
  try {
    payload = JSON.parse(raw.text)
  } catch {
    return jsonResponse(400, { ok: false, error: '请求体必须是合法 JSON' }, baseHeaders)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse(400, { ok: false, error: '请求体必须为 JSON 对象' }, baseHeaders)
  }

  const res = await commitRollback(env.DATA_BUCKET, {
    targetVersion: payload.targetVersion || '',
    expectedCurrentVersion: payload.expectedCurrentVersion || '',
    expectedGeneration: payload.expectedGeneration ?? null,
    expectedCurrentEtag: payload.expectedCurrentEtag || '',
    confirm: payload.confirm || '',
    reason: payload.reason || '',
    artifacts: payload.artifacts ?? null,
  })
  return jsonResponse(res.status || (res.ok ? 200 : 500), res, baseHeaders)
}

async function proxyUpstream(request, env, url, extraHeaders = {}) {
  if (env?.ASSETS?.fetch) {
    const assetRes = await env.ASSETS.fetch(request)
    if (assetRes.status !== 404) {
      const h = new Headers(assetRes.headers)
      for (const [k, v] of Object.entries(extraHeaders)) h.set(k, v)
      h.set('X-Chunzhi-Layer', 'assets')
      return new Response(request.method === 'HEAD' ? null : assetRes.body, {
        status: assetRes.status,
        headers: h,
      })
    }
  }
  const base = String(env?.UPSTREAM_ORIGIN || DEFAULT_UPSTREAM).replace(/\/$/, '')
  const upstreamPath = url.pathname.startsWith('/chunzhi/')
    ? url.pathname.slice('/chunzhi'.length)
    : url.pathname
  const upstreamUrl = base + (upstreamPath.startsWith('/') ? upstreamPath : '/' + upstreamPath) + url.search
  const fetchImpl = env?.UPSTREAM_FETCH || fetch
  const res = await fetchImpl(upstreamUrl, {
    method: request.method === 'HEAD' ? 'HEAD' : 'GET',
    headers: { Accept: request.headers.get('Accept') || '*/*' },
    redirect: 'follow',
  })
  const h = new Headers(res.headers)
  for (const [k, v] of Object.entries(extraHeaders)) h.set(k, v)
  h.set('X-Chunzhi-Layer', 'upstream')
  return new Response(request.method === 'HEAD' ? null : res.body, {
    status: res.status,
    headers: h,
  })
}

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url)
    let decodedPath = ''
    try {
      decodedPath = decodeURIComponent(url.pathname)
    } catch {
      return jsonResponse(400, { ok: false, error: '非法 URL 路径编码' })
    }
    if (decodedPath.includes('..') || decodedPath.includes('\\') || url.pathname.includes('..') || decodedPath.includes('\0')) {
      return jsonResponse(400, { ok: false, error: '禁止路径穿越' })
    }

    const isPublishRoute = url.pathname === '/_edge/publish' || url.pathname.startsWith('/_edge/publish/')
    const isRollbackRoute = url.pathname === '/_edge/rollback'
    const isControlReadRoute =
      url.pathname === '/_edge/current' ||
      url.pathname === '/_edge/versions' ||
      url.pathname.startsWith('/_edge/versions/')
    const isControlRoute = isPublishRoute || isRollbackRoute || isControlReadRoute

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env, isControlRoute) })
    }

    if (url.pathname === '/_edge/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      let currentVersion = null
      let currentGeneration = 0
      if (env?.DATA_BUCKET) {
        try {
          const cur = await readCurrentPointer(env.DATA_BUCKET)
          currentVersion = cur.version
          currentGeneration = cur.generation
        } catch {
          // Keep health endpoint available even if pointer inspection encounters an error.
        }
      }
      return jsonResponse(
        200,
        {
          ok: true,
          service: 'chunzhi-data-plane',
          transactional: true,
          bucketBound: Boolean(env?.DATA_BUCKET),
          tokenConfigured: Boolean(
            typeof env?.CHUNZHI_PUBLISH_TOKEN === 'string' && env.CHUNZHI_PUBLISH_TOKEN.length >= 16,
          ),
          rollbackEnabled: isRollbackEnabled(env),
          currentVersion,
          currentGeneration,
          artifacts: Object.keys(DATA_ARTIFACTS),
        },
        corsHeaders(request, env, false),
        request.method,
      )
    }

    if (isPublishRoute) {
      return handlePublish(request, env, url)
    }
    if (isRollbackRoute) {
      return handleRollback(request, env)
    }
    if (isControlReadRoute) {
      return handleControlRead(request, env, url)
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(405, { ok: false, error: 'Method Not Allowed' }, corsHeaders(request, env, false))
    }

    if (url.pathname === '/news' || url.pathname === '/chunzhi/news') {
      return Response.redirect(new URL(url.pathname + '/' + url.search, url).href, 301)
    }

    const artifact = resolveArtifactFromPath(url.pathname)
    const readHeaders = corsHeaders(request, env, false)
    const requestedVersion = url.searchParams.get('version') || ''

    if (artifact) {
      if (requestedVersion && !env?.DATA_BUCKET) {
        return jsonResponse(503, { ok: false, error: '未绑定 R2 存储桶 DATA_BUCKET，无法读取历史版本' }, readHeaders, request.method)
      }
      if (env?.DATA_BUCKET) {
        let result
        try {
          result = await readArtifactFromStore(env.DATA_BUCKET, {
            name: artifact,
            version: requestedVersion,
            method: request.method,
            ifNoneMatch: request.headers.get('If-None-Match') || '',
          })
        } catch (e) {
          return jsonResponse(500, { ok: false, error: e.message || 'R2 读取异常' }, readHeaders, request.method)
        }
        if (result.found) {
          return new Response(result.body, {
            status: result.status,
            headers: {
              ...readHeaders,
              ...result.headers,
            },
          })
        }
        if (result.explicitVersion) {
          return jsonResponse(
            result.status || 404,
            { ok: false, error: result.error || '指定版本不存在', name: artifact, version: requestedVersion },
            readHeaders,
            request.method,
          )
        }
      }
    }

    return proxyUpstream(request, env, url, readHeaders)
  },
}

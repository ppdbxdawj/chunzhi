// Cloudflare Worker + R2 Zero-Deploy Data Plane for Chunzhi (春至).
// Separates mutable hourly Data Plane (*.json, *.xml, *.ics in R2) from low-frequency UI Plane (HTML/CSS/JS).
// Zero hardcoded secrets: requires env.CHUNZHI_PUBLISH_TOKEN via `wrangler secret put CHUNZHI_PUBLISH_TOKEN`.

import { validate, stamp as formatStamp } from '../core.js'
import { validateChannel } from '../channels.js'
import { assertScenes } from '../discovery.js'
import { parseCheck } from '../reader.js'
import { validateSources, validStamp } from '../sources.js'
import { validateSiteConfig } from '../site-config.js'
import { validateSample } from '../weibo.js'

const DEFAULT_UPSTREAM = 'https://ppdbxdawj.github.io/chunzhi'
const MAX_BODY_BYTES = 2 * 1024 * 1024

export const DATA_ARTIFACTS = {
  'feed.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'checks.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'events.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'archive.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'moments.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'sources.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'issues.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'site-config.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'weibo-sample.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'rss.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'daily.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'weekly.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'monthly.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'calendar.ics': { type: 'text/calendar; charset=utf-8', kind: 'ics' },
}

function validateIssuesDoc(doc) {
  if (
    !doc ||
    doc.schema !== 1 ||
    !Array.isArray(doc.daily) ||
    !Array.isArray(doc.weekly) ||
    !Array.isArray(doc.monthly) ||
    Object.keys(doc).sort().join(',') !== 'daily,monthly,schema,weekly'
  ) {
    throw new Error('刊期目录结构错误')
  }
  for (const group of [doc.daily, doc.weekly, doc.monthly]) {
    for (const entry of group) {
      if (
        !entry ||
        typeof entry.title !== 'string' ||
        typeof entry.published !== 'string' ||
        Number.isNaN(Date.parse(entry.published)) ||
        !Array.isArray(entry.items)
      ) {
        throw new Error('刊期条目格式错误')
      }
    }
  }
  return doc
}

function validateChecksEnvelope(doc) {
  if (
    !doc ||
    Array.isArray(doc) ||
    doc.schema !== 1 ||
    !Array.isArray(doc.history) ||
    Object.keys(doc).sort().join(',') !== 'history,schema'
  ) {
    throw new Error('checks.json 格式错误')
  }
  const parsed = parseCheck(doc)
  if (parsed.length !== doc.history.length) {
    throw new Error('checks.json 含无效历史记录')
  }
  return parsed[0]?.checked || ''
}

function validateWeiboSampleDoc(doc) {
  if (
    !doc ||
    Array.isArray(doc) ||
    doc.version !== 1 ||
    !Array.isArray(doc.samples) ||
    Object.keys(doc).sort().join(',') !== 'samples,version'
  ) {
    throw new Error('weibo-sample.json 顶层结构错误')
  }
  const nowLimit = Date.now() + 10 * 60000
  let maxAt = 0
  for (const s of doc.samples) {
    const clean = validateSample(s, nowLimit)
    if (clean.at > maxAt) maxAt = clean.at
  }
  return maxAt ? formatStamp(maxAt) : ''
}

export function validateArtifact(name, rawText) {
  const spec = DATA_ARTIFACTS[name]
  if (!spec) throw new Error('不允许发布的文件名: ' + name)
  if (typeof rawText !== 'string' || !rawText.trim()) throw new Error('文件内容为空: ' + name)
  const byteLen = new TextEncoder().encode(rawText).byteLength
  if (byteLen > MAX_BODY_BYTES) throw new Error('文件超过 2MB 上限: ' + name)

  if (spec.kind === 'xml') {
    const trimmed = rawText.trimStart()
    if (
      !trimmed.startsWith('<?xml') ||
      !trimmed.includes('<rss') ||
      !trimmed.includes('<channel>') ||
      !/<\/channel>\s*<\/rss>\s*$/.test(trimmed)
    ) {
      throw new Error('RSS XML 结构不合法: ' + name)
    }
    if (/<script\b/i.test(trimmed)) throw new Error('RSS 含非法脚本标签: ' + name)
    return { contentType: spec.type, stamp: '' }
  }

  if (spec.kind === 'ics') {
    const trimmed = rawText.trim()
    if (!trimmed.startsWith('BEGIN:VCALENDAR') || !trimmed.endsWith('END:VCALENDAR')) {
      throw new Error('iCalendar 结构不合法: ' + name)
    }
    return { contentType: spec.type, stamp: '' }
  }

  let doc
  try {
    doc = JSON.parse(rawText)
  } catch {
    throw new Error('JSON 语法错误: ' + name)
  }

  switch (name) {
    case 'feed.json': {
      const v = validate(doc)
      return { contentType: spec.type, stamp: v.checked }
    }
    case 'checks.json': {
      const stamp = validateChecksEnvelope(doc)
      return { contentType: spec.type, stamp }
    }
    case 'events.json': {
      const v = validateChannel(doc, 'events')
      return { contentType: spec.type, stamp: v.checked }
    }
    case 'archive.json': {
      const v = validateChannel(doc, 'archive')
      return { contentType: spec.type, stamp: v.checked }
    }
    case 'moments.json': {
      const v = assertScenes(doc)
      return { contentType: spec.type, stamp: validStamp(v.checked) ? v.checked : '' }
    }
    case 'sources.json': {
      const v = validateSources(doc)
      return { contentType: spec.type, stamp: v.checked }
    }
    case 'issues.json': {
      const v = validateIssuesDoc(doc)
      const latestPub =
        [v.daily[0]?.published, v.weekly[0]?.published, v.monthly[0]?.published]
          .filter(Boolean)
          .sort()
          .at(-1) || ''
      return { contentType: spec.type, stamp: latestPub }
    }
    case 'site-config.json': {
      const v = validateSiteConfig(doc)
      return { contentType: spec.type, stamp: v.updated }
    }
    case 'weibo-sample.json': {
      const stamp = validateWeiboSampleDoc(doc)
      return { contentType: spec.type, stamp }
    }
    default:
      throw new Error('未注册校验器: ' + name)
  }
}

async function sha256Hex(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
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

function corsHeaders(request, env, isWrite = false) {
  const origin = request.headers.get('Origin') || ''
  const allowed = new Set(['https://ppdbxdawj.github.io'])
  if (env?.ALLOWED_ORIGIN) {
    for (const o of String(env.ALLOWED_ORIGIN).split(',').map((s) => s.trim()).filter(Boolean)) allowed.add(o)
  }
  const headers = {
    'X-Content-Type-Options': 'nosniff',
  }
  if (!isWrite) {
    if (origin && (allowed.has(origin) || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin))) {
      headers['Access-Control-Allow-Origin'] = origin
      headers['Vary'] = 'Origin'
    } else if (!origin) {
      headers['Access-Control-Allow-Origin'] = 'https://ppdbxdawj.github.io'
      headers['Vary'] = 'Origin'
    }
    headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS'
    headers['Access-Control-Expose-Headers'] = 'ETag, X-Chunzhi-Layer, X-Chunzhi-Stamp, X-Chunzhi-Sha256'
  } else if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Methods'] = 'PUT, POST, OPTIONS'
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, If-Match'
    headers['Vary'] = 'Origin'
  }
  return headers
}

function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body) + '\n', {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  })
}

function resolveArtifactFromPath(pathname) {
  const m = pathname.match(/^(?:\/chunzhi)?(?:\/news)?\/([a-z0-9-]+\.(?:json|xml|ics))$/)
  if (!m) return null
  const name = m[1]
  return Object.hasOwn(DATA_ARTIFACTS, name) ? name : null
}

function r2Key(name) {
  return 'news/' + name
}

function normalizeEtag(etag) {
  return String(etag || '').trim().replace(/^W\//, '')
}

function etagMatches(headerValue, currentEtag) {
  if (!headerValue || !currentEtag) return false
  if (headerValue.trim() === '*') return true
  const target = normalizeEtag(currentEtag)
  return headerValue
    .split(',')
    .map((x) => normalizeEtag(x))
    .includes(target)
}

async function writeSingleArtifact(bucket, { name, body, ifMatch = '', force = false }) {
  const meta = validateArtifact(name, body)
  const key = r2Key(name)
  const existing = await bucket.head(key)

  if (ifMatch) {
    if (ifMatch === 'none') {
      if (existing) {
        return {
          ok: false,
          status: 412,
          error: '对象已存在，If-Match: none 条件不满足',
          name,
          currentEtag: existing.httpEtag || '',
        }
      }
    } else if (!existing || !etagMatches(ifMatch, existing.httpEtag)) {
      return {
        ok: false,
        status: 412,
        error: '并发版本冲突（ETag 已变化，请重新拉取后再发布）',
        name,
        currentEtag: existing?.httpEtag || '',
        currentStamp: existing?.customMetadata?.stamp || '',
      }
    }
  }

  const prevStamp = existing?.customMetadata?.stamp || ''
  if (!force && prevStamp && meta.stamp && meta.stamp < prevStamp) {
    return {
      ok: false,
      status: 409,
      error: `拒绝回退时间戳：线上 ${prevStamp} 新于待发布 ${meta.stamp}`,
      name,
      currentStamp: prevStamp,
      incomingStamp: meta.stamp,
    }
  }

  const bytes = new TextEncoder().encode(body)
  const sha256 = await sha256Hex(bytes)
  if (existing?.customMetadata?.sha256 === sha256) {
    return {
      ok: true,
      status: 200,
      name,
      unchanged: true,
      etag: existing.httpEtag || `"${sha256.slice(0, 32)}"`,
      stamp: meta.stamp || prevStamp,
      sha256,
    }
  }

  const stored = await bucket.put(key, bytes, {
    httpMetadata: {
      contentType: meta.contentType,
      cacheControl: 'public, max-age=60, stale-while-revalidate=300',
    },
    customMetadata: {
      stamp: meta.stamp,
      sha256,
      updatedAt: new Date().toISOString(),
    },
  })

  return {
    ok: true,
    status: 200,
    name,
    unchanged: false,
    etag: stored?.httpEtag || `"${sha256.slice(0, 32)}"`,
    stamp: meta.stamp,
    sha256,
  }
}

async function handlePublish(request, env, url) {
  const baseHeaders = corsHeaders(request, env, true)
  if (!env?.DATA_BUCKET) {
    return jsonResponse(503, { ok: false, error: '未绑定 R2 存储桶 DATA_BUCKET' }, baseHeaders)
  }
  const auth = await verifyBearerToken(request.headers.get('Authorization'), env.CHUNZHI_PUBLISH_TOKEN)
  if (!auth.configured) {
    return jsonResponse(503, { ok: false, error: '服务端未配置 CHUNZHI_PUBLISH_TOKEN 密钥' }, baseHeaders)
  }
  if (!auth.valid) {
    return jsonResponse(401, { ok: false, error: '发布鉴权失败' }, { ...baseHeaders, 'WWW-Authenticate': 'Bearer' })
  }

  const contentLength = Number(request.headers.get('Content-Length') || 0)
  if (contentLength > MAX_BODY_BYTES * 4) {
    return jsonResponse(413, { ok: false, error: '请求体过大' }, baseHeaders)
  }

  const force = url.searchParams.get('force') === '1'

  if (request.method === 'PUT' && url.pathname.startsWith('/_edge/publish/')) {
    let name
    try {
      name = decodeURIComponent(url.pathname.slice('/_edge/publish/'.length))
    } catch {
      return jsonResponse(400, { ok: false, error: '非法路径编码' }, baseHeaders)
    }
    const body = await request.text()
    try {
      const result = await writeSingleArtifact(env.DATA_BUCKET, {
        name,
        body,
        ifMatch: request.headers.get('If-Match') || '',
        force,
      })
      return jsonResponse(result.status, result, baseHeaders)
    } catch (e) {
      return jsonResponse(422, { ok: false, name, error: e.message }, baseHeaders)
    }
  }

  if (request.method === 'POST' && url.pathname === '/_edge/publish') {
    let payload
    try {
      payload = await request.json()
    } catch {
      return jsonResponse(400, { ok: false, error: '请求体必须是 JSON' }, baseHeaders)
    }
    const items = payload?.items
    if (!Array.isArray(items) || !items.length || items.length > 20) {
      return jsonResponse(400, { ok: false, error: 'items 必须为 1..20 个待发布文件' }, baseHeaders)
    }
    // Phase 1: Validate ALL artifacts before writing ANY object to R2 (all-or-nothing validation gate).
    const validatedMeta = new Map()
    try {
      const names = new Set()
      for (const item of items) {
        if (!item || typeof item.name !== 'string' || names.has(item.name)) {
          throw new Error('重复或缺失文件名: ' + (item?.name || ''))
        }
        names.add(item.name)
        validatedMeta.set(item.name, validateArtifact(item.name, item.body))
      }
    } catch (e) {
      return jsonResponse(422, { ok: false, error: e.message }, baseHeaders)
    }

    // Phase 2: Pre-check optimistic concurrency & monotonicity across all items before mutating R2.
    for (const item of items) {
      const meta = validatedMeta.get(item.name)
      const existing = await env.DATA_BUCKET.head(r2Key(item.name))
      if (item.ifMatch) {
        if (item.ifMatch === 'none' && existing) {
          return jsonResponse(412, { ok: false, name: item.name, error: '对象已存在' }, baseHeaders)
        }
        if (item.ifMatch !== 'none' && (!existing || !etagMatches(item.ifMatch, existing.httpEtag))) {
          return jsonResponse(
            412,
            {
              ok: false,
              name: item.name,
              error: '并发版本冲突（ETag 不匹配）',
              currentEtag: existing?.httpEtag || '',
            },
            baseHeaders,
          )
        }
      }
      const prevStamp = existing?.customMetadata?.stamp || ''
      if (!force && prevStamp && meta.stamp && meta.stamp < prevStamp) {
        return jsonResponse(
          409,
          {
            ok: false,
            name: item.name,
            error: `拒绝回退时间戳：线上 ${prevStamp} 新于待发布 ${meta.stamp}`,
          },
          baseHeaders,
        )
      }
    }

    // Phase 3: Commit all items to R2, aborting with explicit failure status if any write fails or loses a race.
    const results = []
    for (const item of items) {
      try {
        const res = await writeSingleArtifact(env.DATA_BUCKET, {
          name: item.name,
          body: item.body,
          ifMatch: item.ifMatch || '',
          force,
        })
        if (!res.ok) {
          return jsonResponse(
            res.status || 500,
            {
              ok: false,
              error: res.error || '批次写入冲突',
              failedAt: item.name,
              results,
            },
            baseHeaders,
          )
        }
        results.push(res)
      } catch (e) {
        return jsonResponse(
          500,
          {
            ok: false,
            error: e.message || 'R2 写入异常',
            failedAt: item.name,
            results,
          },
          baseHeaders,
        )
      }
    }
    return jsonResponse(200, { ok: true, count: results.length, results }, baseHeaders)
  }

  return jsonResponse(405, { ok: false, error: '不支持的发布路径或方法' }, baseHeaders)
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
    if (decodedPath.includes('..') || decodedPath.includes('\\') || url.pathname.includes('..')) {
      return jsonResponse(400, { ok: false, error: '禁止路径穿越' })
    }

    const isPublishRoute = url.pathname === '/_edge/publish' || url.pathname.startsWith('/_edge/publish/')

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env, isPublishRoute) })
    }

    if (url.pathname === '/_edge/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return jsonResponse(
        200,
        {
          ok: true,
          service: 'chunzhi-data-plane',
          bucketBound: Boolean(env?.DATA_BUCKET),
          tokenConfigured: Boolean(
            typeof env?.CHUNZHI_PUBLISH_TOKEN === 'string' && env.CHUNZHI_PUBLISH_TOKEN.length >= 16,
          ),
          artifacts: Object.keys(DATA_ARTIFACTS),
        },
        corsHeaders(request, env, false),
      )
    }

    if (isPublishRoute) {
      return handlePublish(request, env, url)
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(405, { ok: false, error: 'Method Not Allowed' }, corsHeaders(request, env, false))
    }

    if (url.pathname === '/news' || url.pathname === '/chunzhi/news') {
      return Response.redirect(new URL(url.pathname + '/' + url.search, url).href, 301)
    }

    const artifact = resolveArtifactFromPath(url.pathname)
    const readHeaders = corsHeaders(request, env, false)

    if (artifact && env?.DATA_BUCKET) {
      const key = r2Key(artifact)
      const obj = request.method === 'HEAD' ? await env.DATA_BUCKET.head(key) : await env.DATA_BUCKET.get(key)
      if (obj) {
        const etag = obj.httpEtag || (obj.customMetadata?.sha256 ? `"${obj.customMetadata.sha256.slice(0, 32)}"` : '')
        const headers = {
          ...readHeaders,
          'Content-Type': obj.httpMetadata?.contentType || DATA_ARTIFACTS[artifact].type,
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
          'X-Chunzhi-Layer': 'r2',
          ...(etag ? { ETag: etag } : {}),
          ...(obj.customMetadata?.stamp ? { 'X-Chunzhi-Stamp': obj.customMetadata.stamp } : {}),
          ...(obj.customMetadata?.sha256 ? { 'X-Chunzhi-Sha256': obj.customMetadata.sha256 } : {}),
        }
        if (etag && etagMatches(request.headers.get('If-None-Match'), etag)) {
          return new Response(null, { status: 304, headers })
        }
        return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers })
      }
    }

    return proxyUpstream(request, env, url, readHeaders)
  },
}

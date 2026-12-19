// Transactional R2 Storage Engine for Chunzhi Edge Data Plane.
// Implements:
//   - Immutable content-addressed blobs: blobs/sha256/<sha256>
//   - Complete immutable version manifests: manifests/<version>.json
//   - Single atomic pointer switch via R2 conditional put (onlyIf CAS): current.json
//     * Initial creation: onlyIf: { etagDoesNotMatch: '*' }
//     * Subsequent switch: onlyIf: { etagMatches: prevCurrentEtag }
//   - Optimistic concurrency preconditions covering both uploaded items AND skipped truth sources
//   - Transparent backward compatibility with legacy direct R2 keys (news/<name>)
//   - Historical version reads (?version=<ver>) and controlled, verifiable, snapshot-preserving rollback
// Strictly Web Standards only (zero node:* imports) for Cloudflare Workers compatibility.

import {
  referencedSnapshotFiles,
  validateMusicStoreCrossRefs,
} from '../../news/music-core.js'
import {
  MAX_ARTIFACT_BYTES,
  MAX_BATCH_BODY_BYTES,
  MAX_BATCH_ITEMS,
  getArtifactSpec,
  isAllowedArtifact,
  isAllowedUploadContentType,
  isImmutableMusicPublicArtifact,
  isMusicSnapshotArtifact,
  validateArtifact,
} from './artifacts.mjs'

export const CURRENT_POINTER_KEY = 'current.json'
export const MANIFEST_PREFIX = 'manifests/'
export const BLOB_PREFIX = 'blobs/sha256/'
export const MANIFEST_SCHEMA = 1

const RE_VERSION_ID = /^[a-zA-Z0-9._-]{4,128}$/

export function isValidVersionId(version) {
  return typeof version === 'string' && RE_VERSION_ID.test(version) && !version.includes('..')
}

export function legacyKey(name) {
  return 'news/' + name
}

export function blobKeyForSha256(sha256) {
  return BLOB_PREFIX + sha256
}

export function manifestKeyForVersion(version) {
  return MANIFEST_PREFIX + version + '.json'
}

export async function sha256Hex(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function normalizeEtag(etag) {
  return String(etag || '').trim().replace(/^W\//, '')
}

export function stripEtagQuotes(etag) {
  return normalizeEtag(etag).replace(/^"(.*)"$/, '$1')
}

export function etagMatches(headerValue, currentEtag) {
  if (!headerValue || !currentEtag) return false
  if (headerValue.trim() === '*') return true
  const target = normalizeEtag(currentEtag)
  return headerValue
    .split(',')
    .map((x) => normalizeEtag(x))
    .includes(target)
}

export async function readR2ObjectText(obj) {
  if (!obj) return ''
  if (typeof obj.text === 'function') return await obj.text()
  if (typeof obj.body === 'string') return obj.body
  if (obj.body instanceof Uint8Array) return new TextDecoder().decode(obj.body)
  if (obj.body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(obj.body))
  if (obj.body && typeof obj.body === 'object' && 'buffer' in obj.body) {
    return new TextDecoder().decode(new Uint8Array(obj.body.buffer, obj.body.byteOffset, obj.body.byteLength))
  }
  return await new Response(obj.body).text()
}

function r2ObjectCasEtag(obj) {
  if (!obj) return ''
  return obj.etag || stripEtagQuotes(obj.httpEtag || '')
}

function r2ObjectHttpEtag(obj, fallbackSha256 = '') {
  if (obj?.httpEtag) return obj.httpEtag
  if (obj?.etag) return `"${stripEtagQuotes(obj.etag)}"`
  return fallbackSha256 ? `"${fallbackSha256.slice(0, 32)}"` : ''
}

function randomHex(byteCount = 4) {
  const buf = new Uint8Array(byteCount)
  crypto.getRandomValues(buf)
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function formatCompactUtc(iso) {
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

async function generateVersionId(generation, publishedAt, artifactsMap) {
  const canonical = JSON.stringify(
    Object.keys(artifactsMap)
      .sort()
      .map((k) => [k, artifactsMap[k].sha256]),
  )
  const hash8 = (await sha256Hex(canonical)).slice(0, 8)
  const genStr = String(generation).padStart(6, '0')
  return `v${genStr}-${formatCompactUtc(publishedAt)}-${hash8}-${randomHex(4)}`
}

function validateManifestShape(doc, expectedVersion = null) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('manifest 结构损坏')
  }
  if (doc.schema !== MANIFEST_SCHEMA) {
    throw new Error(`不支持的 manifest schema: ${doc.schema}`)
  }
  if (!isValidVersionId(doc.version)) {
    throw new Error(`manifest version 非法: ${doc.version}`)
  }
  if (expectedVersion && doc.version !== expectedVersion) {
    throw new Error(`manifest version(${doc.version}) 与请求版本(${expectedVersion})不匹配`)
  }
  if (!Number.isSafeInteger(doc.generation) || doc.generation < 1) {
    throw new Error(`manifest generation 非法: ${doc.generation}`)
  }
  if (!doc.artifacts || typeof doc.artifacts !== 'object' || Array.isArray(doc.artifacts)) {
    throw new Error('manifest 缺少 artifacts 映射')
  }
  for (const [name, entry] of Object.entries(doc.artifacts)) {
    if (!isAllowedArtifact(name)) {
      throw new Error(`manifest 含非法文件名: ${name}`)
    }
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      entry.blobKey !== blobKeyForSha256(entry.sha256)
    ) {
      throw new Error(`manifest 条目引用无效: ${name}`)
    }
  }
  return doc
}

export async function detectLegacyKeys(bucket) {
  if (typeof bucket?.list !== 'function') return null
  try {
    const listed = await bucket.list({ prefix: 'news/', limit: 1 })
    return Boolean(listed?.objects?.length)
  } catch {
    return null
  }
}

export async function readCurrentPointer(bucket) {
  const obj = await bucket.get(CURRENT_POINTER_KEY)
  if (!obj) {
    return {
      hasCurrent: false,
      pointer: null,
      artifacts: {},
      currentEtag: '',
      casEtag: '',
      version: null,
      generation: 0,
    }
  }
  const text = await readR2ObjectText(obj)
  let pointer
  try {
    pointer = JSON.parse(text)
  } catch {
    throw new Error('current.json JSON 语法损坏')
  }
  if (!pointer || pointer.schema !== MANIFEST_SCHEMA || !isValidVersionId(pointer.version)) {
    throw new Error('current.json 指针结构损坏')
  }
  let artifacts = pointer.artifacts
  if (!artifacts || typeof artifacts !== 'object') {
    const manifestObj = await bucket.get(pointer.manifestKey || manifestKeyForVersion(pointer.version))
    if (!manifestObj) {
      throw new Error(`current.json 指向的 manifest 缺失: ${pointer.version}`)
    }
    const manifestDoc = validateManifestShape(JSON.parse(await readR2ObjectText(manifestObj)), pointer.version)
    artifacts = manifestDoc.artifacts
  } else {
    validateManifestShape(pointer, pointer.version)
  }
  return {
    hasCurrent: true,
    pointer,
    artifacts,
    currentEtag: r2ObjectHttpEtag(obj, pointer.manifestSha256 || ''),
    casEtag: r2ObjectCasEtag(obj),
    version: pointer.version,
    generation: pointer.generation,
  }
}

export async function readVersionManifest(bucket, version, { verifyBlobs = false } = {}) {
  if (!isValidVersionId(version)) {
    return { ok: false, status: 400, error: '非法版本号格式: ' + version }
  }
  const key = manifestKeyForVersion(version)
  const obj = await bucket.get(key)
  if (!obj) {
    return { ok: false, status: 404, error: '版本不存在: ' + version, version }
  }
  const text = await readR2ObjectText(obj)
  const manifestSha256 = await sha256Hex(text)
  let manifest
  try {
    manifest = validateManifestShape(JSON.parse(text), version)
  } catch (e) {
    return { ok: false, status: 500, error: `版本 manifest 损坏: ${e.message}`, version }
  }

  let verification = null
  if (verifyBlobs) {
    const missingBlobs = []
    let checkedBlobs = 0
    for (const [name, entry] of Object.entries(manifest.artifacts)) {
      checkedBlobs++
      const head = await bucket.head(entry.blobKey)
      if (!head) {
        missingBlobs.push({ name, blobKey: entry.blobKey, reason: 'missing' })
        continue
      }
      if (head.customMetadata?.sha256 && head.customMetadata.sha256 !== entry.sha256) {
        missingBlobs.push({ name, blobKey: entry.blobKey, reason: 'sha256-mismatch' })
      }
    }
    verification = {
      ok: missingBlobs.length === 0,
      checkedBlobs,
      missingBlobs,
    }
  }

  return {
    ok: true,
    status: 200,
    version: manifest.version,
    manifestKey: key,
    manifestSha256,
    manifest,
    verification,
  }
}

export async function listVersions(bucket, { limit = 50 } = {}) {
  const capped = Math.max(1, Math.min(200, Number(limit) || 50))
  const current = await readCurrentPointer(bucket)
  const byVersion = new Map()

  // Walk parentVersion chain from current pointer first (works even on R2 mocks without list()).
  let cursor = current.version
  const visited = new Set()
  while (cursor && !visited.has(cursor) && byVersion.size < capped) {
    visited.add(cursor)
    const loaded = await readVersionManifest(bucket, cursor)
    if (!loaded.ok) break
    const m = loaded.manifest
    byVersion.set(m.version, {
      version: m.version,
      generation: m.generation,
      parentVersion: m.parentVersion || null,
      publishedAt: m.publishedAt || '',
      kind: m.kind || 'publish',
      rollbackFrom: m.rollbackFrom || null,
      rollbackTarget: m.rollbackTarget || null,
      rollbackArtifacts: m.rollbackArtifacts || null,
      reason: m.reason || '',
      artifactCount: Object.keys(m.artifacts).length,
      changed: Array.isArray(m.changed) ? m.changed : [],
      isCurrent: m.version === current.version,
    })
    cursor = m.parentVersion || null
  }

  // Merge any additional manifests discovered via bucket.list() if supported.
  if (typeof bucket.list === 'function' && byVersion.size < capped) {
    const listed = await bucket.list({ prefix: MANIFEST_PREFIX, limit: Math.min(capped * 2, 200) })
    for (const item of listed?.objects || []) {
      if (byVersion.size >= capped) break
      const key = item.key || ''
      if (!key.startsWith(MANIFEST_PREFIX) || !key.endsWith('.json')) continue
      const ver = key.slice(MANIFEST_PREFIX.length, -'.json'.length)
      if (!isValidVersionId(ver) || byVersion.has(ver)) continue
      const loaded = await readVersionManifest(bucket, ver)
      if (!loaded.ok) continue
      const m = loaded.manifest
      byVersion.set(m.version, {
        version: m.version,
        generation: m.generation,
        parentVersion: m.parentVersion || null,
        publishedAt: m.publishedAt || '',
        kind: m.kind || 'publish',
        rollbackFrom: m.rollbackFrom || null,
        rollbackTarget: m.rollbackTarget || null,
        rollbackArtifacts: m.rollbackArtifacts || null,
        reason: m.reason || '',
        artifactCount: Object.keys(m.artifacts).length,
        changed: Array.isArray(m.changed) ? m.changed : [],
        isCurrent: m.version === current.version,
      })
    }
  }

  const versions = [...byVersion.values()].sort(
    (a, b) => (b.generation - a.generation) || b.publishedAt.localeCompare(a.publishedAt) || a.version.localeCompare(b.version),
  )

  return {
    ok: true,
    currentVersion: current.version,
    currentGeneration: current.generation,
    versions: versions.slice(0, capped),
  }
}

// Read an artifact from R2:
// - With explicit version: reads manifests/<version>.json -> blobs/sha256/<sha256> (never falls back to legacy/upstream).
// - Without version: reads current.json (1 R2 GET) -> short-circuits HEAD & 304 (1 R2 GET total!) -> blob (2 R2 GETs total),
//   falling back seamlessly to legacy R2 key news/<name> when current.json is absent or does not contain <name>.
export async function readArtifactFromStore(bucket, { name, version = '', method = 'GET', ifNoneMatch = '' }) {
  const spec = getArtifactSpec(name)
  if (!spec) {
    return { found: false, explicitVersion: Boolean(version), status: 404, error: '非法文件名' }
  }

  if (version) {
    const loaded = await readVersionManifest(bucket, version)
    if (!loaded.ok) {
      return { found: false, explicitVersion: true, status: loaded.status, error: loaded.error }
    }
    const entry = loaded.manifest.artifacts[name]
    if (!entry) {
      return {
        found: false,
        explicitVersion: true,
        status: 404,
        error: `版本 ${version} 不含文件 ${name}`,
      }
    }
    return await serveManifestEntry(bucket, {
      entry,
      spec,
      version: loaded.manifest.version,
      generation: loaded.manifest.generation,
      method,
      ifNoneMatch,
      immutableCache: true,
    })
  }

  const current = await readCurrentPointer(bucket)
  if (current.hasCurrent && Object.hasOwn(current.artifacts, name)) {
    return await serveManifestEntry(bucket, {
      entry: current.artifacts[name],
      spec,
      version: current.version,
      generation: current.generation,
      method,
      ifNoneMatch,
      immutableCache: false,
    })
  }

  // Transparent backward compatibility with legacy direct R2 key (news/<name>).
  const lKey = legacyKey(name)
  const legacyObj = method === 'HEAD' ? await bucket.head(lKey) : await bucket.get(lKey)
  if (!legacyObj) {
    return { found: false, explicitVersion: false }
  }
  const etag = r2ObjectHttpEtag(legacyObj, legacyObj.customMetadata?.sha256 || '')
  const headers = {
    'Content-Type': legacyObj.httpMetadata?.contentType || spec.type,
    'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
    'X-Chunzhi-Layer': 'r2',
    ...(etag ? { ETag: etag } : {}),
    ...(legacyObj.customMetadata?.stamp ? { 'X-Chunzhi-Stamp': legacyObj.customMetadata.stamp } : {}),
    ...(legacyObj.customMetadata?.sha256 ? { 'X-Chunzhi-Sha256': legacyObj.customMetadata.sha256 } : {}),
  }
  if (etag && etagMatches(ifNoneMatch, etag)) {
    return { found: true, status: 304, headers, body: null }
  }
  return {
    found: true,
    status: 200,
    headers,
    body: method === 'HEAD' ? null : legacyObj.body,
  }
}

async function serveManifestEntry(bucket, { entry, spec, version, generation, method, ifNoneMatch, immutableCache }) {
  const etag = entry.etag || `"${entry.sha256.slice(0, 32)}"`
  const headers = {
    'Content-Type': entry.contentType || spec.type,
    'Cache-Control': immutableCache
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=60, stale-while-revalidate=300',
    'X-Chunzhi-Layer': 'r2',
    ETag: etag,
    ...(entry.stamp ? { 'X-Chunzhi-Stamp': entry.stamp } : {}),
    'X-Chunzhi-Sha256': entry.sha256,
    'X-Chunzhi-Version': version,
    'X-Chunzhi-Generation': String(generation),
  }

  // Optimal R2 GET frequency: HEAD and If-None-Match 304 never fetch the blob!
  if (etag && etagMatches(ifNoneMatch, etag)) {
    return { found: true, status: 304, headers, body: null }
  }
  if (method === 'HEAD') {
    return { found: true, status: 200, headers, body: null }
  }

  const blobObj = await bucket.get(entry.blobKey)
  if (!blobObj) {
    return {
      found: false,
      explicitVersion: true,
      status: 500,
      error: `不可变内容对象缺失: ${entry.blobKey}`,
    }
  }
  return {
    found: true,
    status: 200,
    headers,
    body: blobObj.body,
  }
}

// Resolve effective live state of an artifact (authoritative manifest entry first, legacy news/<name> fallback second).
async function resolveLiveArtifactState(bucket, name, currentArtifacts) {
  if (Object.hasOwn(currentArtifacts, name)) {
    const entry = currentArtifacts[name]
    return {
      exists: true,
      source: 'manifest',
      manifestEntry: entry,
      etag: entry.etag,
      sha256: entry.sha256,
      stamp: entry.stamp || '',
    }
  }
  const legacyHead = await bucket.head(legacyKey(name))
  if (legacyHead) {
    return {
      exists: true,
      source: 'legacy',
      manifestEntry: null,
      etag: r2ObjectHttpEtag(legacyHead, legacyHead.customMetadata?.sha256 || ''),
      sha256: legacyHead.customMetadata?.sha256 || '',
      stamp: legacyHead.customMetadata?.stamp || '',
    }
  }
  return {
    exists: false,
    source: 'none',
    manifestEntry: null,
    etag: '',
    sha256: '',
    stamp: '',
  }
}

function checkIfMatchPrecondition(name, ifMatch, live) {
  if (!ifMatch) return null
  if (ifMatch === 'none') {
    if (live.exists) {
      return {
        ok: false,
        status: 412,
        name,
        error: '对象已存在，If-Match: none 条件不满足',
        currentEtag: live.etag,
      }
    }
    return null
  }
  if (!live.exists || !etagMatches(ifMatch, live.etag)) {
    return {
      ok: false,
      status: 412,
      name,
      error: '并发版本冲突（ETag 不匹配）',
      currentEtag: live.etag,
      currentStamp: live.stamp,
    }
  }
  return null
}

// Helper to load a JSON document from the pending batch first, then current manifest, then legacy R2 key.
async function loadJsonDocFromMergedState(bucket, name, batchDocs, currentArtifacts) {
  if (batchDocs.has(name)) return batchDocs.get(name)
  if (Object.hasOwn(currentArtifacts, name)) {
    const obj = await bucket.get(currentArtifacts[name].blobKey)
    if (!obj) return null
    return JSON.parse(await readR2ObjectText(obj))
  }
  const legacyObj = await bucket.get(legacyKey(name))
  if (!legacyObj) return null
  return JSON.parse(await readR2ObjectText(legacyObj))
}

async function artifactExistsInMergedState(bucket, name, batchNames, currentArtifacts) {
  if (batchNames.has(name)) return true
  if (Object.hasOwn(currentArtifacts, name)) return true
  const legacyHead = await bucket.head(legacyKey(name))
  return Boolean(legacyHead)
}

function isPreconditionError(err) {
  if (!err) return false
  if (err.status === 412 || err.code === 412) return true
  return /precondition|onlyIf|etag|412/i.test(String(err.message || ''))
}

async function putConditional(bucket, key, bytes, options) {
  try {
    const result = await bucket.put(key, bytes, options)
    if (!result) return { ok: false, preconditionFailed: true, object: null }
    return { ok: true, preconditionFailed: false, object: result }
  } catch (err) {
    if (isPreconditionError(err)) {
      return { ok: false, preconditionFailed: true, object: null }
    }
    throw err
  }
}

async function ensureImmutableBlob(bucket, { sha256, bytes, contentType }) {
  const key = blobKeyForSha256(sha256)
  const existing = await bucket.head(key)
  if (existing) {
    return {
      blobKey: key,
      etag: r2ObjectHttpEtag(existing, sha256),
      reused: true,
    }
  }
  const putRes = await putConditional(bucket, key, bytes, {
    httpMetadata: {
      contentType,
      cacheControl: 'public, max-age=31536000, immutable',
    },
    customMetadata: {
      sha256,
      immutable: '1',
    },
    onlyIf: { etagDoesNotMatch: '*' },
  })
  if (putRes.ok) {
    return {
      blobKey: key,
      etag: r2ObjectHttpEtag(putRes.object, sha256),
      reused: false,
    }
  }
  // Concurrent writer may have stored the exact same content-addressed blob; verify via head().
  const raced = await bucket.head(key)
  if (raced) {
    return {
      blobKey: key,
      etag: r2ObjectHttpEtag(raced, sha256),
      reused: true,
    }
  }
  throw new Error(`不可变内容对象写入失败: ${key}`)
}

// Atomic transactional commit for single (PUT) and batch (POST) publishes.
// Never mutates published state until Phase 4 single-pointer R2 onlyIf CAS succeeds.
export async function commitTransaction(
  bucket,
  {
    items,
    preconditions = [],
    force = false,
    expectedVersion = null,
    expectedGeneration = null,
    expectedCurrentEtag = '',
    allowTextPlainContentType = false,
  },
) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_BATCH_ITEMS) {
    return {
      ok: false,
      status: 400,
      error: `items 必须为 1..${MAX_BATCH_ITEMS} 个待发布文件`,
    }
  }
  if (!Array.isArray(preconditions) || preconditions.length > MAX_BATCH_ITEMS) {
    return {
      ok: false,
      status: 400,
      error: `preconditions 必须为不超过 ${MAX_BATCH_ITEMS} 条的数组`,
    }
  }

  // Phase 0: Strict input, content-type, size, and per-artifact schema validation (zero R2 mutations).
  const encoder = new TextEncoder()
  const prepared = []
  const batchNames = new Set()
  const batchDocs = new Map()
  let totalBytes = 0

  for (const pre of preconditions) {
    if (!pre || typeof pre.name !== 'string' || !isAllowedArtifact(pre.name) || typeof pre.ifMatch !== 'string' || !pre.ifMatch) {
      return { ok: false, status: 400, error: 'preconditions 条目格式非法: ' + (pre?.name || '') }
    }
  }

  for (const item of items) {
    if (!item || typeof item.name !== 'string' || !item.name || batchNames.has(item.name)) {
      return { ok: false, status: 422, error: '重复或缺失文件名: ' + (item?.name || '') }
    }
    if (typeof item.body !== 'string') {
      return { ok: false, status: 422, name: item.name, error: '文件内容必须为 UTF-8 字符串: ' + item.name }
    }
    if (!isAllowedArtifact(item.name)) {
      return { ok: false, status: 422, name: item.name, error: '不允许发布的文件名: ' + item.name }
    }
    if (item.contentType != null && item.contentType !== '') {
      if (!isAllowedUploadContentType(item.name, item.contentType, { allowTextPlain: allowTextPlainContentType })) {
        return {
          ok: false,
          status: 415,
          name: item.name,
          error: `不支持的内容类型(${item.contentType}): ${item.name}`,
        }
      }
    }
    const bytes = encoder.encode(item.body)
    if (bytes.byteLength > MAX_ARTIFACT_BYTES) {
      return { ok: false, status: 413, name: item.name, error: '文件超过 2MB 上限: ' + item.name }
    }
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_BATCH_BODY_BYTES) {
      return { ok: false, status: 413, error: '批次总大小超过 12MB 上限' }
    }

    let meta
    try {
      meta = validateArtifact(item.name, item.body)
    } catch (e) {
      return { ok: false, status: e.status || 422, name: item.name, error: e.message }
    }

    batchNames.add(item.name)
    if (meta.doc != null) batchDocs.set(item.name, meta.doc)
    prepared.push({
      name: item.name,
      body: item.body,
      bytes,
      ifMatch: item.ifMatch || '',
      meta,
    })
  }

  // Phase 1: Read current pointer + verify transaction preconditions, skipped truth-source preconditions,
  // item locks, immutability, timestamp monotonicity, & cross-references.
  let current
  try {
    current = await readCurrentPointer(bucket)
  } catch (e) {
    return { ok: false, status: 500, error: e.message || '读取 current 指针失败' }
  }

  if (expectedVersion != null && expectedVersion !== '') {
    if (expectedVersion === 'none') {
      if (current.hasCurrent) {
        return {
          ok: false,
          status: 412,
          code: 'VERSION_CONFLICT',
          error: '当前版本已存在，expectedVersion: none 条件不满足',
          currentVersion: current.version,
          currentGeneration: current.generation,
        }
      }
    } else if (current.version !== expectedVersion) {
      return {
        ok: false,
        status: 412,
        code: 'VERSION_CONFLICT',
        error: `并发版本冲突（current version 不匹配：期望 ${expectedVersion}，线上 ${current.version || 'none'}）`,
        currentVersion: current.version,
        currentGeneration: current.generation,
      }
    }
  }

  if (expectedGeneration != null) {
    if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 0) {
      return { ok: false, status: 400, error: 'expectedGeneration 必须为非负整数' }
    }
    if (current.generation !== expectedGeneration) {
      return {
        ok: false,
        status: 412,
        code: 'GENERATION_CONFLICT',
        error: `并发版本冲突（generation 不匹配：期望 ${expectedGeneration}，线上 ${current.generation}）`,
        currentVersion: current.version,
        currentGeneration: current.generation,
      }
    }
  }

  if (expectedCurrentEtag) {
    if (expectedCurrentEtag === 'none') {
      if (current.hasCurrent) {
        return {
          ok: false,
          status: 412,
          code: 'CURRENT_ETAG_CONFLICT',
          error: 'current 指针已存在，expectedCurrentEtag: none 条件不满足',
          currentEtag: current.currentEtag,
          currentVersion: current.version,
        }
      }
    } else if (!current.hasCurrent || !etagMatches(expectedCurrentEtag, current.currentEtag)) {
      return {
        ok: false,
        status: 412,
        code: 'CURRENT_ETAG_CONFLICT',
        error: '并发版本冲突（current ETag 不匹配）',
        currentEtag: current.currentEtag || '',
        currentVersion: current.version,
      }
    }
  }

  // Enforce optimistic concurrency locks on ALL pinned truth sources (including skipped unchanged files!).
  for (const pre of preconditions) {
    const live = await resolveLiveArtifactState(bucket, pre.name, current.artifacts)
    const err = checkIfMatchPrecondition(pre.name, pre.ifMatch, live)
    if (err) return err
  }

  // Server-side reference validation across batch + existing store.
  for (const item of prepared) {
    for (const refPath of item.meta.refs || []) {
      const exists = await artifactExistsInMergedState(bucket, refPath, batchNames, current.artifacts)
      if (!exists) {
        return {
          ok: false,
          status: 422,
          name: item.name,
          error: `${item.name} 引用了不存在的数据面文件: ${refPath}`,
        }
      }
    }
  }

  const touchesMusicCore = prepared.some(
    (p) => p.name === 'music-index.json' || p.name === 'music-notes.json' || isMusicSnapshotArtifact(p.name),
  )
  if (touchesMusicCore) {
    try {
      const indexDoc = await loadJsonDocFromMergedState(bucket, 'music-index.json', batchDocs, current.artifacts)
      const notesDoc = await loadJsonDocFromMergedState(bucket, 'music-notes.json', batchDocs, current.artifacts)
      if (indexDoc) {
        const archives = {}
        const archivePaths = new Set(referencedSnapshotFiles(indexDoc))
        for (const p of prepared) {
          if (isMusicSnapshotArtifact(p.name)) archivePaths.add(p.name)
        }
        for (const relPath of archivePaths) {
          const ym = relPath.slice('music-snapshots/'.length, -'.json'.length)
          const archDoc = await loadJsonDocFromMergedState(bucket, relPath, batchDocs, current.artifacts)
          if (!archDoc) {
            return {
              ok: false,
              status: 422,
              name: 'music-index.json',
              error: `缺少引用的月度冷档: ${relPath}`,
            }
          }
          archives[ym] = archDoc
        }
        validateMusicStoreCrossRefs(indexDoc, notesDoc, archives)
      }
    } catch (e) {
      return { ok: false, status: 422, error: `音乐数据交叉引用校验失败: ${e.message}` }
    }
  }

  // Per-item concurrency, immutability, and timestamp monotonicity.
  const evaluated = []
  let anyChanged = false

  for (const item of prepared) {
    const live = await resolveLiveArtifactState(bucket, item.name, current.artifacts)
    const lockErr = checkIfMatchPrecondition(item.name, item.ifMatch, live)
    if (lockErr) return lockErr

    const sha256 = await sha256Hex(item.bytes)
    let existingSha256 = live.sha256

    // For legacy keys without sha256 metadata on immutable artifacts, compute sha256 from body before deciding.
    if (live.exists && !existingSha256 && isImmutableMusicPublicArtifact(item.name)) {
      const legacyFull = await bucket.get(legacyKey(item.name))
      if (legacyFull) {
        existingSha256 = await sha256Hex(await readR2ObjectText(legacyFull))
      }
    }

    // Immutable per-snapshot & per-diff public music objects can NEVER be overwritten with different content.
    if (isImmutableMusicPublicArtifact(item.name) && live.exists) {
      if (existingSha256 !== sha256) {
        return {
          ok: false,
          status: 409,
          code: 'IMMUTABLE_SNAPSHOT_CONFLICT',
          name: item.name,
          error: `拒绝覆盖已有不可变音乐快照/差异对象: ${item.name}`,
          currentSha256: existingSha256,
          incomingSha256: sha256,
        }
      }
    }

    if (!force && live.stamp && item.meta.stamp && item.meta.stamp < live.stamp) {
      return {
        ok: false,
        status: 409,
        name: item.name,
        error: `拒绝回退时间戳：线上 ${live.stamp} 新于待发布 ${item.meta.stamp}`,
        currentStamp: live.stamp,
        incomingStamp: item.meta.stamp,
      }
    }

    const unchanged = Boolean(live.exists && existingSha256 && existingSha256 === sha256)
    if (!unchanged) anyChanged = true

    evaluated.push({
      ...item,
      sha256,
      unchanged,
      manifestEntry: live.manifestEntry,
      existingEtag: live.etag,
      existingStamp: live.stamp,
    })
  }

  // If every item is already unchanged AND materialized in current manifest (or legacy-identical no-op), zero R2 writes.
  const allUnchangedAndCurrent = !anyChanged && evaluated.every((e) => Boolean(e.manifestEntry) || !current.hasCurrent)
  if (allUnchangedAndCurrent && evaluated.every((e) => e.unchanged)) {
    return {
      ok: true,
      status: 200,
      unchanged: true,
      version: current.version,
      generation: current.generation,
      parentVersion: current.pointer?.parentVersion || null,
      manifestKey: current.pointer?.manifestKey || null,
      manifestSha256: current.pointer?.manifestSha256 || null,
      currentEtag: current.currentEtag || '',
      count: evaluated.length,
      results: evaluated.map((e) => ({
        ok: true,
        status: 200,
        name: e.name,
        unchanged: true,
        etag: e.existingEtag || `"${e.sha256.slice(0, 32)}"`,
        stamp: e.meta.stamp || e.existingStamp,
        sha256: e.sha256,
        blobKey: e.manifestEntry?.blobKey || blobKeyForSha256(e.sha256),
      })),
    }
  }

  // Phase 2: Write immutable content-addressed blobs FIRST. Any error here leaves current.json 100% untouched.
  const nextArtifacts = { ...current.artifacts }
  const results = []
  const changedNames = []

  for (const item of evaluated) {
    if (item.unchanged && item.manifestEntry) {
      results.push({
        ok: true,
        status: 200,
        name: item.name,
        unchanged: true,
        etag: item.manifestEntry.etag,
        stamp: item.meta.stamp || item.manifestEntry.stamp || '',
        sha256: item.sha256,
        blobKey: item.manifestEntry.blobKey,
      })
      continue
    }

    let blobInfo
    try {
      blobInfo = await ensureImmutableBlob(bucket, {
        sha256: item.sha256,
        bytes: item.bytes,
        contentType: item.meta.contentType,
      })
    } catch (e) {
      return {
        ok: false,
        status: 500,
        code: 'BLOB_WRITE_FAILED',
        error: e.message || 'R2 不可变对象写入失败',
        failedAt: item.name,
        committed: false,
      }
    }

    nextArtifacts[item.name] = {
      blobKey: blobInfo.blobKey,
      sha256: item.sha256,
      etag: blobInfo.etag,
      bytes: item.bytes.byteLength,
      contentType: item.meta.contentType,
      stamp: item.meta.stamp || '',
    }
    if (!item.unchanged) changedNames.push(item.name)

    results.push({
      ok: true,
      status: 200,
      name: item.name,
      unchanged: item.unchanged,
      etag: blobInfo.etag,
      stamp: item.meta.stamp || '',
      sha256: item.sha256,
      blobKey: blobInfo.blobKey,
    })
  }

  // Phase 3: Write complete immutable manifest BEFORE switching current.json.
  const nextGeneration = current.generation + 1
  const publishedAt = new Date().toISOString()
  const version = await generateVersionId(nextGeneration, publishedAt, nextArtifacts)
  const manifestKey = manifestKeyForVersion(version)

  const manifestDoc = {
    schema: MANIFEST_SCHEMA,
    version,
    generation: nextGeneration,
    parentVersion: current.version,
    publishedAt,
    kind: 'publish',
    rollbackFrom: null,
    rollbackTarget: null,
    rollbackArtifacts: null,
    reason: '',
    changed: changedNames,
    artifacts: nextArtifacts,
  }
  const manifestBytes = encoder.encode(JSON.stringify(manifestDoc) + '\n')
  const manifestSha256 = await sha256Hex(manifestBytes)

  try {
    const manifestPut = await putConditional(bucket, manifestKey, manifestBytes, {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: {
        version,
        generation: String(nextGeneration),
        sha256: manifestSha256,
      },
      onlyIf: { etagDoesNotMatch: '*' },
    })
    if (!manifestPut.ok) {
      return {
        ok: false,
        status: 412,
        code: 'MANIFEST_COLLISION',
        error: 'manifest 版本键已存在，拒绝覆写不可变版本',
        version,
        committed: false,
      }
    }
  } catch (e) {
    return {
      ok: false,
      status: 500,
      code: 'MANIFEST_WRITE_FAILED',
      error: e.message || 'R2 manifest 写入失败',
      version,
      committed: false,
    }
  }

  // Phase 4: Single atomic pointer switch via R2 onlyIf CAS (including initial creation via etagDoesNotMatch: '*').
  const currentDoc = {
    schema: MANIFEST_SCHEMA,
    version,
    generation: nextGeneration,
    manifestKey,
    manifestSha256,
    parentVersion: current.version,
    publishedAt,
    kind: 'publish',
    rollbackFrom: null,
    rollbackTarget: null,
    rollbackArtifacts: null,
    artifacts: nextArtifacts,
  }
  const currentBytes = encoder.encode(JSON.stringify(currentDoc) + '\n')
  const casCondition = current.hasCurrent
    ? { etagMatches: current.casEtag }
    : { etagDoesNotMatch: '*' }

  try {
    const casRes = await putConditional(bucket, CURRENT_POINTER_KEY, currentBytes, {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'no-store',
      },
      customMetadata: {
        version,
        generation: String(nextGeneration),
        manifestSha256,
      },
      onlyIf: casCondition,
    })
    if (!casRes.ok) {
      return {
        ok: false,
        status: 412,
        code: 'CAS_CONFLICT',
        error: '并发发布冲突（current 指针已变化，原子 CAS 切换失败，已保留原发布版本）',
        attemptedVersion: version,
        committed: false,
      }
    }
    const newCurrentEtag = r2ObjectHttpEtag(casRes.object, manifestSha256)
    return {
      ok: true,
      status: 200,
      unchanged: false,
      version,
      generation: nextGeneration,
      parentVersion: current.version,
      manifestKey,
      manifestSha256,
      currentEtag: newCurrentEtag,
      count: results.length,
      results,
    }
  } catch (e) {
    return {
      ok: false,
      status: 500,
      code: 'CURRENT_CAS_ERROR',
      error: e.message || 'current 指针写入异常',
      attemptedVersion: version,
      committed: false,
    }
  }
}

// Verify that switching from currentArtifacts to nextArtifacts NEVER drops any saved snapshots:
//   1. Immutable per-snapshot & per-diff public music objects (music/snapshots/..., music/diffs/...)
//   2. Monthly cold archives (music-snapshots/YYYY-MM.json) and every snapshot ID + trackHash inside them
//   3. Indexed snapshot IDs & playlist baselines inside music-index.json
async function verifyNoSavedSnapshotLoss(bucket, currentArtifacts, nextArtifacts) {
  const lost = []
  let preservedCount = 0

  // 1. Check all immutable public music snapshot/diff artifacts in currentArtifacts.
  for (const [name, curEntry] of Object.entries(currentArtifacts)) {
    if (!isImmutableMusicPublicArtifact(name)) continue
    const nextEntry = nextArtifacts[name]
    if (!nextEntry) {
      lost.push(name)
    } else if (nextEntry.sha256 !== curEntry.sha256) {
      lost.push(`${name}(内容不一致)`)
    } else {
      preservedCount++
    }
  }

  // 2. Check all monthly cold archives in currentArtifacts.
  for (const [name, curEntry] of Object.entries(currentArtifacts)) {
    if (!isMusicSnapshotArtifact(name)) continue
    const nextEntry = nextArtifacts[name]
    if (!nextEntry) {
      lost.push(name)
      continue
    }
    if (nextEntry.sha256 === curEntry.sha256) {
      preservedCount++
      continue
    }
    const [curObj, nextObj] = await Promise.all([bucket.get(curEntry.blobKey), bucket.get(nextEntry.blobKey)])
    if (!curObj || !nextObj) {
      lost.push(`${name}(对象缺失)`)
      continue
    }
    const curArch = JSON.parse(await readR2ObjectText(curObj))
    const nextArch = JSON.parse(await readR2ObjectText(nextObj))
    for (const [sid, curSnap] of Object.entries(curArch?.snapshots || {})) {
      const nextSnap = nextArch?.snapshots?.[sid]
      if (!nextSnap) {
        lost.push(`${name}#${sid}`)
      } else if (curSnap.trackHash && nextSnap.trackHash && curSnap.trackHash !== nextSnap.trackHash) {
        lost.push(`${name}#${sid}(trackHash冲突)`)
      } else {
        preservedCount++
      }
    }
  }

  // 3. Check indexed snapshot IDs & baselines in music-index.json.
  if (Object.hasOwn(currentArtifacts, 'music-index.json')) {
    const curEntry = currentArtifacts['music-index.json']
    const nextEntry = nextArtifacts['music-index.json']
    if (!nextEntry) {
      lost.push('music-index.json')
    } else if (nextEntry.sha256 === curEntry.sha256) {
      preservedCount++
    } else {
      const [curObj, nextObj] = await Promise.all([bucket.get(curEntry.blobKey), bucket.get(nextEntry.blobKey)])
      if (!curObj || !nextObj) {
        lost.push('music-index.json(对象缺失)')
      } else {
        const curIdx = JSON.parse(await readR2ObjectText(curObj))
        const nextIdx = JSON.parse(await readR2ObjectText(nextObj))
        const nextIds = new Set((nextIdx?.snapshots || []).map((s) => s.id))
        for (const snap of curIdx?.snapshots || []) {
          if (!nextIds.has(snap.id)) {
            lost.push(`snapshot:${snap.id}`)
          } else {
            preservedCount++
          }
        }
        for (const [pid, pl] of Object.entries(curIdx?.playlists || {})) {
          if (pl?.baselineSnapshotId && !nextIdx?.playlists?.[pid]?.baselineSnapshotId) {
            lost.push(`baseline:${pid}:${pl.baselineSnapshotId}`)
          }
        }
      }
    }
  }

  return { ok: lost.length === 0, lost, preservedCount }
}

// Controlled, explicit-version, verifiable rollback.
// - Never deletes any blobs or manifests; appends a new immutable rollback manifest version (generation + 1).
// - Verifies every target blob exists and matches sha256 before switching.
// - Enforces snapshot preservation guard so rollback can never lose already-saved snapshots.
// - Atomically switches current.json in a single R2 onlyIf CAS operation.
export async function commitRollback(
  bucket,
  {
    targetVersion,
    expectedCurrentVersion = '',
    expectedGeneration = null,
    expectedCurrentEtag = '',
    confirm = '',
    reason = '',
    artifacts = null,
  },
) {
  if (!isValidVersionId(targetVersion)) {
    return { ok: false, status: 400, error: '必须明确指定合法的 targetVersion' }
  }
  const cleanReason = typeof reason === 'string' ? reason.trim() : ''
  if (!cleanReason || cleanReason.length > 300) {
    return { ok: false, status: 400, error: '必须提供 1..300 字的回滚说明 reason' }
  }
  if (confirm !== targetVersion && confirm !== `ROLLBACK:${targetVersion}`) {
    return {
      ok: false,
      status: 400,
      error: `回滚确认字段 confirm 必须显式等于 ${targetVersion} 或 ROLLBACK:${targetVersion}`,
    }
  }
  if (!expectedCurrentVersion && expectedGeneration == null && !expectedCurrentEtag) {
    return {
      ok: false,
      status: 400,
      error: '必须提供 expectedCurrentVersion、expectedGeneration 或 expectedCurrentEtag 以绑定当前版本',
    }
  }

  let current
  try {
    current = await readCurrentPointer(bucket)
  } catch (e) {
    return { ok: false, status: 500, error: e.message || '读取 current 指针失败' }
  }
  if (!current.hasCurrent) {
    return { ok: false, status: 409, error: '尚未建立任何事务版本，无法回滚' }
  }
  if (expectedCurrentVersion && current.version !== expectedCurrentVersion) {
    return {
      ok: false,
      status: 412,
      code: 'VERSION_CONFLICT',
      error: `当前生效版本已变化（期望 ${expectedCurrentVersion}，实际 ${current.version}）`,
      currentVersion: current.version,
      currentGeneration: current.generation,
    }
  }
  if (expectedGeneration != null && current.generation !== expectedGeneration) {
    return {
      ok: false,
      status: 412,
      code: 'GENERATION_CONFLICT',
      error: `当前生效代数已变化（期望 ${expectedGeneration}，实际 ${current.generation}）`,
      currentVersion: current.version,
      currentGeneration: current.generation,
    }
  }
  if (expectedCurrentEtag && !etagMatches(expectedCurrentEtag, current.currentEtag)) {
    return {
      ok: false,
      status: 412,
      code: 'CURRENT_ETAG_CONFLICT',
      error: 'current 指针 ETag 已变化，拒绝回滚',
      currentEtag: current.currentEtag,
      currentVersion: current.version,
    }
  }
  if (targetVersion === current.version) {
    return { ok: false, status: 409, error: '目标版本已是当前生效版本，无需回滚' }
  }

  const targetLoaded = await readVersionManifest(bucket, targetVersion, { verifyBlobs: true })
  if (!targetLoaded.ok) {
    return { ok: false, status: targetLoaded.status, error: targetLoaded.error }
  }
  if (!targetLoaded.verification?.ok) {
    return {
      ok: false,
      status: 422,
      code: 'TARGET_BLOBS_CORRUPT',
      error: '目标版本存在缺失或损坏的内容对象，拒绝回滚',
      missingBlobs: targetLoaded.verification?.missingBlobs || [],
    }
  }

  let nextArtifacts
  let rollbackArtifacts = null
  const changedNames = []

  if (Array.isArray(artifacts) && artifacts.length > 0) {
    rollbackArtifacts = [...new Set(artifacts)]
    for (const name of rollbackArtifacts) {
      if (!isAllowedArtifact(name)) {
        return { ok: false, status: 400, error: '非法回滚文件名: ' + name }
      }
      if (!Object.hasOwn(targetLoaded.manifest.artifacts, name)) {
        return { ok: false, status: 422, error: `目标版本 ${targetVersion} 不含指定文件: ${name}` }
      }
    }
    nextArtifacts = { ...current.artifacts }
    for (const name of rollbackArtifacts) {
      const targetEntry = targetLoaded.manifest.artifacts[name]
      if (nextArtifacts[name]?.sha256 !== targetEntry.sha256) {
        changedNames.push(name)
      }
      nextArtifacts[name] = { ...targetEntry }
    }
  } else {
    nextArtifacts = { ...targetLoaded.manifest.artifacts }
    const allKeys = new Set([...Object.keys(current.artifacts), ...Object.keys(nextArtifacts)])
    for (const name of allKeys) {
      if (current.artifacts[name]?.sha256 !== nextArtifacts[name]?.sha256) {
        changedNames.push(name)
      }
    }
  }

  // Snapshot non-loss guard: rollback MUST NOT lose any saved snapshots.
  const snapCheck = await verifyNoSavedSnapshotLoss(bucket, current.artifacts, nextArtifacts)
  if (!snapCheck.ok) {
    return {
      ok: false,
      status: 409,
      code: 'SNAPSHOT_LOSS_BLOCKED',
      error: `拒绝回滚：目标版本缺少当前已保存快照（${snapCheck.lost.slice(0, 5).join(', ')}）`,
      lostSnapshots: snapCheck.lost,
    }
  }

  // Cross-validate music core store if music files are present and changed.
  const touchesMusic = changedNames.some(
    (n) => n === 'music-index.json' || n === 'music-notes.json' || isMusicSnapshotArtifact(n),
  )
  if (touchesMusic && Object.hasOwn(nextArtifacts, 'music-index.json')) {
    try {
      const idxObj = await bucket.get(nextArtifacts['music-index.json'].blobKey)
      const indexDoc = JSON.parse(await readR2ObjectText(idxObj))
      const notesDoc = Object.hasOwn(nextArtifacts, 'music-notes.json')
        ? JSON.parse(await readR2ObjectText(await bucket.get(nextArtifacts['music-notes.json'].blobKey)))
        : null
      const archives = {}
      for (const relPath of referencedSnapshotFiles(indexDoc)) {
        const entry = nextArtifacts[relPath]
        if (!entry) {
          return { ok: false, status: 422, error: `回滚后缺少引用的月度冷档: ${relPath}` }
        }
        const ym = relPath.slice('music-snapshots/'.length, -'.json'.length)
        archives[ym] = JSON.parse(await readR2ObjectText(await bucket.get(entry.blobKey)))
      }
      validateMusicStoreCrossRefs(indexDoc, notesDoc, archives)
    } catch (e) {
      return { ok: false, status: 422, error: `回滚目标音乐数据交叉校验失败: ${e.message}` }
    }
  }

  // Verify every blob in nextArtifacts exists before committing.
  for (const [name, entry] of Object.entries(nextArtifacts)) {
    const h = await bucket.head(entry.blobKey)
    if (!h) {
      return { ok: false, status: 422, error: `回滚产物内容对象缺失: ${name} (${entry.blobKey})` }
    }
  }

  const encoder = new TextEncoder()
  const nextGeneration = current.generation + 1
  const publishedAt = new Date().toISOString()
  const version = await generateVersionId(nextGeneration, publishedAt, nextArtifacts)
  const manifestKey = manifestKeyForVersion(version)

  const manifestDoc = {
    schema: MANIFEST_SCHEMA,
    version,
    generation: nextGeneration,
    parentVersion: current.version,
    publishedAt,
    kind: 'rollback',
    rollbackFrom: current.version,
    rollbackTarget: targetVersion,
    rollbackArtifacts,
    reason: cleanReason,
    changed: changedNames,
    artifacts: nextArtifacts,
  }
  const manifestBytes = encoder.encode(JSON.stringify(manifestDoc) + '\n')
  const manifestSha256 = await sha256Hex(manifestBytes)

  try {
    const manifestPut = await putConditional(bucket, manifestKey, manifestBytes, {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: {
        version,
        generation: String(nextGeneration),
        sha256: manifestSha256,
        kind: 'rollback',
        rollbackTarget: targetVersion,
      },
      onlyIf: { etagDoesNotMatch: '*' },
    })
    if (!manifestPut.ok) {
      return { ok: false, status: 412, code: 'MANIFEST_COLLISION', error: '回滚 manifest 键冲突' }
    }
  } catch (e) {
    return { ok: false, status: 500, code: 'MANIFEST_WRITE_FAILED', error: e.message || '回滚 manifest 写入失败' }
  }

  const currentDoc = {
    schema: MANIFEST_SCHEMA,
    version,
    generation: nextGeneration,
    manifestKey,
    manifestSha256,
    parentVersion: current.version,
    publishedAt,
    kind: 'rollback',
    rollbackFrom: current.version,
    rollbackTarget: targetVersion,
    rollbackArtifacts,
    artifacts: nextArtifacts,
  }
  const currentBytes = encoder.encode(JSON.stringify(currentDoc) + '\n')

  try {
    const casRes = await putConditional(bucket, CURRENT_POINTER_KEY, currentBytes, {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'no-store',
      },
      customMetadata: {
        version,
        generation: String(nextGeneration),
        manifestSha256,
        kind: 'rollback',
      },
      onlyIf: { etagMatches: current.casEtag },
    })
    if (!casRes.ok) {
      return {
        ok: false,
        status: 412,
        code: 'CAS_CONFLICT',
        error: '并发冲突（回滚切换 current 指针时 CAS 失败，原版本保持不变）',
        attemptedVersion: version,
        committed: false,
      }
    }
    return {
      ok: true,
      status: 200,
      version,
      generation: nextGeneration,
      parentVersion: current.version,
      rollbackFrom: current.version,
      rollbackTarget: targetVersion,
      rollbackArtifacts,
      reason: cleanReason,
      manifestKey,
      manifestSha256,
      currentEtag: r2ObjectHttpEtag(casRes.object, manifestSha256),
      changed: changedNames,
      preservedSnapshotsCount: snapCheck.preservedCount,
      artifactsCount: Object.keys(nextArtifacts).length,
    }
  } catch (e) {
    return {
      ok: false,
      status: 500,
      code: 'CURRENT_CAS_ERROR',
      error: e.message || '回滚切换 current 指针异常',
      committed: false,
    }
  }
}

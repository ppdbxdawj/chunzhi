// Transactional Edge Publisher & Rollback Client for Chunzhi Data Plane.
// Features:
//   - O(1) state probing via GET /_edge/current (avoids per-file HEAD probing of historical snapshots/diffs)
//   - Automatic legacy fallback to HEAD /news/<name> for legacy R2 keys or older workers
//   - Optimistic concurrency covering ALL locked truth sources (including skipped unchanged files via preconditions)
//   - Safe derived-projection lock binding for music/* when absent from legacy syncRemoteStore lock files
//   - Immutable per-snapshot non-overwrite protection (same sha256 -> skip; different sha256 -> fail)
//   - Bounded retries on transient network/5xx/429 errors with uncertain-commit idempotency detection
//   - Read-after-write verification (SHA-256 + R2 layer + manifest version)
//   - Controlled, explicit-version verifiable rollback client

import {
  isImmutableMusicPublicArtifact,
  isMusicPublicArtifact,
} from '../../infra/edge/artifacts.mjs'
import { sha256HexSync } from './plan.mjs'

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isPermanentConfig503(status, payload) {
  if (status !== 503) return false
  const msg = String(payload?.error || '')
  return /CHUNZHI_PUBLISH_TOKEN|CHUNZHI_ROLLBACK_TOKEN|DATA_BUCKET|未配置|未绑定/.test(msg)
}

function isRetryableStatus(status, payload) {
  if (status === 429) return true
  if (status >= 500 && status <= 599) return !isPermanentConfig503(status, payload)
  return false
}

function parseExpectedLocks(expectedLocks) {
  if (!expectedLocks || typeof expectedLocks !== 'object') return null
  const locks =
    expectedLocks.locks && typeof expectedLocks.locks === 'object'
      ? expectedLocks.locks
      : expectedLocks
  const version =
    expectedLocks.version ??
    expectedLocks.manifestVersion ??
    expectedLocks.current?.version ??
    null
  const generation =
    expectedLocks.generation ??
    expectedLocks.current?.generation ??
    null
  const currentEtag =
    expectedLocks.currentEtag ??
    expectedLocks.current?.etag ??
    ''
  return { locks, version, generation, currentEtag }
}

function assertAuthConfig(edgeUrl, token) {
  if (!edgeUrl) throw new Error('请通过 --url 或环境变量 CHUNZHI_EDGE_URL 指定边缘服务地址')
  if (!token || token.length < 16) {
    throw new Error('请通过环境变量 CHUNZHI_PUBLISH_TOKEN 提供不少于 16 位的发布密钥')
  }
  return String(edgeUrl).replace(/\/$/, '')
}

async function fetchJsonWithRetry(request, url, init, { maxRetries = 2, retryDelayMs = 50 } = {}) {
  let attempt = 0
  let lastError = null
  while (attempt <= maxRetries) {
    attempt++
    try {
      const res = await request(url, init)
      const payload = await res.json().catch(() => ({}))
      if (isRetryableStatus(res.status, payload) && attempt <= maxRetries) {
        await sleep(retryDelayMs * (1 << (attempt - 1)))
        continue
      }
      return { res, payload, attempts: attempt }
    } catch (err) {
      lastError = err
      if (attempt <= maxRetries) {
        await sleep(retryDelayMs * (1 << (attempt - 1)))
        continue
      }
      throw lastError
    }
  }
  throw lastError || new Error('边缘请求重试耗尽')
}

export async function fetchEdgeCurrent({ edgeUrl, token, request = fetch, maxRetries = 2, retryDelayMs = 50 } = {}) {
  const base = assertAuthConfig(edgeUrl, token)
  const { res, payload } = await fetchJsonWithRetry(
    request,
    `${base}/_edge/current`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Cache-Control': 'no-cache',
      },
    },
    { maxRetries, retryDelayMs },
  )
  if (res.status === 404 || res.status === 405) {
    return null
  }
  if (!res.ok || !payload.ok) {
    throw new Error(`探测边缘当前版本失败 (HTTP ${res.status}): ${payload.error || '未知错误'}`)
  }
  return payload
}

export async function listEdgeVersions({ edgeUrl, token, limit = 20, request = fetch } = {}) {
  const base = assertAuthConfig(edgeUrl, token)
  const res = await request(`${base}/_edge/versions?limit=${encodeURIComponent(limit)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Cache-Control': 'no-cache',
    },
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok || !payload.ok) {
    throw new Error(`查询边缘版本列表失败 (HTTP ${res.status}): ${payload.error || '未知错误'}`)
  }
  return payload
}

export async function fetchEdgeVersion({ edgeUrl, token, version, verify = true, request = fetch } = {}) {
  const base = assertAuthConfig(edgeUrl, token)
  if (!version) throw new Error('请指定 version')
  const qs = verify ? '?verify=1' : ''
  const res = await request(`${base}/_edge/versions/${encodeURIComponent(version)}${qs}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Cache-Control': 'no-cache',
    },
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok || !payload.ok) {
    throw new Error(`读取边缘版本详情失败 (HTTP ${res.status}): ${payload.error || '未知错误'}`)
  }
  return payload
}

async function headProbeWithRetry(request, url, { maxRetries = 2, retryDelayMs = 50 } = {}) {
  let attempt = 0
  let lastError = null
  while (attempt <= maxRetries) {
    attempt++
    try {
      const res = await request(url, {
        method: 'HEAD',
        headers: { 'Cache-Control': 'no-cache' },
      })
      if ((res.status === 429 || res.status >= 500) && attempt <= maxRetries) {
        await sleep(retryDelayMs * (1 << (attempt - 1)))
        continue
      }
      return res
    } catch (err) {
      lastError = err
      if (attempt <= maxRetries) {
        await sleep(retryDelayMs * (1 << (attempt - 1)))
        continue
      }
      throw lastError
    }
  }
  throw lastError || new Error('HEAD 探测重试耗尽')
}

export async function publishToEdge({
  edgeUrl,
  token,
  items,
  expectedLocks = null,
  force = false,
  verify = true,
  maxRetries = 2,
  retryDelayMs = 50,
  request = fetch,
} = {}) {
  const base = assertAuthConfig(edgeUrl, token)
  const parsedLocks = parseExpectedLocks(expectedLocks)
  const retryOpts = { maxRetries: Math.max(0, Number(maxRetries) || 0), retryDelayMs: Math.max(0, Number(retryDelayMs) || 0) }

  // Step 1: O(1) probe of current manifest state via GET /_edge/current.
  // Falls back transparently to per-item HEAD only for legacy keys or non-transactional workers.
  const currentState = await fetchEdgeCurrent({ edgeUrl: base, token, request, ...retryOpts })
  const probedCache = new Map()

  const probeLive = async (name) => {
    if (probedCache.has(name)) return probedCache.get(name)
    if (currentState && currentState.artifacts && Object.hasOwn(currentState.artifacts, name)) {
      const entry = currentState.artifacts[name]
      const info = {
        exists: true,
        layer: 'r2',
        etag: entry.etag || '',
        sha256: entry.sha256 || '',
        stamp: entry.stamp || '',
      }
      probedCache.set(name, info)
      return info
    }
    // Avoid probing historical/new files when currentState already proves no legacy news/* keys exist,
    // or for brand-new music/* public projections on a manifest-backed bucket (server Phase 1 still guards legacy keys).
    if (currentState && (currentState.hasLegacyKeys === false || (currentState.hasCurrent && isMusicPublicArtifact(name)))) {
      const info = { exists: false, layer: '', etag: '', sha256: '', stamp: '' }
      probedCache.set(name, info)
      return info
    }

    const headRes = await headProbeWithRetry(request, `${base}/news/${name}`, retryOpts)
    if (headRes.status >= 500) {
      throw new Error(`探测线上版本失败 (${name}): HTTP ${headRes.status}`)
    }
    const layer = headRes.headers.get('x-chunzhi-layer') || ''
    const etag = layer === 'r2' ? headRes.headers.get('etag') || '' : ''
    const sha256 = layer === 'r2' ? headRes.headers.get('x-chunzhi-sha256') || '' : ''
    const stamp = layer === 'r2' ? headRes.headers.get('x-chunzhi-stamp') || '' : ''
    const info = { exists: layer === 'r2', layer, etag, sha256, stamp }
    probedCache.set(name, info)
    return info
  }

  // Step 2: Enforce top-level generation/version/currentEtag locks (when present in expectedLocks).
  if (!force && parsedLocks && currentState) {
    if (parsedLocks.generation != null && currentState.generation !== parsedLocks.generation) {
      throw new Error(
        `R2 并发版本冲突 (current generation): 读取代数 ${parsedLocks.generation} 与当前线上代数 ${currentState.generation} 不一致`,
      )
    }
    if (parsedLocks.version != null) {
      const liveVer = currentState.version || 'none'
      if (liveVer !== parsedLocks.version) {
        throw new Error(
          `R2 并发版本冲突 (current version): 读取版本 ${parsedLocks.version} 与当前线上版本 ${liveVer} 不一致`,
        )
      }
    }
    if (parsedLocks.currentEtag) {
      const liveCurEtag = currentState.hasCurrent ? currentState.currentEtag || '' : 'none'
      if (liveCurEtag !== parsedLocks.currentEtag) {
        throw new Error(
          `R2 并发版本冲突 (current ETag): 读取指针 ${parsedLocks.currentEtag} 与当前线上指针 ${liveCurEtag || '(空)'} 不一致`,
        )
      }
    }
  }

  // Step 3: Verify ALL locked truth sources from expectedLocks (including skipped unchanged files!)
  // and bind them into server-side preconditions so races on skipped truth sources are rejected with 412.
  const preconditionsByName = new Map()
  if (!force && parsedLocks) {
    for (const [lockedName, pinned] of Object.entries(parsedLocks.locks)) {
      const pinnedEtag = pinned?.etag || 'none'
      const live = await probeLive(lockedName)
      if (pinnedEtag === 'none') {
        if (live.layer === 'r2') {
          throw new Error(`R2 并发版本冲突 (${lockedName}): 读取时对象不存在，发布前已被其他写入创建`)
        }
      } else if (live.layer !== 'r2' || live.etag !== pinnedEtag) {
        throw new Error(
          `R2 并发版本冲突 (${lockedName}): 读取版本 ${pinnedEtag} 与当前线上版本 ${live.layer === 'r2' ? live.etag || '(空)' : 'none'} 不一致`,
        )
      }
      preconditionsByName.set(lockedName, pinnedEtag)
    }
  }

  // Determine whether derived music/* artifacts absent from legacy lock files are safely authorized:
  // Either expectedLocks binds top-level current generation/version/etag, OR both truth sources
  // (music-index.json + music-notes.json) are present in the batch and strictly locked in expectedLocks.
  const hasTopLevelLock = Boolean(
    parsedLocks && (parsedLocks.version != null || parsedLocks.generation != null || parsedLocks.currentEtag),
  )
  const musicCoreLocked = Boolean(
    parsedLocks &&
      Object.hasOwn(parsedLocks.locks, 'music-index.json') &&
      Object.hasOwn(parsedLocks.locks, 'music-notes.json'),
  )
  const derivedMusicAuthorized = hasTopLevelLock || musicCoreLocked

  // Step 4: Partition items into toUpload vs skipped while enforcing immutable-snapshot non-overwrite rules.
  const toUpload = []
  const skipped = []

  for (const item of items) {
    const live = await probeLive(item.name)

    // Immutable per-snapshot / per-diff public music artifacts:
    // - Identical existing object -> idempotent skip (never conflict)
    // - Different content at same path -> fail closed (never overwrite)
    if (isImmutableMusicPublicArtifact(item.name) && live.exists) {
      if (live.sha256 && live.sha256 === item.sha256) {
        skipped.push({ name: item.name, sha256: item.sha256, etag: live.etag })
        continue
      }
      if (live.sha256 && live.sha256 !== item.sha256) {
        throw new Error(`不可变音乐快照/差异冲突 (${item.name}): 线上已存在不同内容，拒绝覆盖同名独立快照`)
      }
    }

    if (!force && parsedLocks) {
      if (Object.hasOwn(parsedLocks.locks, item.name)) {
        const pinned = parsedLocks.locks[item.name]
        const pinnedEtag = pinned?.etag || 'none'
        if (pinned?.layer === 'r2' && pinned.sha256 && pinned.sha256 === item.sha256) {
          skipped.push({ name: item.name, sha256: item.sha256, etag: pinnedEtag })
          continue
        }
        toUpload.push({
          name: item.name,
          body: item.body,
          ifMatch: pinnedEtag,
          ...(item.contentType ? { contentType: item.contentType } : {}),
        })
        continue
      }

      if (isMusicPublicArtifact(item.name) && derivedMusicAuthorized) {
        if (live.exists && live.sha256 && live.sha256 === item.sha256) {
          skipped.push({ name: item.name, sha256: item.sha256, etag: live.etag })
          continue
        }
        toUpload.push({
          name: item.name,
          body: item.body,
          ifMatch: live.exists && live.etag ? live.etag : 'none',
          ...(item.contentType ? { contentType: item.contentType } : {}),
        })
        continue
      }

      // Strict default for any other file absent from lock-file: must not exist in R2.
      if (live.layer === 'r2') {
        throw new Error(`R2 并发版本冲突 (${item.name}): 读取时对象不存在，发布前已被其他写入创建`)
      }
      toUpload.push({
        name: item.name,
        body: item.body,
        ifMatch: 'none',
        ...(item.contentType ? { contentType: item.contentType } : {}),
      })
      continue
    }

    if (!force && live.layer === 'r2' && live.sha256 && live.sha256 === item.sha256) {
      skipped.push({ name: item.name, sha256: item.sha256, etag: live.etag })
      continue
    }
    const ifMatch = force ? '' : live.layer === 'r2' && live.etag ? live.etag : 'none'
    toUpload.push({
      name: item.name,
      body: item.body,
      ...(ifMatch ? { ifMatch } : {}),
      ...(item.contentType ? { contentType: item.contentType } : {}),
    })
  }

  // Step 5: Atomic transactional POST /_edge/publish with transient retries and uncertain-commit recovery.
  let uploaded = []
  let commitMeta = {
    version: currentState?.version || null,
    generation: currentState?.generation || 0,
    manifestKey: currentState?.manifestKey || null,
    manifestSha256: currentState?.manifestSha256 || null,
    currentEtag: currentState?.currentEtag || '',
    attempts: 0,
  }

  if (toUpload.length) {
    const uploadedNames = new Set(toUpload.map((x) => x.name))
    const extraPreconditions = []
    for (const [name, ifMatch] of preconditionsByName.entries()) {
      if (!uploadedNames.has(name)) {
        extraPreconditions.push({ name, ifMatch })
      }
    }

    const requestBody = { items: toUpload }
    if (currentState) {
      if (extraPreconditions.length) requestBody.preconditions = extraPreconditions
      if (!force) {
        if (parsedLocks?.version != null) {
          requestBody.expectedVersion = parsedLocks.version
        }
        if (parsedLocks?.generation != null) {
          requestBody.expectedGeneration = parsedLocks.generation
        } else {
          requestBody.expectedGeneration = currentState.generation
        }
        if (parsedLocks?.currentEtag) {
          requestBody.expectedCurrentEtag = parsedLocks.currentEtag
        } else {
          requestBody.expectedCurrentEtag = currentState.hasCurrent ? currentState.currentEtag : 'none'
        }
      }
    }

    const publishUrl = `${base}/_edge/publish${force ? '?force=1' : ''}`
    const serializedBody = JSON.stringify(requestBody)
    let attempt = 0
    let committed = false
    let lastError = null

    while (attempt <= retryOpts.maxRetries) {
      attempt++
      try {
        const res = await request(publishUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json; charset=utf-8',
          },
          body: serializedBody,
        })
        const payload = await res.json().catch(() => ({}))
        if (res.ok && payload.ok) {
          uploaded = payload.results || []
          commitMeta = {
            version: payload.version ?? commitMeta.version,
            generation: payload.generation ?? commitMeta.generation,
            manifestKey: payload.manifestKey ?? commitMeta.manifestKey,
            manifestSha256: payload.manifestSha256 ?? commitMeta.manifestSha256,
            currentEtag: payload.currentEtag ?? commitMeta.currentEtag,
            attempts: attempt,
          }
          committed = true
          break
        }
        if (isRetryableStatus(res.status, payload) && attempt <= retryOpts.maxRetries) {
          await sleep(retryOpts.retryDelayMs * (1 << (attempt - 1)))
          continue
        }
        throw new Error(`边缘发布失败 (HTTP ${res.status}): ${payload.error || '未知错误'}`)
      } catch (err) {
        lastError = err
        // Non-retryable HTTP errors already formatted above must fail fast!
        if (/^边缘发布失败 \(HTTP \d+\):/.test(String(err?.message || ''))) {
          throw err
        }
        // Network failure with uncertain outcome: check whether the atomic CAS commit actually landed on Edge!
        if (currentState) {
          try {
            const after = await fetchEdgeCurrent({ edgeUrl: base, token, request, maxRetries: 0, retryDelayMs: 0 })
            if (
              after?.hasCurrent &&
              after.generation > currentState.generation &&
              toUpload.every((u) => {
                const planned = items.find((x) => x.name === u.name)
                return after.artifacts?.[u.name]?.sha256 === planned?.sha256
              })
            ) {
              uploaded = toUpload.map((u) => {
                const entry = after.artifacts[u.name]
                return {
                  ok: true,
                  status: 200,
                  name: u.name,
                  unchanged: false,
                  etag: entry.etag,
                  stamp: entry.stamp || '',
                  sha256: entry.sha256,
                  blobKey: entry.blobKey,
                }
              })
              commitMeta = {
                version: after.version,
                generation: after.generation,
                manifestKey: after.manifestKey,
                manifestSha256: after.manifestSha256,
                currentEtag: after.currentEtag,
                attempts: attempt,
              }
              committed = true
              break
            }
          } catch {
            // Re-probe also failed; proceed to standard bounded retry below.
          }
        }
        if (attempt <= retryOpts.maxRetries) {
          await sleep(retryOpts.retryDelayMs * (1 << (attempt - 1)))
          continue
        }
        throw lastError
      }
    }
    if (!committed) {
      throw lastError || new Error('边缘发布失败')
    }
  }

  // Step 6: Read-After-Write verification (EDITOR.md discipline + manifest version check).
  if (verify && uploaded.length) {
    for (const done of uploaded) {
      const planned = items.find((x) => x.name === done.name)
      const checkRes = await request(`${base}/news/${done.name}`, {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      })
      if (!checkRes.ok) {
        throw new Error(`读后核验失败: ${done.name} 返回 HTTP ${checkRes.status}`)
      }
      if (checkRes.headers.get('x-chunzhi-layer') !== 'r2') {
        throw new Error(`读后核验未命中 R2 层: ${done.name}`)
      }
      if (commitMeta.version) {
        const liveVer = checkRes.headers.get('x-chunzhi-version')
        if (liveVer && liveVer !== commitMeta.version) {
          throw new Error(`读后核验版本不一致 (${done.name}): 期望 ${commitMeta.version}，实际 ${liveVer}`)
        }
      }
      const liveText = await checkRes.text()
      if (sha256HexSync(liveText) !== planned.sha256) {
        throw new Error(`读后核验哈希不一致: ${done.name}`)
      }
    }
  }

  return {
    ok: true,
    total: items.length,
    uploadedCount: uploaded.length,
    skippedCount: skipped.length,
    uploaded,
    skipped,
    version: commitMeta.version,
    generation: commitMeta.generation,
    manifestKey: commitMeta.manifestKey,
    manifestSha256: commitMeta.manifestSha256,
    currentEtag: commitMeta.currentEtag,
    attempts: commitMeta.attempts,
  }
}

export async function rollbackEdge({
  edgeUrl,
  token,
  targetVersion,
  expectedCurrentVersion = '',
  expectedGeneration = null,
  expectedCurrentEtag = '',
  confirm = '',
  reason = '',
  artifacts = null,
  verify = true,
  request = fetch,
} = {}) {
  const base = assertAuthConfig(edgeUrl, token)
  if (!targetVersion) throw new Error('请明确指定回滚目标版本 targetVersion')
  if (!confirm) throw new Error('请提供显式回滚确认字段 confirm')
  if (!reason || !String(reason).trim()) throw new Error('请提供回滚说明 reason')

  let boundVersion = expectedCurrentVersion
  let boundGeneration = expectedGeneration
  let boundEtag = expectedCurrentEtag

  if (!boundVersion && boundGeneration == null && !boundEtag) {
    const cur = await fetchEdgeCurrent({ edgeUrl: base, token, request, maxRetries: 0 })
    if (!cur?.hasCurrent) {
      throw new Error('边缘存储尚未建立任何版本，无法回滚')
    }
    boundVersion = cur.version
    boundGeneration = cur.generation
    boundEtag = cur.currentEtag
  }

  const res = await request(`${base}/_edge/rollback`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      targetVersion,
      ...(boundVersion ? { expectedCurrentVersion: boundVersion } : {}),
      ...(boundGeneration != null ? { expectedGeneration: boundGeneration } : {}),
      ...(boundEtag ? { expectedCurrentEtag: boundEtag } : {}),
      confirm,
      reason,
      ...(Array.isArray(artifacts) && artifacts.length ? { artifacts } : {}),
    }),
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok || !payload.ok) {
    throw new Error(`边缘回滚失败 (HTTP ${res.status}): ${payload.error || '未知错误'}`)
  }

  if (verify) {
    const liveCur = await fetchEdgeCurrent({ edgeUrl: base, token, request, maxRetries: 0 })
    if (!liveCur?.hasCurrent || liveCur.version !== payload.version || liveCur.generation !== payload.generation) {
      throw new Error(`回滚后核验失败: 期望生效版本 ${payload.version}，实际 ${liveCur?.version || 'none'}`)
    }
    const targetDetail = await fetchEdgeVersion({ edgeUrl: base, token, version: targetVersion, verify: false, request })
    const toCheck = Array.isArray(payload.changed) ? payload.changed : []
    for (const name of toCheck) {
      const expectedSha = targetDetail.manifest.artifacts[name]?.sha256
      if (!expectedSha) continue
      const getRes = await request(`${base}/news/${name}`, {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      })
      if (!getRes.ok) {
        throw new Error(`回滚读后核验失败 (${name}): HTTP ${getRes.status}`)
      }
      if (getRes.headers.get('x-chunzhi-version') !== payload.version) {
        throw new Error(`回滚读后核验版本不一致 (${name})`)
      }
      const text = await getRes.text()
      if (sha256HexSync(text) !== expectedSha) {
        throw new Error(`回滚读后核验哈希不一致 (${name})`)
      }
    }
  }

  return payload
}

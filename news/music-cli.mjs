#!/usr/bin/env node
// Production CLI for Chunzhi Listening Journal (纯稚听歌记) v2.
// Zero third-party dependencies. Supports read-only Qishui share-page fetch, offline ingest,
// note upsert, strict Schema v2 validation, and legacy root edition.json compatibility derivation.

import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import {
  MUSIC_SCHEMA,
  applyObservations,
  buildMusicRss,
  computeSemanticTrackHash,
  computeTrackHash,
  deriveLegacyEdition,
  formatBjtStamp,
  playlistIdOf,
  referencedSnapshotFiles,
  sanitizeTrack,
  upsertNote,
  validateMusicIndex,
  validateMusicNotes,
  validateMusicSnapshotArchive,
  validateMusicStoreCrossRefs,
} from './music-core.js'
import {
  buildMusicArtifacts,
  isImmutableMusicArtifactPath,
} from '../src/features/music/artifacts.mjs'
import {
  loadAllMonthlyArchives,
  planMusicArtifactWrites,
  verifyMonthlyArchiveImmutabilityOnDisk,
  verifyMusicArtifactsOnDisk,
  writeMusicArtifactsAtomic,
} from '../src/features/music/storage.mjs'

import { fetchPlaylistPublic } from '../collectors/music/qishui.mjs'
export { fetchPlaylistPublic }

async function writeAtomic(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true })
  const tmp = join(dirname(filePath), `.music-cli-${randomUUID()}.tmp`)
  try {
    await writeFile(tmp, content, 'utf8')
    await rename(tmp, filePath)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
}

function pathsFor(newsDir) {
  const dir = resolve(newsDir || new URL('.', import.meta.url).pathname)
  return {
    newsDir: dir,
    rootDir: resolve(dir, '..'),
    indexPath: join(dir, 'music-index.json'),
    notesPath: join(dir, 'music-notes.json'),
    rssPath: join(dir, 'music.xml'),
    snapshotsDir: join(dir, 'music-snapshots'),
    compatPath: join(resolve(dir, '..'), 'edition.json'),
  }
}

export async function loadMusicStore(newsDir) {
  const paths = pathsFor(newsDir)
  const index = JSON.parse(await readFile(paths.indexPath, 'utf8'))
  const notes = JSON.parse(await readFile(paths.notesPath, 'utf8'))
  const archives = await loadAllMonthlyArchives(paths.snapshotsDir)
  return { paths, index, notes, archives }
}

export async function validateStore(newsDir, { checkCompat = true, checkRss = true, checkArtifacts = 'auto' } = {}) {
  const { paths, index, notes, archives } = await loadMusicStore(newsDir)
  validateMusicStoreCrossRefs(index, notes, archives)

  // Always build layered projection in memory to verify path safety, safeId uniqueness, and latest.json contract.
  const artifacts = buildMusicArtifacts(index, notes, archives)
  let artifactsPresent = false
  let artifactsSynced = false
  if (checkArtifacts !== false) {
    const check = await verifyMusicArtifactsOnDisk(paths.newsDir, artifacts, {
      requirePresent: checkArtifacts === true,
    })
    artifactsPresent = check.present
    artifactsSynced = check.synced
  }

  let compatSynced = true
  if (checkCompat) {
    const expected = JSON.stringify(deriveLegacyEdition(index, notes))
    try {
      const actual = JSON.stringify(JSON.parse(await readFile(paths.compatPath, 'utf8')))
      compatSynced = actual === expected
    } catch {
      compatSynced = false
    }
    if (!compatSynced) {
      throw new Error('根目录 edition.json 与单一真源不同步，请运行: node music-cli.mjs derive-compat')
    }
  }

  let rssSynced = true
  if (checkRss) {
    const expectedRss = buildMusicRss(index, notes)
    try {
      const actualRss = await readFile(paths.rssPath, 'utf8')
      rssSynced = actualRss === expectedRss
    } catch {
      rssSynced = false
    }
    if (!rssSynced) {
      throw new Error('news/music.xml 与单一真源不同步，请运行: node music-cli.mjs derive-rss')
    }
  }

  return {
    ok: true,
    snapshots: index.snapshots.length,
    notes: notes.items.length,
    archives: Object.keys(archives).length,
    checks: index.checks.length,
    artifactCount: artifacts.size,
    artifactsPresent,
    artifactsSynced,
    compatSynced,
    rssSynced,
  }
}

function normalizeManualTracks(raw) {
  const list = Array.isArray(raw) ? raw : raw?.tracks
  if (!Array.isArray(list) || !list.length) throw new Error('离线录入文件须包含非空 tracks 数组')
  let songPos = 0
  const videoPositions = []
  const tracks = list.map((item, idx) => {
    const pos = idx + 1
    const kind = item.kind === 'video' ? 'video' : 'track'
    if (kind === 'video') videoPositions.push(pos)
    else songPos++
    return sanitizeTrack(
      {
        pos,
        ...(kind === 'video' ? {} : { songPos }),
        mediaId: item.mediaId ? String(item.mediaId) : '',
        kind,
        title: String(item.title || '').trim(),
        artist: String(item.artist || '').trim(),
        ...(item.version ? { version: String(item.version).trim() } : {}),
        ...(item.album ? { album: String(item.album).trim() } : {}),
        ...(Number.isFinite(item.durationMs) ? { durationMs: Math.round(item.durationMs) } : {}),
      },
      pos,
    )
  })
  return {
    ok: true,
    status: 'ok',
    counts: {
      total: tracks.length,
      songs: tracks.length - videoPositions.length,
      videos: videoPositions.length,
      videoPositions,
    },
    trackHash: computeTrackHash(tracks),
    semanticHash: computeSemanticTrackHash(tracks),
    tracks,
  }
}

// Safe crash-consistent atomic write order with pre-write immutability enforcement:
// 0. Pre-flight cross-validation + immutability checks on both monthly archives and news/music/ leaves
// 1. Immutable layered leaves (music/snapshots/**, music/diffs/**) & monthly compatibility archives (music-snapshots/YYYY-MM.json)
// 2. music-notes.json (when notes changed)
// 3. music-index.json (only after all referenced archives & notes are safely on disk)
// 4. Mutable layered projections (music/timeline/**, music/latest.json), music.xml & legacy compat edition.json
export async function persistResult(
  paths,
  result,
  notesDoc,
  { writeNotes = false, writeRss = true, writeCompat = writeNotes, writeArtifacts = true } = {},
) {
  const newsDir = resolve(paths.newsDir || dirname(paths.indexPath))
  validateMusicStoreCrossRefs(result.index, notesDoc || null, result.archives)

  // Pre-write immutability checks BEFORE touching any file on disk.
  await verifyMonthlyArchiveImmutabilityOnDisk(paths.snapshotsDir, result.updatedMonths || [], result.archives)

  let immutableArtifacts = null
  let mutableArtifacts = null
  if (writeArtifacts) {
    const allArtifacts = buildMusicArtifacts(result.index, notesDoc || null, result.archives)
    // Validates path boundaries, symlinks, and rejects any conflicting overwrite of existing immutable files.
    await planMusicArtifactWrites(newsDir, allArtifacts)
    immutableArtifacts = new Map()
    mutableArtifacts = new Map()
    for (const [k, v] of allArtifacts.entries()) {
      if (isImmutableMusicArtifactPath(k)) immutableArtifacts.set(k, v)
      else mutableArtifacts.set(k, v)
    }
  }

  // Phase 1: immutable independent snapshot/diff files + monthly compatibility archives
  if (immutableArtifacts && immutableArtifacts.size) {
    await writeMusicArtifactsAtomic(newsDir, immutableArtifacts)
  }
  for (const ym of result.updatedMonths || []) {
    const archPath = join(paths.snapshotsDir, `${ym}.json`)
    await writeAtomic(archPath, JSON.stringify(result.archives[ym], null, 2) + '\n')
  }

  // Phase 2: core truth-source JSONs
  if (writeNotes && notesDoc) {
    await writeAtomic(paths.notesPath, JSON.stringify(notesDoc, null, 2) + '\n')
  }
  await writeAtomic(paths.indexPath, JSON.stringify(result.index, null, 2) + '\n')

  // Phase 3: mutable derived projections & feeds
  if (mutableArtifacts && mutableArtifacts.size) {
    await writeMusicArtifactsAtomic(newsDir, mutableArtifacts)
  }
  if (writeRss && notesDoc) {
    const rssXml = buildMusicRss(result.index, notesDoc)
    await writeAtomic(paths.rssPath, rssXml)
  }
  if (writeCompat && notesDoc) {
    const compat = deriveLegacyEdition(result.index, notesDoc)
    await writeAtomic(paths.compatPath, JSON.stringify(compat) + '\n')
  }
}

function sha256Hex(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
}

function lockEntryFromHeaders(headers, text = '') {
  const layer = headers?.get?.('x-chunzhi-layer') || ''
  const etag = layer === 'r2' ? headers?.get?.('etag') || '' : ''
  const headerSha = layer === 'r2' ? headers?.get?.('x-chunzhi-sha256') || '' : ''
  if (layer === 'r2' && etag) {
    return {
      layer: 'r2',
      etag,
      sha256: headerSha || (text ? sha256Hex(text) : ''),
    }
  }
  return { layer: 'none', etag: 'none', sha256: '' }
}

async function fetchJsonStrict(url, request, timeoutMs = 10000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await request(url, {
      headers: {
        'cache-control': 'no-cache',
        accept: 'application/json',
      },
      signal: controller.signal,
    })
    const layer = res.headers?.get?.('x-chunzhi-layer') || ''
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        layer,
        lock: { layer: 'none', etag: 'none', sha256: '' },
        reason: `HTTP ${res.status}`,
      }
    }
    const text = await res.text()
    const data = JSON.parse(text)
    return {
      ok: true,
      status: res.status,
      layer,
      lock: lockEntryFromHeaders(res.headers, text),
      data,
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      layer: '',
      lock: { layer: 'none', etag: 'none', sha256: '' },
      reason: err?.message || '网络请求或 JSON 解析失败',
    }
  } finally {
    clearTimeout(timer)
  }
}

async function probeHeadLock(url, request, timeoutMs = 10000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await request(url, {
      method: 'HEAD',
      headers: { 'cache-control': 'no-cache' },
      signal: controller.signal,
    })
    if (res.status >= 500) {
      return { ok: false, reason: `HTTP ${res.status}` }
    }
    if (res.status === 404) {
      return { ok: true, lock: { layer: 'none', etag: 'none', sha256: '' } }
    }
    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}` }
    }
    return { ok: true, lock: lockEntryFromHeaders(res.headers) }
  } catch (err) {
    return { ok: false, reason: err?.message || 'HEAD 探测失败' }
  } finally {
    clearTimeout(timer)
  }
}

function indexContentSignature(doc) {
  return JSON.stringify({
    playlists: doc.playlists,
    snapshots: doc.snapshots,
    curations: doc.curations,
  })
}

function compareIndexState(localIndex, remoteIndex) {
  // Reject split-brain clocks: checked newer while updated older (in either direction).
  if (remoteIndex.checked > localIndex.checked && remoteIndex.updated < localIndex.updated) {
    return {
      ok: false,
      reason: `远端 music-index.json checked(${remoteIndex.checked}) 较新但 updated(${remoteIndex.updated}) 落后于本地(${localIndex.updated})，存在版本分叉/回退风险，拒绝覆盖`,
    }
  }
  if (localIndex.checked > remoteIndex.checked && localIndex.updated < remoteIndex.updated) {
    return {
      ok: false,
      reason: `本地 music-index.json checked(${localIndex.checked}) 较新但 updated(${localIndex.updated}) 落后于远端(${remoteIndex.updated})，存在版本分叉/回退风险，拒绝覆盖`,
    }
  }

  const checkIndexSuperset = (loser, winner, winnerLabel) => {
    const winnerSnapIds = new Set(winner.snapshots.map(s => s.id))
    const lostSnaps = loser.snapshots.filter(s => !winnerSnapIds.has(s.id)).map(s => s.id)
    if (lostSnaps.length) {
      return {
        ok: false,
        reason: `${winnerLabel} music-index.json 缺少既有历史快照（${lostSnaps.slice(0, 3).join(', ')}），拒绝覆盖`,
      }
    }
    for (const [pid, lpl] of Object.entries(loser.playlists)) {
      const wpl = winner.playlists[pid]
      if (lpl.baselineSnapshotId && !wpl?.baselineSnapshotId) {
        return {
          ok: false,
          reason: `${winnerLabel} music-index.json 丢失歌单(${pid})已建立基线(${lpl.baselineSnapshotId})，拒绝覆盖`,
        }
      }
    }
    const available = new Set(referencedSnapshotFiles(winner))
    const missing = referencedSnapshotFiles(loser).find(name => !available.has(name))
    if (missing) return { ok: false, reason: `${winnerLabel} music-index.json 丢失历史月档引用 ${missing}，拒绝覆盖` }
    // If content-update timestamp did not advance, structural content must not silently diverge.
    if (winner.updated === loser.updated && indexContentSignature(winner) !== indexContentSignature(loser)) {
      return {
        ok: false,
        reason: `本地与远端 music-index.json updated(${winner.updated}) 相同但快照/基线/编排内容分叉，拒绝覆盖`,
      }
    }
    return { ok: true }
  }

  if (remoteIndex.checked === localIndex.checked && remoteIndex.updated === localIndex.updated) {
    if (JSON.stringify(localIndex) === JSON.stringify(remoteIndex)) {
      return { ok: true, winner: 'equal' }
    }
    return {
      ok: false,
      reason: `本地与远端 music-index.json 时间戳相同(${localIndex.checked})但内容分叉，拒绝覆盖`,
    }
  }

  if (remoteIndex.checked >= localIndex.checked && remoteIndex.updated >= localIndex.updated) {
    const sup = checkIndexSuperset(localIndex, remoteIndex, '远端')
    if (!sup.ok) return sup
    return { ok: true, winner: 'remote' }
  }

  const sup = checkIndexSuperset(remoteIndex, localIndex, '本地')
  if (!sup.ok) return sup
  return { ok: true, winner: 'local' }
}

function compareNotesState(localNotes, remoteNotes) {
  const checkNotesSuperset = (loser, winner, winnerLabel) => {
    const winnerByKey = new Map(winner.items.map(item => [item.key, item]))
    for (const l of loser.items) {
      const w = winnerByKey.get(l.key)
      if (!w) {
        return {
          ok: false,
          reason: `${winnerLabel} music-notes.json 缺少既有解读(${l.key})，拒绝覆盖`,
        }
      }
      if (w.rev < l.rev) {
        return {
          ok: false,
          reason: `${winnerLabel} music-notes.json 解读(${l.key}) rev 回退(${l.rev} -> ${w.rev})，拒绝覆盖`,
        }
      }
      if (w.rev === l.rev && JSON.stringify(w) !== JSON.stringify(l)) {
        return {
          ok: false,
          reason: `${winnerLabel} music-notes.json 解读(${l.key}) 同 rev(${l.rev}) 但内容分叉，拒绝覆盖`,
        }
      }
    }
    return { ok: true }
  }

  if (remoteNotes.updated === localNotes.updated) {
    if (JSON.stringify(localNotes) === JSON.stringify(remoteNotes)) {
      return { ok: true, winner: 'equal' }
    }
    return {
      ok: false,
      reason: `本地与远端 music-notes.json updated(${localNotes.updated}) 相同但内容分叉，拒绝覆盖`,
    }
  }

  if (remoteNotes.updated > localNotes.updated) {
    const sup = checkNotesSuperset(localNotes, remoteNotes, '远端')
    if (!sup.ok) return sup
    return { ok: true, winner: 'remote' }
  }

  const sup = checkNotesSuperset(remoteNotes, localNotes, '本地')
  if (!sup.ok) return sup
  return { ok: true, winner: 'local' }
}

function checkArchiveNonLoss(loserDoc, winnerDoc, relPath, winnerLabel) {
  if (!loserDoc?.snapshots) return { ok: true }
  for (const [sid, lEntry] of Object.entries(loserDoc.snapshots)) {
    const wEntry = winnerDoc?.snapshots?.[sid]
    if (!wEntry) {
      return {
        ok: false,
        reason: `${winnerLabel}月档 ${relPath} 缺少已有不可变快照(${sid})，拒绝覆盖`,
      }
    }
    if (lEntry.trackHash && wEntry.trackHash && lEntry.trackHash !== wEntry.trackHash) {
      return {
        ok: false,
        reason: `${winnerLabel}月档 ${relPath} 快照(${sid}) trackHash 冲突，拒绝覆盖`,
      }
    }
    if (lEntry.tracks?.length && wEntry.tracks?.length) {
      const lSem = lEntry.semanticHash || computeSemanticTrackHash(lEntry.tracks)
      const wSem = wEntry.semanticHash || computeSemanticTrackHash(wEntry.tracks)
      if (lSem !== wSem) {
        return {
          ok: false,
          reason: `${winnerLabel}月档 ${relPath} 快照(${sid}) semanticHash 冲突，拒绝覆盖`,
        }
      }
    }
  }
  return { ok: true }
}

// Pull and reconcile remote music-index, music-notes, and all referenced monthly archives
// from the Edge Worker before running scheduled patrols:
// - ALWAYS probes music-notes.json even when remote index is older or 404.
// - Fails closed on split-brain clocks (checked newer / updated older), snapshot loss, baseline loss,
//   note key/rev regression, or archive immutability conflicts without mutating local disk.
// - Captures exact live R2 ETag locks (remoteLocks) for read-to-publish optimistic concurrency binding.
export async function syncRemoteStore({ newsDir, edgeUrl, request = fetch, timeoutMs = 10000 } = {}) {
  const base = String(edgeUrl || '').trim().replace(/\/+$/, '')
  if (!base) {
    return { ok: false, action: 'skipped', reason: '未提供 Edge 地址' }
  }
  const { paths, index: localIndex, notes: localNotes, archives: localArchives } = await loadMusicStore(newsDir)
  validateMusicStoreCrossRefs(localIndex, localNotes, localArchives)

  const remoteLocks = {}

  // Step 1: Probe remote music-index.json
  const idxRes = await fetchJsonStrict(`${base}/news/music-index.json`, request, timeoutMs)
  let remoteIndex = null
  let indexWinner = 'local'

  if (!idxRes.ok) {
    if (idxRes.status !== 404) {
      return {
        ok: false,
        action: 'error',
        reason: `拉取远端 music-index.json 失败: ${idxRes.reason}`,
        localChecked: localIndex.checked,
      }
    }
    remoteLocks['music-index.json'] = { layer: 'none', etag: 'none', sha256: '' }
  } else {
    try {
      remoteIndex = validateMusicIndex(idxRes.data)
    } catch (err) {
      return {
        ok: false,
        action: 'error',
        reason: `远端 music-index.json 校验失败: ${err.message}`,
        localChecked: localIndex.checked,
      }
    }
    remoteLocks['music-index.json'] = idxRes.lock
    const idxCmp = compareIndexState(localIndex, remoteIndex)
    if (!idxCmp.ok) {
      return {
        ok: false,
        action: 'conflict',
        reason: idxCmp.reason,
        localChecked: localIndex.checked,
        remoteChecked: remoteIndex.checked,
      }
    }
    indexWinner = idxCmp.winner
  }

  // Step 2: ALWAYS probe remote music-notes.json (never skip when remote index is older or 404!)
  const notesRes = await fetchJsonStrict(`${base}/news/music-notes.json`, request, timeoutMs)
  let remoteNotes = null
  let notesWinner = 'local'

  if (!notesRes.ok) {
    if (notesRes.status !== 404 || indexWinner === 'remote') {
      return {
        ok: false,
        action: 'error',
        reason: `拉取远端 music-notes.json 失败: ${notesRes.reason}`,
        localChecked: localIndex.checked,
        remoteChecked: remoteIndex?.checked,
      }
    }
    remoteLocks['music-notes.json'] = { layer: 'none', etag: 'none', sha256: '' }
  } else {
    try {
      remoteNotes = validateMusicNotes(notesRes.data)
    } catch (err) {
      return {
        ok: false,
        action: 'error',
        reason: `远端 music-notes.json 校验失败: ${err.message}`,
        localChecked: localIndex.checked,
        remoteChecked: remoteIndex?.checked,
      }
    }
    remoteLocks['music-notes.json'] = notesRes.lock
    const notesCmp = compareNotesState(localNotes, remoteNotes)
    if (!notesCmp.ok) {
      return {
        ok: false,
        action: 'conflict',
        reason: notesCmp.reason,
        localChecked: localIndex.checked,
        remoteChecked: remoteIndex?.checked,
      }
    }
    notesWinner = notesCmp.winner
  }

  // Step 3: Fetch/verify all referenced monthly archives and capture R2 locks for every archive + music.xml.
  const targetIndex = indexWinner === 'remote' ? remoteIndex : localIndex
  const chosenNotes = notesWinner === 'remote' ? remoteNotes : localNotes
  const mergedArchives = { ...localArchives }
  const syncedMonths = []

  const allReqFiles = [
    ...new Set([
      ...referencedSnapshotFiles(targetIndex),
      ...(remoteIndex ? referencedSnapshotFiles(remoteIndex) : []),
    ]),
  ].sort()

  for (const relPath of allReqFiles) {
    const ym = relPath.slice('music-snapshots/'.length, -'.json'.length)
    const archRes = await fetchJsonStrict(`${base}/news/${relPath}`, request, timeoutMs)

    if (!archRes.ok) {
      if (archRes.status === 404 && indexWinner !== 'remote') {
        remoteLocks[relPath] = { layer: 'none', etag: 'none', sha256: '' }
        continue
      }
      return {
        ok: false,
        action: 'error',
        reason: `拉取远端依赖月档 ${relPath} 失败: ${archRes.reason}`,
        localChecked: localIndex.checked,
        remoteChecked: remoteIndex?.checked,
      }
    }

    let archDoc
    try {
      archDoc = validateMusicSnapshotArchive(archRes.data)
      if (archDoc.month !== ym) {
        throw new Error(`月份字段 ${archDoc.month} 与路径 ${relPath} 不一致`)
      }
    } catch (err) {
      return {
        ok: false,
        action: 'error',
        reason: `远端依赖月档 ${relPath} 校验失败: ${err.message}`,
        localChecked: localIndex.checked,
        remoteChecked: remoteIndex?.checked,
      }
    }

    remoteLocks[relPath] = archRes.lock

    if (indexWinner === 'remote') {
      const check = checkArchiveNonLoss(localArchives[ym], archDoc, relPath, '远端')
      if (!check.ok) {
        return {
          ok: false,
          action: 'conflict',
          reason: check.reason,
          localChecked: localIndex.checked,
          remoteChecked: remoteIndex?.checked,
        }
      }
      mergedArchives[ym] = archDoc
      syncedMonths.push(ym)
    } else {
      const check = checkArchiveNonLoss(archDoc, localArchives[ym], relPath, '本地')
      if (!check.ok) {
        return {
          ok: false,
          action: 'conflict',
          reason: check.reason,
          localChecked: localIndex.checked,
          remoteChecked: remoteIndex?.checked,
        }
      }
    }
  }

  const rssHead = await probeHeadLock(`${base}/news/music.xml`, request, timeoutMs)
  if (!rssHead.ok) {
    return {
      ok: false,
      action: 'error',
      reason: `探测远端 music.xml 版本失败: ${rssHead.reason}`,
      localChecked: localIndex.checked,
      remoteChecked: remoteIndex?.checked,
    }
  }
  remoteLocks['music.xml'] = rssHead.lock

  const latestHead = await probeHeadLock(`${base}/news/music/latest.json`, request, timeoutMs)
  if (!latestHead.ok) {
    return {
      ok: false,
      action: 'error',
      reason: `探测远端 music/latest.json 版本失败: ${latestHead.reason}`,
      localChecked: localIndex.checked,
      remoteChecked: remoteIndex?.checked,
    }
  }
  remoteLocks['music/latest.json'] = latestHead.lock

  // Step 4: Cross-validate reconciled store in memory before touching local disk.
  try {
    validateMusicStoreCrossRefs(targetIndex, chosenNotes, mergedArchives)
  } catch (err) {
    return {
      ok: false,
      action: 'conflict',
      reason: `远端与本地音乐数据交叉校验冲突: ${err.message}`,
      localChecked: localIndex.checked,
      remoteChecked: remoteIndex?.checked,
    }
  }

  // Step 5: Persist only when remote actually won index or notes.
  const indexChanged = indexWinner === 'remote'
  const notesChanged = notesWinner === 'remote'
  if (!indexChanged && !notesChanged) {
    const action = !remoteIndex && !remoteNotes
      ? 'local-kept'
      : (indexWinner === 'local' || notesWinner === 'local' ? 'local-newer' : 'up-to-date')
    return {
      ok: true,
      action,
      layer: idxRes.layer || notesRes.layer || '',
      localChecked: localIndex.checked,
      remoteChecked: remoteIndex?.checked || '',
      remoteNotesUpdated: remoteNotes?.updated || '',
      remoteLocks,
      reason:
        action === 'local-kept'
          ? '远端尚未存在音乐索引与解读（HTTP 404），沿用本地快照'
          : action === 'local-newer'
            ? '本地音乐真源新于远端且已核对无历史丢失，保留本地版本'
            : undefined,
    }
  }

  await persistResult(
    paths,
    { index: targetIndex, archives: mergedArchives, updatedMonths: syncedMonths },
    chosenNotes,
    { writeNotes: notesChanged, writeRss: true, writeCompat: notesChanged && existsSync(paths.compatPath) },
  )

  return {
    ok: true,
    action: 'synced',
    layer: idxRes.layer || notesRes.layer || '',
    localChecked: localIndex.checked,
    remoteChecked: targetIndex.checked,
    remoteNotesUpdated: chosenNotes.updated,
    syncedArchives: syncedMonths.map(ym => `music-snapshots/${ym}.json`),
    indexSynced: indexChanged,
    notesSynced: notesChanged,
    remoteLocks,
  }
}

export async function runCli(argv = process.argv.slice(2), { newsDir, request = fetch, fetchPlaylist = fetchPlaylistPublic } = {}) {
  const [cmd, ...rest] = argv
  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`纯稚听歌记 v2 CLI (schema ${MUSIC_SCHEMA})

用法:
  node music-cli.mjs validate [--dir <path>] [--no-compat] [--no-rss] [--strict-artifacts] [--no-artifacts]
  node music-cli.mjs fetch [--dir <path>] [--playlist bai|qing|all] [--mode cli|scheduled|manual|baseline] [--baseline] [--dry-run] [--write] [--json]
  node music-cli.mjs ingest [--dir <path>] --playlist <bai|qing> --file <tracks.json> [--at <iso>] [--baseline] [--dry-run] [--write]
  node music-cli.mjs note [--dir <path>] --file <note.json> [--dry-run] [--write]
  node music-cli.mjs sync-remote [--dir <path>] --url <edgeUrl> [--lock-out <file>] [--strict] [--json]
  node music-cli.mjs derive-artifacts [--dir <path>] [--check]
  node music-cli.mjs derive-rss [--dir <path>]
  node music-cli.mjs derive-compat [--dir <path>]`)
    return { ok: true }
  }

  if (cmd === 'validate') {
    const { values } = parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        'no-compat': { type: 'boolean', default: false },
        'no-rss': { type: 'boolean', default: false },
        'strict-artifacts': { type: 'boolean', default: false },
        'no-artifacts': { type: 'boolean', default: false },
      },
    })
    const targetDir = values.dir || newsDir
    const checkArtifacts = values['no-artifacts']
      ? false
      : (values['strict-artifacts'] ? true : 'auto')
    const summary = await validateStore(targetDir, {
      checkCompat: !values['no-compat'],
      checkRss: !values['no-rss'],
      checkArtifacts,
    })
    console.log(
      `PASS music-v2 validate: ${summary.snapshots} 期快照 · ${summary.notes} 篇解读 · ${summary.archives} 份月度冷档 · ${summary.checks} 条核对记录 · 分层产物=${summary.artifactsPresent ? (summary.artifactsSynced ? `${summary.artifactCount} 同步` : '不同步') : `未落盘(${summary.artifactCount}可派生)`} · music.xml 同步=${summary.rssSynced} · edition.json 同步=${summary.compatSynced}`,
    )
    return summary
  }

  if (cmd === 'derive-artifacts') {
    const { values } = parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        check: { type: 'boolean', default: false },
      },
    })
    const { paths, index, notes, archives } = await loadMusicStore(values.dir || newsDir)
    const artifacts = buildMusicArtifacts(index, notes, archives)
    if (values.check) {
      const plan = await planMusicArtifactWrites(paths.newsDir, artifacts)
      if (plan.changed.length) {
        throw new Error('news/music 分层产物与单一真源不同步: ' + plan.changed.join(', '))
      }
      console.log(`PASS music derive-artifacts: ${plan.unchanged.length} 项分层产物与真源完全一致`)
      return { ok: true, changed: [], unchanged: plan.unchanged }
    }
    const res = await writeMusicArtifactsAtomic(paths.newsDir, artifacts)
    console.log(`已从单一真源派生 news/music 分层产物（写入 ${res.changed.length} 项 · 无变化 ${res.unchanged.length} 项）`)
    return { ok: true, ...res }
  }

  if (cmd === 'derive-rss') {
    const { values } = parseArgs({
      args: rest,
      options: { dir: { type: 'string' } },
    })
    const { paths, index, notes, archives } = await loadMusicStore(values.dir || newsDir)
    validateMusicStoreCrossRefs(index, notes, archives)
    const xml = buildMusicRss(index, notes)
    await writeAtomic(paths.rssPath, xml)
    const itemCount = (xml.match(/<item>/g) || []).length
    console.log(`已从单一真源派生 news/music.xml（${itemCount} 条订阅项）`)
    return { ok: true, items: itemCount }
  }

  if (cmd === 'derive-compat') {
    const { values } = parseArgs({
      args: rest,
      options: { dir: { type: 'string' } },
    })
    const { paths, index, notes } = await loadMusicStore(values.dir || newsDir)
    const compat = deriveLegacyEdition(index, notes)
    await writeAtomic(paths.compatPath, JSON.stringify(compat) + '\n')
    console.log(`已从单一真源派生根目录 edition.json（${compat.stories.length} 篇兼容记录）`)
    return { ok: true, stories: compat.stories.length }
  }

  if (cmd === 'sync-remote') {
    const { values } = parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        url: { type: 'string' },
        'lock-out': { type: 'string' },
        strict: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    })
    const targetDir = values.dir || newsDir
    const edgeUrl = values.url || process.env.CHUNZHI_EDGE_URL || ''
    const res = await syncRemoteStore({ newsDir: targetDir, edgeUrl, request })
    if (res.ok && values['lock-out']) {
      await writeAtomic(
        resolve(values['lock-out']),
        JSON.stringify({ schema: 1, capturedAt: formatBjtStamp(), locks: res.remoteLocks || {} }, null, 2) + '\n',
      )
    }
    if (values.json) {
      console.log(JSON.stringify(res, null, 2))
    } else if (res.ok) {
      console.log(
        `[music sync-remote] ${res.action} · local=${res.localChecked} remote=${res.remoteChecked || '-'}` +
          (res.syncedArchives?.length ? ` · archives=${res.syncedArchives.join(',')}` : '') +
          (res.notesSynced ? ' · notesSynced=true' : '') +
          (res.reason ? ` · ${res.reason}` : ''),
      )
    } else {
      console.error(`[music sync-remote] FAILED (${res.action}): ${res.reason}`)
    }
    if (!res.ok && values.strict) {
      throw new Error(res.reason || 'sync-remote failed')
    }
    return res
  }

  if (cmd === 'fetch') {
    const { values } = parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        playlist: { type: 'string', default: 'all' },
        mode: { type: 'string', default: '' },
        baseline: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        write: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    })
    const { paths, index, notes, archives } = await loadMusicStore(values.dir || newsDir)
    const targets = values.playlist === 'all'
      ? Object.values(index.playlists)
      : [index.playlists[playlistIdOf(values.playlist)]].filter(Boolean)
    if (!targets.length) throw new Error('未知歌单参数: ' + values.playlist)

    const resolvedMode = values.baseline
      ? 'baseline'
      : (['scheduled', 'manual', 'baseline', 'cli'].includes(values.mode) ? values.mode : 'cli')

    const checked = formatBjtStamp()
    const observations = []
    for (const pl of targets) {
      const obs = await fetchPlaylist(pl, request)
      observations.push({ ...obs, observedAt: checked })
      if (!values.json) {
        console.log(
          obs.ok
            ? `[${pl.owner}] OK · ${obs.counts.total} 项（${obs.counts.songs} 歌 / ${obs.counts.videos} 视频）· hash=${obs.trackHash}`
            : `[${pl.owner}] ${obs.status.toUpperCase()} · ${obs.reason}`,
        )
      }
    }

    const result = applyObservations(
      index,
      archives,
      { checked, mode: resolvedMode, observations },
      { baseline: values.baseline, baselineIfMissing: resolvedMode === 'scheduled' },
    )
    if (!values.json) {
      for (const [pid, reason] of Object.entries(result.degradedReasons || {})) {
        const owner = index.playlists[pid]?.owner || pid
        console.log(`  ! [${owner}] 保护性跳过: ${reason}`)
      }
      for (const snap of result.createdSnapshots) {
        console.log(`  + 新快照 ${snap.id}: ${snap.diff?.headline || ''} ${snap.diff?.detail || ''}`.trimEnd())
      }
      for (const meta of result.metadataSnapshots || []) {
        console.log(`  ~ 元数据快照 ${meta.id}: 记录 ${meta.metadataChanges?.length || 1} 项语义元数据更新（不触发 RSS/变动提醒）`)
      }
      if (!result.createdSnapshots.length && !(result.metadataSnapshots?.length)) {
        console.log(
          values.baseline
            ? '  = 已记录全量基线曲目（未产生虚假新期）'
            : (result.updatedMonths.length
              ? '  = 已静默补齐缺失基线（未产生虚假变动提醒）'
              : '  = 本轮未检测到曲序变化'),
        )
      }
    }
    if (values.write && !values['dry-run']) {
      await persistResult(paths, result, notes, { writeNotes: false, writeRss: true, writeCompat: false })
      if (!values.json) console.log('已按先独立快照/冷档后索引顺序原子落盘分层产物、月度档案、music-index.json 与 music.xml')
    } else if (!values.json) {
      console.log('（预览模式，未写盘；如需落盘请加 --write）')
    }
    if (values.json) {
      console.log(JSON.stringify({
        checked,
        mode: resolvedMode,
        written: Boolean(values.write && !values['dry-run']),
        results: result.checkEntry.results,
        changed: result.changedPlaylists,
        createdSnapshots: result.createdSnapshots.map(s => s.id),
        metadataSnapshots: (result.metadataSnapshots || []).map(s => s.id),
        updatedMonths: result.updatedMonths,
        degradedReasons: result.degradedReasons,
      }, null, 2))
    }
    return result
  }

  if (cmd === 'ingest') {
    const { values } = parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        playlist: { type: 'string' },
        file: { type: 'string' },
        at: { type: 'string' },
        baseline: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        write: { type: 'boolean', default: false },
      },
    })
    const pid = playlistIdOf(values.playlist)
    if (pid !== 'bai' && pid !== 'qing') throw new Error('请通过 --playlist 指定 bai 或 qing')
    if (!values.file) throw new Error('请通过 --file 指定曲目 JSON 路径')
    const { paths, index, notes, archives } = await loadMusicStore(values.dir || newsDir)
    const raw = JSON.parse(await readFile(resolve(values.file), 'utf8'))
    const checked = values.at || formatBjtStamp()
    const obs = { playlistId: pid, observedAt: checked, ...normalizeManualTracks(raw) }
    const result = applyObservations(
      index,
      archives,
      { checked, mode: values.baseline ? 'baseline' : 'manual', observations: [obs] },
      { baseline: values.baseline },
    )
    console.log(
      `[${index.playlists[pid].owner}] 录入 ${obs.counts.total} 项 · 结果=${result.checkEntry.results[pid]} · 新快照=${result.createdSnapshots.length}` +
        (result.metadataSnapshots?.length ? ` · 元数据快照=${result.metadataSnapshots.length}` : ''),
    )
    if (result.degradedReasons?.[pid]) {
      console.log(`  ! 保护性跳过: ${result.degradedReasons[pid]}`)
    }
    if (values.write && !values['dry-run']) {
      await persistResult(paths, result, notes, { writeNotes: false, writeRss: true, writeCompat: false })
      console.log('已按先独立快照/冷档后索引顺序原子落盘分层产物、月度档案、music-index.json 与 music.xml')
    } else {
      console.log('（预览模式，未写盘；如需落盘请加 --write）')
    }
    return result
  }

  if (cmd === 'note') {
    const { values } = parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        file: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        write: { type: 'boolean', default: false },
      },
    })
    if (!values.file) throw new Error('请通过 --file 指定单曲解读 JSON 路径')
    const { paths, index, notes, archives } = await loadMusicStore(values.dir || newsDir)
    const payload = JSON.parse(await readFile(resolve(values.file), 'utf8'))
    const res = upsertNote(notes, index, payload)
    console.log(`解读 ${res.item.key}（《${res.item.title}》）: ${res.status} · rev=${res.item.rev}`)
    if (res.status === 'unchanged') return res
    if (values.write && !values['dry-run']) {
      await persistResult(
        paths,
        { index: res.index, archives, updatedMonths: [] },
        res.notes,
        { writeNotes: true, writeRss: true, writeCompat: true },
      )
      console.log('已原子更新 music-notes.json、music-index.json、music.xml 与兼容 edition.json')
    } else {
      console.log('（预览模式，未写盘；如需落盘请加 --write）')
    }
    return res
  }

  throw new Error('未知子命令: ' + cmd)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli().catch(err => {
    console.error('music-cli error:', err?.message || err)
    process.exitCode = 1
  })
}

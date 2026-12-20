// Lightweight listening-journal data & round helpers shared by homepage teaser and /music/ reader.
// Uses data-client.js so Edge R2 zero-deploy overrides work seamlessly with automatic local fallback.

import { dataCandidates } from './data-client.js'
import {
  BAI,
  QING,
  OPENING,
  EVENING,
  CHANGE_NAMES,
  playlistIdOf,
  ownerNameOf,
  validTime,
  snapshotIdFor,
  safeSnapshotId,
  validateMusicSnapshotArchive,
  displayMusicDiff,
  formatRoundLabel,
  roundHeadline,
} from './music-core.js'

export { BAI, QING, OPENING, EVENING, validTime }
export const changeNames = CHANGE_NAMES

// Coalesce overlapping in-flight reads per resource, never caching failures or stale responses.
const inFlight = new Map()

function coalesceFetchJson(cacheKey, candidates, errorLabel) {
  const existing = inFlight.get(cacheKey)
  if (existing) return existing
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 14500)
  const task = (async () => {
    let lastError = null
    for (const url of candidates) {
      try {
        const res = await fetch(url, {
          cache: 'no-cache',
          signal: controller.signal,
          redirect: 'error',
          credentials: 'omit',
        })
        if (res.ok) return await res.json()
        lastError = new Error(`${errorLabel} (HTTP ${res.status})`)
      } catch (err) {
        lastError = err
      }
    }
    throw lastError || new Error(errorLabel)
  })().finally(() => {
    clearTimeout(timeout)
    inFlight.delete(cacheKey)
  })
  inFlight.set(cacheKey, task)
  return task
}

export function requestMusicIndex() {
  return coalesceFetchJson('music-index.json', dataCandidates('music-index.json'), '未能载入歌单索引')
}

// Older deployments only expose the full index. Never request it on a healthy home load.
export async function requestMusicLatest() {
  const path = 'music/latest.json'
  try {
    const latest = await coalesceFetchJson(path, dataCandidates(path), '未能载入歌单摘要')
    if (latest?.schema === 2 && Array.isArray(latest.snapshots) && latest.snapshots.length &&
        latest.snapshots.every(s => typeof s?.id === 'string' && validTime(s.observedAt) &&
          (s.playlistId === 'bai' || s.playlistId === 'qing'))) return latest
  } catch {
    // The homepage remains usable during a mixed-version deploy.
  }
  return requestMusicIndex()
}

export function requestMusicNotes() {
  return coalesceFetchJson('music-notes.json', dataCandidates('music-notes.json'), '未能载入单曲解读')
}

export function requestMusicSnapshotArchive(monthOrPath) {
  const rel = String(monthOrPath || '').startsWith('music-snapshots/')
    ? String(monthOrPath)
    : `music-snapshots/${monthOrPath}.json`
  if (!/^music-snapshots\/20\d\d-\d\d\.json$/.test(rel)) {
    return Promise.reject(new Error('非法月度快照路径: ' + rel))
  }
  return coalesceFetchJson(rel, dataCandidates(rel), '未能载入完整曲目快照')
}

// Resolve by exact ID. Never substitute today's baseline for a missing historical edition.
export async function requestMusicSnapshot({ id, playlistId, at, snapshotFile }) {
  if (!id || !['bai', 'qing'].includes(playlistId)) throw Error('非法歌单版本')
  if (at != null && !validTime(at)) throw Error('非法歌单版本')
  const fileMatch = /^music-snapshots\/(20\d\d-(?:0[1-9]|1[0-2]))\.json$/.exec(String(snapshotFile || ''))
  if (!fileMatch) throw Error('歌单版本与归档月份不符')
  const month = at ? at.slice(0, 7) : fileMatch[1]
  if (snapshotFile !== `music-snapshots/${month}.json`) throw Error('歌单版本与归档月份不符')
  const path = `music/snapshots/${playlistId}/${month}/${safeSnapshotId(id)}.json`
  const verify = entry => {
    if (
      entry?.playlistId !== playlistId ||
      !validTime(entry.observedAt) ||
      (at ? entry.observedAt !== at : entry.observedAt.slice(0, 7) !== month) ||
      entry.coverage !== 'full'
    ) {
      throw Error('未找到这期的完整曲目快照')
    }
    validateMusicSnapshotArchive({ schema: 2, month, updated: entry.observedAt, snapshots: { [id]: entry } })
    return entry
  }
  try {
    const entry = await coalesceFetchJson(path, dataCandidates(path), '未能载入该版曲目')
    if (entry?.schema !== 2 || entry.id !== id || entry.month !== month) throw Error('歌单版本不匹配')
    return verify(entry)
  } catch {
    const archive = await requestMusicSnapshotArchive(snapshotFile)
    return verify(archive?.snapshots?.[id])
  }
}

export function playlistOwner(entry) {
  const pid = playlistIdOf(entry?.who ?? entry?.playlistId)
  if (pid === 'bai' || pid === 'qing') return ownerNameOf(pid)
  return undefined
}

export function versionOf(at, who = BAI) {
  return snapshotIdFor(who, at)
}

// Convert Schema v2 music-index.json (+ optional notes lookup) into timeline rounds.
export function roundsFromIndex(indexDoc, notesByKey = new Map()) {
  if (!indexDoc || indexDoc.schema !== 2 || !Array.isArray(indexDoc.snapshots)) return []
  const sorted = [...indexDoc.snapshots]
    .filter(s => s && validTime(s.observedAt) && (s.playlistId === 'bai' || s.playlistId === 'qing'))
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id))
  const topAt = sorted[0]?.observedAt || ''
  return sorted.map(snap => {
    const changes = (snap.noteKeys || []).map(k => notesByKey.get(k)).filter(Boolean)
    const diff = displayMusicDiff(snap.diff, notesByKey.get(snap.diff?.focusKey)) || null
    const feature = diff?.focusKey && diff?.missing?.length && !diff?.added?.length
      ? {
          key: diff.focusKey,
          title: diff.focusTitle || `《${diff.missing[0].title}》`,
          badge: diff.badge || '本期未显示',
          detail: diff.detail || '',
        }
      : undefined
    return {
      id: snap.id,
      playlistId: snap.playlistId,
      who: snap.who || ownerNameOf(snap.playlistId),
      at: snap.observedAt,
      until: snap.observedUntil || undefined,
      previousSnapshotId: snap.previousSnapshotId || undefined,
      previousAt: snap.previousAt || undefined,
      kind: snap.kind,
      coverage: snap.coverage,
      snapshotFile: snap.snapshotFile || undefined,
      countsRaw: snap.counts || null,
      spotlight: snap.spotlight,
      eveningPositions: snap.eveningPositions || undefined,
      noteKeys: snap.noteKeys || [],
      diff,
      feature,
      archived: snap.kind === 'archive' || Boolean(feature),
      opening: snap.kind === 'opening',
      latest: snap.observedAt === topAt,
      label: formatRoundLabel(snap, sorted),
      changes,
    }
  })
}

export function roundTitle(round) {
  return roundHeadline(round)
}

// Keep the home teaser and the full timeline on the same evidence.
export function roundHighlights(round) {
  const { diff, spotlight } = round
  const rename = diff?.metadataChanges?.find(m => m.fields?.includes('title') &&
    m.before?.title && m.after?.title && (diff.focusPos == null || m.pos === diff.focusPos))
  const groups = []
  function addGroup(who, positions, mode) {
    if (!positions?.length) return
    const changed = positions.filter(p => p.state === 'changed').length
    const complete = positions.length === 4 && positions.every(p => p.state !== 'unknown')
    const status = !complete ? '已记录 ' + positions.length + ' 项'
      : changed ? changed + ' 项有变化' : '4 项未变'
    groups.push({ who, positions, status: (mode === 'sample' ? '抽查 · ' : '') + status })
  }
  addGroup(round.who, spotlight?.positions)
  const also = spotlight?.also
  if (also && also.playlistId !== round.playlistId) {
    addGroup(ownerNameOf(also.playlistId), also.positions, also.mode)
  }
  return {
    rename, groups,
    reading: spotlight?.reading || diff?.detail || diff?.summary || '',
  }
}

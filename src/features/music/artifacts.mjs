// Pure Node-only layered projection builder for Chunzhi Listening Journal (纯稚听歌记).
// Derives fixed-size homepage summary (`music/latest.json`), monthly timelines (`music/timeline/YYYY-MM.json`),
// immutable per-snapshot full archives (`music/snapshots/<bai|qing>/YYYY-MM/<safeId>.json`),
// and immutable per-snapshot diffs (`music/diffs/YYYY-MM/<safeId>.json`) from validated v2 truth sources.
// Also provides lossless verifiable reconstruction of monthly v2 compatibility archives.

import {
  MUSIC_SCHEMA,
  computeSemanticTrackHash,
  computeTrackHash,
  displayMusicDiff,
  expandDiffMoved,
  ownerNameOf,
  safeSnapshotId,
  sortSnapshotsDesc,
  validMonth,
  validTime,
  validateMusicIndex,
  validateMusicLatest,
  validateMusicSnapshotArchive,
  validateMusicStoreCrossRefs,
} from '../../../news/music-core.js'

export const MUSIC_ARTIFACT_PREFIX = 'music/'

const RE_MUSIC_LATEST = /^music\/latest\.json$/
const RE_MUSIC_TIMELINE = /^music\/timeline\/(20\d\d-(?:0[1-9]|1[0-2]))\.json$/
const RE_MUSIC_SNAPSHOT = /^music\/snapshots\/(bai|qing)\/(20\d\d-(?:0[1-9]|1[0-2]))\/([A-Za-z0-9_-]{4,120})\.json$/
const RE_MUSIC_DIFF = /^music\/diffs\/(20\d\d-(?:0[1-9]|1[0-2]))\/([A-Za-z0-9_-]{4,120})\.json$/

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

export function isImmutableMusicSnapshotPath(relPath) {
  return typeof relPath === 'string' && RE_MUSIC_SNAPSHOT.test(relPath)
}

export function isImmutableMusicDiffPath(relPath) {
  return typeof relPath === 'string' && RE_MUSIC_DIFF.test(relPath)
}

export function isImmutableMusicArtifactPath(relPath) {
  return isImmutableMusicSnapshotPath(relPath) || isImmutableMusicDiffPath(relPath)
}

export function isValidMusicArtifactPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) return false
  if (relPath.includes('..') || relPath.includes('\\') || relPath.startsWith('/') || relPath.includes(':')) {
    return false
  }
  return (
    RE_MUSIC_LATEST.test(relPath) ||
    RE_MUSIC_TIMELINE.test(relPath) ||
    RE_MUSIC_SNAPSHOT.test(relPath) ||
    RE_MUSIC_DIFF.test(relPath)
  )
}

export function assertValidMusicArtifactPath(relPath) {
  assert(isValidMusicArtifactPath(relPath), `非法音乐公开产物路径: ${relPath}`)
  return relPath
}

export function snapshotArtifactPath(playlistId, observedAt, id) {
  assert(playlistId === 'bai' || playlistId === 'qing', `非法 playlistId: ${playlistId}`)
  assert(validTime(observedAt), `非法 observedAt: ${observedAt}`)
  const ym = observedAt.slice(0, 7)
  assert(validMonth(ym), `非法月份: ${ym}`)
  const safeId = safeSnapshotId(id)
  return assertValidMusicArtifactPath(`music/snapshots/${playlistId}/${ym}/${safeId}.json`)
}

export function diffArtifactPath(observedAt, id) {
  assert(validTime(observedAt), `非法 observedAt: ${observedAt}`)
  const ym = observedAt.slice(0, 7)
  assert(validMonth(ym), `非法月份: ${ym}`)
  const safeId = safeSnapshotId(id)
  return assertValidMusicArtifactPath(`music/diffs/${ym}/${safeId}.json`)
}

export function timelineArtifactPath(month) {
  assert(validMonth(month), `非法时间线月份: ${month}`)
  return assertValidMusicArtifactPath(`music/timeline/${month}.json`)
}

function stableJson(doc) {
  return JSON.stringify(doc, null, 2) + '\n'
}

function inferArchiveKind(id, entry, indexSnap) {
  if (entry?.kind) return entry.kind
  if (/:baseline:/.test(id)) return 'baseline'
  if (/:meta:/.test(id)) return 'metadata'
  if (indexSnap?.kind) return indexSnap.kind
  return 'update'
}

function countShiftedPositions(shifts = []) {
  let total = 0
  for (const s of shifts || []) {
    if (Number.isSafeInteger(s?.toStart) && Number.isSafeInteger(s?.toEnd) && s.toEnd >= s.toStart) {
      total += s.toEnd - s.toStart + 1
    }
  }
  return total
}

function summarizeDiffCounts(diff, shiftedMovesCount = null) {
  if (!diff || typeof diff !== 'object') {
    return {
      added: 0,
      missing: 0,
      windowEvicted: 0,
      moved: 0,
      shifted: 0,
      shifts: 0,
      metadataChanges: 0,
    }
  }
  const shifted = shiftedMovesCount != null ? shiftedMovesCount : countShiftedPositions(diff.shifts)
  return {
    added: diff.added?.length || 0,
    missing: diff.missing?.length || 0,
    windowEvicted: diff.windowEvicted?.length || 0,
    moved: diff.moved?.length || 0,
    shifted,
    shifts: diff.shifts?.length || 0,
    metadataChanges: diff.metadataChanges?.length || 0,
  }
}

function synthesizeMetadataDiff(metadataChanges = []) {
  const labels = {
    mediaId: '媒体 ID',
    kind: '媒体类型',
    title: '曲名',
    artist: '艺人',
    version: '版本',
    album: '专辑',
    durationMs: '时长',
  }
  const list = Array.isArray(metadataChanges) ? metadataChanges : []
  const first = list[0] || null
  const count = list.length || 1
  const fieldNames = first
    ? first.fields.map((f) => labels[f] || f).join('、')
    : '语义元数据'
  const headline = count === 1 && first
    ? `元数据更新 · 《${first.title}》 · #${first.pos}`
    : `曲目元数据更新 · ${count} 项`
  const detail = first
    ? `#${first.pos}《${first.title}》${fieldNames}变化${count > 1 ? `等 ${count} 项` : ''}`
    : '曲目语义元数据变化'
  const summary = `曲目顺序未变，仅记录 ${count} 项元数据更新（${detail}）。`
  return {
    headline,
    badge: '元数据更新',
    detail,
    summary,
    ...(first?.noteKey ? { focusKey: first.noteKey } : {}),
    ...(first ? { focusTitle: `《${first.title}》`, focusPos: first.pos } : {}),
    added: [],
    missing: [],
    windowEvicted: [],
    moved: [],
    shifts: [],
    metadataChanges: list,
  }
}

function isSubstantiveSnapshot(snap) {
  if (!snap || snap.kind === 'baseline' || snap.kind === 'metadata') return false
  if (snap.kind === 'update' && snap.coverage === 'full' && snap.diff) {
    const c =
      (snap.diff.added?.length || 0) +
      (snap.diff.missing?.length || 0) +
      (snap.diff.moved?.length || 0) +
      (snap.diff.shifts?.length || 0)
    return c > 0 || (snap.noteKeys?.length || 0) > 0
  }
  return true
}

function compactDiffForLatest(diff) {
  if (!diff || typeof diff !== 'object') return null
  const out = {}
  for (const k of ['headline', 'badge', 'detail', 'summary', 'focusKey', 'focusTitle', 'focusPos', 'focusPrevPos']) {
    if (diff[k] != null) out[k] = diff[k]
  }
  // Keep at most 1 locating entry per non-moved list so listening.js & playlist.js helpers
  // (`feature` and `compare`) stay 100% compatible while keeping latest.json strictly O(1) size.
  if (Array.isArray(diff.added) && diff.added.length) out.added = [diff.added[0]]
  if (Array.isArray(diff.missing) && diff.missing.length) out.missing = [diff.missing[0]]
  if (Array.isArray(diff.shifts) && diff.shifts.length) out.shifts = [diff.shifts[0]]
  const rename = diff.metadataChanges?.find(m => m.fields?.includes('title') &&
    m.before?.title && m.after?.title && (diff.focusPos == null || m.pos === diff.focusPos))
  if (rename) out.metadataChanges = [rename]
  out.counts = summarizeDiffCounts(diff)
  return out
}

function compactNoteKeysForLatest(snap) {
  const keys = Array.isArray(snap.noteKeys) ? snap.noteKeys : []
  if (snap.diff?.focusKey) return [snap.diff.focusKey]
  if (keys.length === 1) return [keys[0]]
  return []
}

function buildCompactPlaylistMeta(pl) {
  return {
    id: pl.id,
    owner: pl.owner,
    platform: pl.platform,
    playlistId: pl.playlistId,
    url: pl.url,
    ...(pl.publicTitle ? { publicTitle: pl.publicTitle } : {}),
    ...(pl.windowLimit != null ? { windowLimit: pl.windowLimit } : {}),
    ...(pl.baselineSnapshotId ? { baselineSnapshotId: pl.baselineSnapshotId } : {}),
    ...(pl.baselineFile ? { baselineFile: pl.baselineFile } : {}),
    ...(pl.baselineTrackHash ? { baselineTrackHash: pl.baselineTrackHash } : {}),
    ...(pl.baselineSemanticHash ? { baselineSemanticHash: pl.baselineSemanticHash } : {}),
  }
}

// Pure builder for `music/latest.json` (fixed-size homepage summary, Schema v2 compatible with listening.js/playlist.js).
export function buildLatestProjection(indexDoc, archives = {}, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  validateMusicIndex(indexDoc, nowLimit)

  const emittedSnapshotPaths = opts.emittedSnapshotPaths || null
  const emittedDiffPaths = opts.emittedDiffPaths || null
  const months = Array.isArray(opts.months) ? [...opts.months] : null

  const sorted = sortSnapshotsDesc(indexDoc.snapshots)
  const topAt = sorted[0]?.observedAt || ''
  const latestSnaps = sorted.filter((s) => s.observedAt === topAt).slice(0, 2)

  const hasArchiveEntry = (snap) => {
    const ym = snap.observedAt.slice(0, 7)
    return Boolean(archives?.[ym]?.snapshots?.[snap.id])
  }

  const playlists = {}
  for (const pid of Object.keys(indexDoc.playlists).sort()) {
    playlists[pid] = buildCompactPlaylistMeta(indexDoc.playlists[pid])
  }

  // Anchor latest.json's `checked` & `checks` to `indexDoc.updated` so pure no-change patrol heartbeats
  // never churn `music/latest.json` (preserving R2 SHA-256 skip & homepage CDN cache stability).
  const checks = (indexDoc.checks || [])
    .filter((c) => c.checked <= indexDoc.updated)
    .slice(0, 2)
    .map((c) => ({
      checked: c.checked,
      mode: c.mode,
      results: { ...c.results },
      changed: [...(c.changed || [])],
    }))
  const anchoredChecked = checks[0]?.checked || indexDoc.updated

  const snapshots = latestSnaps.map((snap) => {
    const safeId = safeSnapshotId(snap.id)
    const ym = snap.observedAt.slice(0, 7)
    const sPath = snapshotArtifactPath(snap.playlistId, snap.observedAt, snap.id)
    const dPath = diffArtifactPath(snap.observedAt, snap.id)
    const tPath = timelineArtifactPath(ym)
    const snapExists = emittedSnapshotPaths ? emittedSnapshotPaths.has(sPath) : hasArchiveEntry(snap)
    const diffExists = emittedDiffPaths ? emittedDiffPaths.has(dPath) : Boolean(snap.diff)
    const focusNote = snap.diff?.focusKey && opts.notes?.items.find(note => note.key === snap.diff.focusKey)

    return {
      id: snap.id,
      safeId,
      playlistId: snap.playlistId,
      who: snap.who,
      observedAt: snap.observedAt,
      observedUntil: snap.observedUntil ?? null,
      previousSnapshotId: snap.previousSnapshotId ?? null,
      previousAt: snap.previousAt ?? null,
      kind: snap.kind,
      coverage: snap.coverage,
      ...(snap.snapshotFile ? { snapshotFile: snap.snapshotFile } : {}),
      ...(snapExists ? { snapshotPath: sPath } : {}),
      ...(diffExists ? { diffPath: dPath } : {}),
      timelinePath: tPath,
      ...(snap.counts ? { counts: snap.counts } : {}),
      noteCount: snap.noteKeys?.length || 0,
      noteKeys: compactNoteKeysForLatest(snap),
      ...(snap.spotlight ? { spotlight: snap.spotlight } : {}),
      diff: compactDiffForLatest(displayMusicDiff(snap.diff, focusNote)),
    }
  })

  const derivedMonths = months || [
    ...new Set([
      ...indexDoc.snapshots.map((s) => s.observedAt.slice(0, 7)),
      ...Object.entries(archives || {})
        .filter(([, doc]) => doc?.snapshots && Object.keys(doc.snapshots).length > 0)
        .map(([ym]) => ym),
    ]),
  ].sort((a, b) => b.localeCompare(a))

  const latestDoc = {
    schema: MUSIC_SCHEMA,
    checked: anchoredChecked,
    updated: indexDoc.updated,
    playlists,
    checks,
    months: derivedMonths,
    snapshots,
  }
  validateMusicLatest(latestDoc, nowLimit)
  return latestDoc
}

// Required reusable Node module interface:
// Synchronously projects validated v2 truth sources into layered public JSON artifacts
// returning Map<relativePathUnderNews, utf8Text>.
export function buildMusicArtifacts(index, notes = null, archives = {}, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  validateMusicStoreCrossRefs(index, notes || null, archives || {}, nowLimit)

  const indexById = new Map(index.snapshots.map((s) => [s.id, s]))

  const snapshotArtifacts = new Map()
  const diffArtifacts = new Map()
  const timelineArtifacts = new Map()

  const seenSnapshotPaths = new Map() // relPath -> raw id
  const seenDiffPaths = new Map() // relPath -> raw id
  const archiveEntriesById = new Map() // id -> { ym, entry, path, kind, semanticHash }
  const monthsSet = new Set()

  // 1. Immutable per-snapshot full archive files: `music/snapshots/<bai|qing>/YYYY-MM/<safeId>.json`
  const archiveMonths = Object.keys(archives || {}).sort()
  for (const ym of archiveMonths) {
    const monthDoc = archives[ym]
    if (!monthDoc?.snapshots) continue
    const ids = Object.keys(monthDoc.snapshots).sort()
    if (ids.length) monthsSet.add(ym)
    for (const id of ids) {
      const entry = monthDoc.snapshots[id]
      const indexSnap = indexById.get(id) || null
      const kind = inferArchiveKind(id, entry, indexSnap)
      const safeId = safeSnapshotId(id)
      const relPath = snapshotArtifactPath(entry.playlistId, entry.observedAt, id)

      assert(
        !seenSnapshotPaths.has(relPath),
        `独立快照路径冲突 (${relPath}): ${seenSnapshotPaths.get(relPath)} 与 ${id}`,
      )
      seenSnapshotPaths.set(relPath, id)

      const trackHash = entry.trackHash || computeTrackHash(entry.tracks)
      const semanticHash = entry.semanticHash || computeSemanticTrackHash(entry.tracks)
      const previousSnapshotId = entry.previousSnapshotId ?? indexSnap?.previousSnapshotId ?? null
      const previousAt = entry.previousAt ?? indexSnap?.previousAt ?? null
      const previousMonth = entry.previousFile
        ? entry.previousFile.slice('music-snapshots/'.length, -'.json'.length)
        : (previousAt ? previousAt.slice(0, 7) : null)

      const snapDoc = {
        schema: MUSIC_SCHEMA,
        id,
        safeId,
        playlistId: entry.playlistId,
        who: ownerNameOf(entry.playlistId),
        month: ym,
        observedAt: entry.observedAt,
        kind,
        coverage: entry.coverage,
        previousSnapshotId,
        previousAt,
        ...(previousMonth ? { previousMonth } : {}),
        ...(entry.counts ? { counts: entry.counts } : {}),
        ...(entry.resourceCounts ? { resourceCounts: entry.resourceCounts } : {}),
        trackHash,
        semanticHash,
        tracks: entry.tracks,
      }
      snapshotArtifacts.set(relPath, stableJson(snapDoc))
      archiveEntriesById.set(id, { ym, entry, path: relPath, kind, trackHash, semanticHash, safeId })
    }
  }

  // 2. Immutable per-snapshot diff files: `music/diffs/YYYY-MM/<safeId>.json`
  // Covers all display snapshots with `diff != null` AND all archived metadata-only captures.
  // Strictly derived from immutable snapshot observation data (independent of notes/checked/other months).
  const diffCandidates = []
  for (const snap of sortSnapshotsDesc(index.snapshots)) {
    monthsSet.add(snap.observedAt.slice(0, 7))
    if (!snap.diff) continue
    const archInfo = archiveEntriesById.get(snap.id) || null
    diffCandidates.push({
      id: snap.id,
      playlistId: snap.playlistId,
      who: snap.who,
      observedAt: snap.observedAt,
      previousSnapshotId: snap.previousSnapshotId ?? archInfo?.entry?.previousSnapshotId ?? null,
      previousAt: snap.previousAt ?? archInfo?.entry?.previousAt ?? null,
      kind: snap.kind,
      coverage: snap.coverage,
      substantive: isSubstantiveSnapshot(snap),
      diff: snap.diff,
      archInfo,
    })
  }
  for (const [id, archInfo] of archiveEntriesById.entries()) {
    if (indexById.has(id)) continue
    if (archInfo.kind !== 'metadata') continue
    const { entry } = archInfo
    diffCandidates.push({
      id,
      playlistId: entry.playlistId,
      who: ownerNameOf(entry.playlistId),
      observedAt: entry.observedAt,
      previousSnapshotId: entry.previousSnapshotId ?? null,
      previousAt: entry.previousAt ?? null,
      kind: 'metadata',
      coverage: entry.coverage,
      substantive: false,
      diff: synthesizeMetadataDiff(entry.metadataChanges || []),
      archInfo,
    })
  }

  diffCandidates.sort((a, b) => a.observedAt.localeCompare(b.observedAt) || a.id.localeCompare(b.id))
  const diffPathById = new Map()
  for (const cand of diffCandidates) {
    const ym = cand.observedAt.slice(0, 7)
    const safeId = safeSnapshotId(cand.id)
    const relPath = diffArtifactPath(cand.observedAt, cand.id)
    assert(
      !seenDiffPaths.has(relPath),
      `独立差异路径冲突 (${relPath}): ${seenDiffPaths.get(relPath)} 与 ${cand.id}`,
    )
    seenDiffPaths.set(relPath, cand.id)

    const currTracks = cand.archInfo?.entry?.tracks || null
    const expanded = currTracks && cand.diff?.shifts?.length
      ? expandDiffMoved(cand.diff, currTracks)
      : []
    const shiftedMoves = expanded.filter((m) => m.fromShift).map(({ fromShift: _f, ...row }) => row)
    const metaChanged = Boolean(cand.diff?.metadataChanges?.length) || cand.kind === 'metadata'
    const counts = summarizeDiffCounts(cand.diff, shiftedMoves.length || null)

    const diffDoc = {
      schema: MUSIC_SCHEMA,
      id: cand.id,
      safeId,
      playlistId: cand.playlistId,
      who: cand.who,
      month: ym,
      observedAt: cand.observedAt,
      previousSnapshotId: cand.previousSnapshotId,
      previousAt: cand.previousAt,
      kind: cand.kind,
      coverage: cand.coverage,
      substantive: cand.substantive,
      metaChanged,
      snapshotPath: cand.archInfo ? cand.archInfo.path : null,
      counts,
      diff: cand.diff,
      shiftedMoves,
    }
    diffArtifacts.set(relPath, stableJson(diffDoc))
    diffPathById.set(cand.id, relPath)
  }

  // 3. Monthly timelines: `music/timeline/YYYY-MM.json`
  const sortedMonths = [...monthsSet].sort((a, b) => b.localeCompare(a))
  for (const ym of sortedMonths) {
    const entries = []

    for (const snap of index.snapshots) {
      if (snap.observedAt.slice(0, 7) !== ym) continue
      const archInfo = archiveEntriesById.get(snap.id) || null
      const dPath = diffPathById.get(snap.id) || null
      entries.push({
        id: snap.id,
        safeId: safeSnapshotId(snap.id),
        playlistId: snap.playlistId,
        who: snap.who,
        observedAt: snap.observedAt,
        observedUntil: snap.observedUntil ?? null,
        previousSnapshotId: snap.previousSnapshotId ?? null,
        previousAt: snap.previousAt ?? null,
        kind: snap.kind,
        coverage: snap.coverage,
        inIndex: true,
        substantive: isSubstantiveSnapshot(snap),
        ...(snap.counts ? { counts: snap.counts } : {}),
        ...(archInfo ? { trackHash: archInfo.trackHash, semanticHash: archInfo.semanticHash } : {}),
        snapshotPath: archInfo ? archInfo.path : null,
        diffPath: dPath,
        noteCount: snap.noteKeys?.length || 0,
        ...(snap.diff?.headline ? { headline: snap.diff.headline } : {}),
        ...(snap.diff?.badge ? { badge: snap.diff.badge } : {}),
        ...(snap.diff?.detail ? { detail: snap.diff.detail } : {}),
        ...(snap.diff?.summary ? { summary: snap.diff.summary } : {}),
        ...(snap.diff ? { diffCounts: summarizeDiffCounts(snap.diff) } : {}),
      })
    }

    for (const [id, archInfo] of archiveEntriesById.entries()) {
      if (archInfo.ym !== ym || indexById.has(id)) continue
      const { entry, kind, path: sPath, trackHash, semanticHash, safeId } = archInfo
      const dPath = diffPathById.get(id) || null
      const metaDiff = kind === 'metadata' ? synthesizeMetadataDiff(entry.metadataChanges || []) : null
      entries.push({
        id,
        safeId,
        playlistId: entry.playlistId,
        who: ownerNameOf(entry.playlistId),
        observedAt: entry.observedAt,
        observedUntil: null,
        previousSnapshotId: entry.previousSnapshotId ?? null,
        previousAt: entry.previousAt ?? null,
        kind,
        coverage: entry.coverage,
        inIndex: false,
        substantive: false,
        ...(entry.counts ? { counts: entry.counts } : {}),
        trackHash,
        semanticHash,
        snapshotPath: sPath,
        diffPath: dPath,
        noteCount: 0,
        ...(metaDiff
          ? {
              headline: metaDiff.headline,
              badge: metaDiff.badge,
              detail: metaDiff.detail,
              summary: metaDiff.summary,
              diffCounts: summarizeDiffCounts(metaDiff),
            }
          : {
              headline: `全量曲目基线 · ${entry.tracks.length} 项`,
              badge: '全量基线',
            }),
      })
    }

    entries.sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id))
    let monthUpdated = ''
    for (const e of entries) {
      const ts = e.observedUntil && e.observedUntil > e.observedAt ? e.observedUntil : e.observedAt
      if (ts > monthUpdated) monthUpdated = ts
    }

    const timelineDoc = {
      schema: MUSIC_SCHEMA,
      month: ym,
      updated: monthUpdated,
      counts: {
        total: entries.length,
        display: entries.filter((e) => e.inIndex).length,
        substantive: entries.filter((e) => e.substantive).length,
        baselines: entries.filter((e) => e.kind === 'baseline').length,
        metadata: entries.filter((e) => e.kind === 'metadata').length,
      },
      snapshots: entries,
    }
    timelineArtifacts.set(timelineArtifactPath(ym), stableJson(timelineDoc))
  }

  // 4. Fixed-size homepage summary: `music/latest.json`
  const latestDoc = buildLatestProjection(index, archives, {
    nowLimit,
    notes,
    emittedSnapshotPaths: new Set(snapshotArtifacts.keys()),
    emittedDiffPaths: new Set(diffArtifacts.keys()),
    months: sortedMonths,
  })

  // Assemble deterministic output Map: immutable snapshots -> immutable diffs -> timelines -> latest.json
  const out = new Map()
  for (const [k, v] of snapshotArtifacts) out.set(assertValidMusicArtifactPath(k), v)
  for (const [k, v] of diffArtifacts) out.set(assertValidMusicArtifactPath(k), v)
  for (const [k, v] of timelineArtifacts) out.set(assertValidMusicArtifactPath(k), v)
  out.set(assertValidMusicArtifactPath('music/latest.json'), stableJson(latestDoc))
  return out
}

// Verifiable reversible reconstruction of monthly v2 compatibility archives (`music-snapshots/YYYY-MM.json`)
// from independent immutable snapshot files (`music/snapshots/<bai|qing>/YYYY-MM/<safeId>.json`).
// Accepts either a Map<relPath, utf8Text> (e.g., from buildMusicArtifacts) or an iterable of snapshot docs.
export function reconstructMonthlyArchives(snapshotArtifacts, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  const docs = []

  if (snapshotArtifacts instanceof Map) {
    const diffDocsById = new Map()
    for (const [relPath, raw] of snapshotArtifacts.entries()) {
      if (isImmutableMusicDiffPath(relPath)) {
        const d = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (d?.id) diffDocsById.set(d.id, d)
      }
    }
    for (const [relPath, raw] of snapshotArtifacts.entries()) {
      if (!isImmutableMusicSnapshotPath(relPath)) continue
      const match = relPath.match(RE_MUSIC_SNAPSHOT)
      assert(Boolean(match), `非法独立快照路径: ${relPath}`)
      const [, pathPid, pathYm, pathSafeId] = match
      const doc = typeof raw === 'string' ? JSON.parse(raw) : raw
      assert(doc && typeof doc === 'object', `独立快照解析失败: ${relPath}`)
      assert(doc.playlistId === pathPid, `独立快照(${relPath}) playlistId 不匹配`)
      assert(doc.month === pathYm, `独立快照(${relPath}) month 不匹配`)
      assert(safeSnapshotId(doc.id) === pathSafeId, `独立快照(${relPath}) safeId 与路径不一致`)
      const diffDoc = diffDocsById.get(doc.id)
      docs.push({
        doc,
        metadataChanges:
          doc.kind === 'metadata' && diffDoc?.diff?.metadataChanges?.length
            ? diffDoc.diff.metadataChanges
            : null,
      })
    }
  } else {
    for (const item of snapshotArtifacts || []) {
      const doc = typeof item === 'string' ? JSON.parse(item) : item
      docs.push({ doc, metadataChanges: doc?.metadataChanges || null })
    }
  }

  const rebuilt = {}
  for (const { doc, metadataChanges } of docs) {
    assert(doc && typeof doc === 'object', '独立快照须为对象')
    assert(doc.schema === MUSIC_SCHEMA, `独立快照 schema 须为 ${MUSIC_SCHEMA}`)
    assert(typeof doc.id === 'string' && doc.id.length >= 6, `独立快照缺少 id`)
    assert(doc.playlistId === 'bai' || doc.playlistId === 'qing', `独立快照(${doc.id}) playlistId 非法`)
    assert(validTime(doc.observedAt), `独立快照(${doc.id}) observedAt 非法`)
    const ym = doc.observedAt.slice(0, 7)
    if (doc.month != null) assert(doc.month === ym, `独立快照(${doc.id}) month 与 observedAt 不一致`)
    if (doc.safeId != null) assert(doc.safeId === safeSnapshotId(doc.id), `独立快照(${doc.id}) safeId 校验失败`)
    assert(Array.isArray(doc.tracks) && doc.tracks.length > 0, `独立快照(${doc.id}) 缺少 tracks`)

    const calcTrackHash = computeTrackHash(doc.tracks)
    assert(doc.trackHash === calcTrackHash, `独立快照(${doc.id}) trackHash 校验失败`)
    const calcSemanticHash = computeSemanticTrackHash(doc.tracks)
    if (doc.semanticHash != null) {
      assert(doc.semanticHash === calcSemanticHash, `独立快照(${doc.id}) semanticHash 校验失败`)
    }

    if (!rebuilt[ym]) {
      rebuilt[ym] = { schema: MUSIC_SCHEMA, month: ym, updated: doc.observedAt, snapshots: {} }
    }
    assert(!(doc.id in rebuilt[ym].snapshots), `重建月度冷档发现重复快照 ID: ${ym}/${doc.id}`)

    const entry = {
      playlistId: doc.playlistId,
      observedAt: doc.observedAt,
      ...(doc.kind ? { kind: doc.kind } : {}),
      coverage: doc.coverage || 'full',
      ...(doc.previousSnapshotId ? { previousSnapshotId: doc.previousSnapshotId } : {}),
      ...(doc.previousAt ? { previousAt: doc.previousAt } : {}),
      ...(doc.previousMonth && validMonth(doc.previousMonth)
        ? { previousFile: `music-snapshots/${doc.previousMonth}.json` }
        : {}),
      ...(doc.counts ? { counts: doc.counts } : {}),
      ...(doc.resourceCounts ? { resourceCounts: doc.resourceCounts } : {}),
      trackHash: calcTrackHash,
      semanticHash: calcSemanticHash,
      ...(metadataChanges?.length ? { metadataChanges } : {}),
      tracks: doc.tracks,
    }
    rebuilt[ym].snapshots[doc.id] = entry
    if (doc.observedAt > rebuilt[ym].updated) rebuilt[ym].updated = doc.observedAt
  }

  // Sort keys deterministically and strictly validate every reconstructed monthly archive.
  const ordered = {}
  for (const ym of Object.keys(rebuilt).sort()) {
    const src = rebuilt[ym]
    const sortedSnapshots = {}
    for (const id of Object.keys(src.snapshots).sort()) {
      sortedSnapshots[id] = src.snapshots[id]
    }
    const archiveDoc = {
      schema: MUSIC_SCHEMA,
      month: ym,
      updated: src.updated,
      snapshots: sortedSnapshots,
    }
    validateMusicSnapshotArchive(archiveDoc, nowLimit)
    ordered[ym] = archiveDoc
  }
  return ordered
}

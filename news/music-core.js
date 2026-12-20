// Isomorphic core engine for Chunzhi Listening Journal (纯稚听歌记) v2.
// Zero Node-only imports so browser UI, Node CLI, tests and Cloudflare Edge Worker share one source of truth.

export const MUSIC_SCHEMA = 2
export const MUSIC_SITE_URL = 'https://ppdbxdawj.github.io/chunzhi/'
export const MUSIC_DATA_BASE = 'https://ppdbxdawj.github.io/chunzhi/news/'
export const MUSIC_RSS_CAP = 100
export const BAI = '白小纯'
export const QING = '青稚'
export const GUEST = 'PEL 串门'
export const OPENING = '2026-12-14T10:17:24+08:00'
export const EVENING = '2026-12-14T19:48:06+08:00'
export const MAX_CHECKS = 72

const normalizeSiteBase = (siteBase = MUSIC_SITE_URL) =>
  String(siteBase || MUSIC_SITE_URL).replace(/\/+$/, '') + '/'

export const musicSnapshotUrl = (snapshotId, siteBase = MUSIC_SITE_URL) =>
  `${normalizeSiteBase(siteBase)}music/?snapshot=${encodeURIComponent(snapshotId)}`
export const musicNoteUrl = (key, siteBase = MUSIC_SITE_URL) =>
  `${normalizeSiteBase(siteBase)}music/?note=${encodeURIComponent(key)}`
export const musicSnapshotGuid = (snapshotId) => `music:snap:${snapshotId}`
export const musicNoteGuid = (key) => `music:note:${key}`

export const CHANGE_NAMES = {
  clue: '局部线索',
  added: '新增',
  removed: '移出',
  returned: '再次出现',
  moved: '调序',
  cover: '封面变化',
  omit: '仅更新解读',
}

const VALID_KINDS = new Set(['opening', 'update', 'archive', 'baseline'])
const VALID_ARCHIVE_KINDS = new Set(['opening', 'update', 'archive', 'baseline', 'metadata'])
const VALID_COVERAGES = new Set(['full', 'partial'])
const VALID_CHECK_STATUS = new Set(['ok', 'unchanged', 'limited', 'error', 'skipped'])
const VALID_MEDIA_KINDS = new Set(['track', 'video'])
const VALID_METADATA_FIELDS = new Set(['mediaId', 'kind', 'title', 'artist', 'version', 'album', 'durationMs'])
const METADATA_FIELD_LABELS = {
  mediaId: '媒体 ID',
  kind: '媒体类型',
  title: '曲名',
  artist: '艺人',
  version: '版本',
  album: '专辑',
  durationMs: '时长',
}

function assert(ok, message) {
  if (!ok) throw new Error(message)
}

export function validTime(at) {
  return typeof at === 'string' &&
    /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(at) &&
    Number.isFinite(Date.parse(at))
}

export function validDay(day) {
  return typeof day === 'string' && /^20\d\d-\d\d-\d\d$/.test(day)
}

export function validMonth(month) {
  return typeof month === 'string' && /^20\d\d-\d\d$/.test(month)
}

export function formatBjtStamp(ms = Date.now()) {
  const d = new Date(ms + 8 * 3600000)
  return d.toISOString().slice(0, 19) + '+08:00'
}

export function safeHttpsUrl(url) {
  if (typeof url !== 'string' || !url.trim() || url.length > 2048 || /[\s\x00-\x1f]/.test(url)) return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && Boolean(u.hostname)
  } catch {
    return false
  }
}

export function playlistIdOf(who) {
  if (who == null || who === 'bai' || who === BAI) return 'bai'
  if (who === 'qing' || who === 'qingzhi' || who === QING) return 'qing'
  if (who === 'guest' || who === 'pel' || who === GUEST) return 'guest'
  return ''
}

export function ownerNameOf(who) {
  const id = playlistIdOf(who)
  if (id === 'bai') return BAI
  if (id === 'qing') return QING
  if (id === 'guest') return GUEST
  return ''
}

export function snapshotIdFor(whoOrId, at) {
  assert(validTime(at), '非法观测时间: ' + at)
  const id = playlistIdOf(whoOrId)
  assert(id === 'bai' || id === 'qing', '非法歌单归属: ' + whoOrId)
  return (id === 'qing' ? 'qingzhi:' : '') + at.slice(0, 19)
}

// Convert any snapshot ID into a filesystem/URL-safe ASCII identifier ([A-Za-z0-9_-], zero colons).
// Canonical IDs (e.g. `2026-12-18T12:47:49`, `qingzhi:2026-12-18T01:11:38`,
// `bai:baseline:2026-12-18T12:47:49`, `bai:meta:2026-12-18T13:00:00`) map 1-to-1 without collision.
const CANONICAL_SNAP_ID_RE = /^(?:(?:qingzhi|bai|qing)(?::(?:baseline|meta))?:)?20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d$/

function shortHexHash(str) {
  let h = 0x811c9dc5n
  const mask = 0xffffffffn
  const prime = 0x01000193n
  for (let i = 0; i < str.length; i++) {
    h = ((h ^ BigInt(str.charCodeAt(i))) * prime) & mask
  }
  return h.toString(16).padStart(8, '0')
}

export function safeSnapshotId(id) {
  assert(typeof id === 'string' && id.length >= 4 && id.length <= 100, '非法快照 ID: ' + id)
  let out
  if (CANONICAL_SNAP_ID_RE.test(id)) {
    out = id.replace(/T(\d\d):(\d\d):(\d\d)$/, 'T$1-$2-$3').replaceAll(':', '_')
  } else if (/^[A-Za-z0-9_-]{4,100}$/.test(id)) {
    out = id
  } else {
    const cleaned = id.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 96) || 'snap'
    out = `${cleaned}_${shortHexHash(id)}`
  }
  assert(/^[A-Za-z0-9_-]{4,120}$/.test(out), '生成的 safeId 非法: ' + out)
  return out
}

export function normalizeTrackText(value) {
  return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
}

function normalizeSemanticText(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
}

function cleanDisplayText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function canonicalTrackSemantic(track, fallbackPos = null) {
  const pos = Number.isSafeInteger(track?.pos) ? track.pos : fallbackPos
  const kind = track?.kind === 'video' ? 'video' : 'track'
  const mediaId = track?.mediaId != null ? String(track.mediaId).trim() : ''
  const title = normalizeSemanticText(track?.title)
  const artist = normalizeSemanticText(track?.artist)
  const version = track?.version != null ? normalizeSemanticText(track.version) : ''
  const album = track?.album != null ? normalizeSemanticText(track.album) : ''
  const durationMs = Number.isFinite(track?.durationMs) && track.durationMs >= 0
    ? Math.round(track.durationMs)
    : null
  return { pos, kind, mediaId, title, artist, version, album, durationMs }
}

// Strip transient/unverified fields and keep only canonical semantic track fields
// while preserving original display punctuation (never NFKC-mutating CJK punctuation).
export function sanitizeTrack(track, fallbackPos = null) {
  const pos = Number.isSafeInteger(track?.pos) ? track.pos : fallbackPos
  const kind = track?.kind === 'video' ? 'video' : 'track'
  const mediaId = track?.mediaId != null ? String(track.mediaId).trim() : ''
  const title = cleanDisplayText(track?.title)
  const artist = cleanDisplayText(track?.artist)
  const version = track?.version != null ? cleanDisplayText(track.version) : ''
  const album = track?.album != null ? cleanDisplayText(track.album) : ''
  const durationMs = Number.isFinite(track?.durationMs) && track.durationMs >= 0
    ? Math.round(track.durationMs)
    : null
  return {
    pos,
    ...(kind !== 'video' && Number.isSafeInteger(track?.songPos) && track.songPos >= 1
      ? { songPos: track.songPos }
      : {}),
    mediaId,
    kind,
    title,
    artist,
    ...(version ? { version } : {}),
    ...(album ? { album } : {}),
    ...(durationMs != null ? { durationMs } : {}),
  }
}

export function trackIdentityKey(track) {
  if (track?.mediaId) return 'id:' + String(track.mediaId).trim()
  return 'ta:' + normalizeTrackText(track?.title) + '\u0000' + normalizeTrackText(track?.artist)
}

// Deterministic 64-bit hex fingerprint (no node:crypto dependency).
// Kept frozen for backward compatibility with existing v2 baselines & archives.
export function computeTrackHash(tracks) {
  let h1 = 0x811c9dc5n
  let h2 = 0x9e3779b9n
  const mask = 0xffffffffffffffffn
  const prime1 = 0x100000001b3n
  const prime2 = 0x10000000193n
  for (const t of tracks || []) {
    const line = `${t.pos}|${t.kind || 'track'}|${t.mediaId || ''}|${normalizeTrackText(t.title)}|${normalizeTrackText(t.artist)}\n`
    for (let i = 0; i < line.length; i++) {
      const c = BigInt(line.charCodeAt(i))
      h1 = ((h1 ^ c) * prime1) & mask
      h2 = ((h2 ^ (c + BigInt(i))) * prime2) & mask
    }
  }
  return h1.toString(16).padStart(16, '0') + h2.toString(16).padStart(16, '0').slice(0, 8)
}

// Deterministic 128-bit hex semantic fingerprint covering verified full track semantics
// (stable order, mediaId, kind, title, artist, version, album, durationMs), excluding transient fields.
export function computeSemanticTrackHash(tracks) {
  let h1 = 0xcbf29ce484222325n
  let h2 = 0x9e3779b97f4a7c15n
  const mask = 0xffffffffffffffffn
  const prime1 = 0x100000001b3n
  const prime2 = 0x10000000193n
  let idx = 0
  for (const t of tracks || []) {
    idx++
    const s = canonicalTrackSemantic(t, idx)
    const line = [
      s.pos ?? '',
      s.kind,
      s.mediaId,
      s.title,
      s.artist,
      s.version,
      s.album,
      s.durationMs ?? '',
    ].join('\u001f') + '\u001e'
    for (let i = 0; i < line.length; i++) {
      const c = BigInt(line.charCodeAt(i))
      h1 = ((h1 ^ c) * prime1) & mask
      h2 = ((h2 ^ (c + BigInt(i * 31 + idx))) * prime2) & mask
    }
  }
  return h1.toString(16).padStart(16, '0') + h2.toString(16).padStart(16, '0')
}

export function validPositions(item) {
  const { position, pagePosition, songCount, videoCount } = item || {}
  const okInt = (v, min) => Number.isSafeInteger(v) && v >= min && v <= 999999
  if (pagePosition != null && !okInt(pagePosition, 1)) return false
  if (position != null && !okInt(position, 1)) return false
  if (pagePosition != null && position != null && pagePosition < position) return false
  if (songCount == null && videoCount == null) return true
  if (songCount == null || videoCount == null || !okInt(songCount, 0) || !okInt(videoCount, 0)) return false
  return (position == null || position <= songCount) &&
    (pagePosition == null || pagePosition <= songCount + videoCount) &&
    (pagePosition == null || position == null || pagePosition - position <= videoCount)
}

export function pagePositionFor(songIndex, videoPositions = []) {
  let pos = songIndex
  for (const v of videoPositions) if (v <= pos) pos++
  return pos
}

function checkNoFuture(stamp, nowLimit, label) {
  assert(validTime(stamp), `${label} 时间格式非法: ${stamp}`)
  if (Number.isFinite(nowLimit)) {
    assert(Date.parse(stamp) <= nowLimit, `${label} 不能晚于当前时间: ${stamp}`)
  }
}

function validateDiffItem(item, kind) {
  assert(item && typeof item === 'object' && !Array.isArray(item), `${kind} 条目须为对象`)
  assert(typeof item.title === 'string' && item.title.trim() && item.title.length <= 300, `${kind} 缺少合法 title`)
  assert(typeof item.artist === 'string' && item.artist.length <= 300, `${kind} 缺少合法 artist`)
  if (item.kind != null) assert(VALID_MEDIA_KINDS.has(item.kind), `${kind} 非法媒体类型: ${item.kind}`)
  if (item.mediaId != null) assert(typeof item.mediaId === 'string' && item.mediaId.length <= 80, `${kind} 非法 mediaId`)
  if (item.pos != null) assert(Number.isSafeInteger(item.pos) && item.pos >= 1, `${kind} 非法 pos`)
  if (item.prevPos != null) assert(Number.isSafeInteger(item.prevPos) && item.prevPos >= 1, `${kind} 非法 prevPos`)
  if (item.delta != null) assert(Number.isSafeInteger(item.delta), `${kind} 非法 delta`)
  if (item.noteKey != null) assert(typeof item.noteKey === 'string' && /^[\w-]+$/.test(item.noteKey), `${kind} 非法 noteKey`)
}

function validateMetadataChangeItem(item, label) {
  assert(item && typeof item === 'object' && !Array.isArray(item), `${label} 条目须为对象`)
  assert(Number.isSafeInteger(item.pos) && item.pos >= 1, `${label} 非法 pos`)
  assert(Number.isSafeInteger(item.prevPos) && item.prevPos >= 1, `${label} 非法 prevPos`)
  if (item.kind != null) assert(VALID_MEDIA_KINDS.has(item.kind), `${label} 非法媒体类型: ${item.kind}`)
  if (item.mediaId != null) assert(typeof item.mediaId === 'string' && item.mediaId.length <= 80, `${label} 非法 mediaId`)
  if (item.prevMediaId != null) assert(typeof item.prevMediaId === 'string' && item.prevMediaId.length <= 80, `${label} 非法 prevMediaId`)
  assert(typeof item.title === 'string' && item.title.trim() && item.title.length <= 300, `${label} 缺少合法 title`)
  assert(typeof item.artist === 'string' && item.artist.length <= 300, `${label} 缺少合法 artist`)
  assert(Array.isArray(item.fields) && item.fields.length > 0 && item.fields.every(f => VALID_METADATA_FIELDS.has(f)), `${label} 非法 fields`)
  assert(item.before && typeof item.before === 'object' && !Array.isArray(item.before), `${label} 缺少 before`)
  assert(item.after && typeof item.after === 'object' && !Array.isArray(item.after), `${label} 缺少 after`)
  if (item.noteKey != null) assert(typeof item.noteKey === 'string' && /^[\w-]+$/.test(item.noteKey), `${label} 非法 noteKey`)
}

function validateDiff(diff, label) {
  if (diff == null) return
  assert(typeof diff === 'object' && !Array.isArray(diff), `${label} diff 须为对象`)
  if (diff.headline != null) assert(typeof diff.headline === 'string' && diff.headline.length <= 200, `${label} diff.headline 非法`)
  if (diff.badge != null) assert(typeof diff.badge === 'string' && diff.badge.length <= 40, `${label} diff.badge 非法`)
  if (diff.detail != null) assert(typeof diff.detail === 'string' && diff.detail.length <= 280, `${label} diff.detail 非法`)
  if (diff.summary != null) assert(typeof diff.summary === 'string' && diff.summary.length <= 500, `${label} diff.summary 非法`)
  if (diff.focusKey != null) assert(typeof diff.focusKey === 'string' && /^[\w-]+$/.test(diff.focusKey), `${label} diff.focusKey 非法`)
  if (diff.focusTitle != null) assert(typeof diff.focusTitle === 'string' && diff.focusTitle.length <= 200, `${label} diff.focusTitle 非法`)
  if (diff.focusPos != null) assert(Number.isSafeInteger(diff.focusPos) && diff.focusPos >= 1, `${label} diff.focusPos 非法`)
  if (diff.focusPrevPos != null) assert(Number.isSafeInteger(diff.focusPrevPos) && diff.focusPrevPos >= 1, `${label} diff.focusPrevPos 非法`)
  for (const field of ['added', 'missing', 'windowEvicted', 'moved']) {
    if (diff[field] == null) continue
    assert(Array.isArray(diff[field]), `${label} diff.${field} 须为数组`)
    for (const item of diff[field]) validateDiffItem(item, `${label}.diff.${field}`)
  }
  if (diff.shifts != null) {
    assert(Array.isArray(diff.shifts), `${label} diff.shifts 须为数组`)
    for (const s of diff.shifts) {
      assert(s && typeof s === 'object', `${label} shift 须为对象`)
      for (const k of ['fromStart', 'fromEnd', 'toStart', 'toEnd']) {
        assert(Number.isSafeInteger(s[k]) && s[k] >= 1, `${label} shift.${k} 非法`)
      }
      assert(s.fromEnd >= s.fromStart && s.toEnd >= s.toStart, `${label} shift 区间倒置`)
      assert(Number.isSafeInteger(s.delta) && s.delta !== 0, `${label} shift.delta 非法`)
      assert(s.toStart - s.fromStart === s.delta && s.toEnd - s.fromEnd === s.delta, `${label} shift 差值不一致`)
      if (s.anchorTitle != null) assert(typeof s.anchorTitle === 'string' && s.anchorTitle.length <= 200, `${label} shift.anchorTitle 非法`)
    }
  }
  if (diff.metadataChanges != null) {
    assert(Array.isArray(diff.metadataChanges), `${label} diff.metadataChanges 须为数组`)
    for (const mc of diff.metadataChanges) validateMetadataChangeItem(mc, `${label}.diff.metadataChanges`)
  }
}

const focusPositions = [1, 8, 18, 24]

// Compare the same numbered page slots, including videos. Never use songPos.
export function compareSpotlight(previous, current) {
  const positions = []
  for (const pos of focusPositions) {
    const row = current.find(t => t.pos === pos)
    if (!row?.title) continue
    const old = previous?.find(t => t.pos === pos)
    if (!old?.title) {
      positions.push({ pos, title: row.title, state: 'unknown' })
      continue
    }
    const fields = ['artist', 'version', 'album', 'kind'].filter(k => (old[k] || '') !== (row[k] || ''))
    const changed = row.title !== old.title || fields.length > 0
    const label = t => {
      if (row.title !== old.title || !fields.length) return t.title
      const details = fields.map(k => k === 'kind' ? ({ track: '歌曲', video: '视频' }[t[k]]) : t[k])
      return [t.title, ...details.map(v => v || '未标注')].join(' · ')
    }
    positions.push({ pos, title: label(row), state: changed ? 'changed' : 'same',
      ...(changed ? { previousTitle: label(old) } : {}) })
  }
  return positions
}

function validateSpotlight(info, owner) {
  if (info == null) return
  const label = v => typeof v === 'string' && v.trim() && v.length <= 1200
  assert(info.reading == null || label(info.reading), '重点解读无效')
  assert(Array.isArray(info.positions), '重点位置缺失')
  if (info.also != null) {
    assert(owner && info.also.playlistId === (owner === 'qing' ? 'bai' : 'qing') &&
      ['sample', 'full'].includes(info.also.mode) && validTime(info.also.previousAt), '另一份歌单对照信息无效')
    validateSpotlight(info.also)
  }
  let last = 0
  for (const item of info.positions) {
    assert(focusPositions.includes(item.pos) && item.pos > last && label(item.title), '重点位置或歌名无效')
    assert(['unknown', 'same', 'changed'].includes(item.state), '重点位置状态无效')
    assert(item.state === 'changed' ? label(item.previousTitle) && item.previousTitle !== item.title
      : item.previousTitle == null, '重点位置对照无效')
    last = item.pos
  }
}

export function validateMusicIndex(doc, nowLimit = Date.now() + 10 * 60000) {
  assert(doc && typeof doc === 'object' && !Array.isArray(doc), 'music-index.json 须为对象')
  assert(doc.schema === MUSIC_SCHEMA, `music-index.json schema 必须为 ${MUSIC_SCHEMA}`)
  checkNoFuture(doc.updated, nowLimit, 'music-index.updated')
  checkNoFuture(doc.checked, nowLimit, 'music-index.checked')
  if (doc.archiveMonths != null) {
    assert(Array.isArray(doc.archiveMonths) && doc.archiveMonths.every((ym, i, months) =>
      typeof ym === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(ym) &&
      ym <= doc.updated.slice(0, 7) && (!i || ym > months[i - 1])), 'archiveMonths 必须是有效、递增且不重复的历史月份')
  }

  assert(doc.playlists && typeof doc.playlists === 'object' && !Array.isArray(doc.playlists), 'playlists 缺失')
  for (const [id, pl] of Object.entries(doc.playlists)) {
    assert(id === 'bai' || id === 'qing', '非法 playlist key: ' + id)
    assert(pl && typeof pl === 'object', `playlist.${id} 须为对象`)
    assert(pl.id === id, `playlist.${id}.id 不一致`)
    assert(pl.owner === ownerNameOf(id), `playlist.${id}.owner 不一致`)
    assert(typeof pl.platform === 'string' && pl.platform.length <= 32, `playlist.${id}.platform 非法`)
    assert(typeof pl.playlistId === 'string' && /^\d{5,30}$/.test(pl.playlistId), `playlist.${id}.playlistId 非法`)
    assert(safeHttpsUrl(pl.url), `playlist.${id}.url 非法`)
    if (pl.windowLimit != null) assert(Number.isSafeInteger(pl.windowLimit) && pl.windowLimit >= 20 && pl.windowLimit <= 1000, `playlist.${id}.windowLimit 非法`)
    const hasBaseId = pl.baselineSnapshotId != null
    const hasBaseFile = pl.baselineFile != null
    assert(hasBaseId === hasBaseFile, `playlist.${id} baselineSnapshotId 与 baselineFile 必须成对存在`)
    if (hasBaseId) {
      assert(typeof pl.baselineSnapshotId === 'string' && /^[A-Za-z0-9:_-]{8,100}$/.test(pl.baselineSnapshotId), `playlist.${id}.baselineSnapshotId 非法`)
      assert(typeof pl.baselineFile === 'string' && /^music-snapshots\/20\d\d-\d\d\.json$/.test(pl.baselineFile), `playlist.${id}.baselineFile 非法`)
    }
    if (pl.baselineTrackHash != null) {
      assert(hasBaseId, `playlist.${id}.baselineTrackHash 缺少对应的 baselineSnapshotId`)
      assert(typeof pl.baselineTrackHash === 'string' && /^[a-f0-9]{24}$/.test(pl.baselineTrackHash), `playlist.${id}.baselineTrackHash 非法`)
    }
    if (pl.baselineSemanticHash != null) {
      assert(hasBaseId, `playlist.${id}.baselineSemanticHash 缺少对应的 baselineSnapshotId`)
      assert(typeof pl.baselineSemanticHash === 'string' && /^[a-f0-9]{32}$/.test(pl.baselineSemanticHash), `playlist.${id}.baselineSemanticHash 非法`)
    }
  }

  assert(Array.isArray(doc.checks) && doc.checks.length <= MAX_CHECKS, 'checks 须为不超过 72 条的数组')
  let prevCheckAt = ''
  for (const chk of doc.checks) {
    assert(chk && typeof chk === 'object', 'check 条目须为对象')
    checkNoFuture(chk.checked, nowLimit, 'check.checked')
    if (prevCheckAt) assert(chk.checked <= prevCheckAt, `checks 时间非倒序: ${chk.checked} > ${prevCheckAt}`)
    prevCheckAt = chk.checked
    assert(typeof chk.mode === 'string' && ['scheduled', 'manual', 'baseline', 'cli'].includes(chk.mode), 'check.mode 非法')
    assert(chk.results && typeof chk.results === 'object' && !Array.isArray(chk.results), 'check.results 缺失')
    for (const [pid, st] of Object.entries(chk.results)) {
      assert(pid in doc.playlists, 'check.results 未知歌单: ' + pid)
      assert(VALID_CHECK_STATUS.has(st), 'check.results 非法状态: ' + st)
    }
    assert(Array.isArray(chk.changed), 'check.changed 须为数组')
  }
  if (doc.checks.length) {
    assert(doc.checked >= doc.checks[0].checked, `music-index.checked 早于最新检查记录: ${doc.checked} < ${doc.checks[0].checked}`)
  }

  assert(Array.isArray(doc.snapshots) && doc.snapshots.length > 0 && doc.snapshots.length <= 2000, 'snapshots 须为非空数组')
  const seenIds = new Set()
  for (const snap of doc.snapshots) {
    assert(snap && typeof snap === 'object', 'snapshot 须为对象')
    assert(typeof snap.id === 'string' && /^[A-Za-z0-9:_-]{8,80}$/.test(snap.id), 'snapshot.id 非法: ' + snap.id)
    assert(!seenIds.has(snap.id), '重复的 snapshot.id: ' + snap.id)
    seenIds.add(snap.id)
    assert(snap.playlistId in doc.playlists, 'snapshot.playlistId 未注册: ' + snap.playlistId)
    assert(snap.who === doc.playlists[snap.playlistId].owner, 'snapshot.who 与 playlistId 不匹配: ' + snap.id)
    checkNoFuture(snap.observedAt, nowLimit, `snapshot(${snap.id}).observedAt`)
    if (snap.observedUntil != null) {
      checkNoFuture(snap.observedUntil, nowLimit, `snapshot(${snap.id}).observedUntil`)
      assert(snap.observedUntil >= snap.observedAt, `snapshot(${snap.id}).observedUntil 早于 observedAt`)
    }
    if (snap.previousSnapshotId != null) {
      assert(typeof snap.previousSnapshotId === 'string' && /^[A-Za-z0-9:_-]{6,100}$/.test(snap.previousSnapshotId), `snapshot(${snap.id}).previousSnapshotId 非法`)
    }
    if (snap.previousAt != null) checkNoFuture(snap.previousAt, nowLimit, `snapshot(${snap.id}).previousAt`)
    assert(VALID_KINDS.has(snap.kind), `snapshot(${snap.id}).kind 非法`)
    assert(VALID_COVERAGES.has(snap.coverage), `snapshot(${snap.id}).coverage 非法`)
    if (snap.snapshotFile != null) assert(/^music-snapshots\/20\d\d-\d\d\.json$/.test(snap.snapshotFile), `snapshot(${snap.id}).snapshotFile 非法`)
    if (snap.counts != null) {
      assert(typeof snap.counts === 'object' && !Array.isArray(snap.counts), `snapshot(${snap.id}).counts 非法`)
      for (const k of ['total', 'songs', 'videos']) {
        if (snap.counts[k] != null) assert(Number.isSafeInteger(snap.counts[k]) && snap.counts[k] >= 0, `snapshot(${snap.id}).counts.${k} 非法`)
      }
      if (snap.counts.videoPositions != null) {
        assert(Array.isArray(snap.counts.videoPositions) && snap.counts.videoPositions.every(v => Number.isSafeInteger(v) && v >= 1), `snapshot(${snap.id}).counts.videoPositions 非法`)
      }
    }
    assert(Array.isArray(snap.noteKeys) && snap.noteKeys.every(k => typeof k === 'string' && /^[\w-]+$/.test(k)), `snapshot(${snap.id}).noteKeys 非法`)
    if (snap.eveningPositions != null) {
      assert(typeof snap.eveningPositions === 'object' && !Array.isArray(snap.eveningPositions), `snapshot(${snap.id}).eveningPositions 非法`)
      for (const [k, pos] of Object.entries(snap.eveningPositions)) {
        assert(/^[\w-]+$/.test(k) && Number.isSafeInteger(pos) && pos >= 1, `eveningPositions 非法项: ${k}`)
      }
    }
    validateSpotlight(snap.spotlight, snap.playlistId)
    validateDiff(snap.diff, `snapshot(${snap.id})`)
  }

  const cur = doc.curations
  assert(cur && typeof cur === 'object' && !Array.isArray(cur), 'curations 缺失')
  assert(Array.isArray(cur.echoes), 'curations.echoes 须为数组')
  for (const e of cur.echoes) {
    assert(e && typeof e.label === 'string' && e.label.trim() && typeof e.headline === 'string' && e.headline.trim(), 'echo 条目不完整')
    assert(Array.isArray(e.rows) && e.rows.length >= 2 && e.rows.every(r => Array.isArray(r) && r.length === 2 && typeof r[0] === 'string' && typeof r[1] === 'string'), 'echo.rows 格式非法')
  }
  assert(cur.featured && typeof cur.featured === 'object', 'curations.featured 缺失')
  for (const k of ['all', 'bai', 'qing']) {
    assert(Array.isArray(cur.featured[k]) && cur.featured[k].every(x => typeof x === 'string' && /^[\w-]+$/.test(x)), `curations.featured.${k} 非法`)
  }
  assert(Array.isArray(cur.storyPrompts) && cur.storyPrompts.every(s => typeof s === 'string' && s.trim()), 'curations.storyPrompts 非法')
  assert(cur.coverLabels && typeof cur.coverLabels === 'object' && !Array.isArray(cur.coverLabels), 'curations.coverLabels 缺失')
  return doc
}

export function validateMusicNote(item, nowLimit = Date.now() + 10 * 60000) {
  assert(item && typeof item === 'object' && !Array.isArray(item), '解读条目须为对象')
  assert(typeof item.key === 'string' && /^[\w-]{1,80}$/.test(item.key), '非法解读 key: ' + item.key)
  const pid = playlistIdOf(item.who)
  assert(Boolean(pid), `解读(${item.key}) 非法 who: ${item.who}`)
  assert(item.who === ownerNameOf(pid), `解读(${item.key}) who 须使用规范名称: ${ownerNameOf(pid)}`)
  assert(item.playlistId === pid, `解读(${item.key}) playlistId 与 who 不一致`)
  assert(validDay(item.date), `解读(${item.key}) 非法 date: ${item.date}`)
  if (item.observedAt != null) checkNoFuture(item.observedAt, nowLimit, `解读(${item.key}).observedAt`)
  if (item.change != null) assert(item.change in CHANGE_NAMES, `解读(${item.key}) 非法 change: ${item.change}`)
  if (item.previousPagePosition != null) assert(Number.isSafeInteger(item.previousPagePosition) && item.previousPagePosition >= 1, `解读(${item.key}) 非法 previousPagePosition`)
  if (item.also != null) assert(Number.isSafeInteger(item.also) && item.also >= 1, `解读(${item.key}) 非法 also`)
  assert(validPositions(item), `解读(${item.key}) 位置数字不合法`)
  for (const field of ['title', 'artist', 'group', 'summary', 'lead', 'reading', 'fact', 'caveat']) {
    assert(typeof item[field] === 'string' && item[field].trim().length > 0, `解读(${item.key}) 缺少 ${field}`)
  }
  assert(Array.isArray(item.links), `解读(${item.key}).links 须为数组`)
  for (const pair of item.links) {
    assert(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && pair[0].trim() && safeHttpsUrl(pair[1]), `解读(${item.key}) 含非法外链`)
  }
  assert(Array.isArray(item.related) && item.related.every(k => typeof k === 'string' && /^[\w-]+$/.test(k)), `解读(${item.key}).related 非法`)
  assert(Number.isSafeInteger(item.rev) && item.rev >= 1, `解读(${item.key}).rev 须为正整数`)
  if (item.titleRev != null) {
    assert(Number.isSafeInteger(item.titleRev) && item.titleRev >= 2 && item.titleRev <= item.rev,
      `解读(${item.key}).titleRev 须为已存在的标题修订版本`)
  }
  if (item.updatedAt != null) checkNoFuture(item.updatedAt, nowLimit, `解读(${item.key}).updatedAt`)
  return item
}

export function validateMusicNotes(doc, nowLimit = Date.now() + 10 * 60000) {
  assert(doc && typeof doc === 'object' && !Array.isArray(doc), 'music-notes.json 须为对象')
  assert(doc.schema === MUSIC_SCHEMA, `music-notes.json schema 必须为 ${MUSIC_SCHEMA}`)
  checkNoFuture(doc.updated, nowLimit, 'music-notes.updated')
  assert(Array.isArray(doc.items) && doc.items.length > 0 && doc.items.length <= 5000, 'music-notes.items 须为非空数组')
  const seen = new Set()
  for (const item of doc.items) {
    validateMusicNote(item, nowLimit)
    assert(!seen.has(item.key), '重复的解读 key: ' + item.key)
    seen.add(item.key)
  }
  return doc
}

export function validateMusicSnapshotArchive(doc, nowLimit = Date.now() + 10 * 60000) {
  assert(doc && typeof doc === 'object' && !Array.isArray(doc), '月度快照档案须为对象')
  assert(doc.schema === MUSIC_SCHEMA, `月度快照 schema 必须为 ${MUSIC_SCHEMA}`)
  assert(validMonth(doc.month), '非法归档月份: ' + doc.month)
  checkNoFuture(doc.updated, nowLimit, 'archive.updated')
  assert(doc.snapshots && typeof doc.snapshots === 'object' && !Array.isArray(doc.snapshots), 'archive.snapshots 须为对象')
  for (const [id, entry] of Object.entries(doc.snapshots)) {
    assert(typeof id === 'string' && id.length >= 6 && id.length <= 100, '非法归档快照 ID: ' + id)
    assert(entry && typeof entry === 'object', `归档(${id}) 须为对象`)
    assert(entry.playlistId === 'bai' || entry.playlistId === 'qing', `归档(${id}) 非法 playlistId`)
    checkNoFuture(entry.observedAt, nowLimit, `归档(${id}).observedAt`)
    assert(entry.observedAt.slice(0, 7) === doc.month, `归档(${id}) 观测月份与文件月份 ${doc.month} 不一致`)
    if (entry.kind != null) assert(VALID_ARCHIVE_KINDS.has(entry.kind), `归档(${id}) 非法 kind: ${entry.kind}`)
    if (entry.previousSnapshotId != null) {
      assert(typeof entry.previousSnapshotId === 'string' && /^[A-Za-z0-9:_-]{6,100}$/.test(entry.previousSnapshotId), `归档(${id}) 非法 previousSnapshotId`)
    }
    if (entry.previousAt != null) checkNoFuture(entry.previousAt, nowLimit, `归档(${id}).previousAt`)
    if (entry.previousFile != null) {
      assert(/^music-snapshots\/20\d\d-\d\d\.json$/.test(entry.previousFile), `归档(${id}) 非法 previousFile`)
    }
    assert(VALID_COVERAGES.has(entry.coverage), `归档(${id}) 非法 coverage`)
    assert(Array.isArray(entry.tracks) && entry.tracks.length > 0 && entry.tracks.length <= 1000, `归档(${id}).tracks 非法`)
    for (let i = 0; i < entry.tracks.length; i++) {
      const t = entry.tracks[i]
      assert(t && typeof t === 'object', `归档(${id}) 第 ${i + 1} 项须为对象`)
      assert(t.pos === i + 1, `归档(${id}) 第 ${i + 1} 项 pos 不连续: ${t.pos}`)
      assert(VALID_MEDIA_KINDS.has(t.kind), `归档(${id}) 第 ${i + 1} 项非法 kind`)
      assert(typeof t.title === 'string' && t.title.trim().length > 0 && t.title.length <= 300, `归档(${id}) 第 ${i + 1} 项非法 title`)
      assert(typeof t.artist === 'string' && t.artist.length <= 300, `归档(${id}) 第 ${i + 1} 项非法 artist`)
      if (t.version != null) assert(typeof t.version === 'string' && t.version.length <= 200, `归档(${id}) 第 ${i + 1} 项非法 version`)
      if (t.album != null) assert(typeof t.album === 'string' && t.album.length <= 200, `归档(${id}) 第 ${i + 1} 项非法 album`)
      if (t.durationMs != null) assert(Number.isSafeInteger(t.durationMs) && t.durationMs >= 0, `归档(${id}) 第 ${i + 1} 项非法 durationMs`)
    }
    if (entry.counts != null) {
      assert(
        typeof entry.counts === 'object' && entry.counts.total === entry.tracks.length,
        `归档(${id}) counts.total(${entry.counts?.total}) 与 tracks 长度(${entry.tracks.length}) 不一致`,
      )
    }
    if (entry.trackHash != null || entry.coverage === 'full') {
      assert(typeof entry.trackHash === 'string' && /^[a-f0-9]{24}$/.test(entry.trackHash), `归档(${id}) 缺少合法 trackHash`)
      const expectedHash = computeTrackHash(entry.tracks)
      assert(entry.trackHash === expectedHash, `归档(${id}) trackHash 校验失败: 期望 ${expectedHash}，实际 ${entry.trackHash}`)
    }
    if (entry.semanticHash != null) {
      assert(typeof entry.semanticHash === 'string' && /^[a-f0-9]{32}$/.test(entry.semanticHash), `归档(${id}) 非法 semanticHash`)
      const expectedSemantic = computeSemanticTrackHash(entry.tracks)
      assert(entry.semanticHash === expectedSemantic, `归档(${id}) semanticHash 校验失败: 期望 ${expectedSemantic}，实际 ${entry.semanticHash}`)
    }
    if (entry.metadataChanges != null) {
      assert(Array.isArray(entry.metadataChanges), `归档(${id}).metadataChanges 须为数组`)
      for (const mc of entry.metadataChanges) validateMetadataChangeItem(mc, `归档(${id}).metadataChanges`)
    }
  }
  return doc
}

// Collect all monthly archive relative paths referenced by music-index.json (baselines + snapshots).
export function referencedSnapshotFiles(indexDoc) {
  const files = new Set()
  for (const ym of indexDoc?.archiveMonths || []) files.add(`music-snapshots/${ym}.json`)
  for (const pl of Object.values(indexDoc?.playlists || {})) {
    if (pl?.baselineFile) files.add(pl.baselineFile)
  }
  for (const snap of indexDoc?.snapshots || []) {
    if (snap?.snapshotFile) files.add(snap.snapshotFile)
  }
  return [...files].sort()
}

// Cross-validate index, notes, and monthly archives together (baseline pointers, hashes, note refs).
export function validateMusicStoreCrossRefs(indexDoc, notesDoc, archives = {}, nowLimit = Date.now() + 10 * 60000) {
  validateMusicIndex(indexDoc, nowLimit)
  if (notesDoc) validateMusicNotes(notesDoc, nowLimit)
  for (const ym of indexDoc.archiveMonths || []) {
    assert(Object.keys(archives[ym]?.snapshots || {}).length > 0, `索引引用的历史月档缺失或为空: ${ym}`)
  }
  for (const [ym, doc] of Object.entries(archives || {})) {
    validateMusicSnapshotArchive(doc, nowLimit)
    assert(doc.month === ym, `月度冷档文件名(${ym})与内部 month(${doc.month}) 不一致`)
  }
  const noteKeys = notesDoc ? new Set(notesDoc.items.map(n => n.key)) : null

  for (const [pid, pl] of Object.entries(indexDoc.playlists)) {
    if (!pl.baselineSnapshotId && !pl.baselineFile) continue
    assert(pl.baselineSnapshotId && pl.baselineFile, `歌单(${pid}) 基线引用不完整`)
    const ym = pl.baselineFile.slice('music-snapshots/'.length, -'.json'.length)
    const entry = archives?.[ym]?.snapshots?.[pl.baselineSnapshotId]
    assert(Boolean(entry), `歌单(${pid}) 基线快照在月度冷档中缺失: ${pl.baselineFile}#${pl.baselineSnapshotId}`)
    assert(entry.playlistId === pid, `歌单(${pid}) 基线冷档归属不匹配: ${entry.playlistId}`)
    const calcHash = computeTrackHash(entry.tracks)
    if (pl.baselineTrackHash) {
      assert(
        pl.baselineTrackHash === entry.trackHash && entry.trackHash === calcHash,
        `歌单(${pid}) 基线 trackHash 与冷档曲目不一致`,
      )
    }
    if (pl.baselineSemanticHash) {
      const calcSem = computeSemanticTrackHash(entry.tracks)
      assert(
        pl.baselineSemanticHash === calcSem && (!entry.semanticHash || entry.semanticHash === calcSem),
        `歌单(${pid}) 基线 semanticHash 与冷档曲目不一致`,
      )
    }
  }

  for (const snap of indexDoc.snapshots) {
    if (noteKeys) {
      for (const k of snap.noteKeys) {
        assert(noteKeys.has(k), `快照(${snap.id}) 引用了不存在的解读 key: ${k}`)
      }
      if (snap.diff?.focusKey) {
        assert(noteKeys.has(snap.diff.focusKey), `快照(${snap.id}) diff.focusKey 不存在: ${snap.diff.focusKey}`)
      }
    }
    if (snap.snapshotFile) {
      const ym = snap.snapshotFile.slice('music-snapshots/'.length, -'.json'.length)
      const entry = archives?.[ym]?.snapshots?.[snap.id]
      assert(Boolean(entry), `快照(${snap.id}) 缺少月度冷档记录: ${snap.snapshotFile}`)
      assert(entry.playlistId === snap.playlistId, `快照(${snap.id}) 冷档归属不匹配: ${entry.playlistId}`)
      assert(entry.observedAt === snap.observedAt, `快照(${snap.id}) 冷档观测时间不一致`)
    }
  }

  if (noteKeys) {
    const owners = new Map(indexDoc.snapshots.map(s => [s.id, s.playlistId]))
    for (const note of notesDoc.items) {
      if (note.snapshotId == null) continue
      assert(owners.get(note.snapshotId) === note.playlistId, `解读(${note.key}) 引用的快照不存在或归属不符: ${note.snapshotId}`)
    }
    for (const echo of indexDoc.curations.echoes) {
      for (const [k] of echo.rows) {
        assert(noteKeys.has(k), `双人呼应(${echo.label}) 引用了不存在的解读 key: ${k}`)
      }
    }
    for (const [group, keys] of Object.entries(indexDoc.curations.featured)) {
      for (const k of keys) {
        assert(noteKeys.has(k), `重点曲目(${group}) 引用了不存在的解读 key: ${k}`)
      }
    }
  }
  return true
}

// Validate fixed-size homepage summary artifact (`news/music/latest.json`).
export function validateMusicLatest(doc, nowLimit = Date.now() + 10 * 60000) {
  assert(doc && typeof doc === 'object' && !Array.isArray(doc), 'music/latest.json 须为对象')
  assert(doc.schema === MUSIC_SCHEMA, `music/latest.json schema 必须为 ${MUSIC_SCHEMA}`)
  checkNoFuture(doc.updated, nowLimit, 'music/latest.updated')
  checkNoFuture(doc.checked, nowLimit, 'music/latest.checked')
  assert(doc.playlists && typeof doc.playlists === 'object' && !Array.isArray(doc.playlists), 'music/latest.playlists 缺失')
  for (const [id, pl] of Object.entries(doc.playlists)) {
    assert(id === 'bai' || id === 'qing', 'music/latest 非法 playlist key: ' + id)
    assert(pl && typeof pl === 'object', `music/latest.playlists.${id} 须为对象`)
    assert(pl.id === id && pl.owner === ownerNameOf(id), `music/latest.playlists.${id} 归属不一致`)
    assert(safeHttpsUrl(pl.url), `music/latest.playlists.${id}.url 非法`)
  }
  assert(Array.isArray(doc.checks) && doc.checks.length <= 2, 'music/latest.checks 最多保留 2 条')
  let prevCheckAt = ''
  for (const chk of doc.checks) {
    assert(chk && typeof chk === 'object', 'music/latest check 条目须为对象')
    checkNoFuture(chk.checked, nowLimit, 'music/latest.check.checked')
    if (prevCheckAt) assert(chk.checked <= prevCheckAt, 'music/latest.checks 非倒序')
    prevCheckAt = chk.checked
  }
  assert(Array.isArray(doc.snapshots) && doc.snapshots.length >= 1 && doc.snapshots.length <= 2, 'music/latest.snapshots 须为 1-2 条最新快照')
  const topAt = doc.snapshots[0].observedAt
  const seenIds = new Set()
  for (const snap of doc.snapshots) {
    assert(snap && typeof snap === 'object', 'music/latest snapshot 须为对象')
    assert(typeof snap.id === 'string' && /^[A-Za-z0-9:_-]{8,80}$/.test(snap.id), 'music/latest snapshot.id 非法')
    assert(!seenIds.has(snap.id), 'music/latest 重复 snapshot.id: ' + snap.id)
    seenIds.add(snap.id)
    assert(snap.playlistId in doc.playlists, 'music/latest snapshot.playlistId 未注册')
    assert(snap.who === doc.playlists[snap.playlistId].owner, 'music/latest snapshot.who 不匹配')
    checkNoFuture(snap.observedAt, nowLimit, `music/latest.snapshot(${snap.id}).observedAt`)
    assert(snap.observedAt === topAt, 'music/latest.snapshots 仅允许保留最新同一观测秒快照')
    assert(VALID_KINDS.has(snap.kind), `music/latest.snapshot(${snap.id}).kind 非法`)
    assert(VALID_COVERAGES.has(snap.coverage), `music/latest.snapshot(${snap.id}).coverage 非法`)
    if (snap.safeId != null) assert(/^[A-Za-z0-9_-]{4,120}$/.test(snap.safeId), `music/latest.snapshot(${snap.id}).safeId 非法`)
    assert(Array.isArray(snap.noteKeys) && snap.noteKeys.length <= 2, `music/latest.snapshot(${snap.id}).noteKeys 过长`)
    validateSpotlight(snap.spotlight, snap.playlistId)
    if (snap.diff != null) {
      assert(!('moved' in snap.diff), `music/latest.snapshot(${snap.id}).diff 不应包含 moved 冗长列表`)
      assert(!('windowEvicted' in snap.diff), `music/latest.snapshot(${snap.id}).diff 不应包含 windowEvicted 冗长列表`)
      validateDiff(snap.diff, `music/latest.snapshot(${snap.id})`)
      for (const listField of ['added', 'missing', 'shifts']) {
        if (snap.diff[listField] != null) {
          assert(snap.diff[listField].length <= 1, `music/latest.snapshot(${snap.id}).diff.${listField} 最多保留 1 条定位项`)
        }
      }
    }
  }
  if (doc.months != null) {
    assert(Array.isArray(doc.months) && doc.months.every(validMonth), 'music/latest.months 非法')
  }
  return doc
}

function compactTrackSummary(track, extra = {}) {
  return {
    ...(track.mediaId ? { mediaId: String(track.mediaId) } : {}),
    kind: track.kind || 'track',
    title: track.title,
    artist: track.artist || '',
    ...extra,
  }
}

// Losslessly expand compact diff.moved + diff.shifts using full tracklist(s).
export function expandDiffMoved(diff, nextTracks = [], prevTracks = null) {
  if (!diff || typeof diff !== 'object') return []
  const byPos = new Map()
  for (const m of diff.moved || []) {
    if (Number.isSafeInteger(m?.pos)) byPos.set(m.pos, { ...m, fromShift: false })
  }
  const nextByPos = new Map((nextTracks || []).map(t => [t.pos, t]))
  const prevByPos = prevTracks ? new Map(prevTracks.map(t => [t.pos, t])) : null
  for (const s of diff.shifts || []) {
    for (let pos = s.toStart; pos <= s.toEnd; pos++) {
      if (byPos.has(pos)) continue
      const prevPos = pos - s.delta
      const src = nextByPos.get(pos) || prevByPos?.get(prevPos)
      if (!src) continue
      byPos.set(pos, compactTrackSummary(src, {
        prevPos,
        pos,
        delta: s.delta,
        fromShift: true,
      }))
    }
  }
  return [...byPos.values()].sort((a, b) => a.pos - b.pos)
}

// Compute structured diff between two ordered tracklists (1-based pos).
// Pass 1 matches exact mediaId; Pass 2 falls back to normalized title+artist.
// Separates substantive order/membership changes (`changed`) from pure semantic metadata changes (`metaChanged`).
// Compresses contiguous bulk shifts (>= 3 items) into `shifts[]` so `moved[]` stays compact.
export function diffTrackLists(prevTracks = [], nextTracks = [], opts = {}) {
  const windowLimit = opts.windowLimit ?? 100
  const noteKeyByTrack = opts.noteKeyByTrack || null
  const includeShiftedMoved = Boolean(opts.includeShiftedMoved)
  const lookupNoteKey = (t) => (typeof noteKeyByTrack === 'function' ? noteKeyByTrack(t) : undefined)

  const prevById = new Map()
  const prevByTA = new Map()
  for (const t of prevTracks) {
    if (t.mediaId) {
      const key = String(t.mediaId)
      if (!prevById.has(key)) prevById.set(key, [])
      prevById.get(key).push(t)
    }
    const ta = normalizeTrackText(t.title) + '\u0000' + normalizeTrackText(t.artist)
    if (!prevByTA.has(ta)) prevByTA.set(ta, [])
    prevByTA.get(ta).push(t)
  }

  const matchedPrev = new Set()
  const matchByNextIndex = new Map()

  // Pass 1: exact mediaId matching (prevents title+artist fallback from stealing an exact ID match).
  for (let i = 0; i < nextTracks.length; i++) {
    const next = nextTracks[i]
    if (!next.mediaId) continue
    const key = String(next.mediaId)
    if (!prevById.has(key)) continue
    const cands = prevById.get(key).filter(cand => !matchedPrev.has(cand))
    if (!cands.length) continue
    let prev = cands[0]
    if (cands.length > 1) {
      cands.sort((a, b) => Math.abs(a.pos - next.pos) - Math.abs(b.pos - next.pos) || a.pos - b.pos)
      prev = cands[0]
    }
    matchedPrev.add(prev)
    matchByNextIndex.set(i, prev)
  }

  // Pass 2: normalized (title, artist) fallback for unmatched entries (e.g. mediaId swaps).
  for (let i = 0; i < nextTracks.length; i++) {
    if (matchByNextIndex.has(i)) continue
    const next = nextTracks[i]
    const ta = normalizeTrackText(next.title) + '\u0000' + normalizeTrackText(next.artist)
    const cands = (prevByTA.get(ta) || []).filter(cand => !matchedPrev.has(cand))
    if (!cands.length) continue
    let prev = cands[0]
    if (cands.length > 1) {
      cands.sort((a, b) => Math.abs(a.pos - next.pos) - Math.abs(b.pos - next.pos) || a.pos - b.pos)
      prev = cands[0]
    }
    matchedPrev.add(prev)
    matchByNextIndex.set(i, prev)
  }

  const matches = []
  const added = []
  for (let i = 0; i < nextTracks.length; i++) {
    const next = nextTracks[i]
    const prev = matchByNextIndex.get(i) || null
    if (prev) {
      matches.push({ prev, next, delta: next.pos - prev.pos })
    } else {
      const nk = lookupNoteKey(next)
      added.push(compactTrackSummary(next, { pos: next.pos, ...(nk ? { noteKey: nk } : {}) }))
    }
  }

  const rawMissing = prevTracks.filter(t => !matchedPrev.has(t))
  const windowEvicted = []
  const missing = []

  // Detect tail eviction caused by public share page window truncation (~99-100 visible items).
  const atWindowEdge = prevTracks.length >= Math.min(windowLimit - 2, 95) &&
    nextTracks.length >= prevTracks.length &&
    added.length > 0
  const maxTailDelta = Math.max(0, added.length)
  for (const item of rawMissing) {
    const nk = lookupNoteKey(item)
    const entry = compactTrackSummary(item, { prevPos: item.pos, ...(nk ? { noteKey: nk } : {}) })
    if (atWindowEdge && item.pos > prevTracks.length - maxTailDelta) {
      windowEvicted.push(entry)
    } else {
      missing.push(entry)
    }
  }

  // Group maximal contiguous runs (>= 3 items) sharing identical non-zero delta into shifts[].
  const shifts = []
  const shiftCovered = new Set()
  const byPrev = matches.slice().sort((a, b) => a.prev.pos - b.prev.pos)
  let run = []
  const flushRun = () => {
    if (run.length >= 3) {
      const first = run[0]
      const last = run[run.length - 1]
      for (const m of run) shiftCovered.add(m)
      shifts.push({
        fromStart: first.prev.pos,
        fromEnd: last.prev.pos,
        toStart: first.next.pos,
        toEnd: last.next.pos,
        delta: first.delta,
        anchorTitle: first.next.title,
        anchorFrom: first.prev.pos,
        anchorTo: first.next.pos,
      })
    }
    run = []
  }
  for (const m of byPrev) {
    if (m.delta === 0) {
      flushRun()
      continue
    }
    const prevRun = run[run.length - 1]
    if (!prevRun || (m.delta === prevRun.delta && m.prev.pos === prevRun.prev.pos + 1 && m.next.pos === prevRun.next.pos + 1)) {
      run.push(m)
    } else {
      flushRun()
      run.push(m)
    }
  }
  flushRun()

  // Compress moved[] by omitting unannotated bulk-shifted rows already described by shifts[].
  const allMovedMatches = matches.filter(m => m.delta !== 0)
  const moved = allMovedMatches
    .filter(m => {
      if (includeShiftedMoved || !shiftCovered.has(m)) return true
      return Boolean(lookupNoteKey(m.next) || lookupNoteKey(m.prev))
    })
    .map(({ prev, next, delta }) => {
      const nk = lookupNoteKey(next) || lookupNoteKey(prev)
      return compactTrackSummary(next, {
        prevPos: prev.pos,
        pos: next.pos,
        delta,
        ...(nk ? { noteKey: nk } : {}),
      })
    })
    .sort((a, b) => a.pos - b.pos)

  // Detect verified semantic metadata changes on matched items (excluding transient fields).
  const metadataChanges = []
  const metadataFields = ['mediaId', 'kind', 'title', 'artist', 'version', 'album', 'durationMs']
  for (const { prev, next } of matches) {
    const pSem = canonicalTrackSemantic(prev)
    const nSem = canonicalTrackSemantic(next)
    const fields = []
    const before = {}
    const after = {}
    for (const f of metadataFields) {
      if (pSem[f] !== nSem[f]) {
        fields.push(f)
        before[f] = pSem[f]
        after[f] = nSem[f]
      }
    }
    if (fields.length) {
      const nk = lookupNoteKey(next) || lookupNoteKey(prev)
      metadataChanges.push({
        pos: next.pos,
        prevPos: prev.pos,
        kind: nSem.kind,
        ...(nSem.mediaId ? { mediaId: nSem.mediaId } : {}),
        ...(pSem.mediaId && pSem.mediaId !== nSem.mediaId ? { prevMediaId: pSem.mediaId } : {}),
        title: next.title || nSem.title,
        artist: next.artist || nSem.artist || '',
        fields,
        before,
        after,
        ...(nk ? { noteKey: nk } : {}),
      })
    }
  }
  metadataChanges.sort((a, b) => a.pos - b.pos)

  const changed = added.length > 0 || missing.length > 0 || allMovedMatches.length > 0 || shifts.length > 0
  const metaChanged = metadataChanges.length > 0 ||
    (!changed && computeSemanticTrackHash(prevTracks) !== computeSemanticTrackHash(nextTracks))
  const semanticChanged = changed || metaChanged

  if (!changed && !metaChanged) {
    return {
      changed: false,
      metaChanged: false,
      semanticChanged: false,
      headline: '歌单曲序无变化',
      badge: '无变化',
      detail: '',
      summary: '与上次公开核对相比，曲目与顺序均无变化。',
      added: [],
      missing: [],
      windowEvicted: [],
      moved: [],
      shifts: [],
      metadataChanges: [],
    }
  }

  if (!changed && metaChanged) {
    const firstMeta = metadataChanges[0] || null
    const fieldNames = firstMeta
      ? firstMeta.fields.map(f => METADATA_FIELD_LABELS[f] || f).join('、')
      : '语义元数据'
    const count = metadataChanges.length || 1
    const headline = count === 1 && firstMeta
      ? `元数据更新 · 《${firstMeta.title}》 · #${firstMeta.pos}`
      : `曲目元数据更新 · ${count} 项`
    const detail = firstMeta
      ? `#${firstMeta.pos}《${firstMeta.title}》${fieldNames}变化${count > 1 ? `等 ${count} 项` : ''}`
      : '曲目语义元数据变化'
    const summary = `曲目顺序未变，仅记录 ${count} 项元数据更新（${detail}）。`
    return {
      changed: false,
      metaChanged: true,
      semanticChanged: true,
      headline,
      badge: '元数据更新',
      detail,
      summary,
      ...(firstMeta?.noteKey ? { focusKey: firstMeta.noteKey } : {}),
      ...(firstMeta ? { focusTitle: `《${firstMeta.title}》`, focusPos: firstMeta.pos } : {}),
      added: [],
      missing: [],
      windowEvicted: [],
      moved: [],
      shifts: [],
      metadataChanges,
    }
  }

  // Synthesize objective, rigorous Chinese headline / badge / detail / summary.
  const mainShift = shifts[0] || null
  const shiftPhrase = mainShift
    ? `${mainShift.anchorTitle ? `《${mainShift.anchorTitle}》#${mainShift.anchorFrom} → #${mainShift.anchorTo}，` : ''}原 ${mainShift.fromStart}–${mainShift.fromEnd} 项${mainShift.delta > 0 ? '顺延' : '前移'}至 ${mainShift.toStart}–${mainShift.toEnd}`
    : ''

  let headline = ''
  let badge = ''
  let focusTitle = ''
  let focusKey
  let focusPos
  let focusPrevPos

  if (added.length === 1 && missing.length === 0) {
    const [a] = added
    badge = a.pos === 1 ? '首次出现' : '新增'
    focusTitle = `《${a.title}》`
    focusKey = a.noteKey
    focusPos = a.pos
    headline = `新增 · 《${a.title}》 · #${a.pos}`
  } else if (missing.length === 1 && added.length === 0) {
    const [m] = missing
    badge = '本期未显示'
    focusTitle = `《${m.title}》`
    focusKey = m.noteKey
    focusPrevPos = m.prevPos
    headline = `《${m.title}》本期未显示`
  } else if (added.length > 0 && missing.length === 0) {
    badge = `新增 ${added.length} 项`
    focusTitle = `《${added[0].title}》等 ${added.length} 项`
    focusPos = added[0].pos
    headline = `新增《${added[0].title}》等 ${added.length} 项`
  } else if (missing.length > 0 && added.length === 0) {
    badge = `${missing.length} 项未显示`
    focusTitle = `《${missing[0].title}》等 ${missing.length} 项`
    focusPrevPos = missing[0].prevPos
    headline = `《${missing[0].title}》等 ${missing.length} 项本期未显示`
  } else if (added.length > 0 && missing.length > 0) {
    badge = '曲目更新'
    focusTitle = `新增 ${added.length} 项 · ${missing.length} 项未显示`
    headline = focusTitle
  } else {
    badge = '调序'
    const firstMoved = moved[0] || null
    if (firstMoved) {
      focusTitle = `《${firstMoved.title}》`
      focusKey = firstMoved.noteKey
      focusPos = firstMoved.pos
      focusPrevPos = firstMoved.prevPos
      headline = allMovedMatches.length === 1
        ? `调序 · 《${firstMoved.title}》 · #${firstMoved.prevPos} → #${firstMoved.pos}`
        : `曲序调整 · ${allMovedMatches.length} 项位置变化`
    } else if (mainShift) {
      focusTitle = mainShift.anchorTitle ? `《${mainShift.anchorTitle}》` : '曲序变动'
      focusPos = mainShift.anchorTo
      focusPrevPos = mainShift.anchorFrom
      headline = `曲序调整 · ${allMovedMatches.length} 项位置变化`
    } else {
      focusTitle = '曲序变动'
      headline = `曲序调整 · ${allMovedMatches.length} 项位置变化`
    }
  }

  const parts = []
  if (added.length) parts.push(`新增 ${added.length} 项（如 #${added[0].pos}《${added[0].title}》）`)
  if (missing.length) parts.push(`${missing.length} 项本期未显示（如原 #${missing[0].prevPos}《${missing[0].title}》）`)
  if (shiftPhrase) parts.push(shiftPhrase)
  else if (allMovedMatches.length) parts.push(`${allMovedMatches.length} 项位置变化`)
  if (windowEvicted.length) parts.push(`末尾 ${windowEvicted.length} 项因顺延滑出公开页展示窗口`)

  const detail = shiftPhrase || parts.join('；')
  const summary = parts.join('，') + '。'

  return {
    changed: true,
    metaChanged,
    semanticChanged: true,
    headline,
    badge,
    detail,
    summary,
    ...(focusKey ? { focusKey } : {}),
    ...(focusTitle ? { focusTitle } : {}),
    ...(focusPos != null ? { focusPos } : {}),
    ...(focusPrevPos != null ? { focusPrevPos } : {}),
    added,
    missing,
    windowEvicted,
    moved,
    shifts,
    metadataChanges,
  }
}

// Balanced-brace extractor for Qishui public SSR window._ROUTER_DATA.
export function extractRouterDataJson(html) {
  if (typeof html !== 'string' || !html) return null
  const marker = '_ROUTER_DATA'
  let searchFrom = 0
  while (searchFrom < html.length) {
    const idx = html.indexOf(marker, searchFrom)
    if (idx < 0) return null
    let i = idx + marker.length
    while (i < html.length && /[\s=]/.test(html[i])) i++
    if (html[i] !== '{') {
      searchFrom = idx + marker.length
      continue
    }
    let depth = 0
    let inStr = false
    let esc = false
    const start = i
    for (; i < html.length; i++) {
      const ch = html[i]
      if (inStr) {
        if (esc) esc = false
        else if (ch === '\\') esc = true
        else if (ch === '"') inStr = false
      } else {
        if (ch === '"') inStr = true
        else if (ch === '{') depth++
        else if (ch === '}') {
          depth--
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, i + 1))
            } catch {
              return null
            }
          }
        }
      }
    }
    return null
  }
  return null
}

// Parse a public Qishui playlist share page HTML into normalized tracks & counts.
export function parseQishuiHtml(html, expectedPlaylistId = '') {
  if (typeof html !== 'string' || html.length < 200) {
    return { ok: false, status: 'error', reason: '响应为空或过短' }
  }
  const routerData = extractRouterDataJson(html)
  const page = routerData?.loaderData?.playlist_page
  if (!page || !Array.isArray(page.medias)) {
    const blocked = /captcha|verify|waf|登录|访问受限/i.test(html)
    return { ok: false, status: 'limited', reason: blocked ? '页面受限或触发验证' : '未解析到公开歌单数据' }
  }
  const info = page.playlistInfo || {}
  if (expectedPlaylistId && info.id && String(info.id) !== String(expectedPlaylistId)) {
    return { ok: false, status: 'error', reason: `歌单 ID 不匹配: 期望 ${expectedPlaylistId}，实际 ${info.id}` }
  }
  if (!page.medias.length) {
    return { ok: false, status: 'limited', reason: '公开页曲目列表为空，拒绝覆盖' }
  }

  let malformedCount = 0
  for (const m of page.medias) {
    if (!m || typeof m !== 'object') {
      malformedCount++
      continue
    }
    const isVideo = m.type === 'video'
    const entity = isVideo ? m.entity?.video : m.entity?.track
    const raw = isVideo ? (entity?.title || entity?.description) : entity?.name
    if (!entity || typeof entity !== 'object' || !String(raw || '').trim()) {
      malformedCount++
    }
  }
  if (malformedCount > 0 && (malformedCount === page.medias.length || malformedCount / page.medias.length > 0.2)) {
    return {
      ok: false,
      status: 'limited',
      reason: `公开页曲目结构缺损（${malformedCount}/${page.medias.length} 项缺少有效实体或标题），拒绝覆盖`,
    }
  }

  let songPos = 0
  const videoPositions = []
  const tracks = page.medias.map((m, idx) => {
    const pos = idx + 1
    const isVideo = m?.type === 'video'
    const kind = isVideo ? 'video' : 'track'
    const entity = isVideo ? m?.entity?.video : m?.entity?.track
    if (isVideo) videoPositions.push(pos)
    else songPos++
    const rawTitle = isVideo
      ? (entity?.title || entity?.description || '未命名视频')
      : (entity?.name || '未命名曲目')
    const title = String(rawTitle).replace(/\s+/g, ' ').trim().slice(0, 280)
    const artists = Array.isArray(entity?.artists)
      ? entity.artists.map(a => a?.name).filter(Boolean).join('、')
      : ''
    const album = !isVideo && entity?.album?.name ? String(entity.album.name).trim().slice(0, 160) : ''
    const version = !isVideo && typeof entity?.version === 'string' && entity.version.trim()
      ? entity.version.replace(/\s+/g, ' ').trim().slice(0, 160)
      : ''
    const durationMs = Number.isFinite(entity?.duration) ? Math.round(entity.duration) : null
    return {
      pos,
      ...(isVideo ? {} : { songPos }),
      mediaId: m?.id != null ? String(m.id) : '',
      kind,
      title,
      artist: artists.slice(0, 200),
      ...(version ? { version } : {}),
      ...(album ? { album } : {}),
      ...(durationMs != null ? { durationMs } : {}),
    }
  })

  const songs = tracks.length - videoPositions.length
  const videos = videoPositions.length
  return {
    ok: true,
    status: 'ok',
    remotePlaylistId: info.id ? String(info.id) : String(expectedPlaylistId || ''),
    publicTitle: String(info.public_title || info.title || ''),
    ownerNickname: String(info.owner?.nickname || ''),
    counts: {
      total: tracks.length,
      songs,
      videos,
      videoPositions,
    },
    resourceCounts: info.resource_cnt
      ? {
          songs: Number(info.resource_cnt.track_cnt) || 0,
          videos: Number(info.resource_cnt.ugc_video_cnt) || 0,
          visible: Number(info.stats?.count_visible) || 0,
        }
      : null,
    trackHash: computeTrackHash(tracks),
    semanticHash: computeSemanticTrackHash(tracks),
    tracks,
  }
}

// Detect non-empty but degraded / truncated / placeholder public SSR observations
// by comparing against the verified previous baseline rather than hardcoded playlist totals.
export function detectDegradedObservation(obs, prevFull, _playlist = {}) {
  const nextTracks = Array.isArray(obs?.tracks) ? obs.tracks : []
  if (!nextTracks.length) {
    return { degraded: true, reason: '公开页曲目列表为空，拒绝覆盖' }
  }

  let emptyOrPlaceholder = 0
  for (const t of nextTracks) {
    const title = String(t?.title || '').trim()
    if (!title) {
      return { degraded: true, reason: '公开页包含空标题曲目，判定为缺损页' }
    }
    if (title === '未命名曲目' || title === '未命名视频') emptyOrPlaceholder++
  }
  if (emptyOrPlaceholder > 0 && emptyOrPlaceholder / nextTracks.length > 0.2) {
    return {
      degraded: true,
      reason: `公开页过半/大比例占位标题（${emptyOrPlaceholder}/${nextTracks.length}），判定为缺损页`,
    }
  }

  if (!prevFull || !Array.isArray(prevFull.tracks) || !prevFull.tracks.length) {
    return { degraded: false }
  }

  const prevTracks = prevFull.tracks
  const prevLen = prevTracks.length
  const nextLen = nextTracks.length
  const drop = prevLen - nextLen

  // 1) Sudden disappearance of mediaIds compared to a mediaId-bearing baseline.
  if (prevLen >= 10) {
    const prevWithId = prevTracks.filter(t => t.mediaId).length
    const nextWithId = nextTracks.filter(t => t.mediaId).length
    if (prevWithId / prevLen >= 0.8 && nextWithId / nextLen < 0.6) {
      return {
        degraded: true,
        reason: `公开页曲目 ID 异常缺失（${nextWithId}/${nextLen}），判定为缺损页`,
      }
    }
  }

  // 2) Severe count plunge relative to verified baseline (never blocks normal 1–9 track drops).
  if (prevLen >= 20) {
    if (drop >= 10 && nextLen < Math.ceil(prevLen * 0.65)) {
      return {
        degraded: true,
        reason: `公开页曲目异常骤减（${prevLen} → ${nextLen}），判定为受限/截断页，保留上一基线`,
      }
    }

    // 3) Contradiction between SSR reported visible/resource totals and delivered tracks.
    // Compares against min(prevLen, reported) so windowLimit (~99-100) vs total (>100) never false-triggers.
    const reportedVisible = Number(obs?.resourceCounts?.visible) || 0
    const reportedTotal = (Number(obs?.resourceCounts?.songs) || 0) + (Number(obs?.resourceCounts?.videos) || 0)
    const reportedRef = reportedVisible > 0 ? reportedVisible : reportedTotal
    if (reportedRef > 0) {
      const expectedFloor = Math.min(prevLen, reportedRef)
      if (expectedFloor - nextLen >= 10) {
        return {
          degraded: true,
          reason: `公开页声称可见 ${reportedRef} 项但仅返回 ${nextLen} 项（低于已验证基线 ${prevLen} 项），判定为截断页`,
        }
      }
    }

    // 4) Near-zero overlap with verified baseline (e.g., returned a fallback/wrong playlist).
    if (nextLen >= 10) {
      const prevIds = new Set(prevTracks.map(t => t.mediaId).filter(Boolean).map(String))
      const prevTA = new Set(prevTracks.map(t => normalizeTrackText(t.title) + '\u0000' + normalizeTrackText(t.artist)))
      let overlap = 0
      for (const t of nextTracks) {
        if (t.mediaId && prevIds.has(String(t.mediaId))) {
          overlap++
        } else if (prevTA.has(normalizeTrackText(t.title) + '\u0000' + normalizeTrackText(t.artist))) {
          overlap++
        }
      }
      const denom = Math.min(prevLen, nextLen)
      if (overlap / denom < 0.2) {
        return {
          degraded: true,
          reason: `公开页与已验证基线重合度过低（${overlap}/${denom}），疑似异常页，拒绝覆盖`,
        }
      }
    }
  } else if (prevLen >= 5) {
    if (drop >= 4 && nextLen <= Math.floor(prevLen * 0.4)) {
      return {
        degraded: true,
        reason: `公开页曲目异常骤减（${prevLen} → ${nextLen}），判定为受限/截断页`,
      }
    }
  }

  return { degraded: false }
}

export function sortSnapshotsDesc(snapshots) {
  return [...snapshots].sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id))
}

// Apply one or more playlist observations atomically onto cloned indexDoc + monthly archives.
export function applyObservations(indexDoc, archiveMap = {}, batch = {}, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  validateMusicIndex(indexDoc, nowLimit)
  const checked = batch.checked || formatBjtStamp()
  checkNoFuture(checked, nowLimit, 'batch.checked')
  assert(checked >= indexDoc.checked, `时钟回退: ${checked} < ${indexDoc.checked}`)
  if (indexDoc.checks?.length) {
    assert(checked >= indexDoc.checks[0].checked, `巡检时钟回退: ${checked} < ${indexDoc.checks[0].checked}`)
  }
  const mode = batch.mode || 'cli'
  const baselineOnly = Boolean(opts.baseline)
  const baselineIfMissing = Boolean(opts.baselineIfMissing)
  const nextIndex = structuredClone(indexDoc)
  const nextArchives = {}
  for (const [ym, doc] of Object.entries(archiveMap)) {
    validateMusicSnapshotArchive(doc, nowLimit)
    assert(doc.month === ym, `月度冷档键(${ym})与内部 month(${doc.month}) 不一致`)
    nextArchives[ym] = structuredClone(doc)
  }

  const results = {}
  const changedPlaylists = []
  const createdSnapshots = []
  const archivedSnapshots = []
  const metadataSnapshots = []
  const degradedReasons = {}
  const updatedMonths = new Set()

  const ensureMonthArchive = (ym) => {
    if (!nextArchives[ym]) {
      nextArchives[ym] = { schema: MUSIC_SCHEMA, month: ym, updated: checked, snapshots: {} }
    } else {
      assert(checked >= nextArchives[ym].updated, `冷档(${ym}) 时钟回退: ${checked} < ${nextArchives[ym].updated}`)
    }
    return nextArchives[ym]
  }

  const writeImmutableArchiveEntry = (ym, entryId, entry) => {
    const monthDoc = ensureMonthArchive(ym)
    assert(!(entryId in monthDoc.snapshots), `拒绝覆写已有不可变冷档快照: ${ym}/${entryId}`)
    monthDoc.snapshots[entryId] = entry
    monthDoc.updated = entry.observedAt > monthDoc.updated ? entry.observedAt : monthDoc.updated
    if (checked > monthDoc.updated) monthDoc.updated = checked
    updatedMonths.add(ym)
  }

  // Strictly resolve the latest verified full archived tracklist across both playlist baseline pointer
  // (which advances on silent baselines and pure metadata snapshots) and index full snapshots.
  // Fails closed if any referenced baseline/archive is missing or tampered.
  const findPreviousFullTracks = (pid) => {
    const pl = nextIndex.playlists[pid]
    const candidates = []

    const loadCandidate = (snapshotId, snapshotFile, label, preferOnTie) => {
      const ym = snapshotFile.slice('music-snapshots/'.length, -'.json'.length)
      const entry = nextArchives[ym]?.snapshots?.[snapshotId]
      assert(Boolean(entry && entry.tracks?.length), `歌单(${pid}) ${label}冷档缺失: ${snapshotFile}#${snapshotId}`)
      assert(entry.playlistId === pid, `歌单(${pid}) ${label}冷档归属不匹配`)
      const calcHash = computeTrackHash(entry.tracks)
      assert(entry.trackHash === calcHash, `歌单(${pid}) ${label}冷档 trackHash 校验失败`)
      const calcSem = computeSemanticTrackHash(entry.tracks)
      if (entry.semanticHash) {
        assert(entry.semanticHash === calcSem, `歌单(${pid}) ${label}冷档 semanticHash 校验失败`)
      }
      if (pl?.baselineSnapshotId === snapshotId) {
        if (pl.baselineTrackHash) {
          assert(pl.baselineTrackHash === calcHash, `歌单(${pid}) 索引基线 trackHash 与冷档不一致`)
        }
        if (pl.baselineSemanticHash) {
          assert(pl.baselineSemanticHash === calcSem, `歌单(${pid}) 索引基线 semanticHash 与冷档不一致`)
        }
      }
      candidates.push({
        snapshotId,
        snapshotFile,
        observedAt: entry.observedAt,
        tracks: entry.tracks,
        counts: entry.counts || null,
        resourceCounts: entry.resourceCounts || null,
        trackHash: calcHash,
        semanticHash: calcSem,
        preferOnTie,
      })
    }

    if (pl?.baselineSnapshotId || pl?.baselineFile) {
      assert(pl.baselineSnapshotId && pl.baselineFile, `歌单(${pid}) 基线指针不完整`)
      loadCandidate(pl.baselineSnapshotId, pl.baselineFile, '基线', 1)
    }

    let latestFull = null
    for (const s of nextIndex.snapshots) {
      if (s.playlistId !== pid || s.coverage !== 'full' || !s.snapshotFile) continue
      if (!latestFull || s.observedAt > latestFull.observedAt) latestFull = s
    }
    if (latestFull && latestFull.id !== pl?.baselineSnapshotId) {
      loadCandidate(latestFull.id, latestFull.snapshotFile, '全量快照', 0)
    }

    if (!candidates.length) return null
    candidates.sort((a, b) =>
      b.observedAt.localeCompare(a.observedAt) ||
      (b.preferOnTie - a.preferOnTie) ||
      a.snapshotId.localeCompare(b.snapshotId))
    return candidates[0]
  }

  for (const obs of batch.observations || []) {
    const pid = playlistIdOf(obs.playlistId)
    assert(pid && pid in nextIndex.playlists, '未注册的歌单: ' + obs.playlistId)
    const pl = nextIndex.playlists[pid]
    if (!obs.ok || obs.status !== 'ok') {
      results[pid] = VALID_CHECK_STATUS.has(obs.status) ? obs.status : 'error'
      if (obs.reason) degradedReasons[pid] = String(obs.reason)
      continue
    }

    const observedAt = obs.observedAt || checked
    checkNoFuture(observedAt, nowLimit, `observation(${pid}).observedAt`)
    assert(observedAt <= checked, `观测时间晚于巡检时间: ${observedAt} > ${checked}`)
    assert(Array.isArray(obs.tracks) && obs.tracks.length > 0, `observation(${pid}) 缺少 tracks`)
    const tracks = obs.tracks.map((t, i) => sanitizeTrack(t, i + 1))
    const trackHash = obs.trackHash || computeTrackHash(tracks)
    assert(trackHash === computeTrackHash(tracks), `observation(${pid}) trackHash 与 tracks 不一致`)
    const semanticHash = obs.semanticHash || computeSemanticTrackHash(tracks)
    assert(semanticHash === computeSemanticTrackHash(tracks), `observation(${pid}) semanticHash 与 tracks 不一致`)
    const ym = observedAt.slice(0, 7)
    const snapshotFile = `music-snapshots/${ym}.json`

    const prevFull = findPreviousFullTracks(pid)
    if (prevFull) {
      assert(observedAt >= prevFull.observedAt, `歌单(${pid}) 观测时钟回退: ${observedAt} < ${prevFull.observedAt}`)
    }

    // Reject non-empty but degraded / truncated / placeholder public pages without overwriting previous snapshots.
    const deg = detectDegradedObservation({ ...obs, tracks }, prevFull, pl)
    if (deg.degraded) {
      results[pid] = 'limited'
      degradedReasons[pid] = deg.reason
      continue
    }

    // First full capture in baseline mode (or scheduled auto-baseline): record baseline silently without false change alerts.
    if (!prevFull && (baselineOnly || baselineIfMissing)) {
      const baseId = `${pid}:baseline:${observedAt.slice(0, 19)}`
      writeImmutableArchiveEntry(ym, baseId, {
        playlistId: pid,
        observedAt,
        kind: 'baseline',
        coverage: 'full',
        counts: obs.counts,
        ...(obs.resourceCounts ? { resourceCounts: obs.resourceCounts } : {}),
        trackHash,
        semanticHash,
        tracks,
      })
      pl.baselineSnapshotId = baseId
      pl.baselineFile = snapshotFile
      pl.baselineTrackHash = trackHash
      pl.baselineSemanticHash = semanticHash
      if (obs.publicTitle) pl.publicTitle = obs.publicTitle
      results[pid] = 'ok'
      archivedSnapshots.push({
        id: baseId,
        playlistId: pid,
        who: pl.owner,
        observedAt,
        kind: 'baseline',
        coverage: 'full',
        snapshotFile,
        counts: obs.counts,
        trackHash,
        semanticHash,
      })
      continue
    }

    if (prevFull) {
      const diff = diffTrackLists(prevFull.tracks, tracks, { windowLimit: pl.windowLimit || 100 })
      if (!diff.semanticChanged) {
        results[pid] = 'unchanged'
        continue
      }
      assert(
        observedAt !== prevFull.observedAt,
        `同一秒(${observedAt})已存在不同内容的歌单(${pid})归档快照，拒绝重复入库覆盖`,
      )

      // Pure semantic metadata change (rename / same-title-artist mediaId swap / duration / album / version / kind):
      // preserve an independent immutable snapshot & advance baseline without emitting substantive change or RSS.
      if (!diff.changed) {
        const metaId = `${pid}:meta:${observedAt.slice(0, 19)}`
        writeImmutableArchiveEntry(ym, metaId, {
          playlistId: pid,
          observedAt,
          kind: 'metadata',
          coverage: 'full',
          previousSnapshotId: prevFull.snapshotId,
          previousAt: prevFull.observedAt,
          ...(prevFull.snapshotFile ? { previousFile: prevFull.snapshotFile } : {}),
          counts: obs.counts,
          ...(obs.resourceCounts ? { resourceCounts: obs.resourceCounts } : {}),
          trackHash,
          semanticHash,
          metadataChanges: diff.metadataChanges,
          tracks,
        })
        pl.baselineSnapshotId = metaId
        pl.baselineFile = snapshotFile
        pl.baselineTrackHash = trackHash
        pl.baselineSemanticHash = semanticHash
        if (obs.publicTitle) pl.publicTitle = obs.publicTitle
        results[pid] = 'ok'
        const metaRecord = {
          id: metaId,
          playlistId: pid,
          who: pl.owner,
          observedAt,
          previousSnapshotId: prevFull.snapshotId,
          previousAt: prevFull.observedAt,
          previousFile: prevFull.snapshotFile || null,
          kind: 'metadata',
          coverage: 'full',
          snapshotFile,
          counts: obs.counts,
          trackHash,
          semanticHash,
          metadataChanges: diff.metadataChanges,
        }
        metadataSnapshots.push(metaRecord)
        archivedSnapshots.push(metaRecord)
        continue
      }

      const snapId = snapshotIdFor(pid, observedAt)
      assert(!nextIndex.snapshots.some(s => s.id === snapId), '该秒快照已存在: ' + snapId)
      const prevRound = nextIndex.snapshots.find(s => s.playlistId === pid)
      writeImmutableArchiveEntry(ym, snapId, {
        playlistId: pid,
        observedAt,
        kind: 'update',
        coverage: 'full',
        previousSnapshotId: prevFull.snapshotId,
        previousAt: prevFull.observedAt,
        ...(prevFull.snapshotFile ? { previousFile: prevFull.snapshotFile } : {}),
        counts: obs.counts,
        ...(obs.resourceCounts ? { resourceCounts: obs.resourceCounts } : {}),
        trackHash,
        semanticHash,
        tracks,
      })
      const {
        changed: _ignoredChanged,
        metaChanged: _ignoredMeta,
        semanticChanged: _ignoredSem,
        metadataChanges,
        ...restDiff
      } = diff
      const cleanDiff = {
        ...restDiff,
        ...(metadataChanges?.length ? { metadataChanges } : {}),
      }
      const snapRecord = {
        id: snapId,
        playlistId: pid,
        who: pl.owner,
        observedAt,
        observedUntil: null,
        previousSnapshotId: prevFull.snapshotId || prevRound?.id || null,
        previousAt: prevFull.observedAt,
        kind: 'update',
        coverage: 'full',
        snapshotFile,
        counts: obs.counts,
        noteKeys: [],
        spotlight: { positions: compareSpotlight(prevFull.tracks, tracks) },
        diff: cleanDiff,
      }
      nextIndex.snapshots.push(snapRecord)
      pl.baselineSnapshotId = snapId
      pl.baselineFile = snapshotFile
      pl.baselineTrackHash = trackHash
      pl.baselineSemanticHash = semanticHash
      if (obs.publicTitle) pl.publicTitle = obs.publicTitle
      results[pid] = 'ok'
      changedPlaylists.push(pid)
      createdSnapshots.push(snapRecord)
      archivedSnapshots.push(snapRecord)
    } else {
      // No prior full baseline & not silent baseline -> record explicit kind:'baseline' snapshot, NEVER trigger change alert.
      const snapId = snapshotIdFor(pid, observedAt)
      assert(!nextIndex.snapshots.some(s => s.id === snapId), '该秒快照已存在: ' + snapId)
      const prevRound = nextIndex.snapshots.find(s => s.playlistId === pid)
      writeImmutableArchiveEntry(ym, snapId, {
        playlistId: pid,
        observedAt,
        kind: 'baseline',
        coverage: 'full',
        counts: obs.counts,
        ...(obs.resourceCounts ? { resourceCounts: obs.resourceCounts } : {}),
        trackHash,
        semanticHash,
        tracks,
      })
      const snapRecord = {
        id: snapId,
        playlistId: pid,
        who: pl.owner,
        observedAt,
        observedUntil: null,
        previousSnapshotId: prevRound?.id || null,
        previousAt: prevRound?.observedAt || null,
        kind: 'baseline',
        coverage: 'full',
        snapshotFile,
        counts: obs.counts,
        noteKeys: [],
        diff: {
          headline: `全量曲目基线 · ${obs.counts.total} 项`,
          badge: '全量基线',
          detail: `${obs.counts.songs} 首歌曲 · ${obs.counts.videos} 条视频`,
          summary: `首次自动记录完整公开分享页，共 ${obs.counts.total} 项（${obs.counts.songs} 首歌曲、${obs.counts.videos} 条视频）。`,
          added: [],
          missing: [],
          windowEvicted: [],
          moved: [],
          shifts: [],
        },
      }
      nextIndex.snapshots.push(snapRecord)
      pl.baselineSnapshotId = snapId
      pl.baselineFile = snapshotFile
      pl.baselineTrackHash = trackHash
      pl.baselineSemanticHash = semanticHash
      if (obs.publicTitle) pl.publicTitle = obs.publicTitle
      results[pid] = 'ok'
      createdSnapshots.push(snapRecord)
      archivedSnapshots.push(snapRecord)
    }
  }

  nextIndex.snapshots = sortSnapshotsDesc(nextIndex.snapshots)
  nextIndex.checked = checked
  if (changedPlaylists.length || updatedMonths.size) {
    // Silent baselines and metadata revisions have no public timeline record. A later
    // baseline can move to another month without making their archives unreachable.
    const months = new Set(indexDoc.archiveMonths || [])
    for (const [ym, doc] of Object.entries(nextArchives)) {
      if (Object.keys(doc.snapshots).length) months.add(ym)
    }
    nextIndex.archiveMonths = [...months].sort()
    nextIndex.updated = checked > nextIndex.updated ? checked : nextIndex.updated
  }
  const checkEntry = {
    checked,
    mode: baselineOnly ? 'baseline' : mode,
    results,
    changed: changedPlaylists,
  }
  nextIndex.checks = [checkEntry, ...nextIndex.checks.filter(c => c.checked !== checked)].slice(0, MAX_CHECKS)

  validateMusicIndex(nextIndex, nowLimit)
  for (const ym of updatedMonths) validateMusicSnapshotArchive(nextArchives[ym], nowLimit)

  return {
    index: nextIndex,
    archives: nextArchives,
    updatedMonths: [...updatedMonths],
    changedPlaylists,
    createdSnapshots,
    archivedSnapshots,
    metadataSnapshots,
    degradedReasons,
    checkEntry,
  }
}

// Upsert a single note cleanly: increments rev on edits without disturbing snapshot timeline.
export function upsertNote(notesDoc, indexDoc, input, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  const stamp = opts.updatedAt || formatBjtStamp()
  checkNoFuture(stamp, nowLimit, 'note.updatedAt')
  validateMusicNotes(notesDoc, nowLimit)
  assert(stamp >= notesDoc.updated, `解读时钟回退: ${stamp} < ${notesDoc.updated}`)
  if (indexDoc) validateMusicIndex(indexDoc, nowLimit)

  const nextNotes = structuredClone(notesDoc)
  const nextIndex = indexDoc ? structuredClone(indexDoc) : null
  const existingIdx = nextNotes.items.findIndex(x => x.key === input.key)
  const existing = existingIdx >= 0 ? nextNotes.items[existingIdx] : null
  // Partial revisions inherit the original owner. Never fall back to the legacy default playlist.
  const owner = input.who ?? input.playlistId ?? existing?.who
  assert(owner != null, `新增解读(${input.key}) 须指定 who 或 playlistId`)
  const pid = playlistIdOf(owner)
  assert(pid && (input.playlistId == null || input.playlistId === pid), `解读(${input.key}) 歌单归属无效或冲突`)

  const candidate = {
    key: input.key,
    who: ownerNameOf(pid),
    playlistId: pid,
    snapshotId: input.snapshotId ?? existing?.snapshotId ?? null,
    date: input.date ?? existing?.date ?? stamp.slice(0, 10),
    observedAt: input.observedAt !== undefined ? input.observedAt : (existing?.observedAt ?? null),
    change: input.change !== undefined ? input.change : (existing?.change ?? null),
    pagePosition: input.pagePosition !== undefined ? input.pagePosition : (existing?.pagePosition ?? null),
    previousPagePosition: input.previousPagePosition !== undefined ? input.previousPagePosition : (existing?.previousPagePosition ?? null),
    position: input.position !== undefined ? input.position : (existing?.position ?? null),
    also: input.also !== undefined ? input.also : (existing?.also ?? null),
    title: input.title ?? existing?.title,
    artist: input.artist ?? existing?.artist,
    version: input.version !== undefined ? input.version : (existing?.version ?? null),
    group: input.group ?? existing?.group,
    summary: input.summary ?? existing?.summary ?? input.lead ?? existing?.lead,
    lead: input.lead ?? existing?.lead,
    reading: input.reading ?? existing?.reading,
    fact: input.fact ?? existing?.fact,
    caveat: input.caveat ?? existing?.caveat,
    links: input.links ?? existing?.links ?? [],
    related: input.related ?? existing?.related ?? [],
    rev: existing ? existing.rev : 1,
    ...(existing?.titleRev ? { titleRev: existing.titleRev } : {}),
    ...(existing?.updatedAt ? { updatedAt: existing.updatedAt } : {}),
  }

  let status = 'added'
  if (existing) {
    // These fields identify the original observation and determine the RSS publication date.
    for (const field of ['playlistId', 'snapshotId', 'observedAt', 'date']) {
      assert((candidate[field] ?? null) === (existing[field] ?? null), `修订解读(${input.key}) 不可变更 ${field}`)
    }
    const stripMeta = (obj) => {
      const { rev: _r, updatedAt: _u, ...rest } = obj
      return JSON.stringify(Object.keys(rest).sort().map(key => [key, rest[key]]))
    }
    if (stripMeta(existing) === stripMeta(candidate)) {
      return { notes: nextNotes, index: nextIndex, item: existing, status: 'unchanged' }
    } else {
      candidate.rev = existing.rev + 1
      if (candidate.title !== existing.title) candidate.titleRev = candidate.rev
      candidate.updatedAt = stamp
      nextNotes.items[existingIdx] = candidate
      nextNotes.updated = stamp > nextNotes.updated ? stamp : nextNotes.updated
      status = 'revised'
    }
  } else {
    candidate.updatedAt = stamp
    nextNotes.items.unshift(candidate)
    nextNotes.updated = stamp > nextNotes.updated ? stamp : nextNotes.updated
  }

  validateMusicNotes(nextNotes, nowLimit)

  if (nextIndex) {
    let indexTouched = false
    if (candidate.snapshotId) {
      const snap = nextIndex.snapshots.find(s => s.id === candidate.snapshotId)
      assert(snap?.playlistId === pid, `解读(${candidate.key}) 引用的快照不存在或归属不符: ${candidate.snapshotId}`)
      if (!snap.noteKeys.includes(candidate.key)) {
        snap.noteKeys.push(candidate.key)
        indexTouched = true
      }
    }
    if (indexTouched) {
      nextIndex.updated = stamp > nextIndex.updated ? stamp : nextIndex.updated
    }
    validateMusicIndex(nextIndex, nowLimit)
  }

  return { notes: nextNotes, index: nextIndex, item: candidate, status }
}

// Keep the observed diff immutable. A prose-only revision must not replace an
// editor's short title with the longer track name from the linked essay.
export function displayMusicDiff(diff, note) {
  if (!diff?.focusKey || !note?.titleRev || note.key !== diff.focusKey) return diff
  // Reserve the brackets and ellipsis within the 200 UTF-16 unit summary limit.
  const title = note.title.length <= 198 ? note.title : note.title.slice(0, 197).replace(/[\uD800-\uDBFF]$/, '') + '…'
  const focusTitle = `《${title}》`
  const headline = diff.focusTitle && diff.headline?.includes(diff.focusTitle)
    ? diff.headline.replace(diff.focusTitle, () => focusTitle)
    : diff.headline
  return { ...diff, focusTitle, headline: headline?.length > 200 ? focusTitle : headline }
}

// Deterministic read-only legacy compatibility projection for root edition.json.
// Preserves legacy edition.json shape ({ edition: 1, stories: [...] }) for external consumers.
export function deriveLegacyEdition(indexDoc, notesDoc, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  validateMusicIndex(indexDoc, nowLimit)
  validateMusicNotes(notesDoc, nowLimit)
  const stories = notesDoc.items
    .filter(item => item.playlistId === 'bai' || (item.playlistId === 'qing' && item.observedAt && item.observedAt > '2026-12-18T01:11:38+08:00'))
    .map(item => {
      const row = {
        key: item.key,
        ...(item.playlistId !== 'bai' ? { who: item.playlistId } : {}),
        date: item.date,
        ...(item.observedAt ? { observedAt: item.observedAt } : {}),
        ...(item.change ? { change: item.change } : {}),
        ...(item.pagePosition != null ? { pagePosition: item.pagePosition } : {}),
        ...(item.previousPagePosition != null ? { previousPagePosition: item.previousPagePosition } : {}),
        ...(item.position !== undefined ? { position: item.position } : {}),
        title: item.title,
        artist: item.artist,
        lead: item.lead,
        group: item.group,
        fact: item.fact,
        reading: item.reading,
        caveat: item.caveat,
        links: item.links,
        related: item.related,
      }
      return row
    })
  return { edition: 1, stories }
}

export function formatRoundLabel(snapshot, allSnapshots = []) {
  const at = snapshot.observedAt || snapshot.at
  const until = snapshot.observedUntil || snapshot.until
  const sameMinute = allSnapshots.some(other =>
    other && other !== snapshot && (other.observedAt || other.at) !== at &&
    (other.observedAt || other.at).slice(0, 16) === at.slice(0, 16))
  return at.slice(0, 10).replaceAll('-', '.') + ' ' + at.slice(11, sameMinute ? 19 : 16) +
    (until ? '–' + until.slice(11, 16) : '')
}

export function roundHeadline(snapshot) {
  if (snapshot?.diff?.headline) return snapshot.diff.headline
  if (snapshot?.feature) return snapshot.feature.title + snapshot.feature.badge
  const changes = snapshot?.changes || []
  if (snapshot?.kind === 'opening' || snapshot?.opening) return '首日记录 · 93 首歌和 4 条视频'
  if (snapshot?.kind === 'archive' || snapshot?.archived) {
    return changes.length ? `《春泥》等 ${changes.length} 首解读` : '早上翻到第 86 行'
  }
  if (changes.length === 1) {
    const [item] = changes
    const ch = item.change && item.change !== 'clue' ? CHANGE_NAMES[item.change] : ''
    return [ch, `《${item.title}》`, item.pagePosition && `#${item.pagePosition}`].filter(Boolean).join(' · ')
  }
  return changes.length ? `本次记录 ${changes.length} 项` : '公开歌单核对'
}

// Strip XML 1.0 illegal control characters and replace lone UTF-16 surrogates.
function cleanXmlText(value) {
  let s = String(value ?? '')
  if (typeof s.toWellFormed === 'function') {
    s = s.toWellFormed()
  } else {
    s = s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
  }
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
}

function escXml(value) {
  return cleanXmlText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function escHtml(value) {
  return cleanXmlText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function fmtRssDate(ms) {
  const d = new Date(ms)
  assert(!Number.isNaN(d.getTime()), '无效 RSS 日期毫秒值: ' + ms)
  return d.toUTCString()
}

function isEmitableSnapshot(snap) {
  if (!snap || snap.kind === 'baseline' || snap.kind === 'metadata') return false
  if (snap.kind === 'update' && snap.coverage === 'full' && snap.diff) {
    const diffCount =
      (snap.diff.added?.length || 0) +
      (snap.diff.missing?.length || 0) +
      (snap.diff.moved?.length || 0) +
      (snap.diff.shifts?.length || 0)
    if (diffCount === 0 && !(snap.noteKeys?.length > 0)) return false
  }
  return true
}

function buildSnapshotDescriptionHtml(snap, noteByKey) {
  const lines = []
  const timeText = snap.observedUntil
    ? `${snap.observedAt} 至 ${snap.observedUntil}`
    : snap.observedAt
  lines.push(`<p><strong>${escHtml(snap.who)}</strong> · 观测时间：${escHtml(timeText)}</p>`)
  if (snap.diff?.summary) {
    lines.push(`<p>${escHtml(snap.diff.summary)}</p>`)
  } else if (snap.diff?.detail) {
    lines.push(`<p>${escHtml(snap.diff.detail)}</p>`)
  } else if (snap.counts?.total != null) {
    const parts = [`公开页共 ${snap.counts.total} 项`]
    if (snap.counts.songs != null) parts.push(`${snap.counts.songs} 首歌曲`)
    if (snap.counts.videos != null) parts.push(`${snap.counts.videos} 条视频`)
    lines.push(`<p>${escHtml(parts.join('，'))}。</p>`)
  }

  const fmtTrackList = (items, posField) =>
    items.slice(0, 6).map(t => {
      const pos = t[posField] != null ? `#${t[posField]} ` : ''
      const artist = t.artist ? `（${t.artist}）` : ''
      return `${pos}《${t.title}》${artist}`
    }).join('、') + (items.length > 6 ? ` 等 ${items.length} 项` : '')

  if (snap.diff?.added?.length) {
    lines.push(`<p>新增：${escHtml(fmtTrackList(snap.diff.added, 'pos'))}</p>`)
  }
  if (snap.diff?.missing?.length) {
    lines.push(`<p>本期未显示：${escHtml(fmtTrackList(snap.diff.missing, 'prevPos'))}</p>`)
  }
  if (snap.diff?.windowEvicted?.length) {
    lines.push(`<p>窗口顺延滑出：${escHtml(fmtTrackList(snap.diff.windowEvicted, 'prevPos'))}</p>`)
  }
  if (snap.diff?.shifts?.length) {
    const s = snap.diff.shifts[0]
    const dir = s.delta > 0 ? '顺延' : '前移'
    lines.push(`<p>整体位移：原 ${s.fromStart}–${s.fromEnd} 项${dir}至 ${s.toStart}–${s.toEnd}</p>`)
  } else if (snap.diff?.moved?.length) {
    const mv = snap.diff.moved.slice(0, 5).map(m => `《${m.title}》#${m.prevPos} → #${m.pos}`).join('、')
    lines.push(`<p>曲序变化：${escHtml(mv)}${snap.diff.moved.length > 5 ? ` 等 ${snap.diff.moved.length} 项` : ''}</p>`)
  }

  const linkedNotes = (snap.noteKeys || []).map(k => noteByKey.get(k)).filter(Boolean)
  if (linkedNotes.length) {
    const titles = linkedNotes.slice(0, 6).map(n => `《${n.title}》`).join('、') +
      (linkedNotes.length > 6 ? ` 等 ${linkedNotes.length} 篇` : '')
    lines.push(`<p>关联解读：${escHtml(titles)}</p>`)
  }
  return lines.join('')
}

function buildNoteDescriptionHtml(note, pubIso) {
  const lines = []
  const metaParts = [note.who]
  if (note.change === 'removed') metaParts.push('本期未显示')
  else if (note.change && CHANGE_NAMES[note.change]) metaParts.push(CHANGE_NAMES[note.change])
  if (note.pagePosition != null) metaParts.push(`第 ${note.pagePosition} 项`)
  else if (note.previousPagePosition != null) metaParts.push(`原第 ${note.previousPagePosition} 项`)
  metaParts.push(`观测时间：${note.observedAt || pubIso.slice(0, 10)}`)
  lines.push(`<p><strong>${escHtml(metaParts.join(' · '))}</strong></p>`)
  if (note.lead) lines.push(`<p>${escHtml(note.lead)}</p>`)
  if (note.summary && note.summary !== note.lead) lines.push(`<p>${escHtml(note.summary)}</p>`)
  if (note.fact) lines.push(`<p>公开事实：${escHtml(note.fact)}</p>`)
  if (note.caveat) lines.push(`<p>注：${escHtml(note.caveat)}</p>`)
  return lines.join('')
}

// Pure deterministic RSS 2.0 generator for 纯稚听歌记 (news/music.xml).
// Emits real change snapshots + curated notes with stable GUIDs, canonical direct links,
// immutable pubDates (prose edits preserve identity), and zero baseline/unchanged/limited noise.
export function buildMusicRss(indexDoc, notesDoc, opts = {}) {
  const nowLimit = opts.nowLimit ?? Date.now() + 10 * 60000
  validateMusicIndex(indexDoc, nowLimit)
  validateMusicNotes(notesDoc, nowLimit)

  const siteBase = String(opts.siteUrl || MUSIC_SITE_URL).replace(/\/+$/, '')
  const limit = Math.max(1, Number(opts.limit ?? MUSIC_RSS_CAP) || MUSIC_RSS_CAP)

  const snapshotById = new Map(indexDoc.snapshots.map(s => [s.id, s]))
  const noteByKey = new Map(notesDoc.items.map(n => [n.key, n]))

  const entries = []

  for (const snap of indexDoc.snapshots) {
    if (!isEmitableSnapshot(snap)) continue
    const pubMs = Date.parse(snap.observedAt)
    assert(!Number.isNaN(pubMs), `快照(${snap.id}) observedAt 无法解析为时间`)
    const guid = musicSnapshotGuid(snap.id)
    const link = musicSnapshotUrl(snap.id, siteBase)
    const title = `[${snap.who}] ${roundHeadline(snap)}（${formatRoundLabel(snap, indexDoc.snapshots)}）`
    const categories = ['歌单变动', snap.who]
    const descHtml = buildSnapshotDescriptionHtml(snap, noteByKey)
    entries.push({ guid, link, title, pubMs, kindRank: 0, categories, descHtml })
  }

  for (const note of notesDoc.items) {
    const linkedSnap = note.snapshotId ? snapshotById.get(note.snapshotId) : null
    // Immutable publication timestamp: NEVER use note.updatedAt so prose revisions keep stable pubDate & GUID.
    const pubIso = note.observedAt || linkedSnap?.observedAt || `${note.date}T12:00:00+08:00`
    const pubMs = Date.parse(pubIso)
    assert(!Number.isNaN(pubMs), `解读(${note.key}) 发布时间无法解析: ${pubIso}`)
    const guid = musicNoteGuid(note.key)
    const link = musicNoteUrl(note.key, siteBase)
    const ver = note.version && note.version !== note.title ? `（${note.version}）` : ''
    const title = `[${note.who}] 《${note.title}》 — ${note.artist}${ver}`
    const categories = ['曲目解读', note.who, ...(note.group ? [note.group] : [])]
    const descHtml = buildNoteDescriptionHtml(note, pubIso)
    entries.push({ guid, link, title, pubMs, kindRank: 1, categories, descHtml })
  }

  entries.sort((a, b) =>
    (b.pubMs - a.pubMs) ||
    (a.kindRank - b.kindRank) ||
    (a.guid < b.guid ? -1 : a.guid > b.guid ? 1 : 0))

  const seenGuids = new Set()
  const uniqueEntries = []
  for (const item of entries) {
    assert(!seenGuids.has(item.guid), `music.xml 存在重复 GUID: ${item.guid}`)
    seenGuids.add(item.guid)
    uniqueEntries.push(item)
  }

  const emitted = uniqueEntries.slice(0, limit)
  const fallbackMs = Math.max(
    Date.parse(indexDoc.updated || '') || 0,
    Date.parse(notesDoc.updated || '') || 0,
  )
  const buildMs = emitted.length ? emitted[0].pubMs : fallbackMs
  const lastBuildDate = fmtRssDate(buildMs)

  const itemsXml = emitted.map(item => [
    '    <item>',
    `      <title>${escXml(item.title)}</title>`,
    `      <link>${escXml(item.link)}</link>`,
    `      <guid isPermaLink="false">${escXml(item.guid)}</guid>`,
    `      <pubDate>${fmtRssDate(item.pubMs)}</pubDate>`,
    ...item.categories.map(c => `      <category>${escXml(c)}</category>`),
    `      <description>${escXml(item.descHtml)}</description>`,
    '    </item>',
  ].join('\n')).join('\n')

  const selfUrl = `${siteBase}/news/music.xml`
  const channelLink = `${siteBase}/music/`

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>春至 · 纯稚听歌记</title>',
    `    <link>${escXml(channelLink)}</link>`,
    `    <atom:link href="${escXml(selfUrl)}" rel="self" type="application/rss+xml" />`,
    '    <description>白小纯与青稚公开汽水歌单的真实变动快照与曲目解读；仅记录观测时间内的真实新增、本期未显示与曲序变动，不发无变化或受限检查心跳。</description>',
    '    <language>zh-CN</language>',
    `    <lastBuildDate>${lastBuildDate}</lastBuildDate>`,
    itemsXml,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n')
}


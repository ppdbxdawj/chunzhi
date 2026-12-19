// Isomorphic artifact registry, path whitelist, content-type rules, and validators for Chunzhi Edge Data Plane.
// Strictly Web Standards only (zero node:* imports) so Cloudflare Workers and Node CLI share one source of truth.

import { validate, stamp as formatStamp } from '../../news/core.js'
import { validateChannel } from '../../news/channels.js'
import { assertScenes } from '../../news/discovery.js'
import { parseCheck } from '../../news/reader.js'
import { validateSources, validStamp } from '../../news/sources.js'
import { validateSiteConfig } from '../../news/site-config.js'
import { validateSample } from '../../news/weibo.js'
import {
  computeTrackHash,
  referencedSnapshotFiles,
  safeHttpsUrl,
  validMonth,
  validTime,
  validateMusicIndex,
  validateMusicNotes,
  validateMusicSnapshotArchive,
} from '../../news/music-core.js'

export const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024
export const MAX_BATCH_BODY_BYTES = 12 * 1024 * 1024
export const MAX_BATCH_ITEMS = 200
export const MAX_ROLLBACK_BODY_BYTES = 64 * 1024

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
  'music-index.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'music-notes.json': { type: 'application/json; charset=utf-8', kind: 'json' },
  'rss.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'daily.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'weekly.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'monthly.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'music.xml': { type: 'application/rss+xml; charset=utf-8', kind: 'xml' },
  'calendar.ics': { type: 'text/calendar; charset=utf-8', kind: 'ics' },
}

const RE_MONTHLY_ARCHIVE = /^music-snapshots\/(20\d\d-(?:0[1-9]|1[0-2]))\.json$/
const RE_MUSIC_TIMELINE = /^music\/timeline\/(20\d\d-(?:0[1-9]|1[0-2]))\.json$/
const RE_MUSIC_SNAPSHOT = /^music\/snapshots\/(bai|qing)\/(20\d\d-(?:0[1-9]|1[0-2]))\/([a-zA-Z0-9_-]{1,128})\.json$/
const RE_MUSIC_DIFF = /^music\/diffs\/(20\d\d-(?:0[1-9]|1[0-2]))\/([a-zA-Z0-9_-]{1,128})\.json$/

export function isMusicSnapshotArtifact(name) {
  return typeof name === 'string' && RE_MONTHLY_ARCHIVE.test(name)
}

export function isMusicLatestArtifact(name) {
  return name === 'music/latest.json'
}

export function isMusicTimelineArtifact(name) {
  return typeof name === 'string' && RE_MUSIC_TIMELINE.test(name)
}

export function isMusicPublicSnapshotArtifact(name) {
  return typeof name === 'string' && RE_MUSIC_SNAPSHOT.test(name)
}

export function isMusicDiffArtifact(name) {
  return typeof name === 'string' && RE_MUSIC_DIFF.test(name)
}

export function isImmutableMusicPublicArtifact(name) {
  return isMusicPublicSnapshotArtifact(name) || isMusicDiffArtifact(name)
}

export function isMutableMusicPublicArtifact(name) {
  return isMusicLatestArtifact(name) || isMusicTimelineArtifact(name)
}

export function isMusicPublicArtifact(name) {
  return isMutableMusicPublicArtifact(name) || isImmutableMusicPublicArtifact(name)
}

export function getArtifactSpec(name) {
  if (typeof name !== 'string' || !name || name.includes('..') || name.includes('\\') || name.startsWith('/')) {
    return null
  }
  if (Object.hasOwn(DATA_ARTIFACTS, name)) {
    return { ...DATA_ARTIFACTS[name], immutable: false, category: 'core' }
  }
  if (isMusicSnapshotArtifact(name)) {
    return { type: 'application/json; charset=utf-8', kind: 'json', immutable: false, category: 'music-archive' }
  }
  if (isMusicLatestArtifact(name)) {
    return { type: 'application/json; charset=utf-8', kind: 'json', immutable: false, category: 'music-latest' }
  }
  if (isMusicTimelineArtifact(name)) {
    return { type: 'application/json; charset=utf-8', kind: 'json', immutable: false, category: 'music-timeline' }
  }
  if (isMusicPublicSnapshotArtifact(name)) {
    return { type: 'application/json; charset=utf-8', kind: 'json', immutable: true, category: 'music-snapshot' }
  }
  if (isMusicDiffArtifact(name)) {
    return { type: 'application/json; charset=utf-8', kind: 'json', immutable: true, category: 'music-diff' }
  }
  return null
}

export function isAllowedArtifact(name) {
  return getArtifactSpec(name) !== null
}

export function resolveArtifactFromPath(pathname) {
  if (typeof pathname !== 'string') return null
  const stripped = pathname.replace(/^(?:\/chunzhi)?(?:\/news)?\//, '')
  if (!stripped || stripped === pathname) return null
  return isAllowedArtifact(stripped) ? stripped : null
}

export function parseMediaType(headerValue) {
  if (typeof headerValue !== 'string') return ''
  return headerValue.split(';', 1)[0].trim().toLowerCase()
}

export function isAllowedUploadContentType(name, contentTypeHeader, { allowTextPlain = false, required = false } = {}) {
  const spec = getArtifactSpec(name)
  if (!spec) return false
  const mime = parseMediaType(contentTypeHeader)
  if (!mime) return !required
  if (allowTextPlain && mime === 'text/plain') return true
  if (spec.kind === 'json') return mime === 'application/json'
  if (spec.kind === 'xml') return mime === 'application/rss+xml' || mime === 'application/xml' || mime === 'text/xml'
  if (spec.kind === 'ics') return mime === 'text/calendar'
  return false
}

export function isJsonContentType(contentTypeHeader) {
  return parseMediaType(contentTypeHeader) === 'application/json'
}

function makeValidationError(message, status = 422) {
  const err = new Error(message)
  err.status = status
  return err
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
    throw makeValidationError('刊期目录结构错误')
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
        throw makeValidationError('刊期条目格式错误')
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
    throw makeValidationError('checks.json 格式错误')
  }
  const parsed = parseCheck(doc)
  if (parsed.length !== doc.history.length) {
    throw makeValidationError('checks.json 含无效历史记录')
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
    throw makeValidationError('weibo-sample.json 顶层结构错误')
  }
  const nowLimit = Date.now() + 10 * 60000
  let maxAt = 0
  for (const s of doc.samples) {
    const clean = validateSample(s, nowLimit)
    if (clean.at > maxAt) maxAt = clean.at
  }
  return maxAt ? formatStamp(maxAt) : ''
}

const DANGEROUS_URI_RE = /^\s*(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i
const MUSIC_REF_PREFIX_RE = /^(?:\.\/)?(?:news\/)?(music\/|music-snapshots\/)/
const RELATIVE_REF_KEYS = new Set([
  'path',
  'file',
  'artifact',
  'snapshotFile',
  'snapshotPath',
  'diffFile',
  'diffPath',
  'timelineFile',
  'timelinePath',
  'latestFile',
  'latestPath',
  'baselineFile',
])

function normalizeMusicRef(raw) {
  if (typeof raw !== 'string') return ''
  return raw.trim().replace(/^\.\//, '').replace(/^news\//, '')
}

// Walks a JSON document to reject dangerous URIs/reserved keys and collect internal music/* / music-snapshots/* refs.
function scanMusicPublicDoc(value, name, refs, depth = 0, keyName = '') {
  if (depth > 16) throw makeValidationError(`${name} JSON 嵌套层数超限`)
  if (value == null) return
  if (typeof value === 'string') {
    if (DANGEROUS_URI_RE.test(value)) {
      throw makeValidationError(`${name} 含非法协议链接`)
    }
    if (keyName === 'url' || keyName === 'href') {
      if (value.trim() && !safeHttpsUrl(value)) {
        const maybeRef = normalizeMusicRef(value)
        if (!isAllowedArtifact(maybeRef)) {
          throw makeValidationError(`${name} 含非法外部链接(${keyName}): ${value}`)
        }
        if (maybeRef !== name) refs.add(maybeRef)
      }
      return
    }
    if (RELATIVE_REF_KEYS.has(keyName) && value.trim()) {
      const normalized = normalizeMusicRef(value)
      if (normalized.includes('..') || normalized.includes('\\') || !isAllowedArtifact(normalized)) {
        throw makeValidationError(`${name} 含非法数据面引用(${keyName}): ${value}`)
      }
      if (normalized !== name) refs.add(normalized)
      return
    }
    if (MUSIC_REF_PREFIX_RE.test(value)) {
      const normalized = normalizeMusicRef(value)
      if (normalized.includes('..') || normalized.includes('\\') || !isAllowedArtifact(normalized)) {
        throw makeValidationError(`${name} 含非法音乐产物路径引用: ${value}`)
      }
      if (normalized !== name) refs.add(normalized)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      scanMusicPublicDoc(item, name, refs, depth + 1, '')
    }
    return
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        throw makeValidationError(`${name} 含非法保留键名: ${k}`)
      }
      scanMusicPublicDoc(v, name, refs, depth + 1, k)
    }
  }
}

function assertOptionalValidTime(val, label, nowLimit) {
  if (val == null || val === '') return ''
  if (!validTime(val)) throw makeValidationError(`${label} 时间格式非法: ${val}`)
  if (Number.isFinite(nowLimit) && Date.parse(val) > nowLimit) {
    throw makeValidationError(`${label} 不能晚于当前时间: ${val}`)
  }
  return val
}

function validateMusicPublicArtifact(name, doc, nowLimit = Date.now() + 10 * 60000) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw makeValidationError(`${name} 顶层必须为 JSON 对象`)
  }
  const refs = new Set()
  scanMusicPublicDoc(doc, name, refs)

  const checked = assertOptionalValidTime(doc.checked, `${name}.checked`, nowLimit)
  const updated = assertOptionalValidTime(doc.updated, `${name}.updated`, nowLimit)
  const observedAt = assertOptionalValidTime(doc.observedAt, `${name}.observedAt`, nowLimit)
  const generatedAt = assertOptionalValidTime(doc.generatedAt, `${name}.generatedAt`, nowLimit)
  const stamp = checked || updated || observedAt || generatedAt || ''

  if (isMusicLatestArtifact(name)) {
    if (doc.schema !== 2) throw makeValidationError('music/latest.json schema 必须为 2')
    if (!Array.isArray(doc.snapshots) || !doc.snapshots.length || doc.snapshots.length > 200) {
      throw makeValidationError('music/latest.json snapshots 须为非空数组（最多 200 条）')
    }
    let latestObserved = ''
    for (const s of doc.snapshots) {
      if (
        !s ||
        typeof s !== 'object' ||
        typeof s.id !== 'string' ||
        !/^[A-Za-z0-9:_-]{1,128}$/.test(s.id) ||
        !validTime(s.observedAt) ||
        (s.playlistId !== 'bai' && s.playlistId !== 'qing')
      ) {
        throw makeValidationError('music/latest.json 含非法快照摘要条目')
      }
      if (Number.isFinite(nowLimit) && Date.parse(s.observedAt) > nowLimit) {
        throw makeValidationError(`music/latest.json 快照时间不能晚于当前时间: ${s.observedAt}`)
      }
      if (!latestObserved || s.observedAt > latestObserved) latestObserved = s.observedAt
    }
    if (doc.months != null) {
      if (!Array.isArray(doc.months) || !doc.months.every((m) => validMonth(m))) {
        throw makeValidationError('music/latest.json months 字段非法')
      }
    }
    return { stamp: stamp || latestObserved, refs: [...refs] }
  }

  const timelineMatch = name.match(RE_MUSIC_TIMELINE)
  if (timelineMatch) {
    const ym = timelineMatch[1]
    if (doc.schema !== undefined && doc.schema !== 1 && doc.schema !== 2) {
      throw makeValidationError(`${name} schema 必须为 1 或 2`)
    }
    if (doc.month != null && doc.month !== ym) {
      throw makeValidationError(`${name} month(${doc.month}) 与路径月份 ${ym} 不一致`)
    }
    const list =
      (Array.isArray(doc.snapshots) && doc.snapshots) ||
      (Array.isArray(doc.items) && doc.items) ||
      (Array.isArray(doc.entries) && doc.entries) ||
      (Array.isArray(doc.rounds) && doc.rounds) ||
      null
    if (!list || list.length > 2000) {
      throw makeValidationError(`${name} 缺少合法时间线数组`)
    }
    let maxObs = ''
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') {
        throw makeValidationError(`${name} 含非法时间线条目`)
      }
      if (entry.observedAt != null) {
        assertOptionalValidTime(entry.observedAt, `${name}.observedAt`, nowLimit)
        if (entry.observedAt.slice(0, 7) !== ym) {
          throw makeValidationError(`${name} 条目观测月份与路径 ${ym} 不一致`)
        }
        if (!maxObs || entry.observedAt > maxObs) maxObs = entry.observedAt
      }
      if (entry.playlistId != null && entry.playlistId !== 'bai' && entry.playlistId !== 'qing') {
        throw makeValidationError(`${name} 条目 playlistId 非法: ${entry.playlistId}`)
      }
    }
    return { stamp: stamp || maxObs, refs: [...refs] }
  }

  const snapMatch = name.match(RE_MUSIC_SNAPSHOT)
  if (snapMatch) {
    const [, playlistId, ym] = snapMatch
    if (doc.schema !== undefined && doc.schema !== 1 && doc.schema !== 2) {
      throw makeValidationError(`${name} schema 必须为 1 或 2`)
    }
    if (doc.playlistId != null && doc.playlistId !== playlistId) {
      throw makeValidationError(`${name} playlistId(${doc.playlistId}) 与路径 ${playlistId} 不一致`)
    }
    if (doc.month != null && doc.month !== ym) {
      throw makeValidationError(`${name} month(${doc.month}) 与路径月份 ${ym} 不一致`)
    }
    if (observedAt && observedAt.slice(0, 7) !== ym) {
      throw makeValidationError(`${name} observedAt 月份与路径 ${ym} 不一致`)
    }
    if (!doc.id && !doc.snapshotId && !observedAt && !Array.isArray(doc.tracks)) {
      throw makeValidationError(`${name} 缺少快照标识或曲目内容`)
    }
    if (doc.tracks != null) {
      if (!Array.isArray(doc.tracks) || !doc.tracks.length || doc.tracks.length > 1000) {
        throw makeValidationError(`${name} tracks 须为非空数组（最多 1000 项）`)
      }
      let sequentialPos = true
      for (let i = 0; i < doc.tracks.length; i++) {
        const t = doc.tracks[i]
        if (!t || typeof t !== 'object' || typeof t.title !== 'string' || !t.title.trim() || t.title.length > 300) {
          throw makeValidationError(`${name} 第 ${i + 1} 项曲目结构非法`)
        }
        if (t.pos !== i + 1) sequentialPos = false
      }
      if (doc.trackHash != null && sequentialPos) {
        if (typeof doc.trackHash !== 'string' || !/^[a-f0-9]{24}$/.test(doc.trackHash)) {
          throw makeValidationError(`${name} trackHash 格式非法`)
        }
        const calc = computeTrackHash(doc.tracks)
        if (doc.trackHash !== calc) {
          throw makeValidationError(`${name} trackHash 校验失败: 期望 ${calc}，实际 ${doc.trackHash}`)
        }
      }
    }
    return { stamp, refs: [...refs] }
  }

  const diffMatch = name.match(RE_MUSIC_DIFF)
  if (diffMatch) {
    const [, ym] = diffMatch
    if (doc.schema !== undefined && doc.schema !== 1 && doc.schema !== 2) {
      throw makeValidationError(`${name} schema 必须为 1 或 2`)
    }
    if (doc.month != null && doc.month !== ym) {
      throw makeValidationError(`${name} month(${doc.month}) 与路径月份 ${ym} 不一致`)
    }
    if (doc.playlistId != null && doc.playlistId !== 'bai' && doc.playlistId !== 'qing') {
      throw makeValidationError(`${name} playlistId 非法: ${doc.playlistId}`)
    }
    if (observedAt && observedAt.slice(0, 7) !== ym) {
      throw makeValidationError(`${name} observedAt 月份与路径 ${ym} 不一致`)
    }
    if (!doc.id && !doc.snapshotId && !doc.diff && !observedAt) {
      throw makeValidationError(`${name} 缺少差异标识或内容`)
    }
    if (doc.diff != null && (typeof doc.diff !== 'object' || Array.isArray(doc.diff))) {
      throw makeValidationError(`${name} diff 字段须为对象`)
    }
    return { stamp, refs: [...refs] }
  }

  throw makeValidationError('未注册音乐公开产物校验器: ' + name)
}

export function validateArtifact(name, rawText) {
  const spec = getArtifactSpec(name)
  if (!spec) throw makeValidationError('不允许发布的文件名: ' + name, 422)
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw makeValidationError('文件内容为空: ' + name, 422)
  }
  const byteLen = new TextEncoder().encode(rawText).byteLength
  if (byteLen > MAX_ARTIFACT_BYTES) {
    throw makeValidationError('文件超过 2MB 上限: ' + name, 413)
  }

  if (spec.kind === 'xml') {
    const trimmed = rawText.trimStart()
    if (
      !trimmed.startsWith('<?xml') ||
      !trimmed.includes('<rss') ||
      !trimmed.includes('<channel>') ||
      !/<\/channel>\s*<\/rss>\s*$/.test(trimmed)
    ) {
      throw makeValidationError('RSS XML 结构不合法: ' + name, 422)
    }
    if (/<script\b/i.test(trimmed)) {
      throw makeValidationError('RSS 含非法脚本标签: ' + name, 422)
    }
    if (name === 'music.xml') {
      for (const m of trimmed.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const block = m[1]
        const guid = block.match(/<guid\s+isPermaLink="false">([^<]+)<\/guid>/)?.[1] || ''
        if (!/^music:(snap|note):.+$/.test(guid)) {
          throw makeValidationError('music.xml GUID 格式不合法: ' + guid, 422)
        }
        const link = block.match(/<link>([^<]+)<\/link>/)?.[1] || ''
        if (!/\/music\/\?(?:snapshot|note)=.+/.test(link)) {
          throw makeValidationError('music.xml 条目直链格式不合法: ' + link, 422)
        }
      }
    }
    return { contentType: spec.type, stamp: '', refs: [], immutable: spec.immutable, category: spec.category, doc: null }
  }

  if (spec.kind === 'ics') {
    const trimmed = rawText.trim()
    if (!trimmed.startsWith('BEGIN:VCALENDAR') || !trimmed.endsWith('END:VCALENDAR')) {
      throw makeValidationError('iCalendar 结构不合法: ' + name, 422)
    }
    return { contentType: spec.type, stamp: '', refs: [], immutable: spec.immutable, category: spec.category, doc: null }
  }

  let doc
  try {
    doc = JSON.parse(rawText)
  } catch {
    throw makeValidationError('JSON 语法错误: ' + name, 422)
  }

  switch (name) {
    case 'feed.json': {
      const v = validate(doc)
      return { contentType: spec.type, stamp: v.checked, refs: [], immutable: false, category: spec.category, doc: v }
    }
    case 'checks.json': {
      const stamp = validateChecksEnvelope(doc)
      return { contentType: spec.type, stamp, refs: [], immutable: false, category: spec.category, doc }
    }
    case 'events.json': {
      const v = validateChannel(doc, 'events')
      return { contentType: spec.type, stamp: v.checked, refs: [], immutable: false, category: spec.category, doc: v }
    }
    case 'archive.json': {
      const v = validateChannel(doc, 'archive')
      return { contentType: spec.type, stamp: v.checked, refs: [], immutable: false, category: spec.category, doc: v }
    }
    case 'moments.json': {
      const v = assertScenes(doc)
      return {
        contentType: spec.type,
        stamp: validStamp(v.checked) ? v.checked : '',
        refs: [],
        immutable: false,
        category: spec.category,
        doc: v,
      }
    }
    case 'sources.json': {
      const v = validateSources(doc)
      return { contentType: spec.type, stamp: v.checked, refs: [], immutable: false, category: spec.category, doc: v }
    }
    case 'issues.json': {
      const v = validateIssuesDoc(doc)
      const latestPub =
        [v.daily[0]?.published, v.weekly[0]?.published, v.monthly[0]?.published]
          .filter(Boolean)
          .sort()
          .at(-1) || ''
      return { contentType: spec.type, stamp: latestPub, refs: [], immutable: false, category: spec.category, doc: v }
    }
    case 'site-config.json': {
      const v = validateSiteConfig(doc)
      return { contentType: spec.type, stamp: v.updated, refs: [], immutable: false, category: spec.category, doc: v }
    }
    case 'weibo-sample.json': {
      const stamp = validateWeiboSampleDoc(doc)
      return { contentType: spec.type, stamp, refs: [], immutable: false, category: spec.category, doc }
    }
    case 'music-index.json': {
      const v = validateMusicIndex(doc)
      return {
        contentType: spec.type,
        stamp: v.checked,
        refs: referencedSnapshotFiles(v),
        immutable: false,
        category: spec.category,
        doc: v,
      }
    }
    case 'music-notes.json': {
      const v = validateMusicNotes(doc)
      return { contentType: spec.type, stamp: v.updated, refs: [], immutable: false, category: spec.category, doc: v }
    }
    default: {
      const archMatch = name.match(RE_MONTHLY_ARCHIVE)
      if (archMatch) {
        const v = validateMusicSnapshotArchive(doc)
        if (v.month !== archMatch[1]) {
          throw makeValidationError(`月度冷档文件名(${archMatch[1]})与内部 month(${v.month}) 不一致`, 422)
        }
        return { contentType: spec.type, stamp: v.updated, refs: [], immutable: false, category: spec.category, doc: v }
      }
      if (isMusicPublicArtifact(name)) {
        const { stamp, refs } = validateMusicPublicArtifact(name, doc)
        return {
          contentType: spec.type,
          stamp,
          refs,
          immutable: spec.immutable,
          category: spec.category,
          doc,
        }
      }
      throw makeValidationError('未注册校验器: ' + name, 422)
    }
  }
}

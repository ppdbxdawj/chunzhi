#!/usr/bin/env node
// Deterministic derived-artifact generator for Chunzhi's static data plane.
// Strictly reads validated truth sources (feed.json, events.json, music-index.json, music-notes.json)
// and derives public subscription/compat artifacts (rss.xml, daily/weekly/monthly.xml, issues.json,
// calendar.ics, ../edition.json) without ever mutating truth sources or `checked` timestamps.

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { dataBase, legacyReportGuid, validate } from './core.js'
import { rss as buildFeedRss } from './collector.mjs'
import { makeCalendar, validateChannel } from './channels.js'
import { renderIssues } from './issues.mjs'
import {
  MUSIC_RSS_CAP,
  MUSIC_SITE_URL,
  buildMusicRss,
  deriveLegacyEdition,
  referencedSnapshotFiles,
  validateMusicIndex,
  validateMusicNotes,
  validateMusicStoreCrossRefs,
} from './music-core.js'
import { buildMusicArtifacts } from '../src/features/music/artifacts.mjs'
import { loadAllMonthlyArchives, planMusicArtifactWrites } from '../src/features/music/storage.mjs'

const DEFAULT_DIR = fileURLToPath(new URL('.', import.meta.url))
const ALL_TARGETS = ['rss', 'issues', 'calendar', 'edition', 'music']
const RSS_CAP = 40
const ISSUE_META = {
  daily: { cap: 30, period: 'day' },
  weekly: { cap: 12, period: 'week' },
  monthly: { cap: 12, period: 'month' },
}
const ICS_UID_SUFFIX = '@chunzhi.ppdbxdawj.github.io'

async function readIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

async function writeAtomic(filePath, body) {
  await mkdir(dirname(filePath), { recursive: true })
  const temp = join(dirname(filePath), `.derive-${randomUUID()}.tmp`)
  try {
    await writeFile(temp, body, 'utf8')
    await rename(temp, filePath)
  } catch (err) {
    await unlink(temp).catch(() => {})
    throw err
  }
}

function extractXmlGuids(xml) {
  const matches = []
  for (const m of xml.matchAll(/<guid isPermaLink="true">([^<]+)<\/guid>/g)) {
    matches.push(m[1].replaceAll('&amp;', '&'))
  }
  return matches
}

function extractRssItems(xml) {
  const items = []
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1]
    const rawGuid = block.match(/<guid isPermaLink="true">([^<]+)<\/guid>/)?.[1]
    const guid = rawGuid ? rawGuid.replaceAll('&amp;', '&') : ''
    const pubDate = block.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1]
    const pubMs = Date.parse(pubDate || '')
    if (guid) items.push({ guid, pubMs })
  }
  return items
}

function extractIcsEvents(ics) {
  const unfolded = ics.replace(/\r?\n[ \t]/g, '')
  const map = new Map()
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const uid = block.match(/^UID:(.+)$/m)?.[1]?.trim()
    const dtstamp = block.match(/^DTSTAMP:(.+)$/m)?.[1]?.trim() || ''
    const lastModified = block.match(/^LAST-MODIFIED:(.+)$/m)?.[1]?.trim() || ''
    const rawSeq = block.match(/^SEQUENCE:(.+)$/m)?.[1]?.trim()
    const seq = rawSeq == null ? NaN : Number(rawSeq)
    if (uid) map.set(uid, { dtstamp, lastModified, seq })
  }
  return map
}

function latestPublishedMs(issuesDoc) {
  if (!issuesDoc || typeof issuesDoc !== 'object') return 0
  let maxMs = 0
  for (const key of ['daily', 'weekly', 'monthly']) {
    for (const item of issuesDoc[key] || []) {
      const ms = Date.parse(item?.published || '')
      if (Number.isFinite(ms) && ms > maxMs) maxMs = ms
    }
  }
  return maxMs
}

function assertRssNonRegression(prevXml, nextXml, label, { allowShrink = false } = {}) {
  const nextItems = extractRssItems(nextXml)
  const guidPrefix = dataBase + '?id='
  for (const item of nextItems) {
    if (!item.guid.startsWith(guidPrefix)) {
      throw new Error(`${label} GUID 前缀漂移（可能触发重发）：${item.guid}`)
    }
    if (!Number.isFinite(item.pubMs)) {
      throw new Error(`${label} 条目缺少合法 pubDate：${item.guid}`)
    }
  }
  if (!prevXml || allowShrink) return
  const prevItems = extractRssItems(prevXml)
  if (nextItems.length < prevItems.length) {
    throw new Error(`${label} 条目数量意外减少：${prevItems.length} -> ${nextItems.length}`)
  }
  const prevGuids = new Set(prevItems.map((x) => x.guid))
  const nextGuids = new Set(nextItems.map((x) => x.guid))
  const dropped = prevItems.filter((x) => !nextGuids.has(x.guid))
  if (!dropped.length) return
  if (nextItems.length < RSS_CAP) {
    throw new Error(`${label} 既有 GUID 缺失或变更（未满 ${RSS_CAP} 条滚动上限）：${dropped[0].guid}`)
  }
  const oldestNextPubMs = Math.min(...nextItems.map((x) => x.pubMs))
  for (const oldItem of dropped) {
    if (oldItem.pubMs > oldestNextPubMs) {
      throw new Error(`${label} 既有 GUID 非尾部滚动缺失或换 ID（可能触发重发）：${oldItem.guid}`)
    }
  }
  const maxDroppedPubMs = Math.max(...dropped.map((x) => x.pubMs))
  const addedNewer = nextItems.filter((x) => !prevGuids.has(x.guid) && x.pubMs > maxDroppedPubMs)
  if (addedNewer.length < dropped.length) {
    throw new Error(`${label} 既有 GUID 缺失或变更（无足够更新条目触发滚动）：${dropped[0].guid}`)
  }
}

function assertIssuesNonRegression(prevJson, nextJson, prevXmls, nextXmls, { allowShrink = false } = {}) {
  const next = JSON.parse(nextJson)
  for (const [key, { period }] of Object.entries(ISSUE_META)) {
    const newList = Array.isArray(next[key]) ? next[key] : []
    const xmlFile = key + '.xml'
    const expectedGuids = newList.map((issue) => legacyReportGuid(period, issue.start))
    const actualGuids = extractXmlGuids(nextXmls[xmlFile] || '')
    if (
      actualGuids.length !== expectedGuids.length ||
      actualGuids.some((g, i) => g !== expectedGuids[i])
    ) {
      throw new Error(`${xmlFile} GUID 格式或顺序与锁定规则不一致`)
    }
  }
  if (!prevJson || allowShrink) return
  const prev = JSON.parse(prevJson)
  for (const [key, { cap, period }] of Object.entries(ISSUE_META)) {
    const oldList = Array.isArray(prev[key]) ? prev[key] : []
    const newList = Array.isArray(next[key]) ? next[key] : []
    if (newList.length < oldList.length) {
      throw new Error(`issues.json.${key} 刊期数量意外减少：${oldList.length} -> ${newList.length}`)
    }
    const oldByStart = new Map(oldList.map((x) => [x.start, x]))
    const newByStart = new Map(newList.map((x) => [x.start, x]))
    const dropped = []
    for (const oldIssue of oldList) {
      const match = newByStart.get(oldIssue.start)
      if (!match) {
        dropped.push(oldIssue)
        continue
      }
      if (match.end !== oldIssue.end || match.published !== oldIssue.published) {
        throw new Error(
          `issues.json.${key} 刊期边界或发布时间变更 ${oldIssue.start}: ${oldIssue.published} -> ${match.published}`,
        )
      }
    }
    if (dropped.length) {
      if (newList.length < cap) {
        throw new Error(`issues.json.${key} 丢失既有刊期 ${dropped[0].start}（未满 ${cap} 期滚动上限）`)
      }
      const oldestNextStart = newList[newList.length - 1].start
      for (const oldIssue of dropped) {
        if (!(oldIssue.start < oldestNextStart)) {
          throw new Error(
            `issues.json.${key} 非尾部滚动丢失既有刊期 ${oldIssue.start}（${oldIssue.published}）`,
          )
        }
      }
      const maxDroppedStart = dropped.reduce((m, x) => (x.start > m ? x.start : m), '')
      const addedNewer = newList.filter((n) => !oldByStart.has(n.start) && n.start > maxDroppedStart)
      if (addedNewer.length < dropped.length) {
        throw new Error(`issues.json.${key} 丢失既有刊期 ${dropped[0].start}（无足够更新刊期触发滚动）`)
      }
    }
    const xmlFile = key + '.xml'
    if (prevXmls[xmlFile]) {
      const droppedGuids = new Set(dropped.map((d) => legacyReportGuid(period, d.start)))
      const nextGuids = new Set(extractXmlGuids(nextXmls[xmlFile]))
      for (const g of extractXmlGuids(prevXmls[xmlFile])) {
        if (!nextGuids.has(g) && !droppedGuids.has(g)) {
          throw new Error(`${xmlFile} 既有 GUID 缺失或变更（可能触发重发）：${g}`)
        }
      }
    }
  }
}

function assertCalendarNonRegression(prevIcs, nextIcs, { allowShrink = false } = {}) {
  const nextEvents = extractIcsEvents(nextIcs)
  for (const [uid, meta] of nextEvents) {
    if (!uid.endsWith(ICS_UID_SUFFIX)) {
      throw new Error(`calendar.ics UID 域名格式漂移：${uid}`)
    }
    if (!/^\d{8}T\d{6}Z$/.test(meta.dtstamp)) {
      throw new Error(`calendar.ics 事件缺少合法 DTSTAMP：${uid}`)
    }
    if (!Number.isInteger(meta.seq) || meta.seq < 0) {
      throw new Error(`calendar.ics 事件缺少合法 SEQUENCE：${uid}`)
    }
  }
  if (!prevIcs || allowShrink) return
  const prevEvents = extractIcsEvents(prevIcs)
  if (nextEvents.size < prevEvents.size) {
    throw new Error(`calendar.ics 日程数量意外减少：${prevEvents.size} -> ${nextEvents.size}`)
  }
  for (const [uid, meta] of prevEvents) {
    const next = nextEvents.get(uid)
    if (!next) {
      throw new Error(`calendar.ics 既有 UID 丢失或换 ID：${uid}`)
    }
    if (next.seq < meta.seq) {
      throw new Error(`calendar.ics 既有事件 SEQUENCE 回退：${uid} (${meta.seq} -> ${next.seq})`)
    }
    if (next.dtstamp < meta.dtstamp) {
      throw new Error(`calendar.ics 既有事件 DTSTAMP 回退：${uid} (${meta.dtstamp} -> ${next.dtstamp})`)
    }
    if (meta.lastModified && next.lastModified && next.lastModified < meta.lastModified) {
      throw new Error(
        `calendar.ics 既有事件 LAST-MODIFIED 回退：${uid} (${meta.lastModified} -> ${next.lastModified})`,
      )
    }
  }
}

function extractMusicRssItems(xml) {
  const items = []
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = m[1]
    const rawGuid = block.match(/<guid isPermaLink="false">([^<]+)<\/guid>/)?.[1]
    const guid = rawGuid ? rawGuid.replaceAll('&amp;', '&') : ''
    const rawLink = block.match(/<link>([^<]+)<\/link>/)?.[1]
    const link = rawLink ? rawLink.replaceAll('&amp;', '&') : ''
    const pubDate = block.match(/<pubDate>([^<]+)<\/pubDate>/)?.[1] || ''
    const pubMs = Date.parse(pubDate)
    items.push({ guid, link, pubDate, pubMs })
  }
  return items
}

function assertMusicRssNonRegression(prevXml, nextXml, { allowShrink = false } = {}) {
  const nextItems = extractMusicRssItems(nextXml)
  const expectedPrefix = MUSIC_SITE_URL.replace(/\/+$/, '') + '/music/?'
  const seen = new Set()
  for (const item of nextItems) {
    if (!/^music:(snap|note):.+$/.test(item.guid)) {
      throw new Error(`music.xml GUID 格式漂移（可能触发重发）：${item.guid}`)
    }
    if (seen.has(item.guid)) {
      throw new Error(`music.xml 存在重复 GUID：${item.guid}`)
    }
    seen.add(item.guid)
    if (!item.link.startsWith(expectedPrefix + 'snapshot=') && !item.link.startsWith(expectedPrefix + 'note=')) {
      throw new Error(`music.xml 直链格式不合法：${item.link}`)
    }
    if (!Number.isFinite(item.pubMs)) {
      throw new Error(`music.xml 条目缺少合法 pubDate：${item.guid}`)
    }
  }
  if (!prevXml || allowShrink) return
  const prevItems = extractMusicRssItems(prevXml)
  if (nextItems.length < prevItems.length) {
    throw new Error(`music.xml 条目数量意外减少：${prevItems.length} -> ${nextItems.length}`)
  }
  const prevGuids = new Set(prevItems.map((x) => x.guid))
  const nextByGuid = new Map(nextItems.map((x) => [x.guid, x]))
  const dropped = []
  for (const oldItem of prevItems) {
    const match = nextByGuid.get(oldItem.guid)
    if (!match) {
      dropped.push(oldItem)
      continue
    }
    if (match.pubDate !== oldItem.pubDate) {
      throw new Error(
        `music.xml 既有条目 pubDate 漂移（修订文案不得改变发布时间）：${oldItem.guid} (${oldItem.pubDate} -> ${match.pubDate})`,
      )
    }
  }
  if (!dropped.length) return
  if (nextItems.length < MUSIC_RSS_CAP) {
    throw new Error(`music.xml 既有 GUID 缺失或变更（未满 ${MUSIC_RSS_CAP} 条滚动上限）：${dropped[0].guid}`)
  }
  const oldestNextPubMs = Math.min(...nextItems.map((x) => x.pubMs))
  for (const oldItem of dropped) {
    if (oldItem.pubMs > oldestNextPubMs) {
      throw new Error(`music.xml 既有 GUID 非尾部滚动缺失或换 ID（可能触发重发）：${oldItem.guid}`)
    }
  }
  const maxDroppedPubMs = Math.max(...dropped.map((x) => x.pubMs))
  const addedNewer = nextItems.filter((x) => !prevGuids.has(x.guid) && x.pubMs > maxDroppedPubMs)
  if (addedNewer.length < dropped.length) {
    throw new Error(`music.xml 既有 GUID 缺失或变更（无足够更新条目触发滚动）：${dropped[0].guid}`)
  }
}

export async function deriveAll({
  dir = DEFAULT_DIR,
  targets = ALL_TARGETS,
  now,
  write = false,
  allowShrink = false,
} = {}) {
  const newsDir = resolve(dir)
  const rootDir = resolve(newsDir, '..')
  const selected = new Set(targets)
  for (const t of selected) {
    if (!ALL_TARGETS.includes(t)) throw new Error('未知派生目标：' + t)
  }

  const planned = []

  if (selected.has('rss') || selected.has('issues')) {
    const feed = validate(JSON.parse(await readFile(join(newsDir, 'feed.json'), 'utf8')))
    if (selected.has('rss')) {
      const rssPath = join(newsDir, 'rss.xml')
      const prevRss = await readIfExists(rssPath)
      const nextRss = buildFeedRss(feed)
      assertRssNonRegression(prevRss, nextRss, 'rss.xml', { allowShrink })
      planned.push({ name: 'news/rss.xml', path: rssPath, prev: prevRss, next: nextRss })
    }
    if (selected.has('issues')) {
      const issuesPath = join(newsDir, 'issues.json')
      const prevIssuesJson = await readIfExists(issuesPath)
      const prevXmls = {
        'daily.xml': await readIfExists(join(newsDir, 'daily.xml')),
        'weekly.xml': await readIfExists(join(newsDir, 'weekly.xml')),
        'monthly.xml': await readIfExists(join(newsDir, 'monthly.xml')),
      }
      const existingDoc = prevIssuesJson ? JSON.parse(prevIssuesJson) : null
      const feedCheckedMs = Date.parse(feed.checked)
      const existingLatestMs = latestPublishedMs(existingDoc)
      let anchorMs
      if (now != null) {
        anchorMs = typeof now === 'number' ? now : Date.parse(now)
        if (!Number.isFinite(anchorMs)) throw new Error('非法 --now 时间：' + now)
      } else {
        // Anchor deterministically to truth-source checked time, never behind already-published issues,
        // and never dependent on the local machine's wall clock.
        anchorMs = Math.max(feedCheckedMs, existingLatestMs ? existingLatestMs + 1000 : 0)
      }
      const rendered = renderIssues(feed, anchorMs)
      assertIssuesNonRegression(prevIssuesJson, rendered['issues.json'], prevXmls, rendered, { allowShrink })
      for (const file of ['daily.xml', 'weekly.xml', 'monthly.xml', 'issues.json']) {
        planned.push({
          name: 'news/' + file,
          path: join(newsDir, file),
          prev: file === 'issues.json' ? prevIssuesJson : prevXmls[file],
          next: rendered[file],
        })
      }
    }
  }

  if (selected.has('calendar')) {
    const events = validateChannel(JSON.parse(await readFile(join(newsDir, 'events.json'), 'utf8')), 'events')
    const icsPath = join(newsDir, 'calendar.ics')
    const prevIcs = await readIfExists(icsPath)
    const nextIcs = makeCalendar(events)
    assertCalendarNonRegression(prevIcs, nextIcs, { allowShrink })
    planned.push({ name: 'news/calendar.ics', path: icsPath, prev: prevIcs, next: nextIcs })
  }

  if (selected.has('edition') || selected.has('music')) {
    const indexDoc = JSON.parse(await readFile(join(newsDir, 'music-index.json'), 'utf8'))
    const notesDoc = JSON.parse(await readFile(join(newsDir, 'music-notes.json'), 'utf8'))
    validateMusicIndex(indexDoc)
    validateMusicNotes(notesDoc)

    if (selected.has('edition')) {
      const editionPath = join(rootDir, 'edition.json')
      const prevEdition = await readIfExists(editionPath)
      const nextEdition = JSON.stringify(deriveLegacyEdition(indexDoc, notesDoc)) + '\n'
      planned.push({ name: 'edition.json', path: editionPath, prev: prevEdition, next: nextEdition })
    }

    if (selected.has('music')) {
      const archives = await loadAllMonthlyArchives(join(newsDir, 'music-snapshots'))
      for (const relPath of referencedSnapshotFiles(indexDoc)) {
        const ym = relPath.slice('music-snapshots/'.length, -'.json'.length)
        if (!archives[ym]) {
          archives[ym] = JSON.parse(await readFile(join(newsDir, relPath), 'utf8'))
        }
      }
      validateMusicStoreCrossRefs(indexDoc, notesDoc, archives)
      const musicArtifacts = buildMusicArtifacts(indexDoc, notesDoc, archives)
      const artifactPlan = await planMusicArtifactWrites(newsDir, musicArtifacts)
      for (const item of artifactPlan.entries) {
        planned.push({
          name: 'news/' + item.relPath,
          path: item.absPath,
          prev: item.prev,
          next: item.next,
        })
      }
      const musicRssPath = join(newsDir, 'music.xml')
      const prevMusicRss = await readIfExists(musicRssPath)
      const nextMusicRss = buildMusicRss(indexDoc, notesDoc)
      assertMusicRssNonRegression(prevMusicRss, nextMusicRss, { allowShrink })
      planned.push({ name: 'news/music.xml', path: musicRssPath, prev: prevMusicRss, next: nextMusicRss })
    }
  }

  const changed = []
  const unchanged = []
  for (const item of planned) {
    if (item.prev === item.next) {
      unchanged.push(item.name)
    } else {
      changed.push(item.name)
      if (write) await writeAtomic(item.path, item.next)
    }
  }
  return { changed, unchanged, written: write }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string', default: DEFAULT_DIR },
      only: { type: 'string' },
      now: { type: 'string' },
      check: { type: 'boolean', default: false },
      write: { type: 'boolean', default: false },
      'allow-shrink': { type: 'boolean', default: false },
    },
  })
  const targets = values.only
    ? values.only
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : ALL_TARGETS
  const shouldWrite = values.write && !values.check
  const result = await deriveAll({
    dir: values.dir,
    targets,
    now: values.now,
    write: shouldWrite,
    allowShrink: values['allow-shrink'],
  })
  if (values.check && result.changed.length) {
    console.error('派生产物与真源不一致，请运行 npm run derive:data：' + result.changed.join(', '))
    process.exit(1)
  }
  const mode = shouldWrite ? '已同步写入' : '预演检查（未写盘，加 --write 落盘）'
  console.log(
    `${mode} · 变更 ${result.changed.length} 项${result.changed.length ? ' (' + result.changed.join(', ') + ')' : ''} · 无变化 ${result.unchanged.length} 项`,
  )
}

// Runtime operational config validator & applier. Shared by browser, CLI/MCP, and Edge Worker.
import { applySearchConfig, resetSearchConfig, escapeRegExp, stamp } from './core.js'
import { applyCollectionsConfig, resetCollectionsConfig } from './collections.js'
import { defaultRegister, validateSourceDescriptor, applyExtraSources, resetExtraSources, validStamp } from './sources.js'

const coreSourceIds = new Set(defaultRegister.map((s) => s.id))
const staticMilestoneIds = new Set(['top', 'cup', 'transfer', 'reunion', 'dumplings', 'tears', 'snow', 'return'])
const staticWatchIds = new Set(['top', 'gray', 'tang', 'tree', 'others', 'study'])
const allowedIcons = ['book', 'bun', 'film', 'mug']

const ok = (cond, reason) => {
  if (!cond) throw new Error('站点配置校验失败 · ' + reason)
}
const isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v))
const plain = (s, max) =>
  typeof s === 'string' &&
  s.trim() === s &&
  s.length > 0 &&
  s.length <= max &&
  !/[\x00-\x1f<>]|javascript:|data:|token=|cookie=|xsec_token|[\u202a-\u202e]/i.test(s)
const slugOk = (s, max = 39) =>
  typeof s === 'string' &&
  !Object.hasOwn(Object.prototype, s) &&
  new RegExp(`^[a-z][a-z0-9-]{1,${max}}$`).test(s)
const dateOk = (s) =>
  typeof s === 'string' &&
  /^20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(s) &&
  !Number.isNaN(Date.parse(s + 'T00:00:00+08:00')) &&
  new Date(Date.parse(s + 'T00:00:00+08:00') + 28800000).toISOString().slice(0, 10) === s

export function safeExternalUrl(u) {
  if (typeof u !== 'string' || u.length > 260 || /[\s<>]|token=|cookie=|xsec_token/i.test(u)) return false
  try {
    const parsed = new URL(u)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port && parsed.hostname.includes('.')
  } catch {
    return false
  }
}

export function safeOutletHref(u) {
  if (safeExternalUrl(u)) return true
  if (typeof u !== 'string' || u.length > 160 || /[\s<>]|javascript:|data:|token=|cookie=/i.test(u)) return false
  return /^(?:\.\/?(?:\?[A-Za-z0-9_=&%-]+)?|\?[A-Za-z0-9_=&%-]+|(?:milestones|watch|hot|sources|postcard|about)\.html(?:\?[A-Za-z0-9_=&%-]+)?(?:#[a-z0-9-]+)?|(?:calendar|archive|following|music|moments|highlights|reports|search|milestones|watch|weibo|postcard|sources|about|agent(?:\/push)?)\/(?:\?[A-Za-z0-9_=&%-]+)?(?:#[a-z0-9-]+)?)$/.test(
    u,
  )
}

function checkOutlets(outlets, ctx) {
  ok(Array.isArray(outlets) && outlets.length >= 1 && outlets.length <= 5, ctx + ' 出处数量')
  for (const pair of outlets) {
    ok(Array.isArray(pair) && pair.length === 2 && plain(pair[0], 32) && safeOutletHref(pair[1]), ctx + ' 出处链接')
  }
}

function checkKeywords(list, ctx) {
  if (list === undefined) return
  ok(Array.isArray(list) && list.length <= 12 && list.every((w) => plain(w, 24)), ctx + ' 搜索词')
}

export function validateSiteConfig(doc, { enforceClock = true } = {}) {
  ok(isObj(doc) && doc.schema === 1, 'schema')
  ok(
    validStamp(doc.updated) && (!enforceClock || doc.updated <= stamp(Date.now() + 10 * 60000)),
    'updated 时间',
  )
  const allowedTop = new Set([
    'schema',
    'updated',
    'search',
    'collections',
    'extraSources',
    'extraMilestones',
    'extraWatch',
    'readerPaths',
    'teamReunion',
    'radar',
  ])
  ok(Object.keys(doc).every((k) => allowedTop.has(k)), '未知顶层字段')

  if (doc.search !== undefined) {
    ok(isObj(doc.search), 'search')
    ok(Object.keys(doc.search).every((k) => ['aliases', 'extraTerms', 'copyWords'].includes(k)), 'search 字段')
    if (doc.search.aliases !== undefined) {
      ok(isObj(doc.search.aliases) && Object.keys(doc.search.aliases).length <= 200, 'aliases 容量')
      for (const [k, v] of Object.entries(doc.search.aliases)) {
        ok(slugOk(k, 49) && plain(v, 220), 'alias ' + k)
      }
    }
    if (doc.search.extraTerms !== undefined) {
      ok(
        Array.isArray(doc.search.extraTerms) &&
          doc.search.extraTerms.length <= 160 &&
          doc.search.extraTerms.every((t) => plain(t, 24)),
        'extraTerms',
      )
    }
    if (doc.search.copyWords !== undefined) {
      ok(isObj(doc.search.copyWords) && Object.keys(doc.search.copyWords).length <= 300, 'copyWords 容量')
      for (const [k, v] of Object.entries(doc.search.copyWords)) {
        ok(slugOk(k, 49) && plain(v, 48), 'copyWord ' + k)
      }
    }
  }

  if (doc.collections !== undefined) {
    ok(Array.isArray(doc.collections) && doc.collections.length >= 1 && doc.collections.length <= 12, 'collections 数量')
    const slugs = new Set()
    for (const c of doc.collections) {
      ok(
        isObj(c) &&
          Object.keys(c).every((k) => ['slug', 'name', 'icon', 'blurb', 'ids'].includes(k)) &&
          slugOk(c.slug, 39) &&
          !slugs.has(c.slug) &&
          plain(c.name, 24) &&
          allowedIcons.includes(c.icon) &&
          plain(c.blurb, 180) &&
          Array.isArray(c.ids) &&
          c.ids.length >= 1 &&
          c.ids.length <= 80 &&
          c.ids.every((id) => /^[a-z0-9][a-z0-9-]{0,49}$/.test(id)),
        '书架 ' + (c?.slug || ''),
      )
      slugs.add(c.slug)
    }
  }

  if (doc.extraSources !== undefined) {
    ok(Array.isArray(doc.extraSources) && doc.extraSources.length <= 50, 'extraSources 容量')
    const ids = new Set()
    for (const s of doc.extraSources) {
      ok(!coreSourceIds.has(s?.id) && !ids.has(s?.id), '追更源编号冲突 ' + (s?.id || ''))
      validateSourceDescriptor(s)
      ids.add(s.id)
    }
  }

  if (doc.extraMilestones !== undefined) {
    ok(Array.isArray(doc.extraMilestones) && doc.extraMilestones.length <= 50, 'extraMilestones 容量')
    const ids = new Set()
    for (const m of doc.extraMilestones) {
      ok(
        isObj(m) &&
          Object.keys(m).every((k) =>
            ['id', 'date', 'badge', 'navLabel', 'title', 'body', 'highlights', 'outlets', 'keywords'].includes(k),
          ) &&
          slugOk(m.id, 39) &&
          !staticMilestoneIds.has(m.id) &&
          !ids.has(m.id) &&
          dateOk(m.date) &&
          plain(m.badge, 24) &&
          (m.navLabel === undefined || plain(m.navLabel, 16)) &&
          plain(m.title, 48) &&
          plain(m.body, 280) &&
          (m.highlights === undefined ||
            (Array.isArray(m.highlights) && m.highlights.length <= 8 && m.highlights.every((h) => plain(h, 24)))),
        '大事记 ' + (m?.id || ''),
      )
      checkOutlets(m.outlets, '大事记 ' + m.id)
      checkKeywords(m.keywords, '大事记 ' + m.id)
      ids.add(m.id)
    }
  }

  if (doc.extraWatch !== undefined) {
    ok(Array.isArray(doc.extraWatch) && doc.extraWatch.length <= 50, 'extraWatch 容量')
    const ids = new Set()
    for (const w of doc.extraWatch) {
      ok(
        isObj(w) &&
          Object.keys(w).every((k) => ['id', 'eyebrow', 'navLabel', 'title', 'body', 'outlets', 'keywords'].includes(k)) &&
          slugOk(w.id, 39) &&
          !staticWatchIds.has(w.id) &&
          !ids.has(w.id) &&
          plain(w.eyebrow, 24) &&
          (w.navLabel === undefined || plain(w.navLabel, 16)) &&
          plain(w.title, 48) &&
          plain(w.body, 280),
        '领嗑员 ' + (w?.id || ''),
      )
      checkOutlets(w.outlets, '领嗑员 ' + w.id)
      checkKeywords(w.keywords, '领嗑员 ' + w.id)
      ids.add(w.id)
    }
  }

  if (doc.readerPaths !== undefined) {
    ok(Array.isArray(doc.readerPaths) && doc.readerPaths.length <= 40, 'readerPaths 容量')
    for (const r of doc.readerPaths) {
      ok(
        isObj(r) &&
          Object.keys(r).every((k) => ['terms', 'href', 'label'].includes(k)) &&
          Array.isArray(r.terms) &&
          r.terms.length >= 1 &&
          r.terms.length <= 12 &&
          r.terms.every((t) => plain(t, 24)) &&
          safeOutletHref(r.href) &&
          plain(r.label, 64),
        'readerPaths 项',
      )
    }
  }

  if (doc.teamReunion !== undefined && doc.teamReunion !== null) {
    const tr = doc.teamReunion
    ok(
      isObj(tr) &&
        Object.keys(tr).every((k) =>
          ['reunited', 'updated', 'date', 'title', 'answer', 'note', 'eventId', 'href', 'cta', 'refs'].includes(k),
        ) &&
        (tr.reunited === undefined || typeof tr.reunited === 'boolean') &&
        (tr.updated === undefined || validStamp(tr.updated)) &&
        plain(tr.title, 60) &&
        (tr.date === undefined || (dateOk(tr.date) && tr.date > '2025-01-13')) &&
        (tr.answer === undefined || plain(tr.answer, 16)) &&
        (tr.note === undefined || plain(tr.note, 90)) &&
        (tr.eventId === undefined || slugOk(tr.eventId, 49)) &&
        (tr.href === undefined || safeOutletHref(tr.href)) &&
        (tr.cta === undefined || plain(tr.cta, 20)) &&
        Array.isArray(tr.refs) &&
        tr.refs.length >= 1 &&
        tr.refs.length <= 4 &&
        tr.refs.every((pair) => Array.isArray(pair) && pair.length === 2 && plain(pair[0], 32) && safeExternalUrl(pair[1])),
      'teamReunion 必须带公开官宣出处',
    )
  }

  if (doc.radar !== undefined) {
    const r = doc.radar
    ok(
      isObj(r) &&
        Object.keys(r).every((k) =>
          ['eveningHourBj', 'hotMatchRank', 'hotPairRank', 'sugarSurgeCount', 'vipSources'].includes(k),
        ),
      'radar 字段',
    )
    if (r.eveningHourBj !== undefined) {
      ok(typeof r.eveningHourBj === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(r.eveningHourBj), 'eveningHourBj')
    }
    if (r.hotMatchRank !== undefined) {
      ok(Number.isSafeInteger(r.hotMatchRank) && r.hotMatchRank >= 1 && r.hotMatchRank <= 50, 'hotMatchRank')
    }
    if (r.hotPairRank !== undefined) {
      ok(Number.isSafeInteger(r.hotPairRank) && r.hotPairRank >= 1 && r.hotPairRank <= 50, 'hotPairRank')
    }
    if (r.sugarSurgeCount !== undefined) {
      ok(Number.isSafeInteger(r.sugarSurgeCount) && r.sugarSurgeCount >= 1 && r.sugarSurgeCount <= 10, 'sugarSurgeCount')
    }
    if (r.vipSources !== undefined) {
      ok(
        Array.isArray(r.vipSources) &&
          r.vipSources.length <= 30 &&
          new Set(r.vipSources).size === r.vipSources.length &&
          r.vipSources.every((id) => slugOk(id, 39)),
        'vipSources',
      )
    }
  }

  return doc
}

let activeConfig = null
let dynamicReaderPaths = []

function compileReaderPaths(doc) {
  const out = []
  const pushRule = (terms, href, label) => {
    const clean = (terms || []).map((t) => t.replace(/\s/g, '').toLowerCase()).filter(Boolean)
    if (!clean.length) return
    out.push([new RegExp(clean.map(escapeRegExp).join('|')), href, label])
  }
  for (const r of doc.readerPaths || []) pushRule(r.terms, r.href, r.label)
  for (const m of doc.extraMilestones || []) {
    if (m.keywords?.length) {
      pushRule(m.keywords, `milestones/#${m.id}`, `${m.badge} · ${m.title}`)
    }
  }
  for (const w of doc.extraWatch || []) {
    if (w.keywords?.length) {
      pushRule(w.keywords, `watch/#${w.id}`, `${w.title}`)
    }
  }
  return out
}

export function applySiteConfig(raw, { allowOlder = false, enforceClock = true } = {}) {
  const doc = validateSiteConfig(raw, { enforceClock })
  if (!allowOlder && activeConfig && activeConfig.updated > doc.updated) {
    return activeConfig
  }
  applySearchConfig({
    aliases: doc.search?.aliases || {},
    extraTerms: doc.search?.extraTerms || [],
  })
  applyCollectionsConfig({
    collections: doc.collections,
    copyWords: doc.search?.copyWords || {},
  })
  applyExtraSources(doc.extraSources || [])
  dynamicReaderPaths = compileReaderPaths(doc)
  activeConfig = doc
  return doc
}

export function getSiteConfig() {
  return activeConfig
}

export function getDynamicReaderPaths() {
  return dynamicReaderPaths
}

export function resetSiteConfig() {
  activeConfig = null
  dynamicReaderPaths = []
  resetSearchConfig()
  resetCollectionsConfig()
  resetExtraSources()
}

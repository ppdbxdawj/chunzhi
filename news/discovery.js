import { home, latest, day, source, linkFor } from './core.js'
import { isPair } from './period.js'
import { highlights } from './brief.js'
const idOK = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(s)
const line = (s, n) =>
  typeof s === 'string' && !!s.trim() && s.length <= n && !/[\x00-\x1f\u202a-\u202e]/.test(s)
export function assertScenes(doc) {
  if (doc?.schema !== 1 || !Array.isArray(doc.items) || doc.items.length > 300) throw Error('专题目录格式不对')
  const used = new Set()
  for (const m of doc.items) {
    if (
      !idOK(m?.id) ||
      used.has(m.id) ||
      !line(m.group, 26) ||
      !line(m.name, 72) ||
      !line(m.hook, 140) ||
      !line(m.description, 350) ||
      !Array.isArray(m.keywords) ||
      m.keywords.length > 35 ||
      !m.keywords.every((x) => line(x, 45)) ||
      !Array.isArray(m.steps) ||
      m.steps.length < 2 ||
      m.steps.length > 15
    )
      throw Error('专题资料缺失 ' + m?.id)
    used.add(m.id)
    const parts = new Set()
    for (const s of m.steps) {
      if (
        !['story', 'event', 'archive'].includes(s?.kind) ||
        !idOK(s.id) ||
        !line(s.why, 220) ||
        parts.has(s.kind + s.id)
      )
        throw Error('专题步骤不对 ' + m.id)
      parts.add(s.kind + s.id)
    }
  }
  return doc
}
export function sceneIndex(catalog, feed, docs = {}) {
  const maps = Object.fromEntries(
    Object.entries({ story: feed, event: docs.events, archive: docs.archive }).map(([k, d]) => [
      k,
      new Map((d?.items || []).map((v) => [v.id, v])),
    ]),
  )
  const book = []
  for (const m of assertScenes(catalog).items) {
    const steps = []
    for (const s of m.steps) {
      const t = maps[s.kind].get(s.id)
      if (!t) continue
      const story = s.kind === 'story'
      const at = story ? latest(t).slice(0, 10) : t.date
      const refs = story
        ? t.links.map((l) => ({
            label: l.label,
            url: l.url,
            platform: source(l.url),
            at: l.at,
            basis: l.basis,
          }))
        : t.refs.map(([label, url]) => ({ label, url }))
      const locator = story ? linkFor(t) : home + '?' + s.kind + '=' + t.id
      const type = story
        ? t.category === '二创'
          ? '粉丝二创'
          : t.category === '新糖'
            ? '互动讨论'
            : t.category
        : t.kind
      steps.push({ ...s, title: t.title, type, at, updated: t.updated, rev: t.rev, locator, refs })
    }
    if (!steps.length) continue
    const touched = steps
      .map((t) => t.updated)
      .sort()
      .at(-1)
    book.push({ ...m, steps, touched, href: home + '?moment=' + m.id })
  }
  return book
}
export function orderSteps(scene, order) {
  const sorted = [...scene.steps]
  if (order === 'story') return sorted
  return sorted.sort((a, b) =>
    !a.at ? (!b.at ? 0 : 1) : !b.at ? -1 : (order === 'latest' ? -1 : 1) * a.at.localeCompare(b.at),
  )
}
export function recentPicks(feed, hours = 48, now = Date.now()) {
  if (![48, 168].includes(hours)) throw Error('仅支持 48 或 168 小时')
  const results = []
  for (const t of feed.items) {
    if (!isPair(t)) continue
    const links = t.links.filter((l) => Date.parse(l.at) > now - hours * 3600000 && Date.parse(l.at) <= now)
    if (!links.length) continue
    const row = { ...t, links },
      at = latest(row)
    const [pick] = highlights([row], 'day')
    if (!pick) continue
    const age = (now - Date.parse(at)) / 3600000
    const score =
      (1 + (t.pick ? 0.45 : 0) + Math.min(0.45, 0.22 * (links.length - 1))) * Math.pow(2, -age / (hours * 0.5))
    results.push({
      ...pick,
      score,
      selected: !!t.pick,
      day: at.slice(0, 10),
      platforms: [...new Set(links.map((l) => source(l.url)))],
    })
  }
  return results
    .sort((a, b) => b.score - a.score || b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .slice(0, 10)
}
export function periods(feed, docs = {}, now = Date.now()) {
  const ref = day(now)
  const dates = new Map()
  const byDay = (d) => {
    if (!dates.has(d)) dates.set(d, { date: d, topics: 0, pairs: 0, extras: 0 })
    return dates.get(d)
  }
  for (const row of feed.items)
    for (const d of new Set(row.links.map((l) => l.at.slice(0, 10)))) {
      if (d > ref) continue
      const item = byDay(d)
      item.topics++
      if (isPair(row)) item.pairs++
    }
  for (const n of ['events', 'archive'])
    for (const t of docs[n]?.items || []) {
      if (n === 'archive' && !['图册', '视频', '采访', '联创'].includes(t.kind)) continue
      if (/^\d{4}-\d\d-\d\d$/.test(t.date) && t.date <= ref) byDay(t.date).extras++
    }
  return [...dates.values()].sort((a, b) => b.date.localeCompare(a.date))
}
export const normalize = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/后会有期/g, '后会友期')
    .replace(/白小纯|bxc/g, '小纯')
    .replace(/qzz/g, '青稚')
    .replace(/[，、。\s「」！？!?"'·]+/g, '')
export function findScenes(index, q) {
  const parts = q.trim().split(/\s+/).map(normalize).filter(Boolean)
  return index
    .map((m) => {
      const main = normalize(m.name)
      const words = m.keywords.map(normalize)
      const text = [main, ...words, m.description, m.hook, m.group, ...m.steps.map((t) => t.title)]
        .map(normalize)
        .join('|')
      if (!parts.every((p) => text.includes(p))) return null
      return { m, score: parts.reduce((a, p) => a + (words.includes(p) ? 8 : main.includes(p) ? 4 : 1), 0) }
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.m)
}
export function cleanProgress(x) {
  const keys = (arr, re) =>
    Array.isArray(arr)
      ? [...new Set(arr.filter((s) => typeof s === 'string' && re.test(s)))].slice(0, 1500)
      : []
  return {
    saved: keys(x?.saved, /^[a-z0-9][a-z0-9_-]{0,79}$/),
    steps: keys(x?.steps, /^(?:event|story|archive):[a-z0-9][a-z0-9_-]{0,79}@\d{1,10}$/),
  }
}
export const stepKey = (t) => t.kind + ':' + t.id + '@' + t.rev

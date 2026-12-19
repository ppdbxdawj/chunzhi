import { siteUrl } from './core.js'
export const covers = [
  { name: '雪山听歌', line: '耳机分你一半', color: '#006b78', ids: ['immersive', 'snow-talk', 'kitchen'] },
  {
    name: '球场见',
    line: '下一场，还一起吗？',
    color: '#bf492d',
    ids: ['basketball-sideline', 'find-suk', 'two-photos'],
  },
  {
    name: '读绘本',
    line: '那只兔子叫小白',
    color: '#467348',
    ids: ['little-white', 'one-point-five', 'rescue-choice'],
  },
  {
    name: '并肩',
    line: '从天霸开始说起',
    color: '#3d4389',
    ids: ['sixteen-to-spring', 'mic-twelve', 'after-the-transfer', 'two-lineups'],
  },
]
// Stable short codes are independent of catalog order. A collision is treated
// as unavailable, never resolved to a different story.
export function codeFor(id) {
  let h = 2166136261
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return (h >>> 0).toString(36).padStart(7, '0')
}
export const validCard = (s) =>
  typeof s === 'string' &&
  /^[0-3](?:\.[a-z0-9]{7}){1,4}$/.test(s) &&
  new Set(s.split('.').slice(1)).size === s.split('.').length - 1
export const cleanCards = (a) => (Array.isArray(a) ? [...new Set(a.filter(validCard))].slice(0, 50) : [])
export const cardLink = (key) => siteUrl + 'postcard/?s=' + key
export function cardKey(cover, items) {
  const key = [cover, ...items.map((m) => codeFor(m.id))].join('.')
  if (!validCard(key)) throw Error('片单需要一至四组不同名场面')
  return key
}
export function readCard(key, items) {
  if (!validCard(key)) return null
  const [n, ...parts] = key.split('.')
  const map = new Map()
  for (const m of items) {
    const k = codeFor(m.id)
    map.set(k, map.has(k) ? null : m)
  }
  const entries = parts.map((k) => map.get(k)).filter(Boolean)
  return { cover: +n, entries, missing: parts.length - entries.length }
}

// A cover is artwork, not a statement about the selected scenes.
export function cardTitle(items) {
  if (!items.length) return '暂时找不到的片单'
  const match = covers.find(
    (c) => c.ids.length === items.length && c.ids.every((id, i) => items[i].id === id),
  )
  if (match) return match.line
  if (items.length === 1) return items[0].name
  const groups = [...new Set(items.map((x) => x.group))]
  return groups.length === 1 && groups[0] ? groups[0] + ' · 私藏片单' : '想和你一起看的这几段'
}

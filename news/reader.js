import { day, latest, source, platforms, status, stamp, home } from './core.js'
import { selectStories, periodWindow, isPair } from './period.js'

export const reportTypes = { day: '日报', week: '周报', month: '月报', '24h': '近 24 小时' }
export function short(d) {
  return Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日'
}
export const validDate = (v) => {
  try {
    return /^\d{4}-\d\d-\d\d$/.test(v) && day(v) === v
  } catch {
    return false
  }
}
export function report(f, period, date, now = Date.now()) {
  const opts = period === '24h' ? { period } : { period, date }
  const bounds = periodWindow(opts, now),
    start = bounds.from.slice(0, 10),
    end = bounds.to.slice(0, 10)
  const items = selectStories(f, opts, now)
  const from = new Date(start)
  const target = period === '24h' ? day(now) : start
  const label =
    period === '24h'
      ? '近 24 小时'
      : period === 'month'
        ? start.slice(0, 4) + ' 年 ' + Number(start.slice(5, 7)) + ' 月'
        : period === 'week'
          ? short(start) + ' — ' + short(end)
          : short(start)
  const move = (n) => {
    const d = new Date(from)
    if (period === 'month') d.setUTCMonth(d.getUTCMonth() + n)
    else d.setUTCDate(d.getUTCDate() + n * (period === 'week' ? 7 : 1))
    return day(d)
  }
  const url = home + '?report=' + period + (period === '24h' ? '' : '&date=' + target)
  const sorted = [...items].sort(
    (a, b) => Number(isPair(b)) - Number(isPair(a)) || Number(b.pick) - Number(a.pick),
  )
  return { label, url, items, sorted, period, prev: move(-1), next: move(1), start, end }
}
export function shortDigest(data) {
  return [
    '春至 · ' + data.label + ' ' + (data.period === '24h' ? '' : reportTypes[data.period]),
    ...data.sorted.slice(0, 5).map((t, i) => i + 1 + '. ' + t.title),
    data.url,
  ].join('\n')
}
export const checkpoint = (f) => ({
  stamp: f.checked,
  links: Object.fromEntries(f.items.map((t) => [t.id, t.links.map(openedKey)])),
  seen: Object.fromEntries(f.items.map((t) => [t.id, t.rev])),
})
export function newLinks(t, c) {
  const saved = c?.links?.[t.id]
  if (!Array.isArray(saved) || !c.seen?.[t.id] || t.rev <= c.seen[t.id]) return []
  return t.links.filter((l) => !saved.includes(openedKey(l)))
}
export function checkDelta(f, c) {
  const delta = { added: [], revised: [], older: [], removed: [] }
  for (const t of f.items) {
    if (t.rev <= (c.seen[t.id] || 0)) continue
    if (c.seen[t.id]) delta.revised.push(t)
    else if (new Date(f.checked) - new Date(latest(t)) > 48 * 3600000) delta.older.push(t)
    else delta.added.push(t)
  }
  delta.removed = f.removed.filter((t) => c.seen[t.id] && t.rev > c.seen[t.id])
  return delta
}
export const openedKey = (l) => source(l.url) + '-' + l.url.split('/').filter(Boolean).at(-1)
export function parseCheck(data) {
  if (data?.schema !== 1 || !Array.isArray(data.history) || data.history.length > 72) return []
  let last = ''
  for (const row of data.history) {
    if (
      !['manual', 'scheduled'].includes(row.kind) ||
      typeof row.checked !== 'string' ||
      !Number.isFinite(Date.parse(row.checked)) ||
      stamp(row.checked) !== row.checked ||
      row.checked > stamp(Date.now() + 600000) ||
      (last && last <= row.checked) ||
      ![row.added, row.revised].every((n) => Number.isInteger(n) && n >= 0 && n <= 500) ||
      !platforms.every((p) => status.includes(row.sources?.[p]))
    )
      return []
    last = row.checked
  }
  return data.history
}
export function backup(saved, read) {
  return { format: 'chunzhi-reader-v1', saved, read }
}
export function mergeBackup(f, raw, saved, read) {
  const value = JSON.parse(raw)
  if (
    value?.format !== 'chunzhi-reader-v1' ||
    !Array.isArray(value.saved) ||
    !value.read ||
    typeof value.read !== 'object' ||
    Array.isArray(value.read)
  )
    throw Error('文件格式不对')
  const merged = new Set(saved),
    next = { ...read }
  for (const item of f.items) {
    if (value.saved.includes(item.id)) merged.add(item.id)
    const v = value.read[item.id]
    if (Number.isSafeInteger(v) && v > 0 && v <= item.rev) next[item.id] = Math.max(v, next[item.id] || 0)
  }
  return { saved: [...merged], read: next }
}

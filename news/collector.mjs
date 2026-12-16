// The host supplies public web search results or permissioned metadata.
// Raw material stays local. Articles are selected by the editor or host agent.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { ordered, source, validate, stamp } from './core.js'
function original(raw) {
  let u
  try {
    u = new URL(raw)
  } catch {
    return
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return
  const url = u.origin + u.pathname.replace(/\/$/, '') + (u.hostname === 'www.douban.com' ? '/' : '')
  return source(url) ? url : undefined
}
export function extract(blocks) {
  const results = new Map()
  for (const block of blocks) {
    if (
      typeof block !== 'string' ||
      /website-login|access denied|^Internal Error|^Blocked by robots/i.test(block)
    )
      continue
    const first = block.split('\n')[0],
      url = original(first.match(/\((https:\/\/[^ )]+)/)?.[1])
    if (!url) continue
    const p = source(url),
      lines = block.replace(/Source query: .*?; /, '').replace(/^L\d+: ?/gm, '')
    let date,
      basis = '索引'
    if (p === '抖音') date = lines.match(/发布时间[：:]\s*(20\d\d-\d\d-\d\d \d\d:\d\d)/)?.[1]
    if (p === '豆瓣' && /Content type: text\/html/.test(block)) {
      const top = lines.split(/\n# /)[1]?.slice(0, 350) || ''
      const m = top.match(/\n(20\d\d-\d\d-\d\d \d\d:\d\d):\d\d([^\n]*)/)
      date = m?.[1]
      basis = m?.[2].includes('已编辑') ? '编辑' : '原帖'
    }
    if (p === '小红书') {
      const m = lines.match(/(发布于|编辑于)\s*(20\d\d-\d\d-\d\d \d\d:\d\d)/)
      date = m?.[2]
      basis = m?.[1] === '编辑于' ? '编辑' : '索引'
    }
    if (!date) continue
    const record = { url, at: date.replace(' ', 'T') + '+08:00', basis }
    if (!Number.isFinite(Date.parse(record.at)) || stamp(record.at) !== record.at) continue
    const prev = results.get(url)
    if (prev && prev.at !== record.at) throw Error('同一链接出现两个时间，请复核 ' + url)
    results.set(url, record)
  }
  return [...results.values()]
}
export function publish(prev, batch) {
  if (prev) validate(prev)
  const { checked = stamp(), sources, stories = [], remove = [] } = batch
  if (prev && checked < prev.checked) throw Error('拒绝过期快照')
  const map = new Map((prev?.items || []).map((t) => [t.id, t]))
  const removed = [...(prev?.removed || [])]
  const byId = new Set()
  for (const id of remove) {
    const v = map.get(id)
    if (!v) throw Error('不能撤回不存在的条目')
    map.delete(id)
    removed.push({ id, rev: v.rev + 1, updated: checked })
  }
  for (const t of stories) {
    if (byId.has(t.id)) throw Error('同题请先合并')
    byId.add(t.id)
    const old = map.get(t.id)
    const fields = {
      category: t.category,
      title: t.title,
      note: t.note,
      pick: t.pick,
      links: t.links
        .map((l) => ({ url: l.url, at: l.at, label: l.label, basis: l.basis }))
        .sort((a, b) => b.at.localeCompare(a.at)),
    }
    const next = { id: t.id, rev: old?.rev || 1, updated: old?.updated || checked, ...fields }
    if (old && JSON.stringify(next) !== JSON.stringify(old)) {
      next.rev++
      next.updated = checked
    }
    map.set(t.id, next)
  }
  return validate({ schema: 1, checked, sources, items: ordered([...map.values()]), removed })
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [op, file, base] = process.argv.slice(2)
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
  if (!['extract', 'publish', 'check'].includes(op))
    throw Error('extract raw.json | publish batch.json [feed.json] | check feed.json')
  const result =
    op === 'extract'
      ? extract(read(file))
      : op === 'publish'
        ? publish(base ? read(base) : null, read(file))
        : validate(read(file))
  console.log(JSON.stringify(result, null, 2))
}

// The host supplies public web search results or permissioned metadata.
// Raw material stays local. Articles are selected by the editor or host agent.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { join } from 'node:path'
import { ordered, source, validate, stamp, latest, linkFor, home, platforms, status } from './core.js'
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
    if (p === '抖音') {
      const dates = [
        ...new Set([...lines.matchAll(/发布时间[：:]\s*(20\d\d-\d\d-\d\d \d\d:\d\d)/g)].map((m) => m[1])),
      ]
      if (dates.length > 1) throw Error('同一链接出现两个时间，请复核 ' + url)
      date = dates[0]
    }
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
    if (old && !isDeepStrictEqual(next, old)) {
      next.rev++
      next.updated = checked
    }
    map.set(t.id, next)
  }
  return validate({ schema: 1, checked, sources, items: ordered([...map.values()]), removed })
}
function xml(v) {
  return String(v)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}
export function rss(feed) {
  const topics = ordered(validate(feed).items).slice(0, 40)
  const items = topics.map((t) => {
    const lines = t.links.map(
      (l) =>
        `<li><a href="${l.url}">${source(l.url)} · ${xml(l.label)}</a>（${l.basis}，${l.at.slice(0, 16).replace('T', ' ')}）</li>`,
    )
    const body = `<p>${xml(t.note)}</p><ul>${lines.join('')}</ul><p>北京时间。标为索引的内容只核对了公开文案。</p>`
    return `<item><title>${xml(t.title)}</title><link>${xml(linkFor(t))}</link><guid isPermaLink="true">${xml(linkFor(t))}</guid><pubDate>${new Date(latest(t)).toUTCString()}</pubDate><category>${t.category}</category><description>${xml(body)}</description></item>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>春至 · 纯稚新糖速递</title>
<link>${home}</link><description>跟着白小纯和青稚，补比赛、节目和粉丝剪辑。日期按原帖发布或编辑时间。</description><language>zh-CN</language>
<atom:link href="${home}rss.xml" rel="self" type="application/rss+xml"/><ttl>60</ttl>
${items.join('\n')}
</channel></rss>
`
}
export function checks(data) {
  if (
    data?.schema !== 1 ||
    !Array.isArray(data.history) ||
    data.history.length > 72 ||
    Object.keys(data).sort().join() !== 'history,schema'
  )
    throw Error('记录结构有误')
  let last = ''
  for (const r of data.history) {
    if (
      Object.keys(r).sort().join() !== 'added,checked,kind,revised,sources' ||
      !['manual', 'scheduled'].includes(r.kind) ||
      ![r.added, r.revised].every((n) => Number.isInteger(n) && n >= 0 && n <= 500) ||
      r.checked !== stamp(r.checked) ||
      r.checked > stamp(Date.now() + 600000) ||
      (last && r.checked >= last) ||
      Object.keys(r.sources).length !== platforms.length ||
      !platforms.every((p) => status.includes(r.sources[p]))
    )
      throw Error('记录字段、日期或来源不正确')
    last = r.checked
  }
  return data
}
export function edition(prev, batch, data = { schema: 1, history: [] }, kind = 'scheduled') {
  validate(prev)
  const rows = checks(data).history
  const when = batch.checked || stamp()
  if (when < prev.checked || when < (rows[0]?.checked || '')) throw Error('不能回填旧检查')
  const sources = batch.sources
  const usable = platforms.some((p) => ['公开索引', '原帖可读', '未检出'].includes(sources?.[p]))
  if (!usable && batch.stories?.length) throw Error('来源全部失败，拒绝发布新帖')
  if (kind === 'scheduled' && batch.remove?.length) throw Error('定时采集不能撤稿')
  if (kind === 'scheduled' && batch.stories?.length > 6) throw Error('当轮话题过多')
  const feed = usable ? publish(prev, { ...batch, checked: when }) : prev
  const index = new Map(prev.items.map((t) => [t.id, t]))
  let added = 0,
    revised = 0
  for (const t of feed.items) {
    const old = index.get(t.id)
    if (kind === 'scheduled' && (!old || t.rev !== old.rev)) {
      const diff = t.links.filter((l) => !old?.links.some((a) => a.url === l.url))
      if (!diff.length) throw Error('定时修订须补充新的来源')
      for (const l of diff) {
        const p = source(l.url)
        if (
          p === '抖音'
            ? !['公开索引', '原帖可读'].includes(sources[p]) ||
              (sources[p] === '公开索引' && l.basis !== '索引')
            : sources[p] !== '原帖可读' || l.basis === '索引'
        )
          throw Error('新来源与实际访问状态不符')
      }
    }
    if (!old) {
      added++
      continue
    }
    if (t.rev !== old.rev) {
      if (
        kind === 'scheduled' &&
        old.links.some((l) => !t.links.some((n) => n.url === l.url && n.at === l.at))
      )
        throw Error('不能删除或改写既有来源时间')
      revised++
    }
  }
  if (rows[0]?.checked === when) {
    if (
      !isDeepStrictEqual(feed, prev) ||
      added ||
      revised ||
      !isDeepStrictEqual(rows[0].sources, sources)
    )
      throw Error('同分钟出现不同批次')
    return { feed: prev, checks: data, rss: rss(prev) }
  }
  const history = checks({
    schema: 1,
    history: [{ checked: when, sources, added, revised, kind }, ...rows].slice(0, 72),
  })
  return { feed, checks: history, rss: rss(feed) }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [op, file, base] = process.argv.slice(2)
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
  if (op === 'edition') {
    const [, , , , , historyFile, dir, kind] = process.argv
    if (!dir) throw Error('edition batch.json feed.json checks.json out [manual|scheduled]')
    const bundle = edition(read(base), read(file), read(historyFile), kind)
    mkdirSync(dir, { recursive: true })
    for (const k of ['feed', 'checks'])
      writeFileSync(join(dir, k + '.json'), JSON.stringify(bundle[k], null, 2) + '\n')
    writeFileSync(join(dir, 'rss.xml'), bundle.rss)
    console.log(JSON.stringify(bundle.checks.history[0]))
  } else {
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
}

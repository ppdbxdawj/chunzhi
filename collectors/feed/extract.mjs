import { source, stamp } from '../../news/core.js'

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

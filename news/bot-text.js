// Shared by the public preview and the scheduled publisher. No secrets here.
const canonicalReports = 'https://ppdbxdawj.github.io/chunzhi/reports/'
const prefixes = [canonicalReports, 'https://ppdbxdawj.github.io/chunzhi/news/']
const clean = s => String(s).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/@/g,'＠').trim()
const length = s => new TextEncoder().encode(s).length
function compact(text) {
  // Douyin's public error table mentions 500 Unicode characters. Keep posts
  // under that stricter limit and omit external links, even for copied drafts.
  return text.replace(/(?:https?:\/\/|www\.)\S+|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?/giu, '')
    .replace(/^(?:查看整期小报|打开小报|原文)[ \t]*$/gm, '')
    .replace(/@/g, '＠').replace(/[ \t]+$/gm,'').replace(/\n{3,}/g, '\n\n').trim()
}
export function platformText(target, text) {
  if (target !== 'douyin') return text
  const value = compact(text)
  if(value.length <= 500) return value
  const body = value.slice(0,495).replace(/[\ud800-\udbff]$/, '')
  const split = body.lastIndexOf('\n\n')
  return (split > 245 ? body.slice(0,split) : body).trimEnd() + '…'
}
export function editionText(issue, target) {
  const matched = prefixes.find((p) => issue?.url?.startsWith(p))
  const query = matched ? issue.url.slice(matched.length) : ''
  if (!issue || !Array.isArray(issue.items) || !issue.items.length ||
      !/^\?report=(day|week)&date=\d{4}-\d{2}-\d{2}$/.test(query))
    throw Error('没有可用的小报。')
  const canonicalUrl = canonicalReports + query
  const header = clean(issue.title) + '\n' + clean(issue.summary)
  const footer = target === 'douyin' ? '按原帖时间整理，旧片新剪也算。' : '打开小报 ' + canonicalUrl
  const lines = [header]
  for (const row of issue.items) {
    const label = row.type === '动态线索' ? '索引线索' : clean(row.type)
    const body = '【' + label + '】' + clean(row.text)
    const trial = [...lines,body,footer].join('\n\n')
    if(length(trial)>1840 || (target==='douyin' && compact(trial).length>500)) break
    lines.push(body)
  }
  if (lines.length < 2) throw Error('没有适合发送的内容。')
  return platformText(target,[...lines,footer].join('\n\n'))
}

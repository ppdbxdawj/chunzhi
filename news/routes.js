// The reader bundle, this module and the legacy redirector all live in news/.
// Resolving from the module, not location.pathname, also works under /chunzhi/.
export const siteBase = new URL('../', import.meta.url)
export const modules = {
  '': ['home', '白小纯 × 青稚｜纯稚新糖速递 · 名场面原片与公开赛历'],
  'calendar/': ['cal', '白小纯与青稚的公开日历'],
  'archive/': ['archive', '纯稚补片与原帖出处'],
  'following/': ['mine', '我蹲的 · 关注与进展'],
  'music/': ['music', '纯稚听歌记｜歌单轨迹与单曲解读'],
  'moments/': ['moments', '纯稚名场面与原片指路'],
  'highlights/': ['hot', '近 48 小时双人速读'],
  'reports/': ['issues', '春至小报与今晚汇总'],
  'search/': ['ask', '全站搜索 · 话题、原片与听歌记'],
}
export const oldPages = {
  'news/milestones.html': 'milestones/',
  'news/watch.html': 'watch/',
  'news/hot.html': 'weibo/',
  'news/postcard.html': 'postcard/',
  'news/sources.html': 'sources/',
  'news/about.html': 'about/',
  'news/agent/index.html': 'agent/',
  'news/agent/push.html': 'agent/push/',
}
const paths = new Map(Object.entries(modules).map(([path, [name]]) => [name, path]))
const canonicalDirs = [...new Set([...Object.keys(modules).filter(Boolean), ...Object.values(oldPages)])].sort(
  (a, b) => b.length - a.length,
)
export const pathFor = (name) => siteBase.pathname + paths.get(name)
export function currentModule(url = location) {
  const path = url.pathname.slice(siteBase.pathname.length).replace(/index\.html$/, '')
  return modules[path]?.[0] || 'home'
}
export const isMusicHash = (value) => /^#(?:playlist|journal|pairs|info|feedback|search)(?:\/|$)/.test(value)

export function legacyTarget(url, base = siteBase) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return null
  const file = url.pathname.slice(base.pathname.length)
  if ((file === '' || file === 'index.html') && isMusicHash(url.hash))
    return new URL('music/' + url.search + url.hash, base).href
  if (file === 'news' || file === 'news/' || file === 'news/index.html') {
    const q = new URLSearchParams(url.search)
    let name = q.get('page')
    if (q.has('event')) name = 'cal'
    else if (q.has('archive')) name = 'archive'
    else if (q.has('moment')) name = 'moments'
    else if (q.has('report')) name = 'issues'
    else if (q.has('snapshot') || q.has('note')) name = 'music'
    else if (q.has('discover')) name = q.get('discover')
    else if (!name && q.has('q')) name = 'ask'
    else if (!name && isMusicHash(url.hash)) name = 'music'
    q.delete('page')
    q.delete('discover')
    const next = new URL(paths.get(name) || './', base)
    next.search = q.toString()
    next.hash = url.hash
    return next.href
  }
  const key = file === 'news/agent' || file === 'news/agent/' ? 'news/agent/index.html' : file
  if (!Object.hasOwn(oldPages, key)) return null
  return new URL(oldPages[key] + url.search + url.hash, base).href
}

export function resolveSiteHref(value, base = siteBase) {
  if (typeof value !== 'string' || !value) return ''
  if (/^https?:\/\//i.test(value)) {
    const u = new URL(value)
    return legacyTarget(u, base) || u.href
  }
  const stripped = value.replace(/^(?:\.\.\/|\.\/)+/, '')
  if (canonicalDirs.some((dir) => stripped.startsWith(dir))) return new URL(stripped, base).href
  const resolved = new URL(value, new URL('news/', base))
  return legacyTarget(resolved, base) || resolved.href
}

export function isModuleHref(href, base = siteBase) {
  try {
    const u = new URL(href, base)
    if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname)) return false
    const rel = u.pathname.slice(base.pathname.length).replace(/index\.html$/, '')
    return Object.hasOwn(modules, rel)
  } catch {
    return false
  }
}

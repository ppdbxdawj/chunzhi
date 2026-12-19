// Shared by the reader, the publisher and the local agent. No network calls.
// Canonical public site root for human-facing pages.
export const siteUrl = 'https://ppdbxdawj.github.io/chunzhi/'
// Long-lived machine data / feed / asset base (/news/). Exported as `home` for backward compatibility.
export const dataBase = 'https://ppdbxdawj.github.io/chunzhi/news/'
export const home = dataBase
export const platforms = ['抖音', '豆瓣', '小红书']
export const categories = ['新糖', '动态', '二创', '补课']
export const status = ['原帖可读', '公开索引', '暂时受限', '未检出', '未完成']
export const bj = (date = Date.now()) => new Date(+new Date(date) + 28800000).toISOString().slice(0, 16)
export const stamp = (date = Date.now()) => bj(date) + '+08:00'
export const day = (date = Date.now()) => bj(date).slice(0, 10)
export function source(url) {
  const matches = [
    /^https:\/\/www\.douyin\.com\/video\/\d{15,22}$/,
    /^https:\/\/www\.douban\.com\/group\/topic\/\d{5,14}\/$/,
    /^https:\/\/(?:www\.xiaohongshu\.com\/explore|www\.rednote\.com\/zh\/discovery\/item)\/[a-f0-9]{24}$/,
  ]
  return platforms[matches.findIndex((x) => x.test(url))]
}
const ok = (cond, reason) => {
  if (!cond) throw new Error('订阅数据校验失败 · ' + reason)
}
function keys(obj, str) {
  ok(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).sort().join(' ') === str.split(' ').sort().join(' '),
    '字段 ' + str,
  )
}
function line(s, n) {
  ok(
    typeof s === 'string' &&
      s.trim() === s &&
      s.length &&
      s.length <= n &&
      !/[\x00-\x1f<>]|https?:|xsec_token|[\u202a-\u202e]/i.test(s),
    '文字格式',
  )
}
function time(s, max) {
  ok(
    typeof s === 'string' && Number.isFinite(Date.parse(s)) && stamp(s) === s && s <= max,
    '北京时间 ' + String(s).slice(0, 22),
  )
}
export function latest(item) {
  return item.links
    .map((x) => x.at)
    .sort()
    .at(-1)
}
export function ordered(items) {
  return [...items].sort((a, b) => latest(b).localeCompare(latest(a)) || a.id.localeCompare(b.id))
}
export function validate(f) {
  keys(f, 'schema checked sources items removed')
  ok(
    f.schema === 1 && Array.isArray(f.items) && f.items.length <= 500 && Array.isArray(f.removed),
    '版本或容量',
  )
  time(f.checked, stamp(Date.now() + 10 * 60000))
  keys(f.sources, platforms.join(' '))
  for (const p of platforms) ok(status.includes(f.sources[p]), '覆盖情况')
  const ids = new Set(),
    urls = new Set()
  for (const t of [...f.items, ...f.removed]) {
    ok(
      typeof t.id === 'string' && /^[a-z][a-z0-9-]{1,49}$/.test(t.id) && !ids.has(t.id),
      '重复或非法编号',
    )
    ids.add(t.id)
    ok(Number.isSafeInteger(t.rev) && t.rev >= 1, '修订号')
    time(t.updated, f.checked)
    if (f.removed.includes(t)) {
      keys(t, 'id rev updated')
      continue
    }
    keys(t, 'id rev updated category title note pick links')
    ok(categories.includes(t.category) && typeof t.pick === 'boolean', '频道')
    line(t.title, 46)
    line(t.note, 140)
    ok(Array.isArray(t.links) && t.links.length && t.links.length <= 6, '来源数')
    for (const l of t.links) {
      keys(l, 'url at label basis')
      ok(typeof l.url === 'string' && source(l.url) && !urls.has(l.url), '重复或非原帖链接')
      const key = source(l.url) + '/' + l.url.split('/').filter(Boolean).at(-1)
      ok(!urls.has(key), '同一作品的不同地址')
      urls.add(key)
      urls.add(l.url)
      time(l.at, f.checked)
      line(l.label, 32)
      ok(['索引', '原帖', '编辑'].includes(l.basis), '证据')
    }
  }
  return f
}
export function changed(f, seen = {}) {
  return {
    items: ordered(f.items.filter((t) => t.rev > (seen[t.id] || 0))),
    removed: f.removed.filter((t) => seen[t.id] && t.rev > seen[t.id]),
  }
}
export const pageUrl = (path = '') => siteUrl + String(path).replace(/^\/+/, '')
export const linkFor = (t) => siteUrl + '?id=' + encodeURIComponent(t.id)
// Preserved strictly for existing RSS <guid isPermaLink="true"> stability so readers never re-deliver.
export const legacyTopicGuid = (t) => dataBase + '?id=' + encodeURIComponent(t.id)
export const legacyReportGuid = (period, date) =>
  dataBase + '?report=' + encodeURIComponent(period) + '&date=' + encodeURIComponent(date)
export const reportUrl = (period, date) =>
  siteUrl + 'reports/?report=' + encodeURIComponent(period) + (date ? '&date=' + encodeURIComponent(date) : '')
export const eventUrl = (id) => siteUrl + 'calendar/?event=' + encodeURIComponent(id)
export const archiveUrl = (id) => siteUrl + 'archive/?archive=' + encodeURIComponent(id)
export const momentUrl = (id) => siteUrl + 'moments/?moment=' + encodeURIComponent(id)
export const bookUrl = (slug) => siteUrl + '?book=' + encodeURIComponent(slug)
export const searchUrl = (q) => siteUrl + 'search/?q=' + encodeURIComponent(q)
export const highlightsUrl = (hours) => siteUrl + 'highlights/?hours=' + encodeURIComponent(hours)
// Search aliases are kept here so the web page, CLI and MCP resolve the same phrases.
export const defaultAliases = {
  'team-mic': '白小纯 青稚 哄 安慰 白小纯被哄 队内语音 天霸麦霸 十二期 第12期',
  confetti: '白小纯 青稚 十八岁 18岁 生日 放礼花 烟花',
  hug: '白小纯 青稚 同框 公主抱 抱起来',
  portrait: '白小纯 青稚 同框 双人照 合影',
  hello: '打招呼 hello 同框',
  menu: '早餐 菜单 菜单卡 干湿豆皮 吃饭',
  looks: '偷瞄 同框 对视',
  picturebook: '纯仔 兔稚 小兔 小刺猬 兔子 刺猬 兔兔 小白 小刺 动物塑 小兔子 小刺猬 绘本 绝交',
  score: '8.5 1.5 1.6 加密打分',
  vote: '投票 再见朋友 选择题',
  timeline: '入坑 时间线 青训 铁幕演说 天霸 白小纯 青稚',
  cats: '小猫 猫猫 布偶',
  basketball: '篮球 运动会',
  positions: '换位 站位 彩排 同框 白小纯 青稚',
  'teammate-ob': '星y 星 y',
  calling: '喊庆波 叫庆波',
}
const baseAskTerms =
  '哄|安慰|同框|铁幕演说|兔稚|纯仔|白小纯|青稚|suk|pel|天霸|刺激杯|礼花|生日|彩排|站位|公主抱|刺猬|兔子|小刺(?!猬)|绘本|红线|赛车|直播|比赛|队内语音|采访|菜单|豆皮|花絮|预告|切片|出场|出镜|打分|篮球|猫|时间线|青训|投票|饭桌|选择题|新衣服|语音包|称呼|庆波|黄山|上海|小白|片尾|四选一|队友|四号位|换位|8\\.5|流星雨|合照|肩膀|天花板|陈晓楠|张泉灵|讲解|对谈|偷看|礼根'
let extraAliases = Object.create(null)
let askTermPattern = new RegExp(baseAskTerms, 'g')
export const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function applySearchConfig({ aliases: nextAliases = {}, extraTerms = [] } = {}) {
  extraAliases = Object.create(null)
  for (const [k, v] of Object.entries(nextAliases || {})) {
    if (!Object.hasOwn(Object.prototype, k) && /^[a-z][a-z0-9-]{1,49}$/.test(k) && typeof v === 'string' && v.trim()) {
      extraAliases[k] = v.trim()
    }
  }
  const cleanExtra = [...new Set((extraTerms || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
  askTermPattern = new RegExp(cleanExtra.length ? cleanExtra.join('|') + '|' + baseAskTerms : baseAskTerms, 'g')
}
export function resetSearchConfig() {
  extraAliases = Object.create(null)
  askTermPattern = new RegExp(baseAskTerms, 'g')
}
export const haystack = (t) =>
  [
    t.title,
    t.note,
    t.category,
    t.id,
    (Object.hasOwn(defaultAliases, t.id) ? defaultAliases[t.id] : '') || '',
    extraAliases[t.id] || '',
    ...t.links.flatMap((s) => [s.label, s.url, source(s.url)]),
  ]
    .join(' ')
    .toLowerCase()
export function find(
  f,
  { q = '', category = '', platform = '', date = '', pick = false, after = '', ids = null } = {},
) {
  const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return ordered(
    f.items.filter(
      (t) =>
        (!ids || ids.includes(t.id)) &&
        (!category || t.category === category) &&
        (!pick || t.pick) &&
        (!after || Date.parse(t.updated) > Date.parse(after)) &&
        t.links.some(
          (l) => (!platform || source(l.url) === platform) && (!date || l.at.startsWith(date)),
        ) &&
        terms.every((term) => haystack(t).includes(term)),
    ),
  )
}
export function ask(f, input, now = Date.now(), limit = 5) {
  const raw = input.trim()
  const ref = raw.match(/https?:\/\/[^\s，。！？）"<>]+/i)?.[0]
  if (ref) {
    let url
    try {
      const u = new URL(ref)
      if (u.port || u.username || u.password) throw Error()
      url = u.origin + u.pathname.replace(/\/$/, '') + (u.hostname === 'www.douban.com' ? '/' : '')
    } catch {}
    if (!url || !source(url)) return { label: '请贴作品原链，或者搜标题里的几个字。', items: [] }
    const items = ordered(f.items.filter((t) => t.links.some((l) => l.url === url)))
    return { label: items.length ? '找到这条原帖了' : '这条原帖还没收进来。', items }
  }
  let s = raw
    .toLowerCase()
    .replace(/[🐰🐇]/gu, '兔子')
    .replace(/🦔/gu, '刺猬')
    .replace(/昨晚|昨日|昨天晚上/g, '昨天')
    .replace(/今晚|今天晚上/g, '今天')
    .replace(/发糖|撒糖|发了糖|磕糖|嗑糖/g, '新糖')
    .replace(/bxc/g, '白小纯')
    .replace(/qzz/g, '青稚')
    .replace(/(?:上|今)午|那场|那一段|那段/g, ' ')
  const md = s.match(
    /(?:^|[^\d])((?:(20\d{2})[年./-])?(1[0-2]|0?[1-9])[月./-](0?[1-9]|[12]\d|3[01])(?:日|号)?)(?!\d)/,
  )
  if (md && !(md[1].includes('.') && !md[2] && md[4].length === 1 && !/月|日|号/.test(md[1]))) {
    const date = [md[2] || day(now).slice(0, 4), md[3].padStart(2, '0'), md[4].padStart(2, '0')].join('-')
    s = s.replace(md[1], date)
  }
  const intro = /入坑|从头补|从哪.*补|先补什么/.test(s)
  const src = platforms.find((p) => s.includes(p))
  const date =
    s.includes('今天') || s.includes('今日')
      ? day(now)
      : s.includes('昨天')
        ? day(+new Date(now) - 86400000)
        : s.match(/\d{4}-\d\d-\d\d/)?.[0]
  const category =
    categories.find((c) => s.includes(c)) || (intro || /值得补|考古/.test(s) ? '补课' : undefined)
  const many = /一题多帖|多个来源|多个视角|多视角|不同视角|另一.{0,2}视角|对照/.test(s)
  const rest = s
    .replace(
      /\d{4}-\d\d-\d\d|下班|上班|错过|刚刚|两个人|他俩|新的糖点|这个|他们|那个|值得补|考古|新帖子|新帖|新内容|一题多帖|有啥糖|有啥|新(?=动态)|不同视角|多个来源|多个视角|另一.{0,2}视角|多视角|对照|今天|今日|昨天|最新|最近|现在|有没有|哪些|有什么|有什么糖|什么|些糖|糖点|给我|帮我|我想|找找|看看|想看|只看|推荐|看点|内容|话题|纯稚|补课|精选|更新|新糖|动态|二创|抖音|豆瓣|小红书|一下|关于|两人|了吗|吗|的|啦|呀|吧|了|有|看|那条|哪里|在哪|出处|原片|正片|哪一期|第几期|哪期|原帖|有啥|糖|帖子|求|想|帮忙|和|跟|还|从|开始|入坑|[？?。，！!]/g,
      ' ',
    )
    .trim()
  const q = intro ? rest.replace(/刚|头|哪儿|哪里|哪|补起|补|怎么|先/g, ' ').trim() : rest
  const options = { category, platform: src, date, pick: s.includes('精选') }
  let list = find(f, options).filter((t) => !many || t.links.length > 1)
  if (intro && !q) {
    const route = ['timeline', 'team-mic', 'desk', 'confetti', 'basketball', 'pick-show']
    const ix = (t) => (route.indexOf(t.id) < 0 ? 999 : route.indexOf(t.id))
    list.sort((a, b) => ix(a) - ix(b))
  }
  if (q) {
    const exact = find({ ...f, items: list }, { q })
    if (exact.length) list = exact
    else {
      const terms = q.match(askTermPattern)
      const nameOnly =
        terms &&
        terms.every((k) => ['青稚', '白小纯', '礼根', '庆波'].includes(k)) &&
        q.replace(/青稚|白小纯|礼根|庆波|\s/g, '').length > 1
      list = terms && !nameOnly ? list.filter((t) => terms.every((k) => haystack(t).includes(k))) : []
    }
  }
  const label = list.length
    ? (date ? date + ' 发布或编辑 · ' : '') +
      '找到 ' +
      list.length +
      ' 条' +
      (list.length > limit ? '，先看前 ' + limit + ' 条' : '')
    : (date ? date + ' 还没收进符合条件的帖子。' : '暂时没找到这条。') + '换个说法试试，或者只搜两个字。'
  return { label, items: list.slice(0, limit) }
}
export function describe(f, items = f.items) {
  return [
    '春至 · ' + f.checked.slice(0, 16).replace('T', ' ') + ' 北京时间核对',
    platforms.map((k) => k + ' ' + f.sources[k]).join(' / '),
    '下列日期指来源发布或编辑时间。索引未核实画面，粉丝观点仅供交流。',
    ...items.map(
      (t) =>
        '【' +
        t.category +
        '】' +
        t.title +
        '\n' +
        t.note +
        '\n' +
        t.links
          .map(
            (l) =>
              source(l.url) +
              ' · ' +
              l.label +
              ' · ' +
              l.at.slice(0, 16).replace('T', ' ') +
              ' (' +
              l.basis +
              ') ' +
              l.url,
          )
          .join('\n') +
        '\n' +
        linkFor(t),
    ),
  ].join('\n\n')
}

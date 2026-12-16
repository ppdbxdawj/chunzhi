// Public chart reader for browser, CLI and MCP. No Weibo accounts or credentials.
// Only retain titles from the fan site's scope. Never follow upstream links.
const hour = 3600000,
  oneDay = hour * 24
export const chinaDay = (ms) => new Date(ms + hour * 8).toISOString().slice(0, 10)
export const localStamp = (ms) => new Date(ms + hour * 8).toISOString().slice(0, 16).replace('T', ' ')
export const startOf = (d) => Date.parse(d + 'T00:00:00+08:00')
export const boardPage = 'https://ppdbxdawj.github.io/chunzhi/news/hot.html'
export const liveURL = 'https://solarhell.github.io/hot-search-crawler/latest.json'
const raw = 'https://raw.githubusercontent.com/'
export const hourlyURL = (ms) =>
  raw +
  'nateafish/weibo-hot-hub/main/data/hotlists/' +
  chinaDay(ms).replaceAll('-', '/') +
  '/' +
  localStamp(ms).slice(-5, -3) +
  '.json'
export const rollupURL = (d) => raw + 'solarhell/hot-search-crawler/master/data/' + d + '/summary.json'
export const searchURL = (s) => 'https://s.weibo.com/weibo?q=' + encodeURIComponent(s)
const normalize = (s) =>
  s
    .normalize('NFKC')
    .replace(/[\s#＃]+/gu, '')
    .toLowerCase()
const topics = ['both', 'bai', 'qing']
export function topic(title) {
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 85 ||
    /[\u200b-\u200f\ufeff]/.test(title) ||
    /[<>\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|https?:|www\./iu.test(title)
  )
    return null
  const s = normalize(title)
  if (
    /一念永恒|白小纯炼|修仙|修为|白小纯渡劫|手机号|身份证|住处|住哪|跟拍|私生|扒皮|定位|偷拍视频|未公开|绯闻|联姻|约会|表白成功|灵溪宗|逆河宗|小说|动漫|功法|曝|疑似|爆料|传闻|谣言|造谣|辟谣|男女朋友|女友|男友|恋爱|恋情|婚戒|隐私|婚恋|分手|酒店|住址|航班|行踪|接机|开盒|家庭|律师|诉讼|告黑|告了|侵权|维权|澄清|网暴|黑粉|黑子|取关|辱骂|粉丝要求|塌房|声讨|蹭顶流|丑闻|私信|微信|粉丝互|私联|路透|拟邀/.test(
      s,
    )
  )
    return null
  const b = s.includes('白小纯'),
    q = s.includes('青稚')
  if ((b && q) || s === '纯稚' || /纯稚(?:cp|同框|后会友期|连麦|双排|合体|和好)/.test(s)) return 'both'
  if (q && !/青春稚|青稚嫩/.test(s)) return 'qing'
  if (
    b &&
    /pel|tec|tjb|suk|天霸|体坛|童家堡|和平精英|后会友期|竞燃|竞技|总决赛|刺激杯|连麦|比赛|队友|选手|单挑|远点|赛场|首发|吃鸡|王子璇|张萌|庆波|落地|淘汰|梭哈|金发|造型|直播|开播|新歌|封面|代言|运动会|练枪|路人局|抽靶|打游戏|局内|战队|赛季|出场|镜头|最后一把|怎么感觉我变菜了|此生从此分明了|手套|转会|开幕式|总冠军|国际赛|mvp|颁奖|年度|合唱|跨年/.test(
      s,
    )
  )
    return 'bai'
  return null
}
const sensitive = (s) =>
  /赛果|大比分|连追|逆转|战报|晋级|总分|总榜|淘汰|三杀|连杀|单局|决赛|排名|\d+分|吃鸡|[0-9零]封|夺冠|捧杯|出局|胜出|胜利|榜首|冠军|战胜|击败|打赢|爆冷|无缘|拿下|输了|赢了|杀了|fmvp/i.test(
    s,
  )
const assert = (ok) => {
  if (!ok) throw Error('榜单时间或结构异常')
}
const okRank = (n, cap) => Number.isInteger(n) && n > 0 && n <= cap
const clock = (iso, now) => {
  assert(
    typeof iso === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(iso),
  )
  const t = Date.parse(typeof iso === 'string' ? iso.replace(/(\.\d{3})\d+/, '$1') : '')
  assert(Number.isSafeInteger(t) && t > startOf('2026-01-01') && t <= now + 120000)
  return t
}
export function validateSample(x, now = Date.now()) {
  assert(
    x &&
      ['hour', 'fast', 'day'].includes(x.kind) &&
      Number.isSafeInteger(x.at) &&
      x.at > startOf('2026-01-01') &&
      x.at <= now + 120000,
  )
  const cap = x.kind === 'hour' ? 50 : 20
  assert(
    Array.isArray(x.rows) &&
      x.rows.length <= (x.kind === 'day' ? 600 : cap) &&
      Number.isInteger(x.size) &&
      x.size >= cap &&
      x.size <= 1200,
  )
  if (x.kind !== 'day') assert(x.size === cap)
  if (x.kind === 'hour') assert(x.at % hour === 0)
  assert(x.rows.length <= x.size)
  const ranks = new Set()
  for (const row of x.rows) {
    assert(Array.isArray(row) && row.length === 4)
    const [name, n, first, last] = row
    assert(
      topic(name) &&
        okRank(n, cap) &&
        Number.isSafeInteger(first) &&
        Number.isSafeInteger(last) &&
        first <= last &&
        last <= x.at + 120000 &&
        first > 0 &&
        chinaDay(first) === chinaDay(x.at) &&
        chinaDay(last) === chinaDay(x.at),
    )
    if (x.kind !== 'day') {
      assert(first === x.at && last === x.at && !ranks.has(n))
      ranks.add(n)
    }
  }
  return { kind: x.kind, at: x.at, size: x.size, rows: x.rows }
}
export function parseSample(doc, kind, expected, now = Date.now()) {
  let at, items
  if (kind === 'hour') {
    at = clock(doc.captured_at, now)
    assert(at === expected && Array.isArray(doc.topics) && doc.topics.length === doc.count)
    items = doc.topics
    // Pinned news sometimes appears before rank 1 with a duplicate rank.
    if (items.length === 51 && items[0].rank === 1 && items[1].rank === 1 && items[0].heat == null)
      items = items.slice(1)
  } else {
    assert(doc.schema_version === 1 && doc.timezone === 'Asia/Shanghai' && Array.isArray(doc.boards))
    const b = doc.boards.find((x) => x.platform === 'weibo')
    assert(b && Array.isArray(b.items))
    items = b.items
    if (kind === 'fast') {
      assert(b.ok === true)
      at = clock(b.fetched_at, now)
    } else {
      at = clock(doc.updated_at, now)
      assert(kind === 'day' && doc.date === expected && chinaDay(at) === expected)
    }
  }
  const cap = kind === 'hour' ? 50 : 20
  assert(items.length >= cap && items.length <= 1200)
  const rows = []
  for (const [i, t] of items.entries()) {
    const rank = kind === 'day' ? t.best_rank : t.rank
    assert(
      typeof t.title === 'string' &&
        t.title.trim() &&
        okRank(rank, cap) &&
        (kind === 'day' || rank === i + 1),
    )
    if (!topic(t.title)) continue
    rows.push([
      t.title.trim(),
      rank,
      kind === 'day' ? clock(t.first_seen, now) : at,
      kind === 'day' ? clock(t.last_seen, now) : at,
    ])
  }
  return validateSample({ kind, at, size: items.length, rows }, now)
}
export function joinSamples(packs, now = Date.now()) {
  const seen = new Map()
  for (const p of packs) {
    if (!p || p.version !== 1 || !Array.isArray(p.samples)) continue
    for (const s of p.samples.slice(0, 2100)) {
      try {
        const sample = validateSample(s, now)
        const key = s.kind + '-' + (s.kind === 'day' ? chinaDay(s.at) : s.at)
        if (!seen.has(key) || seen.get(key).at < s.at) seen.set(key, sample)
      } catch {}
    }
  }
  return { version: 1, samples: [...seen.values()].sort((x, y) => y.at - x.at).slice(0, 2100) }
}
export const validDay = (day, now = Date.now()) =>
  /^\d{4}-\d\d-\d\d$/.test(day) &&
  Number.isFinite(startOf(day)) &&
  day === chinaDay(startOf(day)) &&
  day >= '2026-10-31' &&
  day <= chinaDay(now)
async function requestJson(url, request, signal) {
  const r = await request(url, {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
    cache: 'no-cache',
  })
  if (!r.ok || Number(r.headers.get('content-length')) > 2000000) throw Error('读取失败')
  const t = await r.text()
  if (t.length > 2000000) throw Error('文件过大')
  return JSON.parse(t)
}
export async function updateBoard({
  base,
  date,
  now = Date.now(),
  request = fetch,
  progress,
  timeout = 14500,
} = {}) {
  if (date && !validDay(date, now)) throw Error('请选择已到的北京时间日期')
  const before = joinSamples([base], now),
    today = chinaDay(now),
    jobs = []
  const end = Math.floor(now / hour) * hour
  const have = new Set(before.samples.filter((x) => x.kind === 'hour').map((x) => x.at))
  if (!date || date === today) jobs.push(['fast', null, liveURL])
  for (const d of date ? [date] : [today, chinaDay(now - oneDay)]) {
    if (
      d !== today &&
      before.samples.some((s) => s.kind === 'day' && s.at >= startOf(d) + 23 * hour && chinaDay(s.at) === d)
    )
      continue
    jobs.push(['day', d, rollupURL(d)])
  }
  const from = date ? startOf(date) : end - 47 * hour
  for (let h = Math.min(end, date ? from + 23 * hour : end); h >= from; h -= hour) {
    if (have.has(h) || now - h < 5 * 60000) continue
    jobs.push(['hour', h, hourlyURL(h)])
  }
  const pending = jobs.slice(),
    out = [],
    failed = []
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  const merge = () => joinSamples([before, { version: 1, samples: out }], now)
  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (pending.length && !ctrl.signal.aborted) {
          const [kind, value, url] = pending.shift()
          try {
            out.push(parseSample(await requestJson(url, request, ctrl.signal), kind, value, now))
            progress?.(merge())
          } catch {
            failed.push(kind)
          }
        }
      }),
    )
  } finally {
    clearTimeout(timer)
  }
  return {
    pack: merge(),
    loaded: out.length,
    failed: failed.length + pending.length,
    requested: jobs.length,
    fastLoaded: out.some((s) => s.kind === 'fast'),
  }
}
export function boardReport(
  pack,
  { who = 'all', date, q = '', spoilers = false, limit = 50 } = {},
  now = Date.now(),
) {
  if (date && !validDay(date, now)) throw Error('日期不正确')
  if (!['all', ...topics].includes(who)) throw Error('请选择双人或单人')
  const data = joinSamples([pack], now)
  const last = (d) => data.samples.find((x) => x.kind === d)?.at || null
  const fast = last('fast'),
    hourly = last('hour')
  const cuts = data.samples.filter((s) => (date ? chinaDay(s.at) === date : s.at > now - 48 * hour))
  const fresh = !!fast && now - fast < 35 * 60000
  const words = new Map(),
    from = now - 48 * hour
  for (const s of cuts) {
    for (const [name, rank, first, seen] of s.rows) {
      if (!date && seen <= from) continue
      const tag = topic(name),
        key = normalize(name)
      if ((who !== 'all' && who !== tag) || !key.includes(normalize(q))) continue
      const e = words.get(key) ?? {
        title: name,
        who: tag,
        first: seen,
        last: seen,
        best: Infinity,
        records: [],
        spoiler: sensitive(name),
      }
      // Never attribute a cross-window rollup's best to a narrower period.
      if (!date && first <= from && s.kind === 'day') continue
      e.first = Math.min(e.first, first)
      e.last = Math.max(e.last, seen)
      e.best = Math.min(e.best, rank)
      e.records.push({
        at: seen,
        rank,
        kind: s.kind,
        since: first,
        source: s.kind === 'hour' ? hourlyURL(s.at) : s.kind === 'fast' ? liveURL : rollupURL(chinaDay(s.at)),
      })
      if (s.kind === 'fast' && s.at === fast && fresh) e.current = rank
      words.set(key, e)
    }
  }
  const items = [...words.values()].sort(
    (a, b) => (a.current ?? 99) - (b.current ?? 99) || b.last - a.last || a.best - b.best,
  )
  // If a remembered phrase isn't recent, offer only days actually in the local archive.
  const suggestions = []
  if (!items.length && normalize(q)) {
    const days = new Set()
    for (const sample of data.samples) {
      const d = chinaDay(sample.at)
      if (days.has(d) || !validDay(d, now)) continue
      for (const [title] of sample.rows) {
        if (!normalize(title).includes(normalize(q))) continue
        const group = topic(title)
        if (d === date && group === who) continue
        suggestions.push({ date: d, who: group })
        days.add(d)
        break
      }
      if (days.size === 3) break
    }
  }
  const result = items.slice(0, limit).map((row) => {
    row.records.sort((a, b) => b.at - a.at || a.rank - b.rank)
    const isHidden = row.spoiler && !spoilers
    return {
      ...row,
      title: isHidden ? '含赛况，已隐藏' : row.title,
      url: isHidden ? null : searchURL(row.title),
    }
  })
  return {
    window: date || '48h',
    who,
    fast,
    hourly,
    fresh,
    latest: cuts[0]?.at || null,
    emptyCoverage: !cuts.length,
    hours: cuts.filter((s) => s.kind === 'hour').length,
    count: items.length,
    items: result,
    suggestions,
    page: boardPage + '?who=' + who + (date ? '&date=' + date : ''),
    note: '北京时间。时间戳为毫秒。名次为已读取样本中的最好排名，未覆盖的时段可能有遗漏。榜单标题仅供查找，不代表所述内容已经核实。',
  }
}

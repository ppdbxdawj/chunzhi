// Beijing calendar windows are independent of the host's time zone.
// Filter individual links before ranking, grouping or counting a story.
import { ask, day, find, source, categories, platforms } from './core.js'
import { collections } from './collections.js'

const DAY = 86400000
const BJ = 8 * 3600000
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s)
const local = (ms) => new Date(ms + BJ).toISOString().slice(0, -1) + '+08:00'

function midnight(s) {
  const ms = Date.parse(s + 'T00:00:00+08:00')
  if (!isDay(s) || !Number.isFinite(ms) || day(ms) !== s)
    throw Error('日期应写成实际存在的年月日，如 2026-12-16')
  return ms
}

export function instant(s) {
  const match =
    /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      s,
    )
  if (!match || !Number.isFinite(Date.parse(s)))
    throw Error('请用带时区的完整时间，如 2026-12-16T08:00+08:00')
  midnight(match[1])
  return Date.parse(s)
}

// Calendar endpoints include both named dates. The rolling 24h window is (now−24h, now].
export function periodWindow({ date, period, from, to } = {}, now = Date.now()) {
  let start = null,
    end = null
  if (from != null || to != null) {
    if (date != null || period != null) throw Error('请在起止时间和日历周期之间任选一种')
    if (from != null) start = isDay(from) ? midnight(from) : instant(from)
    if (to != null) end = isDay(to) ? midnight(to) + DAY - 1 : instant(to)
  } else if (period === '24h') {
    if (date != null) throw Error('近 24 小时从现在往回算，不能同时传日期')
    end = +new Date(now)
    start = end - DAY + 1
  } else if (date != null || period != null) {
    start = midnight(date ?? day(now))
    const d = new Date(start + BJ)
    if (period === 'week') {
      start -= ((d.getUTCDay() + 6) % 7) * DAY
      end = start + 7 * DAY - 1
    } else if (period === 'month') {
      d.setUTCDate(1)
      start = d.getTime() - BJ
      d.setUTCMonth(d.getUTCMonth() + 1)
      end = d.getTime() - BJ - 1
    } else if (!period || period === 'day') end = start + DAY - 1
    else throw Error('可用周期为 day、week、month、24h')
  }
  if (start != null && end != null && start > end) throw Error('起始时间不能晚于结束时间')
  return { from: start == null ? null : local(start), to: end == null ? null : local(end) }
}

export function inWindow(link, { from, to }) {
  const ms = Date.parse(link.at)
  return (from == null || ms >= Date.parse(from)) && (to == null || ms <= Date.parse(to))
}

export function selectStories(feed, options = {}, now = Date.now()) {
  const { platform, category, pick, multi, book, q, after, ids } = options
  const bounds = periodWindow(options, now)
  if (after) instant(after)
  const shelf = book ? collections.find((c) => c.slug === book) : null
  if (book && !shelf) throw Error('找不到这个专题')
  const items = []
  for (const t of feed.items) {
    if (options.pair && !isPair(t)) continue
    if (shelf && !shelf.ids.includes(t.id)) continue
    const links = t.links
      .filter((l) => (!platform || source(l.url) === platform) && inWindow(l, bounds))
      .sort((a, b) => b.at.localeCompare(a.at))
    if (links.length >= (multi ? 2 : 1)) items.push({ ...t, links })
  }
  return find({ ...feed, items }, { category, pick, q, after, ids })
}

export function summarize(items) {
  const zeros = (keys) => Object.fromEntries(keys.map((k) => [k, 0]))
  const totals = {
    topics: items.length,
    links: 0,
    byPlatform: zeros(platforms),
    byCategory: zeros(categories),
    multi: 0,
  }
  for (const story of items) {
    totals.byCategory[story.category]++
    if (story.links.length > 1) totals.multi++
    for (const link of story.links) {
      totals.byPlatform[source(link.url)]++
      totals.links++
    }
  }
  return totals
}

export const pairIds = new Set(
  'sit miss-you phone detail-company entry-cczz picturebook strangers racing hug meteor positions pick-show cup-preview team-mic menu confetti teammates nov02 teammate-ob newcoat calling cats voicepack shanghai sixteen cold hello camera choice portrait teams basketball score looks chen desk girls pride timeline paper vote'.split(
    ' ',
  ),
)
const soloIds = new Set(['teamcut', 'cup-1216', 'chang', 'cup-finish', 'mic-echo', 'einstein'])
// Curated selections take precedence. For new stories, require explicit joint context.
export function isPair(t) {
  if (pairIds.has(t.id)) return true
  if (soloIds.has(t.id)) return false
  const v = t.title + ' ' + t.note
  if (/单人|各自的比赛|分开剪|各一条/.test(v)) return false
  return (
    t.category === '新糖' ||
    /双人|两个人|他俩|同框|合照/.test(v) ||
    (/白小纯|小纯|礼根/.test(v) && /青稚|庆波/.test(v))
  )
}
export function askWithin(feed, question, now = Date.now(), limit = 5) {
  const platform = platforms.find((p) => question.includes(p))
  let text = question
  const options = { platform }
  if (!/https?:/.test(question)) {
    text = text
      .replace(/新的糖点|新糖点|新嗑点|新的糖|发了?糖|撒糖|磕糖|嗑糖|有啥糖|有什么糖/g, '新糖')
      .replace(/(?:白小纯|礼根儿?|小纯)(?=(?:的)?(?:生日|十八岁|18岁|被哄|烟花|礼花))/g, '白小纯 ')
      .replace(
        /(?:白小纯|礼根儿?|小纯|青稚|庆波)?(?:转会(?:后|以后)?(?:的)?想念|想念转会|转会以后|转会之后)/g,
        '转会 想念',
      )
      .replace(/两个人(?:一起)?接电话|接听电话|接电话的姿势/g, '打电话')
      .replace(/炸牛粪|扔牛粪|丢牛粪|牛粪大战|牛粪战/g, '牛粪')
      .replace(/铁幕演讲/g, '铁幕演说')
      .replace(/合影照|双人照/g, '合影')
    if (/双人选集|双人相关|双人剪辑/.test(text)) {
      options.pair = true
      if (text.includes('双人剪辑')) options.category = '二创'
      text = text.replace(/双人选集|双人相关|双人剪辑/g, '')
    }
    // Reuse the reader's calendar interpretation (including 昨晚 and 12月15日).
    // This also applies to a day with zero matching stories. Requery *after*
    // clipping links so that the 5-result limit cannot hide a newer match.
    const explicit =
      ask(feed, question, now, 500).label?.match(/^\d{4}-\d\d-\d\d/)?.[0] ??
      question.match(/\d{4}-\d\d-\d\d/)?.[0]
    if (explicit || /今天|今日|昨天/.test(question)) {
      options.date = explicit || day(/昨天/.test(question) ? now - 86400000 : now)
    } else if (/近\s*24\s*小时|过去\s*24\s*小时|近一天/.test(question)) {
      options.period = '24h'
      text = text.replace(/(?:最?近|过去)\s*24\s*小时|最?近一天/g, '')
    } else if (/(本|这|上)个?[周月]/.test(question)) {
      const token = question.match(/(本|这|上)个?([周月])/)
      options.period = token[2] === '月' ? 'month' : 'week'
      if (token[1] === '上') {
        const start = periodWindow(options, now).from
        options.date = day(Date.parse(start) - 1)
      }
      text = text.replace(token[0], '')
    }
  }
  const items = selectStories(feed, options, now)
  const res = ask({ ...feed, items }, text.trim() || '最新', now, limit)
  if (!res.items.length && /新糖|同框/.test(text) && !text.includes('http')) {
    const clips = selectStories(feed, { ...options, category: '二创', pair: true }, now)
    const use = ask({ ...feed, items: clips }, text.replace(/新糖|同框/g, ' ').trim() || '最新', now, 5)
    if (use.items.length) {
      res.alternatives = use.items
      res.label = '还没收进符合条件的新糖或同框。这段时间有双人剪辑，另外列在下面。'
    }
  }
  return { ...res, window: periodWindow(options, now) }
}

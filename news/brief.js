// A brief is derived from the currently public links, not their collection times.
// Never paraphrase an out-of-period source as news from this edition.
import { day, linkFor, latest } from './core.js'
import { isPair } from './period.js'
import { report, reportTypes } from './reader.js'

const lines = {
  'detail-company': '《后会友期》的「还好有你在」剪辑，把两个人互相照应的小动作串在了一起。',
  'entry-cczz': '这支双人出场，标题里连他俩的名字都没有。下次找不到，试试搜「cczz」。',
  'teammate-ob': '按切片作者的说法，星 y 借小纯的会员看节目，还给「纯纯稚稚请和好」点了赞。这个赞该算谁的？',
  picturebook: '小纯是刺猬，青稚是兔子。到了绘本里，兔子偏偏叫小白，刺猬偏偏叫小刺。',
  hug: '光顾着看抱起来那一下了？有人把他俩对视的几秒单独剪出来了。',
  racing: '赛车剪辑里，小纯挑来挑去，最后挑的对手还是青稚。',
  strangers: '看完这支再想想，谁家陌生人是这样的？',
  calling: '听惯了解说喊「青稚」，再听小纯叫一声「庆波」。',
  positions: '先找站在中间的 Suk，再对照两次彩排和一次直播。两个人的站位是怎么变的？',
  newcoat: '礼根说的是「我们」都穿了新衣服，连庆波身上那件也惦记着。',
  voicepack: '语音包挨在一起，片尾也挨在一起。青稚的背影过去，接着就是小纯的正脸。',
  'team-mic': '想补青稚哄小纯的那段，直接翻《天霸麦霸》第十二期。',
  teamcut: '以前搜一次天霸就能看到两个人。现在找青稚搜天霸，找小纯还得再搜一次体坛。',
  'cup-1216': '想看小纯，点低饱和那支。想看青稚，除了操作，记得留意他的表情。',
  'mic-echo': '「喂，听得见吗？」另一头是谁在接话，光凭文案还听不出来。',
  cold: '看惯了综艺里拌嘴的两个人，换一支双人冷脸剪辑。',
  chen: '陈晓楠那场对谈，这一支陪看把青稚开口的部分留了下来。',
  looks: '把两个人看向对方的那几秒，单独剪在了一起。',
}
function line(t) {
  const labels = t.links.map((l) => l.label).join('、')
  if (t.id === 'detail-company')
    return labels.includes('细节')
      ? lines[t.id] + (labels.includes('歌里') ? ' 另一支把名字藏进了歌里，先听见「稚」，再听见「纯」。' : '')
      : '剪刀手把两个人的名字藏进了歌里，先听见「稚」，再听见「纯」。'
  if (t.id === 'hug' && !labels.includes('视线')) return '公主抱先出现在预告里。去看大家第一眼都在聊什么。'
  if (t.id === 'strangers' && !labels.includes('陌生人'))
    return '看完这支日常向剪辑，就懂大家为什么说他俩开始过日子了。'
  if (t.id === 'cup-finish')
    return labels.includes('最后一波')
      ? '找小纯那一局的收尾，点「最后一波」。'
      : '小纯打完比赛，粉丝给他剪了支应援视频。'
  if (t.id === 'shanghai') return '跟着剪辑去旅行，这次看' + labels + '。'
  if (t.id === 'sixteen') return '从青春里挑一段讲给你听，开头总绕不开另一个人。'
  const text = Object.hasOwn(lines, t.id) ? lines[t.id] : t.note || t.title
  return text.length > 94 ? text.match(/^.{14,88}?[。！？]/u)?.[0] || t.title : text
}
const importance = {
  hug: 14,
  picturebook: 13,
  'detail-company': 12,
  positions: 11,
  calling: 10,
  'teammate-ob': 9,
  voicepack: 8,
}
const weight = (t) =>
  Number(isPair(t)) * 60 +
  Number(!!t.pick) * 18 +
  (Object.hasOwn(importance, t.id) ? importance[t.id] : 0) +
  (t.category === '新糖' ? 4 : 0) +
  Math.min(2, t.links.length - 1)
const type = (t) =>
  !isPair(t)
    ? '动态'
    : t.id === 'picturebook'
      ? '绘本梗'
      : t.id === 'teammate-ob'
        ? '队友陪看'
        : t.id === 'hug'
          ? '节目回看'
          : t.category === '二创'
            ? '双人剪辑'
            : t.category === '补课'
              ? '补课'
              : '一起回看'
const md = (s) => s.slice(5, 10).replace('-', '.')
export function highlights(items, period) {
  const seen = new Set(),
    seenURL = new Set()
  const sorted = [...items].sort((a, b) => weight(b) - weight(a) || latest(b).localeCompare(latest(a)))
  const top = []
  for (const t of sorted) {
    const links = t.links.filter((l) => !seenURL.has(l.url))
    if (!links.length || seen.has(t.id) || !isPair(t)) continue
    seen.add(t.id)
    links.forEach((l) => seenURL.add(l.url))
    const note = line({ ...t, links })
    top.push({
      id: t.id,
      title: t.title,
      at: latest({ ...t, links }),
      rev: t.rev,
      tag: type(t),
      text: note,
      links,
      permalink: linkFor(t),
    })
    if (top.length >= ({ day: 3, week: 5, month: 7, '24h': 3 }[period] || 3)) break
  }
  return top
}
function extras(docs, r, today) {
  // Materials are dated to a day, not a second. Keep them out of rolling windows.
  const dateOK = (t) =>
    r.period !== '24h' &&
    /^\d{4}-\d\d-\d\d$/.test(t.date) &&
    t.date >= r.start &&
    t.date <= r.end &&
    t.date <= today
  const links = new Set(r.items.flatMap((t) => t.links.map((l) => l.url)))
  const ids = new Set(r.items.map((t) => t.id))
  const newest = (a, b) => b.date.localeCompare(a.date)
  const events = (docs.events?.items || []).filter(dateOK).sort(newest)
  const archive = (docs.archive?.items || [])
    .filter((t) => dateOK(t) && ['图册', '视频', '采访', '联创'].includes(t.kind))
    .sort(newest)
  const chosen = []
  for (const t of [...events, ...archive]) {
    const event = events.includes(t)
    if (!event && (t.topics || []).some((x) => ids.has(x)) && t.refs.some(([, url]) => links.has(url))) continue
    const main = t.refs?.[0]?.[1]
    if (main && links.has(main)) continue
    if (main) links.add(main)
    chosen.push({
      id: t.id,
      title: t.title,
      date: t.date,
      kind: t.kind,
      path: '?' + (event ? 'event' : 'archive') + '=' + t.id,
      photo: t.kind === '图册',
      score: !!t.score?.length,
    })
  }
  return chosen.sort((a, b) => newest(a, b) || Number(b.photo) - Number(a.photo))
}
export function makeBrief(feed, docs = {}, period = 'day', date = day(), now = Date.now()) {
  const today = day(now),
    r = report(feed, period, date, now)
  const picks = highlights(r.items, period)
  const included = new Set(picks.map((t) => t.id))
  const more = r.sorted.filter((t) => !included.has(t.id))
  const also = extras(docs, r, today)
  const pairs = r.items.filter(isPair)
  const current = r.start <= today && r.end >= today
  const title = r.period === '24h' ? reportTypes[period] : r.label + ' · ' + reportTypes[period]
  const timespan =
    period === 'day' ? '这天' : period === 'week' ? '这周' : period === 'month' ? '这个月' : '近 24 小时'
  let lead = ''
  if (period === 'month' && included.has('calling') && included.has('positions') && included.has('hug'))
    lead = '这个月，从公主抱翻到三次站位，再开声音听小纯喊一声「庆波」。'
  else if (
    included.has('hug') &&
    included.has('picturebook') &&
    picks.some((t) => t.id === 'hug' && t.links.some((l) => l.label.includes('视线')))
  )
    lead = '公主抱那几秒，第二遍记得看眼神。还有，绘本里的兔子怎么叫小白呀？'
  else if (picks[0]?.id === 'detail-company' && picks[1]?.id === 'entry-cczz')
    lead = '先看《后会友期》里他俩怎么照顾对方，再看双人出场。'
  else if (included.has('positions') && included.has('calling'))
    lead = '一边听小纯喊「庆波」，一边看两次彩排和直播，找找他俩都站在哪儿。'
  else if (picks.length)
    lead =
      picks[0].title === picks[0].text
        ? picks.length === 1
          ? '双人话题只有一条，点下面的原帖就能看。'
          : '挑了 ' + picks.length + ' 段，点下面的原帖就能看。'
        : picks[0].title
  else if (also.length || r.items.length)
    lead =
      timespan +
      '还没找到两个人一起的帖子。' +
      (also.some((s) => s.photo) ? '可以先翻翻照片。' : '还有这些动态可以补。')
  else lead = timespan + '暂时没有收录，翻翻最近有内容的一期吧。'
  const moreDates = feed.items
    .flatMap((t) => t.links.map((l) => l.at.slice(0, 10)))
    .filter((x) => x <= today)
    .sort()
  const total = r.items.length
  const lastDate = moreDates.at(-1)
  const countLinks = r.items.reduce((n, t) => n + t.links.length, 0)
  const onlyEdits = pairs.length > 0 && pairs.every((t) => t.category === '二创')
  const label =
    period !== '24h' && period !== 'month' && r.start.slice(0, 4) !== today.slice(0, 4)
      ? r.start.slice(0, 4) + ' 年 ' + title
      : title
  const text = [
    '春至 · ' + label,
    ...picks.map((t, i) => String(i + 1) + '. ' + t.tag + ' · ' + t.text),
    ...also.slice(0, 3).map((t) => md(t.date) + ' · ' + t.title),
    ...(!picks.length && !also.length ? more.slice(0, 3).map((t) => t.title) : []),
    ...(onlyEdits ? ['双人部分是粉丝创作，按发帖时间整理。'] : []),
    r.url,
  ].join('\n')
  return {
    ...r,
    label,
    current,
    lead,
    picks,
    more,
    also,
    lastDate,
    total,
    countLinks,
    pairs: pairs.length,
    onlyEdits,
    text,
  }
}

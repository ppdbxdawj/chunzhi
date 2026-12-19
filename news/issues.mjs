#!/usr/bin/env node
// Offline publisher. Period identity comes from the Beijing calendar, never
// from an editor's checking time, the current item count, or the build clock.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { makeBrief } from './brief.js'
import { dataBase, day, legacyReportGuid, siteUrl, source, validate } from './core.js'
import { instant, periodWindow } from './period.js'

const series = {
  daily: { period: 'day', title: '日报', keep: 30, limit: 3 },
  weekly: { period: 'week', title: '周报', keep: 12, limit: 5 },
  monthly: { period: 'month', title: '月报', keep: 12, limit: 7 },
}

function clock(value) {
  const n = typeof value === 'string' ? instant(value) : +value
  if (!Number.isFinite(n)) throw Error('请提供带时区的完整时间。')
  return n
}

// JSON can carry lone surrogates and XML-forbidden code points. Replace them
// before producing either output, and escape HTML and the XML envelope separately.
function clean(s) {
  return String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, '�')
}
function escape(s) {
  return clean(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const spoiler =
  /赛果|比分|排名|积分|战报|战绩|胜负|出局|晋级|淘汰|夺冠|捧杯|冠军|亚军|季军|首胜|首败|逆转|获胜|败给|赢了|输了|击败|告负|决胜|拿下|止步|第\s*[零一二三四五六七八九十百\d]+\s*[名位]|[零一二三四五六七八九十\d]+\s*(比|:|：|[-–])\s*[零一二三四五六七八九十\d]+/u
const game = /杯赛|刺激杯|单挑王|联赛|决赛|季后赛|常规赛|战队|春季赛|秋季赛|首发|对阵|赛后|赛场|比赛|PEL|PMGC/i
// A caption belongs to a single original. Do not reuse another day's text
// when a topic has more than one clip. Unreviewed links keep their own labels.
const clipNotes = new Map(
  Object.entries({
    '7719643796125124708': '《后会友期》里，哪几个小动作让你觉得「还好有你在」？有人把他俩互相照应的片段剪到了一起。',
    '7719134142819356649': '这支记得开声音。留心听歌词，先是「稚」，接着是「纯」。',
    '7719392060763170793': '剪刀手给这支起了个问句。你看他俩像陌生人吗？',
    '7719004933500866633': '把他俩的日常凑在一起看，难怪有人说已经开始过日子了。',
    '7719337851398055808': '公主抱那几秒，第一遍看谁抱谁，第二遍再看他俩的眼神。',
    '7717521854260364777': '预告里怎么还有公主抱？翻翻大家刚刷到这段时的反应。',
    '7718775833132822362': '十二月这支剪的是两个人刚好对上眼的瞬间。',
    '7713523338392034998': '十一月这支眼神合集，专挑一个人偷偷瞄另一个人的时候。',
    '7718225280657752441': '如果从十六岁开始讲，纯稚的故事会是什么样？',
    '7716457743712931146': '想剪一支关于青春的视频，结果一开头就绕不开另一个人。',
    '7717853063478766755': '跟着《后会友期》看两个人的上海之旅，剪辑配了首《圈住你》。',
    '7714557542161484386': '两个人的黄山一日游，被剪成了一支旅行日记。',
    '7714961776772917449': '这次先看青稚的手，再对照他比赛时的小动作。',
    '7714703299594190986': '先别急着听他们聊什么，看看两个人是怎么坐的。',
    '7711682992518729001': '怎么从 8.5 分听出另一层意思？看剪刀手给这道打分题的解法。',
    '7711585161377660809': '离十分还差一点五。把「五」换成「我」，就能听懂这个谐音梗了。',
    '7709795358159779496': '想听那句 8.5 分是怎么说的，先从节目里打分这段看起。',
    '7710494009546918755': '剪刀手看着看着也犯起嘀咕，他俩这会儿还在吵架吗？',
    '7709801029142859008': '四选一，先救礼根吗？先看题目，再听他怎么答。',
    '7710218940374437135': '第三次谈话的下半段，一顿早饭和一张只看了三秒的菜单卡。',
    '7710154350399932648': '买完豆皮，两个人后来又聊起了什么？',
    '7709796044019748150': '从菜摊看起。两个人买个豆皮，还得先商量好是干的还是湿的。',
  }).map(([id, text]) => ['https://www.douyin.com/video/' + id, text]),
)

function excerpt(t, pick, allLinks) {
  // A shared topic can span two issues. Avoid borrowing a detail belonging
  // to another day's video even if the full-topic caption mentions it.
  const first = t.links[0]
  const partial = allLinks !== t.links.length
  const raw = partial ? clipNotes.get(first.url) || first.label : pick?.text || t.title
  const context = [raw, t.title, t.note, ...t.links.map((l) => l.label)].join(' ')
  const sensitive = spoiler.test(context) || game.test(context)
  let type = t.category === '新糖' ? '回看' : t.category
  if (type === '动态') type = first.basis === '索引' ? '动态线索' : '公开动态'
  const text = sensitive ? '想补比赛的可以点原帖，里面可能有赛果。' : clean(raw)
  return { type: sensitive ? '赛场回看' : type, text, url: first.url }
}

function selectLines(brief, full, limit) {
  const picks = new Map(brief.picks.map((p) => [p.id, p]))
  const byId = new Map(brief.items.map((t) => [t.id, t]))
  const order = [...brief.picks.map((p) => byId.get(p.id)), ...brief.more]
  const candidates = order.map((t) => excerpt(t, picks.get(t.id), full.get(t.id)))
  // The site has already ranked verified pair topics first. Keep the same
  // order in the reader, with at most one spoiler-safe game link at the end.
  const regular = candidates.filter((row) => row.type !== '赛场回看')
  const match = candidates.find((row) => row.type === '赛场回看')
  if (match) regular.push(match)
  return regular.slice(0, limit)
}

function caption(period, start, end) {
  const date = (s) => s.slice(0, 4) + ' 年 ' + Number(s.slice(5, 7)) + ' 月 ' + Number(s.slice(8)) + ' 日'
  if (period === 'day') return date(start)
  if (period === 'month') return start.slice(0, 4) + ' 年 ' + Number(start.slice(5, 7)) + ' 月'
  return (
    date(start) +
    ' 至 ' +
    (start.slice(0, 4) === end.slice(0, 4)
      ? Number(end.slice(5, 7)) + ' 月 ' + Number(end.slice(8)) + ' 日'
      : date(end))
  )
}

function summary(brief, items, full) {
  const groups = new Set(items.map((t) => t.type))
  const count = brief.total + ' 个话题，' + brief.countLinks + ' 条原帖。'
  if (groups.size === 1 && groups.has('赛场回看')) return count + '赛果留在原帖里，补比赛前可以放心翻。'
  const lead = clean(brief.lead)
  const standalone = brief.picks.every((p) => p.links.length === full.get(p.id))
  if (
    brief.picks.length &&
    standalone &&
    lead.length <= 68 &&
    !spoiler.test(lead) &&
    !game.test(lead) &&
    !items.some((t) => t.text === lead)
  ) {
    const ending = /[。！？…]$/u.test(lead) ? '' : '。'
    return count + lead + ending + (brief.onlyEdits ? '双人部分是粉丝创作。' : '')
  }
  if (brief.onlyEdits) return count + '这期的双人内容都是粉丝创作，适合慢慢回看。'
  if (groups.has('公开动态') || groups.has('动态线索')) {
    if (groups.has('回看') || groups.has('二创') || groups.has('补课'))
      return count + '这期也有旧片回看，日期按原帖发布或编辑时间算。'
    return count + '按发帖时间整理，点进原帖看详情。'
  }
  if (groups.has('二创') && groups.has('回看')) return count + '节目片段和同担剪的版本，分开看。'
  return count + '按发帖时间整理，旧片也可能是这期才被翻出来的。'
}

function publication(feed, spec, start, end, full) {
  const published = end + 'T23:59:59+08:00'
  // Anchor the editorial text to the issue itself, so New Year's Day cannot
  // change the labels of a whole year of historic editions.
  const brief = makeBrief(feed, {}, spec.period, start, Date.parse(published))
  if (!brief.items.length) return null
  const items = selectLines(brief, full, spec.limit)
  return {
    start,
    end,
    published,
    url: brief.url,
    title: '春至' + spec.title + ' · ' + caption(spec.period, start, end),
    summary: summary(brief, items, full),
    topics: brief.total,
    posts: brief.countLinks,
    items,
  }
}

/** Deterministic for a validated feed and explicit timestamp. No I/O. */
export function makeIssues(feed, now = Date.now()) {
  const cutoff = clock(now)
  const dates = new Set()
  const full = new Map()
  for (const t of feed.items) {
    full.set(t.id, t.links.length)
    for (const l of t.links) {
      if (!source(l.url)) throw Error('原帖链接不是已支持的平台地址。')
      dates.add(day(instant(l.at)))
    }
  }
  const recent = [...dates].sort().reverse()
  const directory = { schema: 1 }
  for (const [key, spec] of Object.entries(series)) {
    const periods = new Map()
    for (const date of recent) {
      const bounds = periodWindow({ date, period: spec.period })
      // The full final millisecond still belongs to the closing issue.
      if (Date.parse(bounds.to) >= cutoff) continue
      periods.set(bounds.from.slice(0, 10), bounds.to.slice(0, 10))
      if (periods.size === spec.keep) break
    }
    directory[key] = Array.from(periods, ([start, end]) => publication(feed, spec, start, end, full)).filter(
      Boolean,
    )
  }
  return directory
}

function description(issue) {
  const html = ['<p>' + escape(issue.summary) + '</p>']
  // Group only adjacent rows so the leading double-feature stays first.
  for (let i = 0; i < issue.items.length; ) {
    const type = issue.items[i].type
    const rows = []
    while (i < issue.items.length && issue.items[i].type === type) rows.push(issue.items[i++])
    const label = type === '动态线索' ? '动态线索（仅见公开索引）' : type
    html.push('<p><strong>' + escape(label) + '</strong></p><ul>')
    for (const t of rows) {
      const link = '<a href="' + escape(t.url) + '">' + escape(source(t.url)) + '原帖</a>'
      html.push('<li>' + escape(t.text) + ' ' + link + '</li>')
    }
    html.push('</ul>')
  }
  html.push('<p><a href="' + escape(issue.url) + '">打开这期小报</a></p>')
  return html.join('')
}

function rss(key, issues) {
  const name = series[key].title
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '<channel>',
    '<title>春至 · 纯稚' + name + '</title>',
    '<link>' + escape(siteUrl) + '</link>',
    '<atom:link href="' + escape(dataBase + key + '.xml') + '" rel="self" type="application/rss+xml" />',
    '<description>白小纯和青稚的公开动态、节目回看和同担创作。按北京时间的发帖或编辑日期整理，有内容才出刊。</description>',
    '<language>zh-CN</language>',
  ]
  if (issues.length)
    xml.push('<lastBuildDate>' + new Date(issues[0].published).toUTCString() + '</lastBuildDate>')
  for (const issue of issues) {
    const url = escape(issue.url)
    const guid = escape(legacyReportGuid(series[key].period, issue.start))
    xml.push(
      '<item>',
      '<title>' + escape(issue.title) + '</title>',
      '<link>' + url + '</link>',
      '<guid isPermaLink="true">' + guid + '</guid>',
      '<pubDate>' + new Date(issue.published).toUTCString() + '</pubDate>',
      '<description>' + escape(description(issue)) + '</description>',
      '</item>',
    )
  }
  return [...xml, '</channel>', '</rss>', ''].join('\n')
}

/** Returns exactly four UTF-8 file bodies. No build timestamps or moving labels. */
export function renderIssues(feed, now = Date.now()) {
  const directory = makeIssues(feed, now)
  return {
    'daily.xml': rss('daily', directory.daily),
    'weekly.xml': rss('weekly', directory.weekly),
    'monthly.xml': rss('monthly', directory.monthly),
    'issues.json': JSON.stringify(directory) + '\n',
  }
}

async function writeIfChanged(file, body) {
  try {
    if ((await readFile(file, 'utf8')) === body) return
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp, body, { flag: 'wx' })
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

async function main(args) {
  const { values } = parseArgs({
    args,
    strict: true,
    allowPositionals: false,
    options: { file: { type: 'string' }, out: { type: 'string' }, now: { type: 'string' } },
  })
  if (!values.file || !values.out)
    throw Error('用法 node issues.mjs --file feed.json --out ./out [--now 2026-12-17T06:10+08:00]')
  const feed = validate(JSON.parse(await readFile(values.file, 'utf8')))
  const files = renderIssues(feed, values.now ?? Date.now())
  await mkdir(values.out, { recursive: true })
  for (const [name, body] of Object.entries(files)) await writeIfChanged(join(values.out, name), body)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })

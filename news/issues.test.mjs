import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeIssues, renderIssues } from './issues.mjs'
import { deriveAll } from './derive-data.mjs'
import { dataBase, home, legacyReportGuid, reportUrl, siteUrl, validate } from './core.js'

const checked = '2025-02-18T10:00+08:00'
const now = '2025-02-18T11:10+08:00'
const post = (n, date, time = '12:00') => ({
  url: 'https://www.douyin.com/video/' + (1000000000000000 + n),
  label: '这条原帖的编号为' + n,
  at: date + 'T' + time + '+08:00',
  basis: '原帖',
})
const story = (n, links, opts = {}) => ({
  id: 'paper-test-' + n,
  rev: 1,
  updated: checked,
  category: '动态',
  title: '第' + n + '条公开动态',
  note: '这是刊物测试用的内容。',
  pick: false,
  links,
  ...opts,
})
const doc = (items = []) => ({
  schema: 1,
  checked,
  sources: { 抖音: '公开索引', 豆瓣: '暂时受限', 小红书: '未检出' },
  items,
  removed: [],
})
const dates = (rows) => rows.map((i) => i.start)
const urlFor = (period, start) => reportUrl(period, start)

test('跨年周按周一归档，今日、本周、本月还没结束，不提前刊发', () => {
  const feed = doc([
    story(1, [post(1, '2024-12-30')]),
    story(2, [post(2, '2025-01-05')]),
    story(3, [post(3, '2025-01-06')]),
    story(4, [post(4, '2025-02-17')]),
    story(5, [post(5, '2025-02-18', '00:05')]),
  ])
  const d = makeIssues(validate(feed), now)
  assert.deepEqual(dates(d.daily), ['2025-02-17', '2025-01-06', '2025-01-05', '2024-12-30'])
  assert.deepEqual(dates(d.weekly), ['2025-01-06', '2024-12-30'])
  assert.deepEqual(dates(d.monthly), ['2025-01-01', '2024-12-01'])
  const w = d.weekly[1]
  assert.equal(w.end, '2025-01-05')
  assert.equal(w.published, '2025-01-05T23:59:59+08:00')
  assert.equal(w.url, urlFor('week', '2024-12-30'))
  assert.equal(w.topics, 2)
  assert.equal(w.posts, 2)
  assert.match(w.title, /2024.*2025/)
  assert.equal(d.monthly[1].url, urlFor('month', '2024-12-01'))
})

test('北京时间零点才开放前一期。跨闰日、UTC 输入与最后一毫秒', () => {
  const feed = doc([story(1, [post(1, '2024-02-29', '23:59')])])
  const before = makeIssues(feed, '2024-02-29T23:59:59.999+08:00')
  assert.equal(before.daily.length + before.monthly.length, 0)
  const after = makeIssues(feed, '2024-02-29T16:00:00Z')
  assert.equal(after.monthly[0].end, '2024-02-29')
  assert.equal(after.daily[0].published, '2024-02-29T23:59:59+08:00')
  assert.equal(after.weekly.length, 0)
  assert.deepEqual(after, makeIssues(feed, Date.parse('2024-03-01T00:00+08:00')))
  assert.throws(() => makeIssues(feed, '2024-02-30T16:00Z'))
  assert.throws(() => makeIssues(feed, '2024-02-29'))
})

test('按原帖逐条切分，不把另一天的标题、导语或链接带入本期', () => {
  const a = post(1, '2025-01-01')
  const b = post(2, '2025-01-02')
  const feed = doc([
    story(1, [a, b], {
      id: 'positions',
      category: '新糖',
      title: '同一话题两天的合并标题',
      note: '只应出现在完整视图。',
    }),
  ])
  const result = makeIssues(feed, now)
  assert.equal(result.daily[1].items[0].url, a.url)
  assert.equal(result.daily[1].items[0].text, a.label)
  assert.equal(result.daily[0].items[0].url, b.url)
  assert.doesNotMatch(JSON.stringify(result.daily), /合并标题|完整视图/)
  assert.equal(result.weekly[0].topics, 1)
  assert.equal(result.weekly[0].posts, 2)
})

test('公开动态、仅有索引的线索和回看不混在一起。标题和正文都不泄露赛果', () => {
  const date = '2025-01-06'
  const feed = doc([
    story(1, [post(1, date)], { category: '二创', id: 'picturebook' }),
    story(2, [post(2, date)]),
    story(3, [{ ...post(3, date), basis: '索引' }]),
    story(4, [post(4, date)], { title: '甲队赢了，6 比 0', note: '他拿了冠军。' }),
  ])
  const report = makeIssues(feed, now).weekly[0]
  const groups = report.items.map((t) => t.type)
  assert.equal(groups[0], '二创')
  assert.deepEqual(new Set(groups), new Set(['公开动态', '动态线索', '二创', '赛场回看']))
  const files = renderIssues(feed, now)
  assert.match(files['weekly.xml'], /仅见公开索引/)
  assert.match(files['weekly.xml'], /里面可能有赛果/)
  for (const contents of Object.values(files)) assert.doesNotMatch(contents, /6 比 0|冠军|甲队赢了/)
})

test('RSS 使用正式页面链接与锁定历史 GUID，描述中的 HTML 与 XML 分别编码', () => {
  const original = post(5, '2025-02-02')
  const feed = doc([story(5, [original], { title: 'A & B 的 “&lt;script&gt;” 和 "引号" 🐇' })])
  const files = renderIssues(validate(feed), now)
  const xml = files['daily.xml']
  const canonicalEncoded = siteUrl + 'reports/?report=day&amp;date=2025-02-02'
  const guidEncoded = legacyReportGuid('day', '2025-02-02').replaceAll('&', '&amp;')
  assert.ok(xml.includes('<link>' + siteUrl + '</link>'))
  assert.ok(xml.includes('<atom:link href="' + dataBase + 'daily.xml" rel="self" type="application/rss+xml" />'))
  assert.ok(xml.includes('<guid isPermaLink="true">' + guidEncoded + '</guid>'))
  assert.ok(xml.includes('<link>' + canonicalEncoded + '</link>'))
  assert.ok(xml.includes('<pubDate>Sun, 02 Feb 2025 15:59:59 GMT</pubDate>'))
  assert.ok(xml.includes('A &amp;amp; B'))
  assert.ok(xml.includes('&amp;amp;lt;script&amp;amp;gt;'))
  assert.ok(xml.includes('🐇'))
  assert.ok(xml.includes('href=&quot;' + original.url + '&quot;'))
  assert.ok(xml.includes('href=&quot;' + siteUrl + 'reports/?report=day&amp;amp;date=2025-02-02&quot;'))
  assert.doesNotMatch(xml, /<script|<a href=|<li>/)
  assert.deepEqual(JSON.parse(files['issues.json']), makeIssues(feed, now))
  const bad = structuredClone(feed)
  bad.items[0].links[0].url = 'javascript:alert(1)'
  assert.throws(() => renderIssues(bad, now), /原帖链接/)
})

test('补录和修订不改刊期身份与发布时间。仅核对变化时输出逐字节相同', () => {
  const feed = doc([story(1, [post(1, '2024-12-18')])])
  const initial = renderIssues(feed, '2024-12-31T12:00+08:00')
  const after = renderIssues({ ...feed, checked: '2025-02-18T10:01+08:00' }, now)
  // This December issue was still open in the first build. Only its monthly feed changes.
  assert.equal(initial['daily.xml'], after['daily.xml'])
  assert.equal(initial['weekly.xml'], after['weekly.xml'])
  assert.notEqual(initial['monthly.xml'], after['monthly.xml'])
  const revision = structuredClone(feed)
  revision.checked = '2025-02-18T10:01+08:00'
  revision.items[0].rev = 2
  revision.items[0].updated = revision.checked
  assert.deepEqual(renderIssues(revision, '2025-03-10T12:00+08:00'), after)
  revision.items.push(story(2, [post(2, '2024-12-18')]))
  const expanded = renderIssues(revision, now)
  for (const key of ['daily.xml', 'weekly.xml', 'monthly.xml']) {
    const tags = (xml) => xml.match(/<(?:guid|pubDate|lastBuildDate)[^>]*>[^<]+/g)
    assert.deepEqual(tags(expanded[key]), tags(after[key]))
  }
  assert.equal(JSON.parse(expanded['issues.json']).daily[0].posts, 2)
  assert.equal(makeIssues({ ...feed, items: [] }, now).daily.length, 0)
})

test('只保留有内容的最近 30 天、12 周、12 月。空订阅不会造一条占位消息', () => {
  const old = Array.from({ length: 44 }, (_, i) => {
    const date = new Date(Date.UTC(2020, i, 15)).toISOString().slice(0, 10)
    return story(i, [post(i, date)])
  })
  const feed = doc(old)
  const data = makeIssues(feed, now)
  assert.equal(data.daily.length, 30)
  assert.equal(data.weekly.length, 12)
  assert.equal(data.monthly.length, 12)
  for (const group of [data.daily, data.weekly, data.monthly]) {
    assert.deepEqual(dates(group), dates(group).sort().reverse())
    assert.equal(new Set(dates(group)).size, group.length)
  }
  assert.deepEqual(renderIssues(feed, now), renderIssues(doc([...old].reverse()), now))
  const empty = renderIssues(doc(), now)
  assert.deepEqual(JSON.parse(empty['issues.json']), { schema: 1, daily: [], weekly: [], monthly: [] })
  for (const k of ['daily.xml', 'weekly.xml', 'monthly.xml'])
    assert.doesNotMatch(empty[k], /<item>|<lastBuildDate>/)
})

test('CLI 只写四个文件。相同内容不改文件时间，错误输入不覆盖上次成功结果', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'issues-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'feed.json')
  const out = join(root, 'out')
  const run = (when) =>
    execFileSync(process.execPath, ['issues.mjs', '--file', file, '--out', out, '--now', when], {
      cwd: new URL('./', import.meta.url),
      stdio: 'pipe',
    })
  const feed = doc([story(1, [post(1, '2025-01-10')])])
  await writeFile(file, JSON.stringify(feed))
  run(now)
  const files = renderIssues(feed, now)
  assert.deepEqual((await readdir(out)).sort(), Object.keys(files).sort())
  for (const [k, v] of Object.entries(files)) {
    const name = join(out, k)
    assert.equal(await readFile(name, 'utf8'), v)
    await utimes(name, 1000, 1000)
  }
  run('2025-02-19T00:00+08:00')
  for (const key of Object.keys(files)) assert.equal((await stat(join(out, key))).mtimeMs, 1000000)
  await writeFile(file, '{}')
  assert.throws(() => run(now))
  for (const [k, v] of Object.entries(files)) assert.equal(await readFile(join(out, k), 'utf8'), v)
})


test('订阅读者先看双人剪辑。跨日的同一话题只介绍本日那一支', () => {
  const feed = doc([
    story(1, [
      { ...post(1, '2025-01-01'), url: 'https://www.douyin.com/video/7719134142819356649', label: '找藏在歌里的名字' },
      { ...post(2, '2025-01-02'), url: 'https://www.douyin.com/video/7719643796125124708', label: '看细节剪辑' },
    ], { id: 'detail-company', category: '二创' }),
    story(3, [post(3, '2025-01-02', '15:00')], { title: '单人公开动态' }),
  ])
  const [newer, older] = makeIssues(feed, now).daily
  assert.match(newer.items[0].text, /互相照应/)
  assert.doesNotMatch(JSON.stringify(newer), /歌词|7719134142819356649/)
  assert.match(older.items[0].text, /歌词/)
  assert.doesNotMatch(JSON.stringify(older), /互相照应|7719643796125124708/)
  const rss = renderIssues(feed, now)['daily.xml']
  assert.ok(rss.indexOf('互相照应') >= 0 && rss.indexOf('互相照应') < rss.indexOf('单人公开动态'))
})

test('derive-data.mjs 锚定已有刊期与核对时间，不因时钟或旧 checked 丢失已同步日报且锁定 GUID', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'derive-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const feed = doc([story(1, [post(1, '2025-02-17')])])
  // Simulate feed.checked earlier than the closed 2025-02-17 daily issue already synced to issues.json
  const earlierFeed = { ...feed, checked: '2025-02-17T22:00+08:00', items: [{ ...feed.items[0], updated: '2025-02-17T22:00+08:00' }] }
  await writeFile(join(root, 'feed.json'), JSON.stringify(earlierFeed))
  const synced = renderIssues(earlierFeed, '2025-02-18T01:00+08:00')
  for (const [k, v] of Object.entries(synced)) await writeFile(join(root, k), v)
  const checkRes = await deriveAll({ dir: root, targets: ['rss', 'issues'], write: true })
  assert.ok(checkRes.unchanged.includes('news/issues.json'))
  assert.ok(checkRes.unchanged.includes('news/daily.xml'))
  assert.equal(JSON.parse(await readFile(join(root, 'issues.json'), 'utf8')).daily[0].start, '2025-02-17')
  // Second run is strictly idempotent
  const second = await deriveAll({ dir: root, targets: ['rss', 'issues'], write: false })
  assert.deepEqual(second.changed, [])
  // Passing an older explicit --now that would drop 2025-02-17 must be rejected
  await assert.rejects(() => deriveAll({ dir: root, targets: ['issues'], now: '2025-02-17T18:00+08:00', write: false }), /减少|丢失/)
})

test('derive-data.mjs 允许 RSS 满 40 条正常滚动，仍拦截未满缩减、非尾部删除与换 ID', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'derive-rss-roll-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const makeItems = (count, startIdx = 1) =>
    Array.from({ length: count }, (_, idx) => {
      const n = startIdx + idx
      const date = new Date(Date.UTC(2025, 0, 1) + n * 86400000).toISOString().slice(0, 10)
      return story(n, [post(n, date, '12:00')])
    })
  const base40 = doc(makeItems(40, 1))
  base40.checked = '2025-03-01T12:00+08:00'
  await writeFile(join(root, 'feed.json'), JSON.stringify(base40))
  const first = await deriveAll({ dir: root, targets: ['rss'], write: true })
  assert.deepEqual(first.changed, ['news/rss.xml'])
  // Idempotent second run
  assert.deepEqual((await deriveAll({ dir: root, targets: ['rss'], write: false })).changed, [])

  // Normal rolling: adding 2 newer topics evicts the 2 oldest tail items (t1, t2) while keeping cap 40
  const rolled = doc(makeItems(42, 1))
  rolled.checked = '2025-03-05T12:00+08:00'
  await writeFile(join(root, 'feed.json'), JSON.stringify(rolled))
  const rollRes = await deriveAll({ dir: root, targets: ['rss'], write: true })
  assert.deepEqual(rollRes.changed, ['news/rss.xml'])
  const rolledXml = await readFile(join(root, 'rss.xml'), 'utf8')
  assert.ok(rolledXml.includes('https://ppdbxdawj.github.io/chunzhi/news/?id=paper-test-42'))
  assert.ok(!rolledXml.includes('https://ppdbxdawj.github.io/chunzhi/news/?id=paper-test-1<'))

  // Regression guard 1: renaming a middle topic ID (paper-test-25 -> paper-test-25renamed) must be rejected
  const renamedMid = structuredClone(rolled)
  renamedMid.items.find((x) => x.id === 'paper-test-25').id = 'paper-test-25renamed'
  await writeFile(join(root, 'feed.json'), JSON.stringify(renamedMid))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['rss'], write: false }), /非尾部滚动|换 ID|缺失/)

  // Regression guard 2: renaming the oldest tail topic in-place (same pubDate, no newer item) must be rejected
  const renamedTail = structuredClone(rolled)
  renamedTail.items.find((x) => x.id === 'paper-test-3').id = 'paper-test-3renamed'
  await writeFile(join(root, 'feed.json'), JSON.stringify(renamedTail))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['rss'], write: false }), /无足够更新条目|缺失/)

  // Regression guard 3: shrinking below 40 must be rejected
  const shrunk = doc(makeItems(38, 5))
  shrunk.checked = '2025-03-06T12:00+08:00'
  await writeFile(join(root, 'feed.json'), JSON.stringify(shrunk))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['rss'], write: false }), /数量意外减少/)
})

test('derive-data.mjs 允许日/周/月报满 30/12/12 期正常滚动，仍拦截回退丢最新期与删中间期', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'derive-issues-roll-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  // Build 40 distinct months/weeks/days (15th of each month from 2021-01 to 2024-04) so daily=30, weekly=12, monthly=12 are all at cap
  const baseChecked = '2024-05-02T01:00+08:00'
  const items40 = Array.from({ length: 40 }, (_, i) => {
    const date = new Date(Date.UTC(2021, i, 15)).toISOString().slice(0, 10)
    return story(i + 1, [post(i + 1, date, '12:00')], { updated: baseChecked })
  })
  const baseFeed = { ...doc(items40), checked: baseChecked }
  await writeFile(join(root, 'feed.json'), JSON.stringify(baseFeed))
  await deriveAll({ dir: root, targets: ['issues'], write: true })
  const snap1 = JSON.parse(await readFile(join(root, 'issues.json'), 'utf8'))
  assert.equal(snap1.daily.length, 30)
  assert.equal(snap1.weekly.length, 12)
  assert.equal(snap1.monthly.length, 12)
  assert.deepEqual((await deriveAll({ dir: root, targets: ['issues'], write: false })).changed, [])

  // Normal rolling: add 2024-05-15 post and advance checked past 2024-06-01 -> all 3 series roll forward by 1
  const nextChecked = '2024-06-02T01:00+08:00'
  const items41 = [...items40, story(41, [post(41, '2024-05-15', '12:00')], { updated: nextChecked })]
  const nextFeed = { ...doc(items41), checked: nextChecked }
  await writeFile(join(root, 'feed.json'), JSON.stringify(nextFeed))
  const rollRes = await deriveAll({ dir: root, targets: ['issues'], write: true })
  assert.equal(rollRes.changed.length, 4)
  const snap2 = JSON.parse(await readFile(join(root, 'issues.json'), 'utf8'))
  assert.equal(snap2.daily[0].start, '2024-05-15')
  assert.equal(snap2.monthly[0].start, '2024-05-01')
  assert.equal(snap2.daily.length, 30)
  assert.equal(snap2.weekly.length, 12)
  assert.equal(snap2.monthly.length, 12)

  // Regression guard 1: older --now dropping newest closed issue (2024-05-15) while oldest re-enters (still len 30!) must be rejected
  await assert.rejects(
    () => deriveAll({ dir: root, targets: ['issues'], now: '2024-05-15T18:00+08:00', write: false }),
    /非尾部滚动丢失既有刊期/,
  )

  // Regression guard 2: deleting a middle issue (2024-01-15) even though older day backfills cap to 30 must be rejected
  const missingMid = { ...doc(items41.filter((x) => !x.links[0].at.startsWith('2024-01-15'))), checked: nextChecked }
  await writeFile(join(root, 'feed.json'), JSON.stringify(missingMid))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['issues'], write: false }), /非尾部滚动丢失既有刊期/)
})

test('derive-data.mjs 允许日历新增与既有 UID 升版前进，仍拦截 SEQUENCE/DTSTAMP 回退与 UID 换 ID', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'derive-cal-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const baseEvents = {
    schema: 1,
    checked: '2025-02-10T10:00+08:00',
    items: [
      {
        id: 'meet-a',
        kind: '活动',
        who: 'both',
        tag: '名单已公布',
        place: '上海',
        title: '线下见面会',
        body: '公开官宣场次。',
        hint: '等具体时间表',
        refs: [['官博公告', 'https://www.sina.cn/news/detail/5376426396354766.html']],
        export: true,
        date: '2025-03-01',
        time: '14:00',
        rev: 1,
        stage: 'lineup',
        relation: '同一活动',
        updated: '2025-02-10T10:00+08:00',
      },
    ],
  }
  await writeFile(join(root, 'events.json'), JSON.stringify(baseEvents))
  const first = await deriveAll({ dir: root, targets: ['calendar'], write: true })
  assert.deepEqual(first.changed, ['news/calendar.ics'])
  assert.deepEqual((await deriveAll({ dir: root, targets: ['calendar'], write: false })).changed, [])

  // Normal revision + new event: rev 1 -> 2 (SEQUENCE 0 -> 1), updated moves forward, plus new event meet-b
  const revised = structuredClone(baseEvents)
  revised.checked = '2025-02-12T10:00+08:00'
  revised.items[0].rev = 2
  revised.items[0].place = '上海梅奔'
  revised.items[0].updated = '2025-02-12T10:00+08:00'
  revised.items.push({
    ...structuredClone(baseEvents.items[0]),
    id: 'meet-b',
    title: '第二场活动',
    date: '2025-03-10',
    rev: 1,
    updated: '2025-02-12T10:00+08:00',
  })
  await writeFile(join(root, 'events.json'), JSON.stringify(revised))
  const revRes = await deriveAll({ dir: root, targets: ['calendar'], write: true })
  assert.deepEqual(revRes.changed, ['news/calendar.ics'])
  const ics = await readFile(join(root, 'calendar.ics'), 'utf8')
  assert.match(ics, /UID:meet-a@chunzhi\.ppdbxdawj\.github\.io[\s\S]*SEQUENCE:1/)
  assert.match(ics, /UID:meet-b@chunzhi\.ppdbxdawj\.github\.io/)

  // Regression guard 1: SEQUENCE rollback (rev 2 -> 1) must be rejected
  const seqBack = structuredClone(revised)
  seqBack.items[0].rev = 1
  await writeFile(join(root, 'events.json'), JSON.stringify(seqBack))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['calendar'], write: false }), /SEQUENCE 回退/)

  // Regression guard 2: DTSTAMP rollback (updated earlier) must be rejected
  const tsBack = structuredClone(revised)
  tsBack.items[0].updated = '2025-02-11T10:00+08:00'
  await writeFile(join(root, 'events.json'), JSON.stringify(tsBack))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['calendar'], write: false }), /DTSTAMP 回退/)

  // Regression guard 3: renaming UID (meet-b -> meet-c) must be rejected
  const renamed = structuredClone(revised)
  renamed.items[1].id = 'meet-c'
  await writeFile(join(root, 'events.json'), JSON.stringify(renamed))
  await assert.rejects(() => deriveAll({ dir: root, targets: ['calendar'], write: false }), /UID 丢失或换 ID/)
})

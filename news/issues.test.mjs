import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeIssues, renderIssues } from './issues.mjs'
import { home, validate } from './core.js'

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
const urlFor = (period, start) => home + '?report=' + period + '&date=' + start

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

test('RSS 使用稳定的站内链接、刊号与原帖地址，描述中的 HTML 与 XML 分别编码', () => {
  const original = post(5, '2025-02-02')
  const feed = doc([story(5, [original], { title: 'A & B 的 “&lt;script&gt;” 和 "引号" 🐇' })])
  const files = renderIssues(validate(feed), now)
  const xml = files['daily.xml']
  const encoded = home + '?report=day&amp;date=2025-02-02'
  assert.ok(xml.includes('<guid isPermaLink="true">' + encoded + '</guid>'))
  assert.ok(xml.includes('<link>' + encoded + '</link>'))
  assert.ok(xml.includes('<pubDate>Sun, 02 Feb 2025 15:59:59 GMT</pubDate>'))
  assert.ok(xml.includes('A &amp;amp; B'))
  assert.ok(xml.includes('&amp;amp;lt;script&amp;amp;gt;'))
  assert.ok(xml.includes('🐇'))
  assert.ok(xml.includes('href=&quot;' + original.url + '&quot;'))
  assert.ok(xml.includes('href=&quot;' + home + '?report=day&amp;amp;date=2025-02-02&quot;'))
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

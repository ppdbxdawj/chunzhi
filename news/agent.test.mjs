import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answer } from './agent.mjs'
import { validate, day } from './core.js'
import { periodWindow, inWindow, selectStories, summarize } from './period.js'

const now = Date.parse('2025-12-16T16:05:00Z')
const marker = '2025-12-17T00:05+08:00'
const src = { 抖音: '公开索引', 豆瓣: '原帖可读', 小红书: '暂时受限' }
const clip = (index, at, platform = '抖音') => ({
  url:
    platform === '豆瓣'
      ? 'https://www.douban.com/group/topic/123450' + index + '/'
      : 'https://www.douyin.com/video/1234567890123456' + index,
  at: at + '+08:00',
  label: '公开资料 ' + index,
  basis: platform === '豆瓣' ? '原帖' : '索引',
})
const record = (id, category, links, extra = {}) => ({
  id,
  category,
  title: id,
  note: '节目片段',
  links,
  rev: 1,
  updated: marker,
  pick: true,
  ...extra,
})
const feed = validate({
  schema: 1,
  checked: marker,
  sources: src,
  items: [
    record('picturebook', '二创', [clip(1, '2025-12-17T00:05'), clip(2, '2025-12-16T00:01', '豆瓣')], {
      title: '兔子和刺猬',
      rev: 2,
    }),
    record('team-mic', '补课', [clip(3, '2025-12-16T12:10', '豆瓣'), clip(4, '2025-12-16T12:30')], {
      title: '天霸麦霸',
    }),
    record('positions', '新糖', [clip(5, '2025-12-16T09:00'), clip(6, '2025-12-16T10:00')], {
      title: '彩排站位',
    }),
    record('boundary', '动态', [clip(7, '2025-12-16T00:05')]),
    record('older', '补课', [clip(8, '2025-11-25T15:30')], { updated: '2025-12-01T13:00+08:00' }),
  ],
  removed: [{ id: 'retired', updated: marker, rev: 3 }],
})
const call = (name, args = {}, time = now) => answer({ feed, via: 'file' }, 'chunzhi_' + name, args, time)
const ids = (rows) => rows.items.map((t) => t.id)

test('北京日历覆盖跨年周、跨月、闰年与 UTC 日期边界', () => {
  assert.equal(day(now), '2025-12-17')
  assert.deepEqual(periodWindow({ period: 'week', date: '2027-01-01' }), {
    from: '2026-12-28T00:00:00.000+08:00',
    to: '2027-01-03T23:59:59.999+08:00',
  })
  assert.equal(periodWindow({ period: 'month', date: '2028-02-14' }).to, '2028-02-29T23:59:59.999+08:00')
  assert.equal(periodWindow({ period: 'month', date: '2027-02-14' }).to, '2027-02-28T23:59:59.999+08:00')
  assert.equal(periodWindow({ period: 'month', date: '2027-12-31' }).to, '2027-12-31T23:59:59.999+08:00')
  assert.equal(periodWindow({ period: 'week', date: '2026-12-20' }).from, '2026-12-14T00:00:00.000+08:00')
  assert.deepEqual(ids(call('report')), ['picturebook'])
})
test('原帖先筛后排。同题跨平台共存，日榜按命中的链接重新排序', () => {
  const result = call('digest', { date: '2025-12-16' })
  assert.deepEqual(ids(result), ['team-mic', 'positions', 'boundary', 'picturebook'])
  const last = result.items.at(-1)
  assert.deepEqual(last.links, [feed.items[0].links[1]])
  assert.equal(last.posted, '2025-12-16T00:01+08:00')
  assert.deepEqual(ids(call('digest', { platform: '豆瓣', date: '2025-12-17' })), [])
  assert.equal(call('digest', { platform: '豆瓣' }).items[0].posted, '2025-12-16T12:10+08:00')
  assert.equal(feed.items[1].links[0].at, '2025-12-16T12:10+08:00')
  assert.deepEqual(ids(call('digest', { date: '2025-12-16', multi: true })), ['team-mic', 'positions'])
  assert.deepEqual(ids(call('digest', { platform: '豆瓣', multi: true })), [])
})
test('严格的近 24 小时窗口与指定时间上下界', () => {
  const window = periodWindow({ period: '24h' }, now)
  assert.equal(inWindow(feed.items[3].links[0], window), false)
  assert.equal(inWindow(feed.items[0].links[0], window), true)
  assert.deepEqual(ids(call('report', { period: '24h' })), ['picturebook', 'team-mic', 'positions'])
  assert.equal(call('report', { period: '24h' }).summary.links, 5)
  assert.deepEqual(ids(call('digest', { from: '2025-12-16T01:00Z', to: '2025-12-16T10:00+08:00' })), [
    'positions',
  ])
  assert.equal(
    call('digest', { from: '2025-12-16T01:00Z', to: '2025-12-16T10:00+08:00' }).items[0].links.length,
    2,
  )
  assert.equal(call('digest', { from: '2025-12-16', to: '2025-12-16' }).items.length, 4)
})
test('按站内时间找补录，与按原帖回顾分开', () => {
  assert.deepEqual(ids(call('digest', { date: '2025-12-17', platform: '豆瓣' })), [])
  assert.deepEqual(ids(call('digest', { after: '2025-12-16T16:00:00Z', platform: '豆瓣' })), [
    'team-mic',
    'picturebook',
  ])
  assert.deepEqual(ids(call('digest', { after: marker })), [])
})
test('专题清单与详情保留阅读顺序和撤回状态', () => {
  const books = call('collections').collections
  assert.equal(books.length, 4)
  assert.deepEqual(books.find((b) => b.slug === 'bunny').ids, ['picturebook'])
  assert.equal(books.find((b) => b.slug === 'bunny').permalink, 'https://ppdbxdawj.github.io/chunzhi/?book=bunny')
  assert.deepEqual(ids(call('digest', { book: 'tianba' })), ['team-mic'])
  assert.deepEqual(ids(call('digest', { book: 'scenes' })), ['positions'])
  assert.deepEqual(ids(call('digest', { book: 'bunny' })), ['picturebook'])
  const url = call('item', { id: 'picturebook' }).items[0].permalink
  assert.equal(url, 'https://ppdbxdawj.github.io/chunzhi/?id=picturebook')
  assert.equal(call('item', { id: url }).items[0].links.length, 2)
  // Legacy /news/?id=... links remain accepted for backward compatibility
  assert.equal(
    call('item', { id: 'https://ppdbxdawj.github.io/chunzhi/news/?id=picturebook' }).items[0].links.length,
    2,
  )
  assert.equal(call('item', { id: 'retired' }).state, 'removed')
  assert.equal(call('item', { id: 'missing' }).state, 'unknown')
  assert.throws(() => call('item', { id: 'https://example.com/?id=positions' }))
  assert.throws(() => call('item', { id: 'https://user@ppdbxdawj.github.io/chunzhi/?id=positions' }))
})
test('日报汇总对全部命中计数，翻页不重不漏', () => {
  const first = call('report', { period: 'month', limit: 2 })
  assert.deepEqual(first.summary, {
    topics: 4,
    links: 7,
    byPlatform: { 抖音: 5, 豆瓣: 2, 小红书: 0 },
    byCategory: { 新糖: 1, 二创: 1, 补课: 1, 动态: 1 },
    multi: 3,
  })
  assert.equal(first.nextOffset, 2)
  const next = call('report', { period: 'month', limit: 2, offset: first.nextOffset })
  assert.equal(next.nextOffset, null)
  assert.deepEqual([...ids(first), ...ids(next)], ids(call('digest', { period: 'month' })))
  assert.equal(call('report', { period: 'day', date: '2025-12-18' }).summary.links, 0)
  assert.equal(summarize(selectStories(feed, { ids: ['positions'] })).links, 2)
})
test('可区分平台覆盖、核对时间与最近发帖时间', () => {
  const info = call('status')
  assert.equal(info.latestPosted, marker)
  assert.equal(info.coverage.find((x) => x.platform === '小红书').latestPosted, null)
  assert.equal(info.sources.小红书, '暂时受限')
  assert.equal(info.summary.topics, 5)
  assert.equal(info.stale, false)
  assert.equal(call('status', {}, now + 13 * 3600000).stale, true)
})
test('自然语言的日期和平台范围只返回匹配链接', () => {
  for (const question of ['12月16日', '12.16', '昨天', '昨晚', '昨日', '2025-12-16']) {
    const r = call('ask', { question })
    assert.deepEqual(ids(r), ['team-mic', 'positions', 'boundary', 'picturebook'], question)
    assert.equal(r.window.from, '2025-12-16T00:00:00.000+08:00')
    assert.ok(r.items.every((t) => t.links.every((l) => l.at.startsWith('2025-12-16'))))
  }
  assert.deepEqual(ids(call('ask', { question: '昨天的豆瓣帖子' })), ['team-mic', 'picturebook'])
  assert.deepEqual(ids(call('ask', { question: '本周有哪些新糖？' })), ['positions'])
  assert.deepEqual(ids(call('ask', { question: '上个月的补课' })), ['older'])
  assert.deepEqual(ids(call('ask', { question: '过去 24 小时有什么新糖？' })), ['positions'])
  assert.equal(call('ask', { question: '今天的兔子' }).items[0].links.length, 1)
  assert.equal(call('ask', { question: '昨天的豆瓣帖子' }).items[0].links.length, 1)
})
test('错误日期、相互矛盾的选项、不合法游标全部拒绝', () => {
  for (const args of [
    { date: '2026-02-30' },
    { date: '2026-13-01' },
    { date: '2026-04-31' },
    { date: '2026-02-29' },
    { from: '2025-12-17T15:00' },
    { from: '2025-12-17', to: '2025-12-16' },
    { after: '2025-12-17T24:61Z' },
    { after: '2026-02-29T00:00Z' },
    { period: '24h', date: '2025-12-01' },
    { period: 'day', from: '2025-12-01' },
    { offset: -1 },
    { limit: 0 },
    { book: 'unknown' },
    { ids: ['secret'] },
  ])
    assert.throws(() => call('digest', args))
  for (const seen of [{ positions: 0 }, { positions: 1.5 }, [], null])
    assert.throws(() => call('updates', { seen }))
  assert.throws(() => call('updates', { seen: {}, offset: 2 }))
})
test('增量成功后只合并本批。先通知撤回，失败重试同一批，下一轮可见修订', () => {
  const seen = { picturebook: 1, retired: 2 }
  const first = call('updates', { seen, limit: 1, category: '二创' })
  assert.equal(first.pending, 2)
  assert.equal(first.hasMore, true)
  assert.deepEqual(first.batchVersions, { retired: 3 })
  assert.deepEqual(call('updates', { seen, limit: 1, category: '二创' }), first)
  Object.assign(seen, first.batchVersions)
  const second = call('updates', { seen, limit: 1, category: '二创' })
  assert.deepEqual(ids(second), ['picturebook'])
  assert.equal(second.hasMore, false)
  Object.assign(seen, second.batchVersions)
  assert.equal(call('updates', { seen, category: '二创' }).pending, 0)
  assert.equal(call('updates', { seen }).pending, 4)
})
test('命令行保留筛选、批次与已读文件，失败不提前确认', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cz-agent-'))
  const file = join(dir, 'feed.json'),
    state = join(dir, 'seen.json')
  const cli = (...args) =>
    execFileSync(process.execPath, ['agent.mjs', '--file', file, '--json', ...args], {
      cwd: new URL('./', import.meta.url),
      encoding: 'utf8',
      stdio: 'pipe',
    })
  try {
    writeFileSync(file, JSON.stringify(feed))
    const read = (...args) => JSON.parse(cli('--state', state, ...args))
    assert.deepEqual(ids(read('--category', '新糖', '--limit', '1')), ['positions'])
    assert.deepEqual(ids(read('--date', '2025-12-17', '--limit', '1')), ['picturebook'])
    assert.deepEqual(ids(read('--today')), ids(call('updates', { seen: {}, date: day() })))
    assert.equal(existsSync(state), false)
    assert.throws(() => cli('--state', state, '--ack', 'positions@1,picturebook@1'))
    assert.equal(existsSync(state), false)
    cli('--state', state, '--ack', 'positions@1')
    assert.deepEqual(JSON.parse(readFileSync(state)), { positions: 1 })
    assert.equal(read('--category', '新糖').pending, 0)
    assert.equal(read('--limit', '1').pending, 4)
    assert.equal(JSON.parse(cli('--report', 'week', '--date', '2025-12-16')).summary.topics, 4)
    assert.equal(JSON.parse(cli('--id', 'retired')).state, 'removed')
    assert.equal(JSON.parse(cli('--status')).summary.links, 8)
    assert.equal(JSON.parse(cli('--collections')).collections.length, 4)
    assert.throws(() => cli('--state', state, '--offset', '2'))
    assert.throws(() => cli('--date', '2026-02-30'))
    assert.throws(() => cli('--state', state, '--ack', 'positions@1', '--pick'))
    assert.throws(() => cli('--state', state, '--ask', '彩排'))
    assert.throws(() => cli('--unexpected'))
    assert.throws(() => cli('--book', 'bunny', '--id', 'positions'))
    writeFileSync(state + '.lock', '')
    assert.throws(() => cli('--state', state, '--ack', 'picturebook@2'))
    assert.deepEqual(JSON.parse(readFileSync(state)), { positions: 1 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

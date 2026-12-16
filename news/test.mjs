import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { ask, changed, find, latest, validate, stamp } from './core.js'
import { extract, publish } from './collector.mjs'
import { readFeed, answer } from './agent.mjs'
const live = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url)))
const checked = '2026-12-16T12:30+08:00'
const one = {
  id: 'test-a',
  title: '小白和小刺',
  note: '先看看绘本，再看评论区。',
  category: '二创',
  pick: true,
  links: [
    {
      url: 'https://www.douyin.com/video/7719399976740146459',
      basis: '索引',
      label: '绘本',
      at: '2026-12-15T13:34+08:00',
    },
  ],
}
const two = {
  id: 'test-b',
  title: '两个视角',
  note: '彩排站位记录',
  category: '新糖',
  pick: true,
  links: [
    {
      url: 'https://www.douban.com/group/topic/507373772/',
      basis: '原帖',
      label: '测试甲',
      at: '2026-12-16T11:01+08:00',
    },
    {
      url: 'https://www.douyin.com/video/7717917116652859634',
      basis: '索引',
      label: '测试乙',
      at: '2026-12-11T13:40+08:00',
    },
  ],
}
const batch = {
  checked,
  sources: { 豆瓣: '原帖可读', 抖音: '公开索引', 小红书: '暂时受限' },
  stories: [one, two],
}
const f = publish(null, batch)
test('线上文件结构、顺序与无重复链接', () => {
  validate(live)
  assert.deepEqual(find(live), live.items)
  assert.ok(live.items.length > 0)
})
test('北京日期和跨日', () => {
  assert.equal(stamp('2026-12-15T16:30Z'), '2026-12-16T00:30+08:00')
  assert.equal(latest(f.items[0]), two.links[0].at)
  assert.equal(find(f, { platform: '抖音', date: '2026-12-16' }).length, 0)
})
test('重跑幂等，修订只产生一个新版本，旧结果不覆盖新快照', () => {
  assert.deepEqual(publish(f, batch), f)
  const next = publish(f, { ...batch, stories: [{ ...one, note: '补充' }] })
  assert.deepEqual(
    changed(next, { 'test-a': 1, 'test-b': 1 }).items.map((x) => [x.id, x.rev]),
    [['test-a', 2]],
  )
  assert.throws(() => publish(next, { ...batch, checked: '2026-12-15T10:00+08:00' }))
})
test('来源中断不清空记录', () => {
  assert.deepEqual(publish(f, { checked, sources: { ...f.sources, 豆瓣: '未完成' } }).items, f.items)
})
test('撤回只通知看过的人，不能复用旧 id', () => {
  const x = publish(f, { ...batch, stories: [], remove: [one.id] })
  assert.equal(changed(x).removed.length, 0)
  assert.equal(changed(x, { [one.id]: 1 }).removed[0].rev, 2)
  assert.equal(changed(x, { [one.id]: 2 }).removed.length, 0)
  assert.throws(() => publish(x, batch))
})
test('严格校验外链、时间、字段、文本与跨话题重复', () => {
  for (const url of [
    'javascript:alert(1)',
    one.links[0].url + '?a=1',
    'https://www.douyin.com.invalid/video/7719399976740146459',
  ]) {
    const v = structuredClone(f)
    v.items[1].links[0].url = url
    assert.throws(() => validate(v))
  }
  for (const extra of [
    { title: '<script>' },
    { updated: '2026-12-17T13:40+08:00' },
    { internal: 'x' },
    { id: 'test-b' },
    { links: two.links },
  ]) {
    const v = structuredClone(f)
    Object.assign(v.items[1], extra)
    assert.throws(() => validate(v))
  }
})
test('去掉搜索记录里的跟踪参数，排除回复时间、缺年和登录墙', () => {
  const a = '文案 (' + one.links[0].url + '?from=test)\n发布时间：2026-12-15 13:34'
  const b =
    '标题 (' +
    two.links[0].url +
    '?ref=123)\nContent type: text/html\nL35: # 标题\nL40: 2026-11-03 00:28:11 已编辑\n2026-12-14 01:34:22'
  const c = '资料 (https://www.rednote.com/zh/discovery/item/6b001def000000002a01e529)\n编辑于 11-20'
  assert.deepEqual(
    extract([a, b, c, a, c + ' website-login']).map((x) => [x.url, x.at]),
    [
      [one.links[0].url, one.links[0].at],
      [two.links[0].url, '2026-11-03T00:28+08:00'],
    ],
  )
  assert.equal(extract([c.replace('11-20', '2026-11-20 15:00')]).length, 1)
})
test('检索日期、口语、来源、长链接、未知问题', () => {
  for (const q of [
    '今天有哪些新帖？',
    '下班了，今天有什么新糖？',
    '今天更新了什么',
    '帮我找彩排的另一视角',
    '多个视角',
    '豆瓣',
    '彩排站位',
    two.links[0].url,
  ]) {
    assert.equal(ask(f, q, checked).items[0]?.id, two.id, q)
  }
  assert.equal(ask(f, '昨天的绘本', checked).items[0].id, one.id)
  assert.equal(ask(f, 'https://unknown.example', checked).items.length, 0)
  assert.equal(ask(f, '今年的诺贝尔奖', checked).items.length, 0)
})
test('MCP 方法和输入校验', () => {
  const ctx = { feed: f, via: 'file' }
  assert.equal(answer(ctx, 'chunzhi_digest', { limit: 1 }).items.length, 1)
  assert.equal(answer(ctx, 'chunzhi_updates', { seen: { 'test-b': 1 } }).count, 1)
  assert.equal(answer(ctx, 'chunzhi_ask', { question: '站位' }).items[0].id, two.id)
  for (const a of [{ limit: 1000 }, { q: [] }, { platform: 'no' }, { file: 'x' }, { after: 'bad' }])
    assert.throws(() => answer(ctx, 'chunzhi_digest', a))
})
test('线上读取失败切换固定源，两处都失败须报错', async () => {
  let n = 0
  const res = await readFeed(null, async () =>
    ++n === 1 ? new Response('not found', { status: 404 }) : new Response(JSON.stringify(f)),
  )
  assert.equal(res.feed.checked, f.checked)
  assert.equal(n, 2)
  await assert.rejects(() => readFeed(null, async () => new Response('error')))
})
test('只确认本次实际送达版本，失败不丢消息', () => {
  const dir = mkdtempSync(tmpdir() + '/chunzhi-')
  try {
    const cli = (...args) =>
      execFileSync(
        process.execPath,
        ['agent.mjs', '--file', 'feed.json', '--state', dir + '/seen.json', '--json', ...args],
        { cwd: new URL('./', import.meta.url), encoding: 'utf8', stdio: 'pipe' },
      )
    const t = live.items[0]
    assert.equal(JSON.parse(cli()).items.length, live.items.length)
    assert.throws(() => cli('--ack', t.id + '@0'))
    cli('--ack', t.id + '@' + t.rev)
    assert.equal(JSON.parse(cli()).items.length, live.items.length - 1)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('fan phrasing, picture book and archives', () => {
  for (const [q, id] of [
    ['他俩像兔子和刺猬的那个', 'picturebook'],
    ['谁是刺猬？', 'picturebook'],
    ['🐰🦔', 'picturebook'],
    ['天霸时间线', 'timeline'],
    ['刚入坑，从哪儿补起', 'timeline'],
    ['8.5', 'score'],
    ['两个猫', 'cats'],
    ['一起打篮球', 'basketball'],
    ['投票', 'vote'],
    ['小白和小刺', 'picturebook'],
  ]) {
    if (live.items.some((t) => t.id === id)) assert.equal(ask(live, q).items[0]?.id, id, q)
  }
})

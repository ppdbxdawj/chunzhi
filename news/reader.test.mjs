import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answer } from './agent.mjs'
import { askWithin, selectStories, isPair } from './period.js'
import { report, checkpoint, newLinks, checkDelta, shortDigest } from './reader.js'
const current = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url), 'utf8'))
const now = Date.parse('2026-12-16T21:45+08:00')
function sample(...ids) {
  return { ...current, items: current.items.filter((t) => ids.includes(t.id)), removed: [] }
}
const f = sample(
  'teamcut',
  'cup-1216',
  'detail-company',
  'entry-cczz',
  'confetti',
  'team-mic',
  'score',
  'miss-you',
  'newcoat',
  'positions',
  'picturebook',
  'hug',
  'phone',
  'sit',
  'timeline',
  'cup-finish',
  'chang',
)
const call = (tool, args, when = now, feed = f) =>
  answer({ feed, via: 'file' }, 'chunzhi_' + tool, args, when)
test('昵称和梗在网页、CLI 和 MCP 的第一条命中一致', () => {
  for (const [query, id] of [
    ['礼根生日', 'confetti'],
    ['青稚哄白小纯', 'team-mic'],
    ['8.5', 'score'],
    ['青稚转会想念', 'miss-you'],
    ['炸牛粪', 'newcoat'],
    ['兔子和刺猬', 'picturebook'],
    ['彩排站位', 'positions'],
    ['接电话', 'phone'],
    ['坐姿', 'sit'],
    ['铁幕演讲', 'timeline'],
  ]) {
    if (!f.items.some((t) => t.id === id)) continue
    assert.equal(askWithin(f, query, now).items[0]?.id, id, query)
    assert.equal(call('ask', { question: query }).items[0]?.id, id, query)
  }
})
test('二创和个人赛况不能冒充今天的新互动', () => {
  const sub = sample('teamcut', 'cup-1216', 'entry-cczz', 'detail-company')
  const pair = selectStories(sub, { period: 'day', pair: true }, now)
  for (const q of ['今天有新糖吗', '今天有同框吗', '今天发糖了吗']) {
    const r = call('ask', { question: q }, now, sub)
    assert.equal(r.items.length, 0)
    assert.deepEqual(r.alternatives || [], pair)
  }
  assert.deepEqual(askWithin(sub, '今天的双人剪辑', now).items, pair)
  assert.ok(askWithin(f, '最近有什么新的糖点', now).items.every((t) => t.category === '新糖'))
})
test('新话题能进双人选集，单人合集和动态不自动混入', () => {
  assert.ok(isPair({ title: '新比赛的双人片段', category: '动态', note: '回放' }))
  assert.equal(isPair({ title: '青稚和小纯的单人剪辑', category: '二创', note: '两条比赛剪辑' }), false)
  const result = call('updates', { seen: {}, pair: true })
  assert.ok(result.items.every(isPair))
  assert.equal(call('updates', { seen: result.batchVersions, pair: true }).pending, 0)
})
test('有过记录的旧话题只在新增原链上显示新补', () => {
  const t = { id: 'demo', rev: 1, links: [{ url: 'https://www.douyin.com/video/1234567890123456789' }] }
  const m = checkpoint({ checked: current.checked, items: [t] })
  const link = { url: 'https://www.douban.com/group/topic/12345678/' }
  const revised = { ...t, rev: 2, links: [link, ...t.links] }
  assert.deepEqual(newLinks(revised, m), [link])
  assert.deepEqual(newLinks(t, m), [])
  assert.deepEqual(newLinks(revised, { seen: m.seen }), [])
  assert.deepEqual(checkDelta({ ...f, items: [revised] }, m).revised, [revised])
})
test('同一份原帖在小报和订阅中按北京时间分组，精选双人优先', () => {
  for (const period of ['day', 'week', 'month', '24h']) {
    const data = report(f, period, '2026-12-16', now)
    const agent = call('report', { period, limit: 50 })
    assert.equal(data.items.length, agent.summary.topics)
    assert.equal(data.items.flatMap((t) => t.links).length, agent.summary.links)
    assert.ok(shortDigest(data).includes(data.url))
    if (data.items.some(isPair)) assert.ok(isPair(data.sorted[0]))
  }
})
test('两小时没更新时读取端提示过期', () => {
  const t = Date.parse(f.checked)
  assert.equal(call('status', {}, t + 7200e3).stale, false)
  assert.equal(call('status', {}, t + 7200e3 + 1).stale, true)
})

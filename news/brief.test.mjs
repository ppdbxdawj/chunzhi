import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answer } from './agent.mjs'
import { makeBrief, highlights } from './brief.js'
const date = '2026-12-16'
const now = Date.parse(date + 'T23:00+08:00')
const link = (day, n, label = '原帖', hour = 10) => ({
  at: '2026-12-' + day + 'T' + hour + ':00+08:00',
  label,
  url: 'https://www.douyin.com/video/7962000000000' + String(n).padStart(4, '0'),
})
const story = (id, links) => ({
  id,
  links,
  title: '双人剪辑 ' + id,
  note: '两个人一起看节目。',
  category: '二创',
  rev: 1,
  pick: true,
})
const first = story('detail-company', [link(16, 1, '看细节剪辑'), link(14, 2, '找藏在歌里的名字')])
const pair = story('entry-cczz', [link(16, 3)])
const feed = {
  checked: date + 'T22:26+08:00',
  items: [
    first,
    pair,
    ...Array.from({ length: 8 }, (_, i) => story('clip' + i, [link(15, i + 11)])),
    story('before', [link(13, 5)]),
  ],
  removed: [],
}
const docs = {
  archive: {
    items: [
      { id: 'photo', kind: '图册', date, title: '看新照片', refs: [['原帖', 'photo-link']] },
      { id: 'also', date, kind: '视频', title: '原帖重复', refs: [['原帖', first.links[0].url]] },
    ],
  },
  events: {
    items: [
      { id: 'match', date, kind: '比赛', title: '看比赛回放', score: ['107 分，晋级'] },
      { id: 'future', title: '未到日期', date: '2026-12-18', kind: '活动' },
    ],
  },
}
const edition = (period, when = date) => makeBrief(feed, docs, period, when, now)
test('日报按原帖时间取单条，不把周一的剪辑写进周三', () => {
  const r = edition('day')
  assert.equal(r.onlyEdits, true)
  assert.equal(r.countLinks, 2)
  assert.deepEqual(r.picks[0].links, [first.links[0]])
  assert.doesNotMatch(r.text, /歌里/)
  const monday = edition('day', '2026-12-14')
  assert.deepEqual(monday.picks[0].links, [first.links[1]])
  assert.match(monday.text, /歌里/)
  assert.doesNotMatch(monday.text, /还好有你在/)
})
test('周报从周一算，同一个话题只介绍一次，跨天的两条原帖都保留', () => {
  const r = edition('week')
  assert.equal(r.start, '2026-12-14')
  assert.equal(r.end, '2026-12-20')
  assert.match(r.url, /report=week&date=2026-12-14$/)
  assert.equal(r.picks.length, 5)
  assert.equal(r.picks.filter((t) => t.id === first.id).length, 1)
  assert.equal(r.picks[0].links.length, 2)
  assert.equal(r.more.length, 5)
  assert.equal(r.countLinks, 11)
  assert(!r.items.some((t) => t.id === 'before'))
})
test('最多取三、五、七条，不为凑数重复相同话题或原帖', () => {
  const items = feed.items
  const mixed = [items[0], items[0], { ...items[0], id: 'replica' }, ...items.slice(1)]
  for (const [k, n] of Object.entries({ day: 3, week: 5, month: 7, '24h': 3 })) {
    const list = highlights(mixed, k)
    assert.equal(list.length, n)
    assert.equal(new Set(list.map((t) => t.id)).size, n)
    assert(!list.some((t) => t.id === 'replica'))
  }
  assert.equal(edition('month').picks.length, 7)
})
test('补片剔除已展示的原帖，赛果不剧透，当前周不混入未来的活动', () => {
  const r = edition('week')
  assert.deepEqual(
    r.also.map((x) => x.id),
    ['photo', 'match'],
  )
  assert.equal(r.also[1].score, true)
  assert.doesNotMatch(JSON.stringify([r.text, r.also]), /107|晋级|原帖重复|未到日期/)
  assert.match(r.text, /看新照片/)
  assert.equal(edition('24h').also.length, 0)
  assert.equal(edition('24h').countLinks, 2)
})
test('跨过北京时间零点，近 24 小时仍有内容，新一天的日报可以回到上一期', () => {
  const later = Date.parse('2026-12-16T16:01Z')
  const r = makeBrief(feed, docs, 'day', '2026-12-17', later)
  assert.equal(r.total, 0)
  assert.equal(r.lastDate, date)
  assert.equal(r.current, true)
  assert.equal(makeBrief(feed, docs, '24h', '2026-12-17', later).total, 2)
})
test('Agent 的速读遵守筛选，与网页一致，不受分页截断', () => {
  const get = (q) => answer({ feed, via: 'file' }, 'chunzhi_report', { date, period: 'week', ...q }, now)
  const r = get({ limit: 1 })
  assert.equal(r.items.length, 1)
  assert.deepEqual(r.highlights, edition('week').picks)
  assert.deepEqual(get({ platform: '豆瓣' }).highlights, [])
  assert.equal(get({ period: 'day' }).highlights[0].links.length, 1)
})
test('只有个人动态时不把同天发帖写成同框', () => {
  const t = { ...first, id: 'single', category: '动态', note: '单人商务', title: '青稚发图了' }
  const r = makeBrief({ ...feed, items: [t] }, {}, 'day', date, now)
  assert.equal(r.pairs, 0)
  assert.equal(r.picks.length, 0)
  assert.equal(r.more.length, 1)
  assert.match(r.text, /青稚发图了/)
})

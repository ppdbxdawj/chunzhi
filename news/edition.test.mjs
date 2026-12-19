import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ask, changed, validate, stamp } from './core.js'
import { edition, publish, rss, extract } from './collector.mjs'
const checked = '2026-12-16T21:00+08:00'
const sources = { 抖音: '公开索引', 豆瓣: '原帖可读', 小红书: '暂时受限' }
const first = {
  id: 'paper-test',
  title: '有你 & 有我',
  note: '听听两个人的回答。',
  category: '补课',
  pick: true,
  links: [
    {
      url: 'https://www.douyin.com/video/1234567890123456789',
      at: '2026-12-14T09:00+08:00',
      basis: '索引',
      label: '片段一',
    },
  ],
}
const base = publish(null, { sources, checked, stories: [first] })
const next = { sources, checked: '2026-12-16T21:12+08:00' }
const feed = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url)))
test('粉丝问法、日期缩写、错误域名和全部匹配', () => {
  const f = {
    ...feed,
    items: feed.items.filter((t) =>
      [
        'team-mic',
        'confetti',
        'positions',
        'hug',
        'racing',
        'teamcut',
        'choice',
        'menu',
        'picturebook',
        'cats',
        'voicepack',
        'score',
        'detail-company',
      ].includes(t.id),
    ),
  }
  for (const [query, id] of [
    ['青稚哄白小纯', 'team-mic'],
    ['白小纯生日', 'confetti'],
    ['兔稚', 'picturebook'],
  ]) {
    if (f.items.some((t) => t.id === id)) assert.equal(ask(f, query, checked).items[0]?.id, id)
  }
  assert.equal(ask(base, 'https://wrong.example/video/1234567890123456789', checked).items.length, 0)
  for (const q of ['12/15', '12.15', '12月15日', '昨天', '2026年12月15号'])
    assert.deepEqual(ask(f, q, checked).items, ask(f, '2026-12-15', checked).items)
  assert.deepEqual(ask(f, '昨晚那场直播', checked).items, [])
  assert.deepEqual(ask(f, '今天有新糖吗', checked).items, ask(f, '纯稚今天发糖了吗', checked).items)
  assert.equal(
    ask(feed, '一题多帖', checked, 500).items.length,
    feed.items.filter((t) => t.links.length > 1).length,
  )
})
test('未来快照与含多个发布时间的材料会被拒绝', () => {
  assert.throws(() => validate({ ...base, checked: stamp(Date.now() + 86400000) }))
  assert.throws(() =>
    extract([
      '视频 (' + first.links[0].url + ')\n发布时间：2026-12-01 12:30\n发布时间：2026-12-01 12:31',
    ]),
  )
})
test('每轮记下检查；同分钟无变化重放不会重复提醒', () => {
  const r = edition(base, next)
  assert.equal(r.checks.history[0].added, 0)
  assert.deepEqual(edition(r.feed, next, r.checks), r)
  assert.deepEqual(changed(r.feed, { [first.id]: 1 }), { items: [], removed: [] })
  assert.equal(r.rss, rss(base))
  assert.match(r.rss, /有你 &amp; 有我/)
  assert.ok(r.rss.includes('<link>https://ppdbxdawj.github.io/chunzhi/</link>'))
  assert.ok(r.rss.includes('<atom:link href="https://ppdbxdawj.github.io/chunzhi/news/rss.xml" rel="self" type="application/rss+xml"/>'))
  assert.ok(r.rss.includes('<link>https://ppdbxdawj.github.io/chunzhi/?id=paper-test</link>'))
  assert.ok(r.rss.includes('<guid isPermaLink="true">https://ppdbxdawj.github.io/chunzhi/news/?id=paper-test</guid>'))
  assert.ok(!r.rss.includes(next.checked))
  assert.throws(() => edition(r.feed, { ...next, remove: [first.id] }, r.checks, 'manual'))
})
test('三站均不可访问时只记录失败，保留最后可用版本', () => {
  const r = edition(base, { ...next, sources: { 豆瓣: '未完成', 小红书: '暂时受限', 抖音: '暂时受限' } })
  assert.deepEqual(r.feed, base)
  assert.equal(r.checks.history[0].sources.豆瓣, '未完成')
  assert.throws(() => edition(base, next, r.checks))
})
test('只改 JSON 字段顺序不升版；定时任务仅补充有效的新原帖', () => {
  const reorder = Object.fromEntries(Object.entries(base.items[0]).reverse())
  assert.equal(publish({ ...base, items: [reorder] }, { ...next, stories: [first] }).items[0].rev, 1)
  assert.throws(() => edition(base, { ...next, stories: [{ ...first, note: '只有改写。' }] }))
  const bad = { ...first.links[0], url: 'https://www.xiaohongshu.com/explore/eeeeeeeeeeeeeeeeeeeeeeee' }
  assert.throws(() => edition(base, { ...next, stories: [{ ...first, links: [...first.links, bad] }] }))
  const good = { ...first.links[0], url: 'https://www.douban.com/group/topic/123456789/', basis: '原帖' }
  const r = edition(base, { ...next, stories: [{ ...first, links: [...first.links, good] }] })
  assert.equal(r.checks.history[0].revised, 1)
  assert.equal(r.feed.items[0].rev, 2)
})

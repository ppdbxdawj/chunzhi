import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import {
  sceneIndex,
  assertScenes,
  cleanProgress,
  orderSteps,
  findScenes,
  recentPicks,
  periods,
  stepKey,
} from './discovery.js'
import { answer } from './agent.mjs'
import { validate } from './core.js'
import { validateChannel } from './channels.js'
const load = (name) => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
const feed = validate(load('feed')),
  moments = assertScenes(load('moments')),
  archive = validateChannel(load('archive'), 'archive'),
  events = validateChannel(load('events'), 'events')
const src = { feed, moments, events, archive, via: 'file' }
const index = sceneIndex(moments, feed, src)
const now = Date.parse('2026-12-16T23:40:00+08:00')
test('名场面目录的每一条引用存在，步骤有出处或站内资料页，详情不泄漏赛果', () => {
  assert.equal(index.length, moments.items.length)
  for (const [i, m] of index.entries()) {
    assert.equal(m.steps.length, moments.items[i].steps.length, m.name)
    assert.ok(m.steps.every((s) => s.locator.startsWith('https://') && !s.score && !s.expl))
    assert.equal(new Set(m.steps.map(stepKey)).size, m.steps.length)
  }
})
test('阅读顺序切换不改变原数据，缩写和节目名可用', () => {
  const m = index.find((t) => t.id === 'little-white')
  assert.equal(findScenes(index, '兔稚')[0].id, m.id)
  assert.ok(findScenes(index, '后会有期 萝卜').some((t) => t.id === 'kitchen'))
  const asc = orderSteps(m, 'earliest')
  assert(asc[0].at <= asc.at(-1).at)
  assert.equal(orderSteps(m, 'latest')[0].at, asc.at(-1).at)
  assert.deepEqual(orderSteps(m, 'story'), m.steps)
})
test('忽略撤下的资料，不保留旧外链和无内容的主题', () => {
  const doc = { schema: 1, items: [moments.items.find((t) => t.id === 'little-white')] }
  assert.equal(sceneIndex(doc, { items: [] }, {}).length, 0)
  assert.equal(sceneIndex(doc, { items: [] }, { archive })[0].steps.length, 1)
})
test('专题数据拒绝危险编号、错误来源和重复步骤，阅读记录只接受有效标志', () => {
  const m = moments.items[0]
  for (const t of [
    { ...m, id: 'javascript:open()' },
    { ...m, steps: [m.steps[0], m.steps[0]] },
    { ...m, steps: [{ ...m.steps[0], kind: 'invalid' }, m.steps[1]] },
  ])
    assert.throws(() => assertScenes({ schema: 1, items: [t] }))
  assert.deepEqual(cleanProgress({ saved: ['x', 'x', 'bad?'], steps: ['story:hug@1', null, 'oops'] }), {
    saved: ['x'],
    steps: ['story:hug@1'],
  })
})
test('两天选读按原帖切时间窗，单人条目、旧帖补录和未来帖子不挤入', () => {
  const sample = feed.items.find((t) => t.id === 'hug')
  const same = (id, age) => ({
    ...sample,
    id,
    updated: new Date(now).toISOString(),
    links: [{ ...sample.links[0], at: new Date(now - age * 36e5).toISOString() }],
  })
  const f = {
    items: [
      same('hug', 48),
      same('menu', 47),
      same('picturebook', -1),
      same('teamcut', 1),
      same('team-mic', 72),
    ],
  }
  assert.deepEqual(
    recentPicks(f, 48, now).map((t) => t.id),
    ['menu'],
  )
  assert.equal(recentPicks(f, 168, now).length, 3)
  assert.throws(() => recentPicks(f, 32, now))
})
test('索引日历不漏仅有图册的日期，不纳入未来预告', () => {
  const r = periods({ items: [] }, { events, archive }, now)
  assert.ok(r.some((t) => t.date === '2026-12-05' && t.extras))
  assert.equal(
    r.some((t) => t.date > '2026-12-16'),
    false,
  )
})
test('Agent 和网页返回相同的双人选读和专题顺序', () => {
  assert.deepEqual(
    answer(src, 'chunzhi_recent', { hours: 48 }, now).items.map((x) => x.id),
    recentPicks(feed, 48, now).map((x) => x.id),
  )
  assert.deepEqual(
    answer(src, 'chunzhi_moments', { q: '兔稚' }, now).items.map((t) => t.id),
    findScenes(index, '兔稚').map((t) => t.id),
  )
  assert.ok(answer(src, 'chunzhi_moments', { limit: 1 }, now).hasMore)
  assert.throws(() => answer(src, 'chunzhi_recent', { hours: 49 }, now))
})
test('CLI 名场面按 id 导出，标签搜索和时间过滤互不影响', () => {
  const cli = (args) =>
    JSON.parse(
      execFileSync(process.execPath, ['agent.mjs', '--file', 'feed.json', '--json', ...args], {
        cwd: new URL('.', import.meta.url),
      }),
    )
  assert(cli(['--moments', '--id', 'kitchen']).items[0].steps.length >= 2)
  assert(cli(['--moments', '--q', '沉浸版']).count >= 1)
  assert.equal(cli(['--recent', '--hours', '168']).hours, 168)
})

import { cardTitle, covers, cleanCards, readCard, cardKey, cardLink, codeFor } from './cards.js'
import { previousDay, readLog, newSteps, snapshot } from './story-log.js'
test('四张片单换序后能解码，未识别与撤下项不被其他片段顶替', () => {
  assert.equal(new Set(index.map((m) => codeFor(m.id))).size, index.length)
  for (const [number, c] of covers.entries()) {
    const rows = c.ids.map((id) => index.find((m) => m.id === id))
    const key = cardKey(number, rows)
    assert.ok(cardLink(key).length <= 128)
    assert.deepEqual(readCard(key, index.slice().reverse()).entries, rows)
    const missing = readCard(
      key,
      index.filter((m) => m !== rows[0]),
    )
    assert.equal(missing.missing, 1)
    assert.deepEqual(missing.entries, rows.slice(1))
    assert.deepEqual(cleanCards([key, {}, null, '0.', key, 'javascript:alert()']), [key])
    assert.throws(() => cardKey(number, [rows[0], rows[0]]))
  }
  assert.equal(readCard('2.evil', index), null)
})
test('同担片单可以从 MCP 和命令行生成，分享数据只有封面和专题顺序', () => {
  const a = { card: 'little-white,kitchen', cover: 'book' }
  const result = answer(src, 'chunzhi_moments', a, now)
  const key = new URL(result.postcard.url).searchParams.get('s')
  assert.deepEqual(
    readCard(key, index).entries.map((t) => t.id),
    a.card.split(','),
  )
  const r = JSON.parse(
    execFileSync(
      process.execPath,
      ['agent.mjs', '--file', 'feed.json', '--moments', '--card', a.card, '--cover', 'book', '--json'],
      { cwd: new URL('.', import.meta.url), encoding: 'utf8' },
    ),
  )
  assert.deepEqual(r.postcard, result.postcard)
  for (const q of [
    { cover: 'lake' },
    { card: 'foo' },
    { card: 'kitchen,kitchen' },
    { card: 'kitchen', q: '小白' },
    { card: 'kitchen', cover: 'x' },
  ])
    assert.throws(() => answer(src, 'chunzhi_moments', q, now))
})
test('收藏名场面只提醒补入与更高版本，换序、首次使用与回退不打扰', () => {
  const m = index[0],
    old = snapshot(m)
  assert.equal(newSteps(m, null).length, 0)
  assert.equal(newSteps({ ...m, steps: m.steps.slice().reverse() }, old).length, 0)
  const updated = { ...m.steps[1], rev: m.steps[1].rev + 1 }
  assert.deepEqual(newSteps({ ...m, steps: [...m.steps.slice(0, 1), updated] }, old), [updated])
  assert.equal(newSteps(m, old.slice(1)).length, 1)
  assert.equal(newSteps(m, snapshot({ ...m, steps: [m.steps[0], updated, ...m.steps.slice(2)] })).length, 0)
  assert.deepEqual(Object.keys(readLog({ foo: ['invalid'], [m.id]: old }, ['foo', m.id])), [m.id])
})
test('小报只带上个刊期的日期，不把前情混进当期的原帖', () => {
  const req = answer(src, 'chunzhi_report', { period: 'day', date: '2026-12-16' }, now)
  const clip = req.highlights.find((t) => t.id === 'detail-company')
  assert.equal(clip.earlier.date, '2026-12-14')
  assert.ok(clip.links.every((l) => l.at.startsWith('2026-12-16')))
  assert.equal(previousDay(feed, clip, '2026-12-16T00:00:00+08:00', '豆瓣'), null)
})
test('标题随内容走，换封面后不会把厨房选片说成绘本', () => {
  const list = covers[2].ids.map((id) => index.find((m) => m.id === id))
  assert.equal(cardTitle(list), '那只兔子叫小白')
  const kitchen = index.find((m) => m.id === 'kitchen')
  assert.equal(cardTitle(readCard(cardKey(2, [kitchen]), index).entries), kitchen.name)
  assert.notEqual(cardTitle([kitchen, ...list]), covers[2].line)
})

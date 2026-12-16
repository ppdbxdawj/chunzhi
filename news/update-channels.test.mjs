import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { revise } from './update-channels.mjs'
import { stamp } from './core.js'
import { makeCalendar } from './channels.js'
const read = (k) => JSON.parse(readFileSync(new URL('./' + k + '.json', import.meta.url)))
const source = { events: read('events'), archive: read('archive') }
const now = Math.max(Date.parse(source.events.checked), Date.parse(source.archive.checked)) + 60_000
const checked = stamp(now),
  a = source.events.items[0],
  r = source.archive.items[0]
const step = (t) => ({ ...t, refs: [...t.refs, ['补充', 'https://example.org/' + t.id]] })
test('同一批次重跑不会触发新的订阅或重写文件', () => {
  const batch = { checked, events: [step(a)], archive: [step(r)] }
  const first = revise(source, batch, now),
    second = revise(first, batch, now)
  assert.equal(first.changes.length, 2)
  assert.equal(first.events.items[0].rev, a.rev + 1)
  assert.equal(second.changes.length, 0)
  assert.equal(second.ical, first.ical)
  assert.equal(second.events, first.events)
})
test('无新增不改时间，日历和静态订阅逐字节相同', () => {
  const v = revise(source, { checked }, now)
  assert.equal(v.events, source.events)
  assert.equal(v.archive, source.archive)
  assert.equal(makeCalendar(v.events), readFileSync(new URL('./calendar.ics', import.meta.url), 'utf8'))
})
test('阻止错误覆盖、漏出处、重复条目和错误双人商务', () => {
  const x = step(a)
  for (const events of [
    [{ ...a, title: '另一个标题' }],
    [{ ...x, rev: 300 }],
    [{ ...x, refs: [] }],
    [x, x],
    [{ ...x, kind: '商务', who: 'both', id: 'demo', rev: 0, relation: '同行' }],
  ])
    assert.throws(() => revise(source, { checked, events }, now))
})
test('新稿须有可访问协议的外链，冲突时不提交部分结果', () => {
  assert.throws(() =>
    revise(
      source,
      {
        checked,
        events: [step(a)],
        archive: [{ ...r, id: 'temp', rev: 0, refs: [['a', 'data:text/html,1']] }],
      },
      now,
    ),
  )
  assert.equal(source.events.items[0], a)
})

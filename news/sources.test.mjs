import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { apply, parseListing } from './round.mjs'
import { sourceReport, isDue, validateSources, getSource } from './sources.js'
import { stamp } from './core.js'
import { answer } from './agent.mjs'
const doc = JSON.parse(readFileSync(new URL('sources.json', import.meta.url)))
const tick = (d, n = 1) => stamp(Date.parse(d.checked) + n * 3600000)
const row = (d, id = 'qing') => d.items.find((t) => t.id === id)
function next(d, status, mark, id = 'qing') {
  const checked = tick(d)
  return apply(d, { checked, items: [{ id, status, ...(mark ? { mark } : {}) }] }, Date.parse(checked))
}
test('来源有稳定编号、独立查询入口和同一份观察记录', () => {
  const report = sourceReport(doc, '陪看')
  assert.equal(report.count, 3)
  assert.equal(answer({ sources: doc }, 'chunzhi_sources', { q: '豆列' }).count, 4)
  assert(report.items.every((s) => s.reader.includes('/video/')))
  assert.equal(sourceReport(doc, '本人').count, 2)
})
test('置顶在时间排序时让位给新帖，其他作者及推荐不参与', () => {
  const s = getSource('qing')
  const input =
    s.url +
    '\n【12†其他人 2026-12-31 17:20】' +
    [1, 6, 3, 4, 5].map((d, i) => '【' + i + '†' + s.owner + ' 2026-12-0' + d + ' 18:00 正文】').join('')
  const result = parseListing(s.id, input)
  assert.equal(result.count, 5)
  assert.equal(result.rows[0].click, 1)
  assert.throws(() => parseListing(s.id, s.url + s.owner))
  assert.throws(() => parseListing('bai', input))
})
test('首条不变，来源数量变化不反复提醒。旧快照不后退，单源出错不影响其余来源', () => {
  const d = next(doc, 'ok', { ...row(doc).mark, count: 29 })
  assert.equal(row(d).rev, row(doc).rev)
  const f = next(d, 'ok', { ...row(d).mark, key: '2020-01-01T00:00+08:00' })
  assert.equal(row(f).status, 'older')
  assert.deepEqual(row(f).mark, row(d).mark)
  assert.deepEqual(row(f, 'bai'), row(doc, 'bai'))
})
test('断网与受限时保留位置，恢复后同一条只报一次', () => {
  let d = next(next(next(doc, 'ok', row(doc).mark), 'limited'), 'error')
  d = next(d, 'partial')
  assert.equal(row(d).hours, 4)
  assert.equal(row(d).success, tick(doc))
  assert.equal(row(d).rev, row(doc).rev)
  const m = { ...row(d).mark, key: d.checked, ref: '5376875217289999' }
  const newDoc = next(d, 'ok', m)
  assert.equal(row(newDoc).rev, row(doc).rev + 1)
  assert.equal(row(newDoc).hours, 1)
  assert.equal(row(next(newDoc, 'ok', m)).rev, row(newDoc).rev)
  assert.throws(() => next(d, 'limited', m))
})
test('合集同样的条目数，分段变化仍可识别。只调整检查时间不涨版本', () => {
  const s = getSource('tang')
  const parse = (duration) =>
    parseListing(s.id, s.reader + ' ' + s.owner + ' （1/1）\n简介\n纯稚篇\n' + duration + '\n【广告】')
  assert.notEqual(parse('12:57').ref, parse('13:22').ref)
  const m = { ...row(doc, 'tang').mark, ref: '0123456789abcdef' }
  assert.equal(row(next(doc, 'ok', m, 'tang'), 'tang').rev, row(doc, 'tang').rev + 1)
  assert.throws(() => parseListing('tang', s.reader + s.owner + ' （1/2）\n简介\n纯稚\n12:57'))
})
test('低频合集四次未变后延长检查间隔。计划允许后续小时任务有几分钟偏差', () => {
  let d = doc
  const m = { ...row(d, 'tang').mark, count: 8000, key: '8000' }
  d = next(d, 'ok', m, 'tang')
  for (let i = 0; i < 4; i++) d = next(d, 'ok', m, 'tang')
  const t = row(d, 'tang')
  assert.equal(t.hours, 6)
  assert(!isDue(t, Date.parse(tick(d, 4))))
  assert(isDue(t, Date.parse(tick(d, 6))))
})
test('不接受外部注入网址、错误的豆列身份或未来时间', () => {
  const altered = structuredClone(doc)
  row(altered).source.url = 'javascript:alert(0)'
  assert.throws(() => validateSources(altered))
  assert.throws(() => next(doc, 'ok', { ...row(doc).mark, ref: 'abc' }))
  assert.throws(() => next(doc, 'ok', { ...row(doc).mark, key: tick(doc, 4) }))
  assert.throws(() => parseListing('show', getSource('show').url + 'SEVENTEEN 纯稚高楼'))
})
test('MCP 启动后能通过本地资料取回两个本人入口', () => {
  const input =
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'chunzhi_sources', arguments: { q: '本人' } },
    }) + '\n'
  const message = JSON.parse(
    execFileSync(process.execPath, ['agent.mjs', '--mcp', '--file', 'feed.json'], {
      input,
      cwd: new URL('.', import.meta.url),
    }),
  )
  assert.equal(JSON.parse(message.result.content[0].text).count, 2)
})

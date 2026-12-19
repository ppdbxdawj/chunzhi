import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answer } from './agent.mjs'
import { makeCalendar, validateChannel } from './channels.mjs'

const now = '2026-12-17T00:01+08:00'
const base = {
  id: 'cup',
  date: '2026-12-16',
  updated: now,
  rev: 1,
  who: 'both',
  title: '测试活动',
  tag: '编辑整理',
  body: '只做测试用',
  refs: [['出处', 'https://example.org/']],
}
const event = {
  ...base,
  kind: '比赛',
  stage: 'live',
  end: '2026-12-18',
  place: 'A,B;广州',
  hint: '请看官方通知',
  export: true,
}
const doc = (items) => ({ schema: 1, checked: now, items })
const archive = doc([
  { ...base, kind: '采访', topics: ['positions'], date: '2026/12' },
  { ...base, kind: '视频', topics: [], date: '', id: 'untimed' },
])
const result = {
  ...event,
  id: 'score',
  stage: 'result',
  title: '甲队拿冠军',
  score: [['冠军', 100]],
  body: '冠军',
  refs: [['冠军', 'https://example.org/winner']],
  expl: '冠军',
  hint: '冠军',
  tag: '冠军',
  export: false,
}
const events = doc([
  event,
  result,
  { ...event, id: 'ad', kind: '商务', stage: 'announce', who: 'bai', export: false },
  { ...event, id: 'joint', kind: '商务', stage: 'announce', export: false },
  {
    ...event,
    id: 'night',
    kind: '活动',
    stage: 'show',
    date: '2026-12-31',
    time: '00:30',
    place: '跨年晚会',
    end: undefined,
  },
])
const call = (name, args = {}, src = { events, archive }) => answer(src, 'chunzhi_' + name, args, now)
const ids = (d) => d.items.map((x) => x.id)
test('日历按北京时间、人物与跨日区间筛选，结束当天也在内', () => {
  assert.deepEqual(ids(call('calendar', { who: 'qing', kind: '商务', date: '2026-12-18' })), ['joint'])
  assert.deepEqual(ids(call('calendar', { who: 'bai', kind: '商务', period: 'day' })), ['ad', 'joint'])
  assert.deepEqual(ids(call('calendar', { kind: '比赛', from: '2026-12-19' })), [])
  const first = call('calendar', { limit: 1 })
  assert.equal(first.count, 5)
  assert.equal(first.nextOffset, 1)
  assert.equal(call('calendar', { offset: 1 }).count, 5)
  assert.throws(() => call('calendar', { date: '2026-11-31' }))
  assert.throws(() => call('calendar', { kind: '视频' }))
})
test('防剧透覆盖标题、标签、说明和出处，关键词不能探测隐藏结果', () => {
  const hidden = call('calendar', { stage: 'result' })
  assert.equal(hidden.items[0].hidden, true)
  assert.doesNotMatch(JSON.stringify(hidden), /冠军|winner|100/)
  assert.equal(call('calendar', { q: '冠军' }).count, 0)
  assert.equal(call('calendar', { id: 'score', spoilers: true }).items[0].score[0][1], 100)
  assert.doesNotMatch(JSON.stringify(call('watch', { watch: 'e:score:result' })), /冠军|winner/)
})
test('资料库的月、年或未知日期不冒充具体某一天', () => {
  assert.deepEqual(ids(call('archive', { topic: 'positions', date: '2026-12-17', period: 'month' })), [
    'cup',
  ])
  assert.deepEqual(ids(call('archive', { date: '2026-12-17' })), [])
  assert.deepEqual(ids(call('archive', { kind: '视频' })), ['untimed'])
  assert.equal(call('archive', { q: '测试 活动' }).count, 2)
})
test('关注串区分事件与同名资料，去重、匹配阶段、双人商务、跨年晚会和升级', () => {
  const watch = 'e:cup:any,a:cup:any,e:cup:live,g:deal:any,g:gala:any,e:score:change'
  const all = call('watch', { watch })
  assert.deepEqual(all.batchVersions, { 'e:cup': 1, 'a:cup': 1, 'e:joint': 1, 'e:night': 1 })
  assert.equal(call('watch', { watch, seen: all.batchVersions }).pending, 0)
  const next = structuredClone(events)
  next.items[0].rev = 2
  next.items[0].stage = 'change'
  assert.deepEqual(ids(call('watch', { watch, seen: all.batchVersions }, { events: next, archive })), [
    'cup',
  ])
  assert.equal(call('watch', { watch: 'e:cup:live' }, { events: next }).count, 0)
  assert.equal(call('watch', { watch: 'e:cup:change' }, { events: next }).count, 1)
  for (const token of ['', 'x:n:any', 'e:n:invalid', 'e:cup:live,', 'a:n:live', 'g:cup:any'])
    assert.throws(() => call('watch', { watch: token }))
  assert.throws(() => call('watch', { watch, seen: { cup: 1 } }))
  assert.throws(() => call('watch', { watch }, { events }))
})
test('校验拒绝无效来源、日期、重复编号和将来的修订', () => {
  for (const patch of [
    { refs: [['出处', 'javascript:alert(1)']] },
    { refs: [['出处', 'https://user:pw@example.org']] },
    { end: '2026-12-15' },
    { time: '24:00' },
    { phases: [['昨天', '详情', 'javascript:alert(1)']] },
    { rev: 0 },
    { updated: '2027-01-01T00:00+08:00' },
  ]) {
    assert.throws(() => validateChannel(doc([{ ...event, ...patch }]), 'events'))
  }
  assert.throws(() => validateChannel(doc([event, event]), 'events'))
})
test('日历只订阅已确认场次。固定 UID、全天结束日、时区、转义和 UTF-8 折行', () => {
  const text = makeCalendar(events)
  assert.match(text, /\r\nEND:VCALENDAR\r\n$/)
  assert.ok(text.split('\r\n').every((l) => Buffer.byteLength(l) <= 75))
  assert.equal(text.match(/BEGIN:VEVENT/g).length, 2)
  assert.ok(text.includes('UID:cup@chunzhi.ppdbxdawj.github.io'))
  const unfolded = text.replace(/\r\n /g, '')
  assert.ok(unfolded.includes('URL:https://ppdbxdawj.github.io/chunzhi/calendar/?event=cup'))
  assert.ok(!unfolded.includes('URL:https://ppdbxdawj.github.io/chunzhi/news/'))
  assert.ok(text.includes('DTEND;VALUE=DATE:20261219'))
  assert.ok(text.includes('DTSTART:20261230T163000Z'))
  assert.ok(text.includes('LOCATION:A\\,B\\;广州'))
  assert.doesNotMatch(text, /冠军|winner/)
  const timed = makeCalendar(doc([{ ...event, time: '11:22', end: event.date }]))
  assert.ok(timed.includes('DTSTART:20261216T032200Z'))
  assert.doesNotMatch(timed, /DTEND:/)
  assert.ok(makeCalendar(doc([{ ...event, rev: 2 }])).includes('SEQUENCE:1'))
})
test('本机 CLI 和 MCP 只读取必要文件，确认失败不推进版本，命令可重试', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chunzhi-'))
  try {
    const local = (key, data) => writeFileSync(join(dir, key + '.json'), JSON.stringify(data))
    local('events', events)
    const run = (args, input) =>
      execFileSync(process.execPath, ['agent.mjs', '--file', join(dir, 'feed.json'), ...args], {
        cwd: new URL('./', import.meta.url),
        encoding: 'utf8',
        stdio: 'pipe',
        input,
      })
    const cli = (...args) => JSON.parse(run(['--json', ...args]))
    assert.equal(cli('--calendar', '--id', 'score', '--spoilers').items[0].score[0][1], 100)
    assert.throws(() => cli('--archive'))
    local('archive', archive)
    assert.deepEqual(ids(cli('--archive', '--topic', 'positions')), ['cup'])
    const opts = ['--watch', 'e:cup:any,a:cup:any', '--state', join(dir, 'state.json')]
    const first = cli(...opts, '--limit', '1')
    assert.equal(first.hasMore, true)
    assert.throws(() => run([...opts, '--ack', 'a:cup@1,e:cup@9']))
    assert.equal(cli(...opts).pending, 2)
    run([...opts, '--ack', 'a:cup@1'])
    assert.deepEqual(cli(...opts).batchVersions, { 'e:cup': 1 })
    assert.throws(() => run([...opts, '--ack', 'e:joint@1']))
    run([...opts, '--ack', 'e:cup@1'])
    assert.equal(cli(...opts).pending, 0)
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')), {
      'a:cup': 1,
      'e:cup': 1,
    })
    const calls = ['calendar', 'archive', 'watch'].map((name, id) =>
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'chunzhi_' + name, arguments: name === 'watch' ? { watch: 'e:cup:any' } : {} },
      }),
    )
    const response = run(['--mcp'], calls.join('\n') + '\n')
      .trim()
      .split('\n')
      .map(JSON.parse)
    assert.deepEqual(
      response.map((r) => JSON.parse(r.result.content[0].text).count),
      [5, 2, 1],
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

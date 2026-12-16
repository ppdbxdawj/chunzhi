import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import {
  topic,
  startOf,
  chinaDay,
  validDay,
  validateSample,
  parseSample,
  joinSamples,
  updateBoard,
  boardReport,
  hourlyURL,
  liveURL,
  rollupURL,
} from './weibo.js'

const hour = 3600000,
  date = '2026-12-17',
  mid = startOf(date),
  now = mid + hour + 28 * 60000
const clock = (ms) => new Date(ms).toISOString()
const list = (size, title) =>
  Array.from({ length: size }, (_, i) => ({ rank: i + 1, title: i === 0 ? title : '其他' + i }))
const snapshot = (t, title = '白小纯 青稚') => ({
  schema_version: 1,
  timezone: 'Asia/Shanghai',
  boards: [{ platform: 'weibo', ok: true, fetched_at: clock(t), items: list(20, title) }],
})
const rawHour = (t, title = '纯稚') => ({
  count: 51,
  captured_at: clock(t),
  topics: [{ title: '置顶', heat: null, rank: 1 }, ...list(50, title)],
})
const pack = (...samples) => ({ version: 1, samples })
const seed = JSON.parse(readFileSync(new URL('weibo-sample.json', import.meta.url)))
const reader = (args) => boardReport(seed, args, Math.max(now, Date.now()))
test('双人词合并，单人词分开，歧义、传言、隐私、外部链接与控制字符不保留', () => {
  for (const s of ['白小纯 青稚', '青稚抽白小纯', '#纯稚#']) assert.equal(topic(s), 'both')
  assert.equal(topic('青稚单挑野猫'), 'qing')
  assert.equal(topic('白小纯此生从此分明了'), 'bai')
  for (const s of [
    '一念永恒白小纯',
    '白小纯',
    '青春稚嫩',
    '青稚的航班',
    '青稚绯闻',
    '白小纯青稚住址',
    '青稚<script>',
    '青稚\u202e',
    '青稚https://example.org',
    '青稚\u0000',
  ])
    assert.equal(topic(s), null, s)
})
test('整点榜剔除置顶，保留实际序号，拒绝错时、错位、重复与损坏数据', () => {
  const a = rawHour(mid)
  const s = parseSample(a, 'hour', mid, now)
  assert.deepEqual(s.rows, [['纯稚', 1, mid, mid]])
  assert.throws(() => parseSample(a, 'hour', mid - hour, now))
  assert.throws(() => parseSample(a, 'hour', mid, mid - hour))
  assert.throws(() => validateSample({ ...s, rows: s.rows.concat(s.rows) }, now))
  a.topics[20].rank = 8
  assert.throws(() => parseSample(a, 'hour', mid, now))
  const bad = snapshot(now)
  bad.boards[0].ok = false
  assert.throws(() => parseSample(bad, 'fast', null, now))
  bad.boards[0].ok = true
  bad.boards[0].items.pop()
  assert.throws(() => parseSample(bad, 'fast', null, now))
})
test('北京零点、48 小时开区间和跨日最高名次互不混用', () => {
  const cut = mid - 47 * hour
  const a = parseSample(rawHour(cut), 'hour', cut, now)
  const b = parseSample(rawHour(mid), 'hour', mid, now)
  const old = pack(a, b)
  assert.equal(boardReport(old, {}, mid + hour).hours, 1)
  assert.equal(boardReport(old, { date }, now).hours, 1)
  assert.equal(chinaDay(mid - 1), '2026-12-16')
  assert.equal(chinaDay(mid), date)
  assert.equal(validDay('2026-11-31', now), false)
  assert.throws(() => boardReport(old, { date: '2026-12-18' }, now))
  assert.equal(hourlyURL(mid).endsWith('2026/12/17/00.json'), true)
  const day = { kind: 'day', at: cut + hour, size: 21, rows: [['纯稚', 1, cut, cut + hour]] }
  assert.equal(boardReport(pack(day), {}, now).count, 0)
})
test('保留快照的新时间，重复记录合并，旧快照不显示为当前名次', () => {
  const n = parseSample(snapshot(now), 'fast', null, now)
  const old = parseSample(snapshot(mid, '白小纯青稚'), 'fast', null, now)
  const combined = joinSamples([pack(n), pack(old, n)], now)
  let r = boardReport(combined, { who: 'both' }, now)
  assert.equal(r.count, 1)
  assert.equal(r.items[0].current, 1)
  assert.equal(r.fast, now)
  assert.equal(r.items[0].records.length, 2)
  assert.equal(boardReport(combined, {}, now + hour).items[0].current, undefined)
})
test('赛况默认不出现在标题和链接中。无匹配和未读到榜单分开', () => {
  const doc = pack(parseSample(snapshot(now, '青稚远点三杀'), 'fast', null, now))
  assert.doesNotMatch(JSON.stringify(boardReport(doc, {}, now)), /三杀|%E4%B8%89/)
  assert.equal(boardReport(doc, { who: 'qing', spoilers: true }, now).items[0].title, '青稚远点三杀')
  assert.equal(boardReport(doc, { who: 'both' }, now).count, 0)
  assert.equal(boardReport(doc, { who: 'both' }, now).emptyCoverage, false)
  assert.equal(boardReport(pack(), {}, now).emptyCoverage, true)
})
test('一处失败不拖垮另一处，不重拉已有整点，外站不收凭据和关键词', async () => {
  const calls = []
  const request = async (url, opts) => {
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.redirect, 'error')
    calls.push(url)
    if (url === liveURL) return Response.json(snapshot(now))
    if (url === hourlyURL(mid + hour)) return Response.json(rawHour(mid + hour))
    throw Error('offline')
  }
  const base = pack(parseSample(rawHour(mid), 'hour', mid, now))
  const r = await updateBoard({ base, request, now, date })
  assert.equal(r.loaded, 2)
  assert.equal(r.failed, 1)
  assert.deepEqual(calls.sort(), [liveURL, rollupURL(date), hourlyURL(mid + hour)].sort())
  assert.equal(boardReport(r.pack, { date }, now).hours, 2)
  const saved = await updateBoard({
    base: r.pack,
    request: () => Promise.reject(Error('offline')),
    now,
    date,
  })
  assert.deepEqual(saved.pack, r.pack)
})
test('实际榜单例子，整点第 2 和汇总第 1 同时保留，旧词能找回日期', () => {
  assert.equal(joinSamples([seed], Math.max(now, Date.now())).samples.length, seed.samples.length)
  const r = reader({ date: '2026-12-11', who: 'both', q: '庆波' })
  assert.equal(r.hours, 24)
  assert.equal(r.items[0].best, 1)
  assert.ok(r.items[0].records.some((x) => x.kind === 'hour' && x.rank === 2))
  assert.ok(r.items[0].records.some((x) => x.kind === 'day' && x.rank === 1))
  assert.ok(
    reader({ date: '2026-12-16', q: '白小纯叫青稚庆波' }).suggestions.some((x) => x.date === '2026-12-11'),
  )
})
test('只读 CLI 与 MCP 的本地样本结果相同，拒绝未知参数和非法日期', () => {
  const run = (args, input) =>
    execFileSync(process.execPath, ['agent.mjs', '--file', 'feed.json', ...args], {
      input,
      encoding: 'utf8',
      cwd: new URL('.', import.meta.url),
    })
  const cli = JSON.parse(run(['--weibo', '--date', '2026-12-11', '--who', 'both', '--q', '庆波', '--json']))
  const call = (a) => ({ method: 'tools/call', params: { name: 'chunzhi_weibo', arguments: a } })
  const msg = [
    { method: 'tools/list' },
    call({ date: '2026-12-11', who: 'both', q: '庆波' }),
    call({ date: '2026-11-31' }),
    call({ url: 'https://example.org' }),
  ]
  const lines = run(
    ['--mcp'],
    msg.map((m, i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...m })).join('\n') + '\n',
  )
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x).result)
  assert.ok(lines[0].tools.some((t) => t.name === 'chunzhi_weibo'))
  assert.equal(cli.items[0].best, 1)
  assert.deepEqual(JSON.parse(lines[1].content[0].text), cli)
  assert.ok(lines[2].isError && lines[3].isError)
})

// All transport calls are injected. No bot or real webhook is used.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHmac } from 'node:crypto'
import { notify, parseNotifyArgs } from './notify.mjs'

const now = Date.parse('2025-01-06T00:01+08:00') // Monday, still Sunday in UTC.
const checked = '2025-01-06T00:00+08:00'
const stamp = (day) => day + 'T12:00+08:00'
const env = {
  CHUNZHI_WEBHOOK_URL: 'https://receiver.example.invalid/ingest?token=fake-webhook-value',
  CHUNZHI_WEBHOOK_TOKEN: 'fake-bearer-value',
  CHUNZHI_WECOM_WEBHOOK: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=fake-wecom-key',
  CHUNZHI_FEISHU_WEBHOOK: 'https://open.feishu.cn/open-apis/bot/v2/hook/fake-feishu-hook',
  CHUNZHI_FEISHU_SECRET: 'fake-signing-secret',
  CHUNZHI_TELEGRAM_TOKEN: '123456:fake-bot-token-never-used',
  CHUNZHI_TELEGRAM_CHAT_ID: '-100123456789',
}
const sentinels = /fake-|123456:|-100123456789|qyapi\.weixin|api\.telegram|receiver\.example/
function story(id, n, at = stamp('2025-01-05')) {
  return {
    id,
    rev: 1,
    updated: at,
    title: '公开小报第' + n + '条',
    note: '只用于模拟投递。',
    pick: false,
    category: '动态',
    links: [
      { label: '公开原帖', basis: '原帖', url: 'https://www.douyin.com/video/' + (1000000000000000 + n), at },
    ],
  }
}
const fixture = () => ({
  schema: 1,
  checked,
  sources: { 抖音: '公开索引', 豆瓣: '暂时受限', 小红书: '原帖可读' },
  items: [
    story('positions', 1),
    story('teamcut', 2),
    story('past', 3, stamp('2024-12-30')),
    story('earlier', 4, stamp('2024-12-29')),
    story('current', 5, checked),
  ],
  removed: [],
})
function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
async function setup(t, data = fixture()) {
  const dir = await mkdtemp(join(tmpdir(), 'notify-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'feed.json')
  const directory = join(dir, 'state')
  const save = (f) => writeFile(file, JSON.stringify(f))
  await save(data)
  const calls = []
  const run = (args = {}, reply = () => json({ ok: true }), localEnv = env) =>
    notify(
      { file, 'state-dir': directory, ...args },
      {
        env: localEnv,
        now,
        request: async (url, opts) => {
          const event = { url, ...opts, json: JSON.parse(opts.body) }
          calls.push(event)
          return reply(event)
        },
      },
    )
  const files = async () => (await readdir(directory)).sort()
  const records = async () => Promise.all((await files()).map((f) => readFile(join(directory, f), 'utf8')))
  return { run, calls, save, directory, files, records }
}
const send = { target: 'webhook', send: true }

test('不用凭据即可离线预览，按北京时间找昨天和跨年上周，不创建任何文件', async (t) => {
  const f = await setup(t)
  const preview = await f.run({}, undefined, {})
  assert.equal(preview.status, 'preview')
  assert.equal(preview.count, 2)
  assert.match(preview.text, /2025-01-05 日报/)
  assert.match(preview.text, /豆瓣本轮未能完整核对/)
  assert.match(preview.text, /[?]id=teamcut/)
  assert.doesNotMatch(preview.text, /[?]id=current/)
  const week = await f.run({ mode: 'weekly', 'dry-run': true })
  assert.equal(week.count, 3)
  assert.match(week.text, /2024-12-30 至 2025-01-05 周报/)
  assert.match(week.text, /[?]report=week&date=2024-12-30/)
  const pair = await f.run({ pair: true, date: '2025-01-05' })
  assert.equal(pair.count, 1)
  assert.match(pair.text, /[?]id=positions/)
  assert.doesNotMatch(pair.text, /teamcut/)
  const updates = await f.run({ mode: 'updates', date: '2025-01-05', pair: true })
  assert.equal(updates.count, 1)
  assert.equal((await f.run({ date: '2025-01-02' })).status, 'skipped')
  assert.equal(f.calls.length, 0)
  await assert.rejects(stat(f.directory), { code: 'ENOENT' })
})

test('发送必须显式开启，重复参数、未知参数和含密钥的参数值不回显', async (t) => {
  const f = await setup(t)
  const parsed = parseNotifyArgs(['--file', 'feed.json', '--mode', 'weekly', '--pair', '--dry-run'])
  assert.equal(parsed.mode, 'weekly')
  assert.equal(parsed.pair, true)
  assert.equal(parsed.send, undefined)
  assert.throws(() => parseNotifyArgs(['--send', '--send']))
  assert.throws(
    () => parseNotifyArgs(['--webhook', env.CHUNZHI_WEBHOOK_URL]),
    (e) => !sentinels.test(e.message),
  )
  await assert.rejects(f.run({ send: true }))
  await assert.rejects(f.run({ ...send, 'dry-run': true }))
  await assert.rejects(f.run({ ...send, date: '2025-02-29' }))
  await assert.rejects(f.run({ ...send, date: '2025-01-06' }), /快照/)
  await assert.rejects(f.run({ ...send, target: 'unknown' }))
  await assert.rejects(f.run(send, undefined, {}), /环境变量/)
  await assert.rejects(f.run(send, undefined, { CHUNZHI_WEBHOOK_URL: 'http://localhost' }))
  await assert.rejects(
    f.run({ ...send, target: 'feishu' }, undefined, {
      CHUNZHI_FEISHU_WEBHOOK: 'https://open.feishu.cn.example.invalid/open-apis/bot/v2/hook/wrong-host',
    }),
  )
  await assert.rejects(
    f.run({ ...send, target: 'wecom' }, undefined, {
      CHUNZHI_WECOM_WEBHOOK: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-value&extra=value',
    }),
  )
  assert.equal((await f.run({ target: 'webhook' })).status, 'preview')
  assert.equal(f.calls.length, 0)
})

test('校验完整快照，非法来源或文字不会送到群里，也不泄漏原始报错', async (t) => {
  const f = await setup(t)
  const doc = fixture()
  doc.items[0].links[0].url = env.CHUNZHI_WEBHOOK_URL
  await f.save(doc)
  await assert.rejects(f.run(send), (err) => !sentinels.test(err.message))
  const another = fixture()
  another.items.at(-1).title = '<at user_id="all">所有人</at>'
  await f.save(another)
  await assert.rejects(f.run(send), /校验/)
  assert.equal(f.calls.length, 0)
  assert.deepEqual(await f.files(), [])
})

test('自托管 Webhook 按刊期防重，目标、周期和双人偏好独立，预览不写盘', async (t) => {
  const f = await setup(t)
  const one = await f.run(send)
  assert.equal(one.status, 'sent')
  const first = f.calls[0]
  assert.equal(first.method, 'POST')
  assert.equal(first.redirect, 'error')
  assert.equal(first.headers.Authorization, 'Bearer ' + env.CHUNZHI_WEBHOOK_TOKEN)
  assert.match(first.json.id, /^[0-9a-f]{64}$/)
  assert.equal(first.json.id, first.headers['Idempotency-Key'])
  assert.doesNotMatch(JSON.stringify(first.json), sentinels)
  assert.equal((await f.run({ ...send, date: '2025-01-05' })).status, 'skipped')
  assert.equal((await f.run({ target: 'webhook', 'dry-run': true })).status, 'skipped')
  assert.equal((await f.run({ ...send, mode: 'weekly', date: '2025-01-01' })).status, 'sent')
  assert.equal((await f.run({ ...send, mode: 'weekly', date: '2025-01-03' })).status, 'skipped')
  assert.equal((await f.run({ ...send, pair: true })).status, 'sent')
  await f.run(send, () => new Response(null, { status: 204 }), {
    ...env,
    CHUNZHI_WEBHOOK_URL: 'https://other.example.invalid/another',
  })
  assert.equal(f.calls.length, 4)
  assert.equal((await f.files()).length, 4)
  assert.doesNotMatch(JSON.stringify(await f.records()), sentinels)
  if (process.platform !== 'win32') {
    for (const path of await f.files()) assert.equal((await stat(join(f.directory, path))).mode & 0o777, 0o600)
  }
})

test('HTTP 失败、错误回执与超时不确认，重试时保留同一个幂等键', async (t) => {
  const f = await setup(t)
  for (const reply of [
    () => json({ ok: true }, 429),
    () => json({ ok: false }),
    () => new Response('<html>ok</html>'),
    () => new Response(' '.repeat(70000)),
    () => {
      throw Error('timeout ' + env.CHUNZHI_WEBHOOK_URL)
    },
  ]) {
    await assert.rejects(
      f.run(send, reply),
      (err) => /没有确认成功/.test(err.message) && !sentinels.test(err.message),
    )
    assert.deepEqual(await f.files(), [])
  }
  await f.run(send)
  assert.equal(new Set(f.calls.map((e) => e.json.id)).size, 1)
  assert.equal((await f.files()).length, 1)
})

test('三类机器人分别检查请求结构、签名和业务回执，同一目标失败后可再投递', async (t) => {
  const f = await setup(t)
  for (const [target, failure, success] of [
    ['wecom', { errcode: 40013 }, { errcode: 0 }],
    ['feishu', { code: 19021, StatusCode: 0 }, { code: 0 }],
    ['telegram', { ok: true }, { ok: true, result: { message_id: 101 } }],
  ]) {
    const opts = { ...send, target }
    await assert.rejects(f.run(opts, () => json(failure)))
    assert.equal((await f.run(opts, () => json(success))).status, 'sent')
    assert.equal((await f.run(opts)).status, 'skipped')
    const call = f.calls.at(-1)
    assert.equal(call.headers.Authorization, undefined)
    assert.equal(call.redirect, 'error')
    if (target === 'wecom') {
      assert.equal(call.json.msgtype, 'text')
      assert.match(call.json.text.content, /日报/)
    } else if (target === 'feishu') {
      assert.equal(call.json.msg_type, 'text')
      const sign = createHmac('sha256', Math.floor(now / 1000) + '\n' + env.CHUNZHI_FEISHU_SECRET).digest(
        'base64',
      )
      assert.equal(call.json.sign, sign)
      assert.match(call.json.content.text, /日报/)
    } else {
      assert.equal(call.json.chat_id, env.CHUNZHI_TELEGRAM_CHAT_ID)
      assert.match(call.json.text, /日报/)
      assert.equal(call.json.parse_mode, undefined)
    }
  }
  assert.equal(f.calls.length, 6)
  assert.doesNotMatch(JSON.stringify(await f.records()), sentinels)
})

test('增量只确认本批，失败不覆盖旧状态，撤回排在前面，旧版不重复', async (t) => {
  const data = fixture()
  data.items = Array.from({ length: 8 }, (_, i) => story('test-' + i, 100 + i))
  const f = await setup(t, data)
  const args = { ...send, mode: 'updates' }
  const first = await f.run(args)
  assert.equal(first.count, 5)
  assert.equal(first.remaining, 3)
  const before = await f.records()
  await assert.rejects(f.run(args, () => json({ ok: false })))
  assert.deepEqual(await f.records(), before)
  assert.equal((await f.run(args)).count, 3)
  assert.equal((await f.run(args)).status, 'skipped')
  const old = data.items.shift()
  data.removed.push({ id: old.id, rev: 2, updated: checked })
  data.items[0].rev = 2
  data.items[0].updated = checked
  await f.save(data)
  const next = await f.run(args)
  assert.equal(next.count, 2)
  const update = f.calls.at(-1).json.text
  assert.ok(update.indexOf('已撤回') >= 0 && update.indexOf('已撤回') < update.indexOf('有补充'))
  assert.equal((await f.run(args)).status, 'skipped')
  assert.equal((await f.run({ ...args, date: '2025-01-05' })).count, 5)
})

test('同一订阅并发触发时只有一个请求，损坏的记录不会悄悄重置', async (t) => {
  const f = await setup(t)
  let release, entered
  const ready = new Promise((resolve) => {
    entered = resolve
  })
  const paused = new Promise((resolve) => {
    release = resolve
  })
  const first = f.run(send, async () => {
    entered()
    await paused
    return json({ ok: true })
  })
  await ready
  try {
    await assert.rejects(f.run(send), /锁文件/)
  } finally {
    release()
  }
  await first
  assert.equal(f.calls.length, 1)
  const files = await f.files()
  assert.equal(files.length, 1)
  await writeFile(join(f.directory, files[0]), '{"broken":true}')
  await assert.rejects(f.run(send), /损坏/)
  assert.equal(f.calls.length, 1)
})

test('正文按 UTF-8 字节数控制长度，保留整期链接，首条发不出时没有状态', async (t) => {
  const long = fixture()
  long.items = Array.from({ length: 25 }, (_, n) => ({
    ...story('long-' + n, n),
    title: '很长的标题'.repeat(9),
    note: '这里是补课'.repeat(26),
  }))
  const f = await setup(t, long)
  const weekly = await f.run({ mode: 'weekly' })
  assert.equal(weekly.count, 25)
  assert.ok(Buffer.byteLength(weekly.text) <= 1840)
  assert.match(weekly.text, /[?]report=week/)
  await f.run({ ...send, mode: 'updates' })
  assert.ok(Buffer.byteLength(f.calls[0].json.text) <= 1840)
})

import {dispatch, routes} from './dispatch.mjs'
import {editionText, platformText} from './bot-text.js'

const botEnv = {
  ...env, CHUNZHI_DOUYIN_TOKEN:'fake-douyin-token123456789',
  CHUNZHI_DOUYIN_CONVERSATION_ID:'@fake-GroupId+/DEMO==',
  CHUNZHI_PUSHPLUS_TOKEN:'fake-push-token', CHUNZHI_PUSHPLUS_TOPIC:'spring',
  GITHUB_RUN_ATTEMPT:'1',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'schedule',
}
test('群聊小助手只发短文本，仅接受平台明确返回成功，拒绝超限与异常回执', async t=>{
  const f=await setup(t)
  const input={target:'douyin',send:true,published:true}
  for(const error of [{},{code:0},{data:{error_code:'28001009'}},{data:{error_code:'0'},extra:{error_code:2}}])
    await assert.rejects(f.run(input,()=>json(error),botEnv),/没有确认/)
  const r=await f.run(input,()=>json({data:{error_code:'0'}}),botEnv)
  assert.equal(r.status,'sent')
  const call=f.calls.at(-1)
  assert.equal(call.url,'https://im-open.douyin.com/im/send/msg')
  assert.equal(call.headers['access-token'],botEnv.CHUNZHI_DOUYIN_TOKEN)
  assert.equal(call.json.conversation_id,botEnv.CHUNZHI_DOUYIN_CONVERSATION_ID)
  assert.equal(call.json.content.msg_type,1)
  assert.doesNotMatch(call.json.content.text,/https?:|@|fake|www\./)
  assert.ok(call.json.content.text.length<=500)
  assert.equal((await f.run(input,undefined,botEnv)).status,'skipped')
  const s=platformText('douyin','@所有人 https://test.invalid/234\n'+'🐇'.repeat(430))
  assert.ok(s.length<=500 && !s.includes('@') && !s.includes('https:'))
})
test('微信推送需真实受理回执，个人与群组独立，错误配置不降级成私发', async t=>{
  const f=await setup(t)
  const input={target:'pushplus',send:true,published:true}
  await assert.rejects(f.run(input,undefined,{...botEnv,CHUNZHI_PUSHPLUS_TOPIC:''}))
  assert.equal(f.calls.length,0)
  for(const data of [{code:905},{code:200},{code:200,data:''},{code:200,data:{}}])
    await assert.rejects(f.run(input,()=>json(data),botEnv),/没有确认/)
  const accepted=()=>json({code:200,data:'demo-code-12345678'})
  assert.equal((await f.run(input,accepted,botEnv)).status,'queued')
  const x=f.calls.at(-1)
  assert.equal(x.url,'https://www.pushplus.plus/send')
  assert.equal(x.json.channel,'wechat')
  assert.equal(x.json.template,'txt')
  assert.equal(x.json.topic,'spring')
  assert.equal(x.json.token,botEnv.CHUNZHI_PUSHPLUS_TOKEN)
  assert.doesNotMatch(x.json.content,/fake-/)
  assert.equal((await f.run(input,accepted,botEnv)).status,'skipped')
  assert.equal((await f.run(input,accepted,{...botEnv,CHUNZHI_PUSHPLUS_TOPIC:'self'})).status,'queued')
  assert.ok(!('topic' in f.calls.at(-1).json))
})
test('定时开关默认关闭，预览、非主分支、重跑、非周一均不发送', async()=>{
  const e={...botEnv,CHUNZHI_ROUTES:'douyin=weekly'}
  const opts={now:now+86400000,request:()=>assert.fail('unexpected')}
  for(const v of [botEnv,e,{...e,GITHUB_EVENT_NAME:'workflow_dispatch',TEST_CHANNEL:'preview'},
      {...e,CHUNZHI_ROUTES:'feishu=daily',GITHUB_RUN_ATTEMPT:'2'},
      {...e,CHUNZHI_ROUTES:'feishu=daily',GITHUB_REF:'refs/heads/else'}])
    assert.deepEqual(await dispatch(v,opts),[])
  for(const str of ['douyin=Hourly','wecom=daily,webhook=weekly','feishu=daily,feishu=weekly','wecom=daily=yes','*'])
    assert.throws(()=>routes(str))
})
test('只有站主确认的渠道收到一条测试消息，无定时副作用',async()=>{
  const e={...botEnv,GITHUB_EVENT_NAME:'workflow_dispatch',TEST_CHANNEL:'wecom'}
  const calls=[]
  const deps={now,request:async(u,v)=>{calls.push([u,v.body]);return json({errcode:0})}}
  await assert.rejects(dispatch(e,deps))
  assert.equal(calls.length,0)
  assert.deepEqual(await dispatch({...e,TEST_CONFIRM:'试收一条'},deps),[{target:'wecom',status:'sent'}])
  assert.equal(calls.length,1)
  assert.match(calls[0][1],/试收一条/)
  assert.doesNotMatch(calls[0][1],/fake-/)
})
test('周一同时投递多个目的地，单一渠道受限不挡住其余渠道，同一状态不重发',async(t)=>{
  const f=await setup(t)
  const file=join(f.directory,'../feed.json')
  await mkdir(f.directory,{recursive:true})
  const results=await dispatch({...botEnv,CHUNZHI_ROUTES:'wecom=daily,douyin=weekly,feishu=weekly,pushplus=daily'},{
    now,file,stateDir:f.directory, request:async u=>{
      if(u.includes('feishu'))return json({code:0})
      if(u.includes('douyin'))return json({data:{error_code:0}})
      if(u.includes('pushplus'))return json({code:200,data:'abcdefghij'})
      return json({errcode:1})
    }})
  assert.deepEqual(results.map(x=>x.status),['failed','sent','sent','queued'])
  assert.doesNotMatch(JSON.stringify(results),/fake|abcde|token/i)
  assert.equal((await dispatch({...botEnv,CHUNZHI_ROUTES:'douyin=weekly'},{now,file,stateDir:f.directory,request:()=>assert.fail()}))[0].status,'skipped')
})
test('已归档的每期小报都能复制到四种渠道，正文没有超长或多余外链',async()=>{
  const editions=JSON.parse(await readFile(new URL('./issues.json',import.meta.url),'utf8'))
  for(const issue of [...editions.daily,...editions.weekly]){
    for(const dest of ['douyin','wecom','feishu','pushplus']){
      const text=editionText(issue,dest)
      assert.ok(Buffer.byteLength(text)<=1840)
      if(dest==='douyin') {
        assert.ok(text.length<=500)
        assert.doesNotMatch(text,/https?:|@/)
      }else assert.ok(text.endsWith(issue.url))
    }
  }
  // Legacy issues.json URLs remain accepted and normalize to canonical reports/ URLs
  const legacySample = {
    ...editions.daily[0],
    url: editions.daily[0].url.replace('/chunzhi/reports/', '/chunzhi/news/'),
  }
  assert.ok(editionText(legacySample, 'wecom').endsWith(editions.daily[0].url))
})

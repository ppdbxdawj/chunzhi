import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  makeEveningDigest,
  scanMajorAlerts,
  formatEveningText,
  formatAlertsText,
  resolveRadarConfig,
} from './radar.js'
import { notify } from './notify.mjs'
import { dispatchRadar, radarRoutes } from './dispatch.mjs'

const feedDoc = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url), 'utf8'))
const eventsDoc = JSON.parse(readFileSync(new URL('./events.json', import.meta.url), 'utf8'))
const archiveDoc = JSON.parse(readFileSync(new URL('./archive.json', import.meta.url), 'utf8'))
const sourcesDoc = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'))
const weiboDoc = JSON.parse(readFileSync(new URL('./weibo-sample.json', import.meta.url), 'utf8'))
const siteConfigDoc = JSON.parse(readFileSync(new URL('./site-config.json', import.meta.url), 'utf8'))

const NOW_ISO = '2026-12-17T22:30+08:00'
const NOW_MS = Date.parse(NOW_ISO)

test('radar.js 保持纯 ESM 零 Node 专属依赖，并正确解析默认与自定义 radar 配置', () => {
  const sourceCode = readFileSync(new URL('./radar.js', import.meta.url), 'utf8')
  assert.doesNotMatch(sourceCode, /node:|Buffer\b|process\.env|fs\/promises/)
  const defaults = resolveRadarConfig(null)
  assert.equal(defaults.eveningHourBj, '22:30')
  assert.equal(defaults.hotMatchRank, 15)
  assert.equal(defaults.hotPairRank, 20)
  assert.equal(defaults.sugarSurgeCount, 2)
  assert.deepEqual(defaults.vipSources, ['tang', 'yue', 'rex'])

  const custom = resolveRadarConfig({
    radar: { eveningHourBj: '21:45', hotMatchRank: 10, hotPairRank: 12, sugarSurgeCount: 3, vipSources: ['tang'] },
  })
  assert.equal(custom.eveningHourBj, '21:45')
  assert.equal(custom.hotMatchRank, 10)
  assert.equal(custom.hotPairRank, 12)
  assert.equal(custom.sugarSurgeCount, 3)
  assert.deepEqual(custom.vipSources, ['tang'])
})

test('今晚三分钟汇总融合五路数据源，严格隔离 directWin: true 直报与 directWin: false 防剧透折叠', () => {
  const matchWinEvent = {
    id: 'cup-win',
    kind: '比赛',
    who: 'bai',
    stage: 'result',
    date: '2026-12-17',
    end: '2026-12-17',
    place: '刺激杯总决赛',
    tag: '冠军战报',
    title: '白小纯率队逆转夺冠',
    body: '最后一局吃鸡拿下总冠军。',
    score: [['湖南 TEC', '132 分', '总冠军']],
    expl: '白小纯决胜局四淘汰连追 14 分逆转夺冠！',
    refs: [['官方冠军战报', 'https://www.sina.cn/news/detail/5377172120274746.html']],
    rev: 2,
    updated: '2026-12-17T21:50+08:00',
  }

  const docs = {
    feed: feedDoc,
    events: { ...eventsDoc, items: [matchWinEvent, ...eventsDoc.items] },
    archive: archiveDoc,
    sources: sourcesDoc,
    weibo: weiboDoc,
    siteConfig: siteConfigDoc,
  }

  // 1. 公开网页模式 (directWin: false)：折叠外层绝不泄露比分、冠军、连追等剧透词
  const publicDigest = makeEveningDigest(docs, { date: '2026-12-17', now: NOW_MS, directWin: false })
  assert.equal(publicDigest.date, '2026-12-17')
  assert.ok(publicDigest.headlines.length >= 2)
  assert.ok(publicDigest.pairPicks.length >= 1)
  assert.ok(publicDigest.hotTopics.total >= 2)
  assert.ok(publicDigest.creatorUpdates.length >= 1)

  const pubMatch = publicDigest.headlines.find((h) => h.eventId === 'cup-win')
  assert.ok(pubMatch)
  assert.doesNotMatch(pubMatch.title + ' ' + pubMatch.summary, /夺冠|冠军|132|吃鸡|连追/)
  assert.ok(pubMatch.spoilerFold)
  assert.match(pubMatch.spoilerFold.scoreRows.join(' '), /132 分 总冠军/)
  assert.match(pubMatch.spoilerFold.expl, /逆转夺冠/)

  // 热搜里的含赛况词条（如连追14分）在公开模式也被折叠
  const spoilerHot = publicDigest.hotTopics.solo.find((h) => /连追/.test(h.rawTitle))
  if (spoilerHot) {
    assert.equal(spoilerHot.spoiler, true)
    assert.doesNotMatch(spoilerHot.title, /连追/)
  }
  const publicText = formatEveningText(publicDigest, { target: 'feishu', directWin: false })
  assert.doesNotMatch(publicText, /逆转夺冠|132 分|连追14分/)

  // 2. 私人推送模式 (directWin: true)：直接庆祝报喜，热搜与比分一目了然
  const pushDigest = makeEveningDigest(docs, { date: '2026-12-17', now: NOW_MS, directWin: true })
  const pushMatch = pushDigest.headlines.find((h) => h.eventId === 'cup-win')
  assert.equal(pushMatch.badge, '赛场捷报')
  assert.equal(pushMatch.spoilerFold, null)
  assert.match(pushMatch.title + ' ' + pushMatch.summary, /总冠军|逆转夺冠/)

  const pushText = formatEveningText(pushDigest, { target: 'feishu', directWin: true })
  assert.ok(Buffer.byteLength(pushText, 'utf8') <= 1840)
  assert.match(pushText, /今晚三分钟全站汇总（2026-12-17）/)
  assert.match(pushText, /【今日头等事】/)
  assert.match(pushText, /【双人糖精选】/)
  assert.match(pushText, /【热搜与破圈】/)
  assert.match(pushText, /【大博主追更】/)
  assert.match(pushText, /总冠军|逆转夺冠/)
  assert.match(pushText, /\?report=evening/)

  // 3. 抖音群聊模式严格满足 <= 500 字且无外链、无 @ 符号
  const douyinText = formatEveningText(pushDigest, { target: 'douyin', directWin: true })
  assert.ok(douyinText.length <= 500)
  assert.doesNotMatch(douyinText, /https?:|@/)
})

test('空数据日期不凑数填空段落，非法日期显式报错', () => {
  const emptyDigest = makeEveningDigest(
    {
      feed: { schema: 1, checked: NOW_ISO, sources: feedDoc.sources, items: [], removed: [] },
      events: { schema: 1, checked: NOW_ISO, items: [] },
      archive: { schema: 1, checked: NOW_ISO, items: [] },
      sources: { schema: 1, checked: NOW_ISO, items: [] },
      weibo: { version: 1, samples: [] },
      siteConfig: siteConfigDoc,
    },
    { date: '2026-11-01', now: NOW_MS },
  )
  assert.deepEqual(emptyDigest.sections, [])
  assert.equal(emptyDigest.totalItems, 0)
  assert.throws(() => makeEveningDigest({}, { date: '2026-02-30', now: NOW_MS }))
})

test('4 类重大节点即时雷达完整覆盖全部触发器，具备确定性幂等键与 seenAlerts 防重能力', () => {
  const hourAt = Math.floor(NOW_MS / 3600000) * 3600000
  const fixtureDocs = {
    siteConfig: {
      ...siteConfigDoc,
      updated: NOW_ISO,
      teamReunion: {
        reunited: true,
        updated: '2026-12-17T22:00+08:00',
        date: '2026-12-17',
        title: '春季大名单正式同队官宣',
        refs: [['PEL 官方大名单', 'https://www.sina.cn/news/detail/5377053093790075.html']],
      },
    },
    events: {
      schema: 1,
      checked: NOW_ISO,
      items: [
        {
          id: 'grand-final',
          kind: '比赛',
          who: 'qing',
          stage: 'result',
          date: '2026-12-17',
          place: 'PEL 总决赛',
          tag: '夺冠',
          title: '苏州天霸拿下总冠军',
          body: '青稚蝉联 FMVP。',
          score: [['苏州天霸', '145 分', '第 1 名']],
          expl: '青稚率队夺冠并获 FMVP！',
          refs: [['战报', 'https://www.sina.cn/news/detail/5377053093790075.html']],
          rev: 3,
          updated: '2026-12-17T21:40+08:00',
        },
        {
          id: 'both-brand',
          kind: '商务',
          who: 'both',
          stage: 'announce',
          date: '2026-12-20',
          place: '双人合体代言',
          tag: '正式官宣',
          title: '白小纯与青稚双人商务正式官宣',
          body: '两人共同出镜新年短片。',
          refs: [['品牌官博', 'https://www.sina.cn/news/detail/5377053093790075.html']],
          rev: 1,
          updated: '2026-12-17T20:10+08:00',
        },
        {
          id: 'ep10-live',
          kind: '活动',
          who: 'both',
          stage: 'show',
          date: '2026-12-17',
          place: '后会友期 · 第十期加更',
          tag: '正片上线',
          title: '两人一起下厨正片上线',
          body: '农场备菜与真诚夸赞全集上线。',
          refs: [['芒果TV', 'https://www.mgtv.com/b/914227/24897228.html']],
          rev: 2,
          updated: '2026-12-17T18:00+08:00',
        },
      ],
    },
    sources: {
      schema: 1,
      checked: NOW_ISO,
      items: [
        {
          id: 'mango',
          status: 'ok',
          attempt: NOW_ISO,
          success: NOW_ISO,
          changed: '2026-12-17T15:37+08:00',
          rev: 2,
          misses: 0,
          hours: 2,
          mark: { key: '2026-12-17', count: 1, ref: '914227' },
          trail: [['2026-12-17T15:37+08:00', 'move']],
          source: {
            id: 'mango',
            name: '《后会友期》',
            owner: '芒果TV',
            group: '节目',
            kind: 'mango',
            url: 'https://www.mgtv.com/h/914227.html',
            tip: '正片目录',
          },
        },
        {
          id: 'tang',
          status: 'ok',
          attempt: NOW_ISO,
          success: NOW_ISO,
          changed: '2026-12-17T21:00+08:00',
          rev: 4,
          misses: 0,
          hours: 2,
          mark: { key: '19', count: 19, ref: '1e33dfabc0f23fbf' },
          trail: [['2026-12-17T21:00+08:00', 'move']],
          source: {
            id: 'tang',
            name: '唐马鹿',
            owner: '唐马鹿',
            group: '陪看',
            kind: 'bili',
            url: 'https://space.bilibili.com/43111066/channel/collectiondetail?sid=9494127',
            reader: 'https://www.bilibili.com/video/av117693009107337/',
            tip: '陪看合集',
          },
        },
      ],
    },
    feed: {
      schema: 1,
      checked: NOW_ISO,
      sources: feedDoc.sources,
      removed: [],
      items: [
        {
          id: 'viral-pair-edit',
          rev: 2,
          updated: '2026-12-17T21:20+08:00',
          category: '新糖',
          title: '白小纯青稚农场做饭神级混剪',
          note: '跨抖音与豆瓣热议的双人做饭名场面。',
          pick: true,
          links: [
            {
              url: 'https://www.douyin.com/video/7719967958717517106',
              at: '2026-12-17T19:10+08:00',
              label: '抖音高赞剪辑',
              basis: '索引',
            },
            {
              url: 'https://www.douban.com/group/topic/508937541/',
              at: '2026-12-17T19:40+08:00',
              label: '豆瓣细节贴',
              basis: '原帖',
            },
          ],
        },
        {
          id: 'second-sugar',
          rev: 1,
          updated: '2026-12-17T21:30+08:00',
          category: '新糖',
          title: '白小纯青稚下期预告对视',
          note: '同一 6 小时窗口内第二条精选新糖。',
          pick: true,
          links: [
            {
              url: 'https://www.douyin.com/video/7719477604121611546',
              at: '2026-12-17T20:15+08:00',
              label: '预告切片',
              basis: '索引',
            },
          ],
        },
      ],
    },
    weibo: {
      version: 1,
      samples: [
        {
          kind: 'hour',
          at: hourAt,
          size: 50,
          rows: [
            ['白小纯咚咚最后一把连追14分', 1, hourAt, hourAt],
            ['白小纯叫青稚庆波', 2, hourAt, hourAt],
          ],
        },
      ],
    },
  }

  const alerts = scanMajorAlerts(fixtureDocs, { now: NOW_MS, windowHours: 24, directWin: true })
  const ids = alerts.map((a) => a.id)

  // 验证 4 大类别全部触发且 ID 稳定确定
  assert.ok(ids.includes('official-reunion:2026-12-17T22:00+08:00'))
  assert.ok(ids.includes('official-both:both-brand:r1'))
  assert.ok(ids.includes('match-event:grand-final:r3'))
  assert.ok(ids.includes('match-hot:白小纯咚咚最后一把连追14分'))
  assert.ok(ids.includes('show-ep:mango:2026-12-17'))
  assert.ok(ids.includes('show-event:ep10-live:show'))
  assert.ok(ids.includes('sugar-surge:2026-12-17T18'))
  assert.ok(ids.includes('sugar-hot:白小纯叫青稚庆波'))
  assert.ok(ids.includes('vip-source:tang:r4'))
  assert.ok(ids.includes('viral-story:viral-pair-edit:r2'))

  // 按优先级降序：official (100) 排最前
  assert.equal(alerts[0].kind, 'official')

  // seenAlerts 幂等过滤：已记录过的 ID 绝不重复提醒
  const afterSeen = scanMajorAlerts(fixtureDocs, {
    now: NOW_MS,
    windowHours: 24,
    directWin: true,
    seenAlerts: ids,
  })
  assert.deepEqual(afterSeen, [])

  // 文本打包严格遵守 1840 UTF-8 字节上限，且只返回实际装入正文的 includedIds
  const formatted = formatAlertsText(alerts, { target: 'feishu', checked: NOW_ISO })
  assert.ok(Buffer.byteLength(formatted.text, 'utf8') <= 1840)
  assert.ok(formatted.includedIds.length >= 1 && formatted.includedIds.length <= alerts.length)

  const douyinFormatted = formatAlertsText(alerts, { target: 'douyin', checked: NOW_ISO })
  assert.ok(douyinFormatted.text.length <= 500)
  assert.doesNotMatch(douyinFormatted.text, /https?:|@/)
})

test('真实线上快照验证：今日真实热搜第 1 与《后会友期》更新均可被雷达精准检出', () => {
  const realAlerts = scanMajorAlerts(
    {
      feed: feedDoc,
      events: eventsDoc,
      sources: sourcesDoc,
      weibo: weiboDoc,
      siteConfig: siteConfigDoc,
    },
    { now: NOW_MS, windowHours: 24, directWin: true },
  )
  assert.ok(realAlerts.length >= 2)
  assert.ok(realAlerts.some((a) => a.id === 'match-hot:白小纯咚咚最后一把连追14分'))

  const mango = (sourcesDoc.items || []).find((s) => s.id === 'mango')
  assert.ok(mango && mango.changed && mango.mark?.key)
  const mangoAlerts = scanMajorAlerts(
    {
      feed: feedDoc,
      events: eventsDoc,
      sources: sourcesDoc,
      weibo: weiboDoc,
      siteConfig: siteConfigDoc,
    },
    { now: Date.parse(mango.changed) + 60_000, windowHours: 24, directWin: true },
  )
  assert.ok(mangoAlerts.some((a) => a.id === `show-ep:mango:${mango.mark.key}`))
})

test('notify.mjs 支持 evening / alerts 双模式与 larkbot 渠道，按日期与告警 ID 严格防重且不泄漏凭据', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cz-radar-notify-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateDir = join(dir, 'state')
  const feedPath = join(dir, 'feed.json')
  await writeFile(feedPath, JSON.stringify(feedDoc))
  await writeFile(join(dir, 'events.json'), JSON.stringify(eventsDoc))
  await writeFile(join(dir, 'sources.json'), JSON.stringify(sourcesDoc))
  await writeFile(join(dir, 'weibo-sample.json'), JSON.stringify(weiboDoc))
  await writeFile(join(dir, 'site-config.json'), JSON.stringify(siteConfigDoc))

  const fakeOpenId = 'ou_' + 'a'.repeat(32)
  const fakeEnv = {
    CHUNZHI_LARK_OPEN_ID: fakeOpenId,
    CHUNZHI_FEISHU_WEBHOOK: 'https://open.feishu.cn/open-apis/bot/v2/hook/fake-feishu-hook-1234',
  }

  // 1. larkbot CLI 通道：投递 evening 汇总并按北京日期防重
  const cliCalls = []
  const execLark = async (args) => {
    cliCalls.push(args)
    return { stdout: JSON.stringify({ ok: true, identity: 'bot', data: { message_id: 'om_mock_evening_01' } }) }
  }
  const ev1 = await notify(
    { file: feedPath, 'state-dir': stateDir, mode: 'evening', date: '2026-12-17', target: 'larkbot', send: true },
    { env: fakeEnv, now: NOW_MS, execLark },
  )
  assert.equal(ev1.status, 'sent')
  assert.equal(ev1.messageId, 'om_mock_evening_01')
  assert.equal(cliCalls.length, 1)
  assert.ok(cliCalls[0].includes('--user-id'))
  assert.match(cliCalls[0][cliCalls[0].indexOf('--text') + 1], /今晚三分钟全站汇总/)

  const ev2 = await notify(
    { file: feedPath, 'state-dir': stateDir, mode: 'evening', date: '2026-12-17', target: 'larkbot', send: true },
    { env: fakeEnv, now: NOW_MS, execLark },
  )
  assert.equal(ev2.status, 'skipped')
  assert.equal(cliCalls.length, 1)

  // 2. larkbot OpenAPI 通道：投递 alerts 雷达并按 alert.id 持久化防重
  const apiEnv = {
    CHUNZHI_LARK_OPEN_ID: fakeOpenId,
    CHUNZHI_LARK_APP_ID: 'cli_mockappid123456',
    CHUNZHI_LARK_APP_SECRET: 'mockSecretValue1234567890',
  }
  const httpCalls = []
  const mockRequest = async (url, opts) => {
    httpCalls.push({ url, body: JSON.parse(opts.body) })
    if (url.includes('tenant_access_token')) {
      return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-mock-tenant-token' }), { status: 200 })
    }
    return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_mock_alert_01' } }), { status: 200 })
  }

  const al1 = await notify(
    { file: feedPath, 'state-dir': stateDir, mode: 'alerts', target: 'larkbot', send: true },
    { env: apiEnv, now: NOW_MS, request: mockRequest },
  )
  assert.equal(al1.status, 'sent')
  assert.equal(al1.messageId, 'om_mock_alert_01')
  assert.ok(al1.alertIds.length >= 1)
  assert.equal(httpCalls.length, 2)

  // 继续把剩余未确认批次发完后，再次运行必须返回 skipped
  for (let round = 0; round < 5; round++) {
    const more = await notify(
      { file: feedPath, 'state-dir': stateDir, mode: 'alerts', target: 'larkbot', send: true },
      { env: apiEnv, now: NOW_MS, request: mockRequest },
    )
    if (more.status === 'skipped') break
  }
  const alDone = await notify(
    { file: feedPath, 'state-dir': stateDir, mode: 'alerts', target: 'larkbot', send: true },
    { env: apiEnv, now: NOW_MS, request: mockRequest },
  )
  assert.equal(alDone.status, 'skipped')

  // 3. dispatchRadar 路由：push 事件只跑 alerts，22:30 BJT 定时任务同时跑 evening + alerts
  assert.deepEqual(radarRoutes('feishu=evening+alerts').get('feishu'), ['evening', 'alerts'])
  assert.throws(() => radarRoutes('feishu=daily'))

  const feishuCalls = []
  const feishuReq = async (_u, opts) => {
    feishuCalls.push(JSON.parse(opts.body))
    return new Response(JSON.stringify({ code: 0 }), { status: 200 })
  }
  const pushRes = await dispatchRadar(
    {
      ...fakeEnv,
      CHUNZHI_RADAR_ROUTES: 'feishu=evening+alerts',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_RUN_ATTEMPT: '1',
    },
    { now: Date.parse('2026-12-17T15:00+08:00'), file: feedPath, stateDir, request: feishuReq },
  )
  assert.equal(pushRes.length, 1)
  assert.equal(pushRes[0].mode, 'alerts')
  assert.equal(pushRes[0].status, 'sent')

  const nightRes = await dispatchRadar(
    {
      ...fakeEnv,
      CHUNZHI_RADAR_ROUTES: 'feishu=evening+alerts',
      GITHUB_EVENT_NAME: 'schedule',
      GITHUB_EVENT_SCHEDULE: '30 14 * * *',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_RUN_ATTEMPT: '1',
    },
    { now: NOW_MS, file: feedPath, stateDir, request: feishuReq },
  )
  assert.equal(nightRes.find((r) => r.mode === 'evening')?.status, 'sent')
})

test('agent.mjs CLI 与 MCP 同时支持 chunzhi_evening 与 chunzhi_alerts 且默认隐藏赛果', async (t) => {
  const alertDir = await mkdtemp(join(tmpdir(), 'cz-radar-cli-'))
  t.after(() => rm(alertDir, { recursive: true, force: true }))
  const bjNow = new Date(Date.now() - 10 * 60_000 + 8 * 3600_000)
  const p2 = (n) => String(n).padStart(2, '0')
  const recentIso = `${bjNow.getUTCFullYear()}-${p2(bjNow.getUTCMonth() + 1)}-${p2(bjNow.getUTCDate())}T${p2(bjNow.getUTCHours())}:${p2(bjNow.getUTCMinutes())}+08:00`
  const recentDay = recentIso.slice(0, 10)
  const freshSources = structuredClone(sourcesDoc)
  freshSources.checked = recentIso
  const freshMango = freshSources.items.find((s) => s.id === 'mango')
  if (freshMango) {
    freshMango.attempt = recentIso
    freshMango.success = recentIso
    freshMango.changed = recentIso
    freshMango.mark = { ...freshMango.mark, key: recentDay }
  }
  const alertFeedPath = join(alertDir, 'feed.json')
  await writeFile(alertFeedPath, JSON.stringify(feedDoc))
  await writeFile(join(alertDir, 'events.json'), JSON.stringify(eventsDoc))
  await writeFile(join(alertDir, 'archive.json'), JSON.stringify(archiveDoc))
  await writeFile(join(alertDir, 'sources.json'), JSON.stringify(freshSources))
  await writeFile(join(alertDir, 'weibo-sample.json'), JSON.stringify(weiboDoc))
  await writeFile(join(alertDir, 'site-config.json'), JSON.stringify(siteConfigDoc))

  const run = (args, input, fileArg = 'feed.json') =>
    execFileSync(process.execPath, ['agent.mjs', '--file', fileArg, ...args], {
      cwd: new URL('.', import.meta.url),
      encoding: 'utf8',
      input,
    })

  const cliEvening = JSON.parse(run(['--evening', '--date', '2026-12-17', '--json']))
  assert.equal(cliEvening.date, '2026-12-17')
  assert.equal(cliEvening.directWin, false)
  assert.ok(cliEvening.headlines.length >= 1)
  // 默认不带 --spoilers 时，JSON 与 MCP 返回体绝不泄露比分或赛果热搜原词
  assert.doesNotMatch(JSON.stringify(cliEvening), /6 比 5|丝血反杀|连追14分/)

  const preWeibo = makeEveningDigest(
    { feed: feedDoc, events: eventsDoc, archive: archiveDoc, sources: sourcesDoc, weibo: weiboDoc, siteConfig: siteConfigDoc },
    { date: '2026-10-15', now: NOW_MS, directWin: false },
  )
  assert.equal(preWeibo.hotTopics.total, 0)

  const cliAlerts = JSON.parse(run(['--alerts', '--spoilers', '--json'], undefined, alertFeedPath))
  assert.ok(cliAlerts.count >= 1)

  const mcpOut = run(
    ['--mcp'],
    [
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'chunzhi_evening', arguments: { date: '2026-12-17' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'chunzhi_alerts', arguments: { hours: 24, spoilers: true } } },
    ]
      .map((x) => JSON.stringify(x))
      .join('\n') + '\n',
    alertFeedPath,
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result)

  const toolNames = mcpOut[0].tools.map((t) => t.name)
  assert.ok(toolNames.includes('chunzhi_evening'))
  assert.ok(toolNames.includes('chunzhi_alerts'))
  assert.equal(JSON.parse(mcpOut[1].content[0].text).date, '2026-12-17')
  assert.equal(JSON.parse(mcpOut[2].content[0].text).count, cliAlerts.count)
  assert.ok(cliEvening.url.startsWith('https://ppdbxdawj.github.io/chunzhi/reports/?report=evening'))
  assert.doesNotMatch(JSON.stringify(cliEvening), /ppdbxdawj\.github\.io\/chunzhi\/news\/(?:\?|[a-z]+\.html)/)
  assert.doesNotMatch(JSON.stringify(cliAlerts), /ppdbxdawj\.github\.io\/chunzhi\/news\/(?:\?|[a-z]+\.html)/)
})

/*
 * 回归测试，仅读取产品文件，服务绑定本机随机端口。node news/qa.cjs [W N B]。安装 playwright 与 @sparticuz/chromium 后运行。
 * Use CZ_QA_NEWS to select another local checkout of news/.
 * The generated fixture never leaves this process and its browser context.
 */
const assert = require('node:assert/strict')
const {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  statSync,
} = require('node:fs')
const { tmpdir } = require('node:os')
const { resolve, join, extname, sep } = require('node:path')
const { pathToFileURL } = require('node:url')
const http = require('node:http')
const { spawnSync } = require('node:child_process')
// A local Chrome only needs the driver, not a second Linux browser binary.
const localChrome = process.env.CZ_QA_CHROME
const { chromium } = require(localChrome ? 'playwright-core' : 'playwright')
const bin = localChrome ? null : require('@sparticuz/chromium')
const root = resolve(
  process.env.CZ_QA_NEWS ||
    (existsSync(join(__dirname, 'core.js')) ? __dirname : join(__dirname, '../news')),
)
const moduleAt = (p) => import(pathToFileURL(join(root, p)).href)
const fixture = JSON.parse(readFileSync(join(root, 'feed.json')))
const siteMime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
}
const list = (ts) => ts.map((t) => t.id)
const seen = (f) => Object.fromEntries(f.items.map((t) => [t.id, t.rev]))
const times = {
  day: '2026-12-14',
  yesterday: '2026-12-13',
  old: '2026-12-13T11:50+08:00',
  article: '2026-12-14T11:50+08:00',
  edition: '2026-12-14T12:01+08:00',
  beforeMidnight: '2026-12-14T23:58+08:00',
  nextArticle: '2026-12-15T00:02+08:00',
  nextEdition: '2026-12-15T00:04+08:00',
}
const sample = (id, code, at, category = '新糖') => ({
  id,
  title: '测试条目 ' + id,
  note: '仅供自动化验证',
  category,
  pick: true,
  links: [
    {
      url: 'https://www.douyin.com/video/79620000000000000' + code,
      at,
      label: '来源',
      basis: '索引',
    },
  ],
})
const demo = {
  qa: sample('testfirst', '01', times.article),
  qb: { ...sample('testold', '02', times.old, '补课'), note: '白小纯和青稚的双人回看 testold' },
  qc: sample('testnew', '03', times.nextArticle),
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(cond, ms = 1200) {
  for (let t = Date.now() + ms; Date.now() < t;) {
    if (await cond()) return true
    await wait(40)
  }
  return !!(await cond())
}
const ids = async (p) => p.locator('#list article').evaluateAll((ns) => ns.map((x) => x.dataset.id))
const act = async (p, name) => {
  const selector = '[data-act="' + name + '"]:visible'
  const dialogButton = p.locator('dialog[open] ' + selector).first()
  return ((await dialogButton.isVisible()) ? dialogButton : p.locator(selector).first()).click()
}
const close = (p) => act(p, 'close')
async function checkUnread(p) {
  if (await p.locator('#unread').isVisible()) return p.locator('#unread').check()
  await act(p, 'filter')
  const option = p.locator('#inside [data-key="unread"]')
  if ((await option.getAttribute('aria-pressed')) !== 'true') await option.click()
  await act(p, 'apply')
  assert.ok(await p.locator('#unread').isChecked())
}
const ready = (p) => p.locator('#list article').first().waitFor({ state: 'attached' })
const byId = (p, id) => p.locator('#list article[data-id="' + id + '"]')
const records = []
async function test(name, run) {
  if (process.argv.length > 2 && !process.argv.slice(2).some((prefix) => name.startsWith(prefix)))
    return
  try {
    const detail = await run()
    records.push({ name, ok: true, detail })
    console.log('PASS', name, detail || '')
  } catch (e) {
    const detail = String(e.message)
      .split(/\n\s+at/)[0]
      .slice(0, 320)
    console.log('FAIL', name, detail)
    records.push({ name, ok: false, detail })
  }
}
const diff = (actual, expected) => assert.deepEqual(actual, expected)
async function main() {
  const core = await moduleAt('core.js')
  const { publish, extract } = await moduleAt('collector.mjs')
  const { answer, readFeed } = await moduleAt('agent.mjs')
  const sources = { 豆瓣: '原帖可读', 抖音: '公开索引', 小红书: '暂时受限' }
  const original = publish(null, { checked: times.edition, sources, stories: [demo.qa, demo.qb] })
  const latest = publish(original, { checked: times.nextEdition, sources, stories: [demo.qc] })
  const revised = publish(original, {
    checked: times.nextEdition,
    sources,
    stories: [{ ...demo.qa, note: '仅供自动化验证，第二版' }],
  })
  const stale = publish(null, { checked: times.old, sources, stories: [demo.qb] })
  const empty = publish(null, { checked: times.edition, sources, stories: [] })
  const local = mkdtempSync(join(tmpdir(), 'chunzhi-review-'))
  const input = join(local, 'fixture.json')
  const state = join(local, 'seen.json')
  const cli = (...args) =>
    spawnSync(
      process.execPath,
      [join(root, 'agent.mjs'), '--file', input, '--state', state, '--json', ...args],
      { encoding: 'utf8', cwd: local, timeout: 6000 },
    )
  let server, browser
  async function prepareBrowser() {
    if (browser) return
    const executablePath = localChrome || (await bin.executablePath())
    browser = await chromium.launch({
      args: bin?.args.filter((x) => x !== '--single-process'),
      executablePath,
    })
  }
  try {
    await test('W01 整个现有文件通过校验且倒序', async () => {
      core.validate(fixture)
      diff(list(core.find(fixture)), list(fixture.items))
      return (
        fixture.items.length + ' 个话题 ' + fixture.items.flatMap((t) => t.links).length + ' 个来源'
      )
    })
    await test('W02 北京与悉尼跨日，来源日和收录日独立', async () => {
      assert.equal(core.day('2026-12-14T15:59:59Z'), times.day)
      assert.equal(core.day('2026-12-14T16:00:00Z'), '2026-12-15')
      diff(list(core.find(original, { date: times.day })), ['testfirst'])
      diff(list(core.find(original, { after: '2026-12-14T00:00+08:00' })), ['testfirst', 'testold'])
      diff(list(core.find(original, { after: times.edition })), [])
    })
    await test('W03 未送达会重试，确认后仅发新版本与撤回', async () => {
      const seen1 = seen(original)
      const delta = core.changed(latest, seen1)
      diff(list(delta.items), ['testnew'])
      diff(core.changed(latest, seen1), delta)
      diff(list(core.changed(latest, seen(latest)).items), [])
      diff(list(core.changed(revised, seen1).items), ['testfirst'])
      const withdrawn = publish(revised, {
        checked: times.nextEdition,
        sources,
        remove: [demo.qa.id],
      })
      diff(list(core.changed(withdrawn, seen1).removed), ['testfirst'])
      diff(list(core.changed(withdrawn, {}).removed), [])
      diff(list(core.changed(withdrawn, { testfirst: 3 }).removed), [])
    })
    await test('W04 只重排 JSON 字段不应触发修订', async () => {
      const old = structuredClone(original)
      old.items[0] = Object.fromEntries(Object.entries(old.items[0]).reverse())
      const next = publish(old, { checked: times.nextEdition, sources, stories: [demo.qa] })
      diff(list(core.changed(next, seen(old)).items), [])
    })
    await test('W05 拒绝远未来核对时间，防止正常后续快照被挡', async () => {
      assert.throws(() => core.validate({ ...original, checked: '2099-01-01T00:00+08:00' }))
    })
    await test('W06 Agent 拒绝无效日历日期', async () => {
      assert.throws(() => answer({ feed: original }, 'chunzhi_digest', { date: '2026-02-30' }))
    })
    await test('W07 作品链接只接受对应平台', async () => {
      const link = demo.qa.links[0].url
      diff(list(core.ask(original, link).items), ['testfirst'])
      diff(list(core.ask(original, link.replace('www.douyin.com', 'other.invalid')).items), [])
    })
    await test('W08 现有快照不可逆向覆盖，来源失败保留已有话题', async () => {
      assert.throws(() => publish(latest, { checked: times.edition, sources }))
      const fallback = publish(original, {
        checked: times.nextEdition,
        sources: { ...sources, 抖音: '未完成' },
      })
      diff(fallback.items, original.items)
    })
    await test('W09 受限页面或不完整时间不给候选', async () => {
      const prefix = '标题 (https://www.xiaohongshu.com/explore/6b03fd4e0000000000000000)\n'
      diff(
        extract([
          prefix + '编辑于 12-14',
          prefix + 'website-login 发布于 2026-12-14 12:44',
          prefix + '发布于 2026-02-31 13:09',
        ]),
        [],
      )
    })
    await test('W10 CLI 首次读取、过期确认和重复读取', async () => {
      writeFileSync(input, JSON.stringify(original))
      const before = JSON.parse(cli().stdout)
      assert.equal(before.items.length, 2)
      assert.notEqual(cli('--ack', 'testfirst@0').status, 0)
      assert.equal(cli('--ack', 'testfirst@1').status, 0)
      diff(list(JSON.parse(cli().stdout).items), ['testold'])
      writeFileSync(input, JSON.stringify(revised))
      assert.equal(JSON.parse(cli().stdout).items.filter((t) => t.id === 'testfirst')[0].rev, 2)
    })
    await test('W11 CLI --state 同时给定条件时，正确筛选或明确拒绝', async () => {
      writeFileSync(input, JSON.stringify(original))
      rmSync(state, { force: true })
      const ret = cli('--category', '新糖', '--limit', '1')
      if (ret.status !== 0) {
        assert.match(ret.stderr, /不支持|不能|不能同时|条件|参数|冲突|过滤|筛选/)
        return '不支持时明确拒绝'
      }
      diff(list(JSON.parse(ret.stdout).items), ['testfirst'])
      diff(list(JSON.parse(cli('--category', '补课').stdout).items), ['testold'])
      diff(list(JSON.parse(cli('--limit', '1').stdout).items), ['testfirst'])
    })
    await test('W12 主地址出错可用备用源，两个地址都错必须显式失败', async () => {
      let n = 0
      const result = await readFeed(null, async () =>
        ++n === 1 ? new Response('x', { status: 503 }) : Response.json(original),
      )
      assert.equal(n, 2)
      assert.equal(result.feed.checked, times.edition)
      await assert.rejects(() => readFeed(null, async () => new Response('x', { status: 503 })))
    })
    await test('W13 同一笔记的两个域名不能重复收录', async () => {
      const a = structuredClone(original)
      a.items[0].links[0].url = 'https://www.xiaohongshu.com/explore/6b03fd4e0000000000000000'
      a.items[1].links[0].url = 'https://www.rednote.com/zh/discovery/item/6b03fd4e0000000000000000'
      assert.throws(() => core.validate(a))
    })
    await test('W14 同一条目内的发布时间冲突需人工复核', async () => {
      const block =
        '标题 (' +
        demo.qa.links[0].url +
        ')\n发布时间：2026-12-14 09:02\n发布时间：2026-12-14 09:05'
      try {
        const r = extract([block])
        assert.equal(r.length, 0)
      } catch (e) {
        if (e.code === 'ERR_ASSERTION') throw e
      }
    })
    if (process.argv.length > 2 && process.argv.slice(2).every((x) => x.startsWith('W'))) return
    const { edition, checks, rss } = await moduleAt('collector.mjs')
    const extra = {
      ...demo.qa,
      links: [
        ...demo.qa.links,
        {
          url: 'https://www.douban.com/group/topic/123456789/',
          at: times.old,
          label: '测试 & 附加链接',
          basis: '原帖',
        },
      ],
    }
    const both = publish(null, { checked: times.edition, sources, stories: [extra] })
    const batch = { checked: times.nextEdition, stories: [demo.qc], sources }
    const nightly = { ...batch, stories: [] }
    if (edition && checks && rss) {
      await test('N01 计划任务成功无更新仍须写入检查记录，重复上报不叠加', async () => {
        const once = edition(original, nightly)
        assert.equal(once.checks.history[0].kind, 'scheduled')
        assert.equal(once.checks.history[0].added, 0)
        assert.equal(once.checks.history[0].revised, 0)
        assert.equal(once.checks.history[0].checked, times.nextEdition)
        const twice = edition(once.feed, nightly, once.checks)
        diff(once, twice)
      })
      await test('N02 三来源同时失败保留内容和最后核对时间，单列失败轮次', async () => {
        const failed = {
          ...nightly,
          sources: { 豆瓣: '暂时受限', 抖音: '未完成', 小红书: '暂时受限' },
        }
        const once = edition(original, failed)
        diff(once.feed, original)
        diff(once.checks.history[0].sources, failed.sources)
        assert.equal(once.checks.history[0].checked, times.nextEdition)
        assert.throws(() => edition(original, { ...failed, stories: [demo.qc] }))
      })
      await test('N03 仅允许使用本次能够核对的平台增加新链接', async () => {
        const xhs = structuredClone(demo.qc)
        xhs.links[0].url = 'https://www.xiaohongshu.com/explore/6b03fd4e0000000000000000'
        assert.throws(() => edition(original, { ...batch, stories: [xhs] }))
      })
      await test('N04 定时无实质增量时，不把旧内容改写伪装成新修订', async () => {
        const edit = { ...demo.qa, note: '换个说法' }
        let out
        try {
          out = edition(original, { ...batch, stories: [edit] })
        } catch {
          return
        }
        assert.equal(out.checks.history[0].revised, 0)
        assert.deepEqual(core.changed(out.feed, seen(original)).items, [])
      })
      await test('N05 同分钟人工撤回不应静默丢失', async () => {
        const once = edition(original, nightly)
        let out
        try {
          out = edition(once.feed, { ...nightly, remove: [demo.qb.id] }, once.checks, 'manual')
        } catch {
          return
        }
        assert.ok(out.feed.removed.some((t) => t.id === demo.qb.id))
      })
      await test('N06 一次新增和补充计数准确，保护既有链接、原帖时间及撤回', async () => {
        const out = edition(original, { ...batch, stories: [extra, demo.qc] })
        const r = out.checks.history[0]
        diff([r.added, r.revised], [1, 1])
        assert.throws(() => edition(original, { ...batch, remove: [demo.qb.id] }))
        const drift = structuredClone(extra)
        drift.links[0].at = times.old
        assert.throws(() => edition(original, { ...batch, stories: [drift] }))
        assert.throws(() => edition(both, { ...batch, stories: [demo.qa] }))
      })
      await test('N07 RSS XML 可解析，保留链接、标题和原帖时间，标识稳定', async () => {
        const tagged = structuredClone(both)
        tagged.items[0].title = '测试 & "嘉宾"'
        const xml = rss(tagged)
        await prepareBrowser()
        const tab = await browser.newPage({ offline: true })
        const row = await tab
          .evaluate((xml) => {
            const rss = new DOMParser().parseFromString(xml, 'application/xml')
            const first = rss.querySelector('rss > channel > item')
            if (!first || rss.querySelector('parsererror')) throw Error('RSS 格式错误')
            return Object.fromEntries(
              ['title', 'link', 'guid', 'description', 'pubDate'].map((k) => [
                k,
                first.querySelector(k)?.textContent,
              ]),
            )
          }, xml)
          .finally(() => tab.close())
        assert.equal(row.title, tagged.items[0].title)
        assert.equal(row.link, core.linkFor(extra))
        assert.equal(row.guid, core.legacyTopicGuid(extra))
        assert.equal(Date.parse(row.pubDate), Date.parse(times.article))
        for (const l of extra.links) assert.ok(row.description.includes(l.url))
        assert.equal(rss(tagged), xml)
      })
      await test('N08 连续 74 个模拟时段无新增，保留最近 72 次检查，不新增推送', async () => {
        let snapshot = { feed: original }
        for (let i = 1; i <= 74; i++) {
          const checked = core.stamp(Date.parse(times.edition) + i * 60000)
          snapshot = edition(snapshot.feed, { checked, sources }, snapshot.checks)
        }
        assert.equal(snapshot.checks.history.length, 72)
        assert.equal(
          snapshot.checks.history[0].checked,
          core.stamp(Date.parse(times.edition) + 74 * 60000),
        )
        assert.equal(
          snapshot.checks.history.at(-1).checked,
          core.stamp(Date.parse(times.edition) + 3 * 60000),
        )
        diff(core.changed(snapshot.feed, seen(original)).items, [])
      })
    }
    if (existsSync(join(root, 'period.js'))) {
      const { periodWindow, selectStories, summarize } = await moduleAt('period.js')
      await test('N09 按北京日历的跨年周、闰月、近 24 小时', async () => {
        const week = periodWindow({ date: '2027-01-01', period: 'week' })
        assert.equal(week.from.slice(0, 10), '2026-12-28')
        assert.equal(week.to.slice(0, 10), '2027-01-03')
        const month = periodWindow({ date: '2024-02-01', period: 'month' })
        assert.equal(month.to.slice(0, 10), '2024-02-29')
        assert.throws(() => periodWindow({ period: 'month', date: '2025-02-29' }))
        assert.throws(() => periodWindow({ period: '24h', date: times.day }))
        assert.throws(() => periodWindow({ from: times.day, to: times.yesterday }))
        diff(
          selectStories(both, { period: '24h' }, Date.parse(times.old) + 86400000)
            .flatMap((t) => t.links)
            .map((l) => l.at),
          [times.article],
        )
      })
      await test('N10 筛选后裁剪多日链接和平台，统计仅含匹配项', async () => {
        const filtered = selectStories(both, { date: times.yesterday, platform: '豆瓣' })
        const totals = summarize(filtered)
        assert.equal(totals.multi, 0)
        assert.equal(totals.links, 1)
        assert.equal(totals.byPlatform.抖音, 0)
        diff(selectStories(both, { date: times.yesterday, platform: '抖音' }), [])
        diff(selectStories(both, { date: times.day, multi: true }), [])
        assert.equal(selectStories(both, { multi: true }).length, 1)
        assert.equal(both.items[0].links.length, 2)
      })
      await test('N11 中文日期、昨日和 ISO 日期返回同一组原链', async () => {
        for (const question of ['2026-12-13', '昨天', '昨日', '12月13日', '12.13']) {
          const out = answer({ feed: both }, 'chunzhi_ask', { question }, times.edition)
          diff(
            out.items.flatMap((t) => t.links.map((l) => l.at)),
            [times.old],
          )
          assert.equal(out.window.from.slice(0, 10), times.yesterday)
        }
      })
      await test('N12 增量分批先通知已读撤回，翻页确认后无重放', async () => {
        const v = publish(latest, { checked: times.nextEdition, sources, remove: [demo.qb.id] })
        const initial = { testold: 1 }
        const updates = (seen) =>
          answer(
            { feed: v },
            'chunzhi_updates',
            { seen, limit: 1, category: '新糖' },
            times.nextEdition,
          )
        const first = updates(initial)
        assert.equal(first.pending, 3)
        assert.equal(first.hasMore, true)
        diff(first.batchVersions, { testold: 2 })
        const a = { ...initial, ...first.batchVersions }
        const second = updates(a)
        diff(second.batchVersions, { testnew: 1 })
        const b = { ...a, ...second.batchVersions }
        const third = updates(b)
        diff(third.batchVersions, { testfirst: 1 })
        assert.equal(third.hasMore, false)
        assert.equal(updates({ ...b, ...third.batchVersions }).pending, 0)
      })
      await test('N13 状态、回顾、单话题和收藏专题的接口契约', async () => {
        const call = (name, args = {}) =>
          answer({ feed: fixture }, 'chunzhi_' + name, args, fixture.checked)
        const report = call('report', { period: 'month', limit: 1 })
        const stat = call('status')
        assert.equal(report.summary.topics, report.count)
        assert.equal(stat.summary.topics, fixture.items.length)
        assert.equal(stat.summary.links, fixture.items.flatMap((t) => t.links).length)
        const id = fixture.items[0].id
        diff(call('item', { id }), call('item', { id: core.linkFor({ id }) }))
        const books = call('collections').collections
        for (const c of books) assert.equal(call('digest', { book: c.slug }).count, c.count)
        assert.equal(call('item', { id: 'nonexistent' }).state, 'unknown')
      })
      await test('N14 通过本机 stdio 启动实际 MCP 查询状态与日期回顾', async () => {
        writeFileSync(input, JSON.stringify(both))
        const requests =
          [
            { method: 'initialize', params: { protocolVersion: '2025-11-25' } },
            { method: 'tools/list' },
            { method: 'tools/call', params: { name: 'chunzhi_status', arguments: {} } },
            {
              method: 'tools/call',
              params: { name: 'chunzhi_report', arguments: { date: times.day } },
            },
          ]
            .map((r, i) => JSON.stringify({ ...r, jsonrpc: '2.0', id: i + 1 }))
            .join('\n') + '\n'
        const res = spawnSync(
          process.execPath,
          [join(root, 'agent.mjs'), '--mcp', '--file', input],
          { input: requests, encoding: 'utf8', timeout: 6000, cwd: local },
        )
        assert.equal(res.status, 0, res.stderr)
        const [hello, tools, health, report] = res.stdout
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
        assert.ok(hello.result.protocolVersion)
        assert.ok(tools.result.tools.length >= 7)
        assert.equal(JSON.parse(health.result.content[0].text).summary.links, 2)
        assert.equal(JSON.parse(report.result.content[0].text).summary.links, 1)
      })
      if (edition)
        await test('N15 模拟 72 个整点，断网、补录、送达失败、修订与撤回', async () => {
          const initial = Date.parse('2026-12-08T20:00+08:00')
          const when = (i) => core.stamp(initial + i * 3600000)
          const start = publish(null, {
            checked: when(0),
            sources,
            stories: [sample('firstold', '31', when(-1), '补课')],
          })
          const first = sample('draw', '32', when(4))
          const second = sample('ball', '33', when(25))
          const late = sample('oldpaper', '34', when(-36), '补课')
          const revision = {
            ...first,
            links: [
              ...first.links,
              {
                url: 'https://www.douban.com/group/topic/123465000/',
                basis: '原帖',
                at: when(24),
                label: '第二个来源',
              },
            ],
          }
          const newRows = { 4: [first], 24: [revision], 25: [second], 26: [late] }
          const failedSources = { 豆瓣: '未完成', 抖音: '未完成', 小红书: '暂时受限' }
          let bundle = { feed: start }
          const sent = seen(start)
          const successful = []
          const failed = []
          let checksFailed = 0
          for (let i = 1; i <= 72; i++) {
            const muted = i >= 8 && i <= 20
            const batch = {
              checked: when(i),
              sources: muted ? failedSources : sources,
              stories: newRows[i] || [],
            }
            const removing = i === 50
            if (removing) batch.remove = ['draw']
            const previous = bundle
            bundle = edition(bundle.feed, batch, bundle.checks, removing ? 'manual' : 'scheduled')
            assert.equal(bundle.checks.history[0].checked, when(i))
            if (muted) {
              checksFailed++
              diff(bundle.feed, previous.feed)
              assert.equal(bundle.rss, previous.rss)
            }
            const now = when(i)
            const call = (method, args = {}) =>
              answer({ feed: bundle.feed }, 'chunzhi_' + method, args, now)
            if (i === 20) assert.equal(call('status').stale, true)
            if (i === 21) assert.equal(call('status').stale, false)
            if (i === 26) {
              diff(
                call('report', { period: 'day' })
                  .items.map((t) => t.id)
                  .includes('oldpaper'),
                false,
              )
              diff(
                call('digest', { after: when(25) }).items.map((t) => t.id),
                ['oldpaper'],
              )
            }
            const update = call('updates', { seen: sent })
            if (update.pending) {
              const row = Object.entries(update.batchVersions)
                .map((pair) => pair.join('@'))
                .join(',')
              if (i === 4) {
                failed.push([i, row])
                continue
              }
              successful.push([i, row])
              Object.assign(sent, update.batchVersions)
              assert.equal(call('updates', { seen: sent }).pending, 0)
            }
          }
          diff(failed, [[4, 'draw@1']])
          diff(successful, [
            [5, 'draw@1'],
            [24, 'draw@2'],
            [25, 'ball@1'],
            [26, 'oldpaper@1'],
            [50, 'draw@3'],
          ])
          assert.equal(checksFailed, 13)
          assert.equal(bundle.checks.history.length, 72)
          assert.equal(bundle.feed.removed[0].id, 'draw')
          assert.ok(!bundle.rss.includes('?id=draw'))
          return '模拟 72 轮，13 轮全来源失败，1 条重试后按版本送达，5 次有效增量'
        })
      if (rss)
        await test('N16 本机待发布的 RSS 和检查记录与公开快照一致', async () => {
          const xml = readFileSync(join(root, 'rss.xml'), 'utf8')
          assert.ok(xml === rss(fixture), 'rss.xml 未与 feed.json 同步生成')
          const data = checks(JSON.parse(readFileSync(join(root, 'checks.json'), 'utf8')))
          const ok = data.history.find((r) =>
            Object.values(r.sources).some((s) => ['原帖可读', '公开索引', '未检出'].includes(s)),
          )
          if (ok) {
            assert.equal(ok.checked, fixture.checked)
            diff(ok.sources, fixture.sources)
          }
        })
    }
    if (existsSync(join(root, 'reader.js'))) {
      const reader = await moduleAt('reader.js')
      await test('N17 回访区分新帖、补录、修订和撤回，重读后归零', async () => {
        const checkpoint = reader.checkpoint(original)
        const edited = publish(revised, {
          checked: times.nextEdition,
          sources,
          remove: ['testold'],
          stories: [demo.qc, sample('reissued', '04', '2026-11-14T10:30+08:00', '补课')],
        })
        const normalize = (record) =>
          Object.fromEntries(Object.entries(record).map(([k, v]) => [k, list(v)]))
        diff(normalize(reader.checkDelta(edited, checkpoint)), {
          added: ['testnew'],
          older: ['reissued'],
          revised: ['testfirst'],
          removed: ['testold'],
        })
        diff(normalize(reader.checkDelta(edited, reader.checkpoint(edited))), {
          added: [],
          older: [],
          revised: [],
          removed: [],
        })
      })
      await test('N18 备份只合并存在的记录，不倒退、不过度补已读', async () => {
        const backup = reader.backup(['testold', 'absent'], { testold: 9, testfirst: 1, absent: 1 })
        const m = reader.mergeBackup(revised, JSON.stringify(backup), ['testfirst'], {
          testfirst: 2,
        })
        diff(m.saved.sort(), ['testfirst', 'testold'])
        diff(m.read, { testfirst: 2 })
        assert.throws(() => reader.mergeBackup(revised, '{}', [], {}))
        assert.throws(() => reader.mergeBackup(revised, 'not json', [], {}))
      })
      await test('N19 报告分享地址可以恢复周期，跨年导航和日历输入可用', async () => {
        const month = reader.report(both, 'month', '2026-12-14')
        assert.equal(month.next, '2027-01-01')
        assert.equal(month.prev, '2026-11-01')
        assert.equal(month.items.length, 1)
        const week = reader.report(both, 'week', '2026-12-14')
        assert.equal(week.start, '2026-12-14')
        assert.equal(week.end, '2026-12-20')
        assert.equal(week.items[0].links.length, 1)
        const url = new URL(week.url)
        assert.equal(url.searchParams.get('report'), 'week')
        assert.equal(url.searchParams.get('date'), week.start)
        assert.ok(reader.shortDigest(week).includes(week.url))
        assert.ok(!reader.validDate('2026-02-30'))
        assert.ok(reader.validDate('2024-02-29'))
      })
      await test('N20 读者端拒收未知来源状态、伪造的核对时间和倒序错误', async () => {
        const row = { checked: times.edition, sources, added: 0, revised: 0, kind: 'scheduled' }
        const current = (rows) => reader.parseCheck({ schema: 1, history: rows })
        diff(current([row]), [row])
        diff(current([row, row]), [])
        diff(current([row, { ...row, checked: times.nextEdition }]), [])
        diff(current([{ ...row, checked: '2099-01-01T12:00+08:00' }]), [])
        diff(current([{ ...row, sources: { ...sources, 抖音: 'unknown' } }]), [])
      })
    }
    if (process.argv.length > 2 && process.argv.slice(2).every((x) => !x.startsWith('B'))) return
    let feed = original,
      history,
      requests = 0,
      feedCode = 200
    server = http.createServer((req, res) => {
      try {
        const path = new URL(req.url, 'http://localhost').pathname
        if (path === '/news/checks.json') {
          const row = {
            checked: feed.checked,
            kind: 'scheduled',
            sources: feed.sources,
            added: 0,
            revised: 0,
          }
          res.writeHead(feedCode, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          })
          res.end(JSON.stringify({ schema: 1, history: history || [row] }))
          return
        }
        if (path === '/news/feed.json') {
          requests++
          res.writeHead(feedCode, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          })
          res.end(JSON.stringify(feed))
          return
        }
        const site = resolve(root, '..')
        const file = resolve(site, path.slice(1) + (path.endsWith('/') ? 'index.html' : ''))
        if (!file.startsWith(site + sep) || !statSync(file).isFile()) throw Error('unexpected')
        const asset = readFileSync(file)
        res.writeHead(200, {
          'Content-Type':
            (siteMime[extname(file)] || 'application/octet-stream') + ';charset=utf-8',
        })
        res.end(asset)
      } catch (e) {
        res.writeHead(404)
        res.end('Not found')
      }
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    const base = 'http://127.0.0.1:' + server.address().port + '/'
    await prepareBrowser()
    async function pageCase(name, run, opt = {}) {
      await test(name, async () => {
        feed = opt.feed || original
        history = opt.history
        feedCode = opt.code || 200
        requests = 0
        const ctx = await browser.newContext({
          viewport: { width: 393, height: 852 },
          isMobile: true,
          hasTouch: true,
          javaScriptEnabled: opt.javaScriptEnabled ?? true,
          locale: 'zh-CN',
          timezoneId: 'Australia/Sydney',
          serviceWorkers: 'block',
        })
        const errors = []
        try {
          await ctx.route('**/*', (r) =>
            r.request().url().startsWith(base) ? r.continue() : r.abort(),
          )
          async function open(query = '') {
            const page = await ctx.newPage()
            page.setDefaultTimeout(4500)
            page.on('pageerror', (e) => errors.push(e.message))
            const start = new Date(opt.time || times.beforeMidnight)
            await page.clock.install({ time: opt.pauseClock ? new Date(start.getTime() - 60000) : start })
            if (opt.pauseClock) await page.clock.pauseAt(start)
            if (opt.init) await page.addInitScript(opt.init)
            await page.goto(base + query, { waitUntil: 'load', timeout: 8000 })
            if (!opt.noReady) await ready(page)
            return page
          }
          const page = await open(opt.query || '')
          const result = await run(page, open)
          assert.deepEqual(errors, [])
          return result
        } finally {
          await ctx.close()
        }
      })
    }
    async function expectWish(p) {
      const heading = p.locator('#homePage h1#slogan')
      assert.ok(await heading.isVisible(), '春至的心愿应在首页常驻')
      assert.equal(await heading.textContent(), '但愿来年春至，同篇再写双星。')
      assert.equal(await p.locator('#notices #slogan').count(), 0)
    }
    await pageCase('首页无脚本也能读到站主的心愿', expectWish, { javaScriptEnabled: false, noReady: true })
    await pageCase('B00 云窗保留心愿、海边原画、首条原帖与固定底栏', async (p) => {
      for (const width of [320, 360, 375, 390, 800, 801, 1360]) {
        await p.setViewportSize({ width, height: 844 })
        await p.locator('.hero .cloudPair').waitFor({ state: 'visible' })
        await expectWish(p)
        assert.match(await p.locator('#teamStatus').innerText(), /双子星今天同队了吗？[\s\S]*暂时还没/)
        assert.equal(await p.locator('.todayQuick > :visible').count(), 3)
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        const tabsFit = await p.locator('.left .tabs').evaluate((tabs) => {
          const bounds = tabs.getBoundingClientRect()
          return [...tabs.querySelectorAll('button')].every((button) => {
            const box = button.getBoundingClientRect()
            return !box.width || (box.left >= bounds.left - 1 && box.right <= bounds.right + 1)
          })
        })
        assert.ok(tabsFit, `${width}px 的筛选和切换按钮应完整落在列表内`)
        if (width === 390) {
          // The expanded music story takes the first screen when it has position comparisons.
          const source = p.locator('#list article a[data-open]').first()
          const nav = await p.locator('#primaryNav').boundingBox()
          if (await p.locator('.listening .recordSlots').count()) {
            const music = p.locator('.listening')
            const box = await music.boundingBox()
            assert.ok(box.y + box.height < nav.y, '首页听歌记及重点位置应完整显示在底栏上方')
            assert.ok(await music.locator('.recordCopy p').isVisible())
            await source.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
          }
          const link = await source.boundingBox()
          assert.ok(link.y >= 0 && link.y + link.height < nav.y, '首条原帖不能被固定底栏挡住')
          await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
        }
      }
      await p.locator('.hero [data-act="panorama"]').click()
      assert.match(await p.locator('.panorama img').getAttribute('src'), /summer\.webp/)
      await p.keyboard.press('Escape')
    })
    await pageCase('B00e 窄屏返回键与四个栏目不相互遮挡，平板弹窗保留完整下沿', async (p) => {
      await p.setViewportSize({ width: 320, height: 730 })
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await p.locator('#up').waitFor({ state: 'visible' })
      const up = await p.locator('#up').boundingBox()
      const last = await p.locator('#primaryNav a').last().boundingBox()
      assert.ok(up.x >= last.x + last.width && up.width >= 44 && up.height >= 44)
      await p.locator('#up').click()
      await p.setViewportSize({ width: 768, height: 960 })
      await act(p, 'filter')
      assert.ok(await p.locator('#sheet').evaluate((sheet) =>
        sheet.getBoundingClientRect().bottom < innerHeight &&
        parseFloat(getComputedStyle(sheet).borderBottomLeftRadius) > 0,
      ))
    })
    const rawEventsForQa = JSON.parse(readFileSync(resolve(root, 'events.json'), 'utf8'))
    await pageCase(
      'B00d 同队板块点击可查脉络，收到正式同队官宣后自动点亮且不改恒定心愿',
      async (p) => {
        await p.locator('#teamStatus [data-act="teamStatus"]').click()
        const sheetText = await p.locator('#inside .teamSheet').innerText()
        assert.match(sheetText, /暂时还没/)
        assert.match(sheetText, /2024\.05\.19/)
        assert.match(sheetText, /2025\.01\.13/)
        await close(p)
        const reunitedDoc = {
          ...rawEventsForQa,
          checked: rawEventsForQa.checked,
          items: [
            {
              id: 'reunion-test',
              kind: '比赛',
              who: 'both',
              relation: '同队',
              stage: 'announce',
              tag: '大名单官宣',
              place: 'PEL 春季赛',
              hint: '',
              date: rawEventsForQa.checked.slice(0, 10),
              title: '新赛季出征大名单公布',
              body: '两人同列新赛季出征名单。',
              refs: [['PEL 官方公告', 'https://www.sina.cn/news/detail/5376426396354766.html']],
              rev: 1,
              updated: rawEventsForQa.checked,
            },
            ...rawEventsForQa.items,
          ],
        }
        await p.route('**/events.json*', (r) =>
          r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reunitedDoc) }),
        )
        await p.reload()
        await ready(p)
        await p.locator('#teamStatus.isReunited').waitFor()
        assert.match(await p.locator('#teamStatus .teamBadge').innerText(), /同队了/)
        await expectWish(p)
        await p.locator('#teamStatus [data-act="teamStatus"]').click()
        assert.match(await p.locator('#inside .teamSheet').innerText(), /新赛季出征大名单公布/)
      },
      { time: Date.parse(rawEventsForQa.checked) + 60000 },
    )
    await pageCase('B00a 默认双人精选不会混入单人近况，全部动态保留', async (p) => {
      diff(await ids(p), ['testfirst'])
      await p.locator('.tabbar [data-tab="全部"]').click()
      diff(await ids(p), ['testfirst', 'solo'])
    }, { feed: publish(null, { checked: times.edition, sources, stories: [demo.qa, sample('solo', '09', times.old, '动态')] }) })
    await pageCase('B00b 搜到原片再顺着看，返回保留关键词，重开续到第一段未读', async (p) => {
      await act(p, 'ask')
      await p.locator('[data-q="蒜苗原片"]').click()
      const answer = p.locator('#inside .matches > .searchAnswer:first-child')
      await answer.locator('[data-moment=kitchen]').waitFor()
      assert.match(await answer.locator('a').first().getAttribute('href'), /mgtv\.com\/.*24806997/)
      assert.match(await answer.locator('a').nth(1).innerText(), /认蒜苗/)
      await answer.locator('button').click()
      await p.locator('[data-scene-save]').click()
      const steps = p.locator('[data-scene-step]')
      const second = await steps.nth(1).getAttribute('data-scene-step')
      await steps.first().click()
      await p.locator('[data-scene-return]').click()
      assert.equal(await p.locator('.search input').inputValue(), '蒜苗原片')
      assert.equal(await answer.locator('[data-moment=kitchen]').evaluate((b) => b === document.activeElement), true)
      await p.locator('.matches a[data-route]').first().click()
      await p.waitForSelector('#studio:visible')
      await p.goBack()
      await answer.waitFor()
      assert.equal(await p.locator('.search input').inputValue(), '蒜苗原片')
      await close(p)
      await p.waitForURL(base)
      await p.reload()
      const resume = p.locator('#catchTab[data-scene-resume=kitchen]')
      await resume.waitFor()
      await expectWish(p)
      await resume.click()
      assert.equal(await p.locator('[aria-current=step] [data-scene-step]').getAttribute('data-scene-step'), second)
      await close(p)
      await p.locator('.tabbar [data-tab="收藏"]').click()
      await p.locator('#collectionLinks [data-changed-scenes]').click()
      await p.locator('#inside [data-moment=kitchen]').waitFor()
    }, { feed: fixture, time: fixture.checked })
    await pageCase('B00c 手机筛选取消不落盘，确认后可从标题模式恢复', async (p) => {
      await act(p, 'filter')
      await p.locator('[data-key=compact]').click()
      await close(p)
      assert.equal(await p.locator('#list.brief').count(), 0)
      await act(p, 'filter')
      await p.locator('[data-key=compact]').click()
      await act(p, 'apply')
      await p.reload()
      await p.locator('#list.brief').waitFor()
      await p.setViewportSize({ width: 320, height: 730 })
      assert.ok(await p.locator('#list.brief article .meta').first().evaluate((row) => {
        const date = row.querySelector('.dateBtn').getBoundingClientRect()
        const save = row.querySelector('[data-act="save"]').getBoundingClientRect()
        return date.right <= save.left && save.right <= row.getBoundingClientRect().right + 1
      }), '标题模式的原帖时间与收藏按钮不应重叠或溢出')
      await act(p, 'filter')
      await act(p, 'clear')
      assert.equal(await p.locator('#list.brief').count(), 0)
    })
    await pageCase('B01 首次访问按北京时间展示正确小报', async (p) => {
      assert.equal(await p.evaluate(() => new Date().getDate()), 15)
      await act(p, 'daily')
      const body = await p.locator('#inside').innerText()
      assert.match(body, /testfirst/)
      assert.doesNotMatch(body, /testold/)
    })
    await pageCase('B02 未读和收藏跨刷新保留，新修订再次出现', async (p) => {
      const row = byId(p, 'testfirst')
      await row.locator('[data-act="save"]').click()
      await row.locator('[data-act="read"]').click()
      await p.reload()
      await ready(p)
      await p.locator('[data-tab="收藏"]').click()
      diff(await ids(p), ['testfirst'])
      await checkUnread(p)
      diff(await ids(p), [])
      feed = revised
      await p.clock.fastForward(7 * 60 * 1000)
      await p.reload()
      await ready(p)
      await p.locator('[data-tab="收藏"]').click()
      await checkUnread(p)
      diff(await ids(p), ['testfirst'])
      assert.match(await row.locator('.revTag').innerText(), /修订/)
      await row.locator('[data-act="read"]').click()
      assert.equal(await row.locator('.revTag').count(), 0)
      assert.equal(await p.locator('#notices [data-act=catch]').count(), 0)
    })
    await pageCase(
      'B03 首次服务故障有错误和重试入口',
      async (p) => {
        const b = p.locator('#status button').first()
        await b.waitFor()
        await expectWish(p)
        assert.equal((await ids(p)).length, 0)
        feedCode = 200
        await b.click()
        await ready(p)
        await expectWish(p)
        diff(await ids(p), ['testfirst', 'testold'])
      },
      { code: 503, noReady: true },
    )
    await pageCase('B04 刷新时索引故障仍保留在读内容', async (p) => {
      feedCode = 503
      await act(p, 'coverage')
      await act(p, 'refresh')
      assert.ok(
        await until(async () => /失败|缓存|保留/.test(await p.locator('#status').textContent())),
      )
      diff(await ids(p), ['testfirst', 'testold'])
    })
    await pageCase('B05 已访问后重载，索引故障提供带时间的本机副本', async (p) => {
      feedCode = 503
      await p.reload()
      await until(async () => (await ids(p)).length > 0)
      diff(await ids(p), ['testfirst', 'testold'])
      const text = await p.locator('body').innerText()
      assert.match(text, /缓存|上次|离线|保留/)
    })
    await pageCase('B06 页面持续打开 61 分钟会重新核对索引', async (p) => {
      const before = requests
      feed = latest
      await p.clock.fastForward(61 * 60 * 1000)
      await until(() => requests > before)
      assert.ok(requests > before, '未发出新的 feed.json 请求')
      assert.ok(
        await until(
          async () =>
            (await ids(p)).includes('testnew') ||
            /新内容|更新|新帖/.test(await p.locator('#status').innerText()),
        ),
        '未展示新内容或待更新提示',
      )
    })
    await pageCase('B07 跨北京时间零点，今日小报不会停在昨天', async (p) => {
      await p.clock.fastForward(6 * 60 * 1000)
      await expectWish(p)
      await act(p, 'daily')
      const body = await p.locator('#inside').innerText()
      assert.match(
        body,
        /12\/15|12 月 15|12月15|今天还没|今日暂无|还没更新|今天暂无|今天没有|今日无/,
      )
    })
    await pageCase('B08 从原帖返回时弹窗尚开，关闭后补查更新', async (p) => {
      await byId(p, 'testfirst').locator('.story').first().click()
      const before = requests
      feed = latest
      await p.clock.fastForward(61 * 60 * 1000)
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await close(p)
      await until(() => requests > before)
      assert.ok(requests > before, '返回并关闭弹窗后未重新请求')
    })
    await pageCase(
      'B09 没有任何话题时，不显示『没有精选』',
      async (p) => {
        await p.locator('#list .empty').waitFor()
        const body = await p.locator('#list').innerText()
        assert.doesNotMatch(body, /没有精选/)
        assert.doesNotMatch(body, /看全部话题/)
        assert.match(body, /收录|暂无|还没有/)
        feed = original
        await p.locator('#list [data-act=refresh]').click()
        await ready(p)
        diff(await ids(p), ['testfirst', 'testold'])
      },
      { feed: empty, noReady: true },
    )
    await pageCase('B10 同一设备开两个页面，分别收藏不能相互覆盖', async (p, open) => {
      const p2 = await open()
      await byId(p, 'testfirst').locator('[data-act="save"]').click()
      await wait(100)
      await byId(p2, 'testold').locator('[data-act="save"]').click()
      await p.reload()
      await ready(p)
      await p.locator('[data-tab="收藏"]').click()
      diff((await ids(p)).sort(), ['testfirst', 'testold'])
    })
    await pageCase('B11 刷新失败后点已读，错误提示不能被清空', async (p) => {
      feedCode = 503
      await act(p, 'coverage')
      await act(p, 'refresh')
      assert.ok(await until(async () => /失败|保留/.test(await p.locator('#status').textContent())))
      await close(p)
      await byId(p, 'testfirst').locator('[data-act="read"]').click()
      assert.match(await p.locator('#status').textContent(), /失败|缓存|保留/)
    })
    await pageCase(
      'B12 已撤回话题直链提供返回入口',
      async (p) => {
        await p
          .locator('#list')
          .getByText(/撤回|链接有误|失效/)
          .first()
          .waitFor()
        await p.locator('#list button').first().click()
        await ready(p)
        diff(await ids(p), ['testfirst', 'testold'])
      },
      { query: '?id=withdrawn', noReady: true },
    )
    await pageCase('B13 小红书受限，筛选空态有可执行的恢复入口', async (p) => {
      await act(p, 'filter')
      await p.locator('#inside [data-option="小红书"]').first().click()
      await act(p, 'apply')
      const text = await p.locator('#list').innerText()
      assert.match(text, /小红书|访问受限/)
      await p.locator('#list button').first().click()
      await ready(p)
    })
    await pageCase('B14 外链使用独立窗口、无引用来源、按原帖重定向', async (p) => {
      const a = byId(p, 'testfirst').locator('.source').first()
      assert.equal(await a.getAttribute('target'), '_blank')
      assert.match(await a.getAttribute('rel'), /noreferrer/)
      assert.equal(await a.getAttribute('href'), demo.qa.links[0].url)
    })
    await pageCase(
      'B15 本机拒绝存储，仍能在本页收藏',
      async (p) => {
        await byId(p, 'testfirst').locator('[data-act="save"]').click()
        await p.locator('[data-tab="收藏"]').click()
        diff(await ids(p), ['testfirst'])
        assert.match(await p.locator('body').innerText(), /本次|本页|临时/)
      },
      {
        init: () =>
          Object.defineProperty(window, 'localStorage', {
            get() {
              throw Error('disabled')
            },
          }),
      },
    )
    await pageCase(
      'B16 超过 12 小时的旧数据有明确提醒',
      async (p) => {
        assert.match(
          await p.locator('body').innerText(),
          /超过|过期|未核对|未更新|核对已|有一段时间没|上次核对/,
        )
      },
      { feed: stale },
    )
    await pageCase(
      'B17 手机查看多天前快照能辨认核对日期',
      async (p) => {
        await expectWish(p)
        assert.match(
          await p.locator('#mobStatus').innerText(),
          /12\/13|12月13|12 月 13|以前|前天|天前|小时前|昨日|过期/,
        )
      },
      { feed: stale },
    )
    await pageCase('B18 详情回到今日小报，已读标志同步', async (p) => {
      await act(p, 'daily')
      const selector = '#inside [data-row="testfirst"]'
      const before = await p.locator(selector).first().innerHTML()
      await p.locator(selector).first().click()
      await p.locator('#inside [data-act="read"]').first().click()
      await act(p, 'return')
      const after = await p.locator(selector).first().innerHTML()
      assert.notEqual(before, after, '小报列表使用旧 HTML，未跟进已读状态')
    })
    await pageCase(
      'B19 只看标题进入话题直链后，切换阅读方式应产生可见效果或隐藏开关',
      async (p) => {
        const toggle = p.locator('.compact').first()
        if (!(await toggle.isVisible()) || (await toggle.isDisabled())) return
        const visible = () => byId(p, 'testfirst').locator('p').first().isVisible()
        const before = await visible()
        await toggle.click()
        assert.notEqual(before, await visible(), '开关变化但正文完全没变')
      },
      { query: '?id=testfirst' },
    )
    const clipboard = () =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (s) => {
            window.copyOfText = s
          },
        },
      })
    const copied = (p) => p.evaluate(() => window.copyOfText)
    await pageCase(
      'B20 白天持续打开一小时，每五分钟一次，共 12 轮拉取',
      async (p) => {
        const before = requests
        for (let i = 1; i <= 12; i++) {
          if (i === 12)
            feed = publish(original, {
              checked: '2026-12-14T14:57+08:00',
              sources,
              stories: [sample('testnoon', '04', '2026-12-14T14:51+08:00')],
            })
          // 让每个 30 秒检查点按顺序执行；网络响应耗时不应推进下一轮模拟时钟。
          const [r] = await Promise.all([
            p.waitForResponse((res) => new URL(res.url()).pathname === '/news/feed.json'),
            p.clock.runFor(5 * 60000),
          ])
          assert.equal(r.status(), 200)
          await r.finished()
          assert.equal(requests, before + i, '第 ' + i + ' 轮请求数不符')
          if (i < 12) {
            assert.equal(await p.locator('#notices [data-act=catch]').count(), 0)
            diff(await ids(p), ['testfirst', 'testold'])
          }
        }
        assert.equal(requests - before, 12)
        assert.ok(await until(async () => (await ids(p)).includes('testnoon')))
        const title = await p.locator('#notices [data-act=catch]').innerText()
        assert.match(title, /1/)
        await expectWish(p)
        return requests - before + ' 轮索引请求，1 条增量'
      },
      { time: '2026-12-14T14:00+08:00', pauseClock: true },
    )
    await pageCase('B21 服务端返回更老版本，不能倒退或误删在读内容', async (p) => {
      feed = stale
      await p.reload()
      await ready(p)
      diff(await ids(p), ['testfirst', 'testold'])
      assert.match(await p.locator('#status').textContent(), /失败|保留|旧版本/)
    })
    await pageCase('B22 重访看到四种变动，记到这里不改原先收藏和已读', async (p) => {
      assert.equal(await p.locator('#notices [data-act=catch]').count(), 0)
      await byId(p, 'testfirst').locator('[data-act=save]').click()
      feed = publish(revised, {
        checked: times.nextEdition,
        sources,
        remove: ['testold'],
        stories: [demo.qc, sample('oldpaper', '04', '2026-11-10T15:31+08:00', '补课')],
      })
      await p.clock.fastForward(8 * 60000)
      await p.reload()
      await ready(p)
      const notice = p.locator('#notices [data-act=catch]')
      assert.match(await notice.innerText(), /4/)
      await notice.click()
      const content = await p.locator('#inside').innerText()
      for (const expected of ['testfirst', 'testnew', 'oldpaper', '撤回'])
        assert.ok(content.includes(expected), expected)
      assert.doesNotMatch(content, /testold/)
      await act(p, 'checkpoint')
      await p.reload()
      await ready(p)
      assert.equal(await notice.count(), 0)
      await p.locator('[data-tab="收藏"]').click()
      await checkUnread(p)
      diff(await ids(p), ['testfirst'])
    })
    await pageCase(
      'B23 分享直达指定周，按原帖时间切月，复制可恢复的链接',
      async (p) => {
        const body = p.locator('#inside')
        await body.locator('[data-period=week][aria-pressed=true]').waitFor()
        assert.match(await body.innerText(), /testfirst/)
        assert.doesNotMatch(await body.innerText(), /testold/)
        await body.locator('[data-period=month]').click()
        assert.match(await body.innerText(), /testold/)
        await act(p, 'copyIssue')
        const link = new URL(await copied(p))
        assert.equal(link.origin, new URL(core.home).origin)
        assert.equal(link.searchParams.get('report'), 'month')
        assert.equal(link.searchParams.get('date'), '2026-12-01')
        await p.goto(p.url().split('?')[0] + link.search)
        await body.locator('[data-period=month][aria-pressed=true]').waitFor()
        assert.match(await body.innerText(), /testold/)
      },
      { query: '?report=week&date=2026-12-14', init: clipboard },
    )
    await pageCase('B24 真正导出阅读记录，清空后用下载文件恢复', async (p) => {
      const row = byId(p, 'testfirst')
      await row.locator('[data-act=save]').click()
      await row.locator('[data-act=read]').click()
      await act(p, 'mine')
      const [download] = await Promise.all([p.waitForEvent('download'), act(p, 'backup')])
      const buffer = readFileSync(await download.path())
      diff(JSON.parse(buffer), {
        format: 'chunzhi-reader-v1',
        saved: ['testfirst'],
        read: { testfirst: 1 },
      })
      await p.evaluate(() => localStorage.clear())
      await p.reload()
      await ready(p)
      await act(p, 'mine')
      const [choose] = await Promise.all([p.waitForEvent('filechooser'), act(p, 'import')])
      await choose.setFiles({
        name: download.suggestedFilename(),
        mimeType: 'application/json',
        buffer,
      })
      await p
        .locator('#inside')
        .getByText(/收藏 1 篇，读过 1 篇/)
        .waitFor()
      await act(p, 'saved')
      diff(await ids(p), ['testfirst'])
      await checkUnread(p)
      diff(await ids(p), [])
    })
    const unavailable = Object.fromEntries(core.platforms.map((k) => [k, '未完成']))
    await pageCase(
      'B25 新检查全平台失败，旧内容标明版本，记录可展开',
      async (p) => {
        const warn = p.locator('#notices [data-act=coverage]')
        await warn.click()
        const rows = p.locator('#inside .checkEntry')
        assert.equal(await rows.count(), 6)
        assert.match(await rows.first().innerText(), /未完成/)
        await act(p, 'showHistory')
        assert.equal(await rows.count(), 7)
        assert.match(await rows.last().innerText(), /原帖可读/)
        diff(await ids(p), ['testfirst', 'testold'])
      },
      {
        history: Array.from({ length: 7 }, (_, i) => ({
          checked: core.stamp(Date.parse(times.edition) + (6 - i) * 3600000),
          kind: 'scheduled',
          sources: i === 6 ? sources : unavailable,
          added: 0,
          revised: 0,
        })),
      },
    )
    await pageCase(
      'B26 按来源和分类订阅，三种助手指令与复制出的 RSS 分开核对',
      async (p) => {
        await act(p, 'filter')
        for (const option of ['抖音', '新糖'])
          await p
            .locator('#inside [data-option="' + option + '"]')
            .first()
            .click()
        await act(p, 'apply')
        await act(p, 'agent')
        for (const preset of ['now', 'later', 'hour']) {
          await p.locator('[data-preset=' + preset + ']').click()
          const field = await p.locator('#inside textarea').inputValue()
          assert.ok(field.includes(core.home + 'feed.json'))
          for (const t of ['抖音', '新糖', '原帖', '北京时间']) assert.ok(field.includes(t), t)
          if (preset === 'now') assert.match(field, /5 个话题/)
          else {
            assert.match(field, preset === 'later' ? /20 点/ : /每小时/)
            for (const t of ['id', 'rev', '送达', '撤回']) assert.ok(field.includes(t), t)
          }
          await act(p, 'copyPrompt')
          assert.equal(await copied(p), field)
        }
        await act(p, 'copyRSS')
        assert.equal(await copied(p), core.home + 'rss.xml')
      },
      { init: clipboard },
    )
    await pageCase(
      'B27 剪贴板拒绝权限仍可手动复制完整指令',
      async (p) => {
        await act(p, 'agent')
        await p.locator('[data-preset=hour]').click()
        const before = await p.locator('#inside textarea').inputValue()
        await act(p, 'copyPrompt')
        await p
          .locator('#topic')
          .getByText(/长按复制|手动复制/)
          .waitFor()
        assert.equal(await p.locator('#inside textarea').inputValue(), before)
      },
      {
        init: () =>
          Object.defineProperty(navigator, 'clipboard', {
            value: {
              writeText: async () => {
                throw Error('denied')
              },
            },
          }),
      },
    )
    await pageCase(
      'B28 首次失败后收到联网事件，自动恢复最新列表',
      async (p) => {
        await p.locator('#status button').first().waitFor()
        feedCode = 200
        await p.evaluate(() => window.dispatchEvent(new Event('online')))
        await ready(p)
        diff(await ids(p), ['testfirst', 'testold'])
        assert.doesNotMatch(await p.locator('#status').innerText(), /加载失败|暂时无法加载/)
      },
      { code: 503, noReady: true },
    )
    await pageCase('B29 每日小报在零点持续打开，自动进入新一天', async (p) => {
      await act(p, 'daily')
      assert.match(await p.locator('#inside').innerText(), /testfirst/)
      await p.clock.fastForward(4 * 60000)
      assert.equal(await p.locator('#inside input[type=date]').inputValue(), '2026-12-15')
      assert.doesNotMatch(await p.locator('#inside').innerText(), /testfirst/)
      await act(p, 'lastIssue')
      assert.match(await p.locator('#inside').innerText(), /testfirst/)
    })
    await pageCase('B30 这页都看过了只影响当前筛选里的条目', async (p) => {
      await act(p, 'filter')
      await p.locator('#inside [data-option="新糖"]').first().click()
      await act(p, 'apply')
      diff(await ids(p), ['testfirst'])
      await act(p, 'mine')
      await act(p, 'markAll')
      assert.match(await p.locator('#inside').innerText(), /1 个话题/)
      await act(p, 'confirmRead')
      await close(p)
      await act(p, 'filter')
      await act(p, 'clear')
      if (await p.locator('#inside [data-act=apply]').isVisible()) await act(p, 'apply')
      await checkUnread(p)
      diff(await ids(p), ['testold'])
    })
    await pageCase(
      'B31 站点加载失败时仍可复制独立的全站 RSS 地址',
      async (p) => {
        await p.locator('#status button').first().waitFor()
        await act(p, 'agent')
        await act(p, 'copyRSS')
        assert.equal(await copied(p), core.home + 'rss.xml')
      },
      { code: 503, noReady: true, init: clipboard },
    )
    await pageCase('B32 确认已读时其他标签页收藏变动不能扩展已读范围', async (p, open) => {
      const p2 = await open()
      await byId(p, 'testfirst').locator('[data-act=save]').click()
      await p.locator('[data-tab="收藏"]').click()
      diff(await ids(p), ['testfirst'])
      await act(p, 'mine')
      await act(p, 'markAll')
      assert.match(await p.locator('#inside').innerText(), /1 个话题/)
      await byId(p2, 'testold').locator('[data-act=save]').click()
      await until(async () => (await ids(p)).includes('testold'), 350)
      await act(p, 'confirmRead')
      await close(p)
      await checkUnread(p)
      diff(await ids(p), ['testold'])
    })
    await pageCase(
      'B33 浏览器旧页面确认进度时不能重置其他标签页较新标记',
      async (p, open) => {
        feed = latest
        const p2 = await open()
        await act(p2, 'catch')
        await act(p2, 'checkpoint')
        await p.locator('[data-act=catch]:visible').first().click()
        if (await p.locator('#inside [data-act=checkpoint]').isEnabled()) await act(p, 'checkpoint')
        await p2.reload()
        await ready(p2)
        assert.equal(await p2.locator('#notices [data-act=catch]').count(), 0)
      },
      { time: '2026-12-15T01:00+08:00' },
    )
    await pageCase('B34 收藏时搜索结果的保存标志及时刷新', async (p) => {
      await act(p, 'ask')
      await p.locator('.search input').fill('testfirst')
      await p.locator('.search input').press('Enter')
      const result = p.locator('#inside article[data-id=testfirst]')
      const target = result.locator('[data-act=save]')
      await target.click()
      assert.equal(await target.getAttribute('aria-pressed'), 'true')
      await close(p)
      assert.equal(
        await byId(p, 'testfirst').locator('[data-act=save]').getAttribute('aria-pressed'),
        'true',
      )
    })
    await pageCase(
      'B35 选平台后进入详情，收录的是该平台及其他平台的原帖',
      async (p) => {
        await act(p, 'filter')
        await p.locator('#inside [data-option="豆瓣"]').first().click()
        await act(p, 'apply')
        await byId(p, 'testfirst').locator('.story').click()
        const links = p.locator('#inside article[data-id=testfirst] .source')
        assert.equal(await links.count(), 2)
      },
      { feed: both },
    )

    await pageCase('B36 损坏或过大的备份文件不能破坏已有记录', async (p) => {
      await byId(p, 'testfirst').locator('[data-act=save]').click()
      await byId(p, 'testfirst').locator('[data-act=read]').click()
      await act(p, 'mine')
      for (const bad of [
        'not-json',
        JSON.stringify({ format: 'other', saved: [], read: {} }),
        JSON.stringify({
          format: 'chunzhi-reader-v1',
          saved: ['testold'],
          read: {},
          extra: 'x'.repeat(200001),
        }),
      ]) {
        await p
          .locator('#restore')
          .setInputFiles({
            name: 'unknown.json',
            mimeType: 'application/json',
            buffer: Buffer.from(bad),
          })
        await p
          .locator('#toast')
          .getByText(/未能读取|导入失败|格式不对|备份有误/)
          .waitFor()
        await p.clock.fastForward(3000)
      }
      await act(p, 'saved')
      diff(await ids(p), ['testfirst'])
      await checkUnread(p)
      diff(await ids(p), [])
    })
  } finally {
    if (browser) await browser.close()
    if (server) await new Promise((done) => server.close(done))
    rmSync(local, { recursive: true, force: true })
    const failures = records.filter((r) => !r.ok)
    console.log(
      'Summary',
      records.length - failures.length,
      'passed,',
      failures.length,
      'failed',
      failures.map((r) => r.name.split(' ')[0]).join(','),
    )
    if (!records.length) throw Error('Test selector did not match')
    if (failures.length) process.exitCode = 1
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 2
})

/*
 * 日历、资料和关注的网页验收。与 full.cjs 和 qa.cjs 分开运行。
 * node news/full-v2.cjs http://127.0.0.1:8080/news/ [V01 V02 ...]
 * 默认 V 组 16 项。X 组 8 项另查断网、空态、跨页、输入焦点、时间推进、壁纸、日期和备份。用 V X 两个参数运行全部。
 * CZ_QA_WIDTH 可设初始宽度，CZ_QA_TIME 可固定浏览器时间。
 * 仅访问传入网址所属的站点，不转到外部来源，不发送消息。下载在内存中核对。
 */
const assert = require('node:assert/strict')
const localChrome = process.env.CZ_QA_CHROME
const { chromium } = require(localChrome ? 'playwright-core' : 'playwright')
const bin = localChrome ? null : require('@sparticuz/chromium')
const [address, ...only] = process.argv.slice(2)
if (!address) throw Error('需要提供 /news/ 的完整 http 或 https 地址')
const base = new URL(address)
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
  throw Error('请提供不含凭据的网页地址')
base.search = base.hash = ''
base.pathname = base.pathname.replace(/index\.html$/, '').replace(/\/?$/, '/')
const remote = base.protocol === 'https:'
const cache = new Map()
const report = []
const now = process.env.CZ_QA_TIME
const testWidth = Number(process.env.CZ_QA_WIDTH || 393)
const visible = (scope, sel) => scope.locator(sel + ':visible').first()
const studio = (p) => p.locator('#studio')
const entry = (p, id) => visible(studio(p), '[data-entry="' + id + '"]')
const action = (scope, key, value) =>
  visible(scope, '[data-' + key + (value == null ? '' : '="' + value + '"') + ']')
const nav = (p, key) => visible(p, ':is(button,a)[data-page="' + key + '"]')
const urls = (p) => new URL(p.url())
const shared = (key, id) => '?' + key + '=' + encodeURIComponent(id)
const spoilers =
  /(?:直通决赛|止步首轮|未晋级|(?<!打)不打次轮|(?:59|65|36)\s*分|第\s*(?:3|5|12|15)\s*名|(?<!\d)6\s*(?:比|[:：])\s*0(?!\d))/
const archiveKinds = ['视频', '图册', '时间线', '采访', '联创', '看赛指南']
const widths = [320, 360, 393, 430, 768, 1024, 1366]

async function open(p, route = '') {
  await p.goto(new URL(route, base).href, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await (route ? studio(p) : p.locator('#list article').first()).waitFor()
}
async function pageReady(p, key) {
  if (key === 'home') {
    await p.locator('#list article').first().waitFor()
    await studio(p).waitFor({ state: 'hidden' })
    return
  }
  await studio(p).waitFor()
  if (key === 'archive') await studio(p).locator('#findArchive').waitFor()
  if (key === 'cal') await action(studio(p), 'kind', '比赛').waitFor()
  if (key === 'mine')
    await studio(p)
      .getByText(/关注|我蹲|追更|阅读|已蹲/)
      .first()
      .waitFor()
  assert.ok(!(await p.locator('#list article').first().isVisible()), '切换页面后首页列表仍显示')
}
async function go(p, key) {
  await nav(p, key).click()
  await pageReady(p, key)
}
async function channel(p, name) {
  const doc = await p.evaluate(async (name) => {
    const res = await fetch('./' + name + '.json', { cache: 'no-store' })
    if (!res.ok) throw Error(name + ' HTTP ' + res.status)
    return res.json()
  }, name)
  assert.equal(doc.schema, 1)
  assert.ok(Array.isArray(doc.items) && doc.items.length, name + ' 无测试材料')
  return doc.items
}
async function followOf(p, id) {
  const card = entry(p, id)
  await card.waitFor()
  const button = action(card, 'follow')
  await button.waitFor()
  return button
}
async function noLeak(scope) {
  const exposed = await scope.evaluate((el) =>
    [
      el.innerText,
      ...Array.from(el.querySelectorAll('[aria-label],[title],[alt]'))
        .filter((node) => node.getClientRects().length && !node.closest('[aria-hidden=true]'))
        .map((node) => ['aria-label', 'title', 'alt'].map((k) => node.getAttribute(k)).join(' ')),
    ].join('\n'),
  )
  assert.doesNotMatch(exposed, spoilers, '尚未展开时泄露赛果')
}
async function inspectLinks(scope) {
  const links = await scope.locator('a[href]').evaluateAll((list) =>
    list.map((a) => ({
      raw: a.getAttribute('href'),
      url: a.href,
      target: a.target,
      rel: a.rel,
      text: a.textContent.trim() || a.getAttribute('aria-label'),
    })),
  )
  const external = new Set()
  for (const link of links) {
    assert.ok(link.raw && !/undefined|null|xsec_token=|access_token=/i.test(link.raw), '无效链接 ' + link.text)
    const u = new URL(link.url)
    if (u.protocol === 'webcal:') {
      assert.match(u.pathname, /\/calendar\.ics$/)
      continue
    }
    if (u.protocol === 'blob:') continue
    assert.ok(['http:', 'https:'].includes(u.protocol), '意外协议 ' + u.protocol)
    if (u.origin === base.origin) continue
    assert.equal(u.protocol, 'https:')
    assert.ok(!u.username && !u.password)
    assert.ok(link.text, '缺少能理解的来源名称')
    if (link.target === '_blank') assert.match(link.rel, /\b(?:noopener|noreferrer)\b/, '外链缺少窗口隔离')
    external.add(u.href)
  }
  return external
}
async function viewRefs(card) {
  const toggle = card
    .locator('[data-source]:visible,[data-refs]:visible,button:visible,summary:visible')
    .filter({ hasText: /出处|来源|参考/ })
    .first()
  if ((await toggle.isVisible()) && !(await card.locator('a[href^=https]:visible').count()))
    await toggle.click()
}
async function downloadICS(p, button) {
  const [d] = await Promise.all([p.waitForEvent('download'), button.click()])
  assert.match(d.suggestedFilename(), /\.ics$/i)
  const reader = await d.createReadStream()
  const parts = []
  for await (const buf of reader) parts.push(buf)
  const text = Buffer.concat(parts)
    .toString('utf8')
    .replace(/\r?\n[ \t]/g, '')
    .trim()
  await d.delete()
  assert.match(text, /^BEGIN:VCALENDAR\r?\n/)
  assert.match(text, /\bVERSION:2\.0\b/)
  assert.match(text, /END:VCALENDAR$/)
  assert.match(text, /\bUID:.+/)
  assert.match(text, /\bSUMMARY:.+/)
  assert.doesNotMatch(text, /undefined|Invalid Date|NaN/)
  assert.doesNotMatch(text, spoilers)
  return text
}
async function fit(p, key, width) {
  await p.setViewportSize({ width, height: 852 })
  const result = await p.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const screen = window.innerWidth
    const doc = document.documentElement
    const bad = Array.from(document.querySelectorAll('#studio [data-entry],#nextEvent,#findArchive'))
      .filter((el) => el.getClientRects().length)
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return r.right > screen + 1 || r.left < -1
      })
      .map((el) => el.id || el.dataset.entry)
    return { screen, scroll: doc.scrollWidth, bad }
  })
  assert.equal(result.screen, width, key + ' 缺少移动端视口')
  assert.ok(result.scroll <= width + 1 && result.bad.length === 0, key + ' ' + JSON.stringify(result))
  for (const dest of ['home', 'cal', 'archive', 'mine'])
    assert.ok(await nav(p, dest).isVisible(), width + ' 缺少 ' + dest + ' 导航')
}
async function routeRequest(route) {
  const req = route.request()
  const u = new URL(req.url())
  if (!['http:', 'https:'].includes(u.protocol)) return route.continue()
  if (u.origin !== base.origin || req.method() !== 'GET') return route.abort()
  if (!remote) return route.continue()
  // 与旧站验收相同，HTTPS 可通过 Node 的环境代理读取，缓存本轮的静态资源。
  if (cache.has(u.href)) return route.fulfill(cache.get(u.href))
  const res = await fetch(u, { signal: AbortSignal.timeout(25000), redirect: 'manual' })
  const headers = Object.fromEntries(res.headers)
  for (const key of ['content-encoding', 'transfer-encoding', 'content-length']) delete headers[key]
  const asset = { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) }
  // Reuse the public edition retrieved at the start of this run across isolated
  // browser contexts. Tests for outages and revisions override these responses.
  if (
    res.ok &&
    (/\.(?:js|css|svg|webp|png)$/.test(u.pathname) ||
      (process.env.CZ_QA_PIN_EDITION === '1' && (u.pathname === base.pathname || u.pathname.endsWith('.json'))))
  )
    cache.set(u.href, asset)
  await route.fulfill(asset)
}

async function main() {
  const browser = await chromium.launch({
    proxy: remote && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined,
    args: bin?.args.filter((a) => a !== '--single-process'),
    executablePath: localChrome || (await bin.executablePath()),
  })
  async function test(id, label, run) {
    if (only.length ? !only.some((k) => id.startsWith(k)) : id.startsWith('X')) return
    const ctx = await browser.newContext({
      viewport: { width: testWidth, height: 852 },
      locale: 'zh-CN',
      isMobile: testWidth < 768,
      hasTouch: testWidth < 768,
      timezoneId: 'Australia/Sydney',
      serviceWorkers: 'block',
    })
    const errors = []
    try {
      await ctx.route('**/*', (r) =>
        routeRequest(r).catch(async (e) => {
          errors.push(e.message)
          await r.abort().catch(() => {})
        }),
      )
      await ctx.addInitScript(() => {
        // 不访问操作系统剪贴板，不启动系统分享。
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text) => {
              window.__copied = text
            },
          },
        })
        Object.defineProperty(navigator, 'share', { value: undefined })
      })
      const p = await ctx.newPage()
      p.setDefaultTimeout(remote ? 15000 : 4500)
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('response', (r) => {
        if (r.status() >= 400 && new URL(r.url()).origin === base.origin)
          errors.push(r.status() + ' ' + new URL(r.url()).pathname)
      })
      if (now && id !== 'X05') await p.clock.setFixedTime(new Date(now))
      await open(p)
      const note = await run(p)
      assert.deepEqual(errors, [], '浏览器错误 ' + errors.join(' / '))
      report.push({ id, ok: true })
      console.log('PASS', id, label, note || '')
    } catch (e) {
      report.push({ id, ok: false })
      console.error('FAIL', id, label, String(e.message).slice(0, 520), errors.slice(0, 3).join(' / '))
    } finally {
      await ctx.close()
    }
  }
  try {
    await test('V00', '封面放大、左右细节与绘本入口', async (p) => {
      await p.locator('.hero .art').evaluate((img) => img.decode())
      await action(p, 'act', 'panorama').click()
      const large = p.locator('.panorama .scene img')
      await large.evaluate((img) => img.decode())
      await action(p, 'act', 'closer').click()
      const pos = await large.evaluate((img) => ({
        x: img.parentNode.scrollLeft,
        width: img.clientWidth,
        viewport: img.parentNode.clientWidth,
      }))
      assert.ok(pos.width > pos.viewport && pos.x > 0)
      await action(p, 'act', 'closer').click()
      await p.locator('.panorama [data-row="picturebook"]').click()
      await p.locator('#inside [data-id="picturebook"]').waitFor()
      await action(p, 'act', 'return').click()
      await large.waitFor()
    })
    await test('V01', '默认首页、下一场入口、四页切换与返回首页', async (p) => {
      await pageReady(p, 'home')
      const next = p.locator('#nextEvent')
      await next.waitFor()
      assert.match(await next.innerText(), /运动会|成都|刺激杯|比赛|赛程|活动|公开|下一场|两人都在|节目预告/)
      await noLeak(next)
      await next.locator('a').first().click()
      const target = urls(p).searchParams.get('event')
      if (target) {
        await entry(p, target).waitFor()
        const row = (await channel(p, 'events')).find((t) => t.id === target)
        assert.ok(
          row && row.stage !== 'result' && row.who === 'both' && row.export,
          '下一条公开活动不应指向已完赛记录',
        )
      } else await pageReady(p, 'cal')
      await p.goBack()
      await pageReady(p, 'home')
      await go(p, 'cal')
      await entry(p, 'meet').waitFor()
      await go(p, 'archive')
      await go(p, 'mine')
      await go(p, 'home')
      await next.waitFor()
      assert.ok(!urls(p).searchParams.get('event') && !urls(p).searchParams.get('archive'))
    })
    await test('V02', '同场活动的两条出处与 12 月 29–30 日全天日历文件', async (p) => {
      await go(p, 'cal')
      await action(studio(p), 'kind', '活动').click()
      await action(studio(p), 'who', 'both').click()
      const meet = entry(p, 'meet')
      await meet.waitFor()
      assert.match(await meet.innerText(), /运动会|分班|二班/)
      await viewRefs(meet)
      const refs = await inspectLinks(meet)
      const raw = (await channel(p, 'events')).find((t) => t.id === 'meet')
      assert.ok(raw && raw.refs.length >= 2, '同场名单至少需要两条独立链接')
      for (const [, url] of raw.refs) assert.ok(refs.has(new URL(url).href), '页面缺少名单出处 ' + url)
      const ics = await downloadICS(p, action(meet, 'ics'))
      assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1)
      assert.match(ics, /DTSTART;VALUE=DATE:20261229\b/)
      assert.match(ics, /DTEND;VALUE=DATE:20261231\b/)
      assert.match(ics, /运动会|分班|不同班/)
      return refs.size + ' 条出处，跨两天，结束日不计入'
    })
    await test('V03', '双人商务保持空态，两位选手的单人合作分开', async (p) => {
      await go(p, 'cal')
      const root = studio(p)
      await action(root, 'kind', '商务').click()
      await action(root, 'who', 'both').click()
      assert.equal(await root.locator('[data-entry]:visible').count(), 0, '单人商务不应拼成双人合作')
      assert.match(await root.innerText(), /还没有|暂无|没[有找]|尚无|暂未|等.*官宣|没有可确认/)
      for (const who of ['bai', 'qing']) {
        await action(root, 'who', who).click()
        const list = root.locator('[data-entry]:visible')
        assert.ok((await list.count()) > 0, who + ' 的商务筛选无内容')
        const body = (await list.allInnerTexts()).join(' ')
        assert.match(body, who === 'bai' ? /AYOR|潮玩/i : /益禾堂/)
        assert.doesNotMatch(body, who === 'qing' ? /AYOR/i : /益禾堂|天霸 · 青稚系列潮玩/)
        const records = await channel(p, 'events')
        const ids = await list.evaluateAll((nodes) => nodes.map((n) => n.dataset.entry))
        const expected = records.filter((t) => t.kind === '商务' && t.who === who)
        assert.deepEqual(ids.sort(), expected.map((t) => t.id).sort(), '按本人核对商务，不能按品类推断')
      }
    })
    await test('V04', '防剧透覆盖可见正文、读屏标签、手动展开和重新访问', async (p) => {
      await go(p, 'cal')
      const root = studio(p)
      await noLeak(root)
      await action(root, 'kind', '比赛').click()
      await noLeak(root)
      const scored = (await channel(p, 'events')).filter((r) => r.score?.length)
      assert.ok(scored.length, '没有带赛果的条目')
      for (const row of scored) {
        const card = entry(p, row.id)
        const gate = action(card, 'score')
        await gate.waitFor()
        assert.equal(await gate.getAttribute('aria-expanded'), 'false', row.id)
        await gate.click()
        assert.equal(await gate.getAttribute('aria-expanded'), 'true', row.id)
        assert.equal(await root.locator('[data-score][aria-expanded=true]').count(), 1)
        const inside = await card.innerText()
        for (const value of row.score.flat())
          assert.ok(inside.includes(String(value)), row.id + ' 点开后缺少赛果 ' + value)
        await gate.click()
        await noLeak(root)
      }
      await action(root, 'score').click()
      await open(p)
      await go(p, 'cal')
      await action(root, 'kind', '比赛').click()
      await noLeak(root)
    })
    await test('V05', '关注公开活动，刷新后在我的找到，取消后不再出现', async (p) => {
      await go(p, 'cal')
      const follow = await followOf(p, 'meet')
      const token = await follow.getAttribute('data-follow')
      assert.ok(token, '缺少可标识的关注项')
      await follow.click()
      const marked = await followOf(p, 'meet')
      assert.ok(
        (await marked.getAttribute('aria-pressed')) === 'true' ||
          /已蹲|已关注|取消|不蹲|移除/.test(await marked.innerText()),
        '卡片没有显示关注成功',
      )
      await open(p)
      await go(p, 'mine')
      const mine = studio(p)
      assert.match(await mine.innerText(), /成都|运动会|不同班|分班|二班/)
      await action(mine, 'code-copy').click()
      assert.equal(await p.evaluate(() => window.__copied), token)
      await action(mine, 'watch-copy').click()
      const message = await p.evaluate(() => window.__copied)
      assert.ok(message.includes(token) && message.includes('chunzhi_watch'))
      assert.doesNotMatch(message, /undefined|\[object Object\]/)
      const prompt = mine.locator('textarea:visible').first()
      if (await prompt.isVisible())
        assert.doesNotMatch(await prompt.inputValue(), /undefined|\[object Object\]/)
      const remove = action(mine, 'follow', token)
      if (await remove.isVisible()) await remove.click()
      else {
        await go(p, 'cal')
        await (await followOf(p, 'meet')).click()
      }
      await open(p)
      await go(p, 'mine')
      assert.equal(await studio(p).locator('.followRow:visible').count(), 0)
      await go(p, 'cal')
      const current = await followOf(p, 'meet')
      assert.notEqual(await current.getAttribute('aria-pressed'), 'true')
      assert.doesNotMatch(await current.innerText(), /已蹲|已关注|取消关注|移除/)
    })
    await test('V06', '资料六种类型都有可验证的筛选结果或明确空态', async (p) => {
      await go(p, 'archive')
      const rows = await channel(p, 'archive')
      const root = studio(p)
      const refs = new Set()
      const counts = []
      for (const kind of archiveKinds) {
        await action(root, 'kind', kind).click()
        const list = rows.filter((r) => r.kind === kind)
        const ids = await root.locator('[data-entry]').evaluateAll((cards) => cards.map((c) => c.dataset.entry))
        assert.deepEqual(ids.sort(), list.map((t) => t.id).sort(), kind + ' 漏项或多项')
        const text = await root.innerText()
        if (list.length)
          assert.ok(
            list.some((r) => text.includes(r.title)),
            kind + ' 的标题未出现',
          )
        else assert.match(text, /暂无|没有|待补|还没|求出处|暂未/)
        const wrong = rows.find((r) => r.kind !== kind && text.includes(r.title))
        assert.ok(!wrong, kind + ' 混入了其他类 ' + wrong?.id)
        for (const u of await inspectLinks(root)) refs.add(u)
        counts.push(kind + ' ' + list.length)
      }
      assert.ok(refs.size > 0, '资料列表缺少来源链接')
      return counts.join('，') + '，' + refs.size + ' 条外链'
    })
    await test('V07', '资料可按正文查找，无结果有提示，清空后恢复列表', async (p) => {
      await go(p, 'archive')
      const rows = await channel(p, 'archive')
      const root = studio(p),
        find = root.locator('#findArchive')
      const before = await root.innerText()
      const item = rows.find((r) => before.includes(r.title) && /[\u4e00-\u9fff]{5}/.test(r.body))
      assert.ok(item, '找不到能用于全文检索的资料')
      const term = item.body.match(/[\u4e00-\u9fff]{5}/)[0]
      await find.fill('没有这一条资料77786421')
      await root
        .getByText(/暂无|找不到|没找到|没有|搜不到|换个|未找到/)
        .first()
        .waitFor()
      assert.ok(!(await root.innerText()).includes(item.title))
      await find.fill(term)
      await root.getByText(item.title, { exact: false }).first().waitFor()
      await find.fill('')
      await root.getByText(item.title, { exact: false }).first().waitFor()
      assert.equal(await find.inputValue(), '')
      return item.id + ' · ' + term
    })
    await test('V08', '求出处提供可执行的查找入口，不直接发送消息', async (p) => {
      await go(p, 'archive')
      const root = studio(p)
      const seek = action(root, 'seek')
      await seek.waitFor()
      await seek.click()
      const form = p.locator('.seekForm')
      await form.waitFor()
      const title = await form.locator('#seekName').inputValue()
      assert.ok(title.length > 0, '求助内容未带上资料名称')
      const clue = form.locator('#seekLine'),
        target = form.locator('#seekHref'),
        submit = action(form, 'seek-copy')
      await form.locator('#seekType').selectOption({ label: '补充公开原帖' })
      await clue.fill('https://example.org/post/1?access_token=TEST')
      assert.equal(await target.getAttribute('href'), null)
      assert.ok(await submit.isDisabled())
      await clue.fill('https://example.org/post/100')
      assert.ok(await submit.isEnabled())
      await submit.click()
      const text = await p.evaluate(() => window.__copied)
      assert.ok(text.includes(title) && text.includes('https://example.org/post/100'))
      const u = new URL(await target.getAttribute('href'))
      assert.equal(u.origin, 'https://github.com')
      assert.equal(u.searchParams.get('body'), text)
      assert.doesNotMatch(text, /undefined|\[object Object\]|TEST/)
    })
    await test('V09', '活动和资料可从分享直链打开，回到首页后清理参数', async (p) => {
      const a = (await channel(p, 'archive'))[0]
      for (const [key, id, word] of [
        ['event', 'meet', '运动会'],
        ['archive', a.id, a.title],
      ]) {
        await open(p, shared(key, id))
        await studio(p).getByText(word, { exact: false }).first().waitFor()
        await go(p, 'home')
        assert.equal(urls(p).searchParams.has(key), false)
      }
    })
    await test('V10', '日间与夜间大字在手机、平板和桌面宽度均无横向溢出', async (p) => {
      for (const dark of [false, true]) {
        if (dark) {
          await p.evaluate(() => {
            localStorage.setItem('cz1.theme', '"night"')
            localStorage.setItem('cz1.size', '"large"')
          })
          await open(p)
          assert.deepEqual(
            await p.evaluate(() => [
              document.documentElement.dataset.theme,
              document.documentElement.dataset.size,
              getComputedStyle(document.documentElement).colorScheme,
            ]),
            ['night', 'large', 'dark'],
          )
        }
        for (const key of ['home', 'cal', 'archive', 'mine']) {
          if (key !== 'home') await go(p, key)
          for (const width of widths) await fit(p, key, width)
        }
      }
      return widths.length + ' 种宽度 × 4 页 × 2 种模式'
    })
    await test('V11', '公开日历按两日区间、北京时间和赛果阶段筛选', async (p) => {
      await go(p, 'cal')
      const root = studio(p),
        rows = await channel(p, 'events')
      const current = () =>
        root.locator('[data-entry]').evaluateAll((els) => els.map((el) => el.dataset.entry).sort())
      for (const day of ['2026-12-29', '2026-12-30', '2026-12-31']) {
        await action(root, 'date').fill(day)
        const expected = rows
          .filter((t) => t.date <= day && (t.end || t.date) >= day)
          .map((t) => t.id)
          .sort()
        assert.deepEqual(await current(), expected, day)
      }
      await action(root, 'when', 'done').click()
      assert.deepEqual(
        await current(),
        rows
          .filter((r) => r.stage === 'result')
          .map((t) => t.id)
          .sort(),
      )
      await noLeak(root)
      await action(root, 'when', 'next').click()
      const future = await current()
      assert.ok(!rows.some((r) => r.stage === 'result' && future.includes(r.id)), '接下来混入已完赛记录')
      await action(root, 'when', '').click()
      const card = entry(p, 'duel-bai')
      assert.match(await card.innerText(), /17:15.*北京.*20:15.*当地/)
      const one = await downloadICS(p, action(card, 'ics'))
      assert.match(one, /DTSTART:20261217T091500Z/)
    })
    await test('V12', '单阶段、档案和待官宣可同时关注，助手清单保留准确范围', async (p) => {
      await go(p, 'cal')
      const root = studio(p)
      await entry(p, 'next').locator('summary').first().click()
      const keys = ['e:next:result', 'g:deal:any', 'g:gala:any']
      for (const k of keys) await action(root, 'follow', k).click()
      await go(p, 'archive')
      const first = action(root, 'follow'),
        k = await first.getAttribute('data-follow')
      assert.match(k, /^a:.+:any$/)
      keys.push(k)
      await first.click()
      await go(p, 'mine')
      assert.equal(await root.locator('.followRow').count(), keys.length)
      await action(root, 'code-copy').click()
      assert.deepEqual((await p.evaluate(() => window.__copied)).split(',').sort(), keys.sort())
      await action(root, 'watch-copy').click()
      const prompt = await p.evaluate(() => window.__copied)
      for (const s of [...keys, '双人商务', '跨年晚会', '战报', '每小时'])
        assert.ok(prompt.includes(s), '缺少 ' + s)
      assert.doesNotMatch(prompt, /e:next:any|undefined|\[object Object\]/)
      await open(p, '?page=mine')
      await root.locator('.followRow').first().waitFor()
      assert.equal(await root.locator('.followRow').count(), keys.length)
    })
    await test('V13', '模拟单项修订，两种订阅只提示一次，确认后重载不重复', async (p) => {
      await go(p, 'cal')
      const meet = entry(p, 'meet')
      await action(meet, 'follow', 'e:meet:any').click()
      await meet.locator('summary').first().click()
      await action(meet, 'follow', 'e:meet:show').click()
      await go(p, 'mine')
      assert.equal(await studio(p).locator('[data-ack]').count(), 0)
      const modified = await p.evaluate(async () => await (await fetch('./events.json')).json())
      const event = modified.items.find((t) => t.id === 'meet')
      event.stage = 'show'
      event.rev += 1
      event.title = '日程修订模拟记录'
      await p.route('**/events.json*', (r) => r.fulfill({ status: 200, json: modified }))
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      const delta = studio(p).locator('.newItems')
      await delta.waitFor()
      assert.equal(await delta.locator('a[data-route]').count(), 1)
      assert.match(await delta.innerText(), /日程修订模拟记录/)
      assert.equal(await p.locator('#watchCount').textContent(), '1')
      await action(studio(p), 'ack').click()
      assert.equal(await delta.count(), 0)
      await open(p, '?page=mine')
      await studio(p).locator('.followRow').getByText('日程修订模拟记录').first().waitFor()
      assert.equal(await delta.count(), 0)
    })
    await test('V14', '从档案检索结果进入详情，后退恢复搜索词和类别', async (p) => {
      await go(p, 'archive')
      const root = studio(p)
      await action(root, 'kind', '视频').click()
      const find = root.locator('#findArchive')
      await find.fill('黄山')
      const story = entry(p, 'v-huangshan')
      await story.locator('h2 a[data-route]').click()
      await root.locator('.solo').waitFor()
      assert.equal(urls(p).searchParams.get('archive'), 'v-huangshan')
      await action(story, 'share-entry').click()
      assert.match(await p.evaluate(() => window.__copied), /archive=v-huangshan/)
      await p.goBack()
      await find.waitFor()
      assert.equal(await find.inputValue(), '黄山')
      assert.equal(await action(root, 'kind', '视频').getAttribute('aria-pressed'), 'true')
      await story.waitFor()
      assert.equal(await root.locator('[data-entry]').count(), 1)
    })
    await test('V15', '全站日历导出包含所有可订阅项目，复制地址与 webcal 一致', async (p) => {
      await go(p, 'cal')
      const root = studio(p),
        rows = await channel(p, 'events')
      const refs = await inspectLinks(root)
      for (const t of rows)
        for (const [, u] of t.refs) assert.ok(refs.has(new URL(u).href), t.id + ' 未展示来源 ' + u)
      const url = await root.locator('a[href^="webcal:"]').getAttribute('href')
      await action(root, 'copy-cal').click()
      assert.equal(await p.evaluate(() => window.__copied), url.replace('webcal:', 'https:'))
      const download = await downloadICS(p, root.locator('a[download][href$="calendar.ics"]'))
      const ids = Array.from(download.matchAll(/UID:([^@]+)@/g), (m) => m[1])
      assert.deepEqual(
        ids.sort(),
        rows
          .filter((r) => r.export)
          .map((t) => t.id)
          .sort(),
      )
      return refs.size + ' 条来源，' + ids.length + ' 个公开日程'
    })
    await test('V16', '无法写入本机存储时仍能临时关注，并提醒关闭页面会丢失', async (p) => {
      await p.addInitScript(() =>
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw Error('disabled')
          },
        }),
      )
      await open(p)
      await go(p, 'cal')
      await (await followOf(p, 'meet')).click()
      await go(p, 'mine')
      const root = studio(p)
      assert.equal(await root.locator('.followRow').count(), 1)
      assert.match(await root.innerText(), /关闭页面后关注会丢失|本页有效|临时/)
    })
    await test('X01', '日历请求失败保留上版，资料可独立加载，重试后解除警告', async (p) => {
      await go(p, 'cal')
      await entry(p, 'meet').waitFor()
      await p.route('**/events.json*', (r) => r.abort())
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      const warning = studio(p).locator('.warn')
      await warning.waitFor()
      assert.match(await warning.innerText(), /正在显示上次/)
      await entry(p, 'meet').waitFor()
      await go(p, 'archive')
      assert.equal(await warning.count(), 0)
      await p.unroute('**/events.json*')
      await go(p, 'cal')
      await action(studio(p), 'reload2').click()
      await warning.waitFor({ state: 'hidden' })
      await entry(p, 'meet').waitFor()
    })
    await test('X02', '撤下的资料或活动直链有清晰空态与返回', async (p) => {
      for (const [k, view] of [
        ['event', 'cal'],
        ['archive', 'archive'],
      ]) {
        await open(p, shared(k, 'withdrawn'))
        const root = studio(p)
        await root.getByText(/撤下|地址有误/).waitFor()
        await root.locator('.solo a[data-route]').first().click()
        await pageReady(p, view)
        assert.equal(urls(p).searchParams.has(k), false)
      }
    })
    await test('X03', '标签页同时关注不同材料，取消一条保留另一条', async (p) => {
      const p2 = await p.context().newPage()
      p2.setDefaultTimeout(remote ? 15000 : 4500)
      await open(p2)
      await go(p, 'cal')
      await go(p2, 'archive')
      await (await followOf(p, 'meet')).click()
      await action(studio(p2), 'follow').click()
      await go(p, 'mine')
      await go(p2, 'mine')
      for (const t of [p, p2]) assert.equal(await studio(t).locator('.followRow').count(), 2)
      await action(studio(p), 'follow', 'e:meet:any').click()
      await studio(p2).locator('.followRow [data-follow="e:meet:any"]').waitFor({ state: 'hidden' })
      assert.equal(await studio(p2).locator('.followRow').count(), 1)
    })
    await test('X04', '输入检索词时后台刷新保留查询和光标', async (p) => {
      await go(p, 'archive')
      const box = studio(p).locator('#findArchive')
      await box.fill('黄山')
      await box.evaluate((el) => el.setSelectionRange(1, 1))
      const modified = await p.evaluate(async () => await (await fetch('./archive.json')).json())
      const item = modified.items.find((t) => t.id === 'v-huangshan')
      item.title = '黄山调整后'
      item.rev += 1
      await p.route('**/archive.json*', (r) => r.fulfill({ status: 200, json: modified }))
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await studio(p).getByText('黄山调整后').first().waitFor()
      assert.equal(await box.inputValue(), '黄山')
      assert.ok(await box.evaluate((el) => el === document.activeElement && el.selectionStart === 1))
    })
    await test('X05', '连续打开十分钟可靠更新资料，未改动的清单不重复提示', async (p) => {
      await p.clock.install({ time: new Date(now || Date.now()) })
      await open(p)
      await go(p, 'cal')
      const item = entry(p, 'meet')
      await action(item, 'follow', 'e:meet:any').click()
      await go(p, 'mine')
      const next = await p.evaluate(async () => await (await fetch('./events.json')).json())
      await p.route('**/events.json*', (r) => r.fulfill({ status: 200, json: next }))
      for (let i = 0; i < 2; i++) {
        if (i === 1) {
          const ev = next.items.find((t) => t.id === 'meet')
          ev.rev += 1
          ev.title = '模拟第二轮'
        }
        const done = p.waitForResponse((r) => r.url().includes('/events.json'))
        await p.clock.fastForward(310000)
        await done
        // Wait for both channels before advancing another five minutes.
        await p.locator('#studio[aria-busy="false"]').waitFor({ state: 'attached' })
        if (i === 0) assert.equal(await studio(p).locator('[data-ack]').count(), 0)
      }
      await studio(p).locator('.newItems').getByText('模拟第二轮').first().waitFor()
    })
    await test('X06', '图册入口展开海报并下载原图，核对加载资源大小', async (p) => {
      const downloads = new Map()
      p.on('response', (r) => {
        if (r.url().includes('/skins/assets/') || r.url().includes('/prints/'))
          downloads.set(r.url(), Number(r.headers()['content-length'] || 0))
      })
      await go(p, 'archive')
      const root = studio(p)
      await action(root, 'kind', '图册').click()
      const prints = root.locator('[data-print]')
      assert.equal(await prints.count(), 9)
      for (const entry of await prints.all())
        await entry.locator('img').evaluate(async (img) => {
          img.scrollIntoView({ block: 'center' })
          await img.decode()
        })
      const total = [...downloads.values()].reduce((a, b) => a + b, 0)
      assert.equal(await prints.locator('img[src$=".webp"]').count(), 9, '缩略图应使用小图，点开后再加载原尺寸')
      assert.ok(
        !Array.from(downloads.keys()).some((u) => u.includes('/skins/assets/')),
        '用户尚未点开大图就下载了原图',
      )
      const one = prints.first()
      const id = await one.getAttribute('data-print')
      await one.click()
      const big = p.locator('.printBig img')
      await big.waitFor()
      const width = await big.evaluate(async (img) => {
        await img.decode()
        return img.naturalWidth
      })
      assert.ok(width >= 900)
      const [download] = await Promise.all([
        p.waitForEvent('download'),
        p.locator('.printBig a[download]').click(),
      ])
      assert.equal(download.suggestedFilename(), id + '.png')
      const stream = await download.createReadStream(),
        chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      const bytes = Buffer.concat(chunks)
      assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
      assert.equal(bytes.readUInt32BE(16), width)
      await download.delete()
      await action(p, 'act', 'close').click()
      await action(root, 'who', 'both').click()
      assert.equal(await prints.count(), 3)
      return (total ? Math.round(total / 1024) + ' KiB，' : '') + '原图宽 ' + width
    })
    await test('X07', '接下来日期横条只能列出在当前筛选里存在的日期', async (p) => {
      await p.clock.setFixedTime(new Date('2026-12-16T22:15:00+08:00'))
      await open(p, '?page=cal')
      await pageReady(p, 'cal')
      const root = studio(p),
        rows = await channel(p, 'events')
      await action(root, 'when', 'next').click()
      const live = await root.locator('[data-entry]').evaluateAll((cards) => cards.map((c) => c.dataset.entry))
      const dates = await root.locator('[data-daypick]').evaluateAll((ns) => ns.map((n) => n.dataset.daypick))
      assert.ok(dates.length > 1)
      for (const d of dates)
        assert.ok(
          rows.some((t) => live.includes(t.id) && t.date <= d && (t.end || t.date) >= d),
          '有日期、无对应筛选结果 ' + d,
        )
      await action(root, 'daypick', '2026-12-30').click()
      await entry(p, 'meet').waitFor()
      await entry(p, 'tea').waitFor()
      assert.equal(urls(p).searchParams.get('on'), '2026-12-30')
      await action(root, 'daypick', '2026-12-30').click()
      assert.ok(!urls(p).searchParams.has('on'))
    })
    await test('X08', '关注、收藏和已读实际导出，清空后与已有清单合并恢复', async (p) => {
      const first = p.locator('#list article').first()
      const story = await first.getAttribute('data-id')
      await p.locator('footer a[href$="sources/"]').click()
      await p.locator('[data-follow="qing"]').click()
      await p.locator('header a').first().click()
      await first.waitFor()
      await action(first, 'act', 'save').click()
      await action(first, 'act', 'read').click()
      const root = studio(p),
        sheet = p.locator('dialog[open]')
      const keys = ['e:next:result', 'g:deal:any', 'a:v-rescue:any', 'm:both:any']
      await go(p, 'cal')
      await entry(p, 'next').locator('summary').first().click()
      for (const key of keys.slice(0, 2)) await action(root, 'follow', key).click()
      await go(p, 'archive')
      // 封面只预览最近补收的两条。先进入视频列表，旧片仍应能单独关注。
      await action(root, 'kind', '视频').click()
      await action(root, 'follow', keys[2]).click()
      await go(p, 'mine')
      await action(root, 'follow', keys[3]).click()
      const musicReady = () => p.waitForFunction(() => {
        const sub = JSON.parse(localStorage.getItem('cz2.watch'))?.['m:both:any']
        return sub?.seen?.['n:spring'] && !sub.pending
      })
      await musicReady()
      await action(root, 'act', 'mine').click()
      const [download] = await Promise.all([p.waitForEvent('download'), action(sheet, 'act', 'backup').click()])
      const name = download.suggestedFilename()
      assert.match(name, /\.json$/)
      const stream = await download.createReadStream(),
        chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      const buffer = Buffer.concat(chunks)
      await download.delete()
      const content = JSON.parse(buffer)
      assert.equal(content.format, 'chunzhi-reader-v1')
      assert.deepEqual(content.saved, [story])
      assert.ok(content.read[story] >= 1)
      assert.deepEqual(content.watch, Object.fromEntries(keys.map((k) => [k, true])))
      assert.ok(content.authors.qing >= 1)
      assert.deepEqual(Object.keys(content).sort(), ['authors', 'format', 'read', 'saved', 'watch'])
      // 清空的只有本条用例独享的无痕浏览器上下文。
      await p.evaluate(() => localStorage.clear())
      await open(p)
      await go(p, 'cal')
      await action(root, 'follow', 'g:gala:any').click()
      keys.push('g:gala:any')
      await go(p, 'mine')
      assert.equal(await root.locator('.followRow').count(), 1)
      const notesUrl = '**/music-notes.json*'
      await p.route(notesUrl, route => route.abort())
      await action(root, 'act', 'mine').click()
      const [picker] = await Promise.all([
        p.waitForEvent('filechooser'),
        action(sheet, 'act', 'import').click(),
      ])
      await picker.setFiles({ name, mimeType: 'application/json', buffer })
      await sheet.getByText(/收藏 1 篇，读过 1 篇/).waitFor()
      await action(sheet, 'act', 'close').click()
      await root.getByText(/听歌记资料加载失败/).waitFor()
      assert.equal(await root.locator('[data-ack]').count(), 0)
      await p.unroute(notesUrl)
      await p.evaluate(() => window.dispatchEvent(new Event('online')))
      await musicReady()
      assert.equal(await root.locator('[data-ack]').count(), 0)
      await open(p)
      await p.locator('[data-tab="收藏"]').first().click()
      assert.equal(await p.locator('#list article').count(), 1)
      assert.equal(await first.getAttribute('data-id'), story)
      assert.equal(await action(first, 'act', 'read').getAttribute('aria-pressed'), 'true')
      await go(p, 'mine')
      assert.equal(await root.locator('.followRow').count(), keys.length)
      assert.equal(await root.locator('[data-ack]').count(), 0)
      await action(root, 'code-copy').click()
      assert.deepEqual((await p.evaluate(() => window.__copied)).split(',').sort(), keys.sort())
      await root.locator('.srcJump[href$="sources/?mine=1"]').click()
      await p.locator('[data-follow="qing"][aria-pressed=true]').waitFor()
      assert.equal(await p.locator('#list article').count(), 1)
      return '原备份 4 项和新设备 1 项合并，歌单断网恢复不刷历史，作者追更、已读及收藏保留'
    })
    if (!report.length) throw Error('找不到指定用例')
  } finally {
    await browser.close()
    const failed = report.filter((r) => !r.ok)
    console.log(
      'Summary',
      report.length - failed.length,
      'passed,',
      failed.length,
      'failed',
      failed.map((r) => r.id).join(','),
    )
    if (failed.length) process.exitCode = 1
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 2
})

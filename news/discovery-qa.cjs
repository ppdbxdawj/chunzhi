/*
 * node discovery-qa.cjs http://127.0.0.1:8080/news/ [D01 D02 ...]
 * 只向指定的静态目录读取文件。查询串只送给浏览器，分享、反馈和改动都留在独立测试环境里。
 * D01–08、D14 使用站点数据。其余用例在浏览器里模拟时钟、数据和请求异常。
 */
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const bin = require('@sparticuz/chromium')
const [address, ...only] = process.argv.slice(2)
if (!address) throw Error('请传入 /news/ 的完整 http 或 https 地址')
const base = new URL(address)
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
  throw Error('请传入不含凭据的站点地址')
base.hash = base.search = ''
base.pathname = base.pathname.replace(/index\.html$/, '').replace(/\/?$/, '/')
const live = base.protocol === 'https:'
const widths = [320, 393, 760, 1366]
const minute = 60000,
  hour = 60 * minute,
  day = 24 * hour
const bjStamp = (ms) => new Date(ms + 8 * hour).toISOString().slice(0, 16) + '+08:00'
const cache = new Map()
const results = []
const requestLimit = live ? 40000 : 6500
const home = (q) => new URL(q || '', base).href
const target = (name, id) => '?' + name + '=' + encodeURIComponent(id)
const deep = (id) => target('moment', id)
const tab = (name) => target('discover', name)
const sheet = (p) => p.locator('dialog#sheet[open]')
const panel = (p) => sheet(p).locator('#inside')
const discover = (p, what) =>
  p.locator('#discoverBar [data-discover="' + what + '"]:visible').first()
const moments = (p) => panel(p).locator('[data-moment]:visible')
const steps = (p) => panel(p).locator('.momentPath li:visible')
const first = (scope, selector) => scope.locator(selector + ':visible').first()
const compact = (s) => String(s).replace(/\s+/g, '')
const seenText = async (scope, text) => compact(await scope.innerText()).includes(compact(text))
const attrList = (scope, key) =>
  scope.evaluateAll((nodes, k) => nodes.map((n) => n.getAttribute(k)), key)

async function asset(path) {
  // 缓存的是服务器本次实际返回的静态文件。测试替换时保留原件，模拟数据不会污染其他用例。
  const u = new URL(path, base)
  if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname))
    throw Error('站外请求已拦截')
  if (!/\.(?:css|js|mjs|svg|webp|png|woff2?)$/i.test(u.pathname)) u.search = ''
  const key = u.href
  if (!cache.has(key)) {
    const pending = (async () => {
      const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(requestLimit) })
      const headers = Object.fromEntries(r.headers)
      for (const k of ['content-length', 'content-encoding', 'transfer-encoding']) delete headers[k]
      const body = Buffer.from(await r.arrayBuffer())
      if (!r.ok) throw Error('读取 ' + u.pathname + ' 返回 ' + r.status)
      return { status: r.status, headers, body }
    })()
    cache.set(key, pending)
    pending.catch(() => cache.delete(key))
  }
  return cache.get(key)
}
const read = async (name) => JSON.parse((await asset(name + '.json')).body.toString('utf8'))
async function open(p, path = '') {
  await p.goto(home(path), { waitUntil: 'domcontentloaded', timeout: 45000 })
}
async function ready(p) {
  await p.locator('#list article').first().waitFor({ state: 'attached' })
}
async function dismiss(p, keyboard = false) {
  if (keyboard) await p.keyboard.press('Escape')
  else await first(sheet(p), '[data-act="close"]').click()
  await sheet(p).waitFor({ state: 'detached' })
  await p.waitForFunction(() => {
    const q = new URL(location.href).searchParams
    return !q.has('discover') && !q.has('moment')
  })
  await p.locator('#list article').first().waitFor()
}
async function size(p, width, screen) {
  await p.setViewportSize({ width, height: 852 })
  const issues = await p.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const nodes = [
      document.documentElement,
      ...document.querySelectorAll(
        '#discoverBar,dialog[open],dialog[open] #inside,dialog[open] .momentPath,dialog[open] .momentPath li,#feedback,#composer',
      ),
    ]
    return nodes
      .filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth + 2)
      .map((e) => [e.id || e.className || e.tagName, e.scrollWidth, e.clientWidth])
  })
  assert.deepEqual(
    issues,
    [],
    screen + ' 在 ' + width + ' 像素宽度有横向溢出 ' + JSON.stringify(issues),
  )
}
async function layouts(p, name) {
  for (const width of widths) await size(p, width, name)
  await size(p, 393, name)
}
async function copy(p, button) {
  await p.evaluate(() => {
    window.__testCopy = ''
  })
  await button.click()
  await p.waitForFunction(() => !!window.__testCopy)
  return p.evaluate(() => window.__testCopy)
}
async function sourceLinks(scope, urls) {
  const links = await scope
    .locator('a[href]')
    .evaluateAll((nodes) => nodes.map((a) => ({ href: a.href, target: a.target, rel: a.rel })))
  for (const url of urls) {
    const found = links.find((a) => a.href === new URL(url).href)
    assert.ok(found, '原帖地址缺失 ' + url)
    assert.equal(found.target, '_blank')
    assert.match(found.rel, /\bnoreferrer\b/)
  }
}
async function story(p, id) {
  const card = panel(p)
    .locator('article[data-id="' + id + '"]')
    .first()
  await card.waitFor()
  const row = (await read('feed')).items.find((r) => r.id === id)
  assert.ok(row && (await seenText(card, row.title)), '话题标题不匹配 ' + id)
  await sourceLinks(
    card,
    row.links.map((l) => l.url),
  )
}
async function catalog() {
  const [m, feed, archive, events] = await Promise.all(
    ['moments', 'feed', 'archive', 'events'].map(read),
  )
  assert.equal(m.schema, 1)
  assert.ok(Array.isArray(m.items) && m.items.length > 1, '专题目录应有多个可切换的条目')
  const index = Object.fromEntries(
    Object.entries({ story: feed, archive, event: events }).map(([k, d]) => [
      k,
      new Map(d.items.map((row) => [row.id, row])),
    ]),
  )
  return m.items.map((scene) => ({
    ...scene,
    steps: scene.steps.map((s) => {
      const item = index[s.kind]?.get(s.id)
      assert.ok(item, scene.id + ' 中的步骤找不到对应条目 ' + s.kind + ' ' + s.id)
      const links = s.kind === 'story' ? item.links.map((l) => l.url) : item.refs.map((l) => l[1])
      const at =
        s.kind === 'story'
          ? item.links
              .map((l) => l.at)
              .sort()
              .at(-1)
              .slice(0, 10)
          : item.date
      return { ...s, title: item.title, at, links }
    }),
  }))
}
async function pathReady(p, n) {
  await p.waitForFunction(
    (size) => document.querySelectorAll('#sheet[open] #inside .momentPath li').length === size,
    n,
  )
}
async function checkPath(p, ordered) {
  await pathReady(p, ordered.length)
  const lines = steps(p)
  assert.equal(await lines.count(), ordered.length)
  for (const [i, s] of ordered.entries()) {
    const row = lines.nth(i)
    assert.ok(await seenText(row, s.why), '顺序或解说不符 ' + s.id)
    const anchors = await row.locator('a[href]').evaluateAll((els) => els.map((el) => el.href))
    const internal = anchors.some(
      (h) => new URL(h).searchParams.get(s.kind === 'story' ? 'id' : s.kind) === s.id,
    )
    assert.ok(internal, '站内详情链接不匹配 ' + s.id)
    assert.equal(await row.getAttribute('data-node'), s.kind + '-' + s.id)
    assert.ok(await seenText(row, s.title), '步骤标题与收录记录不符 ' + s.id)
    await sourceLinks(row, s.links)
  }
}
async function hotReady(p) {
  await first(panel(p), '[data-range="48"]').waitFor()
  await first(panel(p), '[data-range="168"]').waitFor()
}
function fixture(feed) {
  // 让设备先跨过悉尼零点，再在北京时间零点前后测试滚动窗口。时间只改在浏览器响应里。
  const checked = Date.parse(feed.checked)
  let now = Math.floor((checked + 8 * hour) / day) * day + day - 8 * hour - 3 * minute
  if (now < checked) now += day
  const age = {
    hug: 60,
    picturebook: 48 * 60 - 5,
    'team-mic': 72 * 60,
    score: 9 * 24 * 60,
    teamcut: 30,
  }
  const doc = structuredClone(feed)
  doc.checked = bjStamp(now - minute)
  for (const t of doc.items) {
    t.updated = doc.checked
    const time = bjStamp(now - (age[t.id] ?? 10 * 24 * 60) * minute)
    for (const l of t.links) l.at = time
  }
  for (const id of Object.keys(age))
    assert.ok(
      doc.items.some((row) => row.id === id),
      '缺少窗口对照条目 ' + id,
    )
  return { doc, now }
}
async function ranges(p, doc, expect) {
  await hotReady(p)
  const body = panel(p)
  const rendered = await body.evaluate((el) => ({
    text: el.innerText,
    ids: Array.from(el.querySelectorAll('[data-row],[data-id],[data-story]'))
      .flatMap((n) => [n.dataset.row, n.dataset.id, n.dataset.story])
      .filter(Boolean),
    hrefs: Array.from(el.querySelectorAll('a[href]')).map((a) => a.href),
  }))
  for (const id of ['hug', 'picturebook', 'team-mic', 'score', 'teamcut']) {
    const t = doc.items.find((r) => r.id === id)
    const present =
      rendered.ids.includes(id) ||
      compact(rendered.text).includes(compact(t.title)) ||
      rendered.hrefs.some(
        (h) =>
          new URL(h).searchParams.get('id') === id ||
          t.links.some((l) => new URL(l.url).href === h),
      )
    assert.equal(
      present,
      expect.includes(id),
      '时间窗或双人筛选有误 ' + id + '，当前应展示 ' + expect.join('、'),
    )
  }
}
function pending() {
  let resolve
  const promise = new Promise((done) => (resolve = done))
  return { promise, resolve }
}
async function main() {
  const browser = await chromium.launch({
    args: bin.args.filter((a) => a !== '--single-process'),
    executablePath: process.env.CZ_QA_CHROME || (await bin.executablePath()),
  })
  async function test(id, name, run) {
    if (only.length && !only.some((prefix) => id.startsWith(prefix))) return
    const context = await browser.newContext({
      viewport: { width: 393, height: 852 },
      locale: 'zh-CN',
      timezoneId: 'Australia/Sydney',
      hasTouch: true,
      isMobile: true,
      serviceWorkers: 'block',
    })
    const p = await context.newPage()
    const errors = [],
      overrides = new Map(),
      controls = []
    let done = false
    const intercept = (name, handler) => overrides.set(name + '.json', handler)
    const replace = (name, data) =>
      intercept(name, (route) => route.fulfill({ status: 200, json: data }))
    const delay = (name) => {
      const gate = pending(),
        started = pending()
      controls.push(gate)
      intercept(name, async (route, original) => {
        started.resolve()
        await gate.promise
        if (!done) await route.fulfill(await original())
      })
      return {
        resume: gate.resolve,
        requested: async () => {
          let alarm
          try {
            await Promise.race([
              started.promise,
              new Promise((_, reject) => {
                alarm = setTimeout(() => reject(Error('未请求 ' + name + '.json')), requestLimit)
              }),
            ])
          } finally {
            clearTimeout(alarm)
          }
        },
      }
    }
    try {
      p.setDefaultTimeout(live ? 16000 : 5000)
      p.on('pageerror', (e) => errors.push(e.message))
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text) => {
              window.__testCopy = text
            },
          },
        })
        Object.defineProperty(navigator, 'share', { value: undefined })
      })
      await context.route('**/*', async (route) => {
        const req = route.request(),
          url = new URL(req.url())
        if (!['http:', 'https:'].includes(url.protocol)) return route.continue()
        if (
          req.method() !== 'GET' ||
          url.origin !== base.origin ||
          !url.pathname.startsWith(base.pathname)
        )
          return route.abort()
        const run = overrides.get(url.pathname.slice(base.pathname.length))
        try {
          if (run) return await run(route, () => asset(url))
          const response = await asset(url)
          if (!done) await route.fulfill(response)
        } catch (e) {
          if (!done) errors.push(e.message)
          await route.abort().catch(() => {})
        }
      })
      const detail = await run({
        p,
        intercept,
        replace,
        delay,
        reset: (name) => overrides.delete(name + '.json'),
      })
      assert.deepEqual(errors, [])
      results.push({ id, ok: true })
      console.log('PASS', id, name, detail || '')
    } catch (e) {
      results.push({ id, ok: false })
      console.error(
        'FAIL',
        id,
        name,
        String(e.message).slice(0, 470),
        errors.slice(0, 3).join(' / '),
      )
    } finally {
      done = true
      controls.forEach((g) => g.resolve())
      await context.close()
    }
  }
  try {
    await test('D01', '首页这两天入口、两类浮层及关闭恢复', async ({ p }) => {
      await open(p)
      await ready(p)
      const bar = p.locator('#discoverBar')
      await bar.waitFor()
      await layouts(p, '首页')
      for (const what of ['hot', 'moments']) {
        await discover(p, what).click()
        if (what === 'hot') await hotReady(p)
        else await moments(p).first().waitFor()
        await layouts(p, what)
        await dismiss(p, what === 'moments')
        assert.ok(await bar.isVisible())
      }
    })
    await test('D02', '首页所有已加载话题可进详情并打开对应原帖', async ({ p }) => {
      await open(p)
      await ready(p)
      const more = first(p.locator('#list'), '[data-act="more"]')
      while (await more.isVisible()) {
        const before = await p.locator('#list article').count()
        await more.click()
        assert.ok((await p.locator('#list article').count()) > before, '更多按钮没有新增条目')
      }
      const cards = p.locator('#list article[data-id]:visible')
      const list = await attrList(cards, 'data-id')
      assert.ok(list.length > 0)
      assert.deepEqual([...list].sort(), (await read('feed')).items.map((row) => row.id).sort())
      for (const id of list) {
        const row = p.locator('#list article[data-id="' + id + '"]')
        await first(row, '[data-act="detail"]').click()
        await story(p, id)
        await dismiss(p)
      }
      assert.deepEqual(await attrList(cards, 'data-id'), list)
      return list.length + ' 个话题'
    })
    await test('D03', '专题直达、完整目录、逐条核对步骤和来源', async ({ p }) => {
      const scenes = await catalog()
      await open(p, tab('moments'))
      await moments(p).first().waitFor()
      await p.locator('#studio[aria-busy="false"]').waitFor({ state: 'attached' })
      const offered = await attrList(moments(p), 'data-moment')
      assert.deepEqual([...new Set(offered)].sort(), scenes.map((m) => m.id).sort())
      await first(panel(p), '[data-moment="' + scenes[0].id + '"]').click()
      for (const [i, m] of scenes.entries()) {
        if (i) await open(p, deep(m.id))
        await checkPath(p, m.steps)
        assert.ok(await seenText(sheet(p), m.name), '未显示专题名称 ' + m.id)
        if (!i) await layouts(p, '专题详情')
      }
      return scenes.length + ' 个专题，' + scenes.flatMap((m) => m.steps).length + ' 个步骤'
    })
    await test('D04', '在推荐顺序和最新在前之间切换，缺日期的材料排在最后', async ({ p }) => {
      const sorted = (m) =>
        [...m.steps].sort((a, b) =>
          !a.at ? (!b.at ? 0 : 1) : !b.at ? -1 : b.at.localeCompare(a.at),
        )
      const m = (await catalog()).find((t) => sorted(t).some((s, i) => s !== t.steps[i]))
      assert.ok(m, '需要一个推荐顺序与时间倒序不同的专题')
      await open(p, deep(m.id))
      await checkPath(p, m.steps)
      const select = async (key) => {
        const b = first(panel(p), '[data-flow="' + key + '"]')
        await b.click()
        assert.equal(await b.getAttribute('aria-pressed'), 'true')
      }
      await select('latest')
      await checkPath(p, sorted(m))
      await select('earliest')
      await checkPath(
        p,
        [...m.steps].sort((a, b) =>
          !a.at ? (!b.at ? 0 : 1) : !b.at ? -1 : a.at.localeCompare(b.at),
        ),
      )
      await select('story')
      await checkPath(p, m.steps)
    })
    await test('D05', '专题链接复制后可粘贴重开，关闭直达浮层后刷新不会再弹出', async ({ p }) => {
      const m = (await catalog()).find((t) => t.id === 'farm-preview') || (await catalog())[0]
      await open(p, deep(m.id))
      await checkPath(p, m.steps)
      const notes = await copy(p, first(panel(p), '[data-scene-text]'))
      for (const s of m.steps) {
        assert.ok(notes.includes(s.why), '分享说明缺少步骤 ' + s.id)
        if (s.links.length) assert.ok(notes.includes(s.links[0]), '分享说明缺少原链接 ' + s.id)
      }
      const text = await copy(p, first(panel(p), '[data-scene-copy]'))
      const address = text.match(/https?:\/\/[^\s。]+/)?.[0]
      assert.ok(address, '复制内容没有网址')
      const u = new URL(address)
      assert.equal(u.searchParams.get('moment'), m.id)
      assert.ok(u.origin === base.origin || u.origin === 'https://ppdbxdawj.github.io')
      assert.ok(u.pathname.endsWith('/news/'))
      await dismiss(p)
      await open(p, u.search)
      await checkPath(p, m.steps)
      await dismiss(p, true)
      await p.reload()
      await ready(p)
      assert.equal(await sheet(p).count(), 0)
    })
    await test('D06', '收藏专题跨刷新保留，取消后已收藏列表恢复空态', async ({ p }) => {
      const m = (await catalog())[0]
      await open(p, deep(m.id))
      await pathReady(p, m.steps.length)
      await first(panel(p), '[data-scene-save]').click()
      await open(p, tab('moments'))
      const saved = () => first(panel(p), '[data-scene-saved]')
      await moments(p).first().waitFor()
      await saved().click()
      await moments(p).first().waitFor()
      assert.deepEqual(await attrList(moments(p), 'data-moment'), [m.id])
      await moments(p).first().click()
      await pathReady(p, m.steps.length)
      await first(panel(p), '[data-scene-save]').click()
      await open(p, tab('moments'))
      await moments(p).first().waitFor()
      await saved().click()
      assert.equal(await moments(p).count(), 0)
      assert.match(await panel(p).innerText(), /收藏|还没|暂无|没有/)
      await dismiss(p)
    })
    await test('D07', '关于页反馈草稿带正确标题、站内原链接和对应原帖', async ({ p }) => {
      const t = (await read('feed')).items.find((row) => row.id === 'hug')
      assert.ok(t)
      await open(p, 'about.html?kind=story&topic=hug')
      const draft = p.locator('#draft')
      await draft.waitFor()
      await p.waitForFunction(() => document.querySelector('#item')?.value === 'story:hug')
      const text = await draft.inputValue()
      assert.ok(text.includes(t.title))
      const canonical = text.match(/https?:\/\/[^\s。]+/)?.[0]
      assert.ok(canonical, '缺少站内话题链接')
      const link = new URL(canonical)
      assert.equal(link.searchParams.get('id'), t.id)
      assert.ok(link.pathname.endsWith('/news/'))
      const issue = new URL(await p.locator('#issue').getAttribute('href'))
      assert.equal(issue.origin + issue.pathname, 'https://github.com/ppdbxdawj/chunzhi/issues/new')
      assert.ok(issue.searchParams.get('body')?.includes(canonical))
      assert.equal(await copy(p, p.locator('#copy')), text)
      await layouts(p, '反馈')
      await open(p, link.search)
      await ready(p)
      await first(p.locator('#list article[data-id="hug"]'), '[data-act="detail"]').click()
      await story(p, 'hug')
    })
    await test('D08', '无效参数、额外参数及重复话题不进入反馈内容', async ({ p }) => {
      const token = 'qa-unused-marker'
      const markup = '<em data-qa-marker>' + token + '</em>'
      for (const query of [
        new URLSearchParams({ kind: 'story', topic: markup }),
        new URLSearchParams({ kind: 'story', topic: 'hug', extra: token }),
        new URLSearchParams([
          ['kind', 'story'],
          ['topic', 'hug'],
          ['topic', token],
        ]),
      ]) {
        await open(p, 'about.html?' + query)
        await p.locator('#draft').waitFor()
        await p.waitForFunction(() => document.querySelector('#item')?.options.length > 1)
        assert.equal(await p.locator('#item').inputValue(), '')
        assert.equal(await p.locator('[data-qa-marker]').count(), 0)
        const draft = await p.locator('#draft').inputValue()
        const issue = new URL(await p.locator('#issue').getAttribute('href'))
        assert.equal(issue.origin, 'https://github.com')
        for (const content of [draft, ...issue.searchParams.values()]) {
          assert.ok(!content.includes(token) && !content.includes('?id=hug'))
        }
      }
    })
    await test(
      'D09',
      '近 48 小时与近 7 天切换，排除单人剪辑和刚收录的旧帖',
      async ({ p, replace }) => {
        const { doc, now } = fixture(await read('feed'))
        replace('feed', doc)
        await p.clock.setFixedTime(new Date(now))
        await open(p, tab('hot'))
        await ranges(p, doc, ['hug', 'picturebook'])
        await first(panel(p), '[data-range="168"]').click()
        await ranges(p, doc, ['hug', 'picturebook', 'team-mic'])
        await layouts(p, '近 7 天')
        const hot = await copy(p, first(panel(p), '[data-hot-share]'))
        const pasted = new URL(hot.trim().split('\n').at(-1))
        assert.equal(pasted.searchParams.get('discover'), 'hot')
        assert.equal(pasted.searchParams.get('hours'), '168')
        await open(p, pasted.search)
        await ranges(p, doc, ['hug', 'picturebook', 'team-mic'])
        await first(panel(p), '[data-act="detail"][data-row="hug"]').click()
        await story(p, 'hug')
        await first(panel(p), '[data-act="return"]').click()
        await ranges(p, doc, ['hug', 'picturebook', 'team-mic'])
        await first(panel(p), '[data-range="48"]').click()
        await ranges(p, doc, ['hug', 'picturebook'])
        await dismiss(p)
      },
    )
    await test('D10', '北京时间跨日，滚动 48 小时淘汰刚过期的旧帖', async ({ p, replace }) => {
      const { doc, now } = fixture(await read('feed'))
      replace('feed', doc)
      await p.clock.install({ time: new Date(now) })
      await open(p)
      await ready(p)
      await discover(p, 'hot').click()
      await ranges(p, doc, ['hug', 'picturebook'])
      await dismiss(p)
      await p.clock.fastForward(8 * minute)
      await discover(p, 'hot').click()
      await ranges(p, doc, ['hug'])
      await first(panel(p), '[data-range="168"]').click()
      await ranges(p, doc, ['hug', 'picturebook', 'team-mic'])
    })
    await test('D11', '两种时间窗全空时明确说明，较早话题仍能读', async ({ p, replace }) => {
      const { doc, now } = fixture(await read('feed'))
      for (const row of doc.items) for (const link of row.links) link.at = bjStamp(now - 10 * day)
      replace('feed', doc)
      await p.clock.setFixedTime(new Date(now))
      await open(p, tab('hot'))
      await hotReady(p)
      for (const key of ['48', '168']) {
        await first(panel(p), '[data-range="' + key + '"]').click()
        await ranges(p, doc, [])
        assert.match(await panel(p).innerText(), /暂时|暂无|还没|没有|未收录|没刷到|还未/)
      }
      await dismiss(p)
      await first(p.locator('#list article').first(), '[data-act="detail"]').click()
      await panel(p).locator('article').first().waitFor()
    })
    await test(
      'D12',
      '专题目录加载慢，首页先可用，直达请求最终显示完整内容',
      async ({ p, delay }) => {
        const m = (await catalog())[0]
        const gate = delay('moments')
        try {
          await open(p, deep(m.id))
          await gate.requested()
          await ready(p)
        } finally {
          gate.resume()
        }
        await checkPath(p, m.steps)
        await dismiss(p)
      },
    )
    await test(
      'D13',
      '专题目录失败不拖垮首页，恢复后可重新打开',
      async ({ p, intercept, reset }) => {
        intercept('moments', (r) =>
          r.fulfill({ status: 503, contentType: 'text/plain', body: 'unavailable' }),
        )
        await open(p, tab('moments'))
        await ready(p)
        await sheet(p)
          .getByText(/没能|没有|失败|稍后|重试|暂时|暂未|没读到|打不开|加载不了/)
          .first()
          .waitFor()
        await dismiss(p)
        await discover(p, 'hot').click()
        await hotReady(p)
        await dismiss(p)
        reset('moments')
        await discover(p, 'moments').click()
        await first(panel(p), '[data-scenes-retry]').click()
        await moments(p).first().waitFor()
        assert.equal(await panel(p).locator('[data-scenes-retry]').count(), 0)
      },
    )
    await test('D14', '过期或不存在的专题链接能关闭并返回列表', async ({ p }) => {
      await open(p, deep('qa-no-such-moment'))
      await sheet(p)
        .getByText(/未找到|没找到|不存在|已撤|移除|失效|暂时|下架|找不到|有误/)
        .first()
        .waitFor()
      await dismiss(p)
      await discover(p, 'moments').click()
      await moments(p).first().waitFor()
    })
    await test('D15', '补片数据比专题晚到，步骤加载齐全且不会重复', async ({ p, delay }) => {
      const m = (await catalog()).find(
        (t) => t.steps.some((s) => s.kind === 'story') && t.steps.some((s) => s.kind === 'archive'),
      )
      assert.ok(m)
      const gate = delay('archive')
      try {
        await open(p, deep(m.id))
        await gate.requested()
        await ready(p)
      } finally {
        gate.resume()
      }
      await checkPath(p, m.steps)
      assert.equal(await sheet(p).count(), 1)
    })
    if (!results.length) throw Error('选择的用例不存在')
  } finally {
    await browser.close()
    const failed = results.filter((r) => !r.ok)
    console.log(
      'Summary',
      results.length - failed.length,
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

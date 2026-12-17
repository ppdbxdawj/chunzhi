// Usage: node weibo-qa.cjs http://localhost:8080/  (or the public Pages URL).
const { chromium } = require('playwright'),
  bin = require('@sparticuz/chromium'),
  assert = require('node:assert/strict')
;(async () => {
  const base = process.argv[2].replace(/\/news\/$/, '/'),
    live = base.startsWith('https:')
  const b = await chromium.launch({ args: bin.args, executablePath: await bin.executablePath() })
  try {
    const p = await b.newPage({
      viewport: { width: 390, height: 846 },
      locale: 'zh-CN',
      timezoneId: 'Australia/Sydney',
    })
    const errors = [],
      cache = new Map(),
      remote = new Set()
    let offline = !live
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(live ? 48000 : 8500)
    // Relay real public responses, retaining CORS and CSP. Never open outbound destination pages.
    await p.route('**/*', async (r) => {
      const url = new URL(r.request().url())
      const own = url.href.startsWith(base)
      if (!own && (!['solarhell.github.io', 'raw.githubusercontent.com'].includes(url.host) || offline))
        return r.abort()
      if (r.request().method() !== 'GET') return r.abort()
      if (!live && own) return r.continue()
      if (!own) assert.equal(url.search, '')
      if (own) url.search = ''
      const u = url.href
      if (!cache.has(u))
        cache.set(
          u,
          (async () => {
            const response = await fetch(u, { signal: AbortSignal.timeout(41000), redirect: 'error' })
            if (!own && response.ok && response.headers.get('access-control-allow-origin') === '*')
              remote.add(url.host)
            const headers = Object.fromEntries(response.headers)
            for (const name of ['content-length', 'content-encoding', 'transfer-encoding'])
              delete headers[name]
            return { status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) }
          })(),
        )
      try {
        return await r.fulfill(await cache.get(u))
      } catch {
        return r.abort()
      }
    })
    const go = async (suffix) => {
      await p.goto(base + suffix, { waitUntil: 'domcontentloaded' })
    }
    const width = async () => {
      for (const width of [320, 390, 768, 1280]) {
        await p.setViewportSize({ width, height: 846 })
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          p.url() + ' ' + width,
        )
        if (await p.locator('.readerPaths').count())
          assert.equal(await p.locator('.readerPaths a:visible').count(), 4)
      }
      await p.setViewportSize({ width: 390, height: 846 })
    }
    await go('')
    await p.waitForSelector('#list article')
    await width()
    await p.click('a[href$="milestones/"]:visible')
    await p.waitForSelector('#tears')
    assert.equal(p.url(), base + 'milestones/')
    await width()
    const days = await p.locator('.timeline time').evaluateAll((nodes) => nodes.map((n) => n.dateTime))
    assert.equal(days.length, 7)
    assert.deepEqual(days, days.slice().sort())
    assert.match(await p.innerText('#tears'), /30:33/)
    assert.match(await p.innerText('#snow'), /34:43/)
    assert.equal(await p.locator('.timeline article:not(:has(a))').count(), 0)
    await p.click('.jump a[href="#dumplings"]')
    assert.equal(new URL(p.url()).hash, '#dumplings')
    await p.click('header a[href$="watch/"]')
    await p.waitForSelector('#gray')
    await width()
    for (const id of ['gray', 'tang', 'tree', 'study'])
      assert.ok(await p.locator('#' + id + ' a[href^="https:"]').count())
    console.log('PASS 四种宽度，四个入口，七个节点，原片章节和领嗑员')
    await p.click('header a[href$="weibo/"]')
    await p.waitForSelector('#results[aria-busy="false"]', { state: 'attached' })
    await width()
    console.log(
      '榜单',
      await p.innerText('#note'),
      await p.innerText('#time').then((s) => s.replace(/\n/g, ' ')),
      [...remote],
    )
    if (live) assert.ok(remote.size > 0)
    offline = true
    await p.fill('#day', '2026-12-16')
    await p.waitForSelector('#results summary')
    await p.fill('#q', '庆波')
    await p.click('a.previous[href*="12-11"]')
    await p.waitForSelector('summary .top')
    assert.equal(new URL(p.url()).pathname, new URL('weibo/', base).pathname)
    assert.equal(await p.locator('#results details').count(), 1)
    await p.click('#results summary')
    assert.match(await p.innerText('#results'), /第 1\D/)
    assert.ok(await p.locator('.trail a[href*="summary.json"]').count())
    await p.click('.outlets [href*="calling"]')
    await p.waitForSelector('#list [data-id="calling"] a')
    console.log('PASS 在别的日期搜庆波，回到热搜第一的那天，查看证据并打开切片')
    await go('weibo/?date=2026-12-16&who=all')
    await p.waitForSelector('#results summary')
    assert.doesNotMatch(await p.innerText('#results'), /青稚远点三杀/)
    await p.uncheck('#shield')
    assert.match(await p.innerText('#results'), /青稚远点三杀/)
    await p.click('[data-who=bai]')
    assert.doesNotMatch(await p.innerText('#results'), /青稚远点三杀/)
    await p.click('[data-who=both]')
    await p.click('#order')
    await p.fill('#q', '<img src=x onerror=alert(1)>')
    assert.equal(await p.locator('#results img').count(), 0)
    await p.click('#widen')
    await p.waitForSelector('#results[aria-busy="false"]', { state: 'attached' })
    assert.match(await p.innerText('#note'), /未能刷新|没有取到|更新较慢|暂无可用/)
    console.log('PASS 赛况遮挡、单人双人、无结果、安全输入与离线回退')
    for (const [q, href] of [
      ['泪海', 'milestones/#tears'],
      ['原机云角', 'milestones/#dumplings'],
      ['火树', 'watch/#tree'],
      ['格瑞', 'watch/#gray'],
      ['微博热搜', 'weibo/'],
    ]) {
      await go('search/?q=' + encodeURIComponent(q))
      const link = p.locator('#sheet .readerPath[href$="' + href + '"]').first()
      assert.equal(await link.evaluate((a) => a.href), base + href)
    }
    await go('moments/?moment=weibo-hot')
    await p.waitForSelector('#sheet .readerPath[href$="weibo/"]')
    await go('moments/?moment=tears-to-snow')
    await p.waitForSelector('#sheet .momentPath li')
    assert.equal(await p.locator('#sheet .momentPath li').count(), 3)
    await go('news/postcard.html?s=2.1wlntht.0elnmxb.07keyu8')
    await p.waitForSelector('.row')
    const titles = await p.locator('h3').allTextContents()
    assert.equal(titles.length, 3)
    console.log('PASS 搜索和专题，旧小卡顺序', titles.join(' / '))
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

/* node source-qa.cjs http://127.0.0.1:8080/ */
const { chromium } = require('playwright'),
  bin = require('@sparticuz/chromium'),
  assert = require('node:assert/strict')
;(async () => {
  const base = process.argv[2].replace(/\/news\/$/, '/'),
    live = base.startsWith('https:')
  const b = await chromium.launch({ args: bin.args, executablePath: await bin.executablePath() })
  try {
    const p = await b.newPage({
      viewport: { width: 393, height: 844 },
      locale: 'zh-CN',
      timezoneId: 'Australia/Sydney',
      permissions: ['clipboard-write', 'clipboard-read'],
    })
    p.setDefaultTimeout(15000)
    if (live) p.setDefaultNavigationTimeout(45000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    const assets = new Map()
    let changed = false
    await p.route('**/*', async (r) => {
      const path = r.request().url()
      if (!path.startsWith(base)) return r.abort()
      if (!assets.has(path)) {
        const res = await fetch(path, { signal: AbortSignal.timeout(30000) })
        const headers = Object.fromEntries(res.headers)
        for (const key of ['content-length', 'content-encoding', 'transfer-encoding']) delete headers[key]
        if (!res.ok) errors.push(res.status + ' ' + path)
        assets.set(path, { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) })
      }
      const entry = assets.get(path)
      if (changed && path.endsWith('sources.json')) {
        const doc = JSON.parse(entry.body)
        doc.items.find((t) => t.id === 'qing').rev++
        return r.fulfill({ ...entry, body: JSON.stringify(doc) })
      }
      return r.fulfill(entry)
    })
    const size = async (w) => {
      await p.setViewportSize({ width: w, height: 844 })
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow ' + w)
    }
    const group = (g) => p.locator('nav [data-group="' + g + '"]').click()
    const shot = async (n) => {
      if (process.env.CZ_SHOTS)
        await p.screenshot({ path: '/tmp/' + (live ? 'on' : 'dev') + '-s-' + n + '.png' })
    }
    await p.goto(base)
    await p.waitForSelector('#list article')
    await p.locator('.hero img').evaluateAll((images) => Promise.all(images.map((img) => img.decode())))
    for (let w of [320, 360, 375, 393, 430, 768, 1366]) {
      await size(w)
      await shot('home' + w)
      assert(
        await p
          .locator('.tabbar [data-tab]')
          .evaluateAll((ns) => ns.every((n) => n.scrollWidth <= n.clientWidth + 2)),
      )
    }
    console.log('PASS 1 首页 7 种宽度可读')
    await p.locator('footer a[href$="sources/"]').click()
    await p.waitForSelector('[data-follow="qing"]')
    assert.equal(p.url(), base + 'sources/')
    assert.equal(await p.locator('article').count(), 14)
    for (let w of [320, 360, 375, 393, 430, 768, 1366]) {
      await size(w)
      await shot(w)
      assert(await p.locator('nav').evaluate((n) => n.scrollWidth <= n.clientWidth + 1))
    }
    console.log('PASS 2 追更目录和筛选条')
    await size(393)
    for (let [g, n] of [
      ['本人', 2],
      ['陪看', 3],
      ['豆列', 4],
      ['赛事', 4],
      ['节目', 1],
    ]) {
      await group(g)
      assert.equal(await p.locator('article').count(), n)
      assert(
        await p
          .locator('article a')
          .evaluateAll((ns) => ns.every((n) => n.href.startsWith('https://') && n.rel.includes('noreferrer'))),
      )
    }
    console.log('PASS 3 全部五类与外链')
    await group('本人')
    await p.click('[data-follow=qing]')
    await p.reload()
    await p.waitForSelector('[data-follow=qing][aria-pressed=true]')
    await group('陪看')
    await p.click('[data-follow=tang]')
    await group('已追')
    assert.equal(await p.locator('article').count(), 2)
    await p.click('#copy')
    assert.match(await p.inputValue('#prompt'), /青稚.*唐马鹿/)
    assert(!/白小纯 \(bai\)/.test(await p.inputValue('#prompt')))
    console.log('PASS 4 关注、重载、只复制所选作者')
    await p.goto(base + 'following/')
    await p.locator('#studio .srcJump[href$="sources/?mine=1"]').click()
    await p.waitForSelector('[data-follow=tang]')
    assert.equal(await p.locator('article').count(), 2)
    console.log('PASS 5 从我蹲的查看追更')
    changed = true
    await p.reload()
    await p.waitForSelector('.changed')
    assert.equal(await p.locator('.changed').count(), 1)
    await p.click('#ack')
    await p.reload()
    await p.waitForSelector('[data-follow=qing]')
    assert.equal(await p.locator('.changed').count(), 0)
    await p.click('[data-follow=qing]')
    await p.click('[data-follow=tang]')
    await p.waitForSelector('.empty')
    console.log('PASS 6 模拟目录变化、确认和取消追更')
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})

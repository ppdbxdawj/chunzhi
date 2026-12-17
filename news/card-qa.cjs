const localChrome = process.env.CZ_QA_CHROME
const { chromium } = require(localChrome ? 'playwright-core' : 'playwright'),
  bin = localChrome ? null : require('@sparticuz/chromium'),
  assert = require('node:assert/strict'),
  fs = require('fs')
;(async () => {
  const b = await chromium.launch({ args: bin?.args, executablePath: localChrome || await bin.executablePath() })
  const base = process.argv[2].replace(/\/news\/$/, '/'),
    live = base.startsWith('https:')
  const p = await b.newPage({
    viewport: { width: 393, height: 852 },
    locale: 'zh-CN',
    timezoneId: 'Australia/Sydney',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const files = {},
    folder = fs.mkdtempSync('/tmp/card-test-')
  try {
    p.setDefaultTimeout(live ? 58000 : 7500)
    const errors = [],
      cache = new Map()
    p.on('pageerror', (e) => errors.push(e.message))
    let change = false
    await p.route('**/*', async (r) => {
      const u = new URL(r.request().url())
      if (!u.href.startsWith(base) || r.request().method() !== 'GET') return r.abort()
      if (!live && change && u.pathname.endsWith('/moments.json')) {
        const d = JSON.parse(fs.readFileSync(__dirname + '/moments.json'))
        d.items[0].steps.push({ kind: 'story', id: 'hug', why: '模拟补充原帖' })
        return r.fulfill({ json: d })
      }
      if (!live) return r.continue()
      u.search = ''
      const url = u.href
      if (!cache.has(url))
        cache.set(
          url,
          (async () => {
            const res = await fetch(url, { signal: AbortSignal.timeout(50000) })
            const headers = Object.fromEntries(res.headers)
            for (const h of ['content-length', 'content-encoding', 'transfer-encoding']) delete headers[h]
            return { status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) }
          })(),
        )
      return r.fulfill(await cache.get(url))
    })
    const go = (s) => p.goto(base + s, { waitUntil: 'domcontentloaded' })
    const click = (s) => p.locator(s).first().click()
    const clip = () => p.evaluate(() => navigator.clipboard.readText())
    const width = async (w) => {
      await p.setViewportSize({ width: w, height: 856 })
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'overflow ' + w,
      )
    }
    await go('moments/')
    await click('.makeCard')
    await p.waitForSelector('.step a')
    assert.equal(p.url(), base + 'postcard/')
    assert.ok((await p.locator('.groupLink').first().evaluate((a) => a.href)).startsWith(base + 'moments/?moment='))
    await p.screenshot({ path: '/tmp/firstCard.png' })
    for (const w of [320, 390, 740, 1024, 1366]) await width(w)
    await p.screenshot({ path: '/tmp/wideCard.png' })
    await width(390)
    for (let n = 0; n < 4; n++) {
      await go('postcard/?cover=' + n)
      await p.waitForSelector('.row')
      await click('#share')
      await p.waitForSelector('#file:visible')
      await click('#copyAgain')
      files[n] = await clip()
      assert.match(files[n], new RegExp('postcard.html[?]s=' + n + '[.]'))
      const [dl] = await Promise.all([p.waitForEvent('download'), click('#file')])
      await dl.saveAs(folder + '/' + n + '.png')
      await click('#close')
    }
    console.log('PASS 4 张小卡和下载', folder)
    fs.writeFileSync(folder + '/urls.json', JSON.stringify(files))
    await click('#edit')
    await click('[data-del="3"]')
    await click('[data-up="1"]')
    await p.fill('#finder', '萝卜')
    await click('[data-add=kitchen]')
    await click('[data-cover="2"]')
    for (const w of [320, 390, 740, 1024, 1366]) await width(w)
    await width(390)
    await p.screenshot({ path: '/tmp/editorCard.png' })
    await click('#done')
    const list = await p.locator('h3').allTextContents()
    assert.equal(list.length, 4)
    assert.match(list[3], /萝卜/)
    await click('#save')
    await click('[data-check]')
    await click('#copy')
    const link = await clip()
    assert.match(link, /postcard.html[?]s=2[.]/)
    await go('news/postcard.html' + new URL(link).search)
    await p.waitForSelector('.step')
    assert.equal(p.url(), base + 'postcard/' + new URL(link).search)
    assert.deepEqual(await p.locator('h3').allTextContents(), list)
    assert.equal(await p.locator('[data-check][aria-pressed=true]').count(), 1)
    await click('#showSaved')
    await click('#shelf a')
    await p.waitForSelector('.step')
    console.log('PASS 编排、梗搜索、读到哪儿、重新打开、收藏与换封面')
    await go('postcard/?edit')
    await p.waitForSelector('#builder:visible')
    assert.equal(await p.locator('#selected [data-del]').count(), 0)
    assert.equal(await p.locator('#done').isDisabled(), true)
    await click('[data-cover="2"]')
    await click('[data-add=kitchen]')
    await click('#showSaved')
    assert.match(await p.locator('#shelf em').first().textContent(), /已看 1 /)
    await click('#closeSaved')
    await click('#done')
    await p.waitForSelector('.row')
    assert.match(await p.locator('#title').textContent(), /萝卜/)
    assert.equal(await p.locator('#recommend a').count(), 4)
    for (const w of [320, 390, 1024]) await width(w)
    await width(390)
    await click('#recommend .pos2')
    await p.waitForSelector('.row')
    assert.equal(await p.locator('#title').textContent(), '那只兔子叫小白')
    assert.equal(await p.locator('#recommend a').count(), 3)
    await go('postcard/?pick=unavailable')
    await p.getByText('这份片单已经找不到了。', { exact: false }).waitFor()
    assert.equal(await p.locator('.row').count(), 0)
    console.log('PASS 从空白选片、查看收藏后续编、标题与推荐片单、已撤下的原片')
    await go('')
    await p.waitForSelector('#list article')
    await click('[data-act=mine]')
    const download = async (act) => {
      const [dl] = await Promise.all([p.waitForEvent('download'), click('[data-act=' + act + ']')])
      return fs.readFileSync(await dl.path(), 'utf8')
    }
    const md = await download('exportSaved')
    assert.ok(md.includes(link))
    const backup = await download('backup')
    assert.deepEqual(JSON.parse(backup).cards, [new URL(link).searchParams.get('s')])
    await p.evaluate(() => {
      localStorage.removeItem('cz1.cards')
      localStorage.removeItem('cz1.scenes')
    })
    await p.reload()
    await p.waitForSelector('#list article')
    await click('[data-act=mine]')
    await p
      .locator('#restore')
      .setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) })
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('cz1.cards') || '[]').length === 1)
    await go('postcard/?album')
    await p.waitForSelector('#shelf a')
    assert.match(await p.locator('#shelf em').first().textContent(), /已看 1 /)
    console.log('PASS 仅收藏片单也能导出，清空后导入，片单顺序和进度恢复')
    await go('reports/?report=day&date=2026-12-16')
    await click('.earlierDay[data-issue-date="2026-12-14"]')
    assert.equal(await p.locator('.issueDate input').inputValue(), '2026-12-14')
    console.log('PASS 从本期回到前帖当日')
    if (!live) {
      await go('moments/?moment=kitchen')
      await p.waitForSelector('.sceneCheck')
      await click('[data-scene-save]')
      await p.waitForFunction(() => JSON.parse(localStorage.getItem('cz1.sceneLog') || '{}').kitchen)
      change = true
      await go('')
      await click('[data-changed-scenes]')
      await click('#sheet[open] [data-moment=kitchen]')
      await p.waitForSelector('.sceneFresh')
      await click('[data-note-scene]')
      assert.equal(await p.locator('.sceneFresh').count(), 0)
      assert.ok(await p.locator('#sceneUpdates').isHidden())
      console.log('PASS 收藏之后仅补入的片段出现新进展')
    }
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})

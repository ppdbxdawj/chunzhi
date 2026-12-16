const { chromium } = require('playwright'),
  bin = require('@sparticuz/chromium'),
  assert = require('node:assert/strict')
;(async () => {
  const b = await chromium.launch({ args: bin.args, executablePath: await bin.executablePath() })
  try {
    const p = await b.newPage({
      viewport: { width: 393, height: 852 },
      locale: 'zh-CN',
      timezoneId: 'Australia/Sydney',
      permissions: ['clipboard-write', 'clipboard-read'],
    })
    p.setDefaultTimeout(6000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    const base = process.argv[2],
      shot = async (n) => p.screenshot({ path: '/tmp/read-' + n + '.png' })
    await p.clock.setFixedTime(new Date('2026-12-16T23:53+08:00'))
    const click = (s) => p.locator(s).first().click()
    const button = (a) => click('[data-act="' + a + '"]')
    const close = () => button('close')
    const ready = async () => {
      await p.waitForSelector('#studio[aria-busy=false]', { state: 'attached' })
      await p.waitForSelector('#list article')
    }
    const get = async (u) => {
      await p.goto(base + u)
      await ready()
    }
    await get('')
    await shot('home')
    for (const t of ['moments', 'hot', 'issues']) {
      await click('#discoverBar [data-discover="' + t + '"]')
      await p.waitForTimeout(270)
      await shot(t)
      if (t === 'moments') {
        await click('[data-moment="kitchen"]')
        await p.waitForSelector('.momentPath li')
        await shot('kitchen')
        await click('[data-scene-save]')
        await click('[data-scene-step]')
        await click('[data-scene-text]')
        console.log((await p.evaluate(() => navigator.clipboard.readText())).slice(-93))
        assert.match(await p.evaluate(() => navigator.clipboard.readText()), /moment=kitchen/)
        await click('[data-flow=latest]')
        await click('[data-scene-skip]')
      }
      if (t === 'issues') {
        await click('[data-issue-date="2026-12-16"]')
        await p.locator('.issue').waitFor()
      }
      await close()
    }
    await get('?q=' + encodeURIComponent('萝卜'))
    await click('[data-moment="kitchen"]')
    assert.equal(await p.locator('[data-scene-step][aria-pressed=true]').count(), 1)
    await close()
    await button('ask')
    const input = p.locator('.search input')
    await input.fill('彩排站位')
    await input.press('Enter')
    await button('shareSearch')
    assert.match(await p.evaluate(() => navigator.clipboard.readText()), /\\?q=/)
    await close()
    await button('ask')
    assert.ok((await p.locator('.recentSearch').innerText()).includes('彩排站位'))
    await button('forgetSearch')
    assert.equal((await p.locator('.recentSearch').innerText()).trim(), '')
    await close()
    await click('.dayBreak button[data-fold-date]')
    assert.equal(
      await p.locator('.dayBreak button[data-fold-date]').first().getAttribute('aria-expanded'),
      'false',
    )
    await click('.dayBreak button[data-fold-date]')
    await p.locator('#unread').check()
    const first = p.locator('#list article').first()
    const id = await first.getAttribute('data-id')
    await first.locator('[data-act=read]').click()
    assert.equal(await first.getAttribute('data-id'), id)
    await p.locator('#unread').uncheck()
    await p.locator('#unread').check()
    assert.notEqual(await first.getAttribute('data-id'), id)
    await p.locator('#unread').uncheck()
    await p.locator('#list article').nth(7).scrollIntoViewIfNeeded()
    await p.reload()
    await ready()
    await click('[data-act="resumeSpot"]')
    await get('?moment=little-white')
    await p.waitForSelector('.sceneSave,[data-scene-save]')
    await p.setViewportSize({ width: 1320, height: 870 })
    await p.waitForTimeout(300)
    await shot('desktop')
    await close()
    await p.setViewportSize({ width: 393, height: 852 })
    await button('mine')
    const exported = p.waitForEvent('download')
    await button('exportSaved')
    const file = await exported
    assert.match(require('fs').readFileSync(await file.path(), 'utf-8'), /moment=kitchen/)
    await close()
    await p.goto(base + 'agent/')
    await p.locator('#readerDownload[href^="blob:"]').waitFor()
    const downloading = p.waitForEvent('download')
    await click('#readerDownload')
    const guide = await downloading
    assert.equal(guide.suggestedFilename(), 'SKILL.md')
    assert.deepEqual(
      require('node:fs').readFileSync(await guide.path()),
      require('node:fs').readFileSync(require('node:path').join(__dirname, 'agent/reader.md')),
    )
    await click('[data-copy="reader"]')
    assert.match(await p.evaluate(() => navigator.clipboard.readText()), /agent\/reader\.txt/)
    console.log('PASS 阅读指南原样下载，复制的助手指令指向公开文本')
    for (const key of ['daily', 'weekly', 'monthly']) {
      await click('[data-copy="r-' + key + '"]')
      assert.ok((await p.evaluate(() => navigator.clipboard.readText())).endsWith(key + '.xml'))
    }
    await p.locator('#rss-list').scrollIntoViewIfNeeded()
    await shot('feeds')
    await p.goto(base + 'about.html')
    await p.waitForTimeout(350)
    await shot('about')
    assert.deepEqual(errors, [])
    console.log('PASS 手动进度和片单、搜索分享与清空、日期折叠、未读固定和返回定位、三种 RSS 复制')
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})

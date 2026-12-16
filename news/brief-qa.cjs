/* Usage: node brief-qa.cjs http://localhost:8080/news/
   Verification for the 2026-12-16 edition. The browser clock is pinned to Beijing 23:40. */
const { chromium } = require('playwright'),
  bin = require('@sparticuz/chromium'),
  assert = require('node:assert/strict')
;(async () => {
  const base = process.argv[2],
    live = base.startsWith('https:')
  const b = await chromium.launch({ args: bin.args, executablePath: await bin.executablePath() })
  try {
    const p = await b.newPage({
      viewport: { width: 393, height: 852 },
      locale: 'zh-CN',
      timezoneId: 'Australia/Sydney',
    })
    const errors = [],
      cache = new Map()
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(live ? 45000 : 6000)
    await p.clock.setFixedTime(new Date('2026-12-16T23:40+08:00'))
    await p.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (v) => {
            window.__copy = v
          },
        },
      })
    })
    await p.route('**/*', async (r) => {
      const url = r.request().url()
      if (!url.startsWith(base)) return r.abort()
      if (!live) return r.continue()
      if (!cache.has(url)) {
        const res = await fetch(url, { signal: AbortSignal.timeout(38000) })
        const headers = Object.fromEntries(res.headers)
        for (const key of ['content-length', 'content-encoding', 'transfer-encoding']) delete headers[key]
        if (!res.ok) errors.push(res.status + ' ' + url)
        cache.set(url, { headers, status: res.status, body: Buffer.from(await res.arrayBuffer()) })
      }
      return r.fulfill(cache.get(url))
    })
    const set = async (w) => {
      await p.setViewportSize({ width: w, height: 852 })
      const bad = await p.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(
            'dialog[open],dialog[open] #inside,.issue,.briefRail,.modes,.modes span',
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 2)
          .map((e) => e.id || e.className || e.tagName),
      )
      assert.deepEqual(bad, [], '横向溢出 ' + w + ': ' + bad.join(','))
    }
    const go = async (url) => {
      await p.goto(url)
      await p.waitForSelector('#list article')
      await p.waitForSelector('#studio[aria-busy="false"]', { state: 'attached' })
    }
    const snap = async (k) => {
      if (process.env.CZ_SHOTS)
        await p.screenshot({ path: '/tmp/' + (live ? 'prod' : 'local') + '-brief-' + k + '.png' })
    }
    const copied = async (sel) => {
      await p.evaluate(() => {
        window.__copy = ''
      })
      await p.locator(sel).first().click()
      await p.waitForFunction(() => !!window.__copy)
      return p.evaluate(() => window.__copy)
    }
    const act = (name) =>
      p
        .locator('#sheet [data-act="' + name + '"]')
        .first()
        .click()
    const pick = (name) => p.locator('.briefRail [data-scope="' + name + '"]').click()
    const flip = (name) => p.locator('.issue [data-period="' + name + '"]').click()
    const related = '.issueStory:has([data-row="detail-company"]) .issueLinks a'
    await go(base)
    for (const w of [320, 393, 768, 1366, 393]) await set(w)
    await snap('home')
    await pick('day')
    await p.locator('.issueEntry').first().waitFor()
    assert.equal(await p.locator(related).count(), 1)
    assert.match(await p.locator(related).first().innerText(), /细节/)
    assert.match(await p.locator(related).first().getAttribute('href'), /^https:\/\//)
    assert(
      await p
        .locator(related)
        .first()
        .evaluate((el) => el.getBoundingClientRect().bottom < innerHeight),
    )
    assert.equal(await p.locator('.issueEntry[href="?archive=p-qing-winter"]').count(), 1)
    assert.match(await p.locator('.issueEntry[href="?event=d2"]').innerText(), /赛果已折叠/)
    await snap('day')
    console.log('PASS D1 首页直达日报，当日原帖一键可见，图册与防剧透')
    await act('detail')
    await act('return')
    await p.locator('.issueTabs').waitFor()
    const text = await copied('.issue [data-act=copyDay]')
    assert.match(text, /日报/)
    assert.match(text, /report=day&date=2026-12-16/)
    assert.doesNotMatch(text, /藏进了歌里|107 分|晋级/)
    await act('prev')
    assert.equal(await p.locator('.issueDate input').inputValue(), '2026-12-15')
    await act('next')
    assert.equal(await p.locator('.issueDate input').inputValue(), '2026-12-16')
    console.log('PASS D2 返回日报、复制摘要、前后翻日')
    await act('close')
    await pick('week')
    for (const w of [320, 360, 393, 768, 1366, 393]) await set(w)
    await snap('week')
    assert.equal(await p.locator(related).count(), 2)
    assert.equal(await p.locator('.issueStory').count(), 5)
    assert.equal(await p.locator('.issueStory:has([data-row=hug])').count(), 1)
    const u = new URL(await copied('.issue [data-act=copyIssue]'))
    assert.equal(u.search, '?report=week&date=2026-12-14')
    await go(base + u.search)
    await p.waitForSelector('.issue [data-period=week][aria-pressed=true]')
    assert.equal(await p.locator(related).count(), 2)
    console.log('PASS D3 周报保留跨天的原片，分享链接恢复本周')
    await act('close')
    await pick('month')
    assert.equal(await p.locator('.issueStory').count(), 7)
    await set(320)
    await flip('24h')
    await set(393)
    assert.equal(await p.locator('.issueDate').count(), 0)
    assert.equal(await p.locator('.issueEntry').count(), 0)
    await flip('week')
    await p.locator('.issueReminder').click()
    await p.locator('#preview strong').waitFor()
    console.log('PASS D4 月报和滚动回顾')
    for (const w of [320, 360, 393, 540, 720, 730, 900, 1366, 393]) await set(w)
    await snap('agent')
    assert.match(await p.locator('#preview a').getAttribute('href'), /report=week&date=2026-12-07/)
    const week = await copied('[data-copy=prompt]')
    assert.match(week, /每周一早上 9 点/)
    assert.match(week, /上周一到上周日/)
    assert.match(week, /最多讲五个/)
    await p.locator('input[value=day]').click()
    await p.locator('#platform').selectOption('豆瓣')
    assert.match(await p.locator('#preview a').getAttribute('href'), /report=day&date=2026-12-15/)
    const today = await copied('[data-copy=prompt]')
    assert.match(today, /昨天零点/)
    assert.match(today, /只保留豆瓣/)
    assert.match(today, /最多讲三个/)
    assert.deepEqual(errors, [])
    console.log('PASS D5 早间日报与周一周报的指令、筛选与上期链接，页面无脚本错误')
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})

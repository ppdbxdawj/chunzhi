// Run against the built Pages tree, including its repository prefix. No SPA fallback.
const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
const { createServer } = require('node:http')
const { resolve, extname, sep } = require('node:path')
const { chromium } = require(process.env.CZ_QA_CHROME ? 'playwright-core' : 'playwright')
const root = process.env.CZ_QA_SITE ? resolve(process.env.CZ_QA_SITE) : resolve(__dirname, '..')
const mime = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png',
}
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    assert.ok(path.startsWith('/chunzhi/'))
    const file = resolve(root, path.slice(9) + (path.endsWith('/') ? 'index.html' : ''))
    assert.ok(file.startsWith(root + sep))
    const data = await readFile(file)
    res.writeHead(200, { 'content-type': (mime[extname(file)] || 'application/octet-stream') + ';charset=utf-8' })
    res.end(data)
  } catch {
    res.writeHead(404).end()
  }
})

async function main() {
  const { modules, oldPages } = await import('./routes.js')
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}/chunzhi/`
  const browser = await chromium.launch({ executablePath: process.env.CZ_QA_CHROME || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', error => errors.push([page.url(), error.message]))
    page.on('response', res => {
      if (res.status() >= 400) errors.push([page.url(), res.url(), res.status()])
    })
    await page.route('**/*', route => route.request().url().startsWith(new URL(base).origin + '/')
      ? route.continue() : route.abort())
    const shot = async name => {
      if (process.env.CZ_QA_ART)
        await page.screenshot({ path: resolve(process.env.CZ_QA_ART, `chunzhi-${name}.png`), animations: 'disabled' })
    }
    const fits = async () => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 1, `${page.url()} overflow ${overflow}`)
    }
    const assetPaths = () => page.evaluate(() => performance.getEntriesByType('resource')
      .map(entry => new URL(entry.name).pathname))
    const assets = async () => (await assetPaths()).map(p => p.split('/').at(-1))
    const open = async (path, final = path) => {
      await page.goto(base + path)
      await page.waitForURL(base + final)
      await page.waitForLoadState('networkidle')
      await fits()
      console.log('PASS', path || 'home', path === final ? '' : '→ ' + final)
    }
    for (const path of [...Object.keys(modules), ...Object.values(oldPages)]) {
      await open(path)
      const paths = await assetPaths()
      const files = paths.map(p => p.split('/').at(-1))
      if (!path) {
        assert.ok(!files.some(file => [
          'playlist.js', 'music-core.js', 'music-react.js', 'music-data.js', 'music-view.js',
          'music-index.json', 'music-notes.json', 'edition.json',
          'summer.webp', 'listening-coast.webp', 'listening-coast-preview.webp', 'listening-coast-sm.webp',
        ].includes(file)))
        assert.ok(paths.some(p => p.endsWith('/news/music/latest.json')))
        assert.ok(files.includes('summer-frame.webp'))
        await shot('home-mobile')
      }
      if (path === 'music/') {
        assert.ok(!files.includes('listening-coast.webp'))
        assert.ok(files.some(file => /^listening-coast-(?:sm|preview)\.webp$/.test(file)))
      }
      if (['music/', 'calendar/', 'archive/', 'following/'].includes(path)) {
        assert.ok(!files.some(file => /^(cloud-pair|summer.*|glass-.*)\.webp$/.test(file)), path)
        assert.equal(await page.locator('#list article').count(), 0, path)
        await page.locator('#primaryNav [data-page=home]').click()
        await page.locator('#list article').first().waitFor()
        await page.locator('.cloudPair').evaluate(image => image.decode())
        await page.goBack()
        await page.waitForURL(base + path)
      }
      if (['milestones/', 'watch/', 'weibo/', 'postcard/'].includes(path)) {
        assert.ok(!files.includes('postcards.webp'), path)
        assert.ok(files.some(file => /^postcard-\d\.webp$/.test(file)), path)
      }
      if (Object.hasOwn(modules, path)) {
        assert.equal(await page.locator('#primaryNav [data-page]').count(), 4)
        assert.equal(await page.locator('#primaryNav [aria-current="page"]').count(), 1)
      }
      if (['moments/', 'highlights/', 'reports/', 'search/'].includes(path)) {
        await page.locator('#sheet[open]').waitFor()
        await page.locator('[data-act="close"]').click()
        await page.waitForURL(base)
      }
    }
    for (const [old, next] of Object.entries(oldPages)) await open(old, next)
    await open('news/?page=cal', 'calendar/')
    await open('news/?page=mine', 'following/')
    await open('news/?archive=v-slower', 'archive/?archive=v-slower')
    await page.locator('#studio .solo').waitFor()
    await open('news/milestones.html#cup', 'milestones/#cup')
    await open('news/postcard.html?s=2.1wlntht.0elnmxb.07keyu8', 'postcard/?s=2.1wlntht.0elnmxb.07keyu8')
    await open('news/?report=week&date=2026-12-14', 'reports/?report=week&date=2026-12-14')
    await page.locator('[data-period=week][aria-pressed=true]').waitFor()
    await open('news/#journal/spring', 'music/')
    await page.locator('#musicPage dialog[open]').waitFor()
    await page.locator('#musicPage #journal-tab[aria-selected=true]').waitFor()
    await open('news/?from=share#journal/spring', 'music/?from=share')
    await page.locator('#musicPage dialog[open]').waitFor()
    await page.locator('#musicPage #journal-tab[aria-selected=true]').waitFor()
    // An unavailable music summary (and its fallback index) must not block the feed, or poison the next request.
    await page.route('**/music/latest.json', route => route.abort(), { times: 1 })
    await page.route('**/music-index.json', route => route.abort(), { times: 1 })
    await open('')
    await page.locator('#list article').first().waitFor()
    assert.equal(await page.locator('.listening.hasRecord').count(), 0)
    await open('news/', '')
    await page.route('**/music-notes.json', route => route.abort(), { times: 1 })
    await page.locator('.listening [data-note]').click()
    await page.locator('#inside [data-note]').filter({ hasText: '点击重试' }).click()
    await page.locator('#inside .musicReading').waitFor()
    const readingFiles = await assets()
    assert.ok(readingFiles.includes('music-data.js'))
    assert.ok(readingFiles.includes('music-notes.json'))
    assert.ok(!readingFiles.includes('music-react.js') && !readingFiles.includes('music-view.js'))
    assert.equal(page.url(), base)
    await page.locator('[data-act=close]').click()
    const header = await page.locator('header').elementHandle()
    await page.locator('.listening h2 a').click()
    const music = page.locator('#musicPage')
    await music.locator('#playlist-tab[aria-selected=true]').waitFor()
    assert.ok(await header.evaluate(node => node === document.querySelector('header')), '栏目切换应保留主站表头')
    await page.waitForLoadState('networkidle')
    await shot('music-mobile')
    await music.locator('.artOpen').click()
    await music.locator('dialog.artDialog[open] .artScene img').waitFor()
    assert.match(await music.locator('.artScene img').getAttribute('src'), /listening-coast\.webp$/)
    await music.locator('.artZoom').click()
    assert.equal(await music.locator('.artZoom').getAttribute('aria-pressed'), 'true')
    await music.locator('dialog.artDialog[open] .dtop button[aria-label="关闭"]').click()
    await music.locator('#journal-tab').click()
    await music.locator('.echoHub').waitFor()
    assert.equal(page.url(), base + 'music/')
    const count = await music.locator('.musicTitle span').innerText()
    assert.ok(parseInt(count, 10) >= 64, count)
    await shot('journal-mobile')
    await page.locator('header .searchBar').click()
    await page.locator('.search input').fill('24 春')
    await page.locator('.search input').press('Enter')
    await page.locator('[data-note=spring]').click()
    await page.locator('.musicReading').waitFor()
    await page.locator('[data-act=backMusicSearch]').click()
    assert.equal(await page.locator('.search input').inputValue(), '24 春')
    await page.locator('[data-act=close]').click()
    await page.waitForURL(base + 'music/')
    await music.locator('#journal-tab[aria-selected=true]').waitFor()
    await page.locator('#primaryNav [data-page=cal]').click()
    await page.waitForURL(base + 'calendar/')
    await page.goBack()
    await music.locator('#journal-tab[aria-selected=true]').waitFor()
    await page.goBack()
    await page.waitForURL(base)
    await page.locator('.listening .recordLinks a').first().click()
    await music.locator('#playlist-tab[aria-selected=true]').waitFor()
    await page.locator('header .searchBar').click()
    await page.waitForURL(base + 'search/')
    await page.reload()
    await page.locator('#sheet[open] [data-act=close]').click()
    await page.waitForURL(base + 'music/')
    await music.locator('#playlist-tab[aria-selected=true]').waitFor()
    await page.locator('#primaryNav [data-page=home]').click()
    await page.waitForURL(base)
    await open('#journal/spring', 'music/')
    await music.locator('dialog[open]').waitFor()
    assert.match(await music.locator('dialog[open]').innerText(), /24 春/)
    assert.equal(await music.locator('dialog[open] [aria-label="公开链接"]').inputValue(),
      'https://ppdbxdawj.github.io/chunzhi/music/?note=spring')
    await open('music/?note=spring', 'music/?note=spring')
    await music.locator('dialog[open]').waitFor()
    assert.match(await music.locator('dialog[open]').innerText(), /24 春/)
    await open('news/?note=spring', 'music/?note=spring')
    await music.locator('dialog[open]').waitFor()
    await open('music/?snapshot=' + encodeURIComponent('2026-12-14T19:48:06'),
      'music/?snapshot=' + encodeURIComponent('2026-12-14T19:48:06'))
    assert.equal(await music.locator('.playSelect select').inputValue(), '2026-12-14T19:48:06')
    await open('music/?snapshot=' + encodeURIComponent('qingzhi:2026-12-18T01:11:38'),
      'music/?snapshot=' + encodeURIComponent('qingzhi:2026-12-18T01:11:38'))
    assert.equal(await music.locator('.playSelect select').inputValue(), 'qingzhi:2026-12-18T01:11:38')
    await open('#playlist', 'music/')
    await music.locator('#playlist-tab[aria-selected=true]').waitFor()
    const activeRound = music.locator('.roundHead[aria-expanded="true"]').first()
    const round = id => music.locator('[id="snapshot-' + id + '"]')
    const top = music.locator('.round.isOpen').first()
    const timeline = music.locator('.roundHead')
    assert.equal(await music.locator('.peopleSwitch').count(), 0)
    assert.equal(await timeline.first().getAttribute('aria-expanded'), 'true')
    const times = await timeline.locator('time').evaluateAll(nodes => nodes.map(n => n.dateTime))
    assert.deepEqual(times, [...times].sort().reverse())
    const recent = [...new Set(times.map(t => t.slice(0, 10)))].slice(0, 3)
    const visibleDates = () => music.locator('.round.isOpen .roundHead time').evaluateAll(ts => ts.map(t => t.dateTime))
    const expected = times.filter(t => recent.includes(t.slice(0, 10)))
    assert.deepEqual(await visibleDates(), expected)
    await timeline.nth(1).click()
    assert.deepEqual(await visibleDates(), expected.filter(t => t !== times[1]))
    await timeline.nth(1).click()
    assert.deepEqual(await visibleDates(), expected)
    const baiShift = round('2026-12-15T23:11:47')
    await music.locator('.playSelect select').selectOption('2026-12-15T23:11:47')
    await baiShift.locator('.openCompare').click()
    const compareDates = await baiShift.locator('.compareWhen option').evaluateAll(opts => opts.map(o => o.value))
    assert.deepEqual(compareDates, ['2026-12-14T19:48:06+08:00', '2026-12-14T10:17:24+08:00'])
    await baiShift.locator('.playSearch input').fill('下一篇章')
    assert.match(await baiShift.locator('.compareTable').innerText(), /下一篇章/)
    await music.locator('.playSelect select').selectOption('2026-12-14T19:48:06')
    await music.locator('.pairShift').waitFor()
    assert.equal(page.url(), base + 'music/')
    await open('#playlist/2026-12-14T19:48:06/note/spring', 'music/')
    assert.equal(await music.locator('.playSelect select').inputValue(), '2026-12-14T19:48:06')
    assert.match(await music.locator('dialog[open]').innerText(), /春/)
    await open('#playlist/qingzhi', 'music/')
    const dec18 = round('qingzhi:2026-12-18T01:11:38')
    assert.match(await activeRound.innerText(), /青稚/)
    assert.equal(await activeRound.locator('time').getAttribute('datetime'), '2026-12-20T13:12:35+08:00')
    assert.match(await top.locator('.titlePair').innerText(), /原题.*丘比特[\s\S]*现题.*Баллада/)
    assert.match(await top.locator('.watchPositions').first().innerText(), /4 项未变[\s\S]*富士山下/)
    assert.match(await dec18.locator('.watchPositions').innerText(), /3 项有变化[\s\S]*背叛 →[\s\S]*失眠/)
    assert.match(await dec18.locator('.moveCard').innerText(), /本期未显示/)
    assert.equal(await dec18.locator('.moveRow').count(), 5)
    await dec18.locator('.openCompare').click()
    assert.equal(await dec18.locator('.qingRow').count(), 6)
    for (const position of ['26', '25']) {
      await dec18.locator('.playSearch input').fill(position)
      assert.match(await dec18.locator('.qingRow').innerText(), /最后一页/)
      assert.equal(await dec18.locator('.qingPos').innerText(), '#26 → #25')
    }
    await dec18.locator('.playSearch input').fill('2')
    await dec18.locator('.qingRow').click()
    assert.match(await music.locator('dialog[open] .positionMeta').innerText(), /原 #2 · 本期未显示/)
    await music.locator('dialog[open] .dtop button[aria-label="关闭"]').click()
    await music.locator('.playSelect select').selectOption('qingzhi:2026-12-15T08:44:31')
    const dec15 = round('qingzhi:2026-12-15T08:44:31')
    await dec15.locator('.qingList .more').click()
    assert.equal(await dec15.locator('.qingRow').count(), 22)
    await dec15.locator('.playSearch input').fill('17')
    await dec15.locator('.qingRow').filter({ hasText: '爱我还是他' }).click()
    assert.match(await music.locator('dialog[open] .positionMeta').innerText(), /青稚/)
    await music.locator('dialog[open] .dtop button[aria-label="关闭"]').click()
    await music.locator('.backLatest').click()
    assert.equal(await timeline.first().getAttribute('aria-expanded'), 'true')
    await open('#journal/qz-1218-18', 'music/')
    assert.match(await music.locator('dialog[open] .positionMeta').innerText(), /#18 → #17/)
    assert.match(await music.locator('dialog[open] h2').innerText(), /我们的歌/)
    await open('#journal', 'music/')
    await music.locator('.echoHub').waitFor()
    await page.setViewportSize({ width: 1366, height: 870 })
    await fits()
    await shot('journal-desktop')
    await music.locator('#playlist-tab').click()
    await fits()
    await shot('music-desktop')
    await page.setViewportSize({ width: 320, height: 760 })
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'night'
      document.documentElement.dataset.size = 'large'
      document.styleSheets[0].insertRule('* {backdrop-filter:none!important}')
    })
    await fits()
    await music.locator('#journal-tab').click()
    await fits()
    await music.locator('.goTraj').waitFor()
    assert.match(await music.locator('.goTraj').evaluate(el => getComputedStyle(el).backgroundImage), /gradient/)
    await shot('journal-night')

    // Simulate new issues & revisions via Schema v2 (music/latest.json + music-index.json + music-notes.json) without writing to disk.
    const { upsertNote } = await import('./music-core.js')
    const { buildLatestProjection } = await import('../src/features/music/artifacts.mjs')
    const indexFixture = JSON.parse(await readFile(resolve(root, 'news/music-index.json'), 'utf8'))
    let notesFixture = JSON.parse(await readFile(resolve(root, 'news/music-notes.json'), 'utf8'))
    const latestFromIndex = () => buildLatestProjection(indexFixture, {}, { notes: notesFixture })
    await page.route('**/music/latest.json', route => route.fulfill({ json: latestFromIndex() }))
    await page.route('**/music-index.json', route => route.fulfill({ json: indexFixture }))
    await page.route('**/music-notes.json', route => route.fulfill({ json: notesFixture }))
    await open('following/')
    assert.ok(!(await assets()).includes('music-notes.json'))
    const musicFollow = key => page.locator(`#studio .waitlist [data-follow="m:${key}:any"]`)
    await musicFollow('both').click()
    await page.waitForFunction(() => {
      const sub = JSON.parse(localStorage.getItem('cz2.watch'))?.['m:both:any']
      return sub?.seen?.['n:spring'] && !sub.pending
    })
    await musicFollow('bai').click()
    const updates = page.locator('#studio .newItems')
    assert.equal(await updates.count(), 0, '首次订阅不应把历史当成更新')
    const spring = notesFixture.items.find(n => n.key === 'spring')
    spring.rev++
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await updates.getByText(/修订解读.*春/).waitFor()
    assert.equal(await updates.locator('a').count(), 1, '同时订阅双人与个人只应提示一次')
    await updates.locator('a').click()
    await page.waitForURL(base + 'music/?note=spring')
    await music.locator('dialog[open]').waitFor()
    await page.goBack()
    await page.waitForURL(base + 'following/')
    await updates.locator('[data-ack]').click()
    await open('following/')
    assert.equal(await updates.count(), 0, '已确认修订不应在刷新后重现')
    await musicFollow('bai').click()
    await musicFollow('both').click()
    spring.rev--
    await open('')
    assert.match(await page.locator('.listening time').innerText(), /青稚.*12\.20 13:12/)
    assert.match(await page.locator('.listening .recordBefore').innerText(), /丘比特/)
    assert.match(await page.locator('.listening .recordNote').innerText(), /现题.*Баллада/)
    assert.equal(await page.locator('.listening .recordBadge').innerText(), '标题变化')
    assert.equal(await page.locator('.listening .recordSlots').count(), 2)
    await page.locator('.listening [data-note=qz-1220-44]').click()
    assert.match(await page.locator('.musicReading').innerText(), /音源/)
    await page.locator('[data-act=close]').click()
    await page.locator('.listening h2 a').click()
    await top.locator('.readDiscovery').waitFor()
    assert.match(await activeRound.innerText(), /青稚/)
    await music.locator('#journal-tab').click()
    assert.match(await music.locator('.trajInfo').innerText(), /丘比特.*Баллада/)
    // Replay the original 18 December fixtures from their own starting point.
    indexFixture.snapshots = indexFixture.snapshots.filter(s => s.observedAt < '2026-12-18T09:00:00')
    notesFixture.items = notesFixture.items.filter(n => n.observedAt < '2026-12-18T09:00:00')
    const newestNote = {
      ...notesFixture.items[0],
      key: 'qa-qing',
      playlistId: 'qing',
      who: '青稚',
      snapshotId: 'qingzhi:2026-12-18T09:00:00',
      title: '模拟曲目',
      artist: '测试',
      observedAt: '2026-12-18T09:00:00+08:00',
      date: '2026-12-18',
      pagePosition: 3,
      previousPagePosition: null,
      position: null,
      also: null,
      fact: '模拟调序',
      change: 'moved',
      links: [],
      related: [],
      rev: 1,
    }
    const newestSnap = {
      id: 'qingzhi:2026-12-18T09:00:00',
      playlistId: 'qing',
      who: '青稚',
      observedAt: '2026-12-18T09:00:00+08:00',
      previousSnapshotId: 'qingzhi:2026-12-18T01:11:38',
      previousAt: '2026-12-18T01:11:38+08:00',
      kind: 'update',
      coverage: 'partial',
      noteKeys: ['qa-qing'],
      diff: {
        headline: '《模拟曲目》',
        focusKey: 'qa-qing',
        focusTitle: '《模拟曲目》',
        focusPos: 3,
        badge: '位置变化',
        detail: '模拟调序',
        summary: '模拟调序',
        added: [],
        missing: [],
        windowEvicted: [],
        moved: [
          { title: '模拟曲目', artist: '测试', prevPos: 4, pos: 3, delta: -1, noteKey: 'qa-qing' },
          { title: '相邻曲目', artist: '测试', prevPos: 3, pos: 4, delta: 1 },
        ],
        shifts: [],
      },
    }
    notesFixture.items.unshift(newestNote)
    indexFixture.snapshots.unshift(newestSnap)
    const compactDiff = latestFromIndex().snapshots[0].diff
    assert.equal(compactDiff.counts.moved, 2)
    assert.equal(compactDiff.moved, undefined)
    await open('')
    assert.match(await page.locator('.listening time').innerText(), /青稚/)
    assert.equal(await page.locator('.listening .recordLinks a').first().innerText(), '看对照')
    await page.locator('.listening [data-note=qa-qing]').click()
    assert.match(await page.locator('.musicReading').innerText(), /青稚/)
    await page.locator('[data-act=close]').click()
    await page.locator('.listening h2 a').click()
    await top.locator('.singleUpdate').waitFor()
    assert.match(await activeRound.innerText(), /青稚/)
    assert.match(await top.locator('.singleUpdate').innerText(), /模拟曲目/)
    assert.match(await top.locator('.sourceRow a').getAttribute('href'), /7456121387603771401/)
    await top.locator('.openCompare').click()
    assert.equal(await music.locator('.compareWhen option').count(), 2)
    assert.equal(await music.locator('.compareWhen select').inputValue(), '2026-12-18T01:11:38+08:00')
    await music.locator('#journal-tab').click()
    assert.match(await music.locator('.trajInfo').innerText(), /青稚的歌单.*模拟曲目/s)
    await music.locator('.goTraj').click()
    await fits()
    assert.equal(page.url(), base + 'music/')
    // A corrected title at the same observation time must still reach both views.
    const beforeEdit = notesFixture
    const revised = upsertNote(notesFixture, indexFixture, { key: newestNote.key, title: '同一期更正' })
    assert.deepEqual(revised.index, indexFixture)
    notesFixture = revised.notes
    await page.evaluate(() => {
      const now = Date.now()
      Date.now = () => now + 61000
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await top.locator('.singleUpdate').filter({ hasText: revised.item.title }).waitFor()
    assert.match(await page.locator('.listening .recordNote').textContent(), /同一期更正/)
    await open('')
    assert.match(await page.locator('.listening .recordNote').innerText(), /同一期更正/)
    assert.ok(!(await assets()).includes('music-notes.json'))
    notesFixture = beforeEdit
    notesFixture.items.unshift({
      ...newestNote,
      playlistId: 'bai',
      who: '白小纯',
      snapshotId: '2026-12-18T09:00:00',
      key: 'qa-bai',
      title: '另一份歌单',
    })
    indexFixture.snapshots.unshift({
      ...newestSnap,
      id: '2026-12-18T09:00:00',
      playlistId: 'bai',
      who: '白小纯',
      previousSnapshotId: '2026-12-15T23:11:47',
      previousAt: '2026-12-15T23:11:47+08:00',
      noteKeys: ['qa-bai'],
      diff: {
        ...newestSnap.diff,
        headline: '《另一份歌单》',
        focusKey: 'qa-bai',
        focusTitle: '《另一份歌单》',
      },
    })
    await open('')
    assert.match(await page.locator('.listening time').innerText(), /白小纯、青稚/)
    await page.locator('.listening h2 a').click()
    await music.locator('.newMark').first().waitFor()
    assert.equal(await music.locator('.newMark').count(), 2)
    assert.match(await music.locator('.round').nth(1).innerText(), /模拟曲目/)
    // Objective-only auto-fetched diff snapshot (zero prose notes yet) must render cleanly via universal DiffCard.
    indexFixture.snapshots.unshift({
      id: '2026-12-18T10:30:00',
      playlistId: 'bai',
      who: '白小纯',
      observedAt: '2026-12-18T10:30:00+08:00',
      previousSnapshotId: '2026-12-18T09:00:00',
      previousAt: '2026-12-18T09:00:00+08:00',
      kind: 'update',
      coverage: 'full',
      counts: { total: 99, songs: 94, videos: 5 },
      noteKeys: [],
      diff: {
        headline: '《自动捕获新曲》',
        focusKey: null,
        focusTitle: '《自动捕获新曲》',
        focusPos: 1,
        badge: '首次出现',
        detail: '原 1–98 项顺延至 2–99',
        summary: '新增 1 项，原 1–98 项顺延至 2–99',
        added: [{ mediaId: 'auto1', kind: 'track', pos: 1, title: '自动捕获新曲', artist: '自动歌手' }],
        missing: [],
        windowEvicted: [{ mediaId: 'tail1', kind: 'track', prevPos: 99, title: '末尾曲', artist: '旧歌手' }],
        moved: [{ mediaId: 'm2', kind: 'track', prevPos: 1, pos: 2, delta: 1, title: '原首曲', artist: '歌手甲', noteKey: null }],
        shifts: [{ fromStart: 1, fromEnd: 98, toStart: 2, toEnd: 99, delta: 1 }],
      },
    })
    await open('')
    assert.match(await page.locator('.listening .recordNote').innerText(), /自动捕获新曲/)
    assert.equal(await page.locator('.listening .recordBadge').innerText(), '首次出现')
    await page.locator('.listening h2 a').click()
    await music.locator('.moveCard').first().waitFor()
    assert.match(await music.locator('.moveCard').first().innerText(), /自动捕获新曲/)
    assert.match(await music.locator('.moveCard').first().innerText(), /滑出公开分享页展示窗口/)
    await fits()
    assert.deepEqual(errors, [])
    console.log('PASS navigation, history, song notes, search, theme and responsive layout')
  } finally {
    await browser.close()
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => server.close())

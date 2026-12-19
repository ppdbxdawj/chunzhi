import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isModuleHref, legacyTarget, modules, oldPages, resolveSiteHref } from './routes.js'
import { snapshots } from '../src/features/music/music.js'
import * as playlist from './playlist.js'
import { BAI, QING, requestMusicIndex, requestMusicNotes, roundsFromIndex } from './playlist.js'
import { normalizeNotesDoc } from './music-data.js'

test('听歌记前端已完全移除旧版 v1 读取与回退接口，仅走 Schema v2', () => {
  assert.equal('requestEdition' in playlist, false)
  assert.equal('playlistRounds' in playlist, false)
  assert.deepEqual(normalizeNotesDoc({ edition: 1, stories: [{ key: 'a' }] }), [])
  assert.deepEqual(normalizeNotesDoc({ schema: 1, items: [{ key: 'a' }] }), [])
  assert.deepEqual(snapshots([{ key: 'a', observedAt: '2026-12-18T02:00:00+08:00', title: '曲', artist: '歌手' }]), [])
})

test('Schema v2 歌单索引与单曲解读请求仅合并并发，失败可立即重试', async t => {
  let indexCalls = 0
  let notesCalls = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.cache, 'no-cache')
    const pathname = String(url)
    if (pathname.endsWith('/music-index.json')) {
      const attempt = ++indexCalls
      if (attempt === 1) return { ok: false, status: 503 }
      return { ok: true, json: async () => ({ schema: 2, attempt }) }
    }
    if (pathname.endsWith('/music-notes.json')) {
      const attempt = ++notesCalls
      if (attempt === 1) return { ok: false, status: 502 }
      return { ok: true, json: async () => ({ schema: 2, items: [], attempt }) }
    }
    assert.fail('Unexpected fetch URL: ' + pathname)
  })
  const failedIndex = requestMusicIndex()
  assert.equal(requestMusicIndex(), failedIndex)
  await assert.rejects(failedIndex, /未能载入歌单索引/)
  const retryIndex = requestMusicIndex()
  assert.equal(requestMusicIndex(), retryIndex)
  assert.deepEqual(await retryIndex, { schema: 2, attempt: 2 })
  assert.deepEqual(await requestMusicIndex(), { schema: 2, attempt: 3 })

  const failedNotes = requestMusicNotes()
  assert.equal(requestMusicNotes(), failedNotes)
  await assert.rejects(failedNotes, /未能载入单曲解读/)
  const retryNotes = requestMusicNotes()
  assert.equal(requestMusicNotes(), retryNotes)
  assert.deepEqual(await retryNotes, { schema: 2, items: [], attempt: 2 })
})

test('旧地址只在明确的页面入口单跳跳转，根路径和子路径均保留参数且绝无循环', () => {
  for (const base of ['https://example.test/', 'https://example.test/chunzhi/']) {
    const baseUrl = new URL(base)
    const target = (path) => legacyTarget(new URL(path, baseUrl), baseUrl)
    for (const [old, next] of [
      ['news', ''], ['news/', ''], ['news/index.html', ''], ['news/?page=cal', 'calendar/'],
      ['news/?event=show-cook', 'calendar/?event=show-cook'],
      ['news/?page=archive&who=qing', 'archive/?who=qing'],
      ['news/?archive=v-slower', 'archive/?archive=v-slower'],
      ['news/?page=mine', 'following/'], ['news/?page=music', 'music/'],
      ['news/?id=hug', '?id=hug'], ['news/?book=tianba', '?book=tianba'],
      ['news/?discover=moments', 'moments/'], ['news/?moment=little-white', 'moments/?moment=little-white'],
      ['news/?discover=hot&hours=168', 'highlights/?hours=168'],
      ['news/?report=week&date=2026-12-14', 'reports/?report=week&date=2026-12-14'],
      ['news/?q=24', 'search/?q=24'], ['news/milestones.html#cup', 'milestones/#cup'],
      ['news/watch.html#gray', 'watch/#gray'], ['news/hot.html?who=both&date=2026-12-11', 'weibo/?who=both&date=2026-12-11'],
      ['news/postcard.html?s=2.1wlntht.0elnmxb', 'postcard/?s=2.1wlntht.0elnmxb'],
      ['news/sources.html', 'sources/'], ['news/about.html', 'about/'],
      ['news/agent', 'agent/'], ['news/agent/', 'agent/'], ['news/agent/index.html', 'agent/'],
      ['news/agent/push.html#setup', 'agent/push/#setup'],
      ['#journal/spring', 'music/#journal/spring'], ['#playlist/qingzhi', 'music/#playlist/qingzhi'],
      ['?from=share#journal/spring', 'music/?from=share#journal/spring'],
      ['news/#journal/spring', 'music/#journal/spring'],
      ['news/?from=share#journal/spring', 'music/?from=share#journal/spring'],
      ['news/index.html#playlist/qingzhi', 'music/#playlist/qingzhi'],
    ]) {
      const resolved = target(old)
      assert.equal(resolved, base + next, old)
      // Strict single-hop / no-loop invariant
      assert.equal(legacyTarget(new URL(resolved), baseUrl), null, 'loop on ' + resolved)
    }
    for (const path of [
      '', 'calendar/', 'archive/', 'following/', 'music/#journal/spring', 'moments/', 'highlights/', 'reports/',
      'search/', 'milestones/', 'watch/', 'weibo/', 'postcard/?s=2.1wlntht.0elnmxb', 'sources/', 'about/',
      'agent/', 'agent/push/#setup', 'edition.json', 'news/rss.xml', 'news/daily.xml', 'news/feed.json',
      'news/calendar.ics', 'news/music-index.json', 'news/music-notes.json', 'news/llms.txt',
    ])
      assert.equal(target(path), null, path)

    assert.equal(resolveSiteHref('milestones/#snow', baseUrl), base + 'milestones/#snow')
    assert.equal(resolveSiteHref('../milestones/#snow', baseUrl), base + 'milestones/#snow')
    assert.equal(resolveSiteHref('milestones.html#snow', baseUrl), base + 'milestones/#snow')
    assert.equal(resolveSiteHref('./?moment=snow-talk', baseUrl), base + 'moments/?moment=snow-talk')
    assert.equal(resolveSiteHref('calendar/?event=meet', baseUrl), base + 'calendar/?event=meet')
    assert.equal(resolveSiteHref('https://www.douyin.com/video/123', baseUrl), 'https://www.douyin.com/video/123')
    assert.equal(isModuleHref(base + 'calendar/?event=meet', baseUrl), true)
    assert.equal(isModuleHref(base + 'milestones/#transfer', baseUrl), false)
    assert.equal(isModuleHref('https://www.douyin.com/video/123', baseUrl), false)
  }
})

test('每个固定入口可冷启动，原页面只保留地址转换与无 JS 安全兜底（不加抢跑 meta refresh），不复制旧应用', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  for (const path of [...Object.keys(modules), ...Object.values(oldPages)]) {
    const html = read(path + 'index.html')
    assert.ok(html.includes(`rel="canonical" href="https://ppdbxdawj.github.io/chunzhi/${path}"`), path)
    assert.ok(!html.includes('name="robots" content="noindex'), path)
  }
  for (const path of ['news/index.html', ...Object.keys(oldPages)]) {
    const html = read(path)
    assert.match(html, /redirect\.js/)
    assert.match(html, /<noscript>/)
    assert.match(html, /<a href="[^"]+">打开春至新版页面<\/a>/)
    assert.doesNotMatch(html, /http-equiv="refresh"/i)
    assert.doesNotMatch(html, /front\.js/)
  }
  assert.match(read('news/index.html'), /但愿来年春至，同篇再写双星。/)
})

test('旧歌单定位保留，青稚分三页核对的曲目只算一次，顺延不跨人', () => {
  const indexDoc = JSON.parse(readFileSync(new URL('./music-index.json', import.meta.url)))
  const notesDoc = JSON.parse(readFileSync(new URL('./music-notes.json', import.meta.url)))
  const notes = normalizeNotesDoc(notesDoc)
  const records = snapshots(indexDoc, notes).filter(r => r.at <= '2026-12-15T23:11:47+08:00')
  assert.deepEqual(records.map(r => r.id), ['2026-12-15T23:11:47', 'qingzhi:2026-12-15T08:44:31', '2026-12-14T19:48:06', '2026-12-14T10:17:24'])
  assert.equal(records[0].shift.item.title, '坦荡赤子书')
  assert.equal(records[0].shift.pairs.find(pair => pair.before.key === 'spring').after.pagePosition, 26)
  assert.ok(records[0].shift.pairs.every(pair => pair.before.who !== QING))
  assert.equal(records[1].changes.length, 22)
  assert.equal(new Set(records[1].changes.map(s => s.observedAt)).size, 3)
  assert.equal(records[1].changes[0].title, '春泥')
})

test('青稚 18 日六篇与首页同一期，保留未显示及前移的原页编号', () => {
  const indexDoc = JSON.parse(readFileSync(new URL('./music-index.json', import.meta.url)))
  const notesDoc = JSON.parse(readFileSync(new URL('./music-notes.json', import.meta.url)))
  const notes = normalizeNotesDoc(notesDoc)
  const list = snapshots(indexDoc, notes)
  assert.equal(list[0].id, roundsFromIndex(indexDoc)[0].id)
  const qing18 = list.find(r => r.id === 'qingzhi:2026-12-18T01:11:38')
  assert.ok(qing18)
  assert.equal(qing18.who, QING)
  assert.equal(qing18.previousAt, '2026-12-17T23:10:10+08:00')
  assert.equal(qing18.feature.key, 'qz-1218-2')
  assert.equal(qing18.feature.badge, '本期未显示')
  assert.deepEqual(qing18.changes.map(s => [s.previousPagePosition, s.pagePosition]),
    [[2, undefined], [12, 11], [14, 13], [18, 17], [26, 25], [60, 59]])
  assert.ok(qing18.changes.every(s => s.observedAt === qing18.at && s.who === QING && s.key === `qz-1218-${s.previousPagePosition}`))
  assert.ok(!qing18.songs.some(s => s.key === qing18.feature.key))
})

test('Schema v2 双人按观察时间排序；同秒各自成条且独立回放曲目轨迹', () => {
  const sameAt = '2026-12-18T02:00:00+08:00'
  const notes = [
    { key: 'a', who: BAI, playlistId: 'bai', date: '2026-12-18', observedAt: sameAt, title: '同名曲', artist: '歌手', pagePosition: 1, lead: 'L', reading: 'R', fact: 'F', caveat: 'C', links: [], related: [] },
    { key: 'b', who: QING, playlistId: 'qing', date: '2026-12-18', observedAt: sameAt, title: '同名曲', artist: '歌手', pagePosition: 3, lead: 'L', reading: 'R', fact: 'F', caveat: 'C', links: [], related: [] },
  ]
  const indexDoc = {
    schema: 2,
    snapshots: [
      { id: 'qingzhi:2026-12-18T02:00:00', playlistId: 'qing', who: QING, observedAt: sameAt, kind: 'update', coverage: 'partial', noteKeys: ['b'], diff: null },
      { id: '2026-12-18T02:00:00', playlistId: 'bai', who: BAI, observedAt: sameAt, kind: 'update', coverage: 'partial', noteKeys: ['a'], diff: null },
    ],
  }
  const records = snapshots(indexDoc, notes)
  assert.deepEqual(records.filter(r => r.latest).map(r => r.who), [BAI, QING])
  assert.notEqual(records[0].id, records[1].id)
  assert.equal(records[0].songs.length, 1)
  assert.equal(records[1].songs.find(song => song.title === '同名曲').pagePosition, 3)
  assert.ok(records.every(r => !r.shift))
})

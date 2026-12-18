import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { legacyTarget, modules, oldPages } from './routes.js'
import { snapshots } from './music.js'
import { BAI, QING, playlistRounds, requestEdition } from './playlist.js'

test('歌单仅合并并发请求，失败可重试，后续访问仍核对最新版', async t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url.pathname, /\/edition\.json$/)
    assert.equal(options.cache, 'no-cache')
    const attempt = ++calls
    if (attempt === 1) return { ok: false }
    return { ok: true, json: async () => ({ attempt }) }
  })
  const failed = requestEdition()
  assert.equal(requestEdition(), failed)
  await assert.rejects(failed, /未能载入/)
  const retry = requestEdition()
  assert.equal(requestEdition(), retry)
  assert.deepEqual(await retry, { attempt: 2 })
  assert.deepEqual(await requestEdition(), { attempt: 3 })
})

test('旧地址只在明确的页面入口跳转，根路径和项目子路径均不丢参数', () => {
  for (const base of ['https://example.test/', 'https://example.test/chunzhi/']) {
    const target = (path) => legacyTarget(new URL(path, base), new URL(base))
    for (const [old, next] of [
      ['news/', ''], ['news/index.html', ''], ['news/?page=cal', 'calendar/'],
      ['news/?event=show-cook', 'calendar/?event=show-cook'],
      ['news/?page=archive&who=qing', 'archive/?who=qing'],
      ['news/?archive=v-slower', 'archive/?archive=v-slower'],
      ['news/?page=mine', 'following/'], ['news/?id=hug', '?id=hug'],
      ['news/?discover=moments', 'moments/'], ['news/?moment=little-white', 'moments/?moment=little-white'],
      ['news/?discover=hot&hours=168', 'highlights/?hours=168'],
      ['news/?report=week&date=2026-12-14', 'reports/?report=week&date=2026-12-14'],
      ['news/?q=24', 'search/?q=24'], ['news/milestones.html#cup', 'milestones/#cup'],
      ['news/postcard.html?s=2.1wlntht.0elnmxb', 'postcard/?s=2.1wlntht.0elnmxb'],
      ['news/agent/push.html#setup', 'agent/push/#setup'],
      ['#journal/spring', 'music/#journal/spring'], ['#playlist/qingzhi', 'music/#playlist/qingzhi'],
    ]) assert.equal(target(old), base + next, old)
    for (const path of ['', 'music/#journal', 'calendar/', 'news/rss.xml', 'news/feed.json', 'news/calendar.ics'])
      assert.equal(target(path), null, path)
  }
})

test('每个固定入口可冷启动，原页面只保留地址转换，不复制旧应用', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  for (const path of [...Object.keys(modules), ...Object.values(oldPages)]) {
    const html = read(path + 'index.html')
    assert.ok(html.includes(`rel="canonical" href="https://ppdbxdawj.github.io/chunzhi/${path}"`), path)
    assert.ok(!html.includes('name="robots" content="noindex'), path)
  }
  for (const path of ['news/index.html', ...Object.keys(oldPages)]) {
    const html = read(path)
    assert.match(html, /redirect\.js/)
    assert.doesNotMatch(html, /front\.js/)
  }
})

test('旧歌单定位保留，青稚分三页核对的曲目只算一次，顺延不跨人', () => {
  const { stories } = JSON.parse(readFileSync(new URL('../edition.json', import.meta.url)))
  const records = snapshots(stories.slice().reverse()).filter(r => r.at <= '2026-12-15T23:11:47+08:00')
  assert.deepEqual(records.map(r => r.id), ['2026-12-15T23:11:47', 'qingzhi:2026-12-15T08:44:31', '2026-12-14T19:48:06', '2026-12-14T10:17:24'])
  assert.equal(records[0].shift.item.title, '坦荡赤子书')
  assert.equal(records[0].shift.pairs.find(pair => pair.before.key === 'spring').after.pagePosition, 26)
  assert.ok(records[0].shift.pairs.every(pair => pair.before.who !== QING))
  assert.equal(records[1].changes.length, 22)
  assert.equal(new Set(records[1].changes.map(s => s.observedAt)).size, 3)
  assert.equal(records[1].changes[0].title, '春泥')
})

test('青稚 18 日六篇与首页同一期，保留未显示及前移的原页编号', () => {
  const { stories } = JSON.parse(readFileSync(new URL('../edition.json', import.meta.url)))
  const data = stories.filter(s => s.observedAt < '2026-12-18T01:11:38+08:00')
  const [latest] = snapshots(data)
  assert.equal(latest.id, playlistRounds(data)[0].id)
  assert.equal(latest.who, QING)
  assert.equal(latest.previousAt, '2026-12-17T23:10:10+08:00')
  assert.equal(latest.feature.key, 'qz-1218-2')
  assert.equal(latest.feature.badge, '本期未显示')
  assert.deepEqual(latest.changes.map(s => [s.previousPagePosition, s.pagePosition]),
    [[2, undefined], [12, 11], [14, 13], [18, 17], [26, 25], [60, 59]])
  assert.ok(latest.changes.every(s => s.observedAt === latest.at && s.who === QING && s.key === `qz-1218-${s.previousPagePosition}`))
  assert.ok(!latest.songs.some(s => s.key === latest.feature.key))
})

test('双人按观察时间排序；同秒各自成条，未标明归属的旧数据仍属白小纯', () => {
  const latest = '2026-12-18T02:00:00+08:00'
  const one = { key: 'a', observedAt: latest, title: '同名曲', artist: '歌手', pagePosition: 1, fact: '' }
  const two = { ...one, who: 'qing', key: 'b', pagePosition: 3 }
  const omit = { ...two, change: 'omit', observedAt: '2026-12-18T09:00:00+08:00' }
  const records = snapshots([two, omit, one])
  assert.deepEqual(records.filter(r => r.latest).map(r => r.who), [BAI, QING])
  assert.notEqual(records[0].id, records[1].id)
  assert.equal(records[0].songs.length, 1)
  assert.equal(records[1].songs.find(song => song.title === two.title).pagePosition, 3)
  assert.ok(records.every(r => !r.shift))
  assert.equal(playlistRounds([two, omit, { ...one, observedAt: '2026-12-17T18:59:50+08:00' }])[0].who, QING)
  assert.equal(playlistRounds([one, { ...two, observedAt: '2026-12-17T18:59:50+08:00' }])[0].who, BAI)
  assert.equal(playlistRounds([])[0].id, 'qingzhi:2026-12-18T01:11:38')
})

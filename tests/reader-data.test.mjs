import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { requestMusicLatest, requestMusicSnapshot, roundsFromIndex } from '../news/playlist.js'
import { loadMusicStore } from '../news/music-cli.mjs'
import { snapshotArtifactPath } from '../src/features/music/artifacts.mjs'

test('首页只读轻量摘要；同一时间的两人都可见，缺失或不合法才兼容全量索引', async t => {
  const { index } = await loadMusicStore()
  const latest = JSON.parse(await readFile(new URL('../news/music/latest.json', import.meta.url)))
  const first = index.snapshots.map(s => s.observedAt).sort().at(-1)
  assert.equal(latest.schema, 2)
  assert.deepEqual(latest.snapshots.map(s => s.id).sort(), index.snapshots.filter(s => s.observedAt === first).map(s => s.id).sort())
  assert.ok(latest.checks.length <= 2 && !latest.curations && !latest.snapshots.some(s => s.tracks))
  assert.ok(Buffer.byteLength(JSON.stringify(latest)) < 8192, '首页不能带全量索引或曲目')
  const seen = []
  let mode = 'fresh'
  t.mock.method(globalThis, 'fetch', async url => {
    const name = new URL(url).pathname.split('/news/').at(-1)
    seen.push(name)
    if (name === 'music-index.json') return Response.json(index)
    if (name !== 'music/latest.json') throw Error('不应加载 ' + name)
    if (mode === 'old') return new Response('', { status: 404 })
    if (mode === 'bad') return Response.json({ schema: 2, snapshots: [{}] })
    if (mode === 'tie') return Response.json({ schema: 2, snapshots: [
      { ...latest.snapshots[0], id: 'tie1', playlistId: 'bai' },
      { ...latest.snapshots[0], id: 'tie2', playlistId: 'qing' },
    ] })
    return Response.json(latest)
  })
  const cards = await Promise.all([requestMusicLatest(), requestMusicLatest()])
  assert.deepEqual(seen.splice(0), ['music/latest.json'])
  assert.deepEqual(cards, [latest, latest])
  mode = 'tie'
  assert.deepEqual(roundsFromIndex(await requestMusicLatest()).map(r => r.latest), [true, true])
  assert.deepEqual(seen.splice(0), ['music/latest.json'])
  for (mode of ['old', 'bad']) {
    assert.deepEqual(await requestMusicLatest(), index)
    assert.deepEqual(seen.splice(0), ['music/latest.json', 'music-index.json'])
  }
  mode = 'fresh'
  assert.deepEqual(await requestMusicLatest(), latest)
  assert.deepEqual(seen, ['music/latest.json'])
})

test('历史曲目：只取选中单版；旧站或版本不匹配才读月档，不允许串人或串期', async t => {
  const { archives } = await loadMusicStore()
  const id = 'bai:baseline:2026-12-18T12:47:49'
  const expected = archives['2026-12'].snapshots[id]
  const edition = { id, at: expected.observedAt, playlistId: 'bai', snapshotFile: 'music-snapshots/2026-12.json' }
  const path = snapshotArtifactPath('bai', edition.at, id)
  const doc = JSON.parse(await readFile(new URL('../news/' + path, import.meta.url)))
  const seen = []
  let mode = 'fresh'
  t.mock.method(globalThis, 'fetch', async url => {
    const name = new URL(url).pathname.split('/news/').at(-1)
    seen.push(name)
    if (name === edition.snapshotFile) return Response.json(mode === 'missing' ? { snapshots: {} } : archives['2026-12'])
    return Response.json(mode === 'fresh' ? doc : { ...doc, playlistId: 'qing' })
  })
  assert.deepEqual((await requestMusicSnapshot(edition)).tracks, expected.tracks)
  assert.deepEqual(seen.splice(0), [path])
  assert.deepEqual(
    (await requestMusicSnapshot({ id, playlistId: 'bai', snapshotFile: edition.snapshotFile })).tracks,
    expected.tracks,
  )
  assert.deepEqual(seen.splice(0), [path])
  mode = 'wrong'
  assert.deepEqual((await requestMusicSnapshot(edition)).tracks, expected.tracks)
  assert.deepEqual(seen.splice(0), [path, edition.snapshotFile])
  mode = 'missing'
  await assert.rejects(requestMusicSnapshot(edition), /未找到这期/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createBackup, restoreBackup } from '../scripts/backup.mjs'
import { stagePagesData } from '../scripts/stage-pages-data.mjs'
import { musicHistory } from '../scripts/music-history.mjs'
import { loadMusicStore } from '../news/music-cli.mjs'
import { applyObservations, referencedSnapshotFiles, validateMusicStoreCrossRefs } from '../news/music-core.js'
import worker from '../news/edge/worker.mjs'
import { MemoryR2Bucket } from '../infra/edge/memory-r2.mjs'
import { buildPublishPlan, publishToEdge } from '../news/publish-edge.mjs'
import { buildSite, checkSite } from '../scripts/build-site.mjs'

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'chunzhi-recovery-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('公开数据备份：隔离恢复、快照和订阅不变；拒绝覆盖已有目录、校验失败或越界的备份', async t => {
  const dir = await workspace(t)
  const backup = join(dir, 'export')
  const out = join(dir, 'restored')
  const checked = await createBackup({ out: backup })
  assert.ok(checked.ok && checked.notes >= 64 && checked.archives >= 1)
  assert.deepEqual(await restoreBackup({ backup, out }), checked)
  const restored = await loadMusicStore(join(out, 'news'))
  const at = '2026-12-18T12:47:49+08:00'
  for (const [who, size] of [['bai', 99], ['qing', 85]]) {
    const baseline = musicHistory(restored, { who, at })
    assert.equal(baseline.tracks.length, size)
    assert.deepEqual(musicHistory(restored, { id: baseline.id }), baseline)
    assert.throws(() => musicHistory(restored, { who, at: '2026-12-18T02:00:00+08:00' }), /只有局部记录/)
  }
  assert.equal(musicHistory(restored).filter(s => s.coverage === 'partial').length >= 5, true)
  for (const name of ['edition.json', 'news/rss.xml', 'news/calendar.ics', 'news/music.xml',
    'news/music-snapshots/2026-12.json', 'news/music-notes.json']) {
    assert.deepEqual(await readFile(join(out, name)), await readFile(new URL('../' + name, import.meta.url)), name)
  }
  await assert.rejects(restoreBackup({ backup, out }), { code: 'EEXIST' })
  const corrupt = join(dir, 'corrupt')
  const path = join(backup, 'manifest.json')
  const manifest = JSON.parse(await readFile(path))
  await writeFile(path, JSON.stringify({ ...manifest, files: { '../escape': 'x', ...manifest.files } }))
  await assert.rejects(restoreBackup({ backup, out: corrupt }), /非公开备份路径/)
  await writeFile(path, JSON.stringify(manifest))
  await writeFile(join(backup, 'news/music-notes.json'), '{}')
  await assert.rejects(restoreBackup({ backup, out: corrupt }), /备份校验失败/)
  await assert.rejects(readFile(join(corrupt, 'news/feed.json')), { code: 'ENOENT' })
})

test('Pages 只读临时副本：校验 R2、拒绝回源和读时冲突，不动源目录或输出目录外的 edition', async t => {
  const dir = await workspace(t)
  const sentinel = join(dir, 'edition.json')
  await writeFile(sentinel, 'untouched')
  const edgeUrl = 'https://edge.invalid'
  let mode = 'ok'
  async function request(url, options) {
    assert.equal(options.redirect, 'error')
    const name = new URL(url).pathname
    assert.match(name, /^\/news\/music[-./]/)
    const head = options.method === 'HEAD'
    const body = head ? null : await readFile(new URL('..' + name, import.meta.url))
    return new Response(body, { headers: {
      'x-chunzhi-layer': mode === 'fallback' ? 'upstream' : 'r2',
      etag: head && mode === 'race' && name.endsWith('music-index.json') ? '"2"' : '"1"',
    } })
  }
  const stage = () => stagePagesData({ out: join(dir, mode), edgeUrl, request })
  assert.equal((await stage()).music, 'up-to-date')
  assert.deepEqual(await readFile(join(dir, 'ok/music.xml')), await readFile(new URL('../news/music.xml', import.meta.url)))
  mode = 'fallback'
  await assert.rejects(stage(), /R2/)
  mode = 'race'
  await assert.rejects(stage(), /已变化/)
  assert.equal(await readFile(sentinel, 'utf8'), 'untouched')
})

test('微博可独立备份；空快照和缺失 Edge 配置不允许自动降级', async t => {
  const dir = await workspace(t)
  const edgeUrl = 'https://edge.invalid'
  const headers = { 'x-chunzhi-layer': 'r2' }
  const raw = await readFile(new URL('../news/weibo-sample.json', import.meta.url))
  const options = { out: join(dir, 'copy'), music: false, weibo: true }
  await assert.rejects(createBackup(options), /缺少 CHUNZHI_EDGE_URL/)
  await assert.rejects(stagePagesData({ ...options, edgeUrl,
    request: () => Response.json({ version: 1, samples: [] }, { headers }) }), /倒退或为空/)
  const result = await createBackup({ ...options, edgeUrl, request: url => {
    assert.equal(url, `${edgeUrl}/news/weibo-sample.json`)
    return new Response(raw, { headers })
  } })
  assert.ok(result.ok)
  assert.deepEqual(await readFile(join(options.out, 'news/weibo-sample.json')), raw)
})

test('跨月第一条变动不会让两份静默基线在新环境中失去引用', async () => {
  const { index, archives } = await loadMusicStore()
  const initial = Object.entries(archives['2026-12'].snapshots).filter(([id]) => id.includes(':baseline:'))
  assert.equal(initial.length, 2)
  // Recreate the first observation after the month boundary even after the real site has advanced.
  const start = structuredClone(index)
  start.snapshots = start.snapshots.filter(s => s.observedAt < initial[0][1].observedAt)
  start.checked = start.updated = initial[0][1].observedAt
  start.checks = []
  delete start.archiveMonths
  const observations = initial.map(([id, entry]) => {
    const { playlistId, counts, trackHash } = entry
    delete start.playlists[playlistId].baselineSemanticHash
    Object.assign(start.playlists[playlistId], {
      baselineSnapshotId: id, baselineFile: 'music-snapshots/2026-12.json', baselineTrackHash: trackHash,
    })
    const tracks = structuredClone(entry.tracks)
    const [a, b] = tracks.filter(track => track.kind === 'track')
    const swapped = { ...a }
    Object.assign(a, b, { pos: swapped.pos, songPos: swapped.songPos })
    Object.assign(b, swapped, { pos: b.pos, songPos: b.songPos })
    return { playlistId, counts, tracks, ok: true, status: 'ok' }
  })
  const old = { ...archives['2026-12'], updated: start.checked, snapshots: Object.fromEntries(initial) }
  const checked = '2027-01-01T00:01:00+08:00'
  const next = applyObservations(start, { '2026-12': old }, { checked, observations }, { nowLimit: Date.parse(checked) })
  assert.equal(next.createdSnapshots.length, 2)
  assert.deepEqual(referencedSnapshotFiles(next.index), ['music-snapshots/2026-12.json', 'music-snapshots/2027-01.json'])
  assert.deepEqual(next.archives['2026-12'], old)
  const later = '2027-02-01T00:01:00+08:00'
  for (const obs of observations) obs.tracks[1].durationMs += 100
  const meta = applyObservations(next.index, next.archives, { checked: later, observations }, { nowLimit: Date.parse(later) })
  assert.equal(meta.metadataSnapshots.length, 2)
  assert.equal(meta.createdSnapshots.length, 0)
  assert.deepEqual(referencedSnapshotFiles(meta.index), [
    'music-snapshots/2026-12.json', 'music-snapshots/2027-01.json', 'music-snapshots/2027-02.json',
  ])
  const missing = { ...meta.archives }
  delete missing['2026-12']
  assert.throws(() => validateMusicStoreCrossRefs(meta.index, null, missing, Date.parse(later)), /历史月档缺失/)
})

test('真实公开数据 → 内存 Worker 事务 → Pages 隔离投影 → 发布包及恢复副本一致', async t => {
  const dir = await workspace(t)
  const edgeUrl = 'https://edge.invalid'
  const token = 'local-fixture-only-rollback-disabled'
  const env = {
    CHUNZHI_PUBLISH_TOKEN: token, DATA_BUCKET: new MemoryR2Bucket(),
    UPSTREAM_FETCH: async () => new Response(null, { status: 404 }),
  }
  const request = (url, init) => worker.fetch(new Request(url, init), env)
  const items = await buildPublishPlan({ files: ['music-index.json', 'music-notes.json', 'weibo-sample.json'] })
  const result = await publishToEdge({ edgeUrl, token, items, request })
  assert.equal(result.ok, true)
  const dataDir = join(dir, 'projection')
  const outDir = join(dir, 'site')
  await stagePagesData({ out: dataDir, edgeUrl, request, weibo: true })
  await buildSite({ dataDir, outDir })
  await checkSite({ dataDir, outDir })
  const backup = join(dir, 'backup')
  const recovered = join(dir, 'recovered')
  await createBackup({ out: backup, edgeUrl, request, weibo: true })
  await restoreBackup({ backup, out: recovered })
  for (const { name, body } of items) {
    assert.equal(await readFile(join(outDir, 'news', name), 'utf8'), body, name)
    assert.equal(await readFile(join(recovered, 'news', name), 'utf8'), body, name)
  }
})

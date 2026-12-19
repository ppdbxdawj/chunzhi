import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import worker, { isAllowedArtifact, validateArtifact } from '../news/edge/worker.mjs'
import { buildPublishPlan, publishToEdge, sha256HexSync } from '../news/publish-edge.mjs'
import { applyObservations, buildMusicRss, deriveLegacyEdition } from '../news/music-core.js'
import { MemoryR2Bucket } from '../infra/edge/memory-r2.mjs'

const TOKEN = 'test-legacy-music-secret-token-2026'
const EDGE_URL = 'https://edge.example.com'

function loadJson(rel) {
  return JSON.parse(readFileSync(new URL('../news/' + rel, import.meta.url), 'utf8'))
}

function makeEnv(overrides = {}) {
  const bucket = new MemoryR2Bucket()
  const upstreamCalls = []
  const env = {
    DATA_BUCKET: bucket,
    CHUNZHI_PUBLISH_TOKEN: TOKEN,
    UPSTREAM_ORIGIN: 'https://ppdbxdawj.github.io/chunzhi',
    UPSTREAM_FETCH: async (url) => {
      upstreamCalls.push(url)
      if (url.endsWith('/news/events.json')) {
        return new Response(readFileSync(new URL('../news/events.json', import.meta.url), 'utf8'), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      }
      return new Response('Not Found', { status: 404 })
    },
    ...overrides,
  }
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)
  return { bucket, env, upstreamCalls, workerFetch }
}

function sampleMusicArtifactsBuilder(indexDoc, _notesDoc, archives) {
  const map = new Map()
  const firstAt = indexDoc.snapshots[0].observedAt
  const latestSnaps = indexDoc.snapshots.filter((s) => s.observedAt === firstAt)
  map.set('music/latest.json', JSON.stringify({ schema: 2, snapshots: latestSnaps }) + '\n')

  const byMonth = new Map()
  for (const snap of indexDoc.snapshots) {
    const ym = snap.observedAt.slice(0, 7)
    if (!byMonth.has(ym)) byMonth.set(ym, [])
    const slug = snap.id.replace(/[^a-zA-Z0-9_-]/g, '_')
    const entry = { id: snap.id, playlistId: snap.playlistId, observedAt: snap.observedAt }
    const archSnap = archives?.[ym]?.snapshots?.[snap.id]
    if (archSnap) {
      const snapPath = `music/snapshots/${snap.playlistId}/${ym}/${slug}.json`
      entry.snapshotFile = snapPath
      map.set(
        snapPath,
        JSON.stringify({
          schema: 2,
          id: snap.id,
          playlistId: snap.playlistId,
          month: ym,
          observedAt: archSnap.observedAt,
          trackHash: archSnap.trackHash,
          tracks: archSnap.tracks,
        }) + '\n',
      )
    }
    if (snap.diff && snap.kind === 'update') {
      const diffPath = `music/diffs/${ym}/${slug}.json`
      entry.diffFile = diffPath
      map.set(
        diffPath,
        JSON.stringify({
          schema: 2,
          id: snap.id,
          playlistId: snap.playlistId,
          month: ym,
          observedAt: snap.observedAt,
          diff: snap.diff,
        }) + '\n',
      )
    }
    byMonth.get(ym).push(entry)
  }

  for (const [ym, items] of byMonth.entries()) {
    map.set(`music/timeline/${ym}.json`, JSON.stringify({ schema: 2, month: ym, snapshots: items }) + '\n')
  }
  return map
}

test('旧 R2 桶兼容（无 current.json / 无 manifest）：HEAD/GET/ETag/If-None-Match/If-Match/fallback 与渐进迁移', async () => {
  const { bucket, upstreamCalls, workerFetch } = makeEnv()
  const legacyFeedText = JSON.stringify({ ...loadJson('feed.json'), checked: '2026-12-18T08:00+08:00' })
  const legacyCfgText = JSON.stringify({ ...loadJson('site-config.json'), updated: '2026-12-18T08:00+08:00' })
  const legacyFeedSha = sha256HexSync(legacyFeedText)
  const legacyCfgSha = sha256HexSync(legacyCfgText)

  // 预置既有旧桶直存键（无 current.json，无 manifests/）
  const storedFeed = await bucket.put('news/feed.json', legacyFeedText, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    customMetadata: { stamp: '2026-12-18T08:00+08:00', sha256: legacyFeedSha },
  })
  const storedCfg = await bucket.put('news/site-config.json', legacyCfgText, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    customMetadata: { stamp: '2026-12-18T08:00+08:00', sha256: legacyCfgSha },
  })

  // 1) 无 manifest 时 HEAD / GET / ETag / If-None-Match 304 均兼容旧键
  const headFeed = await workerFetch(`${EDGE_URL}/news/feed.json`, { method: 'HEAD' })
  assert.equal(headFeed.status, 200)
  assert.equal(headFeed.headers.get('x-chunzhi-layer'), 'r2')
  assert.equal(headFeed.headers.get('etag'), storedFeed.httpEtag)
  assert.equal(headFeed.headers.get('x-chunzhi-sha256'), legacyFeedSha)

  const getFeed = await workerFetch(`${EDGE_URL}/news/feed.json`)
  assert.equal(getFeed.status, 200)
  assert.equal(await getFeed.text(), legacyFeedText)

  const notMod = await workerFetch(`${EDGE_URL}/news/feed.json`, {
    headers: { 'If-None-Match': storedFeed.httpEtag },
  })
  assert.equal(notMod.status, 304)

  // 2) 不在旧桶的文件自动 fallback 回源 upstream
  const fallbackRes = await workerFetch(`${EDGE_URL}/news/events.json`)
  assert.equal(fallbackRes.status, 200)
  assert.equal(fallbackRes.headers.get('x-chunzhi-layer'), 'upstream')
  assert.equal(upstreamCalls.length, 1)

  // 3) 针对旧键的错误 If-Match 返回 412，时间回退返回 409
  const newCfgText = JSON.stringify({ ...loadJson('site-config.json'), updated: '2026-12-18T09:00+08:00' })
  const wrongIfMatch = await workerFetch(`${EDGE_URL}/_edge/publish/site-config.json`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'If-Match': '"deadbeef"' },
    body: newCfgText,
  })
  assert.equal(wrongIfMatch.status, 412)

  const olderCfgText = JSON.stringify({ ...loadJson('site-config.json'), updated: '2026-12-18T07:00+08:00' })
  const oldStampRes = await workerFetch(`${EDGE_URL}/_edge/publish/site-config.json`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'If-Match': storedCfg.httpEtag },
    body: olderCfgText,
  })
  assert.equal(oldStampRes.status, 409)

  // 4) 携带旧键正确 ETag 渐进迁移 site-config.json 至事务 manifest，未迁移的 news/feed.json 仍无缝可读
  const migrated = await workerFetch(`${EDGE_URL}/_edge/publish/site-config.json`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'If-Match': storedCfg.httpEtag },
    body: newCfgText,
  })
  assert.equal(migrated.status, 200)
  const migJson = await migrated.json()
  assert.equal(migJson.generation, 1)

  const liveCfg = await workerFetch(`${EDGE_URL}/news/site-config.json`)
  assert.equal(liveCfg.headers.get('x-chunzhi-version'), migJson.version)
  assert.equal((await liveCfg.json()).updated, '2026-12-18T09:00+08:00')

  const stillLegacyFeed = await workerFetch(`${EDGE_URL}/news/feed.json`)
  assert.equal(stillLegacyFeed.status, 200)
  assert.equal(stillLegacyFeed.headers.get('x-chunzhi-layer'), 'r2')
  assert.equal(stillLegacyFeed.headers.get('x-chunzhi-version'), null)
  assert.equal((await stillLegacyFeed.json()).checked, '2026-12-18T08:00+08:00')
})

test('GET 频率预算：HEAD 与 304 仅 1 次 R2 GET、正常 GET 仅 2 次 R2 GET，发布探测历史文件零逐个 HEAD', async () => {
  const { bucket, workerFetch } = makeEnv()

  // 写入 25 个历史独立快照 + 1 个 site-config.json
  const items = [
    {
      name: 'site-config.json',
      body: JSON.stringify({ ...loadJson('site-config.json'), updated: '2026-12-18T10:00+08:00' }) + '\n',
      contentType: 'application/json; charset=utf-8',
    },
  ]
  for (let i = 1; i <= 25; i++) {
    const body = JSON.stringify({
      schema: 2,
      id: `bai_hist_${i}`,
      playlistId: 'bai',
      month: '2026-12',
      observedAt: `2026-12-18T10:00:${String(i).padStart(2, '0')}+08:00`,
    }) + '\n'
    items.push({
      name: `music/snapshots/bai/2026-12/hist_${i}.json`,
      body,
      contentType: 'application/json; charset=utf-8',
    })
  }
  const enriched = items.map((x) => ({ ...x, bytes: Buffer.byteLength(x.body, 'utf8'), sha256: sha256HexSync(x.body) }))

  await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: enriched, verify: false, request: workerFetch })

  // 1) HEAD 仅 1 次 R2 GET（current.json），0 次 blob 读取，0 次 list
  bucket.resetStats()
  const headRes = await workerFetch(`${EDGE_URL}/news/site-config.json`, { method: 'HEAD' })
  assert.equal(headRes.status, 200)
  assert.equal(bucket.stats.get, 1)
  assert.equal(bucket.stats.head, 0)
  assert.equal(bucket.stats.list, 0)

  // 2) If-None-Match 304 仅 1 次 R2 GET，0 次 blob 读取
  bucket.resetStats()
  const res304 = await workerFetch(`${EDGE_URL}/news/site-config.json`, {
    headers: { 'If-None-Match': headRes.headers.get('etag') },
  })
  assert.equal(res304.status, 304)
  assert.equal(bucket.stats.get, 1)
  assert.equal(bucket.stats.list, 0)

  // 3) 正常 GET 200 仅 2 次 R2 GET（current.json + blob），0 次 list
  bucket.resetStats()
  const res200 = await workerFetch(`${EDGE_URL}/news/site-config.json`)
  assert.equal(res200.status, 200)
  assert.equal(bucket.stats.get, 2)
  assert.equal(bucket.stats.list, 0)

  // 4) 再次携带全部 25 个历史快照 + 1 个更新文件发布：客户端仅发 1 次 GET /_edge/current，0 次 HEAD /news/...
  const nextCfgBody = JSON.stringify({ ...loadJson('site-config.json'), updated: '2026-12-18T11:00+08:00' }) + '\n'
  const nextItems = [
    { name: 'site-config.json', body: nextCfgBody, bytes: Buffer.byteLength(nextCfgBody, 'utf8'), sha256: sha256HexSync(nextCfgBody), contentType: 'application/json; charset=utf-8' },
    ...enriched.slice(1),
  ]
  const httpLog = []
  const trackedFetch = (url, init) => {
    httpLog.push({ method: init?.method || 'GET', url: String(url) })
    return workerFetch(url, init)
  }
  const second = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: nextItems,
    verify: false,
    request: trackedFetch,
  })
  assert.equal(second.uploadedCount, 1)
  assert.equal(second.skippedCount, 25)
  assert.equal(httpLog.filter((x) => x.method === 'HEAD').length, 0, '稳态发布不得逐个 HEAD 探测历史快照')
  assert.equal(httpLog.filter((x) => x.url.endsWith('/_edge/current')).length, 1)
})

test('音乐公开 JSON 白名单校验、buildPublishPlan 条件派生（fail closed）、磁盘同对象不冲突与不可变独立快照禁覆写', async (t) => {
  // 1) 白名单路径校验矩阵
  assert.equal(isAllowedArtifact('music/latest.json'), true)
  assert.equal(isAllowedArtifact('music/timeline/2026-12.json'), true)
  assert.equal(isAllowedArtifact('music/snapshots/bai/2026-12/snap_01-A.json'), true)
  assert.equal(isAllowedArtifact('music/snapshots/qing/2026-12/S2.json'), true)
  assert.equal(isAllowedArtifact('music/diffs/2026-12/diff_2026-12-18T12-00-00.json'), true)

  for (const bad of [
    'music/index.html',
    'music/timeline/2026-13.json',
    'music/timeline/2026-12-01.json',
    'music/snapshots/other/2026-12/x.json',
    'music/snapshots/bai/2026-12/bad:colon.json',
    'music/snapshots/bai/2026-12/../escape.json',
    'music/diffs/2026-12/has.dot.json',
  ]) {
    assert.equal(isAllowedArtifact(bad), false, `应拒绝非法路径: ${bad}`)
  }

  // 内容与字段一致性校验
  assert.throws(() => validateArtifact('music/latest.json', JSON.stringify({ schema: 1, snapshots: [] })), /schema 必须为 2/)
  assert.throws(
    () =>
      validateArtifact(
        'music/latest.json',
        JSON.stringify({
          schema: 2,
          snapshots: [{ id: '2026-12-18T10:00:00', playlistId: 'bai', observedAt: '2026-12-18T10:00:00+08:00', url: 'javascript:alert(1)' }],
        }),
      ),
    /非法协议链接/,
  )
  assert.throws(
    () =>
      validateArtifact(
        'music/snapshots/bai/2026-12/s1.json',
        JSON.stringify({ schema: 2, id: 's1', playlistId: 'qing', month: '2026-12', observedAt: '2026-12-18T10:00:00+08:00' }),
      ),
    /playlistId.*不一致/,
  )
  assert.throws(
    () =>
      validateArtifact(
        'music/timeline/2026-12.json',
        JSON.stringify({ schema: 2, month: '2026-11', snapshots: [] }),
      ),
    /与路径月份 2026-12 不一致/,
  )

  // 2) 构造临时音乐目录验证 buildPublishPlan 规则
  const tempRoot = mkdtempSync(join(tmpdir(), 'chunzhi-music-plan-'))
  t.after(() => rmSync(tempRoot, { recursive: true, force: true }))
  const tempNews = join(tempRoot, 'news')
  mkdirSync(join(tempNews, 'music-snapshots'), { recursive: true })

  const baseIdx = loadJson('music-index.json')
  const baseNotes = loadJson('music-notes.json')
  const baseArch = loadJson('music-snapshots/2026-12.json')
  writeFileSync(join(tempNews, 'music-index.json'), JSON.stringify(baseIdx, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(baseNotes, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music-snapshots', '2026-12.json'), JSON.stringify(baseArch, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music.xml'), buildMusicRss(baseIdx, baseNotes))
  writeFileSync(join(tempRoot, 'edition.json'), JSON.stringify(deriveLegacyEdition(baseIdx, baseNotes)) + '\n')

  // 2A) 模块路径缺失/损坏必须 fail closed（不得静默跳过）
  await assert.rejects(
    () =>
      buildPublishPlan({
        dir: tempNews,
        files: ['music-index.json', 'music-notes.json'],
        derive: true,
        musicArtifactsUrl: new URL('../nonexistent/artifacts.mjs', import.meta.url).href,
      }),
    /无法加载音乐公开产物派生模块/,
  )

  // 2B) 非音乐文件或 --no-derive 时不加载/调用 buildMusicArtifacts；单独发布 music-index.json 或 music-notes.json 且 derive=true 时同步派生 music/* 避免读端漂移
  writeFileSync(join(tempNews, 'site-config.json'), JSON.stringify(loadJson('site-config.json'), null, 2) + '\n')
  let called = 0
  const spyBuilder = (...args) => {
    called++
    return sampleMusicArtifactsBuilder(...args)
  }
  const nonMusic = await buildPublishPlan({
    dir: tempNews,
    files: ['site-config.json'],
    derive: true,
    musicArtifactsBuilder: spyBuilder,
  })
  assert.equal(called, 0)
  assert.ok(!nonMusic.some((x) => x.name.startsWith('music/')))

  const noDerive = await buildPublishPlan({
    dir: tempNews,
    files: ['music-index.json', 'music-notes.json'],
    derive: false,
    musicArtifactsBuilder: spyBuilder,
  })
  assert.equal(called, 0)
  assert.ok(!noDerive.some((x) => x.name.startsWith('music/')))

  const notesOnly = await buildPublishPlan({
    dir: tempNews,
    files: ['music-notes.json'],
    derive: true,
    musicArtifactsBuilder: spyBuilder,
  })
  assert.equal(called, 1)
  assert.ok(notesOnly.some((x) => x.name === 'music/latest.json'))

  // 2C) music-index.json + music-notes.json 一起发布 -> 纳入派生 music/* 产物
  const combinedPlan = await buildPublishPlan({
    dir: tempNews,
    files: ['music-index.json', 'music-notes.json'],
    derive: true,
    musicArtifactsBuilder: spyBuilder,
  })
  assert.equal(called, 2)
  assert.ok(combinedPlan.some((x) => x.name === 'music/latest.json'))
  assert.ok(combinedPlan.some((x) => x.name === 'music/timeline/2026-12.json'))
  assert.ok(combinedPlan.some((x) => x.name.startsWith('music/diffs/2026-12/')))

  // 2D) 磁盘已存在完全相同的不可变独立快照 -> 不冲突；若磁盘已有不同内容同名快照 -> 拒绝覆盖！
  const diffItem = combinedPlan.find((x) => x.name.startsWith('music/diffs/2026-12/'))
  const diskDiffPath = join(tempNews, diffItem.name)
  mkdirSync(join(tempNews, 'music', 'diffs', '2026-12'), { recursive: true })
  writeFileSync(diskDiffPath, diffItem.body, 'utf8')

  const sameOnDisk = await buildPublishPlan({
    dir: tempNews,
    files: ['music-index.json', 'music-notes.json'],
    derive: true,
    musicArtifactsBuilder: sampleMusicArtifactsBuilder,
  })
  assert.ok(sameOnDisk.some((x) => x.name === diffItem.name))

  writeFileSync(diskDiffPath, JSON.stringify({ schema: 2, id: 'tampered', observedAt: '2026-12-18T01:11:38+08:00' }) + '\n', 'utf8')
  await assert.rejects(
    () =>
      buildPublishPlan({
        dir: tempNews,
        files: ['music-index.json', 'music-notes.json'],
        derive: true,
        musicArtifactsBuilder: sampleMusicArtifactsBuilder,
      }),
    /拒绝覆盖磁盘上已有同名独立音乐快照/,
  )
  rmSync(diskDiffPath)

  // 3) 兼容旧 syncRemoteStore 读时锁文件（无顶层 generation，且 locks 字典不含 music/* 键）：
  //    首轮发布 -> 仅记录 4 个核心真源锁 -> 次轮新增快照 S2 且同时派生已有相同对象 + 更新 latest/timeline -> 顺利原子提交，不误报冲突！
  const { workerFetch } = makeEnv()
  const pub0 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: combinedPlan,
    request: workerFetch,
  })
  assert.equal(pub0.ok, true)

  const legacyLocks = {
    schema: 1,
    capturedAt: '2026-12-18T13:00:00+08:00',
    locks: {},
  }
  for (const coreName of ['music-index.json', 'music-notes.json', 'music-snapshots/2026-12.json', 'music.xml']) {
    const done = pub0.uploaded.find((x) => x.name === coreName)
    legacyLocks.locks[coreName] = { layer: 'r2', etag: done.etag, sha256: done.sha256 }
  }

  // 产生真实新快照 S2
  const baseEntry = baseArch.snapshots[baseIdx.playlists.bai.baselineSnapshotId]
  const tracksV2 = [
    { pos: 1, songPos: 1, mediaId: 'new-pub-1', kind: 'track', title: '公开投影新曲', artist: '歌手丙' },
    ...baseEntry.tracks.map((x, i) => ({ ...x, pos: i + 2, ...(x.kind === 'video' ? {} : { songPos: (x.songPos || i + 1) + 1 }) })),
  ]
  const applied = applyObservations(
    baseIdx,
    { '2026-12': baseArch },
    {
      checked: '2026-12-18T13:15:00+08:00',
      mode: 'scheduled',
      observations: [
        {
          playlistId: 'bai',
          ok: true,
          status: 'ok',
          counts: {
            total: tracksV2.length,
            songs: tracksV2.filter((x) => x.kind !== 'video').length,
            videos: tracksV2.filter((x) => x.kind === 'video').length,
            videoPositions: tracksV2.filter((x) => x.kind === 'video').map((x) => x.pos),
          },
          tracks: tracksV2,
        },
      ],
    },
    { nowLimit: Date.parse('2026-12-18T22:00:00+08:00') },
  )
  writeFileSync(join(tempNews, 'music-snapshots', '2026-12.json'), JSON.stringify(applied.archives['2026-12'], null, 2) + '\n')
  writeFileSync(join(tempNews, 'music-index.json'), JSON.stringify(applied.index, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music.xml'), buildMusicRss(applied.index, baseNotes))

  const plan1 = await buildPublishPlan({
    dir: tempNews,
    files: ['music-index.json', 'music-notes.json'],
    derive: true,
    musicArtifactsBuilder: sampleMusicArtifactsBuilder,
  })
  const pub1 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: plan1,
    expectedLocks: legacyLocks,
    request: workerFetch,
  })
  assert.equal(pub1.ok, true)
  assert.equal(pub1.generation, 2)
  // 旧 diff 对象内容未变被幂等跳过，新增的 bai 快照与 diff、更新的 latest 与 timeline 一起随同一 current 指针原子生效
  assert.ok(pub1.skipped.some((x) => x.name === diffItem.name))
  assert.ok(pub1.uploaded.some((x) => x.name === 'music/latest.json'))
  assert.ok(pub1.uploaded.some((x) => x.name === 'music/timeline/2026-12.json'))
  assert.ok(pub1.uploaded.some((x) => x.name.startsWith('music/snapshots/bai/2026-12/')))

  // 4) R2 端与客户端双重禁止覆盖同名独立快照（内容不同 -> 客户端报错 + 服务端直接调用返回 409 IMMUTABLE_SNAPSHOT_CONFLICT）
  const existingSnap = pub1.uploaded.find((x) => x.name.startsWith('music/snapshots/bai/2026-12/'))
  const tamperedBody = JSON.stringify({
    schema: 2,
    id: 'tampered',
    playlistId: 'bai',
    month: '2026-12',
    observedAt: '2026-12-18T13:15:00+08:00',
  })
  await assert.rejects(
    () =>
      publishToEdge({
        edgeUrl: EDGE_URL,
        token: TOKEN,
        items: [{ name: existingSnap.name, body: tamperedBody, bytes: Buffer.byteLength(tamperedBody), sha256: sha256HexSync(tamperedBody), contentType: 'application/json; charset=utf-8' }],
        request: workerFetch,
      }),
    /拒绝覆盖同名独立快照/,
  )

  const directOverwrite = await workerFetch(`${EDGE_URL}/_edge/publish`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: [{ name: existingSnap.name, body: tamperedBody }],
    }),
  })
  assert.equal(directOverwrite.status, 409)
  assert.equal((await directOverwrite.json()).code, 'IMMUTABLE_SNAPSHOT_CONFLICT')
})

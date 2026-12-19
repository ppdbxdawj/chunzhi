import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker, { CURRENT_POINTER_KEY } from '../news/edge/worker.mjs'
import {
  fetchEdgeVersion,
  listEdgeVersions,
  publishToEdge,
  rollbackEdge,
  sha256HexSync,
} from '../news/publish-edge.mjs'
import { applyObservations } from '../news/music-core.js'
import { MemoryR2Bucket } from '../infra/edge/memory-r2.mjs'

const TOKEN = 'test-rollback-publish-secret-2026'
const ROLLBACK_TOKEN = 'test-separate-rollback-secret-2026'
const EDGE_URL = 'https://edge.example.com'

function loadJson(rel) {
  return JSON.parse(readFileSync(new URL('../news/' + rel, import.meta.url), 'utf8'))
}

function makeItem(name, docOrText) {
  const body = typeof docOrText === 'string' ? docOrText : JSON.stringify(docOrText, null, 2) + '\n'
  return {
    name,
    body,
    bytes: Buffer.byteLength(body, 'utf8'),
    sha256: sha256HexSync(body),
    contentType: 'application/json; charset=utf-8',
  }
}

function makeEnv(overrides = {}) {
  const bucket = new MemoryR2Bucket()
  const env = {
    DATA_BUCKET: bucket,
    CHUNZHI_PUBLISH_TOKEN: TOKEN,
    UPSTREAM_ORIGIN: 'https://upstream.invalid',
    UPSTREAM_FETCH: async () => new Response('Not Found', { status: 404 }),
    ...overrides,
  }
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)
  return { bucket, env, workerFetch }
}

test('默认禁止回滚（403）；开启后支持读取新旧版本、受控可验证回滚及单次原子切回，且保留所有历史版本与对象', async () => {
  const { bucket, env, workerFetch } = makeEnv()

  const cfgV1 = { ...loadJson('site-config.json'), updated: '2026-12-18T10:00+08:00' }
  const cfgV2 = {
    ...cfgV1,
    updated: '2026-12-18T11:00+08:00',
    search: { ...cfgV1.search, extraTerms: ['测试新梗v2'] },
  }

  const p1 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [makeItem('site-config.json', cfgV1)],
    request: workerFetch,
  })
  const p2 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [makeItem('site-config.json', cfgV2)],
    request: workerFetch,
  })
  assert.equal(p1.generation, 1)
  assert.equal(p2.generation, 2)

  // 1) 读取新旧版本：默认读 v2，?version=v1 读历史 v1（带 immutable 缓存与 304），非法/不存在版本不回源
  const liveCur = await workerFetch(`${EDGE_URL}/news/site-config.json`)
  assert.equal(liveCur.headers.get('x-chunzhi-version'), p2.version)
  assert.deepEqual((await liveCur.json()).search.extraTerms, ['测试新梗v2'])

  const histV1 = await workerFetch(`${EDGE_URL}/news/site-config.json?version=${encodeURIComponent(p1.version)}`)
  assert.equal(histV1.status, 200)
  assert.equal(histV1.headers.get('x-chunzhi-version'), p1.version)
  assert.match(histV1.headers.get('cache-control'), /immutable/)
  assert.equal((await histV1.json()).updated, '2026-12-18T10:00+08:00')

  const hist304 = await workerFetch(`${EDGE_URL}/news/site-config.json?version=${encodeURIComponent(p1.version)}`, {
    headers: { 'If-None-Match': histV1.headers.get('etag') },
  })
  assert.equal(hist304.status, 304)

  const missingVer = await workerFetch(`${EDGE_URL}/news/site-config.json?version=v999999-nonexistent`)
  assert.equal(missingVer.status, 404)
  assert.equal(missingVer.headers.get('x-chunzhi-layer'), null, '明确指定不存在的版本绝不静默回源')

  const badVer = await workerFetch(`${EDGE_URL}/news/site-config.json?version=../etc`)
  assert.equal(badVer.status, 400)

  // 2) 默认禁止回滚 -> 403 ROLLBACK_DISABLED
  const healthDisabled = await (await workerFetch(`${EDGE_URL}/_edge/health`)).json()
  assert.equal(healthDisabled.rollbackEnabled, false)

  const deniedRes = await workerFetch(`${EDGE_URL}/_edge/rollback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetVersion: p1.version,
      expectedCurrentVersion: p2.version,
      confirm: p1.version,
      reason: '尝试在默认关闭时回滚',
    }),
  })
  assert.equal(deniedRes.status, 403)
  assert.equal((await deniedRes.json()).code, 'ROLLBACK_DISABLED')

  // 3) 开启回滚开关并配置独立 CHUNZHI_ROLLBACK_TOKEN：用普通发布 token 拒绝 401，错误 confirm/reason 拒绝 400
  env.CHUNZHI_ALLOW_ROLLBACK = '1'
  env.CHUNZHI_ROLLBACK_TOKEN = ROLLBACK_TOKEN

  const wrongTok = await workerFetch(`${EDGE_URL}/_edge/rollback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetVersion: p1.version,
      expectedCurrentVersion: p2.version,
      confirm: p1.version,
      reason: '错误密钥测试',
    }),
  })
  assert.equal(wrongTok.status, 401)

  const badConfirm = await workerFetch(`${EDGE_URL}/_edge/rollback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ROLLBACK_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetVersion: p1.version,
      expectedCurrentVersion: p2.version,
      confirm: 'wrong-confirm',
      reason: '确认值不匹配',
    }),
  })
  assert.equal(badConfirm.status, 400)

  const staleExpected = await workerFetch(`${EDGE_URL}/_edge/rollback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ROLLBACK_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetVersion: p1.version,
      expectedCurrentVersion: p1.version,
      confirm: p1.version,
      reason: '绑定过期当前版本',
    }),
  })
  assert.equal(staleExpected.status, 412)

  // 4) 受控可验证回滚 v2 -> v1（生成新不可变版本 v3, generation=3）
  const rb1 = await rollbackEdge({
    edgeUrl: EDGE_URL,
    token: ROLLBACK_TOKEN,
    targetVersion: p1.version,
    expectedCurrentVersion: p2.version,
    confirm: `ROLLBACK:${p1.version}`,
    reason: '撤销错误配置 v2',
    verify: false, // verify uses CHUNZHI_PUBLISH_TOKEN on /_edge/current, tested below with unified token too
    request: workerFetch,
  })
  assert.equal(rb1.ok, true)
  assert.equal(rb1.generation, 3)
  assert.equal(rb1.rollbackFrom, p2.version)
  assert.equal(rb1.rollbackTarget, p1.version)

  const afterRb1 = await workerFetch(`${EDGE_URL}/news/site-config.json`)
  assert.equal(afterRb1.headers.get('x-chunzhi-version'), rb1.version)
  assert.equal((await afterRb1.json()).updated, '2026-12-18T10:00+08:00')

  // v2 manifest 与 v2 内容对象依然完整可读，绝未丢失
  const v2StillReadable = await workerFetch(`${EDGE_URL}/news/site-config.json?version=${encodeURIComponent(p2.version)}`)
  assert.equal(v2StillReadable.status, 200)
  assert.deepEqual((await v2StillReadable.json()).search.extraTerms, ['测试新梗v2'])

  // 5) 单次原子切回 v3 -> v2（带读后核验，生成 generation=4）
  delete env.CHUNZHI_ROLLBACK_TOKEN
  const switchBack = await rollbackEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    targetVersion: p2.version,
    expectedCurrentVersion: rb1.version,
    confirm: p2.version,
    reason: '确认 v2 正常，单次切回',
    verify: true,
    request: workerFetch,
  })
  assert.equal(switchBack.ok, true)
  assert.equal(switchBack.generation, 4)
  assert.equal(switchBack.rollbackTarget, p2.version)

  const listed = await listEdgeVersions({ edgeUrl: EDGE_URL, token: TOKEN, request: workerFetch })
  assert.equal(listed.currentVersion, switchBack.version)
  assert.equal(listed.versions.length, 4)

  const detail = await fetchEdgeVersion({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    version: switchBack.version,
    verify: true,
    request: workerFetch,
  })
  assert.equal(detail.verification.ok, true)
  assert.ok(bucket.store.has(p1.manifestKey) && bucket.store.has(p2.manifestKey) && bucket.store.has(rb1.manifestKey))
})

test('回滚不可丢失已保存快照：全量回退缺失新快照时 409 拦截，定点回滚非快照文件可安全保留全部已保存快照', async () => {
  const { bucket, env, workerFetch } = makeEnv({ CHUNZHI_ALLOW_ROLLBACK: '1' })

  const baseIdx = loadJson('music-index.json')
  const baseNotes = loadJson('music-notes.json')
  const baseArch = loadJson('music-snapshots/2026-12.json')
  const cfgV1 = { ...loadJson('site-config.json'), updated: '2026-12-18T13:00+08:00' }

  const baseSnapEntry = baseArch.snapshots[baseIdx.playlists.bai.baselineSnapshotId]
  const snap1Path = 'music/snapshots/bai/2026-12/baseline_v1.json'
  const snap1Doc = {
    schema: 2,
    id: baseIdx.playlists.bai.baselineSnapshotId,
    playlistId: 'bai',
    month: '2026-12',
    observedAt: baseSnapEntry.observedAt,
    trackHash: baseSnapEntry.trackHash,
    tracks: baseSnapEntry.tracks,
  }

  // v1: 初始配置 + 基线快照 S1
  const v1 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [
      makeItem('music-snapshots/2026-12.json', baseArch),
      makeItem(snap1Path, snap1Doc),
      makeItem('music-notes.json', baseNotes),
      makeItem('music-index.json', baseIdx),
      makeItem('site-config.json', cfgV1),
    ],
    request: workerFetch,
  })

  // v2: 新增真实歌单变动快照 S2 + 同步更新了一条有问题的 site-config.json
  const tracksV2 = [
    { pos: 1, songPos: 1, mediaId: 'new-song-rb', kind: 'track', title: '回滚保护新歌', artist: '歌手甲' },
    ...baseSnapEntry.tracks.map((t, i) => ({ ...t, pos: i + 2, ...(t.kind === 'video' ? {} : { songPos: (t.songPos || i + 1) + 1 }) })),
  ]
  const nowLimit = Date.parse('2026-12-18T22:00:00+08:00')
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
            songs: tracksV2.filter((t) => t.kind !== 'video').length,
            videos: tracksV2.filter((t) => t.kind === 'video').length,
            videoPositions: tracksV2.filter((t) => t.kind === 'video').map((t) => t.pos),
          },
          tracks: tracksV2,
        },
      ],
    },
    { nowLimit },
  )
  const newSnapId = applied.createdSnapshots[0].id
  const snap2Path = 'music/snapshots/bai/2026-12/2026-12-18T13-15-00.json'
  const diff2Path = 'music/diffs/2026-12/2026-12-18T13-15-00.json'
  const snap2Doc = {
    schema: 2,
    id: newSnapId,
    playlistId: 'bai',
    month: '2026-12',
    observedAt: '2026-12-18T13:15:00+08:00',
    trackHash: applied.archives['2026-12'].snapshots[newSnapId].trackHash,
    tracks: tracksV2,
  }
  const diff2Doc = {
    schema: 2,
    id: newSnapId,
    playlistId: 'bai',
    month: '2026-12',
    observedAt: '2026-12-18T13:15:00+08:00',
    diff: applied.createdSnapshots[0].diff,
  }
  const cfgV2Bad = {
    ...cfgV1,
    updated: '2026-12-18T13:15+08:00',
    search: { ...cfgV1.search, extraTerms: ['坏配置'] },
  }

  const v2 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [
      makeItem('music-snapshots/2026-12.json', applied.archives['2026-12']),
      makeItem(snap2Path, snap2Doc),
      makeItem(diff2Path, diff2Doc),
      makeItem('music-index.json', applied.index),
      makeItem('site-config.json', cfgV2Bad),
    ],
    request: workerFetch,
  })
  assert.equal(v2.generation, 2)

  // 1) 尝试整包回滚到 v1 -> 必须 409 SNAPSHOT_LOSS_BLOCKED 拦截，禁止丢失已保存快照 S2！
  const blockedRes = await workerFetch(`${EDGE_URL}/_edge/rollback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetVersion: v1.version,
      expectedCurrentVersion: v2.version,
      confirm: v1.version,
      reason: '尝试整包回滚',
    }),
  })
  assert.equal(blockedRes.status, 409)
  const blockedJson = await blockedRes.json()
  assert.equal(blockedJson.code, 'SNAPSHOT_LOSS_BLOCKED')
  assert.ok(blockedJson.lostSnapshots.includes(snap2Path))
  assert.ok(blockedJson.lostSnapshots.includes(diff2Path))
  assert.ok(blockedJson.lostSnapshots.some((x) => x.includes(newSnapId)))

  // current 指针未被改动
  assert.equal((await workerFetch(`${EDGE_URL}/news/site-config.json`)).headers.get('x-chunzhi-version'), v2.version)

  // 2) 定点回滚 site-config.json 到 v1 -> 安全恢复配置且完整保留 S1 + S2 全部快照！
  const scopedRb = await rollbackEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    targetVersion: v1.version,
    expectedCurrentVersion: v2.version,
    confirm: v1.version,
    reason: '仅回滚坏配置 site-config.json，保留已保存音乐快照',
    artifacts: ['site-config.json'],
    verify: true,
    request: workerFetch,
  })
  assert.equal(scopedRb.ok, true)
  assert.equal(scopedRb.generation, 3)
  assert.deepEqual(scopedRb.rollbackArtifacts, ['site-config.json'])

  const curCfg = await (await workerFetch(`${EDGE_URL}/news/site-config.json`)).json()
  assert.equal(curCfg.updated, '2026-12-18T13:00+08:00')
  const curIdx = await (await workerFetch(`${EDGE_URL}/news/music-index.json`)).json()
  assert.ok(curIdx.snapshots.some((s) => s.id === newSnapId), '定点回滚后必须保留新快照 S2')
  assert.equal((await workerFetch(`${EDGE_URL}/news/${snap2Path}`)).status, 200)
  assert.equal((await workerFetch(`${EDGE_URL}/news/${diff2Path}`)).status, 200)

  // 3) 若目标版本底层 blob 被破坏，回滚前校验必须拦截为 422 TARGET_BLOBS_CORRUPT
  const v2Manifest = JSON.parse(await (await bucket.get(v2.manifestKey)).text())
  const cfgV2BlobKey = v2Manifest.artifacts['site-config.json'].blobKey
  await bucket.delete(cfgV2BlobKey)

  const corruptRes = await workerFetch(`${EDGE_URL}/_edge/rollback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      targetVersion: v2.version,
      expectedCurrentVersion: scopedRb.version,
      confirm: v2.version,
      reason: '测试损坏 blob 拦截',
    }),
  })
  assert.equal(corruptRes.status, 422)
  assert.equal((await corruptRes.json()).code, 'TARGET_BLOBS_CORRUPT')
  assert.equal((await (await bucket.get(CURRENT_POINTER_KEY)).json()).version, scopedRb.version)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker, {
  BLOB_PREFIX,
  CURRENT_POINTER_KEY,
  MANIFEST_PREFIX,
  MAX_ARTIFACT_BYTES,
  MAX_BATCH_ITEMS,
} from '../news/edge/worker.mjs'
import { publishToEdge, sha256HexSync } from '../news/publish-edge.mjs'
import { MemoryR2Bucket } from '../infra/edge/memory-r2.mjs'

const TOKEN = 'test-transactional-secret-token-2026'
const EDGE_URL = 'https://edge.example.com'

function loadFixtureJson(rel) {
  return JSON.parse(readFileSync(new URL('../news/' + rel, import.meta.url), 'utf8'))
}

function addBjMinutes(iso, deltaMin) {
  const ms = Date.parse(iso) + deltaMin * 60_000
  const bj = new Date(ms + 8 * 3600_000)
  const p = (n) => String(n).padStart(2, '0')
  return `${bj.getUTCFullYear()}-${p(bj.getUTCMonth() + 1)}-${p(bj.getUTCDate())}T${p(bj.getUTCHours())}:${p(bj.getUTCMinutes())}+08:00`
}

const FEED_BASE_CHECKED = loadFixtureJson('feed.json').checked
const FEED_NEXT_CHECKED = addBjMinutes(FEED_BASE_CHECKED, 1)

function makeItem(name, docOrText, contentType = 'application/json; charset=utf-8') {
  const body = typeof docOrText === 'string' ? docOrText : JSON.stringify(docOrText, null, 2) + '\n'
  return {
    name,
    body,
    bytes: Buffer.byteLength(body, 'utf8'),
    sha256: sha256HexSync(body),
    contentType,
  }
}

function makeWorkerEnv(bucketOpts = {}, envOverrides = {}) {
  const bucket = new MemoryR2Bucket(bucketOpts)
  const env = {
    DATA_BUCKET: bucket,
    CHUNZHI_PUBLISH_TOKEN: TOKEN,
    UPSTREAM_ORIGIN: 'https://upstream.invalid',
    UPSTREAM_FETCH: async () => new Response('Not Found', { status: 404 }),
    ...envOverrides,
  }
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)
  return { bucket, env, workerFetch }
}

test('事务发布：内容寻址不可变对象 + 完整 manifest + 初次与后续 current 指针原子 onlyIf CAS', async () => {
  const { bucket, workerFetch } = makeWorkerEnv()
  const cfg1 = { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T13:32+08:00' }
  const feed1 = { ...loadFixtureJson('feed.json'), checked: FEED_BASE_CHECKED }

  const itemCfg1 = makeItem('site-config.json', cfg1)
  const itemFeed1 = makeItem('feed.json', feed1)

  // 初次发布：验证对 current.json 使用 onlyIf: { etagDoesNotMatch: '*' }
  let seenInitialOnlyIf = null
  bucket.beforePut = (key, _val, options) => {
    if (key === CURRENT_POINTER_KEY) seenInitialOnlyIf = options.onlyIf
  }

  const r1 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [itemCfg1, itemFeed1],
    request: workerFetch,
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.generation, 1)
  assert.deepEqual(seenInitialOnlyIf, { etagDoesNotMatch: '*' })
  assert.ok(bucket.store.has(BLOB_PREFIX + itemCfg1.sha256))
  assert.ok(bucket.store.has(BLOB_PREFIX + itemFeed1.sha256))
  assert.ok(bucket.store.has(r1.manifestKey))
  assert.ok(!bucket.store.has('news/site-config.json'), '新事务发布不得回写散落的旧 news/* 键')

  // 第二次仅更新 site-config.json：验证复用旧 feed.json 不可变对象，且对 current.json 使用 onlyIf: { etagMatches }
  let seenUpdateOnlyIf = null
  const prevCurrentObj = await bucket.head(CURRENT_POINTER_KEY)
  bucket.beforePut = (key, _val, options) => {
    if (key === CURRENT_POINTER_KEY) seenUpdateOnlyIf = options.onlyIf
  }

  const cfg2 = { ...cfg1, updated: '2026-12-18T13:40+08:00' }
  const itemCfg2 = makeItem('site-config.json', cfg2)
  const r2 = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [itemCfg2, itemFeed1],
    request: workerFetch,
  })
  assert.equal(r2.ok, true)
  assert.equal(r2.generation, 2)
  assert.equal(r2.uploadedCount, 1)
  assert.equal(r2.skippedCount, 1)
  assert.deepEqual(seenUpdateOnlyIf, { etagMatches: prevCurrentObj.etag })

  // 两个版本的 manifest 均完整保留且含全部文件
  const m1 = JSON.parse(await (await bucket.get(r1.manifestKey)).text())
  const m2 = JSON.parse(await (await bucket.get(r2.manifestKey)).text())
  assert.deepEqual(Object.keys(m1.artifacts).sort(), ['feed.json', 'site-config.json'])
  assert.deepEqual(Object.keys(m2.artifacts).sort(), ['feed.json', 'site-config.json'])
  assert.equal(m2.parentVersion, r1.version)
  assert.equal(m2.artifacts['feed.json'].blobKey, m1.artifacts['feed.json'].blobKey)
})

test('失败注入：blob / manifest / current 任一阶段写入失败，绝不产生半发布且已发布数据零受损', async () => {
  const { bucket, workerFetch } = makeWorkerEnv()
  const cfgV1 = { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T13:32+08:00' }
  const feedV1 = { ...loadFixtureJson('feed.json'), checked: FEED_BASE_CHECKED }

  const basePub = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [makeItem('site-config.json', cfgV1), makeItem('feed.json', feedV1)],
    request: workerFetch,
  })

  const cfgV2 = { ...cfgV1, updated: '2026-12-18T13:45+08:00' }
  const feedV2 = { ...feedV1, checked: FEED_NEXT_CHECKED }
  const itemsV2 = [makeItem('site-config.json', cfgV2), makeItem('feed.json', feedV2)]

  const assertStillV1 = async () => {
    const [cRes, fRes] = await Promise.all([
      workerFetch(`${EDGE_URL}/news/site-config.json`),
      workerFetch(`${EDGE_URL}/news/feed.json`),
    ])
    assert.equal(cRes.headers.get('x-chunzhi-version'), basePub.version)
    assert.equal(fRes.headers.get('x-chunzhi-version'), basePub.version)
    assert.equal((await cRes.json()).updated, '2026-12-18T13:32+08:00')
    assert.equal((await fRes.json()).checked, FEED_BASE_CHECKED)
  }

  // 1) 注入第 2 个 blob 写入抛错 -> 必须失败且对外仍是完整 v1
  let blobPuts = 0
  bucket.beforePut = (key) => {
    if (key.startsWith(BLOB_PREFIX)) {
      blobPuts++
      if (blobPuts === 2) throw new Error('Simulated R2 blob I/O error')
    }
  }
  await assert.rejects(
    () => publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: itemsV2, maxRetries: 0, request: workerFetch }),
    /HTTP 500.*Simulated R2 blob I\/O error/,
  )
  await assertStillV1()

  // 2) 注入 manifest 写入抛错 -> 必须失败且对外仍是完整 v1
  bucket.beforePut = (key) => {
    if (key.startsWith(MANIFEST_PREFIX)) throw new Error('Simulated R2 manifest write error')
  }
  await assert.rejects(
    () => publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: itemsV2, maxRetries: 0, request: workerFetch }),
    /HTTP 500.*Simulated R2 manifest write error/,
  )
  await assertStillV1()

  // 3) 注入 current.json 写入抛错 -> 必须失败且对外仍是完整 v1
  bucket.beforePut = (key) => {
    if (key === CURRENT_POINTER_KEY) throw new Error('Simulated R2 current pointer error')
  }
  await assert.rejects(
    () => publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: itemsV2, maxRetries: 0, request: workerFetch }),
    /HTTP 500.*Simulated R2 current pointer error/,
  )
  await assertStillV1()

  // 4) 解除故障后重试同一批次 -> 复用已落盘的不可变 blob 并原子切换至完整 v2
  bucket.beforePut = null
  const recovered = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: itemsV2,
    maxRetries: 0,
    request: workerFetch,
  })
  assert.equal(recovered.ok, true)
  assert.equal(recovered.generation, 2)
  assert.equal((await (await workerFetch(`${EDGE_URL}/news/site-config.json`)).json()).updated, '2026-12-18T13:45+08:00')
  assert.equal((await (await workerFetch(`${EDGE_URL}/news/feed.json`)).json()).checked, FEED_NEXT_CHECKED)
})

test('并发竞争保护：空桶初次创建 CAS 竞争 + 已有版本 CAS 竞争 + 被跳过真源的乐观锁拦截', async () => {
  // 1) 空桶初次创建并发竞争：两个请求同时进入 Phase 4 current.json CAS，必须仅一个成功、另一个 412 CAS_CONFLICT
  const { bucket: coldBucket, env: coldEnv } = makeWorkerEnv()
  const cfgA = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T10:01+08:00' })
  const cfgB = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T10:02+08:00' })

  let releaseBarrier
  const barrier = new Promise((r) => {
    releaseBarrier = r
  })
  let arrivedAtCurrent = 0
  coldBucket.beforePut = async (key) => {
    if (key === CURRENT_POINTER_KEY) {
      arrivedAtCurrent++
      if (arrivedAtCurrent === 2) releaseBarrier()
      await barrier
    }
  }

  const reqA = worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ name: cfgA.name, body: cfgA.body, ifMatch: 'none' }] }),
    }),
    coldEnv,
  )
  const reqB = worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ name: cfgB.name, body: cfgB.body, ifMatch: 'none' }] }),
    }),
    coldEnv,
  )

  const [resA, resB] = await Promise.all([reqA, reqB])
  const statuses = [resA.status, resB.status].sort((a, b) => a - b)
  assert.deepEqual(statuses, [200, 412], '空桶并发初次创建必须一个成功、一个被 onlyIf CAS 拒绝为 412')
  const loserBody = resA.status === 412 ? await resA.json() : await resB.json()
  assert.equal(loserBody.code, 'CAS_CONFLICT')
  assert.equal(coldBucket.stats.putRejectedOnlyIf, 1)

  // 2) 已有版本下的 current.json CAS 竞争（两请求通过 Phase 1 后同时在 Phase 4 切换指针）
  coldBucket.beforePut = null
  const curHead = await worker.fetch(new Request(`${EDGE_URL}/news/site-config.json`, { method: 'HEAD' }), coldEnv)
  const liveEtag = curHead.headers.get('etag')
  const cfgC = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T11:01+08:00' })
  const cfgD = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T11:02+08:00' })

  let release2
  const barrier2 = new Promise((r) => {
    release2 = r
  })
  let arrived2 = 0
  coldBucket.beforePut = async (key) => {
    if (key === CURRENT_POINTER_KEY) {
      arrived2++
      if (arrived2 === 2) release2()
      await barrier2
    }
  }
  const [resC, resD] = await Promise.all([
    worker.fetch(
      new Request(`${EDGE_URL}/_edge/publish`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ name: cfgC.name, body: cfgC.body, ifMatch: liveEtag }] }),
      }),
      coldEnv,
    ),
    worker.fetch(
      new Request(`${EDGE_URL}/_edge/publish`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ name: cfgD.name, body: cfgD.body, ifMatch: liveEtag }] }),
      }),
      coldEnv,
    ),
  ])
  assert.deepEqual([resC.status, resD.status].sort((a, b) => a - b), [200, 412])

  // 3) 乐观锁必须覆盖“被跳过未上传的真源”：锁定 site-config.json 与 feed.json，批次仅改 feed.json（跳过 site-config.json），
  //    在 POST 前抢先修改 site-config.json -> Worker 必须通过 preconditions + currentEtag 返回 412 拒绝！
  coldBucket.beforePut = null
  const feed1 = makeItem('feed.json', { ...loadFixtureJson('feed.json'), checked: FEED_BASE_CHECKED })
  const cfgBase = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T13:32+08:00' })
  const wFetch = (url, init) => worker.fetch(new Request(url, init), coldEnv)
  const seeded = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [cfgBase, feed1],
    force: true,
    request: wFetch,
  })
  const locks = {
    schema: 1,
    locks: {
      'site-config.json': { layer: 'r2', etag: seeded.uploaded.find((x) => x.name === 'site-config.json').etag, sha256: cfgBase.sha256 },
      'feed.json': { layer: 'r2', etag: seeded.uploaded.find((x) => x.name === 'feed.json').etag, sha256: feed1.sha256 },
    },
  }
  const feed2 = makeItem('feed.json', { ...loadFixtureJson('feed.json'), checked: FEED_NEXT_CHECKED })
  let racedSkippedSource = false
  let sentPreconditions = null
  const racingSkippedFetch = async (url, init) => {
    if (!racedSkippedSource && init?.method === 'POST' && String(url).includes('/_edge/publish')) {
      racedSkippedSource = true
      sentPreconditions = JSON.parse(init.body).preconditions
      // 并发修改被跳过的 site-config.json（未改动 feed.json）
      const cfgRace = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T13:40+08:00' })
      await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: [cfgRace], request: wFetch })
    }
    return wFetch(url, init)
  }

  await assert.rejects(
    () =>
      publishToEdge({
        edgeUrl: EDGE_URL,
        token: TOKEN,
        items: [cfgBase, feed2],
        expectedLocks: locks,
        maxRetries: 0,
        request: racingSkippedFetch,
      }),
    /HTTP 412/,
  )
  assert.ok(Array.isArray(sentPreconditions) && sentPreconditions.some((p) => p.name === 'site-config.json'))
  // 确认 feed.json 未被写入，线上仍是并发提交后的 site-config.json + 旧 feed.json
  assert.equal((await (await wFetch(`${EDGE_URL}/news/feed.json`)).json()).checked, FEED_BASE_CHECKED)
  assert.equal((await (await wFetch(`${EDGE_URL}/news/site-config.json`)).json()).updated, '2026-12-18T13:40+08:00')
})

test('客户端重试策略：瞬态 5xx/断网自动重试与已提交断网幂等恢复，4xx/409/412/422 立即快速失败不重试', async () => {
  const { bucket, workerFetch } = makeWorkerEnv()
  const cfg1 = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T13:00+08:00' })

  // 1) 前两次 POST 返回瞬态 503 与网络异常，第 3 次成功
  let postAttempts = 0
  const flakyFetch = async (url, init) => {
    if (init?.method === 'POST' && String(url).includes('/_edge/publish')) {
      postAttempts++
      if (postAttempts === 1) return new Response(JSON.stringify({ ok: false, error: 'Transient 503' }), { status: 503 })
      if (postAttempts === 2) throw new Error('ECONNRESET')
    }
    return workerFetch(url, init)
  }
  const okRes = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [cfg1],
    maxRetries: 3,
    retryDelayMs: 0,
    request: flakyFetch,
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.attempts, 3)
  assert.equal(postAttempts, 3)

  // 2) 不确定提交结果的断网（服务端实际已完成 CAS 提交，响应在回传时丢失）-> 重探测确认已提交并零重复写入
  const cfg2 = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T13:10+08:00' })
  let dropOnce = false
  let postCount2 = 0
  const dropAfterCommitFetch = async (url, init) => {
    if (init?.method === 'POST' && String(url).includes('/_edge/publish')) {
      postCount2++
      const realRes = await workerFetch(url, init)
      if (!dropOnce) {
        dropOnce = true
        assert.equal(realRes.status, 200)
        throw new Error('socket hang up after commit')
      }
      return realRes
    }
    return workerFetch(url, init)
  }
  const recovered = await publishToEdge({
    edgeUrl: EDGE_URL,
    token: TOKEN,
    items: [cfg2],
    maxRetries: 2,
    retryDelayMs: 0,
    request: dropAfterCommitFetch,
  })
  assert.equal(recovered.ok, true)
  assert.equal(recovered.generation, 2)
  assert.equal(postCount2, 1, '服务端已提交时应通过重新探测识别成功，绝不再发起无谓的二次 POST')

  // 3) 非重试错误（409 时间回退 / 412 冲突 / 401 鉴权失败）必须 1 次即失败，不重试
  const cfgOld = makeItem('site-config.json', { ...loadFixtureJson('site-config.json'), updated: '2026-12-18T09:00+08:00' })
  let postCount409 = 0
  const countFetch = async (url, init) => {
    if (init?.method === 'POST' && String(url).includes('/_edge/publish')) postCount409++
    return workerFetch(url, init)
  }
  await assert.rejects(
    () => publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: [cfgOld], maxRetries: 3, retryDelayMs: 0, request: countFetch }),
    /HTTP 409/,
  )
  assert.equal(postCount409, 1, '409 冲突不得重试')
  assert.equal(bucket.store.has(CURRENT_POINTER_KEY), true)
})

test('服务端按需验证权限、内容类型（415）、单文件/批量体积与条目数上限（413/400）及引用完整性（422）', async () => {
  const { env } = makeWorkerEnv()
  const cfg = loadFixtureJson('site-config.json')

  // 1) 控制面查询端点必须鉴权
  assert.equal((await worker.fetch(new Request(`${EDGE_URL}/_edge/current`), env)).status, 401)
  assert.equal((await worker.fetch(new Request(`${EDGE_URL}/_edge/versions`), env)).status, 401)

  // 2) POST /_edge/publish 要求 Content-Type: application/json -> 非 JSON 返回 415
  const badPostCt = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'text/plain' },
      body: JSON.stringify({ items: [{ name: 'site-config.json', body: JSON.stringify(cfg) }] }),
    }),
    env,
  )
  assert.equal(badPostCt.status, 415)

  // 3) PUT 拒绝非法 MIME（如 text/html / application/javascript）-> 415
  const badPutCt = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish/site-config.json`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'text/html' },
      body: JSON.stringify(cfg),
    }),
    env,
  )
  assert.equal(badPutCt.status, 415)

  // 4) POST item 内显式 contentType 与文件名不符 -> 415
  const badItemCt = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ name: 'site-config.json', body: JSON.stringify(cfg), contentType: 'text/calendar' }],
      }),
    }),
    env,
  )
  assert.equal(badItemCt.status, 415)

  // 5) 单文件超过 2MB -> 413
  const hugeBody = JSON.stringify({ ...cfg, pad: 'x'.repeat(MAX_ARTIFACT_BYTES + 1024) })
  const hugePut = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish/site-config.json`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: hugeBody,
    }),
    env,
  )
  assert.equal(hugePut.status, 413)

  const hugePost = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ name: 'site-config.json', body: hugeBody }] }),
    }),
    env,
  )
  assert.equal(hugePost.status, 413)

  // 6) 批量条目超限 (> MAX_BATCH_ITEMS) -> 400
  const tooMany = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, i) => ({
    name: `music/diffs/2026-12/d_${i}.json`,
    body: JSON.stringify({ schema: 2, id: `d_${i}`, observedAt: '2026-12-18T10:00:00+08:00' }),
  }))
  const tooManyRes = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: tooMany }),
    }),
    env,
  )
  assert.equal(tooManyRes.status, 400)

  // 7) 引用校验：music/latest.json 引用不存在的 music/snapshots/... -> 422 拒绝且零写入
  const danglingLatest = {
    schema: 2,
    snapshots: [
      {
        id: '2026-12-18T12:00:00',
        playlistId: 'bai',
        observedAt: '2026-12-18T12:00:00+08:00',
        snapshotFile: 'music/snapshots/bai/2026-12/missing_snap.json',
      },
    ],
  }
  const danglingRes = await worker.fetch(
    new Request(`${EDGE_URL}/_edge/publish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ name: 'music/latest.json', body: JSON.stringify(danglingLatest) }] }),
    }),
    env,
  )
  assert.equal(danglingRes.status, 422)
  assert.match((await danglingRes.json()).error, /引用了不存在的数据面文件/)
})

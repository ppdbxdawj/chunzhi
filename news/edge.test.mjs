import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import worker, { DATA_ARTIFACTS } from './edge/worker.mjs'
import { buildPublishPlan, publishToEdge } from './publish-edge.mjs'
import { referencedSnapshotFiles } from './music-core.js'
import { MemoryR2Bucket } from '../infra/edge/memory-r2.mjs'

const TOKEN = 'test-publish-secret-token-2026-chunzhi'

function makeEnv(overrides = {}) {
  const bucket = new MemoryR2Bucket()
  const upstreamCalls = []
  const upstreamFetch = async (url) => {
    upstreamCalls.push(url)
    if (url.endsWith('/news/index.html') || url.endsWith('/news/')) {
      return new Response('<!doctype html><h1 id="slogan">但愿来年春至，同篇再写双星。</h1>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
    }
    if (url.endsWith('/news/feed.json')) {
      return new Response(readFileSync(new URL('./feed.json', import.meta.url), 'utf8'), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    }
    return new Response('Not Found', { status: 404 })
  }
  return {
    bucket,
    upstreamCalls,
    env: {
      DATA_BUCKET: bucket,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
      UPSTREAM_ORIGIN: 'https://ppdbxdawj.github.io/chunzhi',
      UPSTREAM_FETCH: upstreamFetch,
      ...overrides,
    },
  }
}

test('Worker 空桶读路径自动透明回源、规范化 /news 斜杠并拦截路径穿越，静态 UI 永不被数据层篡改', async () => {
  const { env, upstreamCalls } = makeEnv()

  // /news 自动 301 到 /news/，保障前端相对路径 ./site-config.json 准确解析
  const slashRes = await worker.fetch(new Request('https://edge.example.com/news'), env)
  assert.equal(slashRes.status, 301)
  assert.equal(slashRes.headers.get('location'), 'https://edge.example.com/news/')

  // 编码后的路径穿越尝试返回 400
  const traversalRes = await worker.fetch(new Request('https://edge.example.com/news/..%2fsecret'), env)
  assert.equal(traversalRes.status, 400)

  // R2 尚未写入时读取 feed.json -> 自动透明回源 upstream
  const coldRes = await worker.fetch(new Request('https://edge.example.com/news/feed.json'), env)
  assert.equal(coldRes.status, 200)
  assert.equal(coldRes.headers.get('x-chunzhi-layer'), 'upstream')
  assert.equal(coldRes.headers.get('vary'), 'Origin')
  assert.equal(upstreamCalls.length, 1)

  // UI 页面请求直接走静态回源且原样保留站主心愿
  const htmlRes = await worker.fetch(new Request('https://edge.example.com/news/'), env)
  assert.equal(htmlRes.status, 200)
  assert.match(await htmlRes.text(), /但愿来年春至，同篇再写双星。/)
})

test('Worker 写路径严守鉴权、禁止篡改 UI 文件、严格校验全部 Schema 并执行事务乐观并发锁与防时间回退', async () => {
  const { env } = makeEnv()
  const validConfig = JSON.parse(readFileSync(new URL('./site-config.json', import.meta.url), 'utf8'))
  validConfig.updated = '2026-12-17T14:30+08:00'

  // 1. 未配密钥默认 503 拒绝（Fail Closed）
  const unconfigured = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/site-config.json', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(validConfig),
    }),
    { ...env, CHUNZHI_PUBLISH_TOKEN: '' },
  )
  assert.equal(unconfigured.status, 503)

  // 2. 错误 Token 返回 401
  const badAuth = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/site-config.json', {
      method: 'PUT',
      headers: { Authorization: 'Bearer wrong-token-value-123456' },
      body: JSON.stringify(validConfig),
    }),
    env,
  )
  assert.equal(badAuth.status, 401)

  // 3. 禁止通过数据层 API 覆盖 index.html 或 front.js（UI 层写隔离）
  const uiWrite = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/index.html', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: '<h1>hacked</h1>',
    }),
    env,
  )
  assert.equal(uiWrite.status, 422)

  // 4. 拦截非法外链与损坏的 weibo-sample.json / checks.json
  const badConfig = structuredClone(validConfig)
  badConfig.readerPaths = [{ terms: ['测试'], href: 'javascript:alert(1)', label: '危险链接' }]
  const invalidRes = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/site-config.json', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(badConfig),
    }),
    env,
  )
  assert.equal(invalidRes.status, 422)

  const badWeibo = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/weibo-sample.json', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ broken: true }),
    }),
    env,
  )
  assert.equal(badWeibo.status, 422)

  // 5. 正常首次事务写入 R2 -> 200，随后读取命中 R2（返回真实 MD5 ETag + X-Chunzhi-Sha256 + 版本号）+ If-None-Match 304
  const pubRes = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/site-config.json', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'If-Match': 'none' },
      body: JSON.stringify(validConfig),
    }),
    env,
  )
  assert.equal(pubRes.status, 200)
  const pubJson = await pubRes.json()
  assert.equal(pubJson.ok, true)
  assert.ok(pubJson.etag)
  assert.equal(pubJson.sha256.length, 64)
  assert.ok(pubJson.version)
  assert.equal(pubJson.generation, 1)

  const r2Get = await worker.fetch(new Request('https://edge.example.com/news/site-config.json'), env)
  assert.equal(r2Get.status, 200)
  assert.equal(r2Get.headers.get('x-chunzhi-layer'), 'r2')
  assert.equal(r2Get.headers.get('etag'), pubJson.etag)
  assert.equal(r2Get.headers.get('x-chunzhi-sha256'), pubJson.sha256)
  assert.equal(r2Get.headers.get('x-chunzhi-version'), pubJson.version)
  assert.equal(r2Get.headers.get('x-chunzhi-generation'), '1')

  const notModified = await worker.fetch(
    new Request('https://edge.example.com/news/site-config.json', {
      headers: { 'If-None-Match': pubJson.etag },
    }),
    env,
  )
  assert.equal(notModified.status, 304)

  // 6. 过期 ETag 触发 412 Precondition Failed（防多任务并发踩踏）
  const newerConfig = { ...validConfig, updated: '2026-12-17T14:45+08:00' }
  const staleEtagRes = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/site-config.json', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'If-Match': '"00000000000000000000000000000000"',
      },
      body: JSON.stringify(newerConfig),
    }),
    env,
  )
  assert.equal(staleEtagRes.status, 412)

  // 7. 时间戳倒退触发 409 Conflict
  const olderConfig = { ...validConfig, updated: '2026-12-17T10:00+08:00' }
  const olderRes = await worker.fetch(
    new Request('https://edge.example.com/_edge/publish/site-config.json', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'If-Match': pubJson.etag,
      },
      body: JSON.stringify(olderConfig),
    }),
    env,
  )
  assert.equal(olderRes.status, 409)
})

test('publish-edge.mjs 在真实 MD5 ETag 与事务 manifest 下派生全部数据面产物，原子提交并二次运行零冗余上传', async () => {
  const { env, bucket } = makeEnv()
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)

  const plan = await buildPublishPlan({
    dir: new URL('.', import.meta.url).pathname,
    all: true,
    derive: true,
    now: Date.parse('2026-12-17T15:00+08:00'),
  })

  const liveMusicIndex = JSON.parse(readFileSync(new URL('./music-index.json', import.meta.url), 'utf8'))
  const reqArchives = referencedSnapshotFiles(liveMusicIndex)
  assert.ok(reqArchives.length >= 1, '全量发布计划必须包含至少一份音乐月度冷档')
  assert.ok(plan.length >= Object.keys(DATA_ARTIFACTS).length + reqArchives.length + 1)
  assert.ok(plan.some((x) => x.name === 'music-index.json'))
  assert.ok(plan.some((x) => x.name === 'music-notes.json'))
  assert.ok(plan.some((x) => x.name === 'music.xml'))
  assert.ok(plan.some((x) => x.name === 'music/latest.json'))
  assert.ok(plan.some((x) => x.name.startsWith('music/timeline/')))
  assert.ok(plan.some((x) => x.name.startsWith('music/snapshots/')))
  assert.ok(plan.some((x) => x.name.startsWith('music/diffs/')))
  for (const name of Object.keys(DATA_ARTIFACTS)) {
    assert.ok(plan.some((x) => x.name === name), `缺少派生产物 ${name}`)
  }
  for (const arch of reqArchives) {
    assert.ok(plan.some((x) => x.name === arch), `全量发布计划缺少依赖月档 ${arch}`)
  }
  // 必须先发布月度曲目冷档，再发布索引与派生 music.xml / music/latest.json
  const idxPos = plan.findIndex((x) => x.name === 'music-index.json')
  const latestPos = plan.findIndex((x) => x.name === 'music/latest.json')
  const rssPos = plan.findIndex((x) => x.name === 'music.xml')
  for (const arch of reqArchives) {
    const archPos = plan.findIndex((x) => x.name === arch)
    assert.ok(
      archPos < idxPos && idxPos < latestPos && latestPos < rssPos,
      `发布顺序错误: ${arch}(${archPos}) -> index(${idxPos}) -> latest(${latestPos}) -> music.xml(${rssPos})`,
    )
  }

  // 仅指定 music-index.json 且 derive=true 时自动携带依赖月档并同步派生 music.xml 与 music/* 公开投影
  const musicOnlyPlan = await buildPublishPlan({
    dir: new URL('.', import.meta.url).pathname,
    files: ['music-index.json'],
    derive: true,
    now: Date.parse('2026-12-18T12:00:00+08:00'),
  })
  assert.ok(musicOnlyPlan.some((x) => x.name === 'music.xml'))
  assert.ok(musicOnlyPlan.some((x) => x.name === 'music/latest.json'))
  for (const arch of reqArchives) {
    assert.ok(musicOnlyPlan.some((x) => x.name === arch))
    assert.ok(
      musicOnlyPlan.findIndex((x) => x.name === arch) < musicOnlyPlan.findIndex((x) => x.name === 'music-index.json'),
    )
  }

  // derive=false 时不派生 music.xml 或 music/*
  const rawMusicPlan = await buildPublishPlan({
    dir: new URL('.', import.meta.url).pathname,
    files: ['music-index.json'],
    derive: false,
  })
  assert.ok(!rawMusicPlan.some((x) => x.name === 'music.xml' || x.name.startsWith('music/')))

  // 第一次全量事务发布：写入不可变对象 + manifest + current 指针并通过读后 SHA-256 与版本号核验
  const firstRun = await publishToEdge({
    edgeUrl: 'https://edge.example.com',
    token: TOKEN,
    items: plan,
    request: workerFetch,
  })
  assert.equal(firstRun.uploadedCount, plan.length)
  assert.equal(firstRun.skippedCount, 0)
  assert.ok(firstRun.version)
  assert.equal(firstRun.generation, 1)
  assert.ok(bucket.store.has('current.json'))
  assert.ok(bucket.store.has(firstRun.manifestKey))

  // 第二次无改动发布：通过单次 /_edge/current 探测全部跳过，零 R2 写入
  bucket.resetStats()
  const secondRun = await publishToEdge({
    edgeUrl: 'https://edge.example.com',
    token: TOKEN,
    items: plan,
    request: workerFetch,
  })
  assert.equal(secondRun.uploadedCount, 0)
  assert.equal(secondRun.skippedCount, plan.length)
  assert.equal(bucket.stats.put, 0)
  assert.equal(bucket.stats.get, 1, '二次无改动发布仅需单次读取 current.json')
})

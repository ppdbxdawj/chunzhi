import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import worker, { DATA_ARTIFACTS } from './edge/worker.mjs'
import { buildPublishPlan, publishToEdge } from './publish-edge.mjs'

class MemoryR2Bucket {
  constructor() {
    this.store = new Map()
  }
  async head(key) {
    const entry = this.store.get(key)
    if (!entry) return null
    return {
      key,
      size: entry.bytes.byteLength,
      httpEtag: entry.httpEtag,
      httpMetadata: entry.httpMetadata,
      customMetadata: entry.customMetadata,
    }
  }
  async get(key) {
    const entry = this.store.get(key)
    if (!entry) return null
    return {
      key,
      size: entry.bytes.byteLength,
      httpEtag: entry.httpEtag,
      httpMetadata: entry.httpMetadata,
      customMetadata: entry.customMetadata,
      body: entry.bytes.slice().buffer,
    }
  }
  async put(key, bytes, options = {}) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    // Match real Cloudflare R2 behavior: httpEtag is a quoted MD5 digest, distinct from SHA-256!
    const md5 = createHash('md5').update(u8).digest('hex')
    const httpEtag = `"${md5}"`
    const record = {
      bytes: u8,
      httpEtag,
      httpMetadata: options.httpMetadata || {},
      customMetadata: options.customMetadata || {},
    }
    this.store.set(key, record)
    return { key, httpEtag }
  }
}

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

test('Worker 写路径严守鉴权、禁止篡改 UI 文件、严格校验全部 Schema 并执行乐观并发锁与防时间回退', async () => {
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

  // 5. 正常首次写入 R2 -> 200，随后读取命中 R2（返回真实 MD5 ETag + X-Chunzhi-Sha256）+ If-None-Match 304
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

  const r2Get = await worker.fetch(new Request('https://edge.example.com/news/site-config.json'), env)
  assert.equal(r2Get.status, 200)
  assert.equal(r2Get.headers.get('x-chunzhi-layer'), 'r2')
  assert.equal(r2Get.headers.get('etag'), pubJson.etag)
  assert.equal(r2Get.headers.get('x-chunzhi-sha256'), pubJson.sha256)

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

test('publish-edge.mjs 在真实 MD5 ETag 下自动派生全部 14 份产物，完成原子上传、读后核验，二次运行零冗余上传', async () => {
  const { env } = makeEnv()
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)

  const plan = await buildPublishPlan({
    dir: new URL('.', import.meta.url).pathname,
    all: true,
    derive: true,
    now: Date.parse('2026-12-17T15:00+08:00'),
  })

  assert.equal(plan.length, Object.keys(DATA_ARTIFACTS).length)
  for (const name of Object.keys(DATA_ARTIFACTS)) {
    assert.ok(plan.some((x) => x.name === name), `缺少派生产物 ${name}`)
  }

  // 第一次全量发布：上传全部 14 个产物并通过读后 SHA-256 核验
  const firstRun = await publishToEdge({
    edgeUrl: 'https://edge.example.com',
    token: TOKEN,
    items: plan,
    request: workerFetch,
  })
  assert.equal(firstRun.uploadedCount, 14)
  assert.equal(firstRun.skippedCount, 0)

  // 第二次无改动发布：即使 R2 ETag 是 MD5，仍凭 X-Chunzhi-Sha256 对比全部跳过，零写入消耗
  const secondRun = await publishToEdge({
    edgeUrl: 'https://edge.example.com',
    token: TOKEN,
    items: plan,
    request: workerFetch,
  })
  assert.equal(secondRun.uploadedCount, 0)
  assert.equal(secondRun.skippedCount, 14)
})

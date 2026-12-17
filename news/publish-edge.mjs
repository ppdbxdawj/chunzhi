#!/usr/bin/env node
// Atomic Edge Publisher CLI for Chunzhi Data Plane.
// Validates local snapshots, derives RSS/issues/ICS automatically from feed.json & events.json,
// uploads changed artifacts to Cloudflare Worker + R2 with If-Match optimistic concurrency,
// and performs read-after-write verification.

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { validate } from './core.js'
import { validateChannel, makeCalendar } from './channels.js'
import { rss as buildFeedRss } from './collector.mjs'
import { renderIssues } from './issues.mjs'
import { DATA_ARTIFACTS, validateArtifact } from './edge/worker.mjs'

const DEFAULT_FILES = [
  'site-config.json',
  'feed.json',
  'checks.json',
  'events.json',
  'archive.json',
  'moments.json',
  'sources.json',
  'weibo-sample.json',
]

export function sha256HexSync(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
}

export async function buildPublishPlan({
  dir = new URL('.', import.meta.url).pathname,
  files = [],
  all = false,
  derive = true,
  now = Date.now(),
} = {}) {
  const root = resolve(dir)
  const requested = all || !files.length ? [...DEFAULT_FILES] : [...files]
  const rawMap = new Map()

  for (const name of requested) {
    if (!Object.hasOwn(DATA_ARTIFACTS, name)) {
      throw new Error('不支持的数据面文件: ' + name)
    }
    const content = await readFile(join(root, name), 'utf8')
    rawMap.set(name, content)
  }

  if (derive && rawMap.has('feed.json')) {
    const feedDoc = validate(JSON.parse(rawMap.get('feed.json')))
    rawMap.set('rss.xml', buildFeedRss(feedDoc))
    const rendered = renderIssues(feedDoc, now)
    for (const [k, body] of Object.entries(rendered)) {
      rawMap.set(k, body)
    }
  }

  if (derive && rawMap.has('events.json')) {
    const eventsDoc = validateChannel(JSON.parse(rawMap.get('events.json')), 'events')
    rawMap.set('calendar.ics', makeCalendar(eventsDoc))
  }

  const items = []
  for (const [name, body] of rawMap.entries()) {
    const meta = validateArtifact(name, body)
    items.push({
      name,
      body,
      bytes: Buffer.byteLength(body, 'utf8'),
      sha256: sha256HexSync(body),
      stamp: meta.stamp,
      contentType: meta.contentType,
    })
  }
  return items
}

export async function publishToEdge({
  edgeUrl,
  token,
  items,
  force = false,
  verify = true,
  request = fetch,
} = {}) {
  if (!edgeUrl) throw new Error('请通过 --url 或环境变量 CHUNZHI_EDGE_URL 指定边缘服务地址')
  if (!token || token.length < 16) {
    throw new Error('请通过环境变量 CHUNZHI_PUBLISH_TOKEN 提供不少于 16 位的发布密钥')
  }
  const base = String(edgeUrl).replace(/\/$/, '')

  // Step 1: Probe live R2 SHA-256 & ETag via HEAD /news/<name> with Cache-Control: no-cache.
  // Real Cloudflare R2 httpEtag is quoted MD5, so content skip compares X-Chunzhi-Sha256 while
  // optimistic locking sends the exact live R2 ETag (or 'none' when initializing a cold object).
  const toUpload = []
  const skipped = []
  for (const item of items) {
    const readUrl = `${base}/news/${item.name}`
    const headRes = await request(readUrl, {
      method: 'HEAD',
      headers: { 'Cache-Control': 'no-cache' },
    })
    if (headRes.status >= 500) {
      throw new Error(`探测线上版本失败 (${item.name}): HTTP ${headRes.status}`)
    }
    const layer = headRes.headers.get('x-chunzhi-layer') || ''
    const liveEtag = layer === 'r2' ? headRes.headers.get('etag') || '' : ''
    const liveSha = layer === 'r2' ? headRes.headers.get('x-chunzhi-sha256') || '' : ''
    if (!force && layer === 'r2' && liveSha && liveSha === item.sha256) {
      skipped.push({ name: item.name, sha256: item.sha256, etag: liveEtag })
      continue
    }
    const ifMatch = force ? '' : layer === 'r2' && liveEtag ? liveEtag : 'none'
    toUpload.push({
      name: item.name,
      body: item.body,
      ...(ifMatch ? { ifMatch } : {}),
    })
  }

  let uploaded = []
  if (toUpload.length) {
    const publishUrl = `${base}/_edge/publish${force ? '?force=1' : ''}`
    const res = await request(publishUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ items: toUpload }),
    })
    const payload = await res.json().catch(() => ({}))
    if (!res.ok || !payload.ok) {
      throw new Error(`边缘发布失败 (HTTP ${res.status}): ${payload.error || '未知错误'}`)
    }
    uploaded = payload.results || []
  }

  // Step 2: Read-After-Write verification (EDITOR.md discipline).
  if (verify && uploaded.length) {
    for (const done of uploaded) {
      const planned = items.find((x) => x.name === done.name)
      const checkRes = await request(`${base}/news/${done.name}`, {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      })
      if (!checkRes.ok) {
        throw new Error(`读后核验失败: ${done.name} 返回 HTTP ${checkRes.status}`)
      }
      const liveText = await checkRes.text()
      if (sha256HexSync(liveText) !== planned.sha256) {
        throw new Error(`读后核验哈希不一致: ${done.name}`)
      }
    }
  }

  return {
    ok: true,
    total: items.length,
    uploadedCount: uploaded.length,
    skippedCount: skipped.length,
    uploaded,
    skipped,
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      dir: { type: 'string', default: new URL('.', import.meta.url).pathname },
      url: { type: 'string', default: process.env.CHUNZHI_EDGE_URL || '' },
      all: { type: 'boolean', default: false },
      'no-derive': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  })

  if (values.help) {
    console.log(
      [
        '用法: node publish-edge.mjs [--dry-run] [--all] [--no-derive] [--force] [--url https://...] [files...]',
        '环境变量: CHUNZHI_EDGE_URL, CHUNZHI_PUBLISH_TOKEN',
      ].join('\n'),
    )
    return
  }

  const items = await buildPublishPlan({
    dir: values.dir,
    files: positionals,
    all: values.all,
    derive: !values['no-derive'],
  })

  if (values['dry-run']) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          count: items.length,
          items: items.map(({ name, bytes, stamp, sha256 }) => ({
            name,
            bytes,
            stamp,
            sha256: sha256.slice(0, 16),
          })),
        },
        null,
        2,
      ),
    )
    return
  }

  const summary = await publishToEdge({
    edgeUrl: values.url,
    token: process.env.CHUNZHI_PUBLISH_TOKEN || '',
    items,
    force: values.force,
  })
  console.log(JSON.stringify(summary, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}

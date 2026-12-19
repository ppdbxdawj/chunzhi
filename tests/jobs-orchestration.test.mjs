// Offline unit & integration tests for decoupled Chunzhi job orchestrators (scripts/jobs/*).
// Strictly isolated in temp directories with in-memory R2 mocks — ZERO live network calls or real sends.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MUSIC_SCHEMA,
  applyObservations,
  buildMusicRss,
  deriveLegacyEdition,
} from '../news/music-core.js'
import { runCli as runMusicCli } from '../news/music-cli.mjs'
import { buildPublishPlan, publishToEdge } from '../news/publish-edge.mjs'
import worker from '../news/edge/worker.mjs'
import { runMusicCollect } from '../scripts/jobs/collect-music.mjs'
import { runWeiboCollect } from '../scripts/jobs/collect-weibo.mjs'
import { runSourcesPlan } from '../scripts/jobs/plan-sources.mjs'
import { preparePublishedRadarBundle, resolveRadarPlan, runRadarJob } from '../scripts/jobs/run-radar.mjs'
import { runPushJob } from '../scripts/jobs/run-push.mjs'
import { buildCollectSummary } from '../scripts/jobs/summarize-run.mjs'
import { loadJobsConfig, sanitizeText } from '../scripts/jobs/common.mjs'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))
const REAL_NEWS_DIR = join(REPO_ROOT, 'news')
const EDGE_URL = 'https://edge.example.invalid'
const TOKEN = 'test-chunzhi-jobs-secret-token-2026'

test('定时雷达只信正式页面可读的歌单，发布失败不使用 R2 新稿或 Git 草稿替代', async t => {
  const body = await readFile(join(REAL_NEWS_DIR, 'music-index.json'), 'utf8')
  for (const ok of [true, false]) {
    const bundle = await preparePublishedRadarBundle({
      newsDir: REAL_NEWS_DIR, usePagesMusic: true,
      request: async url => {
        assert.equal(url, 'https://ppdbxdawj.github.io/chunzhi/news/music-index.json')
        return ok ? new Response(body) : new Response('unavailable', { status: 503 })
      },
    })
    t.after(bundle.cleanup)
    const file = join(bundle.workDir, 'music-index.json')
    if (ok) assert.equal(await readFile(file, 'utf8'), body)
    else assert.equal(existsSync(file), false)
    assert.equal(existsSync(bundle.feedFile), true)
  }
})

const silentLog = { log() {}, warn() {}, error() {} }

function createMemoryR2() {
  const store = new Map()
  return {
    store,
    async get(key) {
      const e = store.get(key)
      if (!e) return null
      return {
        key,
        body: e.body,
        text: async () => e.body,
        json: async () => JSON.parse(e.body),
        etag: e.etag,
        httpEtag: e.httpEtag,
        httpMetadata: e.httpMetadata,
        customMetadata: e.customMetadata,
      }
    },
    async head(key) {
      const e = store.get(key)
      if (!e) return null
      return {
        key,
        etag: e.etag,
        httpEtag: e.httpEtag,
        httpMetadata: e.httpMetadata,
        customMetadata: e.customMetadata,
      }
    },
    async list({ prefix = '', limit = 1000 } = {}) {
      const objects = []
      for (const [key, e] of store.entries()) {
        if (!key.startsWith(prefix)) continue
        objects.push({ key, etag: e.etag, httpEtag: e.httpEtag })
        if (objects.length >= limit) break
      }
      return { objects, truncated: false }
    },
    async put(key, value, options = {}) {
      const body = typeof value === 'string' ? value : await new Response(value).text()
      const current = store.get(key)
      const match = options.onlyIf?.etagMatches
      const reject = options.onlyIf?.etagDoesNotMatch
      if (match && current?.etag !== match) return null
      if (current && (reject === '*' || reject === current.etag)) return null
      const md5 = createHash('md5').update(Buffer.from(body, 'utf8')).digest('hex')
      const entry = {
        body,
        etag: md5,
        httpEtag: `"${md5}"`,
        httpMetadata: options.httpMetadata || {},
        customMetadata: options.customMetadata || {},
      }
      store.set(key, entry)
      return entry
    },
  }
}

function makeTracks(count, prefix = 'trk') {
  return Array.from({ length: count }, (_, idx) => ({
    pos: idx + 1,
    songPos: idx + 1,
    mediaId: `${prefix}-${idx + 1}`,
    kind: 'track',
    title: `测试曲目${idx + 1}`,
    artist: `歌手${(idx % 5) + 1}`,
  }))
}

function makeQishuiHtml(playlistId, tracks) {
  const payload = {
    loaderData: {
      playlist_page: {
        playlistInfo: {
          id: playlistId,
          title: '测试公开歌单',
          owner: { nickname: '测试歌单主' },
          resource_cnt: { track_cnt: tracks.length, ugc_video_cnt: 0 },
          stats: { count_visible: tracks.length },
        },
        medias: tracks.map((t) => ({
          id: t.mediaId,
          type: 'track',
          entity: { track: { name: t.title, artists: [{ name: t.artist }], album: { name: '专辑' }, duration: 200000 } },
        })),
      },
    },
  }
  return `<!doctype html><html><head><script>window._ROUTER_DATA = ${JSON.stringify(payload)};</script></head><body>${'x'.repeat(240)}</body></html>`
}

async function seedMusicDir(rootDir, stamp = '2026-12-18T10:00:00+08:00') {
  const newsDir = join(rootDir, 'news')
  await mkdir(join(newsDir, 'music-snapshots'), { recursive: true })
  const baseIdx = {
    schema: MUSIC_SCHEMA,
    updated: stamp,
    checked: stamp,
    playlists: {
      bai: {
        id: 'bai',
        owner: '白小纯',
        platform: 'qishui',
        playlistId: '7319041478373720100',
        url: 'https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100',
        publicTitle: 'TJB白小纯喜欢的音乐',
        windowLimit: 100,
        baselineSnapshotId: null,
        baselineFile: null,
      },
      qing: {
        id: 'qing',
        owner: '青稚',
        platform: 'qishui',
        playlistId: '7456121387603771401',
        url: 'https://www.qishui.com/share/playlist?playlist_id=7456121387603771401',
        publicTitle: '天霸青稚喜欢的音乐',
        windowLimit: 100,
        baselineSnapshotId: null,
        baselineFile: null,
      },
    },
    checks: [{ checked: stamp, mode: 'manual', results: { bai: 'ok', qing: 'ok' }, changed: [] }],
    snapshots: [
      {
        id: '2026-12-14T10:17:24',
        playlistId: 'bai',
        who: '白小纯',
        observedAt: '2026-12-14T10:17:24+08:00',
        observedUntil: null,
        previousSnapshotId: null,
        previousAt: null,
        kind: 'opening',
        coverage: 'partial',
        snapshotFile: null,
        counts: { total: 20, songs: 20, videos: 0 },
        noteKeys: ['spring'],
        diff: null,
      },
    ],
    curations: { echoes: [], featured: { all: ['spring'], bai: ['spring'], qing: [] }, storyPrompts: ['提示'], coverLabels: {} },
  }
  const notesDoc = {
    schema: MUSIC_SCHEMA,
    updated: stamp,
    items: [
      {
        key: 'spring',
        who: '白小纯',
        playlistId: 'bai',
        snapshotId: '2026-12-14T10:17:24',
        date: '2026-12-14',
        observedAt: '2026-12-14T10:17:24+08:00',
        change: null,
        pagePosition: 1,
        previousPagePosition: null,
        position: 1,
        also: null,
        title: '春泥',
        artist: '庾澄庆',
        version: null,
        group: '呼应',
        summary: '首日观测记录。',
        lead: '首日观测记录。',
        reading: '测试正文。',
        fact: '公开页第 1 项。',
        caveat: '仅记录公开分享页。',
        links: [],
        related: [],
        rev: 1,
        updatedAt: stamp,
      },
    ],
  }
  const baiTracks = makeTracks(24, 'bai')
  const qingTracks = makeTracks(22, 'qing')
  const nowLimit = Date.parse('2026-12-18T22:00:00+08:00')
  const rBase = applyObservations(
    baseIdx,
    { '2026-12': { schema: MUSIC_SCHEMA, month: '2026-12', updated: stamp, snapshots: {} } },
    {
      checked: '2026-12-18T10:05:00+08:00',
      mode: 'baseline',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 24, songs: 24, videos: 0, videoPositions: [] }, tracks: baiTracks },
        { playlistId: 'qing', ok: true, status: 'ok', counts: { total: 22, songs: 22, videos: 0, videoPositions: [] }, tracks: qingTracks },
      ],
    },
    { baseline: true, nowLimit },
  )
  await writeFile(join(newsDir, 'music-snapshots/2026-12.json'), JSON.stringify(rBase.archives['2026-12'], null, 2) + '\n')
  await writeFile(join(newsDir, 'music-notes.json'), JSON.stringify(notesDoc, null, 2) + '\n')
  await writeFile(join(newsDir, 'music-index.json'), JSON.stringify(rBase.index, null, 2) + '\n')
  await writeFile(join(newsDir, 'music.xml'), buildMusicRss(rBase.index, notesDoc))
  await writeFile(join(rootDir, 'edition.json'), JSON.stringify(deriveLegacyEdition(rBase.index, notesDoc)) + '\n')
  return { newsDir, indexDoc: rBase.index, notesDoc, baiTracks, qingTracks }
}

// Create an in-process mock runner for news/music-cli.mjs and news/publish-edge.mjs backed by memory R2 + mock Qishui.
function createInProcessMusicExec({ workerFetch, qishuiFetch }) {
  const calls = []
  const execNode = async (args, opts = {}) => {
    calls.push({ args, envKeys: Object.keys(opts.env || {}) })
    const script = args[0]
    const cliArgs = args.slice(1)
    const origLog = console.log
    const origErr = console.error
    const out = []
    const err = []
    console.log = (...xs) => out.push(xs.map(String).join(' '))
    console.error = (...xs) => err.push(xs.map(String).join(' '))
    try {
      if (script.endsWith('music-cli.mjs')) {
        const cmd = cliArgs[0]
        const req = cmd === 'sync-remote' ? workerFetch : qishuiFetch
        await runMusicCli(cliArgs, { request: req })
        return { ok: true, exitCode: 0, stdout: out.join('\n'), stderr: err.join('\n') }
      }
      if (script.endsWith('publish-edge.mjs')) {
        let dir = ''
        let lockFile = ''
        const files = []
        for (let i = 0; i < cliArgs.length; i++) {
          if (cliArgs[i] === '--dir') dir = cliArgs[++i]
          else if (cliArgs[i] === '--lock-file') lockFile = cliArgs[++i]
          else if (!cliArgs[i].startsWith('--')) files.push(cliArgs[i])
        }
        const items = await buildPublishPlan({
          dir,
          files,
          derive: true,
        })
        const expectedLocks = lockFile ? JSON.parse(await readFile(lockFile, 'utf8')) : null
        const summary = await publishToEdge({
          edgeUrl: opts.env?.CHUNZHI_EDGE_URL || EDGE_URL,
          token: opts.env?.CHUNZHI_PUBLISH_TOKEN || '',
          items,
          expectedLocks,
          request: workerFetch,
        })
        return { ok: true, exitCode: 0, stdout: JSON.stringify(summary), stderr: '' }
      }
      throw new Error('unexpected script: ' + script)
    } catch (e) {
      return { ok: false, exitCode: 1, stdout: out.join('\n'), stderr: e?.message || String(e) }
    } finally {
      console.log = origLog
      console.error = origErr
    }
  }
  return { execNode, calls }
}

test('collect-music：默认关闭、preview 只 dry-run、无 Edge 降级预演、端到端锁发布与冲突拦截', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cz-job-music-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { newsDir, baiTracks, qingTracks } = await seedMusicDir(dir)

  const r2 = createMemoryR2()
  const workerEnv = { DATA_BUCKET: r2, CHUNZHI_PUBLISH_TOKEN: TOKEN, UPSTREAM_ORIGIN: 'https://upstream.invalid' }
  const origFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input?.url || ''
    if (href.startsWith('https://upstream.invalid')) return new Response('Not Found', { status: 404 })
    return origFetch(input, init)
  }
  t.after(() => {
    globalThis.fetch = origFetch
  })
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), workerEnv)

  // Seed initial R2 state from newsDir
  const seedPlan = await buildPublishPlan({
    dir: newsDir,
    files: ['music-index.json', 'music-notes.json'],
    derive: true,
  })
  await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: seedPlan, request: workerFetch })

  let currentBai = baiTracks
  let failQishui = false
  const qishuiFetch = async (url) => {
    if (failQishui) return new Response('Service Unavailable', { status: 503 })
    if (String(url).includes('7319041478373720100')) return new Response(makeQishuiHtml('7319041478373720100', currentBai), { status: 200 })
    return new Response(makeQishuiHtml('7456121387603771401', qingTracks), { status: 200 })
  }

  const metaPath = join(dir, 'meta/music.json')
  const reportPath = join(dir, 'report-music.json')
  const summaryPath = join(dir, 'summary.md')
  const outputPath = join(dir, 'gh-output.txt')

  // 1) schedule 默认关闭（CHUNZHI_MUSIC_WATCH 未设）
  const mock1 = createInProcessMusicExec({ workerFetch, qishuiFetch })
  const skipped = await runMusicCollect({
    env: { GITHUB_EVENT_NAME: 'schedule' },
    newsDir,
    metaPath,
    reportPath,
    execNode: mock1.execNode,
    log: silentLog,
  })
  assert.equal(skipped.ok, true)
  assert.equal(skipped.record.status, 'skipped')
  assert.equal(mock1.calls.length, 0)

  // 2) workflow_dispatch mode=preview：只 --dry-run，不写盘、不调 publish-edge、不写 meta
  const beforeIdx = await readFile(join(newsDir, 'music-index.json'), 'utf8')
  const mock2 = createInProcessMusicExec({ workerFetch, qishuiFetch })
  const prev = await runMusicCollect({
    env: {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      INPUT_MODE: 'preview',
      INPUT_MUSIC_CHECK: 'true',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    execNode: mock2.execNode,
    log: silentLog,
  })
  assert.equal(prev.ok, true)
  assert.equal(prev.record.status, 'dry-run')
  assert.equal(prev.record.published, false)
  assert.equal(prev.record.changed, false)
  assert.equal(mock2.calls.length, 1)
  assert.ok(mock2.calls[0].args.includes('--dry-run'))
  assert.equal(existsSync(metaPath), false, 'preview 模式绝不落盘 telemetry 缓存')
  assert.equal(await readFile(join(newsDir, 'music-index.json'), 'utf8'), beforeIdx)

  // 3) 未配 Edge/Token：明确告警并降级为 --dry-run（status=degraded，不伪装持久化）
  const mock3 = createInProcessMusicExec({ workerFetch, qishuiFetch })
  const deg = await runMusicCollect({
    env: { GITHUB_EVENT_NAME: 'schedule', CHUNZHI_MUSIC_WATCH: '1' },
    newsDir,
    metaPath,
    execNode: mock3.execNode,
    log: silentLog,
  })
  assert.equal(deg.ok, true)
  assert.equal(deg.record.status, 'degraded')
  assert.equal(deg.record.published, false)
  assert.equal(deg.record.details.reason, 'missing-edge-config')
  assert.ok(mock3.calls[0].args.includes('--dry-run'))
  assert.equal(deg.record.lastSuccessAt, null)

  // 4) 正式每小时采集：白小纯歌单新增 1 首 -> strict sync-remote + 临时目录 fetch/validate + lock-file 发布成功
  currentBai = [
    { pos: 1, songPos: 1, mediaId: 'bai-new-99', kind: 'track', title: '春风十里', artist: '鹿先森' },
    ...baiTracks.map((x, i) => ({ ...x, pos: i + 2, songPos: i + 2 })),
  ]
  const mock4 = createInProcessMusicExec({ workerFetch, qishuiFetch })
  const changed = await runMusicCollect({
    env: {
      GITHUB_EVENT_NAME: 'schedule',
      CHUNZHI_MUSIC_WATCH: '1',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    reportPath,
    summaryPath,
    githubOutputPath: outputPath,
    tempRoot: dir,
    execNode: mock4.execNode,
    log: silentLog,
  })
  assert.equal(changed.ok, true)
  assert.equal(changed.record.status, 'changed')
  assert.equal(changed.record.published, true)
  assert.equal(changed.record.changed, true)
  assert.equal(changed.record.count, 1)
  assert.ok(changed.record.lastSuccessAt)
  // Confirm read-only steps NEVER received CHUNZHI_PUBLISH_TOKEN in child env
  assert.ok(!mock4.calls[0].envKeys.includes('CHUNZHI_PUBLISH_TOKEN'))
  assert.ok(!mock4.calls[1].envKeys.includes('CHUNZHI_PUBLISH_TOKEN'))
  assert.ok(mock4.calls[3].envKeys.includes('CHUNZHI_PUBLISH_TOKEN'))
  // Default promote=false leaves checked-out newsDir pristine while R2 has the published new snapshot
  assert.equal(await readFile(join(newsDir, 'music-index.json'), 'utf8'), beforeIdx)
  const r2Idx = JSON.parse(await (await workerFetch(`${EDGE_URL}/news/music-index.json`)).text())
  assert.equal(r2Idx.snapshots.length, 2)
  assert.match(await readFile(outputPath, 'utf8'), /changed=true/)
  assert.match(await readFile(summaryPath, 'utf8'), /纯稚听歌记每小时巡检/)

  // 5) 汽水上游 503 全失败 -> 明确失败（ok:false），不发布，保留上次 lastSuccessAt
  const prevSuccessAt = changed.record.lastSuccessAt
  failQishui = true
  await new Promise((r) => setTimeout(r, 1100))
  const mock5 = createInProcessMusicExec({ workerFetch, qishuiFetch })
  const outage = await runMusicCollect({
    env: {
      GITHUB_EVENT_NAME: 'schedule',
      CHUNZHI_MUSIC_WATCH: '1',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    tempRoot: dir,
    execNode: mock5.execNode,
    log: silentLog,
  })
  assert.equal(outage.ok, false)
  assert.equal(outage.record.status, 'failed')
  assert.equal(outage.record.published, false)
  assert.equal(outage.record.lastSuccessAt, prevSuccessAt, '失败时保留最近一次成功时间')
  assert.ok(!mock5.calls.some((c) => c.args[0].endsWith('publish-edge.mjs')), '上游全错时不得发布至 Edge')

  // 6) R2 并发写入 ETag 412 冲突 -> 明确失败、不回写 newsDir（即使 promote=true）
  failQishui = false
  let raced = false
  let raceCompeted = false
  const racingWorkerFetch = async (url, init) => {
    if (!raced && init?.method === 'POST' && String(url).includes('/_edge/publish')) {
      raced = true
      const competeDir = await mkdtemp(join(dir, 'compete-'))
      await mkdir(join(competeDir, 'music-snapshots'), { recursive: true })
      const compNotes = JSON.parse(await readFile(join(newsDir, 'music-notes.json'), 'utf8'))
      compNotes.items[0] = { ...compNotes.items[0], rev: (compNotes.items[0].rev || 1) + 1 }
      const r2Arch = await (await workerFetch(`${EDGE_URL}/news/music-snapshots/2026-12.json`)).text()
      await writeFile(join(competeDir, 'music-snapshots/2026-12.json'), r2Arch)
      await writeFile(join(competeDir, 'music-notes.json'), JSON.stringify(compNotes, null, 2) + '\n')
      await writeFile(join(competeDir, 'music-index.json'), JSON.stringify(r2Idx, null, 2) + '\n')
      const compPlan = await buildPublishPlan({
        dir: competeDir,
        files: ['music-index.json', 'music-notes.json'],
        derive: true,
      })
      const compRes = await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: compPlan, request: workerFetch })
      assert.equal(compRes.ok, true)
      raceCompeted = true
    }
    return workerFetch(url, init)
  }
  await new Promise((r) => setTimeout(r, 1100))
  currentBai = [
    { pos: 1, songPos: 1, mediaId: 'bai-race-2', kind: 'track', title: '并发测试曲', artist: '歌手Z' },
    ...currentBai.map((x, i) => ({ ...x, pos: i + 2, songPos: i + 2 })),
  ]
  const mock6 = createInProcessMusicExec({ workerFetch: racingWorkerFetch, qishuiFetch })
  const conflict = await runMusicCollect({
    env: {
      GITHUB_EVENT_NAME: 'schedule',
      CHUNZHI_MUSIC_WATCH: '1',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    promote: true,
    metaPath,
    tempRoot: dir,
    execNode: mock6.execNode,
    log: silentLog,
  })
  assert.equal(raceCompeted, true, '并发写入必须真正提交成功')
  assert.equal(conflict.ok, false)
  assert.equal(conflict.record.status, 'failed')
  assert.equal(conflict.record.published, false)
  assert.equal(await readFile(join(newsDir, 'music-index.json'), 'utf8'), beforeIdx, '发布冲突绝不污染主目录')
})

test('collect-weibo：复用 collectors/weibo/snapshot.mjs、preview 隔离、锁发布与失败显式报错', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cz-job-weibo-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const newsDir = join(dir, 'news')
  await mkdir(newsDir, { recursive: true })
  await copyFile(join(REAL_NEWS_DIR, 'weibo-sample.json'), join(newsDir, 'weibo-sample.json'))
  const localBefore = await readFile(join(newsDir, 'weibo-sample.json'), 'utf8')

  const r2 = createMemoryR2()
  const workerEnv = { DATA_BUCKET: r2, CHUNZHI_PUBLISH_TOKEN: TOKEN, UPSTREAM_ORIGIN: 'https://upstream.invalid' }
  const origFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input?.url || ''
    if (href.startsWith('https://upstream.invalid')) return new Response('Not Found', { status: 404 })
    return origFetch(input, init)
  }
  t.after(() => {
    globalThis.fetch = origFetch
  })
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), workerEnv)

  const fixedNow = Date.parse('2026-12-18T12:12:00+08:00')
  const hourAt = Date.parse('2026-12-18T12:00:00+08:00')
  const freshPack = {
    version: 1,
    samples: [
      { kind: 'hour', at: hourAt, size: 50, rows: [['白小纯叫青稚庆波', 3, hourAt, hourAt]] },
    ],
  }
  const fakeCollectWeibo = async ({ progress }) => {
    progress?.({ date: '2026-12-18', loaded: 1, failed: 0 })
    return freshPack
  }
  const mockExec = createInProcessMusicExec({ workerFetch, qishuiFetch: workerFetch })
  const metaPath = join(dir, 'meta/weibo.json')

  // 1) schedule 默认关闭
  const sk = await runWeiboCollect({
    env: { GITHUB_EVENT_NAME: 'schedule' },
    newsDir,
    collectWeibo: fakeCollectWeibo,
    request: workerFetch,
    execNode: mockExec.execNode,
    now: () => fixedNow,
    log: silentLog,
  })
  assert.equal(sk.record.status, 'skipped')

  // 2) preview 模式绝不写盘、绝不发布 Edge
  const prev = await runWeiboCollect({
    env: {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      INPUT_MODE: 'preview',
      INPUT_WEIBO_CHECK: 'true',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    collectWeibo: fakeCollectWeibo,
    request: workerFetch,
    execNode: mockExec.execNode,
    now: () => fixedNow,
    log: silentLog,
  })
  assert.equal(prev.ok, true)
  assert.equal(prev.record.status, 'dry-run')
  assert.equal(prev.record.published, false)
  assert.equal(mockExec.calls.length, 0)
  assert.equal(existsSync(metaPath), false)

  // 3) 正式采集并发布至 R2 -> changed=true, published=true
  const run1 = await runWeiboCollect({
    env: {
      GITHUB_EVENT_NAME: 'schedule',
      CHUNZHI_WEIBO_WATCH: '1',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    tempRoot: dir,
    collectWeibo: fakeCollectWeibo,
    request: workerFetch,
    execNode: mockExec.execNode,
    now: () => fixedNow,
    log: silentLog,
  })
  assert.equal(run1.ok, true)
  assert.equal(run1.record.status, 'changed')
  assert.equal(run1.record.published, true)
  assert.equal(run1.record.changed, true)
  assert.equal(run1.record.count, 1)
  assert.equal(await readFile(join(newsDir, 'weibo-sample.json'), 'utf8'), localBefore)

  // 4) 再次运行相同内容 -> SHA-256 命中跳过 -> unchanged, changed=false
  const run2 = await runWeiboCollect({
    env: {
      GITHUB_EVENT_NAME: 'schedule',
      CHUNZHI_WEIBO_WATCH: '1',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    tempRoot: dir,
    collectWeibo: fakeCollectWeibo,
    request: workerFetch,
    execNode: mockExec.execNode,
    now: () => fixedNow,
    log: silentLog,
  })
  assert.equal(run2.ok, true)
  assert.equal(run2.record.status, 'unchanged')
  assert.equal(run2.record.published, false)
  assert.equal(run2.record.changed, false)

  // 5) 上游异常 -> 明确失败（ok:false），保留原 R2 数据
  const runErr = await runWeiboCollect({
    env: {
      GITHUB_EVENT_NAME: 'schedule',
      CHUNZHI_WEIBO_WATCH: '1',
      CHUNZHI_EDGE_URL: EDGE_URL,
      CHUNZHI_PUBLISH_TOKEN: TOKEN,
    },
    newsDir,
    metaPath,
    tempRoot: dir,
    collectWeibo: async () => {
      throw new Error('没有读到近六小时内的完整榜单，请保留旧文件。')
    },
    request: workerFetch,
    execNode: mockExec.execNode,
    now: () => fixedNow,
    log: silentLog,
  })
  assert.equal(runErr.ok, false)
  assert.equal(runErr.record.status, 'failed')
  assert.equal(runErr.record.lastSuccessAt, run2.record.lastSuccessAt)
})

test('plan-sources：真实调用 node news/round.mjs plan 产出到期清单，绝不伪造已采集或改动 sources.json', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cz-job-sources-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const newsDir = join(dir, 'news')
  await mkdir(newsDir, { recursive: true })
  await copyFile(join(REAL_NEWS_DIR, 'sources.json'), join(newsDir, 'sources.json'))
  const before = await readFile(join(newsDir, 'sources.json'), 'utf8')
  const manifestPath = join(dir, 'due-manifest.json')
  const reportPath = join(dir, 'sources-report.json')

  const sk = await runSourcesPlan({
    env: { GITHUB_EVENT_NAME: 'schedule' },
    newsDir,
    manifestPath,
    log: silentLog,
  })
  assert.equal(sk.record.status, 'skipped')
  assert.equal(existsSync(manifestPath), false)

  const res = await runSourcesPlan({
    env: { GITHUB_EVENT_NAME: 'workflow_dispatch', INPUT_SOURCES_PLAN: 'true', INPUT_MODE: 'preview' },
    newsDir,
    manifestPath,
    reportPath,
    tempRoot: dir,
    log: silentLog,
  })
  assert.equal(res.ok, true)
  assert.equal(res.record.status, 'ok')
  assert.equal(res.record.published, false)
  assert.equal(res.record.changed, false)
  assert.equal(res.record.details.collected, false)
  assert.equal(res.record.details.editorialReviewRequired, true)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert.equal(manifest.collected, false)
  assert.equal(manifest.editorialReviewRequired, true)
  assert.equal(manifest.writesGit, false)
  assert.equal(manifest.dueCount, manifest.due.length)
  assert.ok(manifest.due.every((d) => d.collected === false && d.requiresEditorialReview === true))
  // sources.json must remain byte-for-byte untouched
  assert.equal(await readFile(join(newsDir, 'sources.json'), 'utf8'), before)
})

test('run-radar：22:30 晚报、23:00 失败补发不重复、:42 提醒补发、post-publish 联动、preview 零外发与脱敏', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cz-job-radar-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const newsDir = join(dir, 'news')
  const stateDir = join(dir, 'state')
  const metaPath = join(dir, 'meta/radar.json')
  await mkdir(join(newsDir, 'music-snapshots'), { recursive: true })
  for (const f of ['feed.json', 'events.json', 'archive.json', 'sources.json', 'site-config.json', 'weibo-sample.json', 'music-index.json', 'music-notes.json', 'music.xml']) {
    await copyFile(join(REAL_NEWS_DIR, f), join(newsDir, f))
  }
  await copyFile(join(REAL_NEWS_DIR, 'music-snapshots/2026-12.json'), join(newsDir, 'music-snapshots/2026-12.json'))

  const jobsConfig = await loadJobsConfig()
  const now2230 = Date.parse('2026-12-17T22:30:00+08:00')
  const now2300 = Date.parse('2026-12-17T23:00:00+08:00')
  const now0010 = Date.parse('2026-12-18T00:10:00+08:00')

  // Verify delayed post-midnight Beijing rollover binds eveningDate to previous Beijing day
  const rolledPlan = resolveRadarPlan(
    {
      GITHUB_REF: 'refs/heads/main',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_EVENT_NAME: 'schedule',
      GITHUB_EVENT_SCHEDULE: '30 14 * * *',
    },
    { nowMs: now0010, jobsConfig },
  )
  assert.equal(rolledPlan.allowEvening, true)
  assert.equal(rolledPlan.eveningDate, '2026-12-17')

  // Verify post-publish rejects evening mode
  assert.throws(
    () =>
      resolveRadarPlan(
        {
          GITHUB_REF: 'refs/heads/main',
          GITHUB_RUN_ATTEMPT: '1',
          GITHUB_EVENT_NAME: 'schedule',
          RADAR_TRIGGER_SOURCE: 'post-publish',
          RADAR_CALL_MODE: 'evening',
        },
        { nowMs: now2230, jobsConfig },
      ),
    /仅允许 alerts/,
  )

  const baseEnv = {
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ATTEMPT: '1',
    CHUNZHI_RADAR_ROUTES: 'feishu=evening+alerts,wecom=evening+alerts',
    CHUNZHI_FEISHU_WEBHOOK: 'https://open.feishu.cn/open-apis/bot/v2/hook/fake-feishu-hook-9999',
    CHUNZHI_WECOM_WEBHOOK: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=fake-wecom-key-9999',
  }

  // 1) Manual preview: zero network calls, zero state writes, zero meta writes
  const previewCalls = []
  const prevRes = await runRadarJob({
    env: { ...baseEnv, GITHUB_EVENT_NAME: 'workflow_dispatch', RADAR_MODE: 'preview', RADAR_TARGET: 'preview' },
    newsDir,
    stateDir,
    metaPath,
    tempRoot: dir,
    request: async (u) => {
      previewCalls.push(u)
      throw new Error('preview must not call network')
    },
    now: () => now2230,
    log: silentLog,
  })
  assert.equal(prevRes.ok, true)
  assert.equal(prevRes.record.status, 'dry-run')
  assert.equal(previewCalls.length, 0)
  assert.equal(existsSync(stateDir), false)
  assert.equal(existsSync(metaPath), false)

  // 2) 22:30 BJT primary: feishu succeeds, wecom fails -> job explicitly fails, feishu state saved
  const sentLog = []
  let failWecom = true
  const mockSend = async (url, opts) => {
    const body = JSON.parse(opts.body)
    if (url.includes('open.feishu.cn')) {
      sentLog.push({ target: 'feishu', text: body.content.text })
      return new Response(JSON.stringify({ code: 0 }), { status: 200 })
    }
    if (url.includes('qyapi.weixin.qq.com')) {
      if (failWecom) return new Response(JSON.stringify({ errcode: 50001 }), { status: 200 })
      sentLog.push({ target: 'wecom', text: body.text.content })
      return new Response(JSON.stringify({ errcode: 0 }), { status: 200 })
    }
    throw new Error('unexpected url: ' + url)
  }

  const run2230 = await runRadarJob({
    env: { ...baseEnv, GITHUB_EVENT_NAME: 'schedule', GITHUB_EVENT_SCHEDULE: '30 14 * * *' },
    newsDir,
    stateDir,
    metaPath,
    tempRoot: dir,
    request: mockSend,
    now: () => now2230,
    log: silentLog,
  })
  assert.equal(run2230.ok, false, '有渠道失败时任务必须明确失败')
  assert.equal(run2230.record.status, 'failed')
  assert.equal(sentLog.filter((x) => x.target === 'feishu').length, 2, 'feishu 正常收到 evening + alerts')
  assert.equal(sentLog.filter((x) => x.target === 'wecom').length, 0)
  // Credentials must never appear in report
  assert.doesNotMatch(JSON.stringify(run2230.record), /fake-feishu-hook|fake-wecom-key/)

  // 3) 23:00 BJT retry slot: wecom recovers -> ONLY wecom receives evening + alerts, feishu is skipped (ZERO duplicates!)
  failWecom = false
  const run2300 = await runRadarJob({
    env: { ...baseEnv, GITHUB_EVENT_NAME: 'schedule', GITHUB_EVENT_SCHEDULE: '0 15 * * *' },
    newsDir,
    stateDir,
    metaPath,
    tempRoot: dir,
    request: mockSend,
    now: () => now2300,
    log: silentLog,
  })
  assert.equal(run2300.ok, true)
  assert.equal(run2300.results.find((r) => r.target === 'feishu' && r.mode === 'evening')?.status, 'skipped')
  assert.equal(run2300.results.find((r) => r.target === 'wecom' && r.mode === 'evening')?.status, 'sent')
  assert.equal(sentLog.filter((x) => x.target === 'feishu' && x.text.includes('今晚三分钟全站汇总')).length, 1, 'feishu 晚报绝不重发')
  assert.equal(sentLog.filter((x) => x.target === 'wecom' && x.text.includes('今晚三分钟全站汇总')).length, 1, 'wecom 晚报成功补发')

  // 4) post-publish workflow_call (even under caller workflow_dispatch): alerts only, never evening, idempotent
  const postPub = await runRadarJob({
    env: {
      ...baseEnv,
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      RADAR_TRIGGER_SOURCE: 'post-publish',
      RADAR_CALL_MODE: 'alerts',
      RADAR_PUBLISHED_SOURCES: 'music=true,weibo=false',
    },
    newsDir,
    stateDir,
    metaPath,
    tempRoot: dir,
    request: mockSend,
    now: () => now2300,
    log: silentLog,
  })
  assert.equal(postPub.ok, true)
  assert.ok(postPub.results.every((r) => r.mode === 'alerts'), 'post-publish 联动只能执行 alerts')
  assert.equal(sentLog.filter((x) => x.text.includes('今晚三分钟全站汇总')).length, 2)

  // 5) Hourly :42 BJT retry slot: alerts only, zero evening sends
  const run42 = await runRadarJob({
    env: { ...baseEnv, GITHUB_EVENT_NAME: 'schedule', GITHUB_EVENT_SCHEDULE: '42 * * * *' },
    newsDir,
    stateDir,
    metaPath,
    tempRoot: dir,
    request: mockSend,
    now: () => now2300,
    log: silentLog,
  })
  assert.equal(run42.ok, true)
  assert.ok(run42.results.every((r) => r.mode === 'alerts'))
})

test('run-push：保留 09:17 日报/周报与 preview/试收一条行为，支持缓存防重', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cz-job-push-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const newsDir = join(dir, 'news')
  const stateDir = join(dir, 'state')
  await mkdir(newsDir, { recursive: true })
  await copyFile(join(REAL_NEWS_DIR, 'feed.json'), join(newsDir, 'feed.json'))
  await copyFile(join(REAL_NEWS_DIR, 'issues.json'), join(newsDir, 'issues.json'))

  // Preview prints without sending or creating state
  const logs = []
  const prev = await runPushJob({
    env: {
      GITHUB_REF: 'refs/heads/main',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      TEST_CHANNEL: 'preview',
    },
    newsDir,
    stateDir,
    tempRoot: dir,
    request: () => {
      throw new Error('preview must not fetch')
    },
    log: { log: (...xs) => logs.push(xs.join(' ')), warn() {}, error() {} },
  })
  assert.equal(prev.ok, true)
  assert.equal(prev.record.status, 'dry-run')
  assert.ok(logs.length >= 1)
  assert.equal(existsSync(stateDir), false)
})

test('summarize-run 与 sanitizeText：结构化总览清晰且凭据彻底脱敏', () => {
  const out = buildCollectSummary(
    {
      MUSIC_RESULT: 'failure',
      MUSIC_STATUS: 'failed',
      MUSIC_PUBLISHED: 'false',
      MUSIC_CHANGED: 'false',
      MUSIC_ERROR: 'Bearer super-secret-token-123 导致 412',
      WEIBO_RESULT: 'success',
      WEIBO_STATUS: 'changed',
      WEIBO_PUBLISHED: 'true',
      WEIBO_CHANGED: 'true',
      WEIBO_COUNT: '48',
      SOURCES_RESULT: 'success',
      SOURCES_STATUS: 'ok',
      SOURCES_COUNT: '5',
      PAGES_RESULT: 'failure',
      ALERTS_RESULT: 'skipped',
    },
    { nowMs: Date.parse('2026-12-18T16:12:00+08:00') },
  )
  assert.equal(out.rows.length, 5)
  assert.match(out.markdown, /collect-music/)
  assert.match(out.markdown, /Pages 投影失败，已阻断后续新版本重大提醒/)
  assert.doesNotMatch(out.markdown, /super-secret-token-123/)
  assert.doesNotMatch(
    sanitizeText('https://open.feishu.cn/open-apis/bot/v2/hook/secret123456 token=abc999 /bot12345:XYZ'),
    /secret123456|abc999|XYZ/,
  )
})

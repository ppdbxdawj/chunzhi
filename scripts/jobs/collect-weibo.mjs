#!/usr/bin/env node
// Decoupled Weibo Hot-Search Collector (微博热搜每小时采集与边缘发布编排器).
// Zero third-party dependencies. Uses public-only collectors/weibo/snapshot.mjs (`collectWeibo`)
// and publishes atomically via news/publish-edge.mjs --dir ... --lock-file ... weibo-sample.json.

import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { collectWeibo as defaultCollectWeibo } from '../../collectors/weibo/snapshot.mjs'
import { validateArtifact } from '../../news/edge/worker.mjs'
import {
  DEFAULT_NEWS_DIR,
  REPO_ROOT,
  defaultExecNode,
  emitJobArtifacts,
  formatBjtIso,
  isFlagEnabled,
  normalizeEdgeUrl,
  parseJsonStdout,
  sanitizeText,
  saveTelemetry,
  sha256Hex,
  syncPublishedFromEdge,
  writeAtomic,
} from './common.mjs'

const PUBLISH_EDGE = join(REPO_ROOT, 'news/publish-edge.mjs')

function baseChildEnv(env) {
  const out = { ...env }
  delete out.CHUNZHI_PUBLISH_TOKEN
  delete out.CHUNZHI_FEISHU_WEBHOOK
  delete out.CHUNZHI_FEISHU_SECRET
  delete out.CHUNZHI_LARK_APP_SECRET
  delete out.CHUNZHI_WECOM_WEBHOOK
  delete out.CHUNZHI_DOUYIN_TOKEN
  delete out.CHUNZHI_PUSHPLUS_TOKEN
  delete out.CHUNZHI_TELEGRAM_TOKEN
  delete out.CHUNZHI_WEBHOOK_TOKEN
  return out
}

export function resolveWeiboWatchEnabled(env = {}) {
  const event = String(env.GITHUB_EVENT_NAME || '')
  if (event === 'schedule') return isFlagEnabled(env.CHUNZHI_WEIBO_WATCH)
  if (event === 'workflow_dispatch') return isFlagEnabled(env.INPUT_WEIBO_CHECK)
  return true
}

async function readLocalWeibo(filePath) {
  if (!existsSync(filePath)) return null
  const text = await readFile(filePath, 'utf8')
  return { text, doc: JSON.parse(text), sha256: sha256Hex(text) }
}

export async function runWeiboCollect({
  env = process.env,
  newsDir = DEFAULT_NEWS_DIR,
  dryRun = false,
  promote = false,
  reportPath = env.CHUNZHI_JOB_REPORT_PATH || '',
  metaPath = env.CHUNZHI_JOB_META_PATH || '',
  summaryPath = env.GITHUB_STEP_SUMMARY || '',
  githubOutputPath = env.GITHUB_OUTPUT || '',
  tempRoot = env.RUNNER_TEMP || tmpdir(),
  collectWeibo = defaultCollectWeibo,
  request = fetch,
  execNode = defaultExecNode,
  now = () => Date.now(),
  log = console,
} = {}) {
  const startMs = now()
  const startedAt = formatBjtIso(startMs)
  const event = String(env.GITHUB_EVENT_NAME || '')
  const mode = String(env.INPUT_MODE || env.COLLECT_MODE || '')
  const isPreview = dryRun || (event === 'workflow_dispatch' && mode === 'preview')
  const enabled = resolveWeiboWatchEnabled(env)
  const rawEdgeUrl = String(env.CHUNZHI_EDGE_URL || '').trim()
  const publishToken = String(env.CHUNZHI_PUBLISH_TOKEN || '').trim()

  const finish = async (partial, { ok = true, persistMeta = !isPreview, markSuccess } = {}) => {
    const endMs = now()
    const baseRecord = {
      schema: 1,
      job: 'collect-weibo',
      title: '微博热搜每小时采集',
      source: 'weibo',
      startedAt,
      finishedAt: formatBjtIso(endMs),
      durationMs: Math.max(0, endMs - startMs),
      status: partial.status,
      published: Boolean(partial.published),
      changed: Boolean(partial.changed),
      count: Number.isFinite(partial.count) ? partial.count : 0,
      error: partial.error ? sanitizeText(partial.error) : null,
      details: partial.details || {},
    }
    const record = await saveTelemetry(metaPath, baseRecord, {
      persist: persistMeta && partial.status !== 'skipped',
      markSuccess,
    })
    await emitJobArtifacts({
      record,
      reportPath,
      summaryPath,
      githubOutputPath,
    })
    return { ok, record }
  }

  if (!enabled) {
    log.log('微博热搜采集未开启（默认关闭；设置仓库变量 CHUNZHI_WEIBO_WATCH=1 或手动勾选 weibo_check 启用）。')
    return finish(
      {
        status: 'skipped',
        published: false,
        changed: false,
        count: 0,
        details: { reason: 'watch-disabled' },
      },
      { ok: true, persistMeta: false, markSuccess: false },
    )
  }

  const localPath = join(newsDir, 'weibo-sample.json')

  // Manual preview or unconfigured Edge: strictly read-only in memory, never writes disk or publishes.
  if (isPreview || !rawEdgeUrl || !publishToken) {
    const missingEdge = !isPreview && (!rawEdgeUrl || !publishToken)
    if (missingEdge) {
      log.warn?.(
        '::warning::未配置 CHUNZHI_EDGE_URL 或 CHUNZHI_PUBLISH_TOKEN：本工作流无 Git 写权限，微博热搜采集降级为预演模式，不会持久化至 Edge。',
      )
    } else {
      log.log('微博热搜手动预览模式（mode=preview）：仅内存预演校验，不写盘、不发布至 Edge。')
    }
    const progressRows = []
    let loadedTotal = 0
    let failedTotal = 0
    try {
      const local = await readLocalWeibo(localPath)
      const pack = await collectWeibo({
        previous: local?.doc,
        now: now(),
        request,
        progress: (p) => {
          loadedTotal += p.loaded || 0
          failedTotal += p.failed || 0
          progressRows.push(p)
        },
      })
      const raw = JSON.stringify(pack)
      const meta = validateArtifact('weibo-sample.json', raw)
      const wouldChange = !local || sha256Hex(raw) !== local.sha256
      return finish(
        {
          status: missingEdge ? 'degraded' : 'dry-run',
          published: false,
          changed: false,
          count: pack.samples.length,
          details: {
            reason: missingEdge ? 'missing-edge-config' : 'preview',
            loaded: loadedTotal,
            failed: failedTotal,
            latestStamp: meta.stamp,
            wouldChange,
          },
        },
        { ok: true, persistMeta: missingEdge, markSuccess: false },
      )
    } catch (err) {
      const msg = sanitizeText(err, 220)
      log.warn?.(`::warning::微博热搜预演未读到近 6 小时完整整点榜，保留既有快照：${msg}`)
      return finish(
        {
          status: missingEdge ? 'degraded' : 'dry-run',
          published: false,
          changed: false,
          count: 0,
          details: {
            reason: missingEdge ? 'missing-edge-config' : 'preview',
            loaded: loadedTotal,
            failed: failedTotal,
            warning: msg,
          },
        },
        { ok: true, persistMeta: missingEdge, markSuccess: false },
      )
    }
  }

  let edgeUrl
  try {
    edgeUrl = normalizeEdgeUrl(rawEdgeUrl)
    if (publishToken.length < 16) throw new Error('CHUNZHI_PUBLISH_TOKEN 长度不足 16 位')
  } catch (err) {
    return finish(
      {
        status: 'failed',
        published: false,
        changed: false,
        count: 0,
        error: err,
        details: { phase: 'config' },
      },
      { ok: false, markSuccess: false },
    )
  }

  const workRoot = await mkdtemp(join(tempRoot, 'chunzhi-weibo-job-'))
  const stageDir = join(workRoot, 'stage')
  const lockFile = join(workRoot, 'weibo-locks.json')

  try {
    await mkdir(stageDir, { recursive: true })
    if (existsSync(localPath)) {
      await copyFile(localPath, join(stageDir, 'weibo-sample.json'))
    }

    // Step 1: Strictly sync published R2 weibo-sample.json and capture read-time ETag lock.
    const syncRes = await syncPublishedFromEdge({
      targetDir: stageDir,
      edgeUrl,
      files: ['weibo-sample.json'],
      request,
      strict: true,
    })
    if (!syncRes.ok) {
      const reason = syncRes.errors.map((e) => `${e.name}: ${e.reason}`).join('; ') || '远端同步异常'
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: 0,
          error: `拉取远端已发布微博快照失败，禁止以旧版本覆写 R2: ${reason}`,
          details: { phase: 'sync-remote', errors: syncRes.errors },
        },
        { ok: false, markSuccess: false },
      )
    }
    await writeAtomic(
      lockFile,
      JSON.stringify({ schema: 1, capturedAt: formatBjtIso(now()), locks: syncRes.locks }, null, 2) + '\n',
    )

    // Step 2: Run public-only Weibo collection into memory, then validate & stage atomically.
    const baseData = await readLocalWeibo(join(stageDir, 'weibo-sample.json'))
    let loadedTotal = 0
    let failedTotal = 0
    let pack
    try {
      pack = await collectWeibo({
        previous: baseData?.doc,
        now: now(),
        request,
        progress: (p) => {
          loadedTotal += p.loaded || 0
          failedTotal += p.failed || 0
        },
      })
    } catch (err) {
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: baseData?.doc?.samples?.length || 0,
          error: `微博热搜上游采集失败，保留最近一份已发布快照: ${sanitizeText(err, 220)}`,
          details: { phase: 'collect', loaded: loadedTotal, failed: failedTotal },
        },
        { ok: false, markSuccess: false },
      )
    }

    const raw = JSON.stringify(pack)
    let meta
    try {
      meta = validateArtifact('weibo-sample.json', raw)
    } catch (err) {
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: 0,
          error: `微博热搜快照校验失败: ${sanitizeText(err, 220)}`,
          details: { phase: 'validate' },
        },
        { ok: false, markSuccess: false },
      )
    }
    await writeAtomic(join(stageDir, 'weibo-sample.json'), raw + '\n')

    // Step 3: Atomic Edge publish bound to read-time R2 ETag lock (--lock-file).
    const readEnv = baseChildEnv(env)
    const pubRes = await execNode(
      [PUBLISH_EDGE, '--dir', stageDir, '--lock-file', lockFile, 'weibo-sample.json'],
      {
        cwd: REPO_ROOT,
        env: {
          ...readEnv,
          CHUNZHI_EDGE_URL: edgeUrl,
          CHUNZHI_PUBLISH_TOKEN: publishToken,
        },
      },
    )
    const pubSummary = parseJsonStdout(pubRes.stdout)
    if (!pubRes.ok || !pubSummary?.ok) {
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: pack.samples.length,
          error: `微博热搜边缘发布失败: ${sanitizeText(pubRes.stderr || pubRes.stdout, 240)}`,
          details: { phase: 'publish-edge', loaded: loadedTotal, failed: failedTotal },
        },
        { ok: false, markSuccess: false },
      )
    }

    // Step 4: Promote to local newsDir ONLY AFTER Edge publish succeeded (when explicitly requested).
    if (promote) {
      await writeAtomic(localPath, raw + '\n')
    }

    const uploadedCount = Number(pubSummary.uploadedCount || 0)
    const skippedCount = Number(pubSummary.skippedCount || 0)
    const changed = uploadedCount > 0
    const status = changed ? 'changed' : 'unchanged'

    log.log(
      `[collect-weibo] status=${status} samples=${pack.samples.length} loaded=${loadedTotal} uploaded=${uploadedCount} skipped=${skippedCount}`,
    )

    return finish(
      {
        status,
        published: changed,
        changed,
        count: pack.samples.length,
        details: {
          latestStamp: meta.stamp,
          loaded: loadedTotal,
          failed: failedTotal,
          uploadedCount,
          skippedCount,
        },
      },
      { ok: true, markSuccess: true },
    )
  } finally {
    await rm(workRoot, { recursive: true, force: true })
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'news-dir': { type: 'string', default: DEFAULT_NEWS_DIR },
      report: { type: 'string', default: process.env.CHUNZHI_JOB_REPORT_PATH || '' },
      meta: { type: 'string', default: process.env.CHUNZHI_JOB_META_PATH || '' },
      'dry-run': { type: 'boolean', default: false },
      promote: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log('用法: node scripts/jobs/collect-weibo.mjs [--news-dir <dir>] [--dry-run] [--promote] [--report <file>] [--meta <file>]')
    return
  }
  const res = await runWeiboCollect({
    newsDir: resolve(values['news-dir']),
    reportPath: values.report,
    metaPath: values.meta,
    dryRun: values['dry-run'],
    promote: values.promote,
  })
  if (!res.ok) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[collect-weibo] fatal:', sanitizeText(err))
    process.exitCode = 1
  })
}

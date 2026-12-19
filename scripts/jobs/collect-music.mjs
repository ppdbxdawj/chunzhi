#!/usr/bin/env node
// Decoupled Music Patrol Collector (纯稚听歌记每小时巡检与边缘发布编排器).
// Zero third-party dependencies. Compatible with:
//   - news/music-cli.mjs sync-remote --dir ... --url ... --lock-out ... --strict --json
//   - news/music-cli.mjs fetch --dir ... --mode scheduled (--dry-run | --write) --json
//   - news/music-cli.mjs validate --dir ... --no-compat
//   - news/publish-edge.mjs --dir ... --lock-file ... music-index.json music-notes.json

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  DEFAULT_NEWS_DIR,
  REPO_ROOT,
  copyMusicStore,
  defaultExecNode,
  emitJobArtifacts,
  formatBjtIso,
  isFlagEnabled,
  normalizeEdgeUrl,
  parseJsonStdout,
  promoteMusicStore,
  sanitizeText,
  saveTelemetry,
} from './common.mjs'

const MUSIC_CLI = join(REPO_ROOT, 'news/music-cli.mjs')
const PUBLISH_EDGE = join(REPO_ROOT, 'news/publish-edge.mjs')

function baseChildEnv(env) {
  // Never pass publish token or unrelated secrets to read-only CLI invocations.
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

export function resolveMusicWatchEnabled(env = {}) {
  const event = String(env.GITHUB_EVENT_NAME || '')
  if (event === 'schedule') return isFlagEnabled(env.CHUNZHI_MUSIC_WATCH)
  if (event === 'workflow_dispatch') return isFlagEnabled(env.INPUT_MUSIC_CHECK)
  return true
}

export async function runMusicCollect({
  env = process.env,
  newsDir = DEFAULT_NEWS_DIR,
  dryRun = false,
  promote = false,
  reportPath = env.CHUNZHI_JOB_REPORT_PATH || '',
  metaPath = env.CHUNZHI_JOB_META_PATH || '',
  summaryPath = env.GITHUB_STEP_SUMMARY || '',
  githubOutputPath = env.GITHUB_OUTPUT || '',
  tempRoot = env.RUNNER_TEMP || tmpdir(),
  execNode = defaultExecNode,
  now = () => Date.now(),
  log = console,
} = {}) {
  const startMs = now()
  const startedAt = formatBjtIso(startMs)
  const event = String(env.GITHUB_EVENT_NAME || '')
  const mode = String(env.INPUT_MODE || env.COLLECT_MODE || '')
  const isPreview = dryRun || (event === 'workflow_dispatch' && mode === 'preview')
  const enabled = resolveMusicWatchEnabled(env)
  const rawEdgeUrl = String(env.CHUNZHI_EDGE_URL || '').trim()
  const publishToken = String(env.CHUNZHI_PUBLISH_TOKEN || '').trim()

  const finish = async (partial, { ok = true, persistMeta = !isPreview, markSuccess } = {}) => {
    const endMs = now()
    const baseRecord = {
      schema: 1,
      job: 'collect-music',
      title: '纯稚听歌记每小时巡检',
      source: 'music',
      startedAt,
      finishedAt: formatBjtIso(endMs),
      durationMs: Math.max(0, endMs - startMs),
      status: partial.status,
      published: Boolean(partial.published),
      changed: Boolean(partial.changed),
      pagesChanged: Boolean(partial.pagesChanged ?? partial.changed),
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
      extraOutputs: {
        pages_changed: String(Boolean(record.pagesChanged)),
      },
    })
    return { ok, record }
  }

  if (!enabled) {
    log.log('纯稚听歌记巡检未开启（默认关闭；设置仓库变量 CHUNZHI_MUSIC_WATCH=1 或手动勾选 music_check 启用）。')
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

  const readEnv = baseChildEnv(env)

  // Manual preview mode: strictly --dry-run, never writes disk, never touches Edge.
  if (isPreview) {
    log.log('纯稚听歌记手动预览模式（mode=preview）：仅执行 --dry-run，不落盘、不发布至 Edge。')
    const res = await execNode([MUSIC_CLI, 'fetch', '--dir', newsDir, '--mode', 'scheduled', '--dry-run', '--json'], {
      cwd: REPO_ROOT,
      env: readEnv,
    })
    const parsed = parseJsonStdout(res.stdout)
    const count = Array.isArray(parsed?.createdSnapshots) ? parsed.createdSnapshots.length : 0
    if (!res.ok) {
      log.warn?.(`::warning::听歌记预览抓取出错，保留已有快照：${sanitizeText(res.stderr, 160)}`)
    }
    return finish(
      {
        status: 'dry-run',
        published: false,
        changed: false,
        pagesChanged: false,
        count,
        details: {
          mode: 'preview',
          fetchOk: res.ok,
          results: parsed?.results || null,
          wouldChange: parsed?.changed || [],
          warning: res.ok ? null : sanitizeText(res.stderr, 200),
        },
      },
      { ok: true, persistMeta: false, markSuccess: false },
    )
  }

  // Unconfigured Edge/R2: explicitly warn and degrade to --dry-run without faking persistence.
  if (!rawEdgeUrl || !publishToken) {
    log.warn?.(
      '::warning::未配置 CHUNZHI_EDGE_URL 或 CHUNZHI_PUBLISH_TOKEN：本工作流无 Git 写权限、不会自动提交仓库，听歌记巡检降级为 --dry-run 预演，不会持久化。',
    )
    const res = await execNode([MUSIC_CLI, 'fetch', '--dir', newsDir, '--mode', 'scheduled', '--dry-run', '--json'], {
      cwd: REPO_ROOT,
      env: readEnv,
    })
    const parsed = parseJsonStdout(res.stdout)
    const count = Array.isArray(parsed?.createdSnapshots) ? parsed.createdSnapshots.length : 0
    return finish(
      {
        status: 'degraded',
        published: false,
        changed: false,
        pagesChanged: false,
        count,
        details: {
          reason: 'missing-edge-config',
          fetchOk: res.ok,
          results: parsed?.results || null,
          wouldChange: parsed?.changed || [],
          warning: res.ok ? null : sanitizeText(res.stderr, 200),
        },
      },
      { ok: true, persistMeta: true, markSuccess: false },
    )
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

  const workRoot = await mkdtemp(join(tempRoot, 'chunzhi-music-job-'))
  const stageDir = join(workRoot, 'stage')
  const lockFile = join(workRoot, 'music-locks.json')

  try {
    await mkdir(stageDir, { recursive: true })
    await copyMusicStore(newsDir, stageDir)

    // Step 1: Strict remote sync + read-time R2 ETag lock capture into isolated stageDir.
    const syncRes = await execNode(
      [MUSIC_CLI, 'sync-remote', '--dir', stageDir, '--url', edgeUrl, '--lock-out', lockFile, '--strict', '--json'],
      { cwd: REPO_ROOT, env: { ...readEnv, CHUNZHI_EDGE_URL: edgeUrl } },
    )
    const syncSummary = parseJsonStdout(syncRes.stdout)
    if (!syncRes.ok || !existsSync(lockFile)) {
      const reason = syncSummary?.reason || syncRes.stderr || '远端音乐同步或版本锁未就绪，禁止覆写 R2'
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: 0,
          error: `远端音乐同步失败: ${sanitizeText(reason, 240)}`,
          details: { phase: 'sync-remote', action: syncSummary?.action || 'error' },
        },
        { ok: false, markSuccess: false },
      )
    }

    // Step 2: Fetch public playlist observations into isolated stageDir.
    const fetchRes = await execNode(
      [MUSIC_CLI, 'fetch', '--dir', stageDir, '--mode', 'scheduled', '--write', '--json'],
      { cwd: REPO_ROOT, env: readEnv },
    )
    const fetchSummary = parseJsonStdout(fetchRes.stdout)
    if (!fetchRes.ok || !fetchSummary) {
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: 0,
          error: `听歌记巡检抓取失败: ${sanitizeText(fetchRes.stderr || '未产出有效 JSON 摘要', 240)}`,
          details: { phase: 'fetch' },
        },
        { ok: false, markSuccess: false },
      )
    }

    const resultValues = Object.values(fetchSummary.results || {})
    if (resultValues.length > 0 && resultValues.every((v) => v === 'error')) {
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: 0,
          error: '全部歌单公开页抓取返回 error，已丢弃临时草稿并保留上一有效版本',
          details: { phase: 'fetch', results: fetchSummary.results },
        },
        { ok: false, markSuccess: false },
      )
    }

    // Step 3: Strictly validate isolated stageDir before touching Edge.
    const valRes = await execNode([MUSIC_CLI, 'validate', '--dir', stageDir, '--no-compat'], {
      cwd: REPO_ROOT,
      env: readEnv,
    })
    if (!valRes.ok) {
      return finish(
        {
          status: 'failed',
          published: false,
          changed: false,
          count: 0,
          error: `听歌记临时副本校验失败: ${sanitizeText(valRes.stderr || valRes.stdout, 240)}`,
          details: { phase: 'validate', results: fetchSummary.results },
        },
        { ok: false, markSuccess: false },
      )
    }

    // Step 4: Atomic Edge publish bound to read-time R2 ETag lock (--lock-file).
    const pubRes = await execNode(
      [PUBLISH_EDGE, '--dir', stageDir, '--lock-file', lockFile, 'music-index.json', 'music-notes.json'],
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
          count: 0,
          error: `听歌记边缘发布失败（可能遇网络波动或 R2 并发版本冲突）: ${sanitizeText(pubRes.stderr || pubRes.stdout, 240)}`,
          details: { phase: 'publish-edge', results: fetchSummary.results },
        },
        { ok: false, markSuccess: false },
      )
    }

    // Step 5: Promote staged artifacts ONLY AFTER Edge publish succeeded (when explicitly requested).
    if (promote) {
      await promoteMusicStore(stageDir, newsDir)
    }

    const createdCount = Array.isArray(fetchSummary.createdSnapshots) ? fetchSummary.createdSnapshots.length : 0
    const changedList = Array.isArray(fetchSummary.changed) ? fetchSummary.changed : []
    const updatedMonths = Array.isArray(fetchSummary.updatedMonths) ? fetchSummary.updatedMonths : []
    const degradedReasons = fetchSummary.degradedReasons || {}
    const substantiveChanged = changedList.length > 0 || createdCount > 0
    const pagesChanged = substantiveChanged || updatedMonths.length > 0
    const published = Number(pubSummary.uploadedCount || 0) > 0
    const hasDegraded =
      Object.keys(degradedReasons).length > 0 ||
      resultValues.some((v) => v === 'limited' || v === 'error')
    const status = substantiveChanged ? 'changed' : hasDegraded ? 'degraded' : 'unchanged'
    const anyHealthy = resultValues.some((v) => v === 'ok' || v === 'unchanged')

    log.log(
      `[collect-music] status=${status} published=${published} changed=${substantiveChanged} created=${createdCount} uploaded=${pubSummary.uploadedCount} skipped=${pubSummary.skippedCount}`,
    )

    return finish(
      {
        status,
        published,
        changed: substantiveChanged,
        pagesChanged,
        count: createdCount,
        details: {
          syncAction: syncSummary?.action || 'ok',
          results: fetchSummary.results || {},
          changedPlaylists: changedList,
          createdSnapshots: fetchSummary.createdSnapshots || [],
          updatedMonths,
          degradedReasons,
          edgeTotal: pubSummary.total,
          uploadedCount: pubSummary.uploadedCount,
          skippedCount: pubSummary.skippedCount,
        },
      },
      { ok: true, markSuccess: anyHealthy || substantiveChanged },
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
    console.log('用法: node scripts/jobs/collect-music.mjs [--news-dir <dir>] [--dry-run] [--promote] [--report <file>] [--meta <file>]')
    return
  }
  const res = await runMusicCollect({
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
    console.error('[collect-music] fatal:', sanitizeText(err))
    process.exitCode = 1
  })
}

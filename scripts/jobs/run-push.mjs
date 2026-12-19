#!/usr/bin/env node
// Structured orchestrator for 09:17 BJT Daily/Weekly Digest Push (春至小报).
// Preserves original 09:17 BJT schedule, preview behavior, and 试收一条 confirmation guard,
// while adding published-only Edge sync, cache-backed dedupe state, and structured reporting.

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { editionText } from '../../news/bot-text.js'
import { dispatch } from '../../news/dispatch.mjs'
import {
  DEFAULT_NEWS_DIR,
  copyPublishedNewsBaseline,
  emitJobArtifacts,
  formatBjtIso,
  sanitizeText,
  saveTelemetry,
  syncPublishedFromEdge,
} from './common.mjs'

const PUSH_FILES = ['feed.json', 'issues.json']

export async function runPushJob({
  env = process.env,
  newsDir = DEFAULT_NEWS_DIR,
  stateDir = env.CHUNZHI_PUSH_STATE_DIR || '/tmp/chunzhi-push-state',
  reportPath = env.CHUNZHI_JOB_REPORT_PATH || '',
  metaPath = env.CHUNZHI_JOB_META_PATH || '',
  summaryPath = env.GITHUB_STEP_SUMMARY || '',
  githubOutputPath = env.GITHUB_OUTPUT || '',
  tempRoot = env.RUNNER_TEMP || tmpdir(),
  request = fetch,
  dispatchFn = dispatch,
  now = () => Date.now(),
  log = console,
} = {}) {
  const startMs = now()
  const startedAt = formatBjtIso(startMs)
  const isPreview = env.GITHUB_EVENT_NAME === 'workflow_dispatch' && (!env.TEST_CHANNEL || env.TEST_CHANNEL === 'preview')

  const finish = async (partial, { ok = true, persistMeta = !isPreview, markSuccess } = {}) => {
    const endMs = now()
    const baseRecord = {
      schema: 1,
      job: 'push-digest',
      title: '春至小报（09:17 日报/周报）',
      source: 'digest',
      startedAt,
      finishedAt: formatBjtIso(endMs),
      durationMs: Math.max(0, endMs - startMs),
      status: partial.status,
      published: false,
      changed: Boolean(partial.sentCount > 0),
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
        sent_count: String(partial.sentCount || 0),
        skipped_count: String(partial.skippedCount || 0),
        failed_count: String(partial.failedCount || 0),
      },
    })
    return { ok, record, results: partial.results || [] }
  }

  const workDir = await mkdtemp(join(tempRoot, 'chunzhi-push-data-'))
  try {
    await copyPublishedNewsBaseline(newsDir, workDir, PUSH_FILES)
    let syncSummary = { synced: [], skipped: [], errors: [] }
    if (String(env.CHUNZHI_EDGE_URL || '').trim()) {
      try {
        syncSummary = await syncPublishedFromEdge({
          targetDir: workDir,
          edgeUrl: env.CHUNZHI_EDGE_URL,
          files: PUSH_FILES,
          request,
          strict: false,
        })
      } catch (err) {
        syncSummary.errors.push({ name: 'edge', reason: sanitizeText(err, 140) })
      }
    }

    if (isPreview) {
      const list = JSON.parse(await readFile(join(workDir, 'issues.json'), 'utf8'))
      const previewed = []
      for (const k of ['daily', 'weekly']) {
        if (list[k]?.length) {
          log.log(editionText(list[k][0], 'douyin'))
          previewed.push(k)
        }
      }
      return finish(
        {
          status: 'dry-run',
          count: previewed.length,
          details: { previewed, sync: syncSummary },
        },
        { ok: true, persistMeta: false, markSuccess: false },
      )
    }

    let results
    try {
      results = await dispatchFn(env, {
        now: startMs,
        request,
        file: join(workDir, 'feed.json'),
        stateDir,
      })
    } catch (err) {
      return finish(
        {
          status: 'failed',
          count: 0,
          error: sanitizeText(err, 200),
          details: { sync: syncSummary },
        },
        { ok: false, markSuccess: false },
      )
    }

    for (const r of results) {
      const message = {
        sent: '平台已确认请求。',
        queued: '推送加已受理，请在后台核对投递结果。',
        skipped: r.reason,
        failed: '未确认。请先核对收件情况、来源时间和配置。',
      }[r.status]
      log.log(r.target, message)
    }
    if (!results.length) log.log('本次没有到期的推送。')

    const sentCount = results.filter((r) => r.status === 'sent' || r.status === 'queued').length
    const skippedCount = results.filter((r) => r.status === 'skipped').length
    const failedCount = results.filter((r) => r.status === 'failed').length

    if (failedCount > 0) {
      return finish(
        {
          status: 'failed',
          count: sentCount,
          sentCount,
          skippedCount,
          failedCount,
          results,
          error: `${failedCount} 个渠道投递失败`,
          details: { results, sync: syncSummary },
        },
        { ok: false, markSuccess: false },
      )
    }

    return finish(
      {
        status: !results.length ? 'skipped' : sentCount > 0 ? 'ok' : 'unchanged',
        count: sentCount,
        sentCount,
        skippedCount,
        failedCount: 0,
        results,
        details: { results, sync: syncSummary },
      },
      { ok: true, markSuccess: results.length > 0 },
    )
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'news-dir': { type: 'string', default: DEFAULT_NEWS_DIR },
      'state-dir': { type: 'string', default: process.env.CHUNZHI_PUSH_STATE_DIR || '/tmp/chunzhi-push-state' },
      report: { type: 'string', default: process.env.CHUNZHI_JOB_REPORT_PATH || '' },
      meta: { type: 'string', default: process.env.CHUNZHI_JOB_META_PATH || '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log('用法: node scripts/jobs/run-push.mjs [--news-dir <dir>] [--state-dir <dir>] [--report <file>] [--meta <file>]')
    return
  }
  const res = await runPushJob({
    newsDir: resolve(values['news-dir']),
    stateDir: values['state-dir'],
    reportPath: values.report,
    metaPath: values.meta,
  })
  if (!res.ok) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[push-digest] fatal:', sanitizeText(err))
    process.exitCode = 1
  })
}

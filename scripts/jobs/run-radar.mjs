#!/usr/bin/env node
// Decoupled Radar & Evening Digest Notification Orchestrator (重大节点雷达与 22:30 晚报编排器).
// Strictly separated from data collection:
//   - NEVER runs music fetch, weibo collection, or Edge publish.
//   - Reads ONLY published data (committed main baseline + verified R2 overlays).
//   - Supports: 22:30 BJT evening primary, 23:00 BJT evening retry/catch-up,
//     hourly :42 BJT alerts retry/catch-up, post-publish workflow_call (alerts only),
//     main push (alerts only), and manual workflow_dispatch (preview dry-run / 试收一条).

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { bj, dataBase, day } from '../../news/core.js'
import { validateMusicIndex } from '../../news/music-core.js'
import { radarRoutes } from '../../news/dispatch.mjs'
import { notify } from '../../news/notify.mjs'
import { syncRemoteStore } from '../../news/music-cli.mjs'
import {
  DEFAULT_JOBS_CONFIG_PATH,
  DEFAULT_NEWS_DIR,
  copyMusicStore,
  copyPublishedNewsBaseline,
  emitJobArtifacts,
  formatBjtIso,
  loadJobsConfig,
  normalizeEdgeUrl,
  sanitizeText,
  saveTelemetry,
  syncPublishedFromEdge,
  writeAtomic,
} from './common.mjs'

const COMPANION_FILES = [
  'feed.json',
  'events.json',
  'archive.json',
  'sources.json',
  'site-config.json',
  'weibo-sample.json',
]

export function resolveRadarPlan(env, { nowMs, jobsConfig }) {
  const ref = String(env.GITHUB_REF || '')
  const attempt = String(env.GITHUB_RUN_ATTEMPT || '')
  const event = String(env.GITHUB_EVENT_NAME || '')
  const triggerSource = String(env.RADAR_TRIGGER_SOURCE || '').trim()

  if (ref !== 'refs/heads/main' || attempt !== '1') {
    return { kind: 'noop', reason: '非 main 分支或非首次运行尝试，跳过投递。', modes: [] }
  }

  // Case 1: Reusable workflow_call triggered after verified collection publish (+ Pages projection).
  if (triggerSource === 'post-publish') {
    const callMode = String(env.RADAR_CALL_MODE || 'alerts').trim()
    if (callMode !== 'alerts') {
      throw new Error('post-publish 联动仅允许 alerts 模式，禁止提前触发晚报。')
    }
    return {
      kind: 'routes',
      trigger: 'post-publish',
      allowEvening: false,
      allowAlerts: true,
      eveningDate: null,
    }
  }

  // Case 2: Direct manual workflow_dispatch.
  if (event === 'workflow_dispatch') {
    const target = String(env.RADAR_TARGET || 'preview').trim()
    const reqMode = String(env.RADAR_MODE || 'preview').trim()
    if (!target || target === 'preview' || !reqMode || reqMode === 'preview') {
      return { kind: 'preview', trigger: 'workflow_dispatch', modes: ['evening', 'alerts'] }
    }
    if (env.RADAR_CONFIRM !== '试收一条') {
      throw new Error('手动推送需要输入「试收一条」确认。')
    }
    const modes = reqMode === 'both' ? ['alerts', 'evening'] : [reqMode]
    if (modes.some((m) => !['alerts', 'evening'].includes(m))) {
      throw new Error('无效的手动雷达模式，仅支持 preview、evening、alerts 或 both。')
    }
    return { kind: 'manual', trigger: 'workflow_dispatch', target, modes }
  }

  // Case 3: Push to main (preserve existing push alerts-only behavior).
  if (event === 'push') {
    return {
      kind: 'routes',
      trigger: 'push',
      allowEvening: false,
      allowAlerts: true,
      eveningDate: null,
    }
  }

  // Case 4: Scheduled runs (22:30 BJT primary, 23:00 BJT evening retry, :42 BJT alerts retry).
  if (event === 'schedule') {
    const sched = String(env.GITHUB_EVENT_SCHEDULE || '').trim()
    const eveningCrons = new Set(
      [
        jobsConfig?.schedules?.eveningPrimary?.cron || '30 14 * * *',
        jobsConfig?.schedules?.eveningRetry?.cron || '0 15 * * *',
      ].filter(Boolean),
    )
    const bjTime = bj(nowMs).slice(11, 16)
    const isEveningSlot = sched ? eveningCrons.has(sched) : bjTime >= '22:25' && bjTime <= '23:30'
    // Guard against delayed 22:30/23:00 BJT cron crossing Beijing midnight.
    const eveningDate = bjTime < '04:00' ? day(nowMs - 6 * 3600000) : day(nowMs)
    return {
      kind: 'routes',
      trigger: sched === (jobsConfig?.schedules?.eveningRetry?.cron || '0 15 * * *')
        ? 'schedule-evening-retry'
        : isEveningSlot
          ? 'schedule-evening'
          : 'schedule-alerts-retry',
      allowEvening: isEveningSlot,
      allowAlerts: true,
      eveningDate,
    }
  }

  return { kind: 'noop', reason: `未支持的触发事件: ${event || '(empty)'}`, modes: [] }
}

export async function preparePublishedRadarBundle({
  newsDir = DEFAULT_NEWS_DIR,
  edgeUrl = '',
  tempRoot = tmpdir(),
  request = fetch,
  syncMusic = syncRemoteStore,
  usePagesMusic = false,
} = {}) {
  const workDir = await mkdtemp(join(tempRoot, 'chunzhi-radar-data-'))
  await copyPublishedNewsBaseline(newsDir, workDir, COMPANION_FILES)
  if (!usePagesMusic) await copyMusicStore(newsDir, workDir)

  const syncReport = {
    edgeConfigured: Boolean(String(edgeUrl || '').trim()),
    synced: [],
    skipped: [],
    errors: [],
    musicSync: 'local',
  }

  if (syncReport.edgeConfigured) {
    const normalized = normalizeEdgeUrl(edgeUrl)
    const companion = await syncPublishedFromEdge({
      targetDir: workDir,
      edgeUrl: normalized,
      files: COMPANION_FILES,
      request,
      strict: false,
    })
    syncReport.synced = companion.synced
    syncReport.skipped = companion.skipped
    syncReport.errors = companion.errors
  }

  // The generated music link targets Pages. R2 can be ahead after a failed deployment,
  // including when a scheduled retry runs. Only announce what the reader can open.
  if (usePagesMusic) {
    try {
      const res = await request(`${dataBase}music-index.json`, {
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) throw Error(`HTTP ${res.status}`)
      const text = await res.text()
      validateMusicIndex(JSON.parse(text))
      await writeAtomic(join(workDir, 'music-index.json'), text)
      syncReport.musicSync = 'pages'
    } catch (err) {
      syncReport.musicSync = 'skipped:unavailable'
      syncReport.errors.push({ name: 'music-index.json', reason: sanitizeText(err, 140) })
    }
  } else if (syncReport.edgeConfigured) {
    try {
      const mRes = await syncMusic({ newsDir: workDir, edgeUrl: normalizeEdgeUrl(edgeUrl), request })
      syncReport.musicSync = mRes.ok ? mRes.action : `kept-local:${mRes.action || 'error'}`
      if (!mRes.ok) {
        syncReport.errors.push({ name: 'music-store', reason: sanitizeText(mRes.reason || 'sync failed', 140) })
      }
    } catch (err) {
      syncReport.musicSync = 'kept-local:error'
      syncReport.errors.push({ name: 'music-store', reason: sanitizeText(err, 140) })
    }
  }

  return {
    workDir,
    feedFile: join(workDir, 'feed.json'),
    syncReport,
    cleanup: () => rm(workDir, { recursive: true, force: true }),
  }
}

export async function runRadarJob({
  env = process.env,
  newsDir = DEFAULT_NEWS_DIR,
  jobsConfigPath = DEFAULT_JOBS_CONFIG_PATH,
  stateDir = env.CHUNZHI_RADAR_STATE_DIR || '/tmp/chunzhi-radar-state',
  reportPath = env.CHUNZHI_JOB_REPORT_PATH || '',
  metaPath = env.CHUNZHI_JOB_META_PATH || '',
  summaryPath = env.GITHUB_STEP_SUMMARY || '',
  githubOutputPath = env.GITHUB_OUTPUT || '',
  tempRoot = env.RUNNER_TEMP || tmpdir(),
  request = fetch,
  execLark,
  notifyFn = notify,
  syncMusic = syncRemoteStore,
  now = () => Date.now(),
  log = console,
} = {}) {
  const startMs = now()
  const startedAt = formatBjtIso(startMs)
  const jobsConfig = await loadJobsConfig(jobsConfigPath)

  const finish = async (partial, { ok = true, persistMeta = true, markSuccess } = {}) => {
    const endMs = now()
    const baseRecord = {
      schema: 1,
      job: 'radar',
      title: '春至今晚汇总与重大节点雷达',
      source: 'radar',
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
      persist: persistMeta,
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

  let plan
  try {
    plan = resolveRadarPlan(env, { nowMs: startMs, jobsConfig })
  } catch (err) {
    return finish(
      {
        status: 'failed',
        count: 0,
        error: err,
        details: { phase: 'plan' },
      },
      { ok: false, persistMeta: false, markSuccess: false },
    )
  }

  if (plan.kind === 'noop') {
    log.log(`[radar] ${plan.reason}`)
    return finish(
      {
        status: 'skipped',
        count: 0,
        details: { reason: plan.reason },
      },
      { ok: true, persistMeta: false, markSuccess: false },
    )
  }

  const bundle = await preparePublishedRadarBundle({
    newsDir,
    edgeUrl: env.CHUNZHI_EDGE_URL || '',
    usePagesMusic: env.CHUNZHI_RADAR_MUSIC_SOURCE === 'pages',
    tempRoot,
    request,
    syncMusic,
  })

  try {
    const deps = { env, now: startMs, request, execLark }

    // Manual preview: strictly --dry-run, zero sends, zero state writes, zero telemetry writes.
    if (plan.kind === 'preview') {
      const previews = []
      for (const m of plan.modes) {
        const prev = await notifyFn({ mode: m, file: bundle.feedFile, 'dry-run': true }, deps)
        log.log(`[${m}]`, prev.status === 'preview' ? '\n' + prev.text : prev.reason)
        previews.push({
          mode: m,
          status: prev.status,
          count: prev.count || 0,
          reason: prev.reason || null,
        })
      }
      return finish(
        {
          status: 'dry-run',
          count: previews.reduce((acc, p) => acc + (p.count || 0), 0),
          details: {
            trigger: plan.trigger,
            previews,
            sync: bundle.syncReport,
          },
        },
        { ok: true, persistMeta: false, markSuccess: false },
      )
    }

    const deliveryTasks = []
    if (plan.kind === 'manual') {
      for (const mode of plan.modes) {
        deliveryTasks.push({ target: plan.target, mode, date: undefined })
      }
    } else {
      let parsedRoutes
      try {
        parsedRoutes = radarRoutes(env.CHUNZHI_RADAR_ROUTES || '')
      } catch (err) {
        return finish(
          {
            status: 'failed',
            count: 0,
            error: err,
            details: { phase: 'routes', trigger: plan.trigger },
          },
          { ok: false, markSuccess: false },
        )
      }
      for (const [target, modes] of parsedRoutes) {
        for (const mode of modes) {
          if (mode === 'evening' && !plan.allowEvening) continue
          if (mode === 'alerts' && !plan.allowAlerts) continue
          deliveryTasks.push({
            target,
            mode,
            date: mode === 'evening' ? plan.eveningDate : undefined,
          })
        }
      }
    }

    if (!deliveryTasks.length) {
      log.log('本次没有需要发送的雷达或晚间汇总。')
      return finish(
        {
          status: 'skipped',
          count: 0,
          details: {
            trigger: plan.trigger,
            publishedSources: env.RADAR_PUBLISHED_SOURCES || '',
            sync: bundle.syncReport,
          },
        },
        { ok: true, persistMeta: false, markSuccess: false },
      )
    }

    const results = []
    for (const task of deliveryTasks) {
      try {
        const res = await notifyFn(
          {
            target: task.target,
            mode: task.mode,
            ...(task.date ? { date: task.date } : {}),
            send: true,
            file: bundle.feedFile,
            'state-dir': stateDir,
          },
          deps,
        )
        const item = {
          target: task.target,
          mode: task.mode,
          status: res.status,
          reason: res.reason || null,
          count: res.count || 0,
          remaining: res.remaining || 0,
        }
        results.push(item)
        const msg = {
          sent: '平台已确认请求。',
          queued: '推送加已受理，请在后台核对投递结果。',
          skipped: item.reason,
          failed: '未确认。请先核对收件情况与配置。',
        }[item.status]
        log.log(item.target, item.mode, msg)
      } catch (err) {
        const item = {
          target: task.target,
          mode: task.mode,
          status: 'failed',
          reason: sanitizeText(err, 140),
          count: 0,
          remaining: 0,
        }
        results.push(item)
        log.log(item.target, item.mode, '未确认。请先核对收件情况与配置。')
      }
    }

    const sentCount = results.filter((r) => r.status === 'sent' || r.status === 'queued').length
    const skippedCount = results.filter((r) => r.status === 'skipped').length
    const failedCount = results.filter((r) => r.status === 'failed').length
    const totalDeliveredItems = results.reduce((acc, r) => acc + (r.status === 'sent' || r.status === 'queued' ? r.count || 1 : 0), 0)

    if (failedCount > 0) {
      return finish(
        {
          status: 'failed',
          count: totalDeliveredItems,
          sentCount,
          skippedCount,
          failedCount,
          results,
          error: `${failedCount} 个目标投递失败（已成功目标状态已保留，下个定时重试窗口将仅补发失败目标）`,
          details: {
            trigger: plan.trigger,
            publishedSources: env.RADAR_PUBLISHED_SOURCES || '',
            results,
            sync: bundle.syncReport,
          },
        },
        { ok: false, markSuccess: false },
      )
    }

    return finish(
      {
        status: sentCount > 0 ? 'ok' : 'unchanged',
        count: totalDeliveredItems,
        sentCount,
        skippedCount,
        failedCount: 0,
        results,
        details: {
          trigger: plan.trigger,
          publishedSources: env.RADAR_PUBLISHED_SOURCES || '',
          results,
          sync: bundle.syncReport,
        },
      },
      { ok: true, markSuccess: true },
    )
  } finally {
    await bundle.cleanup()
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'news-dir': { type: 'string', default: DEFAULT_NEWS_DIR },
      'state-dir': { type: 'string', default: process.env.CHUNZHI_RADAR_STATE_DIR || '/tmp/chunzhi-radar-state' },
      report: { type: 'string', default: process.env.CHUNZHI_JOB_REPORT_PATH || '' },
      meta: { type: 'string', default: process.env.CHUNZHI_JOB_META_PATH || '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log('用法: node scripts/jobs/run-radar.mjs [--news-dir <dir>] [--state-dir <dir>] [--report <file>] [--meta <file>]')
    return
  }
  const res = await runRadarJob({
    newsDir: resolve(values['news-dir']),
    stateDir: values['state-dir'],
    reportPath: values.report,
    metaPath: values.meta,
  })
  if (!res.ok) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[radar] fatal:', sanitizeText(err))
    process.exitCode = 1
  })
}

#!/usr/bin/env node
// Independent Fixed-Source Due-Plan Prep Task (固定来源到期清单预备任务).
// Invokes existing `node news/round.mjs plan` on published sources.json (never mutating Git or
// fabricating collected status for sources requiring external editorial/manual review).

import { existsSync } from 'node:fs'
import { appendFile, copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  DEFAULT_NEWS_DIR,
  REPO_ROOT,
  defaultExecNode,
  emitJobArtifacts,
  formatBjtIso,
  isFlagEnabled,
  parseJsonStdout,
  sanitizeText,
  saveTelemetry,
  syncPublishedFromEdge,
  writeAtomic,
} from './common.mjs'

const ROUND_CLI = join(REPO_ROOT, 'news/round.mjs')

export function resolveSourcesPlanEnabled(env = {}) {
  const event = String(env.GITHUB_EVENT_NAME || '')
  if (event === 'schedule') return isFlagEnabled(env.CHUNZHI_SOURCES_PLAN)
  if (event === 'workflow_dispatch') return isFlagEnabled(env.INPUT_SOURCES_PLAN)
  return true
}

export async function runSourcesPlan({
  env = process.env,
  newsDir = DEFAULT_NEWS_DIR,
  manifestPath = env.CHUNZHI_SOURCES_MANIFEST_PATH || '',
  reportPath = env.CHUNZHI_JOB_REPORT_PATH || '',
  metaPath = env.CHUNZHI_JOB_META_PATH || '',
  summaryPath = env.GITHUB_STEP_SUMMARY || '',
  githubOutputPath = env.GITHUB_OUTPUT || '',
  tempRoot = env.RUNNER_TEMP || tmpdir(),
  request = fetch,
  execNode = defaultExecNode,
  now = () => Date.now(),
  log = console,
} = {}) {
  const startMs = now()
  const startedAt = formatBjtIso(startMs)
  const event = String(env.GITHUB_EVENT_NAME || '')
  const mode = String(env.INPUT_MODE || env.COLLECT_MODE || '')
  const isPreview = event === 'workflow_dispatch' && mode === 'preview'
  const enabled = resolveSourcesPlanEnabled(env)
  const rawEdgeUrl = String(env.CHUNZHI_EDGE_URL || '').trim()

  const finish = async (partial, { ok = true, persistMeta = !isPreview, markSuccess } = {}) => {
    const endMs = now()
    const baseRecord = {
      schema: 1,
      job: 'plan-sources',
      title: '固定来源到期清单预备（只读计划，不伪造采集）',
      source: 'sources',
      startedAt,
      finishedAt: formatBjtIso(endMs),
      durationMs: Math.max(0, endMs - startMs),
      status: partial.status,
      published: false,
      changed: false,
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
        due_count: String(record.count),
        due_ids: (partial.details?.dueIds || []).join(','),
      },
    })
    return { ok, record, manifest: partial.manifest || null }
  }

  if (!enabled) {
    log.log('固定来源到期清单预备任务未开启（默认关闭；设置仓库变量 CHUNZHI_SOURCES_PLAN=1 或手动勾选 sources_plan 启用）。')
    return finish(
      {
        status: 'skipped',
        count: 0,
        details: { reason: 'plan-disabled' },
      },
      { ok: true, persistMeta: false, markSuccess: false },
    )
  }

  const workRoot = await mkdtemp(join(tempRoot, 'chunzhi-sources-plan-'))
  try {
    const srcSources = join(newsDir, 'sources.json')
    if (!existsSync(srcSources)) {
      return finish(
        {
          status: 'failed',
          count: 0,
          error: '缺少 news/sources.json，无法生成到期清单',
          details: { phase: 'prepare' },
        },
        { ok: false, markSuccess: false },
      )
    }
    await copyFile(srcSources, join(workRoot, 'sources.json'))

    // Optional read-only overlay of published R2 sources.json (never mutates repository files).
    let edgeSynced = false
    let edgeWarning = null
    if (rawEdgeUrl) {
      try {
        const sync = await syncPublishedFromEdge({
          targetDir: workRoot,
          edgeUrl: rawEdgeUrl,
          files: ['sources.json'],
          request,
          strict: false,
        })
        edgeSynced = sync.synced.includes('sources.json')
        if (sync.errors.length) {
          edgeWarning = sync.errors.map((e) => `${e.name}: ${e.reason}`).join('; ')
        }
      } catch (err) {
        edgeWarning = sanitizeText(err, 160)
      }
    }

    const res = await execNode([ROUND_CLI, 'plan'], { cwd: workRoot, env })
    const dueRaw = parseJsonStdout(res.stdout)
    if (!res.ok || !Array.isArray(dueRaw)) {
      return finish(
        {
          status: 'failed',
          count: 0,
          error: `运行 news/round.mjs plan 失败: ${sanitizeText(res.stderr || res.stdout, 240)}`,
          details: { phase: 'plan' },
        },
        { ok: false, markSuccess: false },
      )
    }

    const generatedAt = formatBjtIso(now())
    const due = dueRaw.map((entry) => ({
      id: entry.id,
      name: entry.name,
      owner: entry.owner,
      group: entry.group,
      kind: entry.kind,
      url: entry.url,
      reader: entry.reader || null,
      lastMark: entry.mark || null,
      requiresEditorialReview: true,
      collected: false,
    }))
    const manifest = {
      schema: 1,
      generatedAt,
      source: 'sources',
      collected: false,
      editorialReviewRequired: true,
      writesGit: false,
      edgeSynced,
      note: '仅基于公开固定来源台账产出到期巡检清单；需人工或受控公开阅读工具逐条核实，本任务绝不伪造已采集状态或改写 sources.json。',
      dueCount: due.length,
      due,
    }

    if (manifestPath) {
      await writeAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
    }

    const result = await finish(
      {
        status: 'ok',
        count: due.length,
        manifest,
        details: {
          dueIds: due.map((d) => d.id),
          collected: false,
          editorialReviewRequired: true,
          edgeSynced,
          warning: edgeWarning,
        },
      },
      { ok: true, markSuccess: true },
    )

    if (summaryPath && due.length) {
      const esc = (v) => String(v ?? '-').replace(/\|/g, '\\|').replace(/\n/g, ' ')
      const rows = due
        .map((d) => `| \`${esc(d.id)}\` | ${esc(d.name)} | ${esc(d.group)} | \`${esc(d.kind)}\` | 待人工核实（未采集） |`)
        .join('\n')
      await mkdir(dirname(resolve(summaryPath)), { recursive: true })
      await appendFile(
        resolve(summaryPath),
        ['#### 待人工核实到期来源清单', '', '| ID | 名称 | 分组 | 类型 | 状态 |', '| --- | --- | --- | --- | --- |', rows, ''].join('\n') + '\n',
        'utf8',
      )
    }

    log.log(`[plan-sources] dueCount=${due.length} dueIds=${due.map((d) => d.id).join(',') || 'none'} (collected=false)`)
    return result
  } finally {
    await rm(workRoot, { recursive: true, force: true })
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'news-dir': { type: 'string', default: DEFAULT_NEWS_DIR },
      manifest: { type: 'string', default: process.env.CHUNZHI_SOURCES_MANIFEST_PATH || '' },
      report: { type: 'string', default: process.env.CHUNZHI_JOB_REPORT_PATH || '' },
      meta: { type: 'string', default: process.env.CHUNZHI_JOB_META_PATH || '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log('用法: node scripts/jobs/plan-sources.mjs [--news-dir <dir>] [--manifest <file>] [--report <file>] [--meta <file>]')
    return
  }
  const res = await runSourcesPlan({
    newsDir: resolve(values['news-dir']),
    manifestPath: values.manifest,
    reportPath: values.report,
    metaPath: values.meta,
  })
  if (!res.ok) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[plan-sources] fatal:', sanitizeText(err))
    process.exitCode = 1
  })
}

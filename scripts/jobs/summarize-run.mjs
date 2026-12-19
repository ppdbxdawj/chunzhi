#!/usr/bin/env node
// Aggregates structured per-job statuses from chunzhi-collect.yml into one Beijing-time summary table.

import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { formatBjtIso, sanitizeText, writeAtomic } from './common.mjs'

export function buildCollectSummary(env = process.env, { nowMs = Date.now() } = {}) {
  const rows = [
    {
      job: 'collect-music',
      source: 'music',
      jobResult: env.MUSIC_RESULT || 'skipped',
      status: env.MUSIC_STATUS || env.MUSIC_RESULT || 'skipped',
      published: env.MUSIC_PUBLISHED === 'true',
      changed: env.MUSIC_CHANGED === 'true',
      count: Number(env.MUSIC_COUNT || 0),
      durationMs: Number(env.MUSIC_DURATION_MS || 0),
      lastSuccessAt: env.MUSIC_LAST_SUCCESS_AT || '',
      error: env.MUSIC_ERROR || '',
    },
    {
      job: 'collect-weibo',
      source: 'weibo',
      jobResult: env.WEIBO_RESULT || 'skipped',
      status: env.WEIBO_STATUS || env.WEIBO_RESULT || 'skipped',
      published: env.WEIBO_PUBLISHED === 'true',
      changed: env.WEIBO_CHANGED === 'true',
      count: Number(env.WEIBO_COUNT || 0),
      durationMs: Number(env.WEIBO_DURATION_MS || 0),
      lastSuccessAt: env.WEIBO_LAST_SUCCESS_AT || '',
      error: env.WEIBO_ERROR || '',
    },
    {
      job: 'plan-sources',
      source: 'sources',
      jobResult: env.SOURCES_RESULT || 'skipped',
      status: env.SOURCES_STATUS || env.SOURCES_RESULT || 'skipped',
      published: false,
      changed: false,
      count: Number(env.SOURCES_COUNT || 0),
      durationMs: Number(env.SOURCES_DURATION_MS || 0),
      lastSuccessAt: env.SOURCES_LAST_SUCCESS_AT || '',
      error: env.SOURCES_ERROR || '',
    },
    {
      job: 'project-pages',
      source: 'pages',
      jobResult: env.PAGES_RESULT || 'skipped',
      status: env.PAGES_RESULT || 'skipped',
      published: env.PAGES_RESULT === 'success',
      changed: env.PAGES_RESULT === 'success',
      count: 0,
      durationMs: 0,
      lastSuccessAt: '',
      error: env.PAGES_RESULT === 'failure' ? 'Pages 投影失败，已阻断后续新版本重大提醒' : '',
    },
    {
      job: 'post-publish-alerts',
      source: 'radar',
      jobResult: env.ALERTS_RESULT || 'skipped',
      status: env.ALERTS_RESULT || 'skipped',
      published: false,
      changed: env.ALERTS_RESULT === 'success',
      count: 0,
      durationMs: 0,
      lastSuccessAt: '',
      error: env.ALERTS_RESULT === 'failure' ? '部分或全部渠道提醒失败，等待定时重试窗口补发' : '',
    },
  ]

  const generatedAt = formatBjtIso(nowMs)
  const esc = (v) => sanitizeText(v ?? '-', 180).replace(/\|/g, '\\|')
  const markdown = [
    '## 春至每小时采集编排总览（北京时间）',
    '',
    `生成时间：\`${generatedAt}\``,
    '',
    '| 任务 | 来源 | Job 结果 | 状态 | 已发布 | 变动 | 条数 | 耗时 (ms) | 最近成功 (BJT) | 备注/错误 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| \`${r.job}\` | \`${r.source}\` | \`${esc(r.jobResult)}\` | \`${esc(r.status)}\` | \`${r.published}\` | \`${r.changed}\` | ${Number.isFinite(r.count) ? r.count : 0} | ${Number.isFinite(r.durationMs) ? r.durationMs : 0} | ${esc(r.lastSuccessAt || '-')} | ${esc(r.error || '-')} |`,
    ),
    '',
  ].join('\n')

  return { schema: 1, generatedAt, rows, markdown }
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('用法: node scripts/jobs/summarize-run.mjs (从环境变量读取 MUSIC_*/WEIBO_*/SOURCES_*/PAGES_*/ALERTS_* 并输出汇总)')
    return
  }
  const out = buildCollectSummary(process.env)
  if (process.env.CHUNZHI_JOB_REPORT_PATH) {
    await writeAtomic(process.env.CHUNZHI_JOB_REPORT_PATH, JSON.stringify({ schema: out.schema, generatedAt: out.generatedAt, rows: out.rows }, null, 2) + '\n')
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const p = resolve(process.env.GITHUB_STEP_SUMMARY)
    await mkdir(dirname(p), { recursive: true })
    await appendFile(p, out.markdown + '\n', 'utf8')
  }
  console.log(out.markdown)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[summarize-run] fatal:', sanitizeText(err))
    process.exitCode = 1
  })
}

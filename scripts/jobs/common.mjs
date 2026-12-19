// Zero-dependency Node 22 shared orchestration utilities for decoupled Chunzhi scheduled jobs.
// Handles Beijing Time formatting, secret redaction, controlled telemetry persistence,
// strict published-only Edge snapshot syncing, and GitHub Actions outputs/summaries.

import { execFile as execFileCb } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, copyFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { validateArtifact } from '../../news/edge/worker.mjs'
import { loadMusicStore, persistResult } from '../../news/music-cli.mjs'

const execFileAsync = promisify(execFileCb)

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const DEFAULT_NEWS_DIR = join(REPO_ROOT, 'news')
export const DEFAULT_JOBS_CONFIG_PATH = join(REPO_ROOT, 'config/jobs.json')

const HOUR_MS = 3600000

export function formatBjtIso(ms = Date.now()) {
  const n = +new Date(ms)
  return new Date(n + 8 * HOUR_MS).toISOString().slice(0, 19) + '+08:00'
}

export function isFlagEnabled(value) {
  if (value === true || value === 1) return true
  if (typeof value !== 'string') return false
  const norm = value.trim().toLowerCase()
  return norm === '1' || norm === 'true'
}

export function sha256Hex(text) {
  return createHash('sha256').update(Buffer.from(String(text), 'utf8')).digest('hex')
}

export function sanitizeText(value, maxLen = 400) {
  const raw = value instanceof Error ? value.message : String(value ?? '')
  const redacted = raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|secret|key|password|authorization)\s*[=:]\s*[^\s&"',;)]+/gi, '$1=[REDACTED]')
    .replace(/\/hook\/[A-Za-z0-9_-]{6,}/gi, '/hook/[REDACTED]')
    .replace(/\/bot\d+:[A-Za-z0-9_-]+/gi, '/bot[REDACTED]')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return redacted.length > maxLen ? redacted.slice(0, maxLen - 1) + '…' : redacted
}

export async function writeAtomic(filePath, content) {
  const abs = resolve(filePath)
  await mkdir(dirname(abs), { recursive: true })
  const tmp = `${abs}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, abs)
}

export async function loadJobsConfig(configPath = DEFAULT_JOBS_CONFIG_PATH) {
  const raw = await readFile(resolve(configPath), 'utf8')
  const doc = JSON.parse(raw)
  if (
    !doc ||
    doc.schema !== 1 ||
    doc.timezone !== 'Asia/Shanghai' ||
    !doc.schedules ||
    typeof doc.schedules !== 'object' ||
    !doc.jobs ||
    typeof doc.jobs !== 'object'
  ) {
    throw new Error('config/jobs.json 格式校验失败')
  }
  return doc
}

export function normalizeEdgeUrl(raw) {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return ''
  let u
  try {
    u = new URL(trimmed)
  } catch {
    throw new Error('CHUNZHI_EDGE_URL 格式无效')
  }
  const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
  if ((u.protocol !== 'https:' && !isLocal) || u.username || u.password || u.search || u.hash) {
    throw new Error('CHUNZHI_EDGE_URL 必须为不含凭据、查询串与锚点的 HTTPS 地址')
  }
  return u.href.replace(/\/+$/, '')
}

export async function defaultExecNode(args, { cwd = REPO_ROOT, env = process.env, timeoutMs = 60000 } = {}) {
  try {
    const res = await execFileAsync(process.execPath, args, {
      cwd,
      env,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    })
    return { ok: true, exitCode: 0, stdout: res.stdout || '', stderr: res.stderr || '' }
  } catch (err) {
    return {
      ok: false,
      exitCode: typeof err?.code === 'number' ? err.code : 1,
      stdout: err?.stdout || '',
      stderr: err?.stderr || err?.message || '子进程执行失败',
    }
  }
}

export function parseJsonStdout(stdout) {
  const trimmed = String(stdout || '').trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    // Fallback: parse trailing JSON object/array if preceding diagnostic lines were printed.
    const objIdx = trimmed.lastIndexOf('\n{')
    if (objIdx >= 0) {
      try {
        return JSON.parse(trimmed.slice(objIdx + 1))
      } catch {}
    }
    const arrIdx = trimmed.lastIndexOf('\n[')
    if (arrIdx >= 0) {
      try {
        return JSON.parse(trimmed.slice(arrIdx + 1))
      } catch {}
    }
    return null
  }
}

export async function copyMusicStore(fromDir, toDir) {
  await mkdir(join(toDir, 'music-snapshots'), { recursive: true })
  for (const name of ['music-index.json', 'music-notes.json', 'music.xml']) {
    const src = join(fromDir, name)
    if (existsSync(src)) {
      await copyFile(src, join(toDir, name))
    }
  }
  const snapDir = join(fromDir, 'music-snapshots')
  if (existsSync(snapDir)) {
    const files = (await readdir(snapDir)).filter((f) => /^20\d\d-\d\d\.json$/.test(f)).sort()
    for (const f of files) {
      await copyFile(join(snapDir, f), join(toDir, 'music-snapshots', f))
    }
  }
}

export async function promoteMusicStore(stageDir, targetDir) {
  const { paths } = await loadMusicStore(targetDir)
  const { index, notes, archives } = await loadMusicStore(stageDir)
  await persistResult(paths, { index, archives, updatedMonths: Object.keys(archives) }, notes, {
    writeNotes: true, writeCompat: existsSync(paths.compatPath),
  })
}

export async function copyPublishedNewsBaseline(fromDir, toDir, files) {
  await mkdir(toDir, { recursive: true })
  for (const name of files) {
    const src = join(fromDir, name)
    if (existsSync(src)) {
      await copyFile(src, join(toDir, name))
    }
  }
}

/**
 * Pull strictly published R2 artifacts (`x-chunzhi-layer === 'r2'`) and validate before writing.
 * Never overwrites target files with upstream fallbacks, 404s, 5xx responses, or invalid JSON.
 */
export async function syncPublishedFromEdge({
  targetDir,
  edgeUrl,
  files,
  request = fetch,
  timeoutMs = 8000,
  strict = false,
} = {}) {
  const base = normalizeEdgeUrl(edgeUrl)
  const synced = []
  const unchanged = []
  const skipped = []
  const errors = []
  const locks = {}

  if (!base) {
    return { ok: true, synced, unchanged, skipped: files.map((name) => ({ name, reason: 'no-edge-url' })), errors, locks }
  }

  for (const name of files) {
    const url = `${base}/news/${name}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await request(url, {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache', Accept: 'application/json' },
        redirect: 'error',
        signal: controller.signal,
      })
      const layer = res.headers?.get?.('x-chunzhi-layer') || ''
      if (res.status === 404) {
        locks[name] = { layer: 'none', etag: 'none', sha256: '' }
        skipped.push({ name, reason: 'not-found' })
        continue
      }
      if (!res.ok) {
        errors.push({ name, reason: `HTTP ${res.status}` })
        continue
      }
      if (layer !== 'r2') {
        locks[name] = { layer: 'none', etag: 'none', sha256: '' }
        skipped.push({ name, reason: `layer=${layer || 'none'}` })
        continue
      }
      const text = await res.text()
      validateArtifact(name, text)
      const sha256 = res.headers?.get?.('x-chunzhi-sha256') || sha256Hex(text)
      const etag = res.headers?.get?.('etag') || ''
      locks[name] = etag ? { layer: 'r2', etag, sha256 } : { layer: 'none', etag: 'none', sha256: '' }
      const dest = join(targetDir, name)
      let prevSha = ''
      if (existsSync(dest)) {
        prevSha = sha256Hex(await readFile(dest, 'utf8'))
      }
      if (prevSha && prevSha === sha256) {
        unchanged.push(name)
      } else {
        await writeAtomic(dest, text)
        synced.push(name)
      }
    } catch (err) {
      errors.push({ name, reason: sanitizeText(err, 160) })
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ok: !strict || errors.length === 0,
    synced,
    unchanged,
    skipped,
    errors,
    locks,
  }
}

export async function readTelemetry(metaPath) {
  if (!metaPath) return { schema: 1, lastSuccessAt: null, history: [] }
  try {
    const raw = await readFile(resolve(metaPath), 'utf8')
    const doc = JSON.parse(raw)
    if (doc && doc.schema === 1 && Array.isArray(doc.history)) {
      return {
        schema: 1,
        lastSuccessAt: typeof doc.lastSuccessAt === 'string' ? doc.lastSuccessAt : null,
        history: doc.history.slice(0, 30),
      }
    }
  } catch {}
  return { schema: 1, lastSuccessAt: null, history: [] }
}

export async function saveTelemetry(metaPath, record, { maxHistory = 30, persist = true, markSuccess } = {}) {
  const prev = await readTelemetry(metaPath)
  const isSuccess =
    typeof markSuccess === 'boolean'
      ? markSuccess
      : ['ok', 'changed', 'unchanged'].includes(record.status)
  const lastSuccessAt = isSuccess ? record.finishedAt : prev.lastSuccessAt
  const enriched = { ...record, lastSuccessAt }
  if (persist && metaPath) {
    const next = {
      schema: 1,
      source: record.source,
      job: record.job,
      lastSuccessAt,
      lastStatus: record.status,
      lastRunAt: record.finishedAt,
      history: [
        {
          finishedAt: record.finishedAt,
          status: record.status,
          durationMs: record.durationMs,
          count: record.count,
          published: Boolean(record.published),
          changed: Boolean(record.changed),
          error: record.error || null,
        },
        ...prev.history,
      ].slice(0, maxHistory),
    }
    await writeAtomic(metaPath, JSON.stringify(next, null, 2) + '\n')
  }
  return enriched
}

export function formatRecordMarkdown(record) {
  const esc = (v) => String(v ?? '-').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const lines = [
    `### ${esc(record.title || record.job)}`,
    '',
    '| 字段 | 值 |',
    '| --- | --- |',
    `| 来源 (source) | \`${esc(record.source)}\` |`,
    `| 结果 (status) | \`${esc(record.status)}\` |`,
    `| 已发布 (published) | \`${Boolean(record.published)}\` |`,
    `| 有实质变动 (changed) | \`${Boolean(record.changed)}\` |`,
    `| 条数 (count) | ${Number.isFinite(record.count) ? record.count : 0} |`,
    `| 耗时 (durationMs) | ${Number.isFinite(record.durationMs) ? record.durationMs : 0} ms |`,
    `| 完成时间 (BJT) | ${esc(record.finishedAt)} |`,
    `| 最近成功时间 (BJT) | ${esc(record.lastSuccessAt || '暂无')} |`,
    ...(record.error ? [`| 错误 (error) | ${esc(record.error)} |`] : []),
    '',
  ]
  return lines.join('\n')
}

export async function emitGithubOutputs(githubOutputPath, outputs = {}) {
  if (!githubOutputPath) return
  const lines = []
  for (const [key, val] of Object.entries(outputs)) {
    if (!/^[a-zA-Z0-9_-]+$/.test(key)) continue
    const clean = sanitizeText(val ?? '', 300).replace(/\r?\n/g, ' ')
    lines.push(`${key}=${clean}`)
  }
  if (lines.length) {
    await mkdir(dirname(resolve(githubOutputPath)), { recursive: true })
    await appendFile(resolve(githubOutputPath), lines.join('\n') + '\n', 'utf8')
  }
}

export async function emitJobArtifacts({
  record,
  reportPath = '',
  summaryPath = '',
  githubOutputPath = '',
  extraOutputs = {},
} = {}) {
  if (reportPath) {
    await writeAtomic(reportPath, JSON.stringify(record, null, 2) + '\n')
  }
  if (summaryPath) {
    await mkdir(dirname(resolve(summaryPath)), { recursive: true })
    await appendFile(resolve(summaryPath), formatRecordMarkdown(record) + '\n', 'utf8')
  }
  await emitGithubOutputs(githubOutputPath, {
    status: record.status,
    source: record.source,
    published: String(Boolean(record.published)),
    changed: String(Boolean(record.changed)),
    count: String(Number.isFinite(record.count) ? record.count : 0),
    duration_ms: String(Number.isFinite(record.durationMs) ? record.durationMs : 0),
    last_success_at: record.lastSuccessAt || '',
    error: record.error || '',
    ...extraOutputs,
  })
}

// Static YAML, syntax, permission, schedule, and gate contract tests for decoupled Chunzhi workflows.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadJobsConfig } from '../scripts/jobs/common.mjs'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))
const WORKFLOWS_DIR = join(REPO_ROOT, '.github/workflows')
const JOBS_SCRIPTS_DIR = join(REPO_ROOT, 'scripts/jobs')

function parseYamlFile(filePath) {
  const json = execFileSync(
    'ruby',
    ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.safe_load(File.read(ARGV[0])))', filePath],
    { encoding: 'utf8' },
  )
  return JSON.parse(json)
}

test('全部解耦工作流 YAML 语法合法且 scripts/jobs/*.mjs 通过 node --check 零依赖检查', () => {
  for (const name of ['chunzhi-collect.yml', 'chunzhi-radar.yml', 'chunzhi-push.yml']) {
    const parsed = parseYamlFile(join(WORKFLOWS_DIR, name))
    assert.ok(parsed && typeof parsed === 'object' && parsed.jobs, `${name} 必须为有效 workflow YAML`)
  }
  const scripts = readdirSync(JOBS_SCRIPTS_DIR).filter((f) => f.endsWith('.mjs')).sort()
  assert.ok(scripts.length >= 6)
  for (const f of scripts) {
    const full = join(JOBS_SCRIPTS_DIR, f)
    execFileSync(process.execPath, ['--check', full], { encoding: 'utf8' })
    const code = readFileSync(full, 'utf8')
    // Zero third-party imports: only node:* built-ins or relative imports allowed.
    for (const m of code.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm)) {
      const spec = m[1]
      assert.ok(
        spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../'),
        `${f} 禁止引入第三方包: ${spec}`,
      )
    }
  }
})

test('config/jobs.json 与三个工作流时间表、默认关闭开关与权限边界完全一致', async () => {
  const cfg = await loadJobsConfig()
  const collectPath = join(WORKFLOWS_DIR, 'chunzhi-collect.yml')
  const radarPath = join(WORKFLOWS_DIR, 'chunzhi-radar.yml')
  const pushPath = join(WORKFLOWS_DIR, 'chunzhi-push.yml')

  const collectYaml = parseYamlFile(collectPath)
  const radarYaml = parseYamlFile(radarPath)
  const pushYaml = parseYamlFile(pushPath)
  const collectText = readFileSync(collectPath, 'utf8')
  const radarText = readFileSync(radarPath, 'utf8')
  const pushText = readFileSync(pushPath, 'utf8')

  // 1) Schedules match config/jobs.json (Beijing Time)
  const collectOn = collectYaml.on || collectYaml[true]
  const radarOn = radarYaml.on || radarYaml[true]
  const pushOn = pushYaml.on || pushYaml[true]

  assert.deepEqual(
    collectOn.schedule.map((s) => s.cron),
    [cfg.schedules.collectHourly.cron],
  )
  assert.deepEqual(
    radarOn.schedule.map((s) => s.cron),
    [cfg.schedules.eveningPrimary.cron, cfg.schedules.eveningRetry.cron, cfg.schedules.alertsRetry.cron],
  )
  assert.deepEqual(
    pushOn.schedule.map((s) => s.cron),
    [cfg.schedules.pushDigest.cron],
  )

  // 2) Full checkout (no sparse-checkout: news) and persist-credentials: false across all workflows
  for (const [name, text] of [
    ['chunzhi-collect.yml', collectText],
    ['chunzhi-radar.yml', radarText],
    ['chunzhi-push.yml', pushText],
  ]) {
    assert.doesNotMatch(text, /sparse-checkout:/, `${name} 不可再使用 sparse-checkout: news`)
    assert.match(text, /persist-credentials:\s*false/, `${name} 必须关闭 checkout 凭据持久化`)
    assert.doesNotMatch(text, /contents:\s*write/, `${name} 严禁 contents: write`)
    assert.doesNotMatch(text, /git\s+(commit|push|rebase|merge|stash)/, `${name} 严禁写 git`)
  }

  // 3) Least-privilege permissions: top-level contents:read; pages/id-token write ONLY on project-pages caller job
  assert.deepEqual(collectYaml.permissions, { contents: 'read' })
  assert.deepEqual(radarYaml.permissions, { contents: 'read' })
  assert.deepEqual(pushYaml.permissions, { contents: 'read' })

  for (const [jobId, jobDef] of Object.entries(collectYaml.jobs)) {
    if (jobId === 'project-pages') {
      assert.deepEqual(jobDef.permissions, { contents: 'read', pages: 'write', 'id-token': 'write' })
      assert.equal(jobDef.uses, './.github/workflows/chunzhi-pages.yml')
      assert.match(jobDef.if, /vars\.CHUNZHI_PAGES_ACTIONS == '1'/)
      assert.match(jobDef.if, /inputs\.mode == 'preview'/)
    } else {
      assert.equal(jobDef.permissions, undefined, `${jobId} 不应申请额外写权限`)
    }
  }

  // 4) Independent parallel collectors: collect-music, collect-weibo, plan-sources have no needs between each other
  assert.equal(collectYaml.jobs['collect-music'].needs, undefined)
  assert.equal(collectYaml.jobs['collect-weibo'].needs, undefined)
  assert.equal(collectYaml.jobs['plan-sources'].needs, undefined)
  assert.match(collectYaml.jobs['collect-music'].if, /CHUNZHI_MUSIC_WATCH/)
  assert.match(collectYaml.jobs['collect-weibo'].if, /CHUNZHI_WEIBO_WATCH/)
  assert.match(collectYaml.jobs['plan-sources'].if, /CHUNZHI_SOURCES_PLAN/)

  // 5) post-publish-alerts strictly requires published change + Pages projection success when CHUNZHI_PAGES_ACTIONS == '1'
  const alertsJob = collectYaml.jobs['post-publish-alerts']
  assert.deepEqual(alertsJob.needs, ['collect-music', 'collect-weibo', 'project-pages'])
  assert.equal(alertsJob.uses, './.github/workflows/chunzhi-radar.yml')
  assert.equal(alertsJob.secrets, 'inherit')
  assert.equal(alertsJob.with.mode, 'alerts')
  assert.equal(alertsJob.with.trigger_source, 'post-publish')
  assert.match(alertsJob.if, /vars\.CHUNZHI_PAGES_ACTIONS == '1' &&\s*needs\.project-pages\.result == 'success'/)
  const projection = collectYaml.jobs['project-pages'].with
  assert.equal(projection.mode, 'deploy')
  assert.match(projection.include_music, /collect-music\.outputs\.published/)
  assert.match(projection.include_weibo, /collect-weibo\.outputs\.published/)
  assert.match(alertsJob.if, /inputs\.mode == 'preview'/)
  assert.match(alertsJob.if, /vars\.CHUNZHI_RADAR_ROUTES != ''/)

  // 6) Radar workflow preserves push, manual preview/confirm, workflow_call, cache dedupe, and has zero collection steps
  assert.ok(radarOn.push && radarOn.workflow_dispatch && radarOn.workflow_call)
  assert.equal(radarOn.workflow_dispatch.inputs.mode.default, 'preview')
  assert.equal(radarOn.workflow_dispatch.inputs.target.default, 'preview')
  assert.equal(radarYaml.jobs.radar.concurrency.group, 'chunzhi-radar')
  assert.doesNotMatch(radarText, /collect-music|collect-weibo|weibo-snapshot|music-cli\.mjs\s+fetch|publish-edge\.mjs/)
  assert.match(radarText, /chunzhi-radar-state-/)

  // 7) Push workflow preserves 09:17 schedule, manual preview/confirm, and cache dedupe
  assert.equal(pushOn.workflow_dispatch.inputs.target.default, 'preview')
  assert.match(pushText, /chunzhi-push-state-/)
})

// For the scheduled job. No package installation or third-party server needed.
import { pathToFileURL } from 'node:url'
import { notify, testBinding } from './notify.mjs'
import { bj, day } from './core.js'
import { editionText } from './bot-text.js'
import { readFile } from 'node:fs/promises'

const platforms = ['feishu', 'wecom', 'pushplus', 'douyin']
const radarPlatforms = ['feishu', 'wecom', 'pushplus', 'douyin', 'telegram', 'webhook', 'larkbot']

export function routes(input = '') {
  const entries = input.trim() ? input.split(',').map((v) => v.trim().split('=')) : []
  const result = new Map()
  for (const [k, v, ...extra] of entries) {
    if (!platforms.includes(k) || !['daily', 'weekly'].includes(v) || extra.length || result.has(k))
      throw Error('检查 CHUNZHI_ROUTES。每个平台只选一种频率。')
    result.set(k, v)
  }
  return result
}

export function radarRoutes(input = '') {
  const entries = input.trim() ? input.split(',').map((v) => v.trim().split('=')) : []
  const result = new Map()
  for (const [k, v, ...extra] of entries) {
    if (!radarPlatforms.includes(k) || !v || extra.length || result.has(k)) {
      throw Error('检查 CHUNZHI_RADAR_ROUTES。格式示例：feishu=evening+alerts')
    }
    const modes = v.split('+').map((m) => m.trim()).filter(Boolean)
    if (!modes.length || new Set(modes).size !== modes.length || modes.some((m) => !['evening', 'alerts'].includes(m))) {
      throw Error('检查 CHUNZHI_RADAR_ROUTES。仅支持 evening、alerts 或 evening+alerts。')
    }
    result.set(k, modes)
  }
  return result
}

export async function dispatch(env, { now = Date.now(), request = fetch, file = 'feed.json', stateDir } = {}) {
  const event = env.GITHUB_EVENT_NAME
  if (
    !['schedule', 'workflow_dispatch'].includes(event) ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_RUN_ATTEMPT !== '1'
  )
    return []
  const deps = { env, now, request }
  if (event === 'workflow_dispatch') {
    const target = env.TEST_CHANNEL
    if (!target || target === 'preview') return []
    if (env.TEST_CONFIRM !== '试收一条') throw Error('手动测试需要确认。')
    return [{ target, ...(await testBinding(target, deps)) }]
  }
  const date = new Date(day(now) + 'T00:00:00Z')
  const out = []
  for (const [target, mode] of routes(env.CHUNZHI_ROUTES)) {
    if (mode === 'weekly' && date.getUTCDay() !== 1) continue
    try {
      const result = await notify({ target, mode, send: true, published: true, file, 'state-dir': stateDir }, deps)
      out.push({ target, status: result.status, reason: result.reason })
    } catch {
      out.push({ target, status: 'failed' })
    }
  }
  return out
}

export async function dispatchRadar(
  env,
  { now = Date.now(), request = fetch, file = 'feed.json', stateDir, execLark } = {},
) {
  const event = env.GITHUB_EVENT_NAME
  if (
    !['schedule', 'push', 'workflow_dispatch'].includes(event) ||
    env.GITHUB_REF !== 'refs/heads/main' ||
    env.GITHUB_RUN_ATTEMPT !== '1'
  ) {
    return []
  }
  const deps = { env, now, request, execLark }
  if (event === 'workflow_dispatch') {
    const target = env.RADAR_TARGET
    const reqMode = env.RADAR_MODE || 'preview'
    if (!target || target === 'preview' || reqMode === 'preview') return []
    if (env.RADAR_CONFIRM !== '试收一条') throw Error('手动推送需要确认。')
    const modesToRun = reqMode === 'both' ? ['alerts', 'evening'] : [reqMode]
    const out = []
    for (const mode of modesToRun) {
      try {
        const res = await notify({ target, mode, send: true, file, 'state-dir': stateDir }, deps)
        out.push({ target, mode, status: res.status, reason: res.reason })
      } catch {
        out.push({ target, mode, status: 'failed' })
      }
    }
    return out
  }

  const bjTime = bj(now).slice(11, 16)
  const isEveningSlot =
    event === 'schedule' &&
    (env.GITHUB_EVENT_SCHEDULE
      ? env.GITHUB_EVENT_SCHEDULE === '30 14 * * *'
      : bjTime >= '22:25' && bjTime <= '23:30')
  // If GitHub Actions delays the 14:30 UTC (22:30 BJT) cron past Beijing midnight,
  // bind `evening` to the evening date that just ended rather than poisoning the new day's slot.
  const eveningDate = bjTime < '04:00' ? day(+new Date(now) - 6 * 3600000) : day(now)

  const out = []
  for (const [target, modes] of radarRoutes(env.CHUNZHI_RADAR_ROUTES || '')) {
    for (const mode of modes) {
      if (mode === 'evening' && !isEveningSlot) continue
      try {
        const res = await notify(
          {
            target,
            mode,
            ...(mode === 'evening' ? { date: eveningDate } : {}),
            send: true,
            file,
            'state-dir': stateDir,
          },
          deps,
        )
        out.push({ target, mode, status: res.status, reason: res.reason })
      } catch {
        out.push({ target, mode, status: 'failed' })
      }
    }
  }
  return out
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const isRadarCli = process.argv.includes('--radar')
  try {
    const env = process.env
    if (isRadarCli) {
      const stateDir = env.CHUNZHI_RADAR_STATE_DIR || undefined
      if (env.GITHUB_EVENT_NAME === 'workflow_dispatch' && (!env.RADAR_TARGET || env.RADAR_TARGET === 'preview' || env.RADAR_MODE === 'preview')) {
        for (const m of ['evening', 'alerts']) {
          const preview = await notify({ mode: m, file: 'feed.json', 'dry-run': true })
          console.log(`[${m}]`, preview.status === 'preview' ? '\n' + preview.text : preview.reason)
        }
      } else {
        const results = await dispatchRadar(env, { stateDir })
        for (const r of results) {
          const msg = {
            sent: '平台已确认请求。',
            queued: '推送加已受理，请在后台核对投递结果。',
            skipped: r.reason,
            failed: '未确认。请先核对收件情况与配置。',
          }[r.status]
          console.log(r.target, r.mode, msg)
        }
        if (results.some((x) => x.status === 'failed')) process.exitCode = 1
        if (!results.length) console.log('本次没有需要发送的雷达或晚间汇总。')
      }
    } else if (env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.TEST_CHANNEL === 'preview') {
      const list = JSON.parse(await readFile('issues.json', 'utf8'))
      for (const k of ['daily', 'weekly']) if (list[k]?.length) console.log(editionText(list[k][0], 'douyin'))
    } else {
      const results = await dispatch(env)
      for (const r of results) {
        const message = {
          sent: '平台已确认请求。',
          queued: '推送加已受理，请在后台核对投递结果。',
          skipped: r.reason,
          failed: '未确认。请先核对收件情况、来源时间和配置。',
        }[r.status]
        console.log(r.target, message)
      }
      if (results.some((x) => x.status === 'failed')) process.exitCode = 1
      if (!results.length) console.log('本次没有到期的推送。')
    }
  } catch {
    console.error('未完成。请检查渠道、测试确认和本期数据。')
    process.exitCode = 1
  }
}

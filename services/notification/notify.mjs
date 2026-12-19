// Optional, self-hosted, one-shot delivery. The website never imports this file.
import { execFile as execFileCb } from 'node:child_process'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { answer, readFeed } from '../agent/agent.mjs'
import { makeIssues } from '../../news/issues.mjs'
import { editionText, platformText } from '../../news/bot-text.js'
import { day, home, linkFor, reportUrl } from '../../news/core.js'
import { periodWindow } from '../../news/period.js'
import { validateChannel } from '../../news/channels.mjs'
import { validateSources } from '../../news/sources.js'
import { validateSiteConfig } from '../../news/site-config.js'
import { joinSamples, validateSample } from '../../news/weibo.js'
import { validateMusicIndex } from '../../news/music-core.js'
import { makeEveningDigest, scanMajorAlerts, formatEveningText, formatAlertsText } from '../../news/radar.js'

const execFileAsync = promisify(execFileCb)

const help = [
  '春至 · 自托管通知。默认仅预览，每次最多发一条。',
  'node notify.mjs --file feed.json --dry-run --mode daily|weekly|updates|evening|alerts',
  '  --mode daily    昨天的日报（默认）',
  '  --mode weekly   上周一至周日的周报',
  '  --mode updates  增量更新，含已送达话题的撤回',
  '  --mode evening  今晚三分钟全站汇总（默认北京今日，赛果直报）',
  '  --mode alerts   4 类重大节点即时雷达（按确定性 ID 防重）',
  '  --date YYYY-MM-DD   指定哪天、哪天所在的一周，或只追这天的原帖',
  '  --pair          只选双人话题',
  '  --file 文件     从本机读取快照。未指定时读取春至公开数据。',
  '  --state-dir 目录   私有状态目录，默认 ~/.local/state/chunzhi-notify',
  '  --target webhook|wecom|feishu|larkbot|douyin|pushplus|telegram   单个接收目标',
  '  --send          明确要求发送。凭据只从环境变量读取，详见 NOTIFY.md。',
  '  --json          用 JSON 输出本次结果',
].join('\n')

const modes = ['daily', 'weekly', 'updates', 'evening', 'alerts']
const targets = ['webhook', 'wecom', 'feishu', 'telegram', 'douyin', 'pushplus', 'larkbot']
const hash = (s) => createHash('sha256').update(s).digest('hex')
const digest = (...values) => hash(JSON.stringify(values))
const bytes = (s) => Buffer.byteLength(s, 'utf8')
const maxBytes = 1840
const maxBatch = 5
const dayMS = 86400000
export class NoticeError extends Error {}
function insist(ok, message) {
  if (!ok) throw new NoticeError(message)
}

export function parseNotifyArgs(args) {
  const flags = ['send', 'dry-run', 'pair', 'help', 'json']
  const names = [...flags, 'mode', 'date', 'target', 'file', 'state-dir']
  const options = Object.fromEntries(
    names.map((k) => [k, { type: flags.includes(k) ? 'boolean' : 'string', multiple: true }]),
  )
  let values
  try {
    values = parseArgs({ args, options, strict: true, allowPositionals: false }).values
  } catch {
    // Node's original error can contain an accidentally supplied credential.
    throw new NoticeError('参数有误。请用 --help 查看用法，凭据只放在环境变量中。')
  }
  const parsed = {}
  for (const [key, list] of Object.entries(values)) {
    insist(list.length === 1 && String(list[0]).trim(), '请勿重复参数或留空。')
    parsed[key] = list[0]
  }
  return parsed
}

function optionsFor(input, now) {
  const mode = input.mode ?? 'daily'
  const send = input.send === true
  insist(modes.includes(mode), '请选择 daily、weekly、updates、evening 或 alerts。')
  insist(!input.target || targets.includes(input.target), '请指定支持的接收目标。')
  insist(!send || (input.target && !input['dry-run']), '发送需要 --target，且不能同时使用 --dry-run。')
  const period = mode === 'weekly' ? 'week' : 'day'
  const defaultDay =
    mode === 'weekly'
      ? day(Date.parse(periodWindow({ period: 'week' }, now).from) - 1)
      : mode === 'evening'
        ? day(now)
        : day(now - dayMS)
  let date = input.date ?? (['updates', 'alerts'].includes(mode) ? null : defaultDay)
  let until = null
  if (date !== null) {
    try {
      const bounds = periodWindow({ period, date }, now)
      date = bounds.from.slice(0, 10)
      until = bounds.to
    } catch {
      throw new NoticeError('请用真实存在的日期，例如 --date 2026-12-15。')
    }
  }
  return {
    mode,
    period,
    date,
    until,
    send,
    pair: input.pair === true,
    target: input.target,
    file: input.file,
    directory: input['state-dir'] ?? join(homedir(), '.local', 'state', 'chunzhi-notify'),
  }
}

// Only the operator's environment can determine the destination. Feed fields
// cannot set addresses, mention lists, parse modes, auth headers or chat IDs.
function destination(target, env) {
  const bad = '通知配置不完整或格式不符合要求。请按 NOTIFY.md 检查环境变量。'
  const value = (key) => {
    const v = env['CHUNZHI_' + key]
    insist(typeof v === 'string' && v.length > 0 && v.length <= 4096 && !/[\s\x00-\x1f]/.test(v), bad)
    return v
  }
  if (target === 'larkbot') {
    const openId = env.CHUNZHI_LARK_OPEN_ID ? value('LARK_OPEN_ID') : ''
    const chatId = env.CHUNZHI_LARK_CHAT_ID ? value('LARK_CHAT_ID') : ''
    insist(Boolean(openId) !== Boolean(chatId), bad)
    if (openId) insist(/^ou_[a-f0-9]{16,64}$/.test(openId), bad)
    if (chatId) insist(/^oc_[a-f0-9]{16,64}$/.test(chatId), bad)
    const appId = env.CHUNZHI_LARK_APP_ID ? value('LARK_APP_ID') : ''
    const appSecret = env.CHUNZHI_LARK_APP_SECRET ? value('LARK_APP_SECRET') : ''
    insist(Boolean(appId) === Boolean(appSecret), bad)
    if (appId) {
      insist(/^cli_[a-z0-9]{12,32}$/.test(appId) && /^[A-Za-z0-9_-]{16,128}$/.test(appSecret), bad)
    }
    const domain =
      env.CHUNZHI_LARK_DOMAIN === 'lark' ? 'https://open.larksuite.com' : 'https://open.feishu.cn'
    const receiveId = chatId || openId
    const receiveIdType = chatId ? 'chat_id' : 'open_id'
    return {
      domain,
      appId,
      appSecret,
      receiveId,
      receiveIdType,
      identity: digest(target, appId || 'lark-cli', receiveId),
    }
  }
  if (target === 'douyin') {
    const token = value('DOUYIN_TOKEN')
    const chat = value('DOUYIN_CONVERSATION_ID')
    insist(/^[A-Za-z0-9._+/=-]{12,1024}$/.test(token) && /^@?[A-Za-z0-9+/_=-]{6,512}$/.test(chat), bad)
    return { url: 'https://im-open.douyin.com/im/send/msg', token, chat, identity: digest(target, chat) }
  }
  if (target === 'pushplus') {
    const token = value('PUSHPLUS_TOKEN')
    const topic = value('PUSHPLUS_TOPIC')
    insist(/^[A-Za-z0-9_-]{12,128}$/.test(token) && /^[a-zA-Z0-9_-]{1,64}$/.test(topic), bad)
    return { url: 'https://www.pushplus.plus/send', token, topic, identity: digest(target, token, topic) }
  }
  if (target === 'telegram') {
    const token = value('TELEGRAM_TOKEN')
    const chat = value('TELEGRAM_CHAT_ID')
    insist(/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token), bad)
    insist(/^(?:-?[1-9]\d{0,19}|@[A-Za-z0-9_]{5,32})$/.test(chat), bad)
    return {
      url: 'https://api.telegram.org/bot' + token + '/sendMessage',
      identity: digest(target, token.split(':')[0], chat),
      chat,
    }
  }
  const url = value(target === 'webhook' ? 'WEBHOOK_URL' : target.toUpperCase() + '_WEBHOOK')
  let u
  try {
    u = new URL(url)
  } catch {
    throw new NoticeError(bad)
  }
  insist(u.protocol === 'https:' && !u.username && !u.password && !u.hash && !url.includes('\\'), bad)
  if (target === 'wecom') {
    insist(
      u.origin === 'https://qyapi.weixin.qq.com' &&
        u.pathname === '/cgi-bin/webhook/send' &&
        /^\?key=[a-zA-Z0-9_-]{8,128}$/.test(u.search),
      bad,
    )
  } else if (target === 'feishu') {
    insist(
      u.origin === 'https://open.feishu.cn' &&
        !u.search &&
        /^\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]{8,128}$/.test(u.pathname),
      bad,
    )
  }
  const token = target === 'webhook' && env.CHUNZHI_WEBHOOK_TOKEN ? value('WEBHOOK_TOKEN') : undefined
  const secret = target === 'feishu' && env.CHUNZHI_FEISHU_SECRET ? value('FEISHU_SECRET') : undefined
  return { url: u.href, identity: digest(target, u.href), token, secret }
}

function envelope(target, dest, text, id, now) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8' }
  let body
  if (target === 'douyin') {
    headers['access-token'] = dest.token
    body = { conversation_id: dest.chat, content: { msg_type: 1, text } }
  } else if (target === 'pushplus') {
    body = {
      token: dest.token,
      channel: 'wechat',
      template: 'txt',
      title: text.split('\n')[0].slice(0, 80),
      content: text,
      ...(dest.topic === 'self' ? {} : { topic: dest.topic }),
    }
  } else if (target === 'webhook') {
    headers['Idempotency-Key'] = id
    if (dest.token) headers.Authorization = 'Bearer ' + dest.token
    body = { id, text }
  } else if (target === 'wecom') {
    body = { msgtype: 'text', text: { content: text } }
  } else if (target === 'feishu') {
    body = { msg_type: 'text', content: { text } }
    if (dest.secret) {
      body.timestamp = String(Math.floor(now / 1000))
      body.sign = createHmac('sha256', body.timestamp + '\n' + dest.secret).digest('base64')
    }
  } else {
    body = { chat_id: dest.chat, text, link_preview_options: { is_disabled: true } }
  }
  return { method: 'POST', redirect: 'error', headers, body: JSON.stringify(body) }
}

async function readBoundedJson(res) {
  if (!res.ok || !res.body) return null
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > 65536) return null
    chunks.push(chunk)
  }
  const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return reply && typeof reply === 'object' && !Array.isArray(reply) ? reply : null
}

async function accepted(target, res) {
  if (!res.ok) return false
  if (target === 'webhook' && res.status === 204) return true
  const reply = await readBoundedJson(res)
  if (!reply) return false
  switch (target) {
    case 'douyin':
      return (
        [0, '0'].includes(reply.data?.error_code) &&
        [reply.error_code, reply.extra?.error_code, reply.code].every(
          (c) => c === undefined || c === 0 || c === '0',
        )
      )
    case 'pushplus':
      // HTTP 200 alone is not sufficient. The short code confirms queuing only.
      return reply.code === 200 && typeof reply.data === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(reply.data)
    case 'wecom':
      return reply.errcode === 0
    case 'feishu': {
      const codes = ['code', 'StatusCode'].filter((k) => Object.hasOwn(reply, k))
      return codes.length > 0 && codes.every((k) => reply[k] === 0)
    }
    case 'telegram':
      return reply.ok === true && Number.isSafeInteger(reply.result?.message_id)
    case 'webhook':
      return reply.ok === true
    default:
      return false
  }
}

async function postLarkbot(request, dest, text, id, execLark) {
  if (dest.appId && dest.appSecret) {
    const tokRes = await request(dest.domain + '/open-apis/auth/v3/tenant_access_token/internal', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: dest.appId, app_secret: dest.appSecret }),
      signal: AbortSignal.timeout(12000),
    })
    const tokJson = await readBoundedJson(tokRes)
    if (!tokJson || tokJson.code !== 0 || typeof tokJson.tenant_access_token !== 'string') return null
    const msgRes = await request(
      `${dest.domain}/open-apis/im/v1/messages?receive_id_type=${dest.receiveIdType}`,
      {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + tokJson.tenant_access_token,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          receive_id: dest.receiveId,
          msg_type: 'text',
          content: JSON.stringify({ text }),
          uuid: id.slice(0, 50),
        }),
        signal: AbortSignal.timeout(12000),
      },
    )
    const msgJson = await readBoundedJson(msgRes)
    if (!msgJson || msgJson.code !== 0 || typeof msgJson.data?.message_id !== 'string') return null
    return msgJson.data.message_id
  }

  const runner =
    execLark ||
    ((args) =>
      execFileAsync('lark-cli', args, {
        timeout: 15000,
        env: {
          ...process.env,
          LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
          LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
        },
      }))

  const flag = dest.receiveIdType === 'chat_id' ? '--chat-id' : '--user-id'
  const { stdout } = await runner([
    'im',
    '+messages-send',
    '--as',
    'bot',
    flag,
    dest.receiveId,
    '--text',
    text,
    '--idempotency-key',
    id.slice(0, 48),
    '--format',
    'json',
  ])
  const parsed = JSON.parse(String(stdout || '').trim())
  if (parsed?.ok === true && typeof parsed.data?.message_id === 'string') {
    return parsed.data.message_id
  }
  return null
}

async function post(request, target, dest, text, id, now, execLark) {
  let confirmed = false
  let messageId
  try {
    if (target === 'larkbot') {
      messageId = await postLarkbot(request, dest, text, id, execLark)
      confirmed = Boolean(messageId)
    } else {
      const options = envelope(target, dest, text, id, now)
      const response = await request(dest.url, { ...options, signal: AbortSignal.timeout(12000) })
      confirmed = await accepted(target, response)
    }
  } catch {
    // A fetch/CLI exception or a vendor's response may contain sensitive credentials or URLs.
  }
  insist(confirmed, '接收端没有确认成功，未推进记录。先查看群里是否收到，再决定是否重试。')
  return { messageId }
}

const validDay = (date) => {
  try {
    return periodWindow({ date }).from.slice(0, 10) === date
  } catch {
    return false
  }
}

const validAlertKey = (k) =>
  typeof k === 'string' && k.length >= 3 && k.length <= 160 && !/[\x00-\x1f\u202a-\u202e]/.test(k)

async function loadState(path, scope) {
  let raw
  try {
    const info = await lstat(path)
    insist(info.isFile() && info.size <= 2e6, '投递记录必须是普通文件且不超过 2 MB。')
    raw = await readFile(path, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return { schema: 1, scope, seen: {}, issues: [] }
    throw new NoticeError('不能读取私有投递记录，请检查文件和权限。')
  }
  try {
    const s = JSON.parse(raw)
    const keys = Object.keys(s).sort().join(',')
    if (
      s.schema === 1 &&
      s.scope === scope &&
      (keys === 'issues,schema,scope,seen' || keys === 'alerts,issues,schema,scope,seen') &&
      s.seen &&
      typeof s.seen === 'object' &&
      !Array.isArray(s.seen) &&
      Object.entries(s.seen).every(
        ([id, rev]) => /^[a-z][a-z0-9-]{1,49}$/.test(id) && Number.isSafeInteger(rev) && rev > 0,
      ) &&
      Array.isArray(s.issues) &&
      s.issues.every(validDay) &&
      (s.alerts === undefined ||
        (Array.isArray(s.alerts) && s.alerts.length <= 5000 && s.alerts.every(validAlertKey)))
    )
      return s
  } catch {}
  throw new NoticeError('投递记录已损坏或与本订阅不符，已停止，避免重复发送。')
}

async function withLock(directory, path, run) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const dir = await lstat(directory)
  insist(dir.isDirectory(), '请使用私有目录保存投递记录。')
  const lock = path + '.lock'
  let handle
  try {
    handle = await open(lock, 'wx', 0o600)
  } catch (e) {
    if (e.code === 'EEXIST') throw new NoticeError('这组订阅正在投递或上次异常中断，请先检查锁文件。')
    throw e
  }
  try {
    return await run()
  } finally {
    await handle.close()
    await unlink(lock)
  }
}

async function commitOnSuccess(path, state, send) {
  // Test write access and flush the prospective state before contacting a bot.
  // The old state remains authoritative until an explicit success response.
  const tmp = path + '.' + randomUUID() + '.tmp'
  const handle = await open(tmp, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(JSON.stringify(state) + '\n')
      await handle.sync()
    } finally {
      await handle.close()
    }
    const receipt = await send()
    try {
      await rename(tmp, path)
    } catch {
      throw new NoticeError('接收端已确认，但本机未能保存记录。请先人工核对，避免重发。')
    }
    return receipt
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

function validateWeiboPack(doc, now) {
  if (
    !doc ||
    typeof doc !== 'object' ||
    Array.isArray(doc) ||
    doc.version !== 1 ||
    !Array.isArray(doc.samples) ||
    doc.samples.length > 2500
  ) {
    throw new Error('微博快照格式错误')
  }
  const maxClock = Math.max(+new Date(now), Date.now()) + 10 * 60000
  for (const s of doc.samples) validateSample(s, maxClock)
  return joinSamples([doc], maxClock)
}

async function fetchRemoteCompanion(name, request, env, { optional = false } = {}) {
  const rawBase = env?.CHUNZHI_DATA_BASE?.trim() || ''
  let edgePrefix = ''
  if (rawBase) {
    try {
      const u = new URL(rawBase)
      if ((u.protocol === 'https:' || u.hostname === '127.0.0.1' || u.hostname === 'localhost') && !u.username && !u.password) {
        edgePrefix = u.href.endsWith('/') ? u.href : u.href + '/'
      }
    } catch {}
  }
  const urls = [
    ...(edgePrefix ? [edgePrefix + name] : []),
    home + name,
    'https://raw.githubusercontent.com/ppdbxdawj/chunzhi/main/news/' + name,
  ]
  for (const url of urls) {
    try {
      const res = await request(url, {
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(12000),
        redirect: 'error',
      })
      if (res.status === 404 && optional) continue
      if (!res.ok) continue
      const text = await res.text()
      if (text.length > 2e6) throw new Error('文件过大')
      return JSON.parse(text)
    } catch (e) {
      if (e.message === '文件过大') throw e
    }
  }
  if (optional) return null
  throw new Error('远端辅助快照读取失败: ' + name)
}

async function readRadarBundle(file, feed, request, now, env) {
  const bundle = {
    feed,
    events: null,
    archive: null,
    sources: null,
    weibo: null,
    musicIndex: null,
    siteConfig: null,
  }
  const specs = [
    ['events', 'events.json', (d) => validateChannel(d, 'events'), false],
    ['archive', 'archive.json', (d) => validateChannel(d, 'archive'), false],
    ['sources', 'sources.json', (d) => validateSources(d), false],
    ['weibo', 'weibo-sample.json', (d) => validateWeiboPack(d, now), false],
    ['siteConfig', 'site-config.json', (d) => validateSiteConfig(d, { enforceClock: false }), true],
  ]
  const musicClock = Math.max(+new Date(now), Date.now()) + 10 * 60000
  if (file) {
    const dir = dirname(file)
    for (const [key, filename, check] of specs) {
      let rawText
      try {
        rawText = await readFile(join(dir, filename), 'utf8')
      } catch (e) {
        if (e.code === 'ENOENT') continue
        throw e
      }
      bundle[key] = check(JSON.parse(rawText))
    }
    // Fault-isolated optional music-index.json: failure must never affect other channels.
    try {
      const rawMusic = await readFile(join(dir, 'music-index.json'), 'utf8')
      bundle.musicIndex = validateMusicIndex(JSON.parse(rawMusic), musicClock)
    } catch {
      bundle.musicIndex = null
    }
    return bundle
  }
  await Promise.all([
    ...specs.map(async ([key, filename, check, optional]) => {
      const doc = await fetchRemoteCompanion(filename, request, env, { optional })
      if (doc !== null) bundle[key] = check(doc)
    }),
    // Fault-isolated optional music-index.json: missing/404/500/malformed must never impact other channels.
    fetchRemoteCompanion('music-index.json', request, env, { optional: true })
      .then((doc) => {
        if (doc !== null) bundle.musicIndex = validateMusicIndex(doc, musicClock)
      })
      .catch(() => {
        bundle.musicIndex = null
      }),
  ])
  return bundle
}

function note(feed, now) {
  const restricted = Object.keys(feed.sources).filter((k) => ['暂时受限', '未完成'].includes(feed.sources[k]))
  return [
    '核对至 ' + feed.checked.slice(0, 16).replace('T', ' ') + '（北京时间）',
    ...(restricted.length ? [restricted.join('、') + '本轮未能完整核对。'] : []),
    ...(now - Date.parse(feed.checked) > 7200000 ? ['已超过两小时，可能有遗漏。'] : []),
  ].join('\n')
}

function render(feed, opts, state, now, radarBundle = null) {
  if (opts.mode === 'evening') {
    if (state.issues.includes(opts.date)) return { skipped: '今晚汇总（' + opts.date + '）已经发过。' }
    const digestObj = makeEveningDigest(radarBundle || { feed }, {
      date: opts.date,
      now,
      directWin: true,
    })
    const activeAlerts = scanMajorAlerts(radarBundle || { feed }, {
      now,
      windowHours: 24,
      directWin: true,
    })
    if (!digestObj.totalItems && !activeAlerts.length) {
      return { skipped: '今天暂时还没有可汇总的新动态。' }
    }
    const text = formatEveningText(digestObj, {
      target: opts.target || 'feishu',
      directWin: true,
      alerts: activeAlerts,
    })
    return {
      text,
      next: { ...state, issues: [...state.issues, opts.date] },
      key: 'evening:' + opts.date,
      count: digestObj.totalItems || activeAlerts.length,
    }
  }

  if (opts.mode === 'alerts') {
    const seenAlerts = state.alerts || []
    const pending = scanMajorAlerts(radarBundle || { feed }, {
      now,
      windowHours: 24,
      directWin: true,
      seenAlerts,
    })
    if (!pending.length) return { skipped: '没有新的重大节点提醒。' }
    const { text, includedIds } = formatAlertsText(pending, {
      target: opts.target || 'feishu',
      checked: feed.checked,
    })
    insist(includedIds.length > 0 && text.length > 0, '单条雷达提醒过长，未发送。')
    const mergedAlerts = [...seenAlerts, ...includedIds].slice(-2000)
    return {
      text,
      next: { ...state, alerts: mergedAlerts },
      key: includedIds,
      count: includedIds.length,
      remaining: pending.length - includedIds.length,
      alertIds: includedIds,
    }
  }

  const pair = opts.pair
  const edition = opts.mode !== 'updates'
  const base = pair ? '春至 · 双人选集' : '春至 · 纯稚小报'
  const filters = { pair, ...(opts.date ? { date: opts.date } : {}) }
  const footer = note(feed, now)
  if (edition) {
    if (state.issues.includes(opts.date)) return { skipped: '本期已经发过。' }
    const out = answer({ feed }, 'chunzhi_report', { ...filters, period: opts.period }, now)
    if (!out.count) return { skipped: '这期还没有符合条件的原帖。' }
    const incomplete = Date.parse(opts.until) > Math.min(now, Date.parse(feed.checked))
    insist(!opts.send || !incomplete, '这期还没结束，或快照尚未核对到期末，暂不发送。')
    const daily = opts.period === 'day'
    const label = daily ? opts.date + ' 日报' : opts.date + ' 至 ' + opts.until.slice(0, 10) + ' 周报'
    const total = out.count + ' 个话题，' + out.summary.links + ' 条原帖。'
    const head = [base + ' · ' + label, total + (incomplete ? '本期还没核对完。' : '')]
    const tail = ['查看整期小报 ' + reportUrl(opts.period, opts.date), footer]
    const selected = new Set(out.highlights.map((t) => t.id))
    const choices = [
      ...out.highlights.map((t) => [t.tag, t.text, t.permalink]),
      ...out.items.filter((t) => !selected.has(t.id)).map((t) => [t.category, t.title, t.permalink]),
    ]
    const lines = []
    for (const [tag, text, link] of choices.slice(0, daily ? 3 : 5)) {
      const row = '【' + tag + '】' + text + '\n' + link
      if (bytes([...head, ...lines, row, ...tail].join('\n\n')) <= maxBytes) lines.push(row)
    }
    insist(lines.length > 0, '没有可以安全发送的摘要。')
    return {
      text: [...head, ...lines, ...tail].join('\n\n'),
      next: { ...state, issues: [...state.issues, opts.date] },
      key: opts.date,
      count: out.count,
    }
  }
  const out = answer({ feed }, 'chunzhi_updates', { ...filters, seen: state.seen }, now)
  if (!out.pending) return { skipped: '没有需要提醒的变化。' }
  const changes = [
    ...out.removed.map((t) => ({ t, text: '已撤回 · ' + t.id + '\n' + linkFor(t) })),
    ...out.items
      .sort((a, b) => a.updated.localeCompare(b.updated) || a.id.localeCompare(b.id))
      .map((t) => {
        const action = Object.hasOwn(state.seen, t.id) ? '有补充' : '新收录'
        return {
          t,
          text:
            '【' +
            action +
            ' · ' +
            t.category +
            '】' +
            t.title +
            '\n原帖 ' +
            t.posted.slice(0, 10) +
            '  ' +
            t.permalink,
        }
      }),
  ]
  const header = base + ' · 追更'
  const lines = []
  const versions = {}
  for (const { t, text } of changes.slice(0, maxBatch)) {
    if (bytes([header, ...lines, text, footer].join('\n\n')) > maxBytes) break
    lines.push(text)
    versions[t.id] = t.rev
  }
  insist(lines.length > 0, '单条消息过长，未发送。')
  return {
    text: [header, ...lines, footer].join('\n\n'),
    next: { ...state, seen: { ...state.seen, ...versions } },
    key: versions,
    count: lines.length,
    remaining: out.pending - lines.length,
  }
}

export async function notify(
  input = {},
  { env = process.env, request = fetch, now = Date.now(), execLark } = {},
) {
  const nowMs = +new Date(now)
  const opts = optionsFor(input, nowMs)
  const dest = opts.target ? destination(opts.target, env) : null
  const effectivePair = ['evening', 'alerts'].includes(opts.mode) ? false : opts.pair
  const scope = digest('v1', dest?.identity, opts.mode, effectivePair, opts.mode === 'updates' ? opts.date : null)
  const path = join(opts.directory, scope + '.json')
  const run = async () => {
    const state = dest ? await loadState(path, scope) : { schema: 1, scope, issues: [], seen: {} }
    let feed, radarBundle
    try {
      ;({ feed } = await readFeed(opts.file, request))
      if (opts.mode === 'evening' || opts.mode === 'alerts') {
        radarBundle = await readRadarBundle(opts.file, feed, request, nowMs, env)
      }
    } catch {
      throw new NoticeError('无法读取或校验春至数据，未发送。请核对来源和快照格式。')
    }
    const plan = render(feed, opts, state, nowMs, radarBundle)
    if (plan.skipped) return { status: 'skipped', reason: plan.skipped, checked: feed.checked }
    if (input.published) {
      insist(!['updates', 'evening', 'alerts'].includes(opts.mode) && !opts.pair, '刊期推送只支持完整日报或周报。')
      const issue = makeIssues(feed, nowMs)[opts.mode].find((x) => x.start === opts.date)
      insist(issue, '本期还没有出刊。')
      plan.text = editionText(issue, opts.target)
    }
    if (opts.target === 'douyin') {
      const plain = platformText('douyin', plan.text)
      insist(plain.length > 0 && plain.length <= 500, '消息长度不符合要求。')
      // Never acknowledge a truncated incremental batch.
      insist(
        !['updates', 'alerts'].includes(opts.mode) || !plain.endsWith('…'),
        '这批更新太长，改用日报或缩小日期范围。',
      )
      plan.text = plain
    }
    insist(
      bytes(plan.text) <= maxBytes && !/[\x00-\x09\x0b-\x1f\u202a-\u202e]/.test(plan.text),
      '消息超出限制或包含异常字符，未发送。',
    )
    const summary = {
      count: plan.count,
      remaining: plan.remaining,
      ...(plan.alertIds ? { alertIds: plan.alertIds } : {}),
      checked: feed.checked,
    }
    if (!opts.send) return { status: 'preview', text: plan.text, ...summary }
    const id = digest(scope, plan.key)
    const receipt = await commitOnSuccess(path, plan.next, () =>
      post(request, opts.target, dest, plan.text, id, nowMs, execLark),
    )
    return {
      status: opts.target === 'pushplus' ? 'queued' : 'sent',
      ...(receipt?.messageId ? { messageId: receipt.messageId } : {}),
      ...summary,
    }
  }
  return opts.send ? withLock(opts.directory, path, run) : run()
}

export async function main() {
  const args = parseNotifyArgs(process.argv.slice(2))
  if (args.help) return console.log(help)
  const result = await notify(args)
  if (args.json) return console.log(JSON.stringify(result))
  if (result.status === 'preview') console.log('仅预览，未发送。\n\n' + result.text)
  if (result.status === 'queued') console.log('推送加已受理，实际送达情况请查看发送记录。')
  if (result.status === 'sent') console.log('接收端已确认，本机已保存投递记录。')
  if (result.status === 'skipped') console.log(result.reason)
  if (result.remaining) console.log('还有 ' + result.remaining + ' 条，确认本批后再运行同一命令。')
}

// Account owner must request this separately. Never invoked by a scheduled run.
export async function testBinding(target, { env = process.env, request = fetch, now = Date.now(), execLark } = {}) {
  insist(['feishu', 'wecom', 'douyin', 'pushplus', 'larkbot'].includes(target), '请选择一个已支持的平台。')
  const dest = destination(target, env)
  const text = '春至 · 试收一条\n能看到这句话，说明消息已经到这里了。还没开启定时推送的话，不会继续发。'
  const receipt = await post(request, target, dest, text, digest('probe', target, now), now, execLark)
  return {
    status: target === 'pushplus' ? 'queued' : 'sent',
    ...(receipt?.messageId ? { messageId: receipt.messageId } : {}),
  }
}

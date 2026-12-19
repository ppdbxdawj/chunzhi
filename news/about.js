import { archiveUrl, bj, eventUrl, linkFor, platforms, siteUrl, validate } from './core.js'
import { isPair, selectStories, summarize } from './period.js'
import { parseCheck } from './reader.js'
import { validateChannel } from './channels.js'
import { sourceReport } from './sources.js'
import { fetchDataResponse } from './data-client.js'

const $ = (s) => document.querySelector(s)
const set = (selector, text) => {
  $(selector).textContent = text
}
const hour = 3600000
const dateLabel = (t) => bj(t).replace('T', ' ')
const shortTime = (t) => dateLabel(t).slice(5).replace('-', '/')
const issueURL = 'https://github.com/ppdbxdawj/chunzhi/issues/new'
const reasons = new Map([
  [
    'fix',
    {
      name: '纠错',
      advice: '把需要改的那一句和你找到的出处放在一起，方便我们回去核对。',
      lines: ['我看到的内容', '建议改成', '可供核对的公开出处'],
    },
  ],
  [
    'recommend',
    {
      name: '推荐原帖',
      advice:
        '剪辑、长评、老物料都欢迎。视频可以写到几分几秒。拿不准链接里有没有个人信息时，只写平台、作者公开昵称和作品名就好。',
      lines: ['平台和作品名', '原作者公开昵称', '想推荐的片段或理由', '原帖公开地址（选填）'],
    },
  ],
  [
    'broken',
    {
      name: '链接失效',
      advice: '一条话题里可能有好几个视角。写下打不开的按钮名和页面提示就够了。',
      lines: ['打不开的链接名称', '打开时显示什么', '新的公开地址（选填）'],
    },
  ],
  [
    'remove',
    {
      name: '申请撤下',
      advice:
        '选中对应条目，说明想撤下链接、摘要还是整条内容。无需重贴原作或解释私人原因，也请不要上传任何证明材料。',
      lines: ['希望撤下的部分', '补充说明（选填）'],
    },
  ],
])
const groups = new Map([
  ['story', '新糖'],
  ['archive', '补片'],
  ['event', '日历'],
])

// Only a pair of known parameter names is accepted. A valid shape alone never
// authorizes prefill. The ID must also match the validated public snapshot.
function requestedItem() {
  if (!location.search) return null
  const q = new URLSearchParams(location.search)
  const kind = q.get('kind')
  const id = q.get('topic')
  if ([...q].length !== 2 || !groups.has(kind) || !id || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id))
    return false
  return kind + ':' + id
}
const request = requestedItem()
const picker = $('#item')
const draft = $('#draft')
const available = new Map()
let pickedByHand = false
let initialized = false

function makeChoice(kind, row) {
  // The GitHub draft contains only plain labels and one canonical site URL.
  // Don't pass through Markdown, mentions, third-party links, or private query strings.
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(row.id) || typeof row.title !== 'string') return
  const title = row.title.normalize('NFC').trim()
  if (!title || title.length > 120 || /[\p{Cc}\p{Cf}<>]|:\/\/|www\.|token=|cookie=/iu.test(title)) return
  const clean = title.replace(/[@#`*_[\]\\|~&]/g, (s) => String.fromCharCode(s.charCodeAt(0) + 0xfee0))
  const link = kind === 'story' ? linkFor(row) : kind === 'event' ? eventUrl(row.id) : archiveUrl(row.id)
  return { title: clean, group: groups.get(kind), link }
}

function populate(snapshots) {
  const previous = pickedByHand ? picker.value : request
  available.clear()
  while (picker.children.length > 1) picker.lastElementChild.remove()
  const missing = []
  for (const [kind, name] of groups) {
    const source = snapshots[kind]
    if (!source) {
      missing.push(name)
      continue
    }
    const group = document.createElement('optgroup')
    group.label = name
    for (const row of source.items) {
      const choice = makeChoice(kind, row)
      if (!choice) continue
      const key = kind + ':' + row.id
      available.set(key, choice)
      group.append(new Option(choice.title, key))
    }
    picker.append(group)
  }
  picker.value = available.has(previous) ? previous : ''
  const invalid = previous === false || (previous && !available.has(previous))
  if (invalid) set('#targetNote', '没找到能核对的条目。可以从清单重选，或在草稿里说明位置。')
  else if (missing.length) set('#targetNote', missing.join('、') + '清单暂时没读到，刷新记录后可以重试。')
  else set('#targetNote', picker.value ? '已选好条目，草稿里附了它的站内链接。' : '')
  updateDraft()
  if (!initialized && request !== null) $('#feedback').scrollIntoView()
  initialized = true
}

function updateDraft() {
  const reason = reasons.get($('input[name="reason"]:checked')?.value) || reasons.get('fix')
  const item = available.get(picker.value)
  const subject = item ? item.group + ' · ' + item.title : '春至'
  const title = '【' + reason.name + '】' + subject
  const body = [
    '站内链接　' + (item?.link || siteUrl),
    '',
    ...reason.lines.map((line) => line + '　＿＿＿＿'),
  ].join('\n')
  draft.value = title + '\n' + body
  $('#issue').href = issueURL + '?' + new URLSearchParams({ title, body })
  set('#advice', reason.advice)
  set('#copyStatus', '')
}

picker.addEventListener('change', () => {
  pickedByHand = true
  set('#targetNote', '')
  updateDraft()
})
$('fieldset').addEventListener('change', updateDraft)
$('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(draft.value)
    set('#copyStatus', '草稿已复制。发出去之前，记得把空白处补上。')
  } catch {
    draft.focus()
    draft.select()
    draft.setSelectionRange(0, draft.value.length)
    set('#copyStatus', '已选中草稿。长按文字选择复制，或按 Ctrl / ⌘ 和 C。')
  }
})
updateDraft()
$('#composer').hidden = false

async function read(file, check) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const res = await fetchDataResponse(file, { cache: 'no-store', credentials: 'omit', signal: controller.signal })
    return check(await res.json())
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

let current
function showDesk() {
  if (!current) return
  const { story, archive, event, directory, checks } = current
  const now = Date.now()
  const round = checks?.[0]
  const last = round && (!story || round.checked >= story.checked) ? round : null
  const checked = last?.checked || story?.checked
  const totals = story && summarize(story.items)
  const recent = story && selectStories(story, { period: '24h' }, now)
  const recentStats = recent && summarize(recent)
  $('#counts').hidden = !story
  $('#summary').hidden = !story
  $('#feedNote').hidden = !!story
  if (story) {
    set('#topics', recentStats.topics)
    set('#pairs', recent.filter(isPair).length)
    set('#links', recentStats.links)
    set('#window', shortTime(now - 24 * hour) + ' 至 ' + shortTime(now) + ' · 北京时间')
    const note = !recentStats.links ? '这段时间还没收录到原帖。' : ''
    set(
      '#summary',
      note +
        '新糖列表里一共收了 ' +
        totals.topics +
        ' 个话题、' +
        totals.links +
        ' 条原帖。双人相关也包括粉丝剪辑和旧片回看。',
    )
  } else {
    set('#feedNote', '暂时没能读到新糖列表，先不显示统计数字。稍后可以刷新记录。')
  }
  const messages = []
  if (checked) {
    messages.push(
      dateLabel(checked) +
        '（北京时间）' +
        (last?.kind === 'manual' ? '人工核对' : last ? '定时检查' : '核对新糖列表') +
        '。',
    )
    if (last)
      messages.push(
        last.added || last.revised
          ? '这次新收 ' + last.added + ' 个话题，修订 ' + last.revised + ' 个。'
          : '这次没有新收或修订的话题。',
      )
    if (story && last && story.checked !== last.checked)
      messages.push('话题数字来自 ' + shortTime(story.checked) + ' 的列表。')
    if (now - Date.parse(checked) > 2 * hour) messages.push('这份检查记录已经超过两小时。')
  } else messages.push('新糖的检查记录暂时没读到。')
  set('#checked', messages.join(''))
  const tbody = $('#platforms tbody')
  tbody.replaceChildren()
  const states = last?.sources || story?.sources
  $('#platforms').hidden = !states
  if (states)
    for (const platform of platforms) {
      const row = tbody.insertRow()
      const label = document.createElement('th')
      label.scope = 'row'
      label.textContent = platform
      row.append(label)
      const state = row.insertCell()
      state.textContent = states[platform]
      if (['暂时受限', '未完成'].includes(states[platform])) state.className = 'limited'
      row.insertCell().textContent = recentStats?.byPlatform[platform] ?? '—'
      row.insertCell().textContent = totals?.byPlatform[platform] ?? '—'
    }
  if (directory) {
    const stale = directory.items.filter((x) => x.stale).length
    const warning = stale ? '其中 ' + stale + ' 个目录没能及时核对，点进去可以看各自上一次读到的时间。' : ''
    set(
      '#directory',
      '追更页单独记着 ' +
        directory.count +
        ' 个公开目录。最近检查于 ' +
        dateLabel(directory.checked) +
        '（北京时间）。' +
        warning +
        '目录变动和新糖列表分开统计。',
    )
  } else set('#directory', '这次没读到目录状态，可以去追更页逐一查看。')
  const extra = []
  if (archive) extra.push('补片 ' + archive.items.length + ' 条')
  if (event) extra.push('日历 ' + event.items.length + ' 项')
  set('#shelves', extra.length ? '此外还收了' + extra.join('，') + '。' : '')
}

const refresh = $('#refresh')
async function load() {
  if (refresh.disabled) return
  refresh.disabled = true
  refresh.textContent = '正在刷新…'
  const [story, archive, event, directory, checks] = await Promise.all([
    read('feed.json', validate),
    read('archive.json', (doc) => validateChannel(doc, 'archive')),
    read('events.json', (doc) => validateChannel(doc, 'events')),
    read('sources.json', (doc) => sourceReport(doc)),
    read('checks.json', parseCheck),
  ])
  current = { story, archive, event, directory, checks }
  showDesk()
  populate(current)
  refresh.disabled = false
  refresh.textContent = '刷新记录 ↻'
}
refresh.hidden = false
$('#feedNote').hidden = false
refresh.addEventListener('click', load)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') showDesk()
})
setInterval(() => {
  if (!document.hidden) showDesk()
}, 60000)
load()

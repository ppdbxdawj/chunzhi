import {
  chinaDay,
  localStamp,
  validDay,
  updateBoard,
  boardReport,
  joinSamples,
  searchURL,
  hourlyURL,
  rollupURL,
  liveURL,
} from './weibo.js'
import { fetchDataJson } from './data-client.js'
const $ = (id) => document.querySelector(id)
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const day = 86400000
const args = new URLSearchParams(location.search)
const whoNames = { both: '双人', bai: '白小纯', qing: '青稚', all: '全部' }
let who = Object.hasOwn(whoNames, args.get('who')) ? args.get('who') : 'both'
let pick = validDay(args.get('date'))
  ? args.get('date')
  : args.get('window') === 'today'
    ? 'today'
    : args.get('window') === 'yesterday'
      ? 'yesterday'
      : 'recent'
let date,
  sort = false,
  version = 0,
  busy = true,
  stamp = 0,
  missed = 0,
  got = 0
const key = 'cz1.weibo.v1'
const local = () => {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}
let pack = joinSamples([local()])
$('#q').value = (args.get('q') || '').slice(0, 50)
const fmt = (t) => (t ? localStamp(t).slice(5).replace('-', '/') : '暂无记录')
const link = (url, txt) =>
  '<a target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + esc(txt) + ' ↗</a>'
function related(name) {
  if (/忘了告诉青稚/.test(name)) return '<a href="../archive/?archive=v-slower">青稚聊和好 →</a>'
  if (/毯子|泪海/.test(name)) return '<a href="../milestones/#tears">找第五期原片 →</a>'
  if (/袁记|云饺/.test(name)) return '<a href="../milestones/#dumplings">直播回顾 →</a>'
  if (/雪山/.test(name)) return '<a href="../milestones/#snow">雪山谈心 →</a>'
  if (/叫青稚庆波/.test(name)) return '<a href="../?id=calling">听他喊庆波 →</a>'
  if (/换位置|彩排/.test(name)) return '<a href="../moments/?moment=find-suk">彩排换位 →</a>'
  if (/刺激杯|远点三杀|白小纯此生从此分明了/.test(name))
    return '<a href="../moments/?moment=two-lineups">看两队首发 →</a>'
  if (/竞燃之夜/.test(name)) return '<a href="../archive/?archive=p-gala">当晚造型 →</a>'
  return ''
}
function refreshDate() {
  const now = Date.now()
  date =
    pick === 'today'
      ? chinaDay(now)
      : pick === 'yesterday'
        ? chinaDay(now - day)
        : pick === 'recent'
          ? undefined
          : pick
  $('#day').max = chinaDay(now)
  $('#day').value = date || ''
  $('#choose').textContent = validDay(pick) ? pick.slice(5).replace('-', '/') + ' ↓' : '选日期 ↓'
  for (const b of document.querySelectorAll('[data-window]'))
    b.setAttribute('aria-pressed', pick === b.dataset.window)
}
function url() {
  const u = new URL(location.href)
  u.search = ''
  u.searchParams.set('who', who)
  if (validDay(pick)) u.searchParams.set('date', pick)
  else if (pick !== 'recent') u.searchParams.set('window', pick)
  if ($('#q').value.trim()) u.searchParams.set('q', $('#q').value.trim())
  history.replaceState(null, '', u)
}
function trail(i) {
  const details = i.records
    .slice(0, 80)
    .map((t) => {
      const daily = t.kind === 'day'
      const src = daily ? rollupURL(chinaDay(t.at)) : t.kind === 'hour' ? hourlyURL(t.at) : liveURL
      const mark = daily ? '当日汇总' : t.kind === 'hour' ? '整点前 50' : '快照前 20'
      const at = daily ? chinaDay(t.at).slice(5).replace('-', '/') + ' 汇总' : fmt(t.at)
      return (
        '<li><time>' +
        at +
        '</time><span>' +
        (daily ? '最高' : '') +
        '第 ' +
        t.rank +
        '</span>' +
        link(src, mark) +
        '</li>'
      )
    })
    .join('')
  return (
    '<div class="trail"><div class="outlets">' +
    link(searchURL(i.title), '去微博搜这个词') +
    related(i.title) +
    '</div><ol>' +
    details +
    '</ol>' +
    (i.records.length > 80 ? '<p>先列最近 80 次，选定日期可细看。</p>' : '') +
    (i.records.some((r) => r.kind === 'fast')
      ? '<p>快照链接会随榜单更新，时间和名次以这里存下的那次为准。</p>'
      : '') +
    '</div>'
  )
}
function render() {
  const r = boardReport(pack, { date, who, q: $('#q').value.trim(), limit: 500, spoilers: true })
  for (const b of document.querySelectorAll('[data-who]'))
    b.setAttribute('aria-pressed', who === b.dataset.who)
  $('#order').textContent = sort ? '最高名次 ↓' : '最近看到 ↓'
  $('#count').textContent = whoNames[who] + ' · ' + r.count + ' 个热搜词'
  $('#results').setAttribute('aria-busy', String(busy))
  $('#refresh').disabled = busy
  $('#refresh').textContent = busy ? '读取中…' : '刷新 ↻'
  const hidden = $('#shield').checked
  if (sort) r.items.sort((a, b) => a.best - b.best || b.last - a.last)
  else r.items.sort((a, b) => b.last - a.last || a.best - b.best)
  const expanded = new Set([...document.querySelectorAll('#results details[open]')].map((x) => x.dataset.key))
  const html = r.items
    .map((i) => {
      const mask = hidden && i.spoiler
      const id = mask ? 'covered-' + i.last + '-' + i.best + '-' + i.who : esc(i.title)
      const crest = i.current ? '前 20 快照第 ' + i.current + ' · ' : ''
      const line =
        '<span><strong>' +
        (mask ? '含赛况，点开查看' : esc(i.title)) +
        '</strong><small>' +
        esc(whoNames[i.who]) +
        '　' +
        crest +
        fmt(i.last) +
        '</small></span>'
      return (
        '<details data-key="' +
        id +
        '"' +
        (expanded.has(id) ? ' open' : '') +
        '><summary><span class="number ' +
        (i.best <= 3 ? 'top' : '') +
        '"><small>最高</small>' +
        i.best +
        '</span>' +
        line +
        '</summary>' +
        (mask ? '<p class="reveal">' + esc(i.title) + '</p>' : '') +
        trail(i) +
        '</details>'
      )
    })
    .join('')
  const matches = r.suggestions
    .map((i) => {
      const u = new URLSearchParams({ date: i.date, who: i.who, q: $('#q').value.trim() })
      return (
        '<a class="previous" href="./?' +
        esc(u.toString()) +
        '">翻到 ' +
        i.date +
        ' · ' +
        whoNames[i.who] +
        ' →</a>'
      )
    })
    .join('')
  $('#results').innerHTML =
    html ||
    '<div class="nothing">' +
      (busy
        ? '正在查这段时间的记录…'
        : r.emptyCoverage
          ? '这段时间的榜单暂时没读到。'
          : $('#q').value
            ? '这段时间没有匹配的词。'
            : '读到的榜单里暂时没有这一组。') +
      (matches ? '<p>保存过的榜单里还有匹配的词</p>' + matches : '') +
      (busy ? '' : '<button id="widen">看近两天的全部词条 →</button>') +
      '</div>'
  $('#time').innerHTML =
    (date
      ? ''
      : '<dt>前 20 快照</dt><dd>' +
        fmt(r.fast) +
        '</dd><dt>前 50 整点榜</dt><dd>' +
        fmt(r.hourly) +
        '</dd>') +
    '<dt>' +
    (date ? date.slice(5) : '近 48 小时') +
    '</dt><dd>整点榜 ' +
    r.hours +
    ' 份</dd>'
  const stale = !date && (!r.fresh || !r.hourly || Date.now() - r.hourly > 2 * 3600000)
  const delayed = stale || r.emptyCoverage || !!missed
  const short = (t) => (t && chinaDay(t) === chinaDay(Date.now()) ? fmt(t).slice(-5) : fmt(t))
  $('#signal').dataset.warn = delayed && !busy ? 'yes' : 'no'
  $('#signal').textContent =
    (date
      ? date + ' · ' + r.hours + ' 份整点榜'
      : '前 20 · ' + short(r.fast) + '　前 50 · ' + short(r.hourly)) +
    (busy ? '　核对中…' : delayed ? '　部分缺失 ↓' : '　北京时间 ↓')
  $('#note').textContent = busy
    ? '正在核对榜单，先看已有记录。'
    : r.emptyCoverage
      ? '暂无可用档案，不能据此判断有没有上榜。'
      : stale
        ? '部分榜单更新较慢，先看已有记录。'
        : missed && !got
          ? '这次未能刷新，保留此前的记录。'
          : missed
            ? '部分时段没有取到，已保留能读到的榜单。'
            : date
              ? '按北京时间整理。'
              : '北京时间 · 同一词条合并显示。'
}
async function refresh() {
  const v = ++version
  refreshDate()
  busy = true
  render()
  let timer
  try {
    const run = await updateBoard({
      base: pack,
      date,
      timeout: 22000,
      progress: (data) => {
        if (v !== version) return
        pack = joinSamples([pack, data])
        if (!timer)
          timer = setTimeout(() => {
            timer = null
            if (v === version) render()
          }, 350)
      },
    })
    if (v !== version) return
    got = run.loaded
    missed = run.failed
    pack = joinSamples([pack, run.pack, local()])
    try {
      localStorage.setItem(key, JSON.stringify(pack))
    } catch {}
  } catch {
    missed = 1
    got = 0
  } finally {
    clearTimeout(timer)
    if (v === version) {
      busy = false
      stamp = Date.now()
      render()
    }
  }
}
function changeDate(k) {
  pick = k
  $('#q').value = ''
  url()
  refresh()
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.who) {
    who = b.dataset.who
    url()
    render()
  }
  if (b.dataset.window) changeDate(b.dataset.window)
  if (b.id === 'order') {
    sort = !sort
    render()
  }
  if (b.id === 'widen') {
    who = 'all'
    changeDate('recent')
  }
  if (b.id === 'refresh' && !busy) refresh()
})
$('#day').onclick = (e) => {
  if (e.target.showPicker) {
    try {
      e.target.showPicker()
    } catch {}
  }
}
$('#day').onchange = (e) => {
  if (validDay(e.target.value)) changeDate(e.target.value)
}
$('#q').oninput = () => {
  render()
  url()
}
$('#shield').onchange = render
refreshDate()
render()
const seed = fetchDataJson('weibo-sample.json', { cache: 'no-cache', credentials: 'omit' })
  .then((s) => {
    pack = joinSamples([pack, s])
    render()
  })
  .catch(() => {})
await Promise.race([seed, new Promise((done) => setTimeout(done, 1700))])
if (!version) refresh()
function tick() {
  if (document.hidden || busy) return
  if (
    Date.now() - stamp >= 600000 ||
    (pick === 'today' && date !== chinaDay(Date.now())) ||
    (pick === 'yesterday' && date !== chinaDay(Date.now() - day))
  )
    refresh()
}
document.addEventListener('visibilitychange', tick)
setInterval(tick, 30000)

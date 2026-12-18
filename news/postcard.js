import { validate } from './core.js'
import { validateChannel } from './channels.js'
import { sceneIndex, assertScenes, cleanProgress, stepKey, findScenes } from './discovery.js'
import { covers, cardKey, readCard, cardLink, cleanCards, cardTitle } from './cards.js?v=2'
import { fetchDataJson } from './data-client.js'
const $ = (s) => document.querySelector(s)
const esc = (t) =>
  String(t).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const num = (n) => String(n).padStart(2, '0')
function refPlatform(rawUrl, basis) {
  const u = String(rawUrl || '')
  if (/mgtv\.com/i.test(u)) return { name: '芒果TV正片', kind: 'official' }
  if (/weibo\.com|sina\./i.test(u)) return { name: '微博 / 官图', kind: 'official' }
  if (/hupu\.com/i.test(u)) return { name: '虎扑档案', kind: 'official' }
  if (/qq\.com/i.test(u)) return { name: '赛事报道', kind: 'official' }
  if (/bilibili\.com/i.test(u)) return { name: 'B站切片', kind: 'fan' }
  if (/douyin\.com/i.test(u)) return { name: basis === '索引' ? '抖音二创' : '抖音', kind: 'fan' }
  if (/douban\.com/i.test(u)) return { name: '豆瓣整理', kind: 'fan' }
  if (/xiaohongshu\.com|rednote\.com/i.test(u)) return { name: '小红书', kind: 'fan' }
  return { name: '公开出处', kind: 'official' }
}
let db = [],
  current,
  key,
  entries = [],
  cover = 0,
  onlySaved = false,
  timer,
  drawing = 0,
  url = '',
  file,
  available = true
let album = [],
  prog = cleanProgress()
function readLocal() {
  if (!available) return
  try {
    album = cleanCards(JSON.parse(localStorage.getItem('cz1.cards')))
    prog = cleanProgress(JSON.parse(localStorage.getItem('cz1.scenes')))
  } catch {
    available = false
  }
}
function write(k, v) {
  try {
    localStorage.setItem('cz1.' + k, JSON.stringify(v))
  } catch {
    available = false
  }
  if (!available) toast('浏览器没有开放存储，只在本次打开时保留。')
}
function toast(s) {
  clearTimeout(timer)
  const el = $('#toast')
  ;($('#preview').open ? $('#preview') : document.body).append(el)
  el.textContent = s
  el.hidden = false
  timer = setTimeout(() => (el.hidden = true), 2200)
}
function screen(name) {
  $('#more').hidden = name !== 'reader'
  $('#warning').hidden = name !== 'reader'
  for (const id of ['reader', 'builder', 'album', 'loading']) $('#' + id).hidden = name !== id
  scrollTo(0, 0)
}
function renderContext(info) {
  const box = $('#cardContext')
  if (!box) return
  const hasBunny = info.entries.some((x) => x.id === 'little-white')
  const totalSteps = info.entries.reduce((n, m) => n + m.steps.length, 0)
  if (hasBunny) {
    box.hidden = false
    box.innerHTML =
      '<div class="ctxLine"><strong>现实代表物：</strong>小纯是刺猬「纯仔」，青稚是兔子「兔稚」</div>' +
      '<div class="ctxLine"><strong>节目绘本里：</strong>兔子偏偏叫「小白」，刺猬偏偏叫「小刺」——刚好反过来</div>'
  } else {
    box.hidden = false
    box.innerHTML = `<div class="ctxLine">共收 <strong>${info.entries.length} 组名场面 · ${totalSteps} 段出处</strong>，按推荐观看顺序排好，点开外链看完可回来打勾。</div>`
  }
}
function openCard(s, replace = true) {
  const info = readCard(s, db)
  if (!info || !info.entries.length) {
    key = null
    current = null
    screen('loading')
    $('#loading').innerHTML = '这份片单已经找不到了。<a href="./">去挑一份 →</a>'
    return
  }
  key = s
  current = info
  const theme = covers[info.cover]
  if (replace) history.replaceState(null, '', './?s=' + key)
  document.title = cardTitle(info.entries) + ' · 春至纯稚片单'
  $('#hero').className = 'image art pos' + info.cover
  $('#hero').setAttribute('aria-label', theme.name + ' · 一只戴眼镜的兔子和一只刺猬')
  $('#title').textContent = cardTitle(info.entries)
  $('#number').textContent = 'NO. ' + num(info.cover + 1)
  $('#blurb').textContent = info.entries.map((x) => x.group).every((x) => x === info.entries[0].group)
    ? info.entries[0].group + ' · 共 ' + info.entries.length + ' 组名场面'
    : '朋友挑好顺序的 ' + info.entries.length + ' 组纯稚名场面'
  renderContext(info)
  $('#share').disabled = !!info.missing
  $('#warning').textContent = info.missing
    ? '有 ' + info.missing + ' 组未取到或已撤下，其余内容可照常观看。点「换几段」可重新生成小卡。'
    : ''
  $('#routes').innerHTML = info.entries
    .map(
      (m, i) =>
        '<section class="row"><h3><b>' +
        num(i + 1) +
        '</b>' +
        esc(m.name) +
        '</h3><p>' +
        esc(m.hook) +
        '</p><details ' +
        (!i ? 'open' : '') +
        '><summary><span>' +
        m.steps.length +
        ' 段原片与讨论</span><small>' +
        esc(m.steps.map((t) => t.type).join(' → ')) +
        '</small></summary>' +
        m.steps
          .map((t, idx) => {
            const linksHtml = t.refs
              .map((l) => {
                const plat = refPlatform(l.url, l.basis)
                return (
                  '<a class="stepLink" rel="noreferrer noopener" target="_blank" href="' +
                  esc(l.url) +
                  '"><em class="platTag ' +
                  plat.kind +
                  '">' +
                  esc(plat.name) +
                  '</em><span>' +
                  esc(l.label) +
                  ' ↗</span></a>'
                )
              })
              .join('')
            return (
              '<div class="step"><div class="stepHead"><span>第 ' +
              (idx + 1) +
              ' 步 · ' +
              esc(t.type) +
              (t.at ? ' · ' + esc(t.at) : '') +
              '</span><button data-check="' +
              esc(stepKey(t)) +
              '"></button></div><p>' +
              esc(t.why) +
              '</p><div class="stepLinks">' +
              linksHtml +
              '</div></div>'
            )
          })
          .join('') +
        '<a class="plain groupLink" href="../moments/?moment=' +
        encodeURIComponent(m.id) +
        '">在春至打开这组完整资料 →</a></details></section>',
    )
    .join('')
  screen('reader')
  refresh()
}
function progressText(items, watchedSteps) {
  const keys = [...new Set(items.flatMap((m) => m.steps.map(stepKey)))]
  const seen = keys.filter((id) => watchedSteps.has(id)).length
  if (!keys.length) return ''
  return seen === keys.length
    ? '已看完 · ' + seen + ' 段'
    : seen
      ? '已看 ' + seen + ' / ' + keys.length + ' 段'
      : '共 ' + keys.length + ' 段'
}
function refresh() {
  readLocal()
  if (!current) return
  const saved = album.includes(key)
  const watchedSteps = new Set(prog.steps)
  $('#recommend').innerHTML = covers
    .map((c, i) => {
      const items = preset(i)
      if (
        items.length !== c.ids.length ||
        (items.length === current.entries.length && items.every((m, n) => m.id === current.entries[n].id))
      )
        return ''
      return (
        '<a href="./?s=' +
        cardKey(i, items) +
        '"><span class="art pos' +
        i +
        '"></span><span><strong>' +
        esc(c.line) +
        '</strong><small>' +
        esc(items[0].group) +
        ' · ' +
        progressText(items, watchedSteps) +
        '</small></span></a>'
      )
    })
    .join('')
  $('#save').textContent = saved ? '已收藏 ✓' : '收藏片单'
  $('#save').setAttribute('aria-pressed', saved)
  $('#showSaved').textContent = '我的片单' + (album.length ? ' ' + album.length : '')
  const buttons = [...document.querySelectorAll('[data-check]')],
    seen = new Set()
  for (const b of buttons) {
    const hit = watchedSteps.has(b.dataset.check)
    b.textContent = hit ? '✓ 已看完' : '○ 记为看完'
    b.setAttribute('aria-pressed', hit)
    b.closest('.step').classList.toggle('done', hit)
    seen.add(b.dataset.check)
  }
  const n = [...seen].filter((x) => watchedSteps.has(x)).length
  const watched = $('#watched')
  watched.hidden = !seen.size
  watched.max = seen.size || 1
  watched.value = n
  $('#counts').textContent =
    n === seen.size && seen.size > 0
      ? `这份片单的 ${seen.size} 段你都补完啦。`
      : `已看 ${n} / ${seen.size} 段 · 点开原帖看完后，点右上角「记为看完」留个书签。`
  $('#resume').hidden = n === 0 || n === seen.size
  const startBtn = $('#startRead')
  if (startBtn) {
    const nextIdx = buttons.findIndex((b) => b.getAttribute('aria-pressed') === 'false')
    startBtn.textContent =
      n === 0
        ? '顺着看第 1 段 ↓'
        : nextIdx >= 0
          ? `接着看第 ${nextIdx + 1} 段 ↓`
          : '已全部看完 · 重温 ↓'
  }
}
function jumpToNextStep() {
  refresh()
  const next = $('[data-check][aria-pressed="false"]') || $('[data-check]')
  if (!next) return
  const det = next.closest('details')
  if (det) det.open = true
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  next.closest('.step')?.scrollIntoView({ behavior, block: 'center' })
}
$('#routes').onclick = (e) => {
  const t = e.target.closest('[data-check]')
  if (!t) return
  readLocal()
  const k = t.dataset.check
  prog.steps = prog.steps.includes(k) ? prog.steps.filter((x) => x !== k) : prog.steps.concat(k).slice(-1500)
  write('scenes', prog)
  refresh()
}
$('#resume').onclick = jumpToNextStep
if ($('#startRead')) $('#startRead').onclick = jumpToNextStep
$('#save').onclick = () => {
  readLocal()
  if (!album.includes(key) && album.length >= 50) return toast('已经存了 50 张。先移除一张再来。')
  album = album.includes(key) ? album.filter((k) => k !== key) : [key, ...album]
  write('cards', album)
  toast(album.includes(key) ? '已收进「我的片单」' : '已移出收藏')
  refresh()
}
function shelf() {
  readLocal()
  const watchedSteps = new Set(prog.steps)
  screen('album')
  $('#shelf').innerHTML =
    album
      .map((s) => {
        const pack = readCard(s, db)
        return (
          '<div><a href="./?s=' +
          s +
          '"><span class="art pos' +
          pack.cover +
          '"></span><span><strong>' +
          esc(cardTitle(pack.entries)) +
          '</strong><small>' +
          esc(pack.entries.map((t) => t.name).join(' / ') || '暂时无法加载') +
          '</small><em>' +
          progressText(pack.entries, watchedSteps) +
          '</em></span></a><button aria-label="移出片单" data-remove="' +
          s +
          '">移除</button></div>'
        )
      })
      .join('') || '<p>还没有收藏片单。<a href="./">先看一张推荐片单 →</a></p>'
}
$('#shelf').onclick = (e) => {
  const s = e.target.dataset.remove
  if (!s) return
  readLocal()
  album = album.filter((x) => x !== s)
  write('cards', album)
  shelf()
}
let previousScreen = 'reader',
  previousY = 0
$('#showSaved').onclick = () => {
  if (!$('#album').hidden) return
  previousScreen = !$('#builder').hidden ? 'builder' : current ? 'reader' : 'loading'
  previousY = scrollY
  shelf()
}
$('#closeSaved').onclick = () => {
  screen(previousScreen)
  refresh()
  if (new URLSearchParams(location.search).has('album')) history.replaceState(null, '', './')
  scrollTo(0, previousY)
}
function editor(blank = false) {
  cover = current.cover
  entries = blank ? [] : current.entries.slice()
  onlySaved = false
  $('#finder').value = ''
  screen('builder')
  updateEditor()
}
function updateEditor() {
  const picked = (m) => entries.some((x) => x.id === m.id)
  $('#themes').innerHTML = covers
    .map(
      (c, i) =>
        '<button data-cover="' +
        i +
        '" aria-pressed="' +
        (cover === i) +
        '"><span class="art pos' +
        i +
        '"></span>' +
        c.name +
        '</button>',
    )
    .join('')
  $('#amount').textContent = entries.length + ' / 4'
  $('#done').disabled = !entries.length
  $('#selected').innerHTML =
    entries
      .map(
        (t, i) =>
          '<li><b>' +
          num(i + 1) +
          '</b><span>' +
          esc(t.name) +
          '</span><button aria-label="上移第 ' +
          (i + 1) +
          ' 组" data-up="' +
          i +
          '" ' +
          (!i ? 'disabled' : '') +
          '>↑</button><button aria-label="移除第 ' +
          (i + 1) +
          ' 组" data-del="' +
          i +
          '">×</button></li>',
      )
      .join('') || '<li>从下方挑一到四组名场面即可。</li>'
  $('#useSaved').textContent = onlySaved ? '显示全部' : '从收藏里挑'
  const q = $('#finder').value.trim()
  const options = (q ? findScenes(db, q) : db).filter((m) => !onlySaved || prog.saved.includes(m.id))
  $('#picker').innerHTML =
    options
      .map(
        (m) =>
          '<button data-add="' +
          esc(m.id) +
          '" aria-pressed="' +
          picked(m) +
          '"><span>' +
          esc(m.name) +
          '<small>' +
          esc(m.group) +
          ' · ' +
          m.steps.length +
          ' 段</small></span><b>' +
          (picked(m) ? '✓' : '＋') +
          '</b></button>',
      )
      .join('') || '<p>' + (onlySaved ? '没有符合的收藏，试试显示全部。' : '没找到，换个词试试。') + '</p>'
}
$('#finder').oninput = updateEditor
$('#edit').onclick = () => editor()
$('#cancel').onclick = () => openCard(key)
$('#done').onclick = () => {
  if (entries.length) openCard(cardKey(cover, entries))
}
const preset = (number) => covers[number].ids.map((id) => db.find((m) => m.id === id)).filter(Boolean)
$('#builder').onclick = (e) => {
  const b = e.target.closest('button')
  if (!b || ['done', 'cancel'].includes(b.id)) return
  const d = b.dataset
  if ('cover' in d) cover = +d.cover
  if ('up' in d && +d.up > 0) {
    const k = +d.up
    ;[entries[k - 1], entries[k]] = [entries[k], entries[k - 1]]
  }
  if ('del' in d) entries.splice(+d.del, 1)
  if ('add' in d) {
    if (entries.some((t) => t.id === d.add)) entries = entries.filter((t) => t.id !== d.add)
    else if (entries.length < 4) entries.push(db.find((m) => m.id === d.add))
    else return toast('最多放四组，先移走一组吧。')
  }
  if (b.id === 'preset') entries = preset(cover)
  if (b.id === 'useSaved') {
    readLocal()
    onlySaved = !onlySaved
  }
  updateEditor()
}
$('#copy').onclick = $('#copyAgain').onclick = async () => {
  try {
    await navigator.clipboard.writeText(cardLink(key))
    toast('链接复制好了。')
  } catch {
    prompt('长按复制片单链接', cardLink(key))
  }
}
function clearArt() {
  drawing++
  if (url) URL.revokeObjectURL(url)
  file = null
  url = ''
  $('#native').hidden = true
  $('#file').hidden = true
  $('#file').removeAttribute('href')
  $('#art').textContent = ''
}
$('#close').onclick = () => $('#preview').close()
$('#preview').onclose = () => {
  clearArt()
  $('#toast').hidden = true
}
$('#share').onclick = async () => {
  clearArt()
  const g = drawing
  $('#preview').showModal()
  $('#art').textContent = '正在排印片单小卡…'
  try {
    const { drawCard } = await import('./card-art.js?v=4')
    const blob = await drawCard(current.cover, current.entries)
    if (g !== drawing || !$('#preview').open) return
    url = URL.createObjectURL(blob)
    const img = new Image()
    img.src = url
    img.alt = '可扫码打开的纯稚片单'
    $('#art').replaceChildren(img)
    $('#file').href = url
    $('#file').download = '春至-' + covers[current.cover].name + '.png'
    $('#file').hidden = false
    if (typeof File === 'function') {
      file = new File([blob], $('#file').download, { type: 'image/png' })
      $('#native').hidden = !navigator.canShare?.({ files: [file] })
    }
  } catch {
    if (g === drawing && !url) $('#art').textContent = '这次没能生成图片，先复制链接吧。'
  }
}
$('#native').onclick = async () => {
  try {
    await navigator.share({ files: [file] })
  } catch (e) {
    if (e.name !== 'AbortError') toast('可以先下载图片，再转发。')
  }
}
window.addEventListener('storage', ({ key }) => {
  if (key !== null && key !== 'cz1.scenes' && key !== 'cz1.cards') return
  refresh()
  if (!$('#album').hidden) shelf()
})
async function load(name) {
  const d = await fetchDataJson('./' + name + '.json', {
    cache: 'no-cache',
    signal: AbortSignal.timeout?.(20000),
  })
  return name === 'moments' ? assertScenes(d) : name === 'feed' ? validate(d) : validateChannel(d, name)
}
function start() {
  const args = new URLSearchParams(location.search)
  if (args.has('s')) return openCard(args.get('s'), false)
  const m = db.find((x) => x.id === args.get('pick'))
  if (args.has('pick') && !m) return openCard('', false)
  const n = +(args.get('cover') || 0)
  const c = m
    ? Math.max(
        0,
        covers.findIndex((x) => x.ids.includes(m.id)),
      )
    : Number.isInteger(n) && covers[n]
      ? n
      : 0
  const list = m ? [m] : preset(c)
  openCard(cardKey(c, list.length ? list : db.slice(0, 3)), false)
  if (args.has('album')) shelf()
  else if (args.has('edit')) editor(!m && !args.has('cover'))
}
$('#showSaved').disabled = true
try {
  const [moments, feed, events, archive] = await Promise.all(
    ['moments', 'feed', 'events', 'archive'].map(load),
  )
  db = sceneIndex(moments, feed, { events, archive })
  if (!db.length) throw Error()
  $('#showSaved').disabled = false
  start()
} catch {
  screen('loading')
  $('#loading').innerHTML =
    '片单没能加载。<button id="retry">重新打开</button> · <a href="../moments/">先看名场面</a>'
  $('#retry').onclick = () => location.reload()
}

import { snapshot, newSteps, readLog } from '../../../news/story-log.js'
import { icon } from '../../shared/ui-icons.js'
import { day, highlightsUrl, source } from '../../../news/core.js'
import {
  assertScenes,
  sceneIndex,
  recentPicks,
  periods,
  findScenes,
  orderSteps,
  stepKey,
  cleanProgress,
} from '../../../news/discovery.js'
import { openedKey } from '../../../news/reader.js'
import { fetchDataJson } from '../../../news/data-client.js'
import { currentModule } from '../../../news/routes.js'

export function discover({
  getFeed,
  docs,
  get,
  save,
  esc,
  tip,
  copy,
  openSheet,
  mode,
  reportDelay,
  openDate,
  reopenDaily,
  search,
  read,
  localOK,
  refreshSearch,
  onProgress,
}) {
  const $ = (s) => document.querySelector(s),
    sheet = $('#sheet')
  const start = new URL(location.href).searchParams
  let pending = start.has('moment') ? 'scene' : start.get('discover') ||
    (!start.has('report') && ['moments', 'hot', 'issues'].includes(currentModule()) ? currentModule() : '')
  let category = '',
    favorite = false,
    selected = '',
    resumePending = false,
    ordering = 'story',
    hours = start.get('hours') === '168' ? 168 : 48
  let catalog,
    loading = false,
    failed = false,
    table = [],
    backY = 0,
    back = 'moments',
    query = '',
    lastTry = 0
  let progress = cleanProgress(get('scenes', {}))
  // Look up all appearances in catalog order, including the step offset for the archive.
  const appearances = new Map()
  const forItem = (kind, id) => appearances.get(`${kind}:${id}`) || []
  let indexed = {}
  function indexScenes(feed) {
    const { events, archive } = docs()
    if (indexed.feed === feed && indexed.catalog === catalog &&
        indexed.events === events && indexed.archive === archive) return
    table = sceneIndex(catalog, feed, { events, archive })
    indexed = { feed, catalog, events, archive }
    appearances.clear()
    for (const scene of table) {
      scene.steps.forEach(({ kind, id }, stepIndex) => {
        const key = `${kind}:${id}`
        if (!appearances.has(key)) appearances.set(key, [])
        appearances.get(key).push({ scene, stepIndex, total: scene.steps.length })
      })
    }
  }
  let lastMarked = '',
    reported
  const sync = () => {
    if (localOK()) progress = cleanProgress(get('scenes', progress))
  }
  const placed = (k) => progress.saved.includes(k)
  const readStep = (t) => progress.steps.includes(stepKey(t))
  function homeProgress() {
    const result = { count: table.length, saved: 0, resume: null }
    if (!table.length) return result
    // 勾选按时间追加。记录只有片段键，共用片段时优先本次实际勾选的组。
    const positions = new Map(progress.steps.map((key, i) => [key, i]))
    let latest = -1
    for (const { id, name, steps } of table) {
      if (placed(id)) result.saved++
      const seen = steps.map((s) => positions.get(stepKey(s))).filter((i) => i !== undefined)
      if (!seen.length || seen.length === steps.length) continue
      const i = Math.max(...seen)
      if (i > latest || (i === latest && id === lastMarked)) {
        latest = i
        result.resume = { id, name, done: seen.length, total: steps.length }
      }
    }
    return result
  }
  function notifyProgress() {
    if (!onProgress) return
    const state = JSON.stringify([progress, table.map((m) => [m.id, m.name, snapshot(m)])])
    if (state === reported) return
    // 首页回调可能再次调用 update()，先记下已通知的状态。
    reported = state
    onProgress()
  }
  const keep = () => {
    save('scenes', progress)
    if (!localOK()) tip('浏览器没有开放存储，这次关闭后就会清空。')
  }
  let versions = readLog(get('sceneLog', {}), progress.saved)
  const canNote = () => !failed && !loading && !!catalog && !reportDelay()
  const complete = (m) => m && m.steps.length === catalog?.items.find((x) => x.id === m.id)?.steps.length
  function point() {
    const zone = $('#sceneUpdates')
    if (!zone) return
    if (!canNote()) {
      zone.hidden = true
      return
    }
    sync()
    if (localOK()) versions = readLog(get('sceneLog', versions), progress.saved)
    let changed = false
    for (const m of table.filter((m) => placed(m.id) && complete(m))) {
      if (!versions[m.id]) {
        versions[m.id] = snapshot(m)
        changed = true
      }
    }
    if (changed) save('sceneLog', versions)
    const updates = table.filter((m) => placed(m.id) && newSteps(m, versions[m.id]).length)
    zone.hidden = !updates.length
    zone.innerHTML = updates.length
      ? '<button data-changed-scenes>收藏的名场面有后续 · ' + updates.length + ' 组 →</button>'
      : ''
  }
  const delta = (m) => (canNote() && placed(m.id) ? newSteps(m, versions[m.id]) : [])
  const remember = (m) => {
    versions = readLog(get('sceneLog', versions), progress.saved)
    if (canNote() && placed(m.id) && complete(m)) versions[m.id] = snapshot(m)
    save('sceneLog', versions)
    point()
  }
  function restore(x, log) {
    sync()
    const next = cleanProgress(x)
    progress = cleanProgress({
      saved: progress.saved.concat(next.saved),
      steps: progress.steps.concat(next.steps),
    })
    keep()
    versions = readLog({ ...readLog(log, progress.saved), ...versions }, progress.saved)
    save('sceneLog', versions)
    point()
    notifyProgress()
  }
  const compact = (date) => (date?.length === 10 ? date.slice(5).replace('-', '.') : date || '')
  const chosen = () => table.find((m) => m.id === selected)
  const link = (l) =>
    `<a class="sceneOut" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" ${source(l.url) ? `data-open="link" data-key="${esc(openedKey(l))}"` : ''}>${esc(l.label)}${icon('up')}</a>`
  const select = (yes) => `aria-pressed="${!!yes}"`
  const hdr = (s) => `<h3 class="sceneH">${s}</h3>`
  const scope = (k) =>
    `<nav class="sceneTabs" aria-label="发现"><button data-discover="hot" ${select(k === 'hot')}>最近值得看</button><button data-discover="moments" ${select(k === 'moments')}>名场面</button><button data-discover="issues" ${select(k === 'issues')}>往期小报</button></nav>`
  const view = (k, title, html) =>
    openSheet(k, title, `<div class="discovery">${k === 'scene' ? '' : scope(k)}${html}</div>`)
  const notice = () =>
    failed
      ? `<p class="sceneMsg">${catalog ? '专题暂时没能刷新，保留上次的目录。' : '这次没能打开专题目录。'} <button data-scenes-retry>重新加载</button></p>`
      : !catalog
        ? '<p class="sceneMsg" role="status">正在找原片和讨论…</p>'
        : reportDelay()
          ? `<p class="sceneMsg">${esc(reportDelay())}</p>`
          : ''
  const progressText = (m) => {
    const n = m.steps.filter(readStep).length
    return n ? (n === m.steps.length ? '都补完了' : `已看 ${n} / ${m.steps.length}`) : m.steps.length + ' 段'
  }
  const jump = (m) =>
    `<button class="sceneJump" data-moment="${m.id}"><span>${esc(m.name)}</span><small>${progressText(m)}${icon('arrow')}</small></button>`
  function list() {
    const groups = [...new Set(table.map((m) => m.group))]
    const filtered = table.filter((m) => (favorite ? placed(m.id) : !category || m.group === category))
    if (favorite) filtered.sort((a, b) => delta(b).length - delta(a).length)
    const nav = `<div class="sceneFilters"><button data-scene-group="" ${select(!category && !favorite)}>全部</button>${groups.map((x) => `<button data-scene-group="${esc(x)}" ${select(x === category && !favorite)}>${esc(x)}</button>`).join('')}<button data-scene-saved ${select(favorite)}>我收藏的</button></div>`
    const cols = filtered
      .map((m, i) => {
        const first = m.steps[0],
          count = m.steps.filter(readStep).length
        return `<button data-moment="${m.id}" class="sceneCard"><small>${String(i + 1).padStart(2, '0')}　${esc(m.group)}${placed(m.id) ? icon('bookmark') + '已收藏' : ''}${delta(m).length ? '　新进展 ' + delta(m).length : ''}</small><strong>${esc(m.name)}</strong><span>${esc(m.hook)}</span><em>从${esc(first.type)}看起 · ${progressText(m)} <b>${icon('arrow')}</b></em>${count ? `<meter min="0" max="${m.steps.length}" value="${count}" aria-label="已补完">${count}</meter>` : ''}</button>`
      })
      .join('')
    view(
      'moments',
      '名场面',
      notice() +
        `<a class="makeCard" href="../postcard/"><i></i><span>做一张纯稚片单<small>挑几段，换张封面，送给同担。</small></span>${icon('arrow')}</a>` +
        nav +
        (cols
          ? `<div class="sceneGrid">${cols}</div><button class="sceneAll" data-act="shelf" data-book="2">只找一段？翻名场面单篇选集 →</button>`
          : favorite
            ? '<p class="sceneMsg">打开一个名场面，点「收藏这一组」，下次就能在这里接着看。</p>'
            : !notice()
              ? '<p class="sceneMsg">还没有这一类内容。</p>'
              : ''),
    )
  }
  function goToUnread() {
    const step = $('.momentPath li[aria-current="step"]')
    step?.focus({ preventScroll: true })
    step?.scrollIntoView({ block: 'start' })
  }
  function resumeIfReady() {
    if (!resumePending || !chosen()) return
    resumePending = false
    goToUnread()
  }
  function story() {
    const m = chosen()
    const n = `<button class="returnTo" data-scene-return>${icon('back')}${back === 'hot' ? '最近值得看' : back === 'ask' ? '回到搜索' : back === 'daily' ? '返回纯稚小报' : '全部名场面'}</button>`
    if (!m)
      return view(
        'scene',
        '名场面',
        n + (notice() || '<p class="sceneMsg">这组内容已撤下或链接有误。可以回目录看其他名场面。</p>'),
      )
    const extra = delta(m)
    const sorted = orderSteps(m, ordering)
    const unread = sorted.filter((s) => !readStep(s))
    const [next, following] = unread
    const count = sorted.length - unread.length
    const track = sorted
      .map((s) => `<i class="${s === next ? 'sceneNext' : readStep(s) ? 'sceneWatched' : ''}"></i>`)
      .join('')
    const others = table.filter((t) => t !== m && t.group === m.group)
    const nest = sorted
      .map((s, i) => {
        const done = readStep(s)
        const label = done ? '已看完' : s === next && following ? '看完并继续' : '记为看完'
        const dest = s.kind === 'story' ? '看话题' : s.kind === 'archive' ? '补片页' : '日历详情'
        return `<li class="${done ? 'sceneDone' : ''}" data-node="${s.kind}-${s.id}" ${s === next ? 'aria-current="step" tabindex="-1"' : ''}>
          <div class="sceneNum">${String(i + 1).padStart(2, '0')}</div>
          <div class="sceneStep">
            <div class="sceneType"><span>${extra.includes(s) ? '<strong class="sceneFresh">新进展</strong> · ' : ''}${esc(s.type)} · ${esc(s.at || '日期待补')}</span>
              <a href="${esc(s.locator)}" target="_blank" rel="noopener">${dest}${icon('up')}</a>
            </div>
            <h4>${esc(s.title)}</h4><p>${esc(s.why)}</p>
            <div class="sceneRefs">${s.refs.map(link).join('')}</div>
            <button class="sceneCheck" data-scene-step="${stepKey(s)}" ${select(done)} aria-label="第 ${i + 1} 段，${label}">${icon('check')}${label}</button>
          </div>
        </li>`
      })
      .join('')
    view(
      'scene',
      m.name,
      n +
        notice() +
        `<div class="sceneReading">
 <p class="sceneLede">${esc(m.description)}</p>
 <div class="sceneTools">
   <button data-scene-save ${select(placed(m.id))}>${icon('bookmark')}${placed(m.id) ? '已收藏' : '收藏这一组'}</button>
   <button data-scene-copy aria-label="分享整组，复制链接">${icon('share')}分享整组</button>
   <button data-scene-text>${icon('copy')}复制故事线</button>
   <a class="printCard" href="../postcard/?pick=${m.id}">做成小卡${icon('up')}</a>
 </div>
 ${extra.length ? '<div class="savedUpdate">收藏后，有 ' + extra.length + ' 段新增或更新 <button data-next-fresh>看变化 ↓</button>' + (complete(m) ? '<button data-note-scene>我知道了</button>' : '') + '</div>' : placed(m.id) ? '<p class="sceneFoot">下次有新片段或原帖补充，首页会提醒你。</p>' : ''}
 ${m.id === 'weibo-hot' ? '<a class="readerPath" href="../weibo/">查最近的榜单，或翻到指定日期 →</a>' : ''}
 ${m.id === 'watch-along' ? '<a class="readerPath" href="../watch/">还有 Gray 老师、火树和春知网 →</a>' : ''}
 ${['snow-talk', 'tears-to-snow', 'sixteen-to-spring', 'after-the-transfer'].includes(m.id) ? '<a class="readerPath" href="../milestones/">看大事记 · 捧杯、转会、袁记云饺和雪山 →</a>' : ''}
 <div class="sceneFilters" role="group" aria-label="连看顺序"><button data-flow="story" ${select(ordering === 'story')}>推荐顺序</button><button data-flow="earliest" ${select(ordering === 'earliest')}>最早在前</button><button data-flow="latest" ${select(ordering === 'latest')}>最近在前</button></div>
 <p class="sceneFoot">看完回来勾选，打开原帖不计进度。旧片重剪显示发帖日期。</p>
 <div class="sceneProgress">
   <div role="status">${next ? '已看' : '已看完'} ${count} / ${sorted.length} 段
     <span class="sceneTrack" aria-hidden="true">${track}</span>
   </div>
   ${next ? `<button data-scene-skip>${count ? '接着看' : '看'}第 ${sorted.indexOf(next) + 1} 段${icon('go')}</button>` : '<button data-scene-reset>从头再看</button>'}
 </div>
 <ol class="momentPath">${nest}</ol>
 </div>
 ${others.length ? hdr('接着补') + others.map(jump).join('') : ''}
 <button class="returnTo" data-discover="moments">回到名场面目录 →</button>`,
    )
  }
  function hot() {
    const f = getFeed()
    const picks = recentPicks(f, hours)
    const newCount = picks.filter((t) => read()[t.id] === undefined || read()[t.id] < t.rev).length
    const tabs = `<div class="sceneFilters"><button data-range="48" ${select(hours === 48)}>近 48 小时</button><button data-range="168" ${select(hours === 168)}>近 7 天</button><button data-hot-share>复制清单</button></div>`
    const head = `<p class="sceneMsg">${picks.length ? '挑了 ' + picks.length + ' 个双人话题，' + (newCount ? '还有 ' + newCount + ' 个没标看过。' : '这几篇你都看过了。') : '这个时段还没收进双人话题。'} <button data-show-rule>怎么选的？</button></p>`
    const rows = picks
      .map((t, i) => {
        const related = table.find((m) => m.steps.some((s) => s.kind === 'story' && s.id === t.id))
        const kind =
          t.links.length > 1 ? t.links.length + ' 条原帖' : t.selected ? '编辑推荐' : t.platforms[0]
        return `<li class="hotRow"><span class="sceneNum">${String(i + 1).padStart(2, '0')}</span><div class="sceneStep"><div class="sceneType">${esc(t.tag)} · ${esc(kind)}${read()[t.id] >= t.rev ? ' · 已看' : ''}<time>${compact(t.day)} ${t.at.slice(11, 16)}</time></div><button class="hotTitle" data-act="detail" data-row="${t.id}">${esc(t.text)}${icon('arrow')}</button><div class="sceneRefs">${t.links.map(link).join('')}</div>${related ? `<button class="hotMore" data-moment="${related.id}">顺着看　${esc(related.name)}${icon('go')}</button>` : ''}</div></li>`
      })
      .join('')
    const restricted = Object.keys(f.sources).filter((k) => ['暂时受限', '未完成'].includes(f.sources[k]))
    view(
      'hot',
      '最近值得看',
      tabs +
        head +
        `<div hidden id="hotRule" class="sceneMsg">只选站内收录的双人内容。按原帖时间排，越新越靠前，编辑精选和有多个视角的适当提前。每个话题只出现一次，最多十条。剪辑的发布时间和互动发生的日期可能不同，这里不统计全网播放量。</div>` +
        (rows
          ? `<ol class="momentPath">${rows}</ol>`
          : `<button class="sceneJump" data-discover="moments">从名场面开始补${icon('arrow')}</button>${hours === 48 ? `<button class="sceneJump" data-range="168">把时间放宽到一周${icon('arrow')}</button>` : ''}`) +
        `<p class="sceneFoot">北京时间，原帖核对到 ${esc(f.checked.slice(0, 16).replace('T', ' '))}。${restricted.length ? esc(restricted.join('、')) + '这轮没查全。' : ''}</p>`,
    )
  }
  let month = ''
  function issues() {
    const days = periods(getFeed(), docs())
    const months = [...new Set(days.map((x) => x.date.slice(0, 7)))]
    if (!months.includes(month)) month = months[0]
    const nav = months
      .map(
        (x) =>
          `<button data-issue-month="${x}" ${select(x === month)}>${Number(x.slice(5))} 月${x.slice(0, 4) !== day().slice(0, 4) ? ' · ' + x.slice(0, 4) : ''}</button>`,
      )
      .join('')
    const within = days.filter((x) => x.date.startsWith(month))
    const weeks = new Set()
    const rows = within
      .map((d) => {
        const date = new Date(d.date + 'T00:00:00Z'),
          n = date.getUTCDay()
        date.setUTCDate(date.getUTCDate() - ((n + 6) % 7))
        const mon = date.toISOString().slice(0, 10)
        const week = weeks.has(mon)
          ? ''
          : `<button class="sceneWeek" data-issue-date="${mon}" data-edition="week">${compact(mon)} 这周　看周报 →</button>`
        weeks.add(mon)
        return (
          week +
          `<button class="sceneIssue" data-issue-date="${d.date}" data-edition="day"><b>${compact(d.date)}　周${'日一二三四五六'[n]}</b><span>${d.pairs ? '双人话题 ' + d.pairs + ' 个' : d.topics ? '选手动态' : '图册和活动'}${d.extras && (d.pairs || d.topics) ? ' · 有补片或日程' : ''}${icon('arrow')}</span></button>`
        )
      })
      .join('')
    view(
      'issues',
      '往期小报',
      `<div class="sceneFilters">${nav}</div>${month ? `<button class="monthLead" data-issue-date="${month}-01" data-edition="month">${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月　翻月报 →</button>` : ''}${rows || '<p>暂时还没有往期小报。</p>'}<p class="sceneFoot">只列出有原帖或公开资料的日子，按北京时间排。周报从周一开始。</p>`,
    )
  }
  function draw(keepY = false) {
    const y = sheet.scrollTop
    if (!getFeed()) return
    const active = mode()
    if (active === 'hot') hot()
    if (active === 'moments') list()
    if (active === 'scene') story()
    if (active === 'issues') issues()
    if (keepY) sheet.scrollTop = y
  }
  function update() {
    const f = getFeed()
    if (!f) return
    if (catalog) indexScenes(f)
    point()
    const tease = $('#hotTease')
    if (tease) tease.textContent = recentPicks(f)[0]?.title || '翻翻之前的名场面'
    if (pending && !sheet.open) {
      const page = pending
      pending = null
      if (page === 'scene') {
        selected = start.get('moment')
        story()
      } else if (page === 'moments') list()
      else if (page === 'hot') hot()
      else if (page === 'issues') issues()
    } else if (sheet.open) draw(true)
    if (catalog && !loading) notifyProgress()
    if (sheet.open && mode() === 'scene') resumeIfReady()
  }
  async function load(force = false) {
    if (loading || (!force && Date.now() - lastTry < 300000)) return
    lastTry = Date.now()
    loading = true
    failed = false
    try {
      const raw = await fetchDataJson('./moments.json', { signal: AbortSignal.timeout?.(12000) })
      const doc = assertScenes(raw)
      catalog = doc
      save('sceneCatalog', doc)
    } catch {
      failed = true
      if (!catalog)
        try {
          catalog = assertScenes(get('sceneCatalog', null))
        } catch {}
    } finally {
      loading = false
      update()
      refreshSearch()
    }
  }
  function actions(d, b) {
    if (!getFeed()) return false
    if ('changedScenes' in d) {
      favorite = true
      category = ''
      list()
    } else if ('discover' in d) {
      if (d.discover === 'hot') hot()
      if (d.discover === 'moments') {
        favorite = false
        category = ''
        list()
      }
      if (d.discover === 'issues') issues()
    } else if ('sceneGroup' in d) {
      favorite = false
      category = d.sceneGroup
      list()
    } else if ('sceneSaved' in d) {
      favorite = !favorite
      category = ''
      list()
    } else if ('range' in d) {
      hours = +d.range === 168 ? 168 : 48
      hot()
    } else if ('issueMonth' in d) {
      month = d.issueMonth
      issues()
    } else if ('issueDate' in d) {
      openDate(d.edition, d.issueDate)
    } else if ('showRule' in d) {
      $('#hotRule').hidden = !$('#hotRule').hidden
    } else if ('hotShare' in d) {
      const picks = recentPicks(getFeed(), hours)
      copy(
        [
          '春至 · ' + (hours === 48 ? '近两天' : '近七天') + '值得看的双人话题',
          ...picks.map((t, i) => i + 1 + '. ' + t.text + '\n' + t.links[0].url),
          highlightsUrl(hours),
        ].join('\n'),
      )
    } else if ('sceneResume' in d || 'moment' in d) {
      if (!sheet.open || mode() !== 'scene') {
        back = sheet.open ? mode() : 'moments'
        query = $('.search input')?.value || ''
        backY = sheet.open ? sheet.scrollTop : 0
      }
      sync()
      selected = d.sceneResume ?? d.moment
      resumePending = 'sceneResume' in d
      ordering = 'story'
      story()
      resumeIfReady()
    } else if ('sceneReturn' in d) {
      if (back === 'hot') hot()
      else if (back === 'ask') {
        search(query)
        const origin = [...sheet.querySelectorAll('.matches [data-moment]')].find((b) => b.dataset.moment === selected)
        const focus = origin || $('.search input')
        focus?.focus({ preventScroll: true })
      } else if (back === 'daily' && reopenDaily) reopenDaily()
      else list()
      sheet.scrollTop = backY
    } else if ('scenesRetry' in d) {
      load(true)
      draw(true)
    } else if ('flow' in d) {
      ordering = d.flow
      draw(true)
      $('[data-flow][aria-pressed="true"]')?.focus({ preventScroll: true })
    } else if (mode() === 'scene' && chosen()) {
      const m = chosen()
      if ('sceneSave' in d) {
        sync()
        progress.saved = placed(selected)
          ? progress.saved.filter((x) => x !== selected)
          : [selected, ...progress.saved]
        keep()
        remember(m)
        draw(true)
        notifyProgress()
        $('[data-scene-save]')?.focus({ preventScroll: true })
      } else if ('noteScene' in d) {
        remember(m)
        draw(true)
      } else if ('nextFresh' in d) {
        $('.sceneFresh')?.closest('li')?.scrollIntoView({ block: 'center' })
      } else if ('sceneStep' in d || 'sceneReset' in d) {
        sync()
        const key = d.sceneStep
        const reset = 'sceneReset' in d
        const keys = orderSteps(m, ordering).map(stepKey)
        const unread = keys.filter((k) => !progress.steps.includes(k))
        if (reset ? unread.length : !keys.includes(key)) return false
        const top = b?.getBoundingClientRect?.().top
        if (reset) progress.steps = progress.steps.filter((k) => !keys.includes(k))
        else if (unread.includes(key)) {
          progress.steps = progress.steps.concat(key).slice(-1500)
          lastMarked = m.id
        } else progress.steps = progress.steps.filter((k) => k !== key)
        keep()
        draw(true)
        notifyProgress()
        // 只有「看完并继续」和重看主动跳段，取消勾选或补记其他段时留在原处。
        if (reset || (key === unread[0] && unread.length > 1)) goToUnread()
        else {
          const el = $(`[data-scene-step="${key}"]`)
          if (el && top !== undefined) sheet.scrollTop += el.getBoundingClientRect().top - top
          el?.focus({ preventScroll: true })
        }
      } else if ('sceneCopy' in d) copy(m.href)
      else if ('sceneText' in d)
        copy(
          [
            '春至 · ' + m.name,
            m.hook,
            ...orderSteps(m, ordering).map(
              (s, i) => i + 1 + '. ' + s.why + '\n' + (s.refs[0]?.url || s.locator),
            ),
            m.href,
          ].join('\n'),
        )
      else if ('sceneSkip' in d) goToUnread()
      else return false
    } else return false
    return true
  }
  window.addEventListener('storage', (e) => {
    if (e.key === 'cz1.scenes' || e.key === 'cz1.sceneLog' || e.key === null) {
      if (e.key !== 'cz1.sceneLog' && e.newValue === null && localOK()) progress = cleanProgress(null)
      sync()
      point()
      if (sheet.open) draw(true)
      if (e.key !== 'cz1.sceneLog') notifyProgress()
    }
  })
  return {
    actions,
    load,
    update,
    restore,
    homeProgress,
    catalog: () => catalog,
    versions: () => readLog(versions, progress.saved),
    progress: () => {
      sync()
      return progress
    },
    matches: (q, excludeId) => findScenes(table, q).filter((m) => m.id !== excludeId).slice(0, 4).map(jump).join(''),
    related: id => forItem('story', id).map(({ scene }) => jump(scene)).join(''),
    firstSceneOfStory: id => forItem('story', id)[0]?.scene || null,
    forItem,
  }
}

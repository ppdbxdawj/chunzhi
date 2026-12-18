import { currentModule, isMusicHash, pathFor } from './routes.js'
import { changeNames, playlistRounds, requestEdition, roundTitle } from './playlist.js'

// Only report what the public page actually showed. An observation is not a save time.
function latestRecord({ edition, stories }) {
  if (edition !== 1 || !Array.isArray(stories)) return
  const rounds = playlistRounds(stories)
  const [round, next] = rounds
  if (next?.latest) return {
    at: round.at, who: `${round.who}、${next.who}`, title: '两份歌单都有记录',
    detail: rounds.filter(r => r.latest).map(r => `${r.who} · ${roundTitle(r)}`).join('；'),
  }
  const { at, who, changes: updates } = round
  if (round.feature) return { at, who, ...round.feature, compare: true }
  if (updates.length !== 1) return { at, who, title: roundTitle(round), detail: '按记录时间回看每次变化' }
  const [item] = updates
  if (typeof item.key !== 'string' || !/^[\w-]+$/.test(item.key) ||
      typeof item.title !== 'string' || !item.title.trim()) return
  const summary = {
    at, who, title: `《${item.title}》`, key: item.key,
    detail: '查看原页轨迹与单曲解读',
    badge: item.change !== 'clue' && changeNames[item.change],
  }
  // Only a confirmed head insertion supports an across-the-board position change.
  const range = /此前可见的\s*(\d+)\s*项依次排在第\s*2\s*至\s*(\d+)\s*项。/.exec(item.fact)
  if (item.pagePosition !== 1 || !range || !['clue', 'added', 'returned'].includes(item.change) ||
      !Number.isSafeInteger(+range[2]) || +range[1] < 1 || +range[2] !== +range[1] + 1) return summary
  const before = /从《([^》]+)》开始/.exec(item.fact)?.[1]
  const prior = rounds.filter(r => r.who === who && r.at < at).flatMap(r => r.changes)
  if (!before || before === item.title || !prior.some(s => s.title === before && s.pagePosition === 1)) return summary
  const seen = prior.some(s => s.title === item.title && s.artist === item.artist)
  summary.badge = item.change === 'returned' ? '再次出现' : seen ? '位置变化' : '首次出现'
  summary.detail = `《${before}》#1 → #2，原 1–${range[1]} 项顺延至 2–${range[2]}`
  summary.compare = true
  summary.position = item.pagePosition
  return summary
}

function showRecord(panel, data) {
  const record = latestRecord(data)
  if (!record) return
  const time = panel.querySelector('time')
  time.dateTime = record.at
  time.textContent = `${record.who} · ${record.at.slice(5, 10).replace('-', '.')} ${record.at.slice(11, 16)}`
  time.hidden = false
  if (record.badge) {
    let badge = panel.querySelector('.recordBadge')
    if (!badge) {
      badge = document.createElement('span')
      badge.className = 'recordBadge'
      time.before(badge)
    }
    badge.textContent = record.badge
  } else panel.querySelector('.recordBadge')?.remove()
  const title = panel.querySelector('.recordNote')
  title.textContent = record.title
  if (record.position) {
    const position = document.createElement('span')
    position.textContent = ` · 原页 #${record.position}`
    title.append(position)
  }
  panel.querySelector('p').textContent = record.detail
  const read = panel.querySelector('[data-journal]')
  if (record.key) {
    read.dataset.note = record.key
    read.textContent = '读这首歌'
  } else {
    delete read.dataset.note
    read.textContent = '读解读'
  }
  panel.querySelector('.recordLinks a').textContent = record.compare ? '看对照' : '歌单轨迹'
  panel.classList.add('hasRecord')
}

// The two static links also work without JS or when the latest edition is unavailable.
const panel = document.querySelector('.listening')
if (panel && currentModule() !== 'music') {
  requestEdition()
    .then(data => { if (data && !reader) showRecord(panel, data) })
    .catch(() => {})
}

// A shared entry index for the home reading sheet and global search. Loading
// the home teaser never downloads the React reader or mounts a second header.
let entries
async function notes() {
  if (!entries) {
    const request = Promise.all([import('./music-data.js'), requestEdition()])
      .then(([data, raw]) => data.musicEntries(raw))
    entries = request
    request.catch(() => { if (entries === request) entries = null })
  }
  return entries
}

// Reuse the reader across page changes. Back restores the current tab, while
// a deliberate tap on the homepage can request the newest snapshot again.
let reader
export function mountListening(host, tab) {
  if (reader) {
    if (tab) reader.then(() => host.shadowRoot?.dispatchEvent(new CustomEvent('music-tab', { detail: tab })))
    return
  }
  let initial = tab || 'playlist'
  if (currentModule() === 'music' && isMusicHash(location.hash)) {
    initial = location.hash.slice(1)
    history.replaceState(history.state, '', pathFor('music'))
  }
  host.innerHTML = '<p role="status">正在打开纯稚听歌记…</p>'
  const onEdition = stories => {
    entries = null
    if (panel) showRecord(panel, { edition: 1, stories })
  }
  reader = Promise.all([import('./music-view.js'), requestEdition()])
    .then(([{ mountMusic }, raw]) => mountMusic(host, initial, onEdition, { raw, request: requestEdition }))
    .catch(() => {
      reader = null
      host.innerHTML = '<p role="alert">暂时没能打开听歌记。<a href="../music/">重新打开</a></p>'
    })
}

const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s《》]/g, '')
// Keep field boundaries: the end of one field must not match the start of the next.
const searchFields = new WeakMap()
function fieldsFor(note) {
  let fields = searchFields.get(note)
  if (!fields) {
    fields = [note.title, note.artist, note.who, note.group, note.lead, note.reading, note.fact,
      note.pagePosition && note.pagePosition + note.title,
      note.previousPagePosition && note.previousPagePosition + note.title]
      .map(value => value ? normalize(String(value)) : '')
    searchFields.set(note, fields)
  }
  return fields
}

export async function musicMatches(container, query, esc) {
  const term = normalize(query)
  if (!term || /https?:\/\//i.test(term)) return
  let list
  try {
    list = await notes()
  } catch {
    return
  }
  if (!container?.isConnected) return
  const matches = list.filter(n => fieldsFor(n).some(field => field.includes(term)))
  if (!matches.length) return
  matches.sort((a, b) => Number(fieldsFor(b)[0] === term) - Number(fieldsFor(a)[0] === term))
  container.className = 'extraSearch'
  container.innerHTML = `<h3>纯稚听歌记 · ${matches.length}</h3>` +
    matches.map(n => `<button class="jump" data-note="${esc(n.key)}">《${esc(n.title)}》 · ${esc(n.who)}　${esc(n.artist)}</button>`).join('')
  container.parentElement.querySelector('[data-empty-search]')?.remove()
}

export async function readNote(key, { openSheet, esc, fromSearch, active }) {
  const back = fromSearch ? '<button class="prompt back" data-act="backMusicSearch">‹ 返回搜索结果</button>' : ''
  openSheet('musicNote', '纯稚听歌记', back + '<p role="status">正在打开解读…</p>')
  let item
  try {
    item = (await notes()).find(n => n.key === key)
  } catch {
    if (active()) openSheet('musicNote', '纯稚听歌记', back + `<button class="line" data-note="${esc(key)}">加载失败，点击重试</button>`)
    return
  }
  if (!active()) return
  if (!item) {
    openSheet('musicNote', '纯稚听歌记', back + '<p>这篇解读暂不可用。</p><a href="../music/" data-route>查看歌单轨迹</a>')
    return
  }
  const sources = (item.links || []).filter(([, url]) => /^https:\/\//i.test(url))
    .map(([label, url]) => `<a class="jump" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>`).join('')
  const related = item.key === 'spring' ? '<a class="jump" href="../milestones/#cup">回看 2024 春决一起捧杯 →</a>' : ''
  openSheet('musicNote', `《${item.title}》`, `${back}<article class="musicReading">
    <p class="fine">${esc(item.who)} · ${esc(item.artist)} · ${esc(item.group)}</p>
    <p><strong>${esc(item.lead)}</strong></p><p>${esc(item.reading)}</p>
    <h3>公开记录</h3><p>${esc(item.fact)}</p><p class="fine">${esc(item.caveat)}</p>
    ${sources}${related}<a class="jump" href="../music/" data-route>去纯稚听歌记看完整轨迹 →</a></article>`)
}


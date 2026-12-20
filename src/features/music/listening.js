import { currentModule, isMusicHash, pathFor } from '../../../news/routes.js'
import {
  requestMusicIndex,
  requestMusicLatest,
  requestMusicNotes,
  roundsFromIndex,
  roundTitle,
  roundHighlights,
} from '../../../news/playlist.js'
import { parseMusicLocation } from '../../../news/music-sub.js'

// Only report what the public page actually showed. An observation is not a save time.
// Both the small teaser and the reader use the same structured Schema v2 records.
function latestRecord(indexDoc, notesList = []) {
  const notesByKey = new Map((Array.isArray(notesList) ? notesList : []).map(n => [n.key, n]))
  const rounds = roundsFromIndex(indexDoc, notesByKey)
  if (!rounds.length) return null
  const [round, next] = rounds
  if (next?.latest) {
    return {
      at: round.at,
      who: `${round.who}、${next.who}`,
      title: '两份歌单都有记录',
      detail: rounds.filter(r => r.latest).map(r => {
        const { rename, reading } = roundHighlights(r)
        const change = rename ? '原题「' + rename.before.title + '」改为《' + rename.after.title + '》' : roundTitle(r)
        return [r.who, change, reading].filter(Boolean).join(' · ')
      }).join('；'),
      highlights: { groups: rounds.filter(r => r.latest).flatMap(r =>
        roundHighlights(r).groups.filter(g => g.who === r.who)) },
    }
  }
  const { at, who, diff, noteKeys = [], changes = [] } = round
  if (diff) {
    const compare = Boolean(
      diff.shifts?.length ||
      diff.missing?.length ||
      diff.moved?.length ||
      diff.counts?.moved ||
      diff.added?.length,
    )
    const focusNote = diff.focusKey ? notesByKey.get(diff.focusKey) : null
    const fallbackTitle = diff.focusTitle || (focusNote && `《${focusNote.title}》`) || diff.headline || roundTitle(round)
    return {
      at,
      who,
      highlights: roundHighlights(round),
      title: fallbackTitle,
      badge: diff.badge || '',
      detail: diff.detail || diff.summary || '查看原页轨迹与单曲解读',
      key: diff.focusKey || (noteKeys.length === 1 ? noteKeys[0] : ''),
      position: diff.focusPos ?? focusNote?.pagePosition ?? undefined,
      compare,
    }
  }
  const singleNote = changes.length === 1 ? changes[0] : (noteKeys.length === 1 ? notesByKey.get(noteKeys[0]) : null)
  return {
    at,
    who,
    title: singleNote ? `《${singleNote.title}》` : roundTitle(round),
    detail: singleNote?.fact || '按记录时间回看每次变化',
    key: singleNote?.key || (noteKeys.length === 1 ? noteKeys[0] : ''),
    position: singleNote?.pagePosition ?? undefined,
  }
}

function showRecord(panel, indexDoc, notesList = []) {
  const record = latestRecord(indexDoc, notesList)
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
  panel.querySelectorAll('.recordBefore, .recordSlots').forEach(el => el.remove())
  const { rename, groups, reading } = record.highlights || {}
  if (rename) {
    const before = document.createElement('div')
    before.className = 'recordBefore'
    before.textContent = '原题　' + rename.before.title
    title.before(before)
  }
  title.textContent = rename ? '现题　《' + rename.after.title + '》' : record.title
  if (record.position) {
    const position = document.createElement('span')
    position.textContent = ` · 原页 #${record.position}`
    title.append(position)
  }
  const summary = panel.querySelector('p')
  summary.textContent = reading || record.detail
  for (const { who, positions, status } of [...(groups || [])].reverse()) {
    const slots = document.createElement('div')
    slots.className = 'recordSlots'
    const label = document.createElement('strong')
    label.textContent = who + ' · ' + status
    slots.append(label)
    for (const item of positions) {
      const cell = document.createElement('span')
      const pos = document.createElement('b')
      pos.textContent = '#' + item.pos
      cell.append(pos)
      if (item.previousTitle) {
        const previous = document.createElement('small')
        previous.textContent = item.previousTitle + ' → '
        cell.append(previous)
      }
      cell.append(item.title)
      slots.append(cell)
    }
    summary.after(slots)
  }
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

// The two static links also work without JS or when the latest index is unavailable.
const panel = document.querySelector('.listening')
if (panel && currentModule() !== 'music') {
  requestMusicLatest()
    .then(data => { if (data && !reader) showRecord(panel, data) })
    .catch(() => {})
}

// A shared entry index for the home reading sheet and global search. Loading
// the home teaser never downloads the React reader or mounts a second header.
let entries
async function notes() {
  if (!entries) {
    const request = Promise.all([import('../../../news/music-data.js'), requestMusicNotes()])
      .then(([data, raw]) => data.musicEntries(raw))
    entries = request
    request.catch(() => { if (entries === request) entries = null })
  }
  return entries
}

// Reuse the reader across page changes. Back restores the current tab, while
// a deliberate tap on the homepage or a canonical ?snapshot=/?note= link updates view in place.
let reader
let lastMusicSearch = ''
function musicTargetFor(tab) {
  const parsed = currentModule() === 'music' ? parseMusicLocation(location) : null
  if (parsed?.hasTarget) return parsed
  if (tab) return { tab, snapshotId: '', noteKey: '', owner: '', modal: '', legacy: '', hasTarget: true }
  return null
}

export function mountListening(host, tab) {
  const currentSearch = currentModule() === 'music' ? location.search : ''
  const target = musicTargetFor(tab)
  if (currentModule() === 'music' && isMusicHash(location.hash)) {
    history.replaceState(history.state, '', pathFor('music') + location.search)
  }
  if (reader) {
    if (target) {
      lastMusicSearch = currentSearch
      reader.then(() => host.shadowRoot?.dispatchEvent(new CustomEvent('music-tab', { detail: target })))
    } else if (lastMusicSearch && !currentSearch) {
      lastMusicSearch = ''
      reader.then(() =>
        host.shadowRoot?.dispatchEvent(new CustomEvent('music-tab', { detail: { closeModal: true } })),
      )
    }
    return
  }
  const initial = target || tab || 'playlist'
  lastMusicSearch = currentSearch
  host.innerHTML = '<p role="status">正在打开纯稚听歌记…</p>'
  const onUpdate = (indexDoc, notesList) => {
    entries = null
    if (panel && indexDoc) showRecord(panel, indexDoc, notesList)
  }
  reader = Promise.all([import('../../../news/music-view.js'), requestMusicIndex(), requestMusicNotes()])
    .then(([{ mountMusic }, indexDoc, notesDoc]) =>
      mountMusic(host, initial, onUpdate, {
        index: indexDoc,
        notes: notesDoc,
        requestIndex: requestMusicIndex,
        requestNotes: requestMusicNotes,
      }),
    )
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
  const fullHref = item.snapshotId
    ? `../music/?snapshot=${encodeURIComponent(item.snapshotId)}`
    : '../music/'
  openSheet('musicNote', `《${item.title}》`, `${back}<article class="musicReading">
    <p class="fine">${esc(item.who)} · ${esc(item.artist)} · ${esc(item.group)}</p>
    <p><strong>${esc(item.lead)}</strong></p><p>${esc(item.reading)}</p>
    <h3>公开记录</h3><p>${esc(item.fact)}</p><p class="fine">${esc(item.caveat)}</p>
    ${sources}${related}<a class="jump" href="${esc(fullHref)}" data-route>去纯稚听歌记看完整轨迹 →</a></article>`)
}

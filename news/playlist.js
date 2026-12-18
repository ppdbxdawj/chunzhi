// The homepage needs the same observation order as the reader, without loading
// the archive essays or the React runtime. Old edition.json rows have no `who`.
export const BAI = '白小纯'
export const QING = '青稚'
export const OPENING = '2026-12-14T10:17:24+08:00'
export const EVENING = '2026-12-14T19:48:06+08:00'
export const changeNames = {
  clue: '局部线索', added: '新增', removed: '移出', returned: '再次出现',
  moved: '调序', cover: '封面变化', omit: '仅更新解读',
}

// Only coalesce overlapping reads. A later visit or refresh must still revalidate.
let pending
export function requestEdition() {
  if (pending) return pending
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 14500)
  pending = fetch(new URL('../edition.json', import.meta.url), {
    cache: 'no-cache', signal: controller.signal, redirect: 'error', credentials: 'omit',
  }).then(response => {
    if (!response.ok) throw new Error('未能载入歌单轨迹')
    return response.json()
  }).finally(() => {
    clearTimeout(timeout)
    pending = undefined
  })
  return pending
}

export function playlistOwner({ who }) {
  if (who == null || who === 'bai' || who === BAI) return BAI
  if (who === 'qing' || who === 'qingzhi' || who === QING) return QING
}

export function validTime(at) {
  return /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(at) && Number.isFinite(Date.parse(at))
}

export function versionOf(at, who = BAI) {
  return (who === QING ? 'qingzhi:' : '') + at.slice(0, 19)
}

// This one archived visit spanned three page requests. Keep each song's actual
// timestamp for its sources; don't turn those requests into separate updates.
const firstQing = {
  who: QING,
  at: '2026-12-15T08:44:31+08:00', until: '2026-12-15T08:45:03+08:00',
}

// The 18 Dec comparison is with the 17 Dec public page, not the 15 Dec essays.
// Keep just its cover here; the six articles load with the reader.
const dec18 = {
  who: QING, at: '2026-12-18T01:11:38+08:00',
  previousAt: '2026-12-17T23:10:10+08:00',
  feature: {
    key: 'qz-1218-2', title: '《天亮以前说再见》', badge: '本期未显示',
    detail: '《命运》#3 → #2，原 3–86 项前移至 2–85',
  },
}

export function playlistRounds(stories, archive = [], updates = []) {
  const groups = new Map()
  for (const [record, notes] of [[firstQing, archive], [dec18, updates]]) {
    const id = versionOf(record.at, record.who)
    groups.set(id, { ...record, id, archived: true, changes: [...notes] })
  }
  for (const story of stories) {
    const who = playlistOwner(story)
    const at = story.observedAt
    if (!who || story.change === 'omit' || !validTime(at)) continue
    const id = versionOf(at, who)
    if (!groups.has(id)) groups.set(id, { id, who, at, changes: [] })
    groups.get(id).changes.push(story)
  }
  const rounds = [...groups.values()].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  for (const [i, round] of rounds.entries()) {
    const { at, until } = round
    const sameMinute = [rounds[i - 1], rounds[i + 1]].some(other =>
      other && other.at !== at && other.at.slice(0, 16) === at.slice(0, 16))
    round.label = at.slice(0, 10).replaceAll('-', '.') + ' ' + at.slice(11, sameMinute ? 19 : 16) +
      (until ? '–' + until.slice(11, 16) : '')
    round.latest = at === rounds[0].at
    round.opening = round.who === BAI && at === OPENING
  }
  return rounds
}

export function roundTitle(round) {
  const { changes, opening, feature } = round
  if (feature) return feature.title + feature.badge
  if (round.archived) return changes.length ? `《春泥》等 ${changes.length} 首解读` : '早上翻到第 86 行'
  if (opening) return '首日记录 · 93 首歌和 4 条视频'
  if (changes.length !== 1) return `本次记录 ${changes.length} 项`
  const [item] = changes
  const change = item.change && item.change !== 'clue' ? changeNames[item.change] : ''
  return [change, `《${item.title}》`, item.pagePosition && `#${item.pagePosition}`].filter(Boolean).join(' · ')
}

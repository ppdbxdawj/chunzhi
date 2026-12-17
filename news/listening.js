// Only report what the public page actually showed. An observation is not a save time.
function latestRecord({ edition, stories }) {
  if (edition !== 1 || !Array.isArray(stories)) return
  const notes = stories.filter((s) => s.observedAt && s.change !== 'omit')
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
  const item = notes[0]
  if (!item || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(item.observedAt) ||
      !Number.isFinite(Date.parse(item.observedAt)) || typeof item.key !== 'string' || !/^[\w-]+$/.test(item.key) ||
      typeof item.title !== 'string' || !item.title.trim()) return
  const updates = notes.filter((s) => s.observedAt === item.observedAt)
  const summary = {
    at: item.observedAt,
    title: updates.length === 1 ? `《${item.title}》` : `白小纯的歌单有 ${updates.length} 条记录`,
    detail: updates.length > 1 ? '按记录时间回看每次变化' : '查看原页轨迹与单曲解读',
    path: updates.length === 1 ? `../#journal/${item.key}` : '../#journal/bai',
  }
  if (updates.length !== 1) return summary
  // Only a confirmed head insertion supports an across-the-board position change.
  const range = /此前可见的\s*(\d+)\s*项依次排在第\s*2\s*至\s*(\d+)\s*项。/.exec(item.fact)
  if (item.pagePosition !== 1 || !range || !['clue', 'added', 'returned'].includes(item.change) ||
      !Number.isSafeInteger(+range[2]) || +range[1] < 1 || +range[2] !== +range[1] + 1) return summary
  const before = /从《([^》]+)》开始/.exec(item.fact)?.[1]
  if (!before || before === item.title || !notes.some((s) => s.observedAt < item.observedAt &&
      s.title === before && s.pagePosition === 1)) return summary
  const seen = notes.some((s) => s.observedAt < item.observedAt && s.title === item.title)
  summary.badge = item.change === 'returned' ? '再次出现' : seen ? '位置变化' : '首次出现'
  summary.title = `《${item.title}》 · 原页 #1`
  summary.detail = `《${before}》#1 → #2，原 1–${range[1]} 项顺延至 2–${range[2]}`
  summary.compare = true
  return summary
}

// Qingzhi's dated entries live in the listening page, separate from the Bai export.
const qingzhiRecord = {
  at: '2026-12-18T01:11:38+08:00',
  player: '青稚',
  badge: '位置变化',
  title: '《天亮以前说再见》本期未显示',
  detail: '《命运》#3 → #2，原 3–86 项前移至 2–85',
  playlist: '../#playlist/qingzhi',
  path: '../#journal/qz-1218-2',
  compare: true,
}

async function showRecord(panel) {
  const response = await fetch('../edition.json', { cache: 'no-cache', credentials: 'omit', redirect: 'error' })
  if (!response.ok) return
  const data = await response.json()
  if (data.edition !== 1 || !Array.isArray(data.stories)) return
  const bai = latestRecord(data)
  const record = !bai || bai.at < qingzhiRecord.at ? qingzhiRecord : bai
  if (record.playlist) {
    panel.querySelector('h2 a').href = record.playlist
    panel.querySelector('.recordLinks a').href = record.playlist
  }
  const time = panel.querySelector('time')
  time.dateTime = record.at
  time.textContent = `${record.player || '白小纯'} · ${record.at.slice(5, 10).replace('-', '.')} ${record.at.slice(11, 16)}`
  time.hidden = false
  if (record.badge) {
    let badge = panel.querySelector('.recordBadge')
    if (!badge) {
      badge = document.createElement('span')
      badge.className = 'recordBadge'
      time.before(badge)
    }
    badge.textContent = record.badge
  }
  panel.querySelector('.recordNote').textContent = record.title
  panel.querySelector('p').textContent = record.detail
  panel.querySelector('.recordLinks a:last-child').href = record.path
  if (record.compare) panel.querySelector('.recordLinks a').textContent = '看对照'
  panel.classList.add('hasRecord')
}

// The two static links also work without JS or when the latest edition is unavailable.
const panel = document.querySelector('.listening')
if (panel) showRecord(panel).catch(() => {})


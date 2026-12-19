import { isPair } from './period.js'
import { latest } from './core.js'
import { newLinks } from './reader.js'

// Changes mean "since my checkpoint", not "edited at some point in the past".
export function storyUpdate(t, mark, readVersion, checked) {
  if (!mark || readVersion >= t.rev || mark.seen[t.id] >= t.rev) return ''
  if (!mark.seen[t.id]) return Date.parse(checked) - Date.parse(latest(t)) > 48 * 3600000 ? '补收旧帖' : '新收录'
  const links = newLinks(t, mark)
  return links.length ? `新补 ${links.length} 条原帖` : '资料已修订'
}

export function surprise(items, read, previous) {
  const pairs = items.filter(isPair)
  const unread = pairs.filter((t) => !(read[t.id] >= t.rev))
  const pool = unread.length ? unread : pairs
  const choices = pool.length > 1 ? pool.filter((t) => t.id !== previous) : pool
  return choices[Math.floor(Math.random() * choices.length)]
}

export function anniversary(items, today) {
  return items.find(
    (t) => isPair(t) && t.links.some(({ at }) => at.slice(0, 4) < today.slice(0, 4) && at.slice(5, 10) === today.slice(5)),
  )
}

// Only the reading suggestion changes. The site owner's wish lives in index.html.
export function homeLead({ today, stale, next, changes, resume, stories, first, memory, hasPairs = true }) {
  if (changes) return {
    label: '更新记录',
    note: '新收录、补充和撤回分开看，已读和收藏照旧保留。',
    action: 'catch', cta: `看 ${changes} 处变动`,
  }
  if (resume) return {
    label: `已看 ${resume.done} / ${resume.total} 段`,
    note: resume.name, resume: resume.id, cta: '继续补片',
  }
  if (stale) return {
    label: '上次的快照',
    note: '最新动态还需要核对，已收录的话题仍可阅读。', action: 'refresh', cta: '重新核对',
  }
  if (next?.date === today) {
    const preview = next.relation === '节目预告'
    const cook = preview && next.id === 'show-cook'
    return {
      label: preview ? '节目预告' : '今日日程',
      note: cook ? '《后会友期》两人一起下厨，先看看预告里说的萝卜。' : next.title,
      event: next.id, cta: preview ? '看节目预告' : '看今日日程',
    }
  }
  if (stories.length) {
    const story = stories.find((t) => !['二创', '补课'].includes(t.category)) || stories[0]
    if (story.category === '补课') return {
      label: '双人回看',
      note: story.title, story: story.id, cta: '看这段回忆',
    }
    const fan = story.category === '二创'
    return {
      label: fan ? '同担二创' : '双人话题',
      note: story.title, story: story.id, cta: fan ? '去看二创' : '看今日话题',
    }
  }
  if (first || !hasPairs) return {
    label: '初见春至', note: '从一起捧杯，到重新站上赛场。按时间补起这段故事。',
    action: 'startHere', cta: '从头看起',
  }
  return memory
    ? { label: '那年今天', note: memory.title, story: memory.id, cta: '回看往年原帖' }
    : { label: '双人回看', note: '从收藏馆里随手抽一段，先挑你还没看过的。', action: 'surprise', cta: '随机看一段' }
}

// Set TEAM_REUNION = { date: 'YYYY-MM-DD', title: '...', eventId: '...' } or
// publish an event in events.json with who='both', relation='同队', date>'2025-01-13' and refs.
export const TEAM_REUNION = null

export function teamStatus({ events = [], override = TEAM_REUNION } = {}) {
  const question = '双子星今天同队了吗？'
  if (override?.title && override.reunited !== false) {
    return {
      reunited: true,
      question,
      answer: override.answer || '同队了！',
      note: override.note || `${override.date ? override.date.slice(5).replace('-', '.') + ' 官宣 · ' : ''}${override.title}`,
      eventId: override.eventId || '',
      href: override.href || (override.eventId ? `calendar/?event=${override.eventId}` : 'calendar/'),
      cta: override.cta || '看同队官宣',
      refs: override.refs || [],
    }
  }
  const hit = [...events]
    .filter(
      (t) =>
        t?.who === 'both' &&
        t?.relation === '同队' &&
        t?.date > '2025-01-13' &&
        Array.isArray(t?.refs) &&
        t.refs.length > 0,
    )
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  if (hit) {
    return {
      reunited: true,
      question,
      answer: '同队了！',
      note: `${hit.date.slice(5).replace('-', '.')} 官宣 · ${hit.title}`,
      eventId: hit.id,
      href: `calendar/?event=${hit.id}`,
      cta: '看同队官宣',
      refs: hit.refs,
    }
  }
  return {
    reunited: false,
    question,
    answer: '暂时还没',
    note: '现分列两张名单（TEC · 天霸），只认俱乐部与联赛官宣。',
    href: 'milestones/#transfer',
    cta: '看纯稚大事记',
    refs: [],
  }
}

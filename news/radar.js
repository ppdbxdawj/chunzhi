// Shared pure-ESM Evening Digest (22:30 BJT) & 4-Category Major-Event Smart Radar.
// Zero Node-only imports: runs identically in browser (app.js), Edge Worker, CLI/MCP (agent.mjs), and push engine (notify.mjs).

import { archiveUrl, day, eventUrl, latest, linkFor, pageUrl, reportUrl, siteUrl, source, stamp } from './core.js'
import { isPair, periodWindow } from './period.js'
import { people } from './channels.js'
import { teamStatus } from './home.js'
import { boardPage, boardReport, chinaDay, localStamp, searchURL, validDay as validWeiboDay } from './weibo.js'
import { platformText } from './bot-text.js'
import {
  formatMusicSnapshotSummary,
  isRadarEligibleMusicSnapshot,
  musicSnapshotUrl,
} from './music-sub.js'

const HOUR = 3600000
const MAX_PUSH_BYTES = 1840
const utf8Bytes = (s) => new TextEncoder().encode(s).byteLength

export const DEFAULT_RADAR_CONFIG = Object.freeze({
  eveningHourBj: '22:30',
  hotMatchRank: 15,
  hotPairRank: 20,
  sugarSurgeCount: 2,
  vipSources: Object.freeze(['tang', 'yue', 'rex']),
})

const MATCH_EVENT_WIN_RE =
  /冠军|夺冠|第一|头名|吃鸡|逆转|连追|FMVP|MVP|晋级决赛|零封|0封|破纪录|[67]\s*比\s*0/i
const MATCH_HOT_WIN_RE =
  /连追|吃鸡|夺冠|冠军|FMVP|三杀|四杀|四淘汰|4淘汰|0封|零封|爆冷|世界第一|断层第一|关键时候|丝血反杀/i
const OUTCOME_SPOILER_RE =
  /赛果|大比分|连追|逆转|战报|晋级|挺进|直通|十六强|八强|四强|总分|总榜|淘汰|三杀|四杀|四淘汰|4淘汰|连杀|单局|排名|\d+\s*分|吃鸡|[0-9零]封|夺冠|捧杯|出局|止步|胜出|胜利|险胜|惜败|横扫|轻取|登顶|卫冕|领跑|榜首|冠军|战胜|击败|打赢|爆冷|无缘|拿下|输了|赢了|杀了|丝血反杀|世界第一|断层第一|头名|破纪录|fmvp|\bmvp\b|\d+\s*比\s*\d+|第\s*[一二三四五六七八九十\d]+\s*名/i

const cleanText = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/@/g, '＠')
    .replace(/\s+/g, ' ')
    .trim()

const normTopic = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .replace(/[\s#＃]+/gu, '')
    .toLowerCase()
    .slice(0, 96)

function briefSentence(text, maxLen = 74) {
  const s = cleanText(text)
  if (s.length <= maxLen) return s
  const first = s.match(new RegExp(`^.{10,${maxLen - 1}}?[。！？；]`, 'u'))?.[0]
  if (first) return first
  return s.slice(0, maxLen - 1).replace(/[\ud800-\udbff]$/, '').trimEnd() + '…'
}

function safeHttps(u) {
  if (typeof u !== 'string' || u.length > 500 || /[\s<>]|javascript:|data:|token=|cookie=|xsec_token/i.test(u)) {
    return ''
  }
  try {
    const parsed = new URL(u)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : ''
  } catch {
    return ''
  }
}

export function resolveRadarConfig(siteConfig) {
  const r = siteConfig?.radar
  if (!r || typeof r !== 'object') {
    return { ...DEFAULT_RADAR_CONFIG, vipSources: [...DEFAULT_RADAR_CONFIG.vipSources] }
  }
  return {
    eveningHourBj:
      typeof r.eveningHourBj === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(r.eveningHourBj)
        ? r.eveningHourBj
        : DEFAULT_RADAR_CONFIG.eveningHourBj,
    hotMatchRank:
      Number.isSafeInteger(r.hotMatchRank) && r.hotMatchRank >= 1 && r.hotMatchRank <= 50
        ? r.hotMatchRank
        : DEFAULT_RADAR_CONFIG.hotMatchRank,
    hotPairRank:
      Number.isSafeInteger(r.hotPairRank) && r.hotPairRank >= 1 && r.hotPairRank <= 50
        ? r.hotPairRank
        : DEFAULT_RADAR_CONFIG.hotPairRank,
    sugarSurgeCount:
      Number.isSafeInteger(r.sugarSurgeCount) && r.sugarSurgeCount >= 1 && r.sugarSurgeCount <= 10
        ? r.sugarSurgeCount
        : DEFAULT_RADAR_CONFIG.sugarSurgeCount,
    vipSources: Array.isArray(r.vipSources)
      ? [...new Set(r.vipSources.filter((x) => typeof x === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(x)))]
      : [...DEFAULT_RADAR_CONFIG.vipSources],
  }
}

function sourceDetail(entry) {
  const s = entry.source || entry
  const m = entry.mark || {}
  const latestUrl =
    s.kind === 'sina' && /^\d{16,20}$/.test(String(m.ref || ''))
      ? 'https://www.sina.cn/news/detail/' + m.ref + '.html'
      : s.reader || s.url
  const desc =
    s.kind === 'sina'
      ? '微博更新 · ' + String(m.key || '').slice(5, 16).replace('T', ' ')
      : s.kind === 'bili'
        ? '合集更新至 ' + m.count + ' 条'
        : s.kind === 'dou'
          ? '豆列 ' + m.count + ' 条收藏 · ' + String(m.key || '').slice(5, 16).replace('T', ' ')
          : /^\d{4}-\d\d-\d\d$/.test(String(m.key || ''))
            ? '正片/目录更新至 ' + m.key
            : '正片/目录更新至第 ' + m.key + ' 期'
  return {
    id: entry.id || s.id,
    name: cleanText(s.name || entry.id),
    owner: cleanText(s.owner || s.name || ''),
    group: s.group || '',
    kind: s.kind || '',
    desc: cleanText(desc),
    changed: entry.changed || '',
    rev: entry.rev || 1,
    markKey: String(m.key || ''),
    count: m.count || 0,
    url: safeHttps(latestUrl) || safeHttps(s.url) || pageUrl('sources/'),
  }
}

function bj6hBucket(ms) {
  const iso = new Date(ms + 8 * HOUR).toISOString()
  const d = iso.slice(0, 10)
  const h = Math.floor(Number(iso.slice(11, 13)) / 6) * 6
  return `${d}T${String(h).padStart(2, '0')}`
}

function isSpoilerTopic(title, baseSpoiler = false) {
  return Boolean(baseSpoiler) || OUTCOME_SPOILER_RE.test(title || '') || MATCH_HOT_WIN_RE.test(title || '')
}

function weiboWindowPeaks(weibo, { cutoffMs, nowMs, targetDate, useRolling }) {
  if (!weibo || !Array.isArray(weibo.samples) || !weibo.samples.length) return []
  let report
  try {
    if (!useRolling && targetDate) {
      const refClock = Math.max(nowMs, Date.parse(targetDate + 'T23:59:59+08:00'))
      if (!validWeiboDay(targetDate, refClock)) return []
      report = boardReport(weibo, { date: targetDate, spoilers: true, limit: 50 }, refClock)
      return report.items
        .map((it) => ({
          title: it.title,
          who: it.who,
          best: it.best,
          last: it.last,
          first: it.first,
          spoiler: isSpoilerTopic(it.title, it.spoiler),
          url: searchURL(it.title),
        }))
        .sort((a, b) => a.best - b.best || b.last - a.last)
    }
    report = boardReport(weibo, { spoilers: true, limit: 50 }, nowMs)
  } catch {
    return []
  }

  const out = []
  for (const it of report.items) {
    const validRecords = (it.records || []).filter((r) => {
      if (!(r.at > cutoffMs && r.at <= nowMs + 120000)) return false
      if (r.kind === 'day' && r.since <= cutoffMs && (!targetDate || chinaDay(r.at) !== targetDate)) return false
      return true
    })
    if (!validRecords.length) continue
    const best = Math.min(...validRecords.map((r) => r.rank))
    const last = Math.max(...validRecords.map((r) => r.at))
    const first = Math.min(...validRecords.map((r) => r.since || r.at))
    out.push({
      title: it.title,
      who: it.who,
      best,
      last,
      first,
      spoiler: isSpoilerTopic(it.title, it.spoiler),
      url: searchURL(it.title),
    })
  }
  return out.sort((a, b) => a.best - b.best || b.last - a.last)
}

function formatEventHeadline(t, directWin) {
  const isMatch = t.kind === '比赛'
  const hasResult =
    isMatch &&
    (t.stage === 'result' ||
      (Array.isArray(t.score) && t.score.length > 0) ||
      Boolean(t.expl) ||
      OUTCOME_SPOILER_RE.test(t.title + ' ' + t.body + ' ' + t.tag))
  const evUrl = eventUrl(t.id)
  const firstRefUrl = safeHttps(t.refs?.[0]?.[1]) || evUrl

  if (!hasResult) {
    const whoLabel = people[t.who] || '日程'
    const badge =
      t.who === 'both'
        ? t.stage === 'show'
          ? '节目正片/预告'
          : '双人日程'
        : t.kind === '商务'
          ? whoLabel + '商务'
          : whoLabel + t.kind
    return {
      kind: 'event',
      id: 'event-' + t.id,
      eventId: t.id,
      who: t.who,
      badge: cleanText(badge),
      title: cleanText((t.place ? t.place + ' · ' : '') + t.title),
      summary: briefSentence(t.body, 86),
      url: firstRefUrl,
      inSiteUrl: evUrl,
      at: t.updated || t.date,
      spoilerFold: null,
    }
  }

  const scoreRows = Array.isArray(t.score) ? t.score.map((row) => row.map((c) => cleanText(c)).join(' ')) : []
  const scoreSummary = scoreRows.join('；')
  const isCelebratory =
    /冠军|夺冠|第一|头名|吃鸡|逆转|连追|战胜|击败|晋级|胜出|零封|0封|FMVP|MVP|[67]\s*比\s*0/i.test(
      [t.title, t.expl || '', scoreSummary].join(' '),
    )

  if (directWin) {
    return {
      kind: 'match-result',
      id: 'event-' + t.id,
      eventId: t.id,
      who: t.who,
      badge: isCelebratory ? '赛场捷报' : '赛果直报',
      title: cleanText((t.place ? t.place + ' · ' : '') + (scoreSummary || t.title)),
      summary: briefSentence(t.expl || t.body, 110),
      url: firstRefUrl,
      inSiteUrl: evUrl,
      at: t.updated || t.date,
      spoilerFold: null,
    }
  }

  // Public web / spoiler-safe allowlist mode: never expose outcome words or spoiler ref URLs outside spoilerFold.
  const safePlace = OUTCOME_SPOILER_RE.test(t.place || '') ? '' : cleanText(t.place || '')
  const publicTitle = (safePlace || (people[t.who] || '重点') + '比赛') + ' · 赛后战报已出'
  const publicSummary = '比分与晋级结果已折叠，点击下方「展开赛果」查看详情。'
  const safeRefs = (t.refs || [])
    .filter((r) => Array.isArray(r) && safeHttps(r[1]))
    .slice(0, 3)
    .map(([label, u]) => [cleanText(label), safeHttps(u)])

  return {
    kind: 'match-result',
    id: 'event-' + t.id,
    eventId: t.id,
    who: t.who,
    badge: '赛果已折叠',
    title: publicTitle,
    summary: publicSummary,
    url: evUrl,
    inSiteUrl: evUrl,
    at: t.updated || t.date,
    spoilerFold: {
      rawTitle: cleanText(t.title),
      scoreRows,
      expl: cleanText(t.expl || t.body || ''),
      refs: safeRefs,
    },
  }
}

export function makeEveningDigest(
  { feed, events, archive, sources, weibo, musicIndex, siteConfig } = {},
  { date, now = Date.now(), directWin = false } = {},
) {
  const nowMs = +new Date(now)
  const todayBj = day(nowMs)
  const targetDate = date || todayBj
  // Validate targetDate strictly on the Beijing calendar.
  periodWindow({ date: targetDate }, nowMs)

  const useRolling = targetDate === todayBj
  const rollingStartMs = nowMs - 24 * HOUR
  const radarCfg = resolveRadarConfig(siteConfig)
  const inRolling = (iso) => {
    const ms = Date.parse(iso)
    return Number.isFinite(ms) && ms > rollingStartMs && ms <= nowMs + 600000
  }

  // 1. 【今日头等事】 (headlines)
  const headlines = []
  const seenHeadlineIds = new Set()

  const reunion = teamStatus({
    events: events?.items || [],
    override: siteConfig?.teamReunion || undefined,
  })
  if (reunion.reunited) {
    const tr = siteConfig?.teamReunion
    const reunionEvent = (events?.items || []).find((e) => e.id === reunion.eventId)
    const reunionDate = tr?.date || reunionEvent?.date || ''
    const reunionUpdated = tr?.updated || reunionEvent?.updated || ''
    const matchesTarget =
      reunionDate === targetDate ||
      (reunionUpdated && reunionUpdated.startsWith(targetDate)) ||
      (useRolling && reunionUpdated && inRolling(reunionUpdated)) ||
      (useRolling && !reunionDate && !reunionUpdated)
    if (matchesTarget) {
      const refUrl = safeHttps(reunion.refs?.[0]?.[1]) || pageUrl('calendar/')
      headlines.push({
        kind: 'official',
        id: 'official-reunion',
        who: 'both',
        badge: '同队官宣',
        title: cleanText(reunion.answer + ' · ' + reunion.note),
        summary: '俱乐部与联赛公开名单已确认双子星同队。',
        url: refUrl,
        inSiteUrl: reunion.eventId ? eventUrl(reunion.eventId) : siteUrl,
        at: reunionUpdated || reunionDate || targetDate,
        spoilerFold: null,
      })
      seenHeadlineIds.add('official-reunion')
    }
  }

  const eventItems = Array.isArray(events?.items) ? events.items : []
  const primaryEvents = eventItems.filter((t) => {
    const activeOnDay = t.date <= targetDate && (t.end || t.date) >= targetDate
    const updatedToday = typeof t.updated === 'string' && t.updated.startsWith(targetDate) && (t.end || t.date) >= targetDate
    return activeOnDay || updatedToday
  })
  const fallbackRollingEvents =
    useRolling && primaryEvents.length === 0
      ? eventItems.filter(
          (t) => inRolling(t.updated) && (t.who === 'both' || t.stage === 'result' || t.stage === 'announce'),
        )
      : []
  const matchingEvents = [...primaryEvents, ...fallbackRollingEvents].sort((a, b) => {
    const aExact = Number(a.date === targetDate && (a.end || a.date) === targetDate)
    const bExact = Number(b.date === targetDate && (b.end || b.date) === targetDate)
    const aBoth = Number(a.who === 'both')
    const bBoth = Number(b.who === 'both')
    const aRes = Number(a.stage === 'result')
    const bRes = Number(b.stage === 'result')
    return (
      bExact - aExact ||
      bBoth - aBoth ||
      bRes - aRes ||
      String(b.updated || '').localeCompare(String(a.updated || ''))
    )
  })

  let hasMangoEventToday = false
  for (const ev of matchingEvents.slice(0, 5)) {
    if (seenHeadlineIds.has('event-' + ev.id)) continue
    if (/后会友期/.test((ev.place || '') + (ev.title || '')) && ev.date === targetDate) {
      hasMangoEventToday = true
    }
    headlines.push(formatEventHeadline(ev, directWin))
    seenHeadlineIds.add('event-' + ev.id)
  }

  const sourceItems = Array.isArray(sources?.items) ? sources.items : []
  for (const s of sourceItems) {
    const meta = s.source || {}
    const isShow = s.id === 'mango' || s.id === 'immersive' || meta.kind === 'mango' || meta.group === '节目'
    if (!isShow) continue
    const movedToday =
      s.mark?.key === targetDate ||
      (s.rev > 1 && String(s.changed || '').startsWith(targetDate)) ||
      (useRolling && s.rev > 1 && inRolling(s.changed))
    if (!movedToday) continue
    if (s.id === 'mango' && hasMangoEventToday) continue
    const detail = sourceDetail(s)
    headlines.push({
      kind: 'show-source',
      id: 'source-' + detail.id,
      who: 'both',
      badge: '节目更新',
      title: `${detail.name} · ${detail.desc}`,
      summary: briefSentence(meta.tip || '芒果TV节目目录检测到新排期或选集变动。', 78),
      url: detail.url,
      inSiteUrl: pageUrl('sources/'),
      at: detail.changed,
      spoilerFold: null,
    })
  }

  const archiveItems = Array.isArray(archive?.items) ? archive.items : []
  if (headlines.length < 5 && archiveItems.length) {
    const freshArchive = archiveItems
      .filter((a) => {
        const datedToday = a.date === targetDate
        const updatedMatch =
          String(a.updated || '').startsWith(targetDate) || (useRolling && inRolling(a.updated) && a.rev > 1)
        if (!datedToday && !updatedMatch) return false
        if (!directWin && OUTCOME_SPOILER_RE.test(a.title + ' ' + a.body + ' ' + a.tag)) return false
        return a.who === 'both' || datedToday
      })
      .sort((a, b) => Number(b.who === 'both') - Number(a.who === 'both') || String(b.updated).localeCompare(a.updated))
      .slice(0, 2)
    for (const a of freshArchive) {
      if (headlines.length >= 6) break
      const aUrl = archiveUrl(a.id)
      headlines.push({
        kind: 'archive',
        id: 'archive-' + a.id,
        who: a.who,
        badge: '补片 · ' + cleanText(a.tag || a.kind),
        title: cleanText(a.title),
        summary: briefSentence(a.body, 78),
        url: safeHttps(a.refs?.[0]?.[1]) || aUrl,
        inSiteUrl: aUrl,
        at: a.updated || a.date,
        spoilerFold: null,
      })
    }
  }

  // 2. 【双人糖精选】 (pairPicks)
  const feedItems = Array.isArray(feed?.items) ? feed.items : []
  const pairCandidates = []
  for (const story of feedItems) {
    if (!isPair(story)) continue
    const todayLinks = (story.links || []).filter((l) => String(l.at || '').startsWith(targetDate))
    const rollingLinks = useRolling ? (story.links || []).filter((l) => inRolling(l.at)) : []
    const curatedToday =
      story.category !== '补课' &&
      (String(story.updated || '').startsWith(targetDate) || (useRolling && inRolling(story.updated)))

    if (!todayLinks.length && !rollingLinks.length && !curatedToday) continue
    const activeLinks = (todayLinks.length ? todayLinks : rollingLinks.length ? rollingLinks : story.links)
      .slice()
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    const plats = [...new Set((story.links || []).map((l) => source(l.url)).filter(Boolean))]
    const score =
      (todayLinks.length ? 40 : rollingLinks.length ? 24 : 12) +
      (story.category === '新糖' ? 28 : story.category === '动态' ? 14 : 8) +
      (story.pick ? 20 : 0) +
      (plats.length >= 2 ? 16 : 0) +
      Math.min(12, (story.links?.length || 1) * 3)
    const freshTag =
      story.category === '新糖'
        ? '双人新糖'
        : plats.length >= 2
          ? '多平台热议'
          : !todayLinks.length && curatedToday
            ? '今日新收'
            : story.pick
              ? '编辑精选'
              : '双人二创'
    const storySpoiler =
      !directWin &&
      OUTCOME_SPOILER_RE.test(
        [story.title, story.note, ...(story.links || []).map((l) => l.label)].join(' '),
      )
    const cleanStoryLinks = activeLinks.slice(0, 3).map((l) => ({
      label: cleanText(l.label),
      platform: source(l.url) || '原帖',
      url: safeHttps(l.url) || linkFor(story),
      at: l.at,
    }))
    pairCandidates.push({
      score,
      latestAt: latest(story),
      updated: story.updated,
      item: {
        id: story.id,
        title: storySpoiler ? '双人赛况相关话题（展开查看）' : cleanText(story.title),
        rawTitle: cleanText(story.title),
        category: story.category,
        pick: Boolean(story.pick),
        platforms: plats,
        linkCount: story.links?.length || 0,
        freshTag,
        spoiler: storySpoiler,
        reason: storySpoiler
          ? '原帖提及比赛结果或比分线索，点击展开查看标题与链接。'
          : briefSentence(story.note || story.title, 72),
        rawReason: briefSentence(story.note || story.title, 72),
        permalink: linkFor(story),
        primaryUrl: storySpoiler ? linkFor(story) : safeHttps(activeLinks[0]?.url) || linkFor(story),
        links: cleanStoryLinks,
      },
    })
  }
  pairCandidates.sort(
    (a, b) =>
      b.score - a.score ||
      String(b.latestAt).localeCompare(String(a.latestAt)) ||
      String(b.updated).localeCompare(String(a.updated)),
  )
  const pairPicks = pairCandidates.slice(0, 5).map((c) => c.item)

  // 3. 【热搜与破圈】 (hotTopics)
  const rawHot = weiboWindowPeaks(weibo, {
    cutoffMs: useRolling ? Math.min(rollingStartMs, Date.parse(targetDate + 'T00:00:00+08:00')) : 0,
    nowMs,
    targetDate,
    useRolling,
  })
  const mapHotItem = (h) => {
    const hidden = Boolean(h.spoiler && !directWin)
    return {
      title: hidden ? '含赛况热搜（展开查看）' : cleanText(h.title),
      rawTitle: cleanText(h.title),
      who: h.who,
      best: h.best,
      last: h.last,
      spoiler: hidden,
      url: hidden ? boardPage : safeHttps(h.url) || boardPage,
      rawUrl: safeHttps(h.url) || boardPage,
    }
  }
  const hotPair = rawHot.filter((h) => h.who === 'both').slice(0, 5).map(mapHotItem)
  const hotSolo = rawHot.filter((h) => h.who !== 'both').slice(0, 5).map(mapHotItem)
  const hotTopics = {
    pair: hotPair,
    solo: hotSolo,
    total: hotPair.length + hotSolo.length,
  }

  // 4. 【大博主追更】 (creatorUpdates)
  const vipSet = new Set(radarCfg.vipSources)
  const creatorUpdates = sourceItems
    .filter((s) => {
      const grp = s.source?.group || ''
      if (!['陪看', '本人', '豆列'].includes(grp) && !vipSet.has(s.id)) return false
      const trail = Array.isArray(s.trail) ? s.trail : []
      const movedOnTarget =
        trail.some(([ts, act]) => act === 'move' && String(ts).startsWith(targetDate)) ||
        (s.rev > 1 && String(s.changed || '').startsWith(targetDate))
      const movedInRolling =
        useRolling &&
        (trail.some(([ts, act]) => act === 'move' && inRolling(ts)) || (s.rev > 1 && inRolling(s.changed)))
      return movedOnTarget || movedInRolling
    })
    .map((s) => {
      const d = sourceDetail(s)
      const weight = vipSet.has(d.id) || d.group === '陪看' ? 3 : d.group === '本人' ? 2 : 1
      return { ...d, weight }
    })
    .sort((a, b) => b.weight - a.weight || String(b.changed).localeCompare(String(a.changed)))
    .slice(0, 6)
    .map(({ weight, ...rest }) => rest)

  // 5. 【听歌记变动】 (musicUpdates) — only substantive full-coverage tracklist diffs; fault-isolated
  const musicSnapshots =
    musicIndex && musicIndex.schema === 2 && Array.isArray(musicIndex.snapshots)
      ? musicIndex.snapshots
      : []
  const musicUpdates = musicSnapshots
    .filter((snap) => {
      if (!isRadarEligibleMusicSnapshot(snap, musicIndex)) return false
      return (
        String(snap.observedAt || '').startsWith(targetDate) ||
        (useRolling && inRolling(snap.observedAt))
      )
    })
    .sort(
      (a, b) =>
        Date.parse(b.observedAt) - Date.parse(a.observedAt) ||
        a.playlistId.localeCompare(b.playlistId) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 6)
    .map((snap) => {
      const fmt = formatMusicSnapshotSummary(snap)
      const rawTitle = cleanText(fmt.title)
      const rawSummary = briefSentence(fmt.detail, 92)
      const spoiler = !directWin && OUTCOME_SPOILER_RE.test(rawTitle + ' ' + rawSummary)
      const url = musicSnapshotUrl(snap.id)
      return {
        kind: 'music',
        id: 'music-diff:' + snap.id,
        snapshotId: snap.id,
        playlistId: snap.playlistId,
        who: snap.playlistId,
        badge: cleanText(fmt.badge),
        title: spoiler ? `${fmt.who}的歌单有曲序变动（含赛况线索，展开查看）` : rawTitle,
        rawTitle,
        summary: spoiler
          ? '曲目标题含赛况线索，点击展开或前往听歌记查看（观测时间并非收藏时间）。'
          : rawSummary,
        rawSummary,
        spoiler,
        url,
        inSiteUrl: url,
        at: snap.observedAt,
      }
    })

  const sections = []
  if (headlines.length) sections.push({ key: 'headlines', title: '今日头等事', items: headlines })
  if (pairPicks.length) sections.push({ key: 'pairPicks', title: '双人糖精选', items: pairPicks })
  if (hotTopics.total > 0) sections.push({ key: 'hotTopics', title: '热搜与破圈', items: [...hotPair, ...hotSolo], buckets: hotTopics })
  if (creatorUpdates.length) sections.push({ key: 'creatorUpdates', title: '大博主追更', items: creatorUpdates })
  if (musicUpdates.length) sections.push({ key: 'musicUpdates', title: '听歌记变动', items: musicUpdates })

  const checked =
    [feed?.checked, events?.checked, sources?.checked, musicIndex?.checked]
      .filter((ts) => typeof ts === 'string' && Number.isFinite(Date.parse(ts)))
      .sort((a, b) => Date.parse(a) - Date.parse(b))
      .at(-1) || stamp(nowMs)

  return {
    date: targetDate,
    checked,
    directWin: Boolean(directWin),
    eveningHourBj: radarCfg.eveningHourBj,
    url: reportUrl('evening', targetDate === todayBj ? '' : targetDate),
    totalItems:
      headlines.length + pairPicks.length + hotTopics.total + creatorUpdates.length + musicUpdates.length,
    headlines,
    pairPicks,
    hotTopics,
    creatorUpdates,
    musicUpdates,
    sections,
  }
}

export function scanMajorAlerts(
  { feed, events, sources, weibo, musicIndex, siteConfig } = {},
  { now = Date.now(), windowHours = 24, directWin = true, seenAlerts = null } = {},
) {
  const nowMs = +new Date(now)
  const cutoffMs = nowMs - windowHours * HOUR
  const todayBj = day(nowMs)
  const radarCfg = resolveRadarConfig(siteConfig)
  const seenSet =
    seenAlerts instanceof Set
      ? seenAlerts
      : Array.isArray(seenAlerts)
        ? new Set(seenAlerts)
        : seenAlerts && typeof seenAlerts === 'object'
          ? new Set(Object.keys(seenAlerts))
          : null

  const inWin = (iso) => {
    const ms = typeof iso === 'number' ? iso : Date.parse(iso)
    return Number.isFinite(ms) && ms > cutoffMs && ms <= nowMs + 600000
  }

  const byId = new Map()
  const addAlert = (alert) => {
    if (!alert?.id || (seenSet && seenSet.has(alert.id))) return
    const prev = byId.get(alert.id)
    if (!prev || alert.priority > prev.priority) byId.set(alert.id, alert)
  }

  const eventItems = Array.isArray(events?.items) ? events.items : []
  const sourceItems = Array.isArray(sources?.items) ? sources.items : []
  const feedItems = Array.isArray(feed?.items) ? feed.items : []
  const hotPeaks = weiboWindowPeaks(weibo, {
    cutoffMs,
    nowMs,
    targetDate: null,
    useRolling: true,
  })

  // 4. 🌟 official (priority 100)
  const tr = siteConfig?.teamReunion
  if (
    tr &&
    typeof tr === 'object' &&
    (tr.reunited === true || (tr.reunited !== false && Boolean(tr.title))) &&
    Array.isArray(tr.refs) &&
    tr.refs.length > 0 &&
    tr.refs.every((r) => Array.isArray(r) && Boolean(safeHttps(r[1])))
  ) {
    const trInWindow = tr.updated
      ? inWin(tr.updated)
      : tr.date
        ? tr.date >= day(cutoffMs) && tr.date <= todayBj
        : true
    if (trInWindow) {
      const stampKey = tr.updated || tr.date || 'v1'
      addAlert({
        id: 'official-reunion:' + stampKey,
        kind: 'official',
        badge: '重磅官宣',
        title: cleanText((tr.answer || '同队了！') + ' · ' + tr.title),
        detail: cleanText(tr.note || '俱乐部或联赛已发布正式同队大名单官宣。'),
        url: safeHttps(tr.refs[0][1]) || siteUrl,
        at: tr.updated || (tr.date ? tr.date + 'T12:00+08:00' : siteConfig?.updated || stamp(nowMs)),
        priority: 100,
      })
    }
  }

  for (const ev of eventItems) {
    if (
      ev.who === 'both' &&
      ev.relation === '同队' &&
      ev.date > '2025-01-13' &&
      Array.isArray(ev.refs) &&
      ev.refs.some((r) => Boolean(safeHttps(r?.[1]))) &&
      inWin(ev.updated)
    ) {
      addAlert({
        id: `official-reunion:event:${ev.id}:r${ev.rev}`,
        kind: 'official',
        badge: '重磅官宣',
        title: cleanText('同队了！ · ' + ev.title),
        detail: briefSentence(ev.body, 96),
        url: safeHttps(ev.refs[0][1]) || eventUrl(ev.id),
        at: ev.updated,
        priority: 100,
      })
    }

    if (
      ev.who === 'both' &&
      ['商务', '活动'].includes(ev.kind) &&
      inWin(ev.updated) &&
      (ev.kind === '商务' || ['announce', 'lineup'].includes(ev.stage))
    ) {
      addAlert({
        id: `official-both:${ev.id}:r${ev.rev}`,
        kind: 'official',
        badge: ev.kind === '商务' ? '双人商务官宣' : '双人活动官宣',
        title: cleanText((ev.place ? ev.place + ' · ' : '') + ev.title),
        detail: briefSentence(ev.body, 96),
        url: safeHttps(ev.refs?.[0]?.[1]) || eventUrl(ev.id),
        at: ev.updated,
        priority: 98,
      })
    }
  }

  // 1. 🏆 match (priority 92..95)
  for (const ev of eventItems) {
    if (ev.kind !== '比赛' || ev.stage !== 'result' || !inWin(ev.updated)) continue
    const scoreText = Array.isArray(ev.score) ? ev.score.map((r) => r.join(' ')).join('；') : ''
    const combined = [ev.title, ev.expl || '', scoreText].join(' ')
    if (!MATCH_EVENT_WIN_RE.test(combined)) continue
    const evUrl = eventUrl(ev.id)
    if (directWin) {
      addAlert({
        id: `match-event:${ev.id}:r${ev.rev}`,
        kind: 'match',
        badge: '赛场捷报',
        title: cleanText((ev.place ? ev.place + ' · ' : '') + (scoreText || ev.title)),
        detail: briefSentence(ev.expl || ev.body, 108),
        url: safeHttps(ev.refs?.[0]?.[1]) || evUrl,
        at: ev.updated,
        priority: 95,
      })
    } else {
      const safePlace = OUTCOME_SPOILER_RE.test(ev.place || '') ? '重点比赛' : cleanText(ev.place || '重点比赛')
      addAlert({
        id: `match-event:${ev.id}:r${ev.rev}`,
        kind: 'match',
        badge: '赛场高光',
        title: `${safePlace} · 关键赛果已出`,
        detail: '比分与突破详情已折叠，点击展开查看。',
        rawTitle: cleanText((ev.place ? ev.place + ' · ' : '') + (scoreText || ev.title)),
        rawDetail: briefSentence(ev.expl || ev.body, 108),
        spoiler: true,
        url: evUrl,
        rawUrl: safeHttps(ev.refs?.[0]?.[1]) || evUrl,
        at: ev.updated,
        priority: 95,
      })
    }
  }

  for (const h of hotPeaks) {
    if (h.best > radarCfg.hotMatchRank) continue
    if (!MATCH_HOT_WIN_RE.test(h.title)) continue
    const id = 'match-hot:' + normTopic(h.title)
    const prio = 94 - Math.min(3, Math.floor((h.best - 1) / 4))
    if (directWin) {
      addAlert({
        id,
        kind: 'match',
        badge: `热搜第 ${h.best}`,
        title: cleanText(`赛场高光冲上热搜第 ${h.best} · #${h.title}#`),
        detail: `微博热搜最高第 ${h.best} 名（${localStamp(h.last).slice(5)} 采样）。`,
        url: safeHttps(h.url) || boardPage,
        at: stamp(h.last),
        priority: prio,
      })
    } else {
      addAlert({
        id,
        kind: 'match',
        badge: `热搜第 ${h.best}`,
        title: `赛场高光词条冲上热搜第 ${h.best} 名`,
        detail: '含比赛结果线索，展开查看原词条。',
        rawTitle: cleanText(`#${h.title}#（最高第 ${h.best}）`),
        rawDetail: `微博热搜最高第 ${h.best} 名（${localStamp(h.last).slice(5)} 采样）。`,
        spoiler: true,
        url: boardPage,
        rawUrl: safeHttps(h.url) || boardPage,
        at: stamp(h.last),
        priority: prio,
      })
    }
  }

  // 2. 🎬 show (priority 86..90)
  for (const s of sourceItems) {
    const meta = s.source || {}
    const isShow = s.id === 'mango' || s.id === 'immersive' || meta.kind === 'mango' || meta.group === '节目'
    if (!isShow || !inWin(s.changed)) continue
    const moved =
      s.rev > 1 ||
      s.trail?.[0]?.[1] === 'move' ||
      (Array.isArray(s.trail) && s.trail.some(([ts, act]) => act === 'move' && inWin(ts)))
    if (!moved) continue
    const d = sourceDetail(s)
    const epLabel = /^\d{4}-\d\d-\d\d$/.test(d.markKey) ? d.markKey : `第 ${d.markKey} 期`
    addAlert({
      id: `show-ep:${d.id}:${d.markKey}`,
      kind: 'show',
      badge: '正片/加更',
      title: `${d.name}更新至 ${epLabel}`,
      detail: `${d.owner || '芒果TV'}目录已更新（${d.changed.slice(5, 16).replace('T', ' ')}）。`,
      url: d.url,
      at: d.changed,
      priority: 90,
    })
  }

  for (const ev of eventItems) {
    if (ev.who !== 'both' || !['announce', 'live', 'show'].includes(ev.stage)) continue
    const isShowOrLive =
      ev.stage === 'show' ||
      ev.stage === 'live' ||
      /后会友期|节目|直播|加更|正片|连麦/.test((ev.place || '') + ' ' + (ev.title || ''))
    if (!isShowOrLive) continue
    if (ev.date !== todayBj && !inWin(ev.updated)) continue
    addAlert({
      id: `show-event:${ev.id}:${ev.stage}`,
      kind: 'show',
      badge: ev.stage === 'live' ? '双人直播' : '节目动态',
      title: cleanText((ev.place ? ev.place + ' · ' : '') + ev.title),
      detail: briefSentence(ev.body, 96),
      url: safeHttps(ev.refs?.[0]?.[1]) || eventUrl(ev.id),
      at: ev.updated,
      priority: 89,
    })
  }

  // Sugar surge: >= sugarSurgeCount `pick: true` pair stories in a 6h Beijing bucket within window
  const buckets = new Map()
  for (const story of feedItems) {
    if (!isPair(story) || !story.pick || story.category === '补课') continue
    const winLinks = (story.links || []).filter((l) => inWin(l.at))
    if (!winLinks.length) continue
    const newestMs = Math.max(...winLinks.map((l) => Date.parse(l.at)))
    const bucketKey = bj6hBucket(newestMs)
    const list = buckets.get(bucketKey) || []
    list.push({ story, newestMs })
    buckets.set(bucketKey, list)
  }
  for (const [bucketKey, entries] of buckets.entries()) {
    if (entries.length < radarCfg.sugarSurgeCount) continue
    entries.sort((a, b) => b.newestMs - a.newestMs)
    const latestMs = entries[0].newestMs
    const rawDetail = cleanText('包含：' + entries.slice(0, 3).map((e) => `「${e.story.title}」`).join('、'))
    const surgeSpoiler = !directWin && OUTCOME_SPOILER_RE.test(rawDetail)
    addAlert({
      id: 'sugar-surge:' + bucketKey,
      kind: 'show',
      badge: '双人糖井喷',
      title: `6 小时内连出 ${entries.length} 条双人精选`,
      detail: surgeSpoiler ? '部分双人话题提及赛果，点击展开查看。' : rawDetail,
      ...(surgeSpoiler
        ? {
            rawTitle: `6 小时内连出 ${entries.length} 条双人精选`,
            rawDetail,
            spoiler: true,
            rawUrl: linkFor(entries[0].story),
          }
        : {}),
      url: linkFor(entries[0].story),
      at: stamp(latestMs),
      priority: 87,
    })
  }

  for (const h of hotPeaks) {
    if (h.who !== 'both' || h.best > radarCfg.hotPairRank) continue
    const hidden = Boolean(h.spoiler && !directWin)
    addAlert({
      id: 'sugar-hot:' + normTopic(h.title),
      kind: 'show',
      badge: `双人热搜 #${h.best}`,
      title: hidden ? `双人词冲上热搜第 ${h.best} 名` : cleanText(`双人词上榜第 ${h.best} · #${h.title}#`),
      detail: `微博热搜双人词最高第 ${h.best} 名（${localStamp(h.last).slice(5)} 采样）。`,
      ...(hidden
        ? {
            rawTitle: cleanText(`#${h.title}#（最高第 ${h.best}）`),
            rawDetail: `微博热搜双人词最高第 ${h.best} 名。`,
            spoiler: true,
            rawUrl: safeHttps(h.url) || boardPage,
          }
        : {}),
      url: hidden ? boardPage : safeHttps(h.url) || boardPage,
      at: stamp(h.last),
      priority: 88,
    })
  }

  // 3. 🔥 creator (priority 80..84)
  const vipSet = new Set(radarCfg.vipSources)
  for (const s of sourceItems) {
    const grp = s.source?.group || ''
    if (grp !== '陪看' && !vipSet.has(s.id)) continue
    if (!inWin(s.changed)) continue
    const moved =
      s.trail?.[0]?.[1] === 'move' ||
      (Array.isArray(s.trail) && s.trail.some(([ts, act]) => act === 'move' && inWin(ts)))
    if (!moved) continue
    const d = sourceDetail(s)
    addAlert({
      id: `vip-source:${d.id}:r${d.rev}`,
      kind: 'creator',
      badge: '大博主更新',
      title: `领嗑追更 · ${d.name}发新内容了`,
      detail: `${d.desc}（${d.changed.slice(5, 16).replace('T', ' ')} 检出变动）。`,
      url: d.url,
      at: d.changed,
      priority: 84,
    })
  }

  for (const story of feedItems) {
    if (!isPair(story) || !story.pick || !inWin(story.updated)) continue
    const plats = [...new Set((story.links || []).map((l) => source(l.url)).filter(Boolean))]
    if (plats.length < 2 && (story.links?.length || 0) < 3) continue
    const rawTitle = cleanText(`跨平台高热 · ${story.title}`)
    const rawDetail = briefSentence(`${plats.join('+')} 共 ${story.links.length} 条原帖：${story.note}`, 96)
    const viralSpoiler = !directWin && OUTCOME_SPOILER_RE.test(rawTitle + ' ' + rawDetail)
    addAlert({
      id: `viral-story:${story.id}:r${story.rev}`,
      kind: 'creator',
      badge: '神仙二创出圈',
      title: viralSpoiler ? '跨平台高热双人话题（含赛果线索）' : rawTitle,
      detail: viralSpoiler ? '点击展开查看完整标题与多平台原帖。' : rawDetail,
      ...(viralSpoiler ? { rawTitle, rawDetail, spoiler: true, rawUrl: linkFor(story) } : {}),
      url: linkFor(story),
      at: story.updated,
      priority: 82,
    })
  }

  // 5. 🎵 music (priority 85) — substantive full-coverage tracklist diffs only; fault-isolated
  const musicSnapshots =
    musicIndex && musicIndex.schema === 2 && Array.isArray(musicIndex.snapshots)
      ? musicIndex.snapshots
      : []
  for (const snap of musicSnapshots) {
    if (!isRadarEligibleMusicSnapshot(snap, musicIndex)) continue
    if (!inWin(snap.observedAt)) continue
    const fmt = formatMusicSnapshotSummary(snap)
    const rawTitle = cleanText(fmt.title)
    const rawDetail = briefSentence(fmt.detail, 108)
    const snapUrl = musicSnapshotUrl(snap.id)
    const musicSpoiler = !directWin && OUTCOME_SPOILER_RE.test(rawTitle + ' ' + rawDetail)
    addAlert({
      id: 'music-diff:' + snap.id,
      kind: 'music',
      badge: cleanText(fmt.badge),
      title: musicSpoiler ? `${fmt.who}的歌单有曲序变动（含赛况线索）` : rawTitle,
      detail: musicSpoiler
        ? '曲目标题含赛况线索，点击展开或前往听歌记查看（观测时间并非收藏时间）。'
        : rawDetail,
      ...(musicSpoiler ? { rawTitle, rawDetail, spoiler: true, rawUrl: snapUrl } : {}),
      url: snapUrl,
      at: snap.observedAt,
      priority: 85,
    })
  }

  return [...byId.values()].sort(
    (a, b) =>
      b.priority - a.priority ||
      Date.parse(b.at) - Date.parse(a.at) ||
      a.id.localeCompare(b.id),
  )
}

export function pickTopDiverseAlerts(alerts, limit = 4) {
  if (!Array.isArray(alerts) || alerts.length <= limit) return alerts || []
  const picked = []
  const usedIds = new Set()
  const seenBuckets = new Set()
  for (const a of alerts) {
    const bucket = a.id.split(':')[0] || a.kind
    if (seenBuckets.has(bucket)) continue
    seenBuckets.add(bucket)
    usedIds.add(a.id)
    picked.push(a)
    if (picked.length >= limit) return picked
  }
  for (const a of alerts) {
    if (usedIds.has(a.id)) continue
    picked.push(a)
    if (picked.length >= limit) break
  }
  return picked
}

export function formatEveningText(
  digest,
  { target = 'feishu', directWin = digest?.directWin ?? true, alerts = [] } = {},
) {
  if (!digest) throw new Error('缺少汇总数据')
  const isDouyin = target === 'douyin'
  const header = cleanText(`春至 · 今晚三分钟全站汇总（${digest.date}）`)
  const footerLines = [
    ...(isDouyin ? [] : [`一页看全 ${digest.url}`]),
    `核对至 ${String(digest.checked || '').slice(0, 16).replace('T', ' ')}（北京时间）`,
  ]
  const footer = footerLines.join('\n')

  const candidateBlocks = []

  if (Array.isArray(alerts) && alerts.length > 0) {
    const iconFor = { official: '🌟', match: '🏆', show: '🎬', creator: '🔥', music: '🎵' }
    const topAlerts = pickTopDiverseAlerts(alerts, 2)
      .map((a) => {
        const displayTitle = directWin
          ? a.rawTitle || a.title
          : a.spoiler || OUTCOME_SPOILER_RE.test(a.title || '')
            ? a.spoiler
              ? a.title
              : '赛场高光动态（打开页面展开赛果）'
            : a.title
        return `${iconFor[a.kind] || '⚡'} [${cleanText(a.badge)}] ${briefSentence(displayTitle, 44)}`
      })
      .join('\n')
    candidateBlocks.push('【重大节点雷达】\n' + topAlerts)
  }

  if (digest.headlines?.length) {
    const rows = digest.headlines.slice(0, 3).map((h, i) => {
      const shortSum = briefSentence(h.summary, 36)
      const linkPart = !isDouyin && h.url ? ` ${h.url}` : ''
      return `${i + 1}. [${cleanText(h.badge)}] ${briefSentence(h.title, 40)} — ${shortSum}${linkPart}`
    })
    candidateBlocks.push('【今日头等事】\n' + rows.join('\n'))
  }

  if (digest.pairPicks?.length) {
    const rows = digest.pairPicks.slice(0, 3).map((p, i) => {
      const tag = p.platforms.length ? p.platforms.join('/') : p.freshTag
      const shortReason = briefSentence(p.reason, 34)
      const linkPart = !isDouyin ? ` ${p.primaryUrl}` : ''
      return `${i + 1}. [${cleanText(tag)}] ${cleanText(p.title)} — ${shortReason}${linkPart}`
    })
    candidateBlocks.push('【双人糖精选】\n' + rows.join('\n'))
  }

  if (digest.hotTopics?.total > 0) {
    const hotLines = []
    if (digest.hotTopics.pair.length) {
      hotLines.push(
        '· 双人词：' +
          digest.hotTopics.pair
            .slice(0, 2)
            .map((h) => `${cleanText(directWin ? h.rawTitle : h.title)}(#${h.best})`)
            .join('、'),
      )
    }
    if (digest.hotTopics.solo.length) {
      hotLines.push(
        '· 赛场/单人：' +
          digest.hotTopics.solo
            .slice(0, 2)
            .map((h) => `${cleanText(directWin ? h.rawTitle : h.title)}(#${h.best})`)
            .join('、'),
      )
    }
    if (hotLines.length) {
      candidateBlocks.push('【热搜与破圈】\n' + hotLines.join('\n'))
    }
  }

  if (digest.musicUpdates?.length) {
    const rows = digest.musicUpdates.slice(0, 3).map((m) => {
      const displayTitle = directWin ? m.rawTitle || m.title : m.title
      const obs = String(m.at || '').slice(11, 16)
      return `· [${cleanText(m.badge)}] ${briefSentence(displayTitle, 32)}${obs ? `（${obs}观测）` : ''}${!isDouyin ? ' ' + m.url : ''}`
    })
    candidateBlocks.push('【听歌记变动】\n' + rows.join('\n'))
  }

  if (digest.creatorUpdates?.length) {
    const rows = digest.creatorUpdates
      .slice(0, 2)
      .map((c) => `· ${cleanText(c.name)}（${cleanText(c.desc)}）${!isDouyin ? ' ' + c.url : ''}`)
    candidateBlocks.push('【大博主追更】\n' + rows.join('\n'))
  }

  if (!candidateBlocks.length) {
    candidateBlocks.push('今日各平台暂无新增重点条目，可点开春至翻看近两日名场面与双人选集。')
  }

  // Progressively pack sections/lines within 1840 UTF-8 bytes (and 500 chars for Douyin).
  const chosen = [header]
  for (const block of candidateBlocks) {
    const trial = [...chosen, block, footer].join('\n\n')
    if (utf8Bytes(trial) <= MAX_PUSH_BYTES && (!isDouyin || platformText('douyin', trial).length <= 500)) {
      chosen.push(block)
      continue
    }
    // Try line-by-line truncation of this block so we keep at least its top items.
    const [blockHead, ...blockRows] = block.split('\n')
    if (blockRows.length > 1) {
      const partial = [blockHead]
      for (const r of blockRows) {
        const subTrial = [...chosen, [...partial, r].join('\n'), footer].join('\n\n')
        if (utf8Bytes(subTrial) <= MAX_PUSH_BYTES && (!isDouyin || platformText('douyin', subTrial).length <= 500)) {
          partial.push(r)
        } else {
          break
        }
      }
      if (partial.length > 1) chosen.push(partial.join('\n'))
    }
  }

  const rawText = [...chosen, footer].join('\n\n')
  return isDouyin ? platformText('douyin', rawText) : rawText
}

export function formatAlertsText(alerts, { target = 'feishu', checked = '' } = {}) {
  if (!Array.isArray(alerts) || !alerts.length) {
    return { text: '', includedIds: [] }
  }
  const isDouyin = target === 'douyin'
  const iconFor = { official: '🌟', match: '🏆', show: '🎬', creator: '🔥', music: '🎵' }
  const header = '春至 · 重大节点即时雷达'
  const footerLines = [
    ...(isDouyin ? [] : [`全站汇总 ${reportUrl('evening')}`]),
    ...(checked ? [`核对至 ${String(checked).slice(0, 16).replace('T', ' ')}（北京时间）`] : []),
  ]
  const footer = footerLines.join('\n')

  const lines = []
  const includedIds = []
  for (const a of alerts.slice(0, 5)) {
    const mark = iconFor[a.kind] || '⚡'
    const linkPart = !isDouyin && a.url ? `\n${a.url}` : ''
    const entry = `${mark} 【${cleanText(a.badge)}】${cleanText(a.title)}\n${cleanText(a.detail)}${linkPart}`
    const candidate = [header, ...lines, entry, ...(footer ? [footer] : [])].join('\n\n')
    if (utf8Bytes(candidate) > MAX_PUSH_BYTES) break
    if (isDouyin) {
      const compact = platformText('douyin', candidate)
      if (compact.endsWith('…') || compact.length > 500) break
    }
    lines.push(entry)
    includedIds.push(a.id)
  }

  if (!lines.length) {
    const first = alerts[0]
    const shortEntry = `${iconFor[first.kind] || '⚡'} 【${cleanText(first.badge)}】${briefSentence(first.title, 60)}`
    lines.push(shortEntry)
    includedIds.push(first.id)
  }

  const full = [header, ...lines, ...(footer ? [footer] : [])].join('\n\n')
  return {
    text: isDouyin ? platformText('douyin', full) : full,
    includedIds,
  }
}

export function stripAlertSpoilers(alerts) {
  return (alerts || []).map(({ rawTitle, rawDetail, rawUrl, ...rest }) => rest)
}

export function stripDigestSpoilers(digest) {
  if (!digest) return digest
  const cleanHeadlines = (digest.headlines || []).map((h) =>
    h.spoilerFold ? { ...h, spoilerFold: { hidden: true } } : h,
  )
  const cleanPairs = (digest.pairPicks || []).map(({ rawTitle, rawReason, links, ...p }) =>
    p.spoiler ? { ...p, links: [] } : { ...p, links },
  )
  const cleanHotItem = ({ rawTitle, rawUrl, ...h }) => h
  const cleanHot = {
    pair: (digest.hotTopics?.pair || []).map(cleanHotItem),
    solo: (digest.hotTopics?.solo || []).map(cleanHotItem),
    total: digest.hotTopics?.total || 0,
  }
  const cleanMusic = (digest.musicUpdates || []).map(({ rawTitle, rawSummary, ...m }) => m)
  return {
    ...digest,
    headlines: cleanHeadlines,
    pairPicks: cleanPairs,
    hotTopics: cleanHot,
    musicUpdates: cleanMusic,
    sections: (digest.sections || []).map((s) =>
      s.key === 'headlines'
        ? { ...s, items: cleanHeadlines }
        : s.key === 'pairPicks'
          ? { ...s, items: cleanPairs }
          : s.key === 'hotTopics'
            ? { ...s, items: [...cleanHot.pair, ...cleanHot.solo], buckets: cleanHot }
            : s.key === 'musicUpdates'
              ? { ...s, items: cleanMusic }
              : s,
    ),
  }
}

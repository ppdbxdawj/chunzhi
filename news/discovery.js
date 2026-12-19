import { archiveUrl, day, eventUrl, latest, linkFor, momentUrl, source } from './core.js'
import { isPair } from './period.js'
import { highlights } from './brief.js'
const idOK = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(s)
const line = (s, n) =>
  typeof s === 'string' && !!s.trim() && s.length <= n && !/[\x00-\x1f\u202a-\u202e]/.test(s)
export function assertScenes(doc) {
  if (doc?.schema !== 1 || !Array.isArray(doc.items) || doc.items.length > 300) throw Error('专题目录格式不对')
  const used = new Set()
  for (const m of doc.items) {
    if (
      !idOK(m?.id) ||
      used.has(m.id) ||
      !line(m.group, 26) ||
      !line(m.name, 72) ||
      !line(m.hook, 140) ||
      !line(m.description, 350) ||
      !Array.isArray(m.keywords) ||
      m.keywords.length > 35 ||
      !m.keywords.every((x) => line(x, 45)) ||
      !Array.isArray(m.steps) ||
      m.steps.length < 2 ||
      m.steps.length > 15
    )
      throw Error('专题资料缺失 ' + m?.id)
    used.add(m.id)
    const parts = new Set()
    for (const s of m.steps) {
      if (
        !['story', 'event', 'archive'].includes(s?.kind) ||
        !idOK(s.id) ||
        !line(s.why, 220) ||
        parts.has(s.kind + s.id)
      )
        throw Error('专题步骤不对 ' + m.id)
      parts.add(s.kind + s.id)
    }
  }
  return doc
}
export function sceneIndex(catalog, feed, docs = {}) {
  const maps = Object.fromEntries(
    Object.entries({ story: feed, event: docs.events, archive: docs.archive }).map(([k, d]) => [
      k,
      new Map((d?.items || []).map((v) => [v.id, v])),
    ]),
  )
  const book = []
  for (const m of assertScenes(catalog).items) {
    const steps = []
    for (const s of m.steps) {
      const t = maps[s.kind].get(s.id)
      if (!t) continue
      const story = s.kind === 'story'
      const at = story ? latest(t).slice(0, 10) : t.date
      const refs = story
        ? t.links.map((l) => ({
            label: l.label,
            url: l.url,
            platform: source(l.url),
            at: l.at,
            basis: l.basis,
          }))
        : t.refs.map(([label, url]) => ({ label, url }))
      const locator = story ? linkFor(t) : s.kind === 'event' ? eventUrl(t.id) : archiveUrl(t.id)
      const type = story
        ? t.category === '二创'
          ? '粉丝二创'
          : t.category === '新糖'
            ? '互动讨论'
            : t.category
        : t.kind
      steps.push({ ...s, title: t.title, type, at, updated: t.updated, rev: t.rev, locator, refs })
    }
    if (!steps.length) continue
    const touched = steps
      .map((t) => t.updated)
      .sort()
      .at(-1)
    book.push({ ...m, steps, touched, href: momentUrl(m.id) })
  }
  return book
}
export function orderSteps(scene, order) {
  const sorted = [...scene.steps]
  if (order === 'story') return sorted
  return sorted.sort((a, b) =>
    !a.at ? (!b.at ? 0 : 1) : !b.at ? -1 : (order === 'latest' ? -1 : 1) * a.at.localeCompare(b.at),
  )
}
export function recentPicks(feed, hours = 48, now = Date.now()) {
  if (![48, 168].includes(hours)) throw Error('仅支持 48 或 168 小时')
  const results = []
  for (const t of feed.items) {
    if (!isPair(t)) continue
    const links = t.links.filter((l) => Date.parse(l.at) > now - hours * 3600000 && Date.parse(l.at) <= now)
    if (!links.length) continue
    const row = { ...t, links },
      at = latest(row)
    const [pick] = highlights([row], 'day')
    if (!pick) continue
    const age = (now - Date.parse(at)) / 3600000
    const score =
      (1 + (t.pick ? 0.45 : 0) + Math.min(0.45, 0.22 * (links.length - 1))) * Math.pow(2, -age / (hours * 0.5))
    results.push({
      ...pick,
      score,
      selected: !!t.pick,
      day: at.slice(0, 10),
      platforms: [...new Set(links.map((l) => source(l.url)))],
    })
  }
  return results
    .sort((a, b) => b.score - a.score || b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    .slice(0, 10)
}
export function periods(feed, docs = {}, now = Date.now()) {
  const ref = day(now)
  const dates = new Map()
  const byDay = (d) => {
    if (!dates.has(d)) dates.set(d, { date: d, topics: 0, pairs: 0, extras: 0 })
    return dates.get(d)
  }
  for (const row of feed.items)
    for (const d of new Set(row.links.map((l) => l.at.slice(0, 10)))) {
      if (d > ref) continue
      const item = byDay(d)
      item.topics++
      if (isPair(row)) item.pairs++
    }
  for (const n of ['events', 'archive'])
    for (const t of docs[n]?.items || []) {
      if (n === 'archive' && !['图册', '视频', '采访', '联创'].includes(t.kind)) continue
      if (/^\d{4}-\d\d-\d\d$/.test(t.date) && t.date <= ref) byDay(t.date).extras++
    }
  return [...dates.values()].sort((a, b) => b.date.localeCompare(a.date))
}
export const normalize = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/后会有期/g, '后会友期')
    .replace(/白小纯|bxc/g, '小纯')
    .replace(/qzz/g, '青稚')
    .replace(/[，、。\s「」！？!?"'·]+/g, '')
const FOOTAGE_RE = /原片|正片|完整版|出处|哪一期|第几期|哪期|在哪儿?看|在哪里看|哪里看/u
export const hasFootageIntent = (q) => FOOTAGE_RE.test(String(q || ''))
export function cleanSearchTerm(part) {
  const raw = String(part || '').trim()
  if (!raw || /^https?:/i.test(raw)) return raw
  const noPrefix = raw
    .replace(/^(?:帮我找|我想看|想看|找一下|找找|搜一下|请问|求问|求)(?=.{2,})/u, '')
    .replace(/^(?:找|搜|看)(?=.{2,})/u, '')
    .trim()
  const cleaned = noPrefix
    .replace(
      /(?:的)?(?:原片|正片|完整版|出处|是哪一期|哪一期|第几期|哪期|在哪儿?看|在哪里看|哪里看|视频|片段|回放|原帖)+(?:吗|呀|呢|吧|啦)?$/u,
      '',
    )
    .replace(/(?:吗|呀|呢|吧|啦)$/u, '')
    .trim()
  if (cleaned.length >= 2 || /^\d+(?:\.\d+)?$/.test(cleaned)) return cleaned
  if (FOOTAGE_RE.test(raw)) return '正片'
  if (/视频/.test(raw)) return '视频'
  return raw
}
// A scene can span several episodes. Only route an exact cue to a known reference,
// never to the first video in a matching scene or the first link in an archive row.
const footageGuides = [
  {
    terms: ['蒜苗', '认蒜苗', '认菜'],
    id: 'v-shopping-list', part: '采购食材', clip: '认蒜苗', moment: 'kitchen',
    title: '认蒜苗 · 加更版第五期',
    note: '在「采购食材」里找两个人逛菜摊的那段。',
  },
  {
    terms: ['买菜清单', '买菜单', '清单篇', '买菜事变'],
    id: 'v-shopping-list', part: '采购食材', clip: '清单篇', moment: 'kitchen',
    title: '买菜清单 · 加更版第五期',
    note: '在「采购食材」里找两个人抢着看清单的那段。',
  },
  {
    terms: ['豆皮', '干豆皮', '湿豆皮', '干湿豆皮', '挑豆皮'],
    id: 'v-beancurd', part: '采购食材', clip: '挑豆皮', moment: 'beancurd-and-menu',
    title: '挑豆皮 · 加更版第五期',
    note: '从买菜那段看起，和后来聊菜单卡的「第三次谈话」分开看。',
  },
  {
    terms: ['还好有你在', '还好有你', '成长经历', '青稚坦言想和好', '沉浸版第六期上', '沉浸版第6期上'],
    id: 'v-immersive-six', part: '第6期上', moment: 'glad-you-were-there',
    title: '聊成长经历 · 沉浸版第六期上',
    note: '「还好有你在」是同担剪辑的标题。节目选集里找「青稚坦言想和好」。',
  },
  {
    terms: ['零帧起吵', '青稚小纯零帧起吵', '小纯聊心结被青稚气红温'],
    id: 'v-immersive-four', part: '第4期上',
    title: '零帧起吵 · 沉浸版第四期上',
    note: '在 11 月 6 日上集找白小纯聊心结的那段。',
  },
  {
    terms: ['分享音乐', '青稚小纯分享音乐'],
    id: 'v-immersive-music', part: '第九期下', fallbackPart: '沉浸版目录', moment: 'immersive',
    title: '分享音乐 · 沉浸版 12 月 11 日下集',
    note: '在目录里选「青稚白小纯分享音乐」。',
  },
  {
    terms: ['8.5', '8.5分', '八点五', '八点五分', '友谊评分', '友情打分', '友谊打分', '青稚给小纯打分'],
    withIntent: '打分',
    id: 'v-marks', part: '沉浸版选集', clip: '打分切片', moment: 'one-point-five',
    title: '友谊打分 · 沉浸版第六期下',
    note: '选 11 月 20 日下集「青稚给白小纯友谊评分8.5」。沉浸版部分内容需会员。',
  },
  {
    terms: ['泪海', '青稚泪海', '青雉泪海', '裹毯落泪', '裹着毯子哭', '青稚哭了'],
    id: 'v-blanket', part: '第5期上', moment: 'tears-to-snow',
    title: '裹毯落泪 · 第五期上',
    note: '配《泪海》的是同担剪辑。想看前后文，从正片 30:33 看起。',
  },
  {
    terms: ['雪山', '雪山谈心', '雪山告白', '雪山表白', '雪山对谈', '重新认识', '你就是很好的人'],
    id: 'v-snow', part: '第7期下', moment: 'snow-talk',
    title: '雪山谈心 · 第七期下',
    note: '从《重新认识》20:25 看起。想听「你就是很好的人」，翻到 34:43。',
  },
  {
    terms: ['cczz出场', '夏决出场', '纯稚出场', '青稚小纯出场', '赛场重逢', '重新做朋友'],
    withIntent: '出场',
    id: 'v-return', part: '第8期下', moment: 'find-suk',
    title: '夏决出场 · 第八期下',
    note: '正片 32:45 说起重新做朋友，33:17 是两个人出场。',
  },
  {
    terms: ['四选一', '先救谁', '先救根', '先救根儿', '先救根嘛', '四选一先救根嘛', '先救礼根', '先救小纯'],
    id: 'v-rescue', part: '先救谁', moment: 'rescue-choice',
    title: '四选一 · 第六期下',
    note: '节目短片从头听就有完整问答。回正片找「细节观察」那道假设题。',
  },
]
export function footageAnswer(query, archive, catalog) {
  const raw = normalize(query).replace(/[《》“”,]/g, '')
  if (!raw || /https?:|原帖/.test(raw) || !archive?.items) return null
  const term = cleanSearchTerm(raw.replace(/[是在](?=哪一?期|第几期)/u, ''))
  const guide = footageGuides.find((g) => g.terms.includes(term) || (g.withIntent === term && hasFootageIntent(raw)))
  if (!guide) return null
  const video = archive.items.find((t) => t.kind === '视频' && t.id === guide.id)
  if (!video) return null
  const scene = catalog?.items?.find((m) => m.id === guide.moment)
  // 打分的期数来自名场面；资料库只有打分切片和共用选集，不能把上集当作下集。
  let refs = video.refs
  if (guide.id === 'v-marks') {
    if (!scene?.steps.some((s) => s.kind === 'archive' && s.id === video.id)) return null
    refs = archive.items.filter((t) => t.kind === '视频' && t.tag.includes('沉浸版')).flatMap((t) => t.refs)
  }
  const primary =
    refs.find(
      ([label, url]) => normalize(label).includes(guide.part) && /^https:\/\/(?:www|w)\.mgtv\.com\//.test(url),
    ) ||
    (guide.fallbackPart &&
      refs.find(
        ([label, url]) =>
          normalize(label).includes(guide.fallbackPart) && /^https:\/\/(?:www|w)\.mgtv\.com\//.test(url),
      ))
  if (!primary) return null
  const kind = /目录|选集/.test(primary[0]) ? '芒果 TV' : video.tag === '节目短片' ? video.tag : '节目原片'
  const links = [{ url: primary[1], label: `${kind} · ${primary[0]}` }]
  const clip = guide.clip && video.refs.find(([label, url]) => label.includes(guide.clip) && source(url) === '抖音')
  if (clip) links.push({ url: clip[1], label: `${video.tag.includes('饭剪') ? '饭剪' : '切片'} · ${clip[0]}` })
  const note = guide.note + (video.tag.includes('会员') ? '需芒果会员。' : '')
  return { title: guide.title, note, links, momentId: scene?.id || '' }
}
export function findScenes(index, q = '') {
  const s = String(q || '').trim()
  if (!s) return index.slice()
  const rawParts = s.split(/\s+/).map(normalize).filter(Boolean)
  const cleanParts = s
    .split(/\s+/)
    .map((x) => normalize(cleanSearchTerm(x)))
    .filter(Boolean)
  const wantsSource = hasFootageIntent(s)
  return index
    .map((m) => {
      const main = normalize(m.name)
      const words = m.keywords.map(normalize)
      const text = [main, ...words, m.description, m.hook, m.group, ...m.steps.map((t) => t.title)]
        .map(normalize)
        .join('|')
      const exactHit = rawParts.length > 0 && rawParts.every((p) => text.includes(p))
      const cleanHit = !exactHit && cleanParts.length > 0 && cleanParts.every((p) => text.includes(p))
      if (!exactHit && !cleanHit) return null
      const active = exactHit ? rawParts : cleanParts
      const sourceBonus =
        wantsSource && m.steps.some((t) => t.kind === 'archive' && t.type === '视频') ? 2 : 0
      return {
        m,
        score:
          active.reduce((a, p) => a + (words.includes(p) ? 8 : main.includes(p) ? 4 : 1), 0) +
          sourceBonus,
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.m)
}
export function cleanProgress(x) {
  const keys = (arr, re) =>
    Array.isArray(arr)
      ? [...new Set(arr.filter((s) => typeof s === 'string' && re.test(s)))].slice(0, 1500)
      : []
  return {
    saved: keys(x?.saved, /^[a-z0-9][a-z0-9_-]{0,79}$/),
    steps: keys(x?.steps, /^(?:event|story|archive):[a-z0-9][a-z0-9_-]{0,79}@\d{1,10}$/),
  }
}
export const stepKey = (t) => t.kind + ':' + t.id + '@' + t.rev

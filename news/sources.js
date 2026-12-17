// Static public register. UIDs/links are deliberately independent of mutable observations.
const sina = (id, name, owner, uid, tip) => ({
  id,
  name,
  owner,
  kind: 'sina',
  group: ['bai', 'qing'].includes(id) ? '本人' : '赛事',
  url: 'https://www.sina.cn/media/' + uid,
  tip,
})
const bili = (id, name, uid, sid, av, tip) => ({
  id,
  name,
  owner: name,
  kind: 'bili',
  group: '陪看',
  url: 'https://space.bilibili.com/' + uid + '/channel/collectiondetail?sid=' + sid,
  reader: 'https://www.bilibili.com/video/av' + av + '/',
  tip,
})
const dou = (id, name, uid, tip) => ({
  id,
  name,
  owner: 'SEVENTEEN',
  kind: 'dou',
  group: '豆列',
  url: 'https://www.douban.com/doulist/' + uid + '/' + (id === 'all-db' ? '?sort=time&start=0' : ''),
  tip,
})
export const defaultRegister = [
  sina('qing', '青稚', 'Tianba青稚', '7476539366', '微博里的照片、比赛和直播通知。'),
  sina('bai', '白小纯', '童家堡白小纯', '6739933108', '翻「小纯修炼日记」，也能在这儿找到新合作。'),
  bili(
    'tang',
    '唐马鹿',
    '43111066',
    '9494127',
    '117693009107337',
    '想从第一回补起就选这份。番外穿插在中间，按标题找回数。',
  ),
  bili(
    'yue',
    '粤男有话儿',
    '274412048',
    '9544272',
    '117676986925430',
    '想直接看饭桌争执，点第 8 回。第 11 回第 5 段还能看到买菜。',
  ),
  bili(
    'rex',
    '方山厨子Rex',
    '274459325',
    '9706816',
    '117567666585724',
    '听听从电竞角度看节目的人怎么说。悬崖那一期有一个多小时。',
  ),
  dou('history', '纯稚考古', '165236704', '以前一起打比赛的时候，队友都怎么说？从这儿翻旧帖。'),
  dou('show', '纯稚后会友期', '165236749', '看完一集，想找同一段的讨论，到这里翻。'),
  dou('threads', '纯稚高楼', '165438647', '楼太长找不到下一栋了？这里收了好几栋续楼。'),
  dou('all-db', '纯稚汇总', '165153021', '按收藏时间往前翻，比赛、节目和长评都在里面。'),
  {
    id: 'mango',
    name: '《后会友期》',
    owner: '芒果TV',
    group: '节目',
    kind: 'mango',
    url: 'https://www.mgtv.com/h/914227.html',
    tip: '节目正片和选集。页面上的更新日期包括整档节目。',
  },
  sina('pel', 'PEL 和平精英职业联赛', 'PEL和平精英职业联赛', '7307175708', '赛程、单挑对阵和官方战报。'),
  sina('tianba', '天霸', '天霸电子竞技俱乐部', '5261925371', '看青稚的首发名单和赛后战报。'),
  sina('tec', '湖南 TEC', '湖南TEC和平精英分部', '6292668589', '看小纯在刺激杯的首发和轮换。'),
  sina(
    'tjb',
    '宜春童家堡',
    '宜春童家堡电子竞技俱乐部',
    '7479063227',
    '小纯的俱乐部动态。每场出战阵容看当天首发。',
  ),
]
const defaultById = new Map(defaultRegister.map((s) => [s.id, Object.freeze({ ...s })]))
Object.freeze(defaultRegister.forEach((s) => Object.freeze(s)) || defaultRegister)
export const register = defaultRegister.map((s) => ({ ...s }))
let byId = new Map(register.map((s) => [s.id, s]))
export const getSource = (id) => byId.get(id)
const sourceGroups = ['本人', '陪看', '豆列', '节目', '赛事']
const cleanLine = (v, max) =>
  typeof v === 'string' &&
  v.trim() === v &&
  v.length > 0 &&
  v.length <= max &&
  !/[\x00-\x1f<>"'\u202a-\u202e]|javascript:|data:|token=|cookie=|xsec_token/i.test(v)
export function validateSourceDescriptor(s) {
  ensure(
    s &&
      typeof s === 'object' &&
      !Array.isArray(s) &&
      typeof s.id === 'string' &&
      !Object.hasOwn(Object.prototype, s.id) &&
      /^[a-z][a-z0-9-]{1,39}$/.test(s.id) &&
      cleanLine(s.name, 36) &&
      cleanLine(s.owner, 36) &&
      cleanLine(s.tip, 90) &&
      sourceGroups.includes(s.group) &&
      ['sina', 'bili', 'dou', 'mango'].includes(s.kind),
    s?.id || '新来源',
  )
  const expectedKeys = s.kind === 'bili' ? 'group,id,kind,name,owner,reader,tip,url' : 'group,id,kind,name,owner,tip,url'
  ensure(Object.keys(s).sort().join(',') === expectedKeys, s.id)
  if (s.kind === 'sina') ensure(/^https:\/\/www\.sina\.cn\/media\/\d{6,16}$/.test(s.url), s.id)
  if (s.kind === 'bili') {
    ensure(
      /^https:\/\/space\.bilibili\.com\/\d{4,20}\/channel\/collectiondetail\?sid=\d{4,20}$/.test(s.url) &&
        /^https:\/\/www\.bilibili\.com\/video\/(?:av\d{5,20}|BV[0-9A-Za-z]{10})\/$/.test(s.reader),
      s.id,
    )
  }
  if (s.kind === 'dou') ensure(/^https:\/\/www\.douban\.com\/doulist\/\d{5,14}\/(?:\?sort=time&start=0)?$/.test(s.url), s.id)
  if (s.kind === 'mango') ensure(/^https:\/\/www\.mgtv\.com\/h\/\d{4,12}\.html$/.test(s.url), s.id)
  return s
}
export function applyExtraSources(extra = []) {
  const seen = new Set(defaultRegister.map((s) => s.id))
  const additions = []
  for (const raw of extra || []) {
    ensure(!defaultById.has(raw?.id) && !seen.has(raw?.id), raw?.id || '重复来源')
    const valid = validateSourceDescriptor(raw)
    seen.add(valid.id)
    additions.push({ ...valid })
  }
  register.splice(0, register.length, ...defaultRegister.map((s) => ({ ...s })), ...additions)
  byId = new Map(register.map((s) => [s.id, s]))
  return register
}
export function resetExtraSources() {
  register.splice(0, register.length, ...defaultRegister.map((s) => ({ ...s })))
  byId = new Map(register.map((s) => [s.id, s]))
}
export const validStamp = (s) =>
  typeof s === 'string' &&
  /^20\d\d-\d\d-\d\dT\d\d:\d\d\+08:00$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(Date.parse(s) + 28800000).toISOString().slice(0, 16) === s.slice(0, 16)
export const labels = {
  ok: '读到目录',
  limited: '暂时受限',
  partial: '只读到部分',
  older: '页面比上次旧',
  error: '读取失败',
}
const ensure = (c, id) => {
  if (!c) throw Error('来源记录有误 ' + id)
}
export function checkMark(s, m, at) {
  ensure(
    m &&
      typeof m.key === 'string' &&
      typeof m.count === 'number' &&
      Number.isSafeInteger(m.count) &&
      m.count > 0 &&
      m.count <= 999999 &&
      typeof m.ref === 'string',
    s.id,
  )
  if (s.kind === 'sina') ensure(validStamp(m.key) && m.key <= at && /^\d{16,20}$/.test(m.ref), s.id)
  if (s.kind === 'dou') ensure(validStamp(m.key) && m.key <= at && /^\d{5,14}$/.test(m.ref), s.id)
  if (s.kind === 'bili') ensure(m.key === String(m.count) && /^[0-9a-f]{16}$/.test(m.ref), s.id)
  if (s.kind === 'mango') {
    const mangoRef = s.url.match(/\/h\/(\d+)\.html$/)?.[1] || '914227'
    ensure(
      validStamp(m.key + 'T00:00+08:00') && m.key <= at.slice(0, 10) && m.count === 1 && m.ref === mangoRef,
      s.id,
    )
  }
  ensure(Object.keys(m).length === 3, s.id)
}
export function validateSources(doc) {
  ensure(
    doc?.schema === 1 &&
      validStamp(doc.checked) &&
      Array.isArray(doc.items) &&
      doc.items.length >= defaultRegister.length &&
      doc.items.length <= 64,
    '总表',
  )
  const seen = new Set()
  for (const t of doc.items) {
    const core = defaultById.get(t.id)
    const s = core || (t?.source?.id === t?.id ? validateSourceDescriptor(t.source) : null)
    ensure(
      s &&
        t.source &&
        (!core ||
          (Object.keys(core).length === Object.keys(t.source).length &&
            Object.entries(core).every(([k, v]) => t.source[k] === v))) &&
        !seen.has(t.id) &&
        Object.hasOwn(labels, t.status) &&
        validStamp(t.attempt) &&
        t.attempt <= doc.checked &&
        validStamp(t.success) &&
        t.success <= t.attempt &&
        validStamp(t.changed) &&
        t.changed <= t.success &&
        Number.isSafeInteger(t.rev) &&
        t.rev > 0 &&
        Number.isSafeInteger(t.misses) &&
        t.misses >= 0 &&
        [1, 2, 4, 6].includes(t.hours),
      t.id,
    )
    ensure((t.status === 'ok') === (t.attempt === t.success) && (t.misses === 0) === (t.status === 'ok'), t.id)
    checkMark(s, t.mark, t.success)
    ensure(
      Array.isArray(t.trail) &&
        t.trail.length <= 168 &&
        t.trail.every(
          (r, i) =>
            Array.isArray(r) &&
            validStamp(r[0]) &&
            r[0] <= t.attempt &&
            (!i || r[0] < t.trail[i - 1][0]) &&
            ['base', 'same', 'move', 'miss'].includes(r[1]),
        ),
      t.id,
    )
    seen.add(t.id)
  }
  ensure(
    defaultRegister.every((c) => seen.has(c.id)),
    '总表',
  )
  return doc
}
export const isDue = (t, now) =>
  Math.floor(Number(now) / 3600000) - Math.floor(Date.parse(t.attempt) / 3600000) >= t.hours
export function sourceReport(doc, q = '', now = Date.now()) {
  const items = validateSources(doc)
    .items.map((t) => {
      const reg = getSource(t.id)
      const s = reg && reg.kind === t.source.kind && reg.url === t.source.url ? reg : t.source,
        m = t.mark
      const latest = s.kind === 'sina' ? 'https://www.sina.cn/news/detail/' + m.ref + '.html' : s.url
      const desc =
        s.kind === 'sina'
          ? '微博 · ' + m.key.slice(5, 16).replace('T', ' ')
          : s.kind === 'bili'
            ? '合集里有 ' + m.count + ' 条'
            : s.kind === 'dou'
              ? m.count + ' 条收藏 · ' + m.key.slice(5, 16).replace('T', ' ')
              : '更新至 ' + m.key + ' 期'
      return {
        ...s,
        latest,
        desc,
        checked: t.attempt,
        lastSuccess: t.success,
        changed: t.changed,
        rev: t.rev,
        state: labels[t.status],
        hours: t.hours,
        misses: t.misses,
        stale: t.status !== 'ok' || now - Date.parse(t.success) > (t.hours + 1) * 36e5,
      }
    })
    .filter((s) =>
      [s.name, s.id, s.group, s.owner, s.tip].some((x) => x.toLowerCase().includes(q.toLowerCase())),
    )
  return {
    checked: doc.checked,
    count: items.length,
    items,
    notice:
      '北京时间。仅记录主页、选集和豆列。rev 增加表示目录有变动，收藏时间与发帖时间不同。先核实内容再提醒，不得据此推断两人的关系。',
  }
}

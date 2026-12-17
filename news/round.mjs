// Offline reducer for public list observations. Receives plain text from a permitted web reader.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { getSource, validateSources, validateSourceDescriptor, applyExtraSources, checkMark, validStamp, isDue } from './sources.js'
const assert = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const at = (x) => x.slice(0, 16).replace(' ', 'T') + '+08:00'
const hash = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16)
export function parseListing(id, text) {
  const s = getSource(id)
  assert(
    s &&
      typeof text === 'string' &&
      text.length < 2000000 &&
      (text.includes(s.reader || s.url) || text.includes(s.url.split('?')[0])),
    '来源不匹配 ' + id,
  )
  const plain = text.replace(/^L\d+: */gm, '').replace(/\n+/g, '\n')
  assert(plain.includes(s.owner), '作者不匹配 ' + id)
  if (s.kind === 'sina') {
    const rows = plain
      .split('【')
      .flatMap((x) => {
        const p = x.match(/^(\d+)†(.{1,36}?) (20\d\d-\d\d-\d\d \d\d:\d\d)/)
        return p && p[2] === s.owner
          ? [
              {
                click: Number(p[1]),
                time: at(p[3]),
                preview: x.slice(p[0].length, p[0].length + 140).split('】')[0],
              },
            ]
          : []
      })
      .sort((a, b) => b.time.localeCompare(a.time))
    assert(rows.length >= 5, '只读到简介或列表不完整')
    return { key: rows[0].time, count: rows.length, rows }
  }
  if (s.kind === 'dou') {
    const key = plain.match(/(20\d\d-\d\d-\d\d \d\d:\d\d):\d\d更新/)?.[1],
      count = plain.match(/全部\((\d+)\)/)?.[1],
      link = plain.split('来自：豆瓣小组')[1]?.match(/【\d+†[^】]+】[^【]+【(\d+)†/)
    assert(plain.includes(s.name) && key && count && link, '没有豆列时间或首条作品')
    return { key: at(key), count: Number(count), click: Number(link[1]) }
  }
  if (s.kind === 'mango') {
    const key = plain.match(/更新至(20\d\d-\d\d-\d\d)期/)?.[1]
    const ref = s.url.match(/\/h\/(\d+)\.html$/)?.[1] || '914227'
    const expectedTitle = s.name.replace(/[《》]/g, '').trim()
    assert(key && plain.includes(expectedTitle), '未读到节目期次')
    return { key, count: 1, ref }
  }
  const m = plain.match(/（\d+\/(\d+)）/),
    list = plain
      .slice(m?.index || 0)
      .split('简介\n')[1]
      ?.split('【')[0]
      ?.trim()
  assert(
    m && list && /纯稚/.test(list) && /\d:\d\d$/.test(list) && list.match(/\d+:\d\d/g)?.length >= Number(m[1]),
    'B 站选集不全',
  )
  return { key: m[1], count: Number(m[1]), ref: hash(list.replace(/\s/g, '')) }
}
export function apply(doc, batch, now = Date.now()) {
  const checked = batch.checked
  assert(
    validStamp(checked) &&
      Date.parse(checked) <= now + 300000 &&
      (!doc || checked > validateSources(doc).checked),
    '时钟或基准异常',
  )
  assert(
    Array.isArray(batch.items) &&
      batch.items.length &&
      new Set(batch.items.map((t) => t.id)).size === batch.items.length,
    '重复或空批次',
  )
  const records = new Map((doc?.items || []).map((t) => [t.id, t]))
  for (const x of batch.items) {
    const prev = records.get(x.id),
      s = getSource(x.id) || (x?.source ? validateSourceDescriptor(x.source) : prev?.source),
      m = x.mark
    assert(
      s &&
        ['ok', 'partial', 'limited', 'error'].includes(x.status) &&
        Object.keys(x).every((k) => ['id', 'status', 'mark', 'source'].includes(k)),
      x.id,
    )
    let status = x.status
    if (status === 'ok') {
      checkMark(s, m, checked)
      if (prev && (s.kind === 'bili' ? m.count < prev.mark.count : m.key < prev.mark.key)) status = 'older'
    } else assert(!m, '失败时不能带入新位置')
    const ok = status === 'ok'
    assert(prev || ok, '首次检查没有可读目录 ' + x.id)
    if (ok && prev && s.kind === 'sina' && m.key === prev.mark.key && m.ref < prev.mark.ref) status = 'older'
    const accepted = status === 'ok'
    const moved = !!(
      accepted &&
      prev &&
      (m.key !== prev.mark.key || m.ref !== prev.mark.ref || (s.kind === 'dou' && m.count !== prev.mark.count))
    )
    const trail = [
      [checked, !prev ? 'base' : !accepted ? 'miss' : moved ? 'move' : 'same'],
      ...(prev?.trail || []),
    ]
      .filter((r) => Date.parse(checked) - Date.parse(r[0]) < 7 * 864e5)
      .slice(0, 168)
    const misses = accepted ? 0 : prev.misses + 1
    const hits = trail.filter((r) => r[1] === 'move').length
    const quiet = trail.slice(0, 4).every((r) => r[1] === 'same') && trail.length >= 4
    const hours =
      misses >= 5
        ? 6
        : misses >= 3
          ? 4
          : !accepted
            ? 1
            : s.kind === 'sina' || hits >= 2 || moved
              ? 1
              : quiet
                ? s.kind === 'bili'
                  ? 6
                  : 4
                : 2
    records.set(x.id, {
      id: x.id,
      status,
      attempt: checked,
      success: accepted ? checked : prev.success,
      changed: moved || !prev ? checked : prev.changed,
      rev: (prev?.rev || 1) + Number(moved),
      misses,
      hours,
      mark: accepted ? m : prev.mark,
      trail,
      source: getSource(x.id) || s,
    })
  }
  return validateSources({
    schema: 1,
    checked,
    items: [...records.values()].map((t) => ({ ...t, source: getSource(t.id) || t.source })),
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, a, b] = process.argv.slice(2),
    read = (p) => JSON.parse(readFileSync(p, 'utf8'))
  try {
    const cfg = read(new URL('./site-config.json', import.meta.url))
    if (Array.isArray(cfg?.extraSources)) applyExtraSources(cfg.extraSources)
  } catch (e) {
    if (e?.code !== 'ENOENT') throw e
  }
  if (cmd === 'parse') console.log(JSON.stringify(parseListing(a, readFileSync(b, 'utf8'))))
  else if (cmd === 'plan')
    console.log(
      JSON.stringify(
        validateSources(read('sources.json'))
          .items.filter((t) => isDue(t, Date.now()))
          .map(({ id, mark, source }) => ({ ...(getSource(id) || source), mark })),
      ),
    )
  else if (cmd === 'apply')
    writeFileSync(b, JSON.stringify(apply(read('sources.json'), read(a)), null, 2) + '\n', { flag: 'wx' })
  else throw Error('用法 node round.mjs plan | parse id page.txt | apply batch.json new.json')
}

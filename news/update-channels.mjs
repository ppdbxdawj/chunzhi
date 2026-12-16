// Apply a verified public editorial batch without assigning new ids to updates.
// Node >=20, no packages, no network access or in-place writes.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { stamp } from './core.js'
import { validateChannel, makeCalendar } from './channels.js'

const requireOk = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const content = ({ updated, rev, ...rest }) => rest

export function revise(source, batch, now = Date.now()) {
  const when = batch.checked
  requireOk(when === stamp(when) && Date.parse(when) <= now + 600000, '检查时间异常')
  requireOk(
    Object.keys(batch).every((k) => ['checked', 'events', 'archive'].includes(k)),
    '不支持的字段',
  )
  const changes = [],
    output = {}
  for (const name of ['events', 'archive']) {
    const doc = validateChannel(source[name], name)
    const rows = new Map(doc.items.map((t) => [t.id, t]))
    const ids = new Set()
    const list = batch[name] ?? []
    requireOk(Array.isArray(list) && list.length <= 25, '请分批核对')
    for (const patch of list) {
      const { id } = patch,
        old = rows.get(id)
      requireOk(!ids.has(id), '重复编号 ' + id)
      ids.add(id)
      if (old && isDeepStrictEqual(content(old), content(patch))) continue
      requireOk(old ? patch.rev === old.rev : !patch.rev, '版本冲突 ' + id)
      requireOk(when > doc.checked, '请先同步主分支')
      requireOk(patch.refs?.length > 0, '没有出处')
      requireOk(!old || old.refs.every((r) => patch.refs.some((a) => a[1] === r[1])), '不能自动删去旧出处')
      requireOk(
        !old || patch.refs.some((r) => !old.refs.some((x) => x[1] === r[1])),
        '实质进展需要新增来源',
      )
      requireOk(!old || old.kind === patch.kind, '不要将不同类别合成一条')
      if (name === 'events') {
        requireOk(!patch.export || patch.stage !== 'result', '赛果不能当成新预告')
        requireOk(patch.stage !== 'result' || patch.score?.length, '赛果应由读者展开查看')
        requireOk(!patch.score || patch.kind === '比赛', '只有赛事有分数')
        requireOk(
          !(patch.who === 'both' && patch.kind === '商务') || patch.relation === '双人合作',
          '双人合作须明确官宣',
        )
      }
      const next = { ...content(patch), rev: (old?.rev || 0) + 1, updated: when }
      rows.set(id, next)
      changes.push({ name, id, rev: next.rev })
    }
    output[name] = changes.some((c) => c.name === name)
      ? validateChannel({ ...doc, checked: when, items: [...rows.values()] }, name)
      : doc
  }
  return { ...output, changes, ical: makeCalendar(output.events) }
}

async function run([input, out, ...extra]) {
  requireOk(input && out && !extra.length, '用法 node update-channels.mjs batch.json out')
  const read = async (p) => JSON.parse(await readFile(p, 'utf8'))
  const source = { events: await read('events.json'), archive: await read('archive.json') }
  const next = revise(source, await read(input))
  if (next.changes.length) {
    await mkdir(out, { recursive: true })
    for (const k of ['events', 'archive'])
      if (next[k] !== source[k])
        await writeFile(join(out, k + '.json'), JSON.stringify(next[k], null, 2) + '\n', { flag: 'wx' })
    if (next.ical !== makeCalendar(source.events))
      await writeFile(join(out, 'calendar.ics'), next.ical, { flag: 'wx' })
  }
  console.log(JSON.stringify(next.changes))
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })

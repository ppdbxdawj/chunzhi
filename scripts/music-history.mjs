// Read-only archive lookup. Include silent baselines, which are intentionally absent from RSS.
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { loadMusicStore } from '../news/music-cli.mjs'
import { sortSnapshotsDesc, validTime, validateMusicStoreCrossRefs } from '../news/music-core.js'

export function musicHistory({ index, notes, archives }, { who, at, id } = {}) {
  if (who && !['bai', 'qing'].includes(who)) throw Error('--who 仅支持 bai 或 qing')
  if (at && (!who || !validTime(at) || id)) throw Error('--at 须给出 --who 和北京时间（含 +08:00），不能与 --id 合用')
  validateMusicStoreCrossRefs(index, notes, archives)
  const records = new Map(index.snapshots.map(s => [s.id, s]))
  const entries = new Map()
  for (const archive of Object.values(archives)) {
    for (const [key, entry] of Object.entries(archive.snapshots)) {
      if (entries.has(key)) throw Error(`跨月快照编号重复：${key}`)
      entries.set(key, entry)
      if (!records.has(key)) records.set(key, { id: key, ...entry })
    }
  }
  const rows = sortSnapshotsDesc([...records.values()]).filter(s => !who || s.playlistId === who)
  if (!id && !at) return rows.map(({ id, playlistId, observedAt, coverage }) => ({
    id, playlistId, observedAt, coverage, total: entries.get(id)?.tracks.length ?? null,
  }))
  const selected = rows.find(s => id ? s.id === id : s.observedAt <= at)
  if (!selected) throw Error('此时间或编号没有可核对的记录')
  const entry = entries.get(selected.id)
  if (entry?.coverage !== 'full') throw Error(`${selected.id} 只有局部记录，不能还原为完整歌单`)
  return { id: selected.id, ...entry }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    who: { type: 'string' }, id: { type: 'string' }, at: { type: 'string' }, dir: { type: 'string' },
  } })
  const store = await loadMusicStore(values.dir)
  console.log(JSON.stringify(musicHistory(store, values), null, 2))
}

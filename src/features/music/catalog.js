// Read-only, public display data. These versions must never feed observation baselines.
async function getFile(path) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const res = await fetch(new URL('./music/catalog/' + path, import.meta.url), {
      cache: 'no-cache', credentials: 'omit', signal: controller.signal,
    })
    if (!res.ok) throw Error('catalog')
    const body = await res.json()
    if (body.schema !== 1) throw Error('schema')
    return body
  } finally { clearTimeout(timer) }
}

export async function catalogFor(pid, playlist) {
  const pl = (await getFile('index.json')).playlists[pid]
  if (!['bai', 'qing'].includes(pid) || !playlist?.playlistId || pl.playlistId !== playlist.playlistId ||
      !pl.versions.length || pl.latest !== pl.versions[0].id ||
      !pl.versions.every((v,i,a) => v.playlistId === pid &&
        ['public_archive','reconstructed'].includes(v.origin) &&
        v.previousId === (a[i+1]?.id ?? null) && (!i || v.observedAt < a[i-1].observedAt) &&
        /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d\+08:00$/.test(v.observedAt) &&
        /^[a-zA-Z0-9_-]+\.json$/.test(v.file.split('/').pop()) &&
        v.file === pid + '/' + v.observedAt.slice(0,7) + '/' + v.id.replace(/[^a-zA-Z0-9_-]/g,'_') + '.json')) throw Error('index')
  return pl.versions
}

export async function catalogRows(v) {
  const entry = await getFile(v.file)
  if (['id','playlistId','observedAt','total','contentHash','origin','sourceId','previousId'].some(k => entry[k] !== v[k]) ||
      !Array.isArray(entry.tracks) || !v.total || entry.tracks.length !== v.total ||
      !entry.tracks.every((t,i) => t.pos === i+1 && typeof t.title === 'string' && t.title.trim())) throw Error('version')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(entry.tracks)))
  if (Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('') !== v.contentHash) throw Error('hash')
  return entry
}

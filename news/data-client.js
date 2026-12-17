// Unified data-plane client.
// Published data stays alongside this module, even when the reader changes directories.
// Optionally supports <meta name="chunzhi-data-base" content="https://.../news/"> with automatic local fallback.

export function configuredDataBase(doc = typeof document !== 'undefined' ? document : null) {
  const meta = doc?.querySelector?.('meta[name="chunzhi-data-base"]')?.getAttribute('content')?.trim() || ''
  if (!meta) return ''
  try {
    const u = new URL(meta, typeof location !== 'undefined' ? location.href : 'https://ppdbxdawj.github.io/chunzhi/news/')
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') return ''
    if (u.username || u.password) return ''
    return u.href.endsWith('/') ? u.href : u.href + '/'
  } catch {
    return ''
  }
}

export function dataCandidates(relPath, doc) {
  const cleanName = String(relPath).replace(/^(?:\.\/|\.\.\/)+/, '')
  const base = configuredDataBase(doc)
  const local = new URL(cleanName, import.meta.url).href
  if (!base) return [local]
  const edgeUrl = base + cleanName
  return edgeUrl === local ? [local] : [edgeUrl, local]
}

export async function fetchDataResponse(relPath, options = {}, request = fetch) {
  const urls = dataCandidates(relPath)
  let lastErr = null
  for (const url of urls) {
    try {
      const res = await request(url, options)
      if (res.ok) return res
      lastErr = new Error('HTTP ' + res.status)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr || new Error('Failed to fetch ' + relPath)
}

export async function fetchDataJson(relPath, options = {}, request = fetch) {
  const res = await fetchDataResponse(
    relPath,
    { cache: 'no-store', ...options },
    request,
  )
  return res.json()
}

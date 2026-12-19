// Prepare a verified, disposable Pages overlay. No credentials or writes to the running site.
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { loadMusicStore, persistResult, syncRemoteStore, validateStore } from '../news/music-cli.mjs'
import { validateArtifact } from '../news/edge/worker.mjs'
import { deriveAll } from '../news/derive-data.mjs'

const news = fileURLToPath(new URL('../news/', import.meta.url))

export async function stagePagesData({ out, edgeUrl, source = news, music = true, weibo = false, request = fetch }) {
  if (!out || !edgeUrl) throw Error('需要 --out 新目录和 CHUNZHI_EDGE_URL')
  const base = new URL(edgeUrl)
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw Error('请使用不含凭据、查询参数或锚点的 HTTPS Edge 地址')
  if (!music && !weibo) throw Error('未选择同步来源')
  const url = base.href.replace(/\/+$/, '')
  const target = resolve(out)
  await mkdir(dirname(target), { recursive: true })
  const tmp = await mkdtemp(join(dirname(target), '.pages-stage-'))
  const work = join(tmp, 'news')
  const read = (href, opts) => request(href, { ...opts, redirect: 'error', cache: 'no-store' })
  const result = {}
  try {
    await mkdir(work)
    if (music) {
      const { index, notes, archives } = await loadMusicStore(source)
      // Keep the compatibility projection inside the temporary tree, never beside the caller's output.
      const paths = {
        newsDir: work, indexPath: join(work, 'music-index.json'), notesPath: join(work, 'music-notes.json'),
        snapshotsDir: join(work, 'music-snapshots'), rssPath: join(work, 'music.xml'),
        compatPath: join(tmp, 'edition.json'),
      }
      await persistResult(paths, { index, archives, updatedMonths: Object.keys(archives) }, notes, { writeNotes: true })
      const sync = await syncRemoteStore({ newsDir: work, edgeUrl: url, request: read })
      if (!sync.ok) throw Error(sync.reason || '远端音乐同步失败')
      const selected = await loadMusicStore(work)
      if (sync.action === 'local-newer' || selected.index.checked !== sync.remoteChecked ||
          selected.notes.updated !== sync.remoteNotesUpdated) throw Error('R2 版本落后于工作副本，请核对后再同步')
      // A release could have changed between pulling the index and retrieving an older month's tracks.
      for (const [name, lock] of Object.entries(sync.remoteLocks)) {
        if (lock.layer !== 'r2') throw Error(`${name} 无已发布 R2 版本，禁止把回源副本作为新版本发布`)
        const head = await read(`${url}/news/${name}`, {
          method: 'HEAD', signal: AbortSignal.timeout(10000), headers: { 'cache-control': 'no-cache' },
        })
        if (!head.ok || head.headers.get('x-chunzhi-layer') !== 'r2' || head.headers.get('etag') !== lock.etag)
          throw Error(`${name} 在同步期间已变化，请重试`)
      }
      await deriveAll({ dir: work, targets: ['edition', 'music'], write: true })
      await validateStore(work)
      result.music = sync.action
    }
    if (weibo) {
      const res = await read(`${url}/news/weibo-sample.json`, { signal: AbortSignal.timeout(10000) })
      if (!res.ok || res.headers.get('x-chunzhi-layer') !== 'r2') throw Error('微博快照未从 R2 读取')
      const raw = await res.text()
      result.weibo = validateArtifact('weibo-sample.json', raw).stamp
      const local = validateArtifact('weibo-sample.json', await readFile(join(source, 'weibo-sample.json'), 'utf8'))
      if (!result.weibo || result.weibo < local.stamp) throw Error('微博快照时间倒退或为空')
      await writeFile(join(work, 'weibo-sample.json'), raw, { flag: 'wx' })
    }
    // Refuse an existing path, including a symlink. Only replace our own empty reservation.
    await mkdir(target)
    await rename(work, target)
    return result
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, weibo: { type: 'boolean' }, 'weibo-only': { type: 'boolean' },
  } })
  const result = await stagePagesData({
    out: values.out, edgeUrl: process.env.CHUNZHI_EDGE_URL,
    music: !values['weibo-only'], weibo: values.weibo || values['weibo-only'],
  })
  console.log(JSON.stringify(result))
}

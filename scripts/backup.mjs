// Public data only. Never include an Actions workspace, credentials, or delivery/reader state.
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { deriveAll } from '../news/derive-data.mjs'
import { validateStore } from '../news/music-cli.mjs'
import { validateArtifact } from '../news/edge/worker.mjs'
import { stagePagesData } from './stage-pages-data.mjs'

const source = fileURLToPath(new URL('../news/', import.meta.url))
const required = [
  'feed.json', 'checks.json', 'archive.json', 'events.json', 'sources.json', 'site-config.json',
  'moments.json', 'weibo-sample.json', 'issues.json', 'music-notes.json', 'music-index.json',
]
const isArchive = name => /^music-snapshots\/20\d\d-(0[1-9]|1[0-2])\.json$/.test(name)
const digest = body => createHash('sha256').update(body).digest('hex')

async function ordinaryFile(path) {
  if (!(await lstat(path)).isFile()) throw Error(`拒绝备份非普通文件：${path}`)
  return readFile(path)
}

// Only materialise a verified copy. Recovery never writes into an existing project or R2.
async function inNewDirectory(out, run) {
  if (!out) throw Error('请通过 --out 指定一个不存在的目录')
  const target = resolve(out)
  await mkdir(dirname(target), { recursive: true })
  const tmp = await mkdtemp(join(dirname(target), '.chunzhi-backup-'))
  try {
    const result = await run(tmp)
    await mkdir(target)
    await rename(tmp, target)
    return result
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function readBackup(dir) {
  const manifest = JSON.parse(await ordinaryFile(join(dir, 'manifest.json')))
  if (manifest.schema !== 1 || manifest.format !== 'chunzhi-public-data' ||
      !required.every(name => Object.hasOwn(manifest.files || {}, name))) throw Error('备份清单不完整')
  for (const subdir of ['news', 'news/music-snapshots']) {
    if (!(await lstat(join(dir, subdir))).isDirectory()) throw Error(`备份路径不是普通目录：${subdir}`)
  }
  const data = new Map()
  for (const [name, hash] of Object.entries(manifest.files)) {
    if (!required.includes(name) && !isArchive(name)) throw Error(`非公开备份路径：${name}`)
    const file = await ordinaryFile(join(dir, 'news', name))
    if (digest(file) !== hash) throw Error(`备份校验失败：${name}`)
    validateArtifact(name, file.toString('utf8'))
    data.set(name, file)
  }
  return data
}

async function reconstruct(backup, tmp) {
  const files = await readBackup(backup)
  const dir = join(tmp, 'news')
  await mkdir(join(dir, 'music-snapshots'), { recursive: true })
  for (const [name, file] of files) await writeFile(join(dir, name), file, { flag: 'wx' })
  await deriveAll({ dir, write: true })
  const check = await deriveAll({ dir })
  if (check.changed.length) throw Error(`恢复后派生结果不一致：${check.changed.join(', ')}`)
  const verified = await validateStore(dir)
  return { files: files.size, ...verified }
}

export async function createBackup({ out, dir = source, edgeUrl, music = !!edgeUrl, weibo = false, request = fetch }) {
  if ((music || weibo) && !edgeUrl) throw Error('缺少 CHUNZHI_EDGE_URL，拒绝降级为本地副本')
  return inNewDirectory(out, async tmp => {
    const overlay = join(tmp, 'remote')
    if (edgeUrl) await stagePagesData({ out: overlay, source: dir, edgeUrl, music, weibo, request })
    const musicDir = music ? overlay : dir
    const months = (await readdir(join(musicDir, 'music-snapshots')))
      .map(name => `music-snapshots/${name}`).filter(isArchive).sort()
    const files = {}
    await mkdir(join(tmp, 'news/music-snapshots'), { recursive: true })
    for (const name of [...required, ...months]) {
      const remote = (music && name.startsWith('music-')) || (weibo && name === 'weibo-sample.json')
      const file = await ordinaryFile(join(remote ? overlay : dir, name))
      files[name] = digest(file)
      await writeFile(join(tmp, 'news', name), file, { flag: 'wx' })
    }
    await writeFile(join(tmp, 'manifest.json'), JSON.stringify({
      schema: 1, format: 'chunzhi-public-data', createdAt: new Date().toISOString(), files,
    }, null, 2) + '\n')
    // A backup is only useful if the whole public data tree can actually be restored.
    const check = join(tmp, 'recovery-test')
    const result = await reconstruct(tmp, check)
    await rm(check, { recursive: true })
    if (edgeUrl) await rm(overlay, { recursive: true })
    return result
  })
}

export function restoreBackup({ backup, out }) {
  if (!backup) throw Error('需要 --backup 备份目录')
  return inNewDirectory(out, tmp => reconstruct(backup, tmp))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string' }, backup: { type: 'string' }, edge: { type: 'boolean' }, weibo: { type: 'boolean' } },
  })
  const [command] = positionals
  if (positionals.length !== 1 || !['create', 'restore'].includes(command))
    throw Error('用法：create [--edge] [--weibo] --out 新目录 | restore --backup 备份目录 --out 新目录')
  console.log(JSON.stringify(command === 'restore'
    ? await restoreBackup(values)
    : await createBackup({ ...values, music: !!values.edge,
      edgeUrl: (values.edge || values.weibo) ? process.env.CHUNZHI_EDGE_URL : undefined })))
}

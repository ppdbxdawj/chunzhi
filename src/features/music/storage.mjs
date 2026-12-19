// Node-only filesystem layer for layered music artifacts:
// - Strict path & symlink containment inside `<newsDir>/music/`
// - Pre-write immutability gate for existing immutable snapshots/diffs and monthly archives
// - Crash-consistent leaf-first atomic writes (snapshots -> diffs -> timeline -> latest.json)
// - Full on-disk verification & monthly archive loading

import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import {
  computeSemanticTrackHash,
  computeTrackHash,
  safeSnapshotId,
  validateMusicSnapshotArchive,
} from '../../../news/music-core.js'
import {
  assertValidMusicArtifactPath,
  isImmutableMusicArtifactPath,
  isImmutableMusicSnapshotPath,
} from './artifacts.mjs'

function assert(cond, msg) {
  if (!cond) throw new Error(msg)
}

async function readIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

async function assertNoSymlinkEscape(rootDir, targetPath) {
  const rel = relative(rootDir, targetPath)
  assert(Boolean(rel) && !rel.startsWith('..') && !rel.startsWith(sep), `路径越界: ${targetPath}`)
  const parts = rel.split(sep).filter(Boolean)
  let cursor = rootDir
  for (const part of parts) {
    cursor = join(cursor, part)
    try {
      const st = await lstat(cursor)
      assert(!st.isSymbolicLink(), `拒绝通过符号链接写入或校验音乐产物目录: ${cursor}`)
    } catch (err) {
      if (err?.code === 'ENOENT') break
      throw err
    }
  }
}

// Resolve `<newsDir>/<relPath>` strictly inside `<newsDir>/music/` and verify no symlink escape.
export async function resolveSafeMusicArtifactPath(newsDir, relPath) {
  assertValidMusicArtifactPath(relPath)
  const resolvedNews = resolve(newsDir)
  const musicRoot = resolve(resolvedNews, 'music')
  const target = resolve(resolvedNews, relPath)
  assert(
    target.startsWith(musicRoot + sep),
    `音乐产物目标路径超出 music/ 目录边界: ${relPath} -> ${target}`,
  )
  await assertNoSymlinkEscape(resolvedNews, target)
  return target
}

function artifactWriteOrder(relPath) {
  if (isImmutableMusicSnapshotPath(relPath)) return 0
  if (relPath.startsWith('music/diffs/')) return 1
  if (relPath.startsWith('music/timeline/')) return 2
  if (relPath === 'music/latest.json') return 3
  return 4
}

async function writeAtomicFile(filePath, content) {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })
  const temp = join(dir, `.music-artifact-${randomUUID()}.tmp`)
  try {
    await writeFile(temp, content, 'utf8')
    await rename(temp, filePath)
  } catch (err) {
    await unlink(temp).catch(() => {})
    throw err
  }
}

// Pre-write verification & diff planning:
// Validates every path, checks directory boundary & symlinks, and REJECTS any attempt to overwrite
// an existing immutable snapshot or diff with different bytes BEFORE writing anything.
export async function planMusicArtifactWrites(newsDir, artifactsMap) {
  assert(artifactsMap instanceof Map, 'music artifacts 必须为 Map')
  const ordered = [...artifactsMap.entries()].sort(
    (a, b) => (artifactWriteOrder(a[0]) - artifactWriteOrder(b[0])) || a[0].localeCompare(b[0]),
  )

  const entries = []
  const changed = []
  const unchanged = []

  for (const [relPath, next] of ordered) {
    assert(typeof next === 'string' && next.length > 0, `音乐产物内容为空: ${relPath}`)
    const absPath = await resolveSafeMusicArtifactPath(newsDir, relPath)
    const prev = await readIfExists(absPath)

    if (prev !== null && prev !== next && isImmutableMusicArtifactPath(relPath)) {
      let detail = ''
      try {
        const prevDoc = JSON.parse(prev)
        const nextDoc = JSON.parse(next)
        if (prevDoc?.trackHash || nextDoc?.trackHash) {
          detail = ` (old trackHash=${prevDoc?.trackHash || 'none'}, new trackHash=${nextDoc?.trackHash || 'none'})`
        }
      } catch {
        detail = ' (磁盘既有文件已损坏或非 JSON)'
      }
      throw new Error(`拒绝覆写不一致的既有不可变音乐快照/差异: ${relPath}${detail}`)
    }

    entries.push({ relPath, absPath, prev, next })
    if (prev === next) unchanged.push(relPath)
    else changed.push(relPath)
  }

  return { entries, changed, unchanged }
}

// Atomically write planned music artifacts in crash-consistent leaf-first order.
export async function writeMusicArtifactsAtomic(newsDir, artifactsMap) {
  const plan = await planMusicArtifactWrites(newsDir, artifactsMap)
  for (const item of plan.entries) {
    if (item.prev === item.next) continue
    await writeAtomicFile(item.absPath, item.next)
  }
  return {
    changed: plan.changed,
    unchanged: plan.unchanged,
    total: plan.entries.length,
  }
}

// Pre-write immutability check on monthly compatibility archives (`music-snapshots/YYYY-MM.json`):
// Never allow dropping or altering any previously persisted snapshot ID in the monthly file.
export async function verifyMonthlyArchiveImmutabilityOnDisk(snapshotsDir, updatedMonths, nextArchives, nowLimit) {
  for (const ym of updatedMonths || []) {
    const filePath = join(snapshotsDir, `${ym}.json`)
    const prevRaw = await readIfExists(filePath)
    if (prevRaw == null) continue
    const prevDoc = JSON.parse(prevRaw)
    validateMusicSnapshotArchive(prevDoc, nowLimit)
    const nextDoc = nextArchives[ym]
    assert(Boolean(nextDoc), `待写月度冷档缺失: ${ym}`)
    for (const [id, oldEntry] of Object.entries(prevDoc.snapshots || {})) {
      const newEntry = nextDoc.snapshots?.[id]
      assert(Boolean(newEntry), `拒绝丢失磁盘上已有月度冷档快照: ${ym}/${id}`)
      const oldTrackHash = oldEntry.trackHash || computeTrackHash(oldEntry.tracks)
      const newTrackHash = newEntry.trackHash || computeTrackHash(newEntry.tracks)
      assert(
        oldTrackHash === newTrackHash &&
          computeSemanticTrackHash(oldEntry.tracks) === computeSemanticTrackHash(newEntry.tracks) &&
          oldEntry.observedAt === newEntry.observedAt &&
          oldEntry.playlistId === newEntry.playlistId,
        `拒绝覆写不一致的既有月度冷档快照: ${ym}/${id}`,
      )
    }
  }
}

// Load all existing `YYYY-MM.json` monthly archives from `<newsDir>/music-snapshots`.
export async function loadAllMonthlyArchives(snapshotsDir) {
  const archives = {}
  let entries
  try {
    entries = await readdir(snapshotsDir)
  } catch (err) {
    if (err?.code === 'ENOENT') return archives
    throw err
  }
  for (const name of entries.sort()) {
    if (!/^20\d\d-(?:0[1-9]|1[0-2])\.json$/.test(name)) continue
    const ym = name.slice(0, -'.json'.length)
    archives[ym] = JSON.parse(await readFile(join(snapshotsDir, name), 'utf8'))
  }
  return archives
}

async function listJsonFilesRecursive(rootDir, baseDir = rootDir) {
  const out = []
  let entries
  try {
    entries = await readdir(rootDir, { withFileTypes: true })
  } catch (err) {
    if (err?.code === 'ENOENT') return out
    throw err
  }
  for (const ent of entries) {
    const abs = join(rootDir, ent.name)
    assert(!ent.isSymbolicLink(), `音乐产物目录不允许符号链接: ${abs}`)
    if (ent.isDirectory()) {
      out.push(...(await listJsonFilesRecursive(abs, baseDir)))
    } else if (ent.isFile() && ent.name.endsWith('.json')) {
      out.push(relative(baseDir, abs).split(sep).join('/'))
    }
  }
  return out.sort()
}

// Verify on-disk `<newsDir>/music/` artifacts against expected buildMusicArtifacts() output,
// and verify integrity of all on-disk immutable snapshot files.
export async function verifyMusicArtifactsOnDisk(newsDir, artifactsMap, { requirePresent = false } = {}) {
  const resolvedNews = resolve(newsDir)
  const musicRoot = resolve(resolvedNews, 'music')

  let musicDirExists = false
  try {
    const st = await lstat(musicRoot)
    assert(!st.isSymbolicLink(), `music 目录不允许为符号链接: ${musicRoot}`)
    assert(st.isDirectory(), `music 路径必须是目录: ${musicRoot}`)
    musicDirExists = true
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }

  if (!musicDirExists) {
    if (requirePresent) {
      throw new Error(`缺少分层音乐产物目录: ${musicRoot}（请运行 derive-data.mjs --only music --write 生成）`)
    }
    return {
      present: false,
      synced: false,
      expectedCount: artifactsMap.size,
      verifiedSnapshots: 0,
    }
  }

  // 1. Every expected artifact must exist on disk and match byte-for-byte.
  for (const [relPath, expected] of artifactsMap.entries()) {
    const absPath = await resolveSafeMusicArtifactPath(resolvedNews, relPath)
    const actual = await readIfExists(absPath)
    if (actual === null) {
      throw new Error(`缺少音乐分层产物: news/${relPath}`)
    }
    if (actual !== expected) {
      if (isImmutableMusicArtifactPath(relPath)) {
        throw new Error(`不可变音乐快照/差异与真源不一致（疑似篡改或漂移）: news/${relPath}`)
      }
      throw new Error(`音乐分层产物与真源不一致: news/${relPath}`)
    }
  }

  // 2. Every immutable snapshot file on disk under `music/snapshots/` must be self-consistent and valid.
  const onDiskSnaps = await listJsonFilesRecursive(join(musicRoot, 'snapshots'), resolvedNews)
  for (const relPath of onDiskSnaps) {
    assert(isImmutableMusicSnapshotPath(relPath), `music/snapshots/ 下存在非法路径或文件名: ${relPath}`)
    const raw = await readFile(join(resolvedNews, relPath), 'utf8')
    const doc = JSON.parse(raw)
    assert(doc?.id && safeSnapshotId(doc.id) === relPath.split('/').at(-1).slice(0, -'.json'.length), `独立快照文件名与内部 id 不一致: ${relPath}`)
    assert(doc.trackHash === computeTrackHash(doc.tracks), `独立快照 trackHash 校验失败: ${relPath}`)
    if (doc.semanticHash != null) {
      assert(doc.semanticHash === computeSemanticTrackHash(doc.tracks), `独立快照 semanticHash 校验失败: ${relPath}`)
    }
  }

  return {
    present: true,
    synced: true,
    expectedCount: artifactsMap.size,
    verifiedSnapshots: onDiskSnaps.length,
  }
}

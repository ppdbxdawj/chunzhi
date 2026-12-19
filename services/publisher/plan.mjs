// Deterministic publish-plan builder for Chunzhi Edge Data Plane.
// Validates local truth sources, derives RSS/issues/ICS/music.xml,
// and when music-index.json + music-notes.json are published together (derive=true),
// conditionally dynamically imports src/features/music/artifacts.mjs (fail-closed)
// to include derived music/* public JSON projections in the same atomic transaction.

import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { validate } from '../../news/core.js'
import { makeCalendar, validateChannel } from '../../news/channels.js'
import { rss as buildFeedRss } from '../../news/collector.mjs'
import { renderIssues } from '../../news/issues.mjs'
import {
  buildMusicRss,
  referencedSnapshotFiles,
  validateMusicIndex,
  validateMusicNotes,
  validateMusicStoreCrossRefs,
} from '../../news/music-core.js'
import {
  isAllowedArtifact,
  isImmutableMusicPublicArtifact,
  isMusicPublicArtifact,
  isMusicSnapshotArtifact,
  isMutableMusicPublicArtifact,
  validateArtifact,
} from '../../infra/edge/artifacts.mjs'

export const DEFAULT_FILES = [
  'site-config.json',
  'feed.json',
  'checks.json',
  'events.json',
  'archive.json',
  'moments.json',
  'sources.json',
  'weibo-sample.json',
  'music-index.json',
  'music-notes.json',
]

export const DEFAULT_MUSIC_ARTIFACTS_URL = new URL('../../src/features/music/artifacts.mjs', import.meta.url).href

export function sha256HexSync(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
}

async function readIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8')
  } catch (err) {
    if (err?.code === 'ENOENT') return null
    throw err
  }
}

// Conditional dynamic import with strict fail-closed semantics:
// Only called when music-index.json + music-notes.json are being published together with derive=true.
// Never silently skips or degrades when the module is missing, broken, or lacks buildMusicArtifacts.
async function resolveMusicArtifactsBuilder({ musicArtifactsBuilder, musicArtifactsUrl }) {
  if (typeof musicArtifactsBuilder === 'function') {
    return musicArtifactsBuilder
  }
  const targetUrl = musicArtifactsUrl || DEFAULT_MUSIC_ARTIFACTS_URL
  let mod
  try {
    mod = await import(targetUrl)
  } catch (err) {
    throw new Error(`无法加载音乐公开产物派生模块 (${targetUrl}): ${err?.message || err}`)
  }
  if (typeof mod?.buildMusicArtifacts !== 'function') {
    throw new Error(`音乐公开产物派生模块缺少同步导出 buildMusicArtifacts(index, notes, archives): ${targetUrl}`)
  }
  return mod.buildMusicArtifacts
}

function publishPriority(name) {
  if (isMusicSnapshotArtifact(name)) return 0
  if (isImmutableMusicPublicArtifact(name)) return 1
  if (name === 'music-notes.json') return 2
  if (name === 'music-index.json') return 3
  if (isMutableMusicPublicArtifact(name)) return 4
  if (name === 'music.xml') return 5
  return 2
}

export async function buildPublishPlan({
  dir = new URL('../../news/', import.meta.url).pathname,
  files = [],
  all = false,
  derive = true,
  now = Date.now(),
  musicArtifactsBuilder = null,
  musicArtifactsUrl = '',
} = {}) {
  const root = resolve(dir)
  const requested = all || !files.length ? [...DEFAULT_FILES] : [...files]
  const rawMap = new Map()
  const derivedNames = new Set()

  for (const name of requested) {
    if (!isAllowedArtifact(name)) {
      throw new Error('不支持的数据面文件: ' + name)
    }
    const content = await readFile(join(root, name), 'utf8')
    rawMap.set(name, content)
  }

  if (derive && rawMap.has('feed.json')) {
    const feedDoc = validate(JSON.parse(rawMap.get('feed.json')))
    rawMap.set('rss.xml', buildFeedRss(feedDoc))
    derivedNames.add('rss.xml')
    const rendered = renderIssues(feedDoc, now)
    for (const [k, body] of Object.entries(rendered)) {
      rawMap.set(k, body)
      derivedNames.add(k)
    }
  }

  if (derive && rawMap.has('events.json')) {
    const eventsDoc = validateChannel(JSON.parse(rawMap.get('events.json')), 'events')
    rawMap.set('calendar.ics', makeCalendar(eventsDoc))
    derivedNames.add('calendar.ics')
  }

  // Always bundle referenced monthly archives alongside music-index.json so Edge never serves
  // an index pointing to missing R2 snapshot files, and cross-validate before publishing.
  let musicIndexDoc = null
  let musicNotesDoc = null
  const musicArchives = {}

  for (const [name, content] of rawMap.entries()) {
    if (isMusicSnapshotArtifact(name)) {
      const ym = name.slice('music-snapshots/'.length, -'.json'.length)
      musicArchives[ym] = JSON.parse(content)
    }
  }

  if (rawMap.has('music-index.json')) {
    musicIndexDoc = validateMusicIndex(JSON.parse(rawMap.get('music-index.json')))
    for (const relPath of referencedSnapshotFiles(musicIndexDoc)) {
      if (!rawMap.has(relPath)) {
        rawMap.set(relPath, await readFile(join(root, relPath), 'utf8'))
      }
      const ym = relPath.slice('music-snapshots/'.length, -'.json'.length)
      musicArchives[ym] = JSON.parse(rawMap.get(relPath))
    }
  }
  if (rawMap.has('music-notes.json')) {
    musicNotesDoc = validateMusicNotes(JSON.parse(rawMap.get('music-notes.json')))
  }

  let musicDeriveContext = null
  if (musicIndexDoc) {
    const notesForCheck = musicNotesDoc || validateMusicNotes(JSON.parse(await readFile(join(root, 'music-notes.json'), 'utf8')))
    validateMusicStoreCrossRefs(musicIndexDoc, notesForCheck, musicArchives)
    if (derive) {
      rawMap.set('music.xml', buildMusicRss(musicIndexDoc, notesForCheck))
      derivedNames.add('music.xml')
      musicDeriveContext = { index: musicIndexDoc, notes: notesForCheck, archives: musicArchives }
    }
  } else if (derive && musicNotesDoc) {
    const indexForDerive = validateMusicIndex(JSON.parse(await readFile(join(root, 'music-index.json'), 'utf8')))
    const checkArchives = {}
    for (const relPath of referencedSnapshotFiles(indexForDerive)) {
      const ym = relPath.slice('music-snapshots/'.length, -'.json'.length)
      checkArchives[ym] = JSON.parse(await readFile(join(root, relPath), 'utf8'))
    }
    validateMusicStoreCrossRefs(indexForDerive, musicNotesDoc, checkArchives)
    rawMap.set('music.xml', buildMusicRss(indexForDerive, musicNotesDoc))
    derivedNames.add('music.xml')
    musicDeriveContext = { index: indexForDerive, notes: musicNotesDoc, archives: checkArchives }
  }

  // Whenever music truth sources (music-index.json and/or music-notes.json) are published with derive=true,
  // conditionally dynamically import src/features/music/artifacts.mjs (fail-closed) so public music/* JSON projections
  // always ship atomically under the same manifest pointer alongside music.xml.
  if (musicDeriveContext) {
    const builder = await resolveMusicArtifactsBuilder({ musicArtifactsBuilder, musicArtifactsUrl })
    const generated = builder(musicDeriveContext.index, musicDeriveContext.notes, musicDeriveContext.archives)
    if (!(generated instanceof Map)) {
      throw new Error('buildMusicArtifacts(index, notes, archives) 必须同步返回 Map<news相对路径, UTF8文本>')
    }
    for (const [relPath, utf8Text] of generated.entries()) {
      if (!isMusicPublicArtifact(relPath)) {
        throw new Error('buildMusicArtifacts 返回了不在公开音乐白名单内的路径: ' + relPath)
      }
      if (typeof utf8Text !== 'string' || !utf8Text.trim()) {
        throw new Error('buildMusicArtifacts 返回了空内容: ' + relPath)
      }
      if (rawMap.has(relPath)) {
        if (sha256HexSync(rawMap.get(relPath)) !== sha256HexSync(utf8Text)) {
          throw new Error(`派生音乐产物与显式指定文件内容冲突: ${relPath}`)
        }
      } else if (isImmutableMusicPublicArtifact(relPath)) {
        // Same immutable object already on disk is allowed (idempotent); different bytes for same snapshot filename MUST fail.
        const onDisk = await readIfExists(join(root, relPath))
        if (onDisk !== null && sha256HexSync(onDisk) !== sha256HexSync(utf8Text)) {
          throw new Error(`拒绝覆盖磁盘上已有同名独立音乐快照/差异: ${relPath}`)
        }
      }
      rawMap.set(relPath, utf8Text)
      derivedNames.add(relPath)
    }
  }

  const orderedEntries = [...rawMap.entries()].sort(
    (a, b) => (publishPriority(a[0]) - publishPriority(b[0])) || a[0].localeCompare(b[0]),
  )

  const items = []
  for (const [name, body] of orderedEntries) {
    const meta = validateArtifact(name, body)
    items.push({
      name,
      body,
      bytes: Buffer.byteLength(body, 'utf8'),
      sha256: sha256HexSync(body),
      stamp: meta.stamp,
      contentType: meta.contentType,
      derived: derivedNames.has(name),
      immutable: meta.immutable,
    })
  }
  return items
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  MUSIC_WATCH_KEYS,
  isMusicWatchKey,
  musicWatchMeta,
  musicScopeForWatchKeys,
  musicSnapshotUrl,
  musicNoteUrl,
  parseMusicLocation,
  hasSubstantiveMusicDiff,
  isSubstantiveMusicSnapshot,
  isRadarEligibleMusicSnapshot,
  buildMusicBaselineSeen,
  musicWatchDelta,
  ackMusicWatchSeen,
  queryMusic,
  musicUpdates,
} from './music-sub.js'
import { legacyTarget } from './routes.js'
import { parseWatch, channelsFor } from './channels.js'
import {
  makeEveningDigest,
  scanMajorAlerts,
  formatEveningText,
  formatAlertsText,
  stripDigestSpoilers,
  stripAlertSpoilers,
} from './radar.js'
import { answer } from './agent.mjs'
import { notify } from './notify.mjs'

const NEWS_DIR = new URL('./', import.meta.url)
const liveFeed = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url), 'utf8'))
const liveEvents = JSON.parse(readFileSync(new URL('./events.json', import.meta.url), 'utf8'))
const liveArchive = JSON.parse(readFileSync(new URL('./archive.json', import.meta.url), 'utf8'))
const liveSources = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'))
const liveWeibo = JSON.parse(readFileSync(new URL('./weibo-sample.json', import.meta.url), 'utf8'))
const liveMusicIndex = JSON.parse(readFileSync(new URL('./music-index.json', import.meta.url), 'utf8'))
const liveMusicNotes = JSON.parse(readFileSync(new URL('./music-notes.json', import.meta.url), 'utf8'))

function makeFullUpdateSnapshot({
  id,
  playlistId = 'bai',
  who = playlistId === 'qing' ? '青稚' : '白小纯',
  observedAt = '2026-12-18T19:30:00+08:00',
  previousAt = '2026-12-18T12:47:49+08:00',
  kind = 'update',
  coverage = 'full',
  diff = {
    headline: '新增《风吹一夏》',
    focusKey: null,
    focusTitle: '《风吹一夏》',
    focusPos: 1,
    badge: '新增曲目',
    detail: '新增 1 项：#1 《风吹一夏》',
    summary: '新增 1 项：#1 《风吹一夏》',
    added: [{ pos: 1, title: '风吹一夏', artist: '测试歌手', mediaKind: 'track' }],
    missing: [],
    windowEvicted: [],
    moved: [],
    shifts: [],
  },
  noteKeys = [],
} = {}) {
  return {
    id,
    playlistId,
    who,
    observedAt,
    previousSnapshotId: `${playlistId}:baseline:2026-12-18T12:47:49`,
    previousAt,
    kind,
    coverage,
    snapshotFile: coverage === 'full' ? 'music-snapshots/2026-12.json' : null,
    counts: { total: 100, songs: 96, videos: 4 },
    noteKeys,
    diff,
  }
}

function cloneLiveMusic() {
  return {
    index: structuredClone(liveMusicIndex),
    notes: structuredClone(liveMusicNotes),
  }
}

function makeTempBundle({ corruptMusic = false, missingMusic = false, indexOverride = null, notesOverride = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chunzhi-music-sub-'))
  writeFileSync(join(dir, 'feed.json'), JSON.stringify(liveFeed))
  writeFileSync(join(dir, 'events.json'), JSON.stringify(liveEvents))
  writeFileSync(join(dir, 'archive.json'), JSON.stringify(liveArchive))
  writeFileSync(join(dir, 'sources.json'), JSON.stringify(liveSources))
  writeFileSync(join(dir, 'weibo-sample.json'), JSON.stringify(liveWeibo))
  if (!missingMusic) {
    if (corruptMusic) {
      writeFileSync(join(dir, 'music-index.json'), '{broken json')
      writeFileSync(join(dir, 'music-notes.json'), '{broken json')
    } else {
      writeFileSync(join(dir, 'music-index.json'), JSON.stringify(indexOverride || liveMusicIndex))
      writeFileSync(join(dir, 'music-notes.json'), JSON.stringify(notesOverride || liveMusicNotes))
    }
  }
  return dir
}

test('纯 ESM 模块约束：music-sub.js 与 radar.js 不含 Node 专用依赖，固定心愿未被修改', () => {
  for (const file of ['./music-sub.js', './radar.js']) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.doesNotMatch(code, /node:|Buffer\b|process\.env|fs\/promises/, file)
  }
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.ok(indexHtml.includes('但愿来年春至，同篇再写双星。'))
})

test('正式直链生成、解析、历史 hash 兼容与 news/ 单跳重定向', () => {
  const snapUrl = musicSnapshotUrl('qingzhi:2026-12-18T01:11:38')
  assert.equal(
    snapUrl,
    'https://ppdbxdawj.github.io/chunzhi/music/?snapshot=qingzhi%3A2026-12-18T01%3A11%3A38',
  )
  const noteUrl = musicNoteUrl('spring')
  assert.equal(noteUrl, 'https://ppdbxdawj.github.io/chunzhi/music/?note=spring')

  assert.deepEqual(parseMusicLocation(snapUrl), {
    tab: 'playlist',
    snapshotId: 'qingzhi:2026-12-18T01:11:38',
    noteKey: '',
    owner: '',
    modal: '',
    legacy: '',
    hasTarget: true,
  })
  assert.deepEqual(parseMusicLocation(noteUrl), {
    tab: 'journal',
    snapshotId: '',
    noteKey: 'spring',
    owner: '',
    modal: 'detail',
    legacy: '',
    hasTarget: true,
  })
  assert.deepEqual(parseMusicLocation('https://ppdbxdawj.github.io/chunzhi/music/?snapshot=2026-12-14T19%3A48%3A06&note=spring'), {
    tab: 'playlist',
    snapshotId: '2026-12-14T19:48:06',
    noteKey: 'spring',
    owner: '',
    modal: 'detail',
    legacy: '',
    hasTarget: true,
  })
  assert.deepEqual(parseMusicLocation('#journal/spring'), {
    tab: 'journal',
    snapshotId: '',
    noteKey: 'spring',
    owner: '',
    modal: 'detail',
    legacy: 'journal/spring',
    hasTarget: true,
  })
  assert.deepEqual(parseMusicLocation('#playlist/2026-12-14T19:48:06/note/spring'), {
    tab: 'playlist',
    snapshotId: '2026-12-14T19:48:06',
    noteKey: 'spring',
    owner: '',
    modal: 'detail',
    legacy: 'playlist/2026-12-14T19:48:06/note/spring',
    hasTarget: true,
  })
  assert.equal(parseMusicLocation('https://ppdbxdawj.github.io/chunzhi/music/').hasTarget, false)

  const base = new URL('https://ppdbxdawj.github.io/chunzhi/')
  assert.equal(
    legacyTarget(new URL('https://ppdbxdawj.github.io/chunzhi/news/?snapshot=qingzhi%3A2026-12-18T01%3A11%3A38'), base),
    'https://ppdbxdawj.github.io/chunzhi/music/?snapshot=qingzhi%3A2026-12-18T01%3A11%3A38',
  )
  assert.equal(
    legacyTarget(new URL('https://ppdbxdawj.github.io/chunzhi/news/?note=spring'), base),
    'https://ppdbxdawj.github.io/chunzhi/music/?note=spring',
  )
})

test('站内「我蹲的」m:bai:any / m:qing:any / m:both:any：首次不刷历史、快照与解读分开、重叠去重、断网保护与 chunzhi_watch 匹配提示', () => {
  assert.deepEqual(MUSIC_WATCH_KEYS, ['m:bai:any', 'm:qing:any', 'm:both:any'])
  for (const k of MUSIC_WATCH_KEYS) {
    assert.equal(isMusicWatchKey(k), true)
    assert.ok(musicWatchMeta(k)?.title)
    assert.throws(() => parseWatch(k), /chunzhi_music_updates/)
  }
  assert.equal(isMusicWatchKey('m:foo:any'), false)
  assert.equal(isMusicWatchKey('m:bai:live'), false)
  assert.equal(musicScopeForWatchKeys(['m:bai:any', 'm:qing:any']), 'both')
  assert.equal(musicScopeForWatchKeys(['m:qing:any']), 'qing')
  assert.deepEqual(channelsFor('chunzhi_watch', { watch: 'e:meet:any' }), ['events'])

  // 1. First subscribe baselines everything — zero historical flood
  const { index, notes } = cloneLiveMusic()
  const follows = {
    'm:bai:any': {
      title: musicWatchMeta('m:bai:any').title,
      seen: buildMusicBaselineSeen(index, notes, 'bai'),
    },
    'm:both:any': {
      title: musicWatchMeta('m:both:any').title,
      seen: buildMusicBaselineSeen(index, notes, 'both'),
    },
  }
  assert.equal(musicWatchDelta(follows, index, notes).total, 0)

  // 2. Offline / pending state never floods historical items
  const pendingFollows = {
    'm:qing:any': {
      title: musicWatchMeta('m:qing:any').title,
      pending: true,
      pendingParts: { index: true, notes: true },
      seen: {},
    },
  }
  assert.equal(musicWatchDelta(pendingFollows, index, notes).total, 0)
  assert.equal(musicWatchDelta(follows, null, null).total, 0)

  // 3. New objective snapshot (bai) + new note + revised note + baseline snapshot (ignored)
  const baiSnap = makeFullUpdateSnapshot({
    id: '2026-12-18T19:30:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T19:30:00+08:00',
  })
  const baseSnap = makeFullUpdateSnapshot({
    id: 'bai:baseline:2026-12-18T19:35:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T19:35:00+08:00',
    kind: 'baseline',
    diff: { added: [], missing: [], windowEvicted: [], moved: [], shifts: [] },
  })
  index.snapshots.unshift(baseSnap, baiSnap)
  index.checked = '2026-12-18T19:35:00+08:00'
  index.updated = '2026-12-18T19:35:00+08:00'

  const springNote = notes.items.find((n) => n.key === 'spring')
  springNote.rev += 1
  springNote.updatedAt = '2026-12-18T19:32:00+08:00'
  const addedNote = {
    ...structuredClone(springNote),
    key: 'summer-breeze',
    title: '风吹一夏',
    artist: '测试歌手',
    snapshotId: '2026-12-18T19:30:00',
    observedAt: '2026-12-18T19:30:00+08:00',
    updatedAt: '2026-12-18T19:33:00+08:00',
    rev: 1,
  }
  notes.items.unshift(addedNote)
  notes.updated = '2026-12-18T19:33:00+08:00'

  // Both m:bai:any and m:both:any match baiSnap + both notes, but local dedup returns each once!
  const delta = musicWatchDelta(follows, index, notes)
  assert.equal(delta.snapshots.length, 1)
  assert.equal(delta.snapshots[0].id, '2026-12-18T19:30:00')
  assert.equal(delta.snapshots[0].permalink, musicSnapshotUrl('2026-12-18T19:30:00'))

  assert.equal(delta.notes.length, 2)
  assert.equal(delta.notes.find((n) => n.noteKey === 'summer-breeze')?.action, 'added')
  assert.equal(delta.notes.find((n) => n.noteKey === 'spring')?.action, 'revised')
  assert.equal(delta.total, 3)

  // Acknowledge clears all pending items
  ackMusicWatchSeen(follows, index, notes)
  assert.equal(musicWatchDelta(follows, index, notes).total, 0)
  ackMusicWatchSeen(follows, liveMusicIndex, liveMusicNotes)
  assert.equal(musicWatchDelta(follows, index, notes).total, 0, '旧缓存不能把已读的修订重新标成未读')
})

test('chunzhi_music_updates：首次基线、同秒双人不漏、增量去重与解读修订独立追踪', () => {
  const { index, notes } = cloneLiveMusic()
  const now = Date.parse('2026-12-18T20:10:00+08:00')

  // First call with omitted / empty seen returns baseline without historical flood
  const first = musicUpdates(index, notes, { who: 'both' }, now)
  assert.equal(first.baseline, true)
  assert.equal(first.count, 0)
  assert.equal(first.items.length, 0)
  assert.ok(Object.keys(first.batchVersions).length >= 5 + 60)

  const seen = { ...first.batchVersions }

  // Same-second dual-playlist snapshots (bai & qing both at 2026-12-18T20:00:00+08:00)
  const sameSec = '2026-12-18T20:00:00+08:00'
  const baiSnap = makeFullUpdateSnapshot({
    id: '2026-12-18T20:00:00',
    playlistId: 'bai',
    observedAt: sameSec,
  })
  const qingSnap = makeFullUpdateSnapshot({
    id: 'qingzhi:2026-12-18T20:00:00',
    playlistId: 'qing',
    observedAt: sameSec,
    diff: {
      headline: '《海阔天空》调序',
      focusKey: null,
      focusTitle: '《海阔天空》',
      focusPos: 2,
      badge: '曲序调整',
      detail: '《海阔天空》 #5 → #2',
      summary: '《海阔天空》 #5 → #2',
      added: [],
      missing: [],
      windowEvicted: [],
      moved: [{ prevPos: 5, pos: 2, delta: -3, title: '海阔天空', artist: 'Beyond', mediaKind: 'track' }],
      shifts: [],
    },
  })
  index.snapshots.unshift(qingSnap, baiSnap)
  index.checked = sameSec
  index.updated = sameSec

  // Revise one existing note
  const targetNote = notes.items.find((n) => n.key === 'spring')
  targetNote.rev += 1
  targetNote.updatedAt = '2026-12-18T20:05:00+08:00'
  notes.updated = '2026-12-18T20:05:00+08:00'

  // Paginate with limit: 1 — verify BOTH same-second snapshots AND the revised note are delivered with zero loss or dup!
  const delivered = []
  let guard = 0
  while (guard++ < 10) {
    const batch = musicUpdates(index, notes, { who: 'both', seen, limit: 1 }, now)
    assert.equal(batch.baseline, false)
    if (!batch.count) break
    delivered.push(batch.items[0])
    Object.assign(seen, batch.batchVersions)
  }

  assert.equal(delivered.length, 3)
  assert.deepEqual(
    delivered.filter((x) => x.type === 'snapshot').map((x) => x.id).sort(),
    ['2026-12-18T20:00:00', 'qingzhi:2026-12-18T20:00:00'],
  )
  assert.equal(delivered.filter((x) => x.type === 'note').length, 1)
  assert.equal(delivered.find((x) => x.type === 'note').action, 'revised')
  assert.equal(delivered.find((x) => x.type === 'note').rev, targetNote.rev)

  // Subsequent poll produces 0
  const after = musicUpdates(index, notes, { who: 'both', seen }, now)
  assert.equal(after.count, 0)
  assert.equal(after.pending, 0)

  // kind: 'snapshots' works without notesDoc
  const snapOnly = musicUpdates(index, null, { who: 'both', kind: 'snapshots' }, now)
  assert.equal(snapOnly.baseline, true)
  assert.ok(Object.keys(snapOnly.batchVersions).every((k) => k.startsWith('s:')))
})

test('chunzhi_music 查询：最新、精确快照/单曲（含直链入参）、过滤与无效编号', () => {
  const ctx = { musicIndex: liveMusicIndex, musicNotes: liveMusicNotes, via: 'file' }
  const now = Date.parse('2026-12-18T15:00:00+08:00')

  const latestOut = answer(ctx, 'chunzhi_music', { limit: 3 }, now)
  assert.equal(latestOut.view, 'latest')
  assert.equal(latestOut.snapshots.length, 3)
  assert.equal(latestOut.snapshots[0].permalink, musicSnapshotUrl(latestOut.snapshots[0].id))
  assert.match(latestOut.notice, /并非收藏时间/)
  assert.match(latestOut.notice, /不推定为主动删除/)

  const bySnapId = answer(ctx, 'chunzhi_music', { snapshot: 'qingzhi:2026-12-18T01:11:38' }, now)
  assert.equal(bySnapId.state, 'available')
  assert.equal(bySnapId.snapshot.playlistId, 'qing')
  assert.ok(bySnapId.notes.length > 0)

  const bySnapUrl = answer(ctx, 'chunzhi_music', { snapshot: musicSnapshotUrl('2026-12-14T19:48:06') }, now)
  assert.equal(bySnapUrl.state, 'available')
  assert.equal(bySnapUrl.snapshot.id, '2026-12-14T19:48:06')

  const byNoteUrl = answer(ctx, 'chunzhi_music', { note: musicNoteUrl('spring') }, now)
  assert.equal(byNoteUrl.state, 'available')
  assert.equal(byNoteUrl.note.key, 'spring')
  assert.equal(byNoteUrl.note.permalink, musicNoteUrl('spring'))
  assert.ok(byNoteUrl.note.reading)

  const missing = answer(ctx, 'chunzhi_music', { note: 'does-not-exist' }, now)
  assert.equal(missing.state, 'unknown')
  assert.equal(missing.note, null)

  const qSearch = queryMusic(liveMusicIndex, liveMusicNotes, { view: 'notes', who: 'bai', q: '春', limit: 5 }, now)
  assert.ok(qSearch.notes.some((n) => n.key === 'spring'))
})

test('CLI + MCP 工具、--file 支持、失败不确认与无关查询绝不读取音乐文件', () => {
  // 1. Corrupt music files MUST NOT break unrelated CLI tools (proving they never read music JSON)
  const badDir = makeTempBundle({ corruptMusic: true })
  try {
    const cliBad = (...args) =>
      execFileSync(process.execPath, ['agent.mjs', '--file', join(badDir, 'feed.json'), '--json', ...args], {
        cwd: NEWS_DIR,
        encoding: 'utf8',
        stdio: 'pipe',
      })
    assert.ok(JSON.parse(cliBad('--status')).coverage.length > 0)
    assert.ok(JSON.parse(cliBad('--calendar', '--limit', '2')).items.length > 0)
    assert.ok(JSON.parse(cliBad('--archive', '--limit', '2')).items.length > 0)
    assert.ok(JSON.parse(cliBad('--watch', 'e:meet:any')).checks.events)
    // Evening & alerts also isolate corrupt music-index.json without breaking other channels!
    const evOut = JSON.parse(cliBad('--evening', '--date', '2026-12-17'))
    assert.equal(evOut.date, '2026-12-17')
    assert.deepEqual(evOut.musicUpdates, [])
    assert.ok(Array.isArray(JSON.parse(cliBad('--alerts')).items))
    // Whereas direct --music MUST report error (never pretend empty)
    assert.throws(() => cliBad('--music'))
  } finally {
    rmSync(badDir, { recursive: true, force: true })
  }

  // 2. CLI --music-updates --state + --ack (first baseline, failure does NOT advance state!)
  const { index, notes } = cloneLiveMusic()
  const okDir = makeTempBundle({ indexOverride: index, notesOverride: notes })
  const statePath = join(okDir, 'music-seen.json')
  try {
    const cli = (...args) =>
      execFileSync(process.execPath, ['agent.mjs', '--file', join(okDir, 'music-index.json'), '--json', ...args], {
        cwd: NEWS_DIR,
        encoding: 'utf8',
        stdio: 'pipe',
      })

    // First run returns baseline and does NOT create state file
    const baseOut = JSON.parse(cli('--music-updates', '--state', statePath))
    assert.equal(baseOut.baseline, true)
    assert.equal(baseOut.count, 0)
    assert.equal(existsSync(statePath), false)

    // Bad --ack fails and STILL does not create state file
    assert.throws(() => cli('--music-updates', '--state', statePath, '--ack', 's:nonexistent@1'))
    assert.equal(existsSync(statePath), false)

    // Explicit --ack baseline writes state atomically
    cli('--music-updates', '--state', statePath, '--ack', 'baseline')
    assert.equal(existsSync(statePath), true)
    assert.equal(JSON.parse(cli('--music-updates', '--state', statePath)).count, 0)

    // Now add a new substantive snapshot (using real past BJT timestamp after 12:47:49 baseline)
    const nextSnap = makeFullUpdateSnapshot({
      id: '2026-12-18T12:55:00',
      playlistId: 'bai',
      observedAt: '2026-12-18T12:55:00+08:00',
    })
    index.snapshots.unshift(nextSnap)
    index.checked = '2026-12-18T12:55:00+08:00'
    index.updated = '2026-12-18T12:55:00+08:00'
    writeFileSync(join(okDir, 'music-index.json'), JSON.stringify(index))

    const inc = JSON.parse(cli('--music-updates', '--state', statePath))
    assert.equal(inc.baseline, false)
    assert.equal(inc.snapshots.length, 1)
    assert.equal(inc.snapshots[0].id, '2026-12-18T12:55:00')

    // Invalid rev on --ack fails and leaves state untouched -> retry still returns the snapshot!
    assert.throws(() => cli('--music-updates', '--state', statePath, '--ack', 's:2026-12-18T12:55:00@2'))
    assert.equal(JSON.parse(cli('--music-updates', '--state', statePath)).snapshots.length, 1)

    // Valid --ack advances state -> next poll returns 0
    cli('--music-updates', '--state', statePath, '--ack', 's:2026-12-18T12:55:00@1')
    assert.equal(JSON.parse(cli('--music-updates', '--state', statePath)).count, 0)

    // 3. MCP JSON-RPC tools/list & tools/call verification
    const rpcInput =
      [
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'chunzhi_music', arguments: { note: 'spring' } } },
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'chunzhi_music_updates', arguments: { who: 'both' } } },
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'chunzhi_watch', arguments: { watch: 'm:bai:any' } } },
      ]
        .map((m) => JSON.stringify(m))
        .join('\n') + '\n'
    const proc = spawnSync(
      process.execPath,
      ['agent.mjs', '--file', join(okDir, 'feed.json'), '--mcp'],
      { cwd: NEWS_DIR, input: rpcInput, encoding: 'utf8' },
    )
    assert.equal(proc.status, 0, proc.stderr)
    const replies = proc.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const toolNames = replies[0].result.tools.map((t) => t.name)
    assert.ok(toolNames.includes('chunzhi_music'))
    assert.ok(toolNames.includes('chunzhi_music_updates'))
    assert.equal(JSON.parse(replies[1].result.content[0].text).note.key, 'spring')
    assert.equal(JSON.parse(replies[2].result.content[0].text).baseline, true)
    assert.equal(replies[3].result.isError, true)
    assert.match(replies[3].result.content[0].text, /chunzhi_music_updates/)
  } finally {
    rmSync(okDir, { recursive: true, force: true })
  }
})

test('雷达与 22:30 晚间摘要：实质 full 变更入摘要与 music-diff:<snapshotId>，排除基线/历史 partial/无变化/受限/仅修订，防剧透且不推定删除', () => {
  const now = Date.parse('2026-12-18T22:30:00+08:00')

  // 1. Live baseline + 5 partial historical snapshots MUST NOT spam evening digest or alerts!
  const liveEvening = makeEveningDigest(
    { feed: liveFeed, events: liveEvents, archive: liveArchive, sources: liveSources, weibo: liveWeibo, musicIndex: liveMusicIndex },
    { date: '2026-12-18', now, directWin: true },
  )
  assert.deepEqual(liveEvening.musicUpdates, [])
  const liveAlerts = scanMajorAlerts(
    { feed: liveFeed, events: liveEvents, sources: liveSources, weibo: liveWeibo, musicIndex: liveMusicIndex },
    { now, windowHours: 24, directWin: true },
  )
  assert.equal(liveAlerts.filter((a) => a.id.startsWith('music-diff:')).length, 0)

  // 2. Construct mixed snapshots to test every eligibility boundary without hardcoded IDs
  const { index } = cloneLiveMusic()
  const realFull = makeFullUpdateSnapshot({
    id: '2026-12-18T20:15:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T20:15:00+08:00',
    diff: {
      headline: '《天亮以前说再见》本期未显示',
      focusKey: null,
      focusTitle: '《天亮以前说再见》',
      focusPos: null,
      badge: '本期未显示',
      detail: '原 #2《天亮以前说再见》本期未显示',
      summary: '原 #2《天亮以前说再见》本期未显示',
      added: [],
      missing: [{ prevPos: 2, title: '天亮以前说再见', artist: '何野', mediaKind: 'track' }],
      windowEvicted: [],
      moved: [],
      shifts: [],
    },
  })
  const spoilerFull = makeFullUpdateSnapshot({
    id: 'qingzhi:2026-12-18T21:10:00',
    playlistId: 'qing',
    observedAt: '2026-12-18T21:10:00+08:00',
    diff: {
      headline: '新增《总决赛夺冠战报纪念曲》',
      focusKey: null,
      focusTitle: '《总决赛夺冠战报纪念曲》',
      focusPos: 1,
      badge: '新增曲目',
      detail: '新增 1 项：#1 《总决赛夺冠战报纪念曲》',
      summary: '新增 1 项：#1 《总决赛夺冠战报纪念曲》',
      added: [{ pos: 1, title: '总决赛夺冠战报纪念曲', artist: '测试', mediaKind: 'track' }],
      missing: [],
      windowEvicted: [],
      moved: [],
      shifts: [],
    },
  })
  const partialOnly = makeFullUpdateSnapshot({
    id: '2026-12-18T20:20:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T20:20:00+08:00',
    coverage: 'partial',
  })
  const baselineKind = makeFullUpdateSnapshot({
    id: '2026-12-18T20:25:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T20:25:00+08:00',
    kind: 'baseline',
  })
  const evictedOnly = makeFullUpdateSnapshot({
    id: '2026-12-18T20:30:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T20:30:00+08:00',
    diff: {
      headline: '无变化',
      focusKey: null,
      focusTitle: null,
      focusPos: null,
      badge: '无变化',
      detail: '',
      summary: '',
      added: [],
      missing: [],
      windowEvicted: [{ prevPos: 99, title: '尾曲', artist: '测试', mediaKind: 'track' }],
      moved: [],
      shifts: [],
    },
  })
  const limitedSnap = makeFullUpdateSnapshot({
    id: '2026-12-18T20:35:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T20:35:00+08:00',
  })
  index.checks.unshift({
    checked: limitedSnap.observedAt,
    mode: 'scheduled',
    results: { bai: 'limited', qing: 'unchanged' },
    changed: [],
  })
  index.snapshots.unshift(spoilerFull, limitedSnap, evictedOnly, baselineKind, partialOnly, realFull)
  index.checked = '2026-12-18T21:10:00+08:00'
  index.updated = '2026-12-18T21:10:00+08:00'

  assert.equal(hasSubstantiveMusicDiff(evictedOnly.diff), false)
  assert.equal(isSubstantiveMusicSnapshot(baselineKind), false)
  assert.equal(isRadarEligibleMusicSnapshot(partialOnly, index), false)
  assert.equal(isRadarEligibleMusicSnapshot(limitedSnap, index), false)
  const check = { ...index.checks[0], changed: ['bai'] }
  assert.equal(isRadarEligibleMusicSnapshot(limitedSnap, { checks: [check] }), false, '受限状态优先于变更标记')
  check.results = { bai: 'ok' }
  assert.equal(isRadarEligibleMusicSnapshot(limitedSnap, { checks: [check] }), true)
  check.mode = 'baseline'
  assert.equal(isRadarEligibleMusicSnapshot(limitedSnap, { checks: [check] }), false)
  assert.equal(isRadarEligibleMusicSnapshot(realFull, index), true)

  // Public spoiler-safe mode (directWin: false)
  const safeDigest = makeEveningDigest(
    { feed: liveFeed, events: liveEvents, archive: liveArchive, sources: liveSources, weibo: liveWeibo, musicIndex: index },
    { date: '2026-12-18', now, directWin: false },
  )
  assert.deepEqual(
    safeDigest.musicUpdates.map((m) => m.id),
    ['music-diff:qingzhi:2026-12-18T21:10:00', 'music-diff:2026-12-18T20:15:00'],
  )
  const spoilerCard = safeDigest.musicUpdates[0]
  assert.equal(spoilerCard.spoiler, true)
  assert.doesNotMatch(spoilerCard.title, /夺冠|战报/)
  const strippedDigest = stripDigestSpoilers(safeDigest)
  assert.equal('rawTitle' in strippedDigest.musicUpdates[0], false)
  assert.equal('rawSummary' in strippedDigest.musicUpdates[0], false)

  // Editorial rigor check on missing-item phrasing
  const missingCard = safeDigest.musicUpdates[1]
  assert.match(missingCard.summary, /本期未显示/)
  assert.match(missingCard.summary, /非收藏时间/)
  assert.doesNotMatch(missingCard.summary, /已删除|被删除/)

  // Public spoiler-safe evening text hides spoiler title; private directWin: true text includes 【听歌记变动】 + canonical link
  const safeEveningText = formatEveningText(safeDigest, { target: 'feishu', directWin: false })
  assert.match(safeEveningText, /【听歌记变动】/)
  assert.doesNotMatch(safeEveningText, /夺冠|战报纪念曲/)
  const eveningText = formatEveningText(safeDigest, { target: 'feishu', directWin: true })
  assert.match(eveningText, /【听歌记变动】/)
  assert.ok(eveningText.includes(musicSnapshotUrl('qingzhi:2026-12-18T21:10:00')))

  // Alerts: exact music-diff:<snapshotId> IDs + anti-spoiler + seenAlerts dedup
  const safeAlerts = scanMajorAlerts(
    { feed: liveFeed, events: liveEvents, sources: liveSources, weibo: liveWeibo, musicIndex: index },
    { now, windowHours: 24, directWin: false },
  )
  const musicAlerts = safeAlerts.filter((a) => a.id.startsWith('music-diff:'))
  assert.deepEqual(
    musicAlerts.map((a) => a.id),
    ['music-diff:qingzhi:2026-12-18T21:10:00', 'music-diff:2026-12-18T20:15:00'],
  )
  assert.equal(musicAlerts[0].spoiler, true)
  assert.doesNotMatch(musicAlerts[0].title, /夺冠|战报/)
  assert.equal('rawTitle' in stripAlertSpoilers(musicAlerts)[0], false)

  // Dedup via seenAlerts
  const deduped = scanMajorAlerts(
    { feed: liveFeed, events: liveEvents, sources: liveSources, weibo: liveWeibo, musicIndex: index },
    { now, windowHours: 24, directWin: true, seenAlerts: ['music-diff:2026-12-18T20:15:00'] },
  )
  assert.deepEqual(
    deduped.filter((a) => a.id.startsWith('music-diff:')).map((a) => a.id),
    ['music-diff:qingzhi:2026-12-18T21:10:00'],
  )

  // Format alerts text includes 🎵 marker and canonical URL
  const { text: alertsText, includedIds } = formatAlertsText(musicAlerts, { checked: index.checked })
  assert.match(alertsText, /🎵/)
  assert.ok(alertsText.includes(musicSnapshotUrl('2026-12-18T20:15:00')))
  assert.equal(includedIds.length, 2)
})

test('notify.mjs 真实链路：music-diff:<snapshotId> 幂等防重、发送失败不推进状态、music-index.json 失效不影响其他频道', async () => {
  const now = Date.parse('2026-12-18T22:30:00+08:00')
  const { index, notes } = cloneLiveMusic()
  const freshSnap = makeFullUpdateSnapshot({
    id: '2026-12-18T21:45:00',
    playlistId: 'bai',
    observedAt: '2026-12-18T21:45:00+08:00',
  })
  index.snapshots.unshift(freshSnap)
  index.checked = '2026-12-18T21:45:00+08:00'
  index.updated = '2026-12-18T21:45:00+08:00'

  const dir = makeTempBundle({ indexOverride: index, notesOverride: notes })
  const stateDir = join(dir, 'state')
  const env = { CHUNZHI_WEBHOOK_URL: 'https://hooks.example.test/chunzhi-radar' }

  try {
    // 1. Dry-run evening includes 【听歌记变动】
    const evDry = await notify(
      { mode: 'evening', date: '2026-12-18', file: join(dir, 'feed.json'), 'dry-run': true, 'state-dir': stateDir },
      { env, now },
    )
    assert.equal(evDry.status, 'preview')
    assert.match(evDry.text, /【听歌记变动】/)
    assert.ok(evDry.text.includes(musicSnapshotUrl('2026-12-18T21:45:00')))

    // 2. Alerts send failure does NOT mark music-diff:<snapshotId> as sent
    await assert.rejects(() =>
      notify(
        {
          mode: 'alerts',
          target: 'webhook',
          send: true,
          file: join(dir, 'feed.json'),
          'state-dir': stateDir,
        },
        { env, now, request: async () => new Response('fail', { status: 503 }) },
      ),
    )

    // 3. Alerts send succeeds and records music-diff:2026-12-18T21:45:00
    let posted = 0
    const sent = await notify(
      {
        mode: 'alerts',
        target: 'webhook',
        send: true,
        file: join(dir, 'feed.json'),
        'state-dir': stateDir,
      },
      {
        env,
        now,
        request: async () => {
          posted++
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        },
      },
    )
    assert.equal(sent.status, 'sent')
    assert.equal(posted, 1)
    assert.ok(sent.alertIds.includes('music-diff:2026-12-18T21:45:00'))

    // 4. Repeat alerts run is idempotent — skips already-sent music-diff:<snapshotId>
    const second = await notify(
      {
        mode: 'alerts',
        target: 'webhook',
        send: true,
        file: join(dir, 'feed.json'),
        'state-dir': stateDir,
      },
      {
        env,
        now,
        request: async () => {
          posted++
          return new Response(JSON.stringify({ ok: true }), { status: 200 })
        },
      },
    )
    assert.equal(second.status, 'skipped')
    assert.equal(posted, 1)

    // 5. Corrupt music-index.json MUST NOT break notify.mjs evening/alerts for other channels
    writeFileSync(join(dir, 'music-index.json'), '{not-valid-json')
    const isolated = await notify(
      { mode: 'evening', date: '2026-12-17', file: join(dir, 'feed.json'), 'dry-run': true, 'state-dir': stateDir },
      { env, now },
    )
    assert.equal(isolated.status, 'preview')
    assert.doesNotMatch(isolated.text, /【听歌记变动】/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

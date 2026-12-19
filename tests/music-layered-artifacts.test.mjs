// Comprehensive offline fixture test suite for layered music storage, semantic metadata archiving,
// moved-shift compression, reversible monthly archive reconstruction, pre-write immutability gates,
// latest.json homepage compatibility, and CLI / derive-data integration.

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MUSIC_SCHEMA,
  applyObservations,
  buildMusicRss,
  computeSemanticTrackHash,
  computeTrackHash,
  deriveLegacyEdition,
  diffTrackLists,
  expandDiffMoved,
  safeSnapshotId,
  validateMusicLatest,
  validateMusicStoreCrossRefs,
} from '../news/music-core.js'
import { persistResult, runCli, syncRemoteStore, validateStore } from '../news/music-cli.mjs'
import { deriveAll } from '../news/derive-data.mjs'
import { roundsFromIndex, roundTitle } from '../news/playlist.js'
import { validateArtifact } from '../infra/edge/artifacts.mjs'
import {
  buildMusicArtifacts,
  diffArtifactPath,
  isImmutableMusicArtifactPath,
  isImmutableMusicSnapshotPath,
  reconstructMonthlyArchives,
  snapshotArtifactPath,
  timelineArtifactPath,
} from '../src/features/music/artifacts.mjs'
import {
  planMusicArtifactWrites,
  resolveSafeMusicArtifactPath,
  writeMusicArtifactsAtomic,
} from '../src/features/music/storage.mjs'

const REPO_ROOT = new URL('..', import.meta.url).pathname
const LIVE_NEWS_DIR = join(REPO_ROOT, 'news')

function loadLiveTruthCopy() {
  const indexRaw = readFileSync(join(LIVE_NEWS_DIR, 'music-index.json'), 'utf8')
  const notesRaw = readFileSync(join(LIVE_NEWS_DIR, 'music-notes.json'), 'utf8')
  const decRaw = readFileSync(join(LIVE_NEWS_DIR, 'music-snapshots', '2026-12.json'), 'utf8')
  return {
    indexRaw,
    index: JSON.parse(indexRaw),
    notes: JSON.parse(notesRaw),
    archives: { '2026-12': JSON.parse(decRaw) },
  }
}

function writeTempMusicStore(rootDir, index, notes, archives) {
  const tempNews = join(rootDir, 'news')
  mkdirSync(join(tempNews, 'music-snapshots'), { recursive: true })
  writeFileSync(join(tempNews, 'music-index.json'), JSON.stringify(index, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(notes, null, 2) + '\n')
  for (const [ym, doc] of Object.entries(archives)) {
    writeFileSync(join(tempNews, 'music-snapshots', `${ym}.json`), JSON.stringify(doc, null, 2) + '\n')
  }
  writeFileSync(join(tempNews, 'music.xml'), buildMusicRss(index, notes))
  writeFileSync(join(rootDir, 'edition.json'), JSON.stringify(deriveLegacyEdition(index, notes)) + '\n')
  return tempNews
}

// Mirror of src/features/music/listening.js latestRecord() using Schema v2 playlist helpers.
function simulateListeningLatestRecord(doc) {
  const rounds = roundsFromIndex(doc, new Map())
  if (!rounds.length) return null
  const [round, next] = rounds
  if (next?.latest) {
    return {
      at: round.at,
      who: `${round.who}、${next.who}`,
      title: '两份歌单都有记录',
      detail: rounds.filter((r) => r.latest).map((r) => `${r.who} · ${roundTitle(r)}`).join('；'),
    }
  }
  const { at, who, diff, noteKeys = [] } = round
  if (diff) {
    const compare = Boolean(
      diff.shifts?.length ||
        diff.missing?.length ||
        diff.moved?.length ||
        diff.counts?.moved ||
        diff.added?.length,
    )
    const fallbackTitle = diff.focusTitle || diff.headline || roundTitle(round)
    return {
      at,
      who,
      title: fallbackTitle,
      badge: diff.badge || '',
      detail: diff.detail || diff.summary || '查看原页轨迹与单曲解读',
      key: diff.focusKey || (noteKeys.length === 1 ? noteKeys[0] : ''),
      position: diff.focusPos ?? undefined,
      compare,
    }
  }
  return {
    at,
    who,
    title: roundTitle(round),
    detail: '按记录时间回看每次变化',
    key: noteKeys.length === 1 ? noteKeys[0] : '',
  }
}

test('缺陷 1 回归：真实白小纯 99 项基线顶部 +1 压缩 moved 顺延，索引保持紧凑而非膨胀至 42KB，且 diff 文件无损还原全部顺延', () => {
  const { indexRaw, index, notes, archives } = loadLiveTruthCopy()
  const nowLimit = Date.parse('2026-12-19T12:00:00+08:00')

  // Verify live baseline invariants without mutating live files.
  const origBytes = Buffer.byteLength(indexRaw, 'utf8')
  const baiBase = archives['2026-12'].snapshots['bai:baseline:2026-12-18T12:47:49']
  const qingBase = archives['2026-12'].snapshots['qing:baseline:2026-12-18T12:47:49']
  assert.equal(baiBase.tracks.length, 99)
  assert.equal(qingBase.tracks.length, 85)
  assert.equal(computeTrackHash(baiBase.tracks), '8c2ce664a1751b07083d4301')
  assert.equal(computeTrackHash(qingBase.tracks), 'a3f66d860020310d3535f617')

  // Case A: 99 -> 99 (window eviction at tail)
  const next99 = [
    {
      pos: 1,
      songPos: 1,
      mediaId: '9999000011112222333',
      kind: 'track',
      title: '测试顶部新增单曲',
      artist: '测试歌手',
      album: '测试专辑',
      durationMs: 210000,
    },
    ...baiBase.tracks.slice(0, 98).map((t, idx) => ({ ...t, pos: idx + 2 })),
  ]
  const res99 = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T14:00:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 99, songs: 95, videos: 4, videoPositions: [2, 27, 45, 75] },
        tracks: next99,
      }],
    },
    { nowLimit },
  )
  const newSnap99 = res99.createdSnapshots[0]
  assert.equal(newSnap99.diff.added.length, 1)
  assert.equal(newSnap99.diff.windowEvicted.length, 1)
  assert.equal(newSnap99.diff.shifts.length, 1)
  assert.equal(newSnap99.diff.moved.length, 0, '98 条整体顺延不得写入 index diff.moved')

  const nextIndexBytes99 = Buffer.byteLength(JSON.stringify(res99.index, null, 2) + '\n', 'utf8')
  assert.ok(
    nextIndexBytes99 - origBytes < 3500,
    `99 项基线顶部 +1 后索引增长应 < 3.5KB，实际 ${origBytes} -> ${nextIndexBytes99} (+${nextIndexBytes99 - origBytes} 字节)`,
  )

  // Case B: 99 -> 100 (all 99 items shift 1..99 -> 2..100, zero eviction)
  const next100 = [
    {
      pos: 1,
      songPos: 1,
      mediaId: '9999000011112222444',
      kind: 'track',
      title: '测试顶部新增第100项',
      artist: '测试歌手',
      album: '测试专辑',
      durationMs: 215000,
    },
    ...baiBase.tracks.map((t, idx) => ({ ...t, pos: idx + 2 })),
  ]
  const res100 = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T14:05:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 100, songs: 96, videos: 4, videoPositions: [2, 27, 45, 75] },
        tracks: next100,
      }],
    },
    { nowLimit },
  )
  const newSnap100 = res100.createdSnapshots[0]
  assert.equal(newSnap100.diff.moved.length, 0, '99 条整体顺延不得写入 index diff.moved')
  assert.deepEqual(newSnap100.diff.shifts[0], {
    fromStart: 1,
    fromEnd: 99,
    toStart: 2,
    toEnd: 100,
    delta: 1,
    anchorTitle: baiBase.tracks[0].title,
    anchorFrom: 1,
    anchorTo: 2,
  })
  const nextIndexBytes100 = Buffer.byteLength(JSON.stringify(res100.index, null, 2) + '\n', 'utf8')
  assert.ok(
    nextIndexBytes100 < 18000,
    `99->100 顶部 +1 后索引总大小必须远低于 42KB（<18KB），实际 ${nextIndexBytes100} 字节`,
  )

  // Verify layered artifacts: diff file restores all 99 shifted moves, latest.json stays tiny & valid
  const artifacts = buildMusicArtifacts(res100.index, notes, res100.archives, { nowLimit })
  const diffRel = diffArtifactPath('2026-12-18T14:05:00+08:00', newSnap100.id)
  const diffDoc = JSON.parse(artifacts.get(diffRel))
  assert.equal(diffDoc.diff.moved.length, 0)
  assert.equal(diffDoc.shiftedMoves.length, 99)
  assert.equal(diffDoc.shiftedMoves[0].prevPos, 1)
  assert.equal(diffDoc.shiftedMoves[0].pos, 2)
  assert.equal(diffDoc.shiftedMoves[98].prevPos, 99)
  assert.equal(diffDoc.shiftedMoves[98].pos, 100)
  assert.deepEqual(
    diffDoc.shiftedMoves.map((m) => [m.prevPos, m.pos, m.title]),
    expandDiffMoved(newSnap100.diff, next100).map((m) => [m.prevPos, m.pos, m.title]),
  )

  const latestRaw = artifacts.get('music/latest.json')
  const latestBytes = Buffer.byteLength(latestRaw, 'utf8')
  assert.ok(latestBytes < 6144, `latest.json 体积必须保持固定轻量 (<6KB)，实际 ${latestBytes} 字节`)
  const latestDoc = JSON.parse(latestRaw)
  assert.equal('moved' in latestDoc.snapshots[0].diff, false)
  assert.equal('windowEvicted' in latestDoc.snapshots[0].diff, false)
})

test('缺陷 2 回归：改名 / 同歌手同标题换 mediaId / 时长专辑版本变化独立留存历史版本、不发 RSS，后续真变化严格以最新归档为基线', () => {
  const { index, notes, archives } = loadLiveTruthCopy()
  const nowLimit = Date.parse('2026-12-19T12:00:00+08:00')
  const qingTracks0 = structuredClone(archives['2026-12'].snapshots['qing:baseline:2026-12-18T12:47:49'].tracks)
  const baseId0 = index.playlists.qing.baselineSnapshotId
  const rss0 = buildMusicRss(index, notes, { nowLimit })

  // Step 1: Transient fields only -> strictly unchanged, no new archive
  const qingTransient = qingTracks0.map((t) => ({ ...t, playCount: 123456, coverUrl: 'https://img.example/a?sig=1', extraTmp: true }))
  const r1 = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T13:00:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'qing',
        ok: true,
        status: 'ok',
        counts: { total: qingTracks0.length, songs: 84, videos: 1, videoPositions: [26] },
        tracks: qingTransient,
      }],
    },
    { nowLimit },
  )
  assert.equal(r1.checkEntry.results.qing, 'unchanged')
  assert.equal(r1.metadataSnapshots.length, 0)
  assert.equal(r1.updatedMonths.length, 0)

  // Step 2: Rename track #1 (same mediaId) -> silent metadata snapshot #1
  const qingTracks2 = structuredClone(qingTracks0)
  qingTracks2[0].title = `${qingTracks0[0].title} (修订名)`
  const r2 = applyObservations(
    r1.index,
    r1.archives,
    {
      checked: '2026-12-18T13:10:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'qing',
        ok: true,
        status: 'ok',
        counts: { total: qingTracks2.length, songs: 84, videos: 1, videoPositions: [26] },
        tracks: qingTracks2,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(r2.changedPlaylists, [])
  assert.equal(r2.createdSnapshots.length, 0)
  assert.equal(r2.metadataSnapshots.length, 1)
  const metaId2 = r2.metadataSnapshots[0].id
  assert.equal(r2.index.playlists.qing.baselineSnapshotId, metaId2)
  assert.equal(buildMusicRss(r2.index, notes, { nowLimit }), rss0)

  // Step 3: Swap mediaId on track #2 while keeping identical title + artist -> silent metadata snapshot #2
  const qingTracks3 = structuredClone(qingTracks2)
  const origMediaId2 = qingTracks3[1].mediaId
  qingTracks3[1].mediaId = '9999888877776666555'
  const r3 = applyObservations(
    r2.index,
    r2.archives,
    {
      checked: '2026-12-18T13:20:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'qing',
        ok: true,
        status: 'ok',
        counts: { total: qingTracks3.length, songs: 84, videos: 1, videoPositions: [26] },
        tracks: qingTracks3,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(r3.changedPlaylists, [])
  assert.equal(r3.createdSnapshots.length, 0)
  assert.equal(r3.metadataSnapshots.length, 1)
  const metaId3 = r3.metadataSnapshots[0].id
  assert.equal(r3.metadataSnapshots[0].previousSnapshotId, metaId2)
  assert.deepEqual(r3.metadataSnapshots[0].metadataChanges[0].fields, ['mediaId'])
  assert.equal(r3.metadataSnapshots[0].metadataChanges[0].before.mediaId, origMediaId2)
  assert.equal(r3.metadataSnapshots[0].metadataChanges[0].after.mediaId, '9999888877776666555')
  assert.equal(buildMusicRss(r3.index, notes, { nowLimit }), rss0)

  // Step 4: Pure durationMs + album + version change on track #3 (legacy trackHash UNCHANGED!) -> silent metadata snapshot #3
  const qingTracks4 = structuredClone(qingTracks3)
  qingTracks4[2].durationMs = (qingTracks4[2].durationMs || 200000) + 1234
  qingTracks4[2].album = '重发典藏辑'
  qingTracks4[2].version = 'Remastered'
  assert.equal(computeTrackHash(qingTracks3), computeTrackHash(qingTracks4), '传统 trackHash 不含时长/专辑/版本')
  assert.notEqual(computeSemanticTrackHash(qingTracks3), computeSemanticTrackHash(qingTracks4), '语义哈希必须感知时长/专辑/版本变化')
  const r4 = applyObservations(
    r3.index,
    r3.archives,
    {
      checked: '2026-12-18T13:30:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'qing',
        ok: true,
        status: 'ok',
        counts: { total: qingTracks4.length, songs: 84, videos: 1, videoPositions: [26] },
        tracks: qingTracks4,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(r4.changedPlaylists, [])
  assert.equal(r4.createdSnapshots.length, 0)
  assert.equal(r4.metadataSnapshots.length, 1)
  const metaId4 = r4.metadataSnapshots[0].id
  assert.equal(r4.metadataSnapshots[0].previousSnapshotId, metaId3)
  assert.deepEqual(r4.metadataSnapshots[0].metadataChanges[0].fields.sort(), ['album', 'durationMs', 'version'])
  assert.equal(buildMusicRss(r4.index, notes, { nowLimit }), rss0)

  // Step 5: Real substantive change — insert 1 song at top AND rename track #2 (whose mediaId was swapped in Step 3!)
  // If Step 3's mediaId swap had not become the baseline, Step 5 could not match track #2 by mediaId when its title also changed!
  const qingTracks5 = [
    { pos: 1, songPos: 1, mediaId: '8888777766665555444', kind: 'track', title: '真正顶部新曲', artist: '新艺人', durationMs: 198000 },
    ...qingTracks4.map((t, idx) => {
      const next = { ...t, pos: idx + 2 }
      if (idx === 1) next.title = `${t.title} (现场版)`
      return next
    }),
  ]
  const r5 = applyObservations(
    r4.index,
    r4.archives,
    {
      checked: '2026-12-18T14:00:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'qing',
        ok: true,
        status: 'ok',
        counts: { total: qingTracks5.length, songs: 85, videos: 1, videoPositions: [27] },
        tracks: qingTracks5,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(r5.changedPlaylists, ['qing'])
  assert.equal(r5.createdSnapshots.length, 1)
  const realSnap = r5.createdSnapshots[0]
  assert.equal(realSnap.previousSnapshotId, metaId4)
  assert.equal(realSnap.previousAt, '2026-12-18T13:30:00+08:00')
  assert.equal(realSnap.diff.added.length, 1)
  assert.equal(realSnap.diff.missing.length, 0, '凭借 Step 3 新基线 mediaId 精准匹配，不应误判缺项')
  assert.equal(realSnap.diff.metadataChanges.length, 1, '仅记录本轮新增的 1 项改名，不重复汇报 Step 2/3/4 的历史元数据变化')
  assert.equal(realSnap.diff.metadataChanges[0].mediaId, '9999888877776666555')
  assert.deepEqual(realSnap.diff.metadataChanges[0].fields, ['title'])

  // All 5 historical versions for qing must be preserved in archives AND emitted as independent snapshot files!
  const decSnaps = r5.archives['2026-12'].snapshots
  for (const id of [baseId0, metaId2, metaId3, metaId4, realSnap.id]) {
    assert.ok(decSnaps[id], `历史快照版本丢失: ${id}`)
  }
  const artifacts = buildMusicArtifacts(r5.index, notes, r5.archives, { nowLimit })
  for (const id of [baseId0, metaId2, metaId3, metaId4, realSnap.id]) {
    const sPath = snapshotArtifactPath('qing', decSnaps[id].observedAt, id)
    assert.ok(artifacts.has(sPath), `独立快照文件缺失: ${sPath}`)
  }
  for (const id of [metaId2, metaId3, metaId4]) {
    const dPath = diffArtifactPath(decSnaps[id].observedAt, id)
    const dDoc = JSON.parse(artifacts.get(dPath))
    assert.equal(dDoc.substantive, false)
    assert.equal(dDoc.metaChanged, true)
  }
})

test('跨月留存、重复入库幂等与同秒冲突拦截：旧月时间线与独立快照完全冻结不抖动', () => {
  const { index: liveIndex, notes, archives: liveArchives } = loadLiveTruthCopy()
  const nowLimit = Date.parse('2026-12-18T15:00:00+08:00')

  // Build an offline cross-month fixture: 2026-11 baseline -> 2026-12 metadata + real update (all <= current clock)
  const index = structuredClone(liveIndex)
  const baiTracks0 = structuredClone(liveArchives['2026-12'].snapshots['bai:baseline:2026-12-18T12:47:49'].tracks)
  const novBaseId = 'bai:baseline:2026-11-30T23:50:00'
  const novAt = '2026-11-30T23:50:00+08:00'
  index.playlists.bai.baselineSnapshotId = novBaseId
  index.playlists.bai.baselineFile = 'music-snapshots/2026-11.json'
  index.playlists.bai.baselineTrackHash = computeTrackHash(baiTracks0)
  index.playlists.bai.baselineSemanticHash = computeSemanticTrackHash(baiTracks0)
  const archives = {
    '2026-11': {
      schema: MUSIC_SCHEMA,
      month: '2026-11',
      updated: novAt,
      snapshots: {
        [novBaseId]: {
          playlistId: 'bai',
          observedAt: novAt,
          kind: 'baseline',
          coverage: 'full',
          counts: { total: baiTracks0.length, songs: 95, videos: 4, videoPositions: [1, 26, 44, 74] },
          trackHash: computeTrackHash(baiTracks0),
          semanticHash: computeSemanticTrackHash(baiTracks0),
          tracks: baiTracks0,
        },
      },
    },
    '2026-12': {
      schema: MUSIC_SCHEMA,
      month: '2026-12',
      updated: liveArchives['2026-12'].updated,
      snapshots: {
        'qing:baseline:2026-12-18T12:47:49': structuredClone(
          liveArchives['2026-12'].snapshots['qing:baseline:2026-12-18T12:47:49'],
        ),
      },
    },
  }

  const novArtifactsBefore = buildMusicArtifacts(index, notes, archives, { nowLimit })
  const novTimelineBefore = novArtifactsBefore.get('music/timeline/2026-11.json')
  const novBaiSnapBefore = novArtifactsBefore.get('music/snapshots/bai/2026-11/bai_baseline_2026-11-30T23-50-00.json')

  // 1. Duplicate ingest at exact same timestamp with identical tracks -> idempotent unchanged
  const rSame = applyObservations(
    index,
    archives,
    {
      checked: index.checked,
      mode: 'manual',
      observations: [{
        playlistId: 'bai',
        observedAt: novAt,
        ok: true,
        status: 'ok',
        counts: { total: baiTracks0.length, songs: 95, videos: 4, videoPositions: [1, 26, 44, 74] },
        tracks: baiTracks0,
      }],
    },
    { nowLimit },
  )
  assert.equal(rSame.checkEntry.results.bai, 'unchanged')
  assert.equal(rSame.updatedMonths.length, 0)

  // 2. Conflicting ingest at exact same timestamp with different metadata -> hard reject!
  const baiConflict = structuredClone(baiTracks0)
  baiConflict[0].title = '同秒冲突改名'
  assert.throws(
    () =>
      applyObservations(
        index,
        archives,
        {
          checked: index.checked,
          mode: 'manual',
          observations: [{
            playlistId: 'bai',
            observedAt: novAt,
            ok: true,
            status: 'ok',
            counts: { total: baiConflict.length, songs: 95, videos: 4, videoPositions: [1, 26, 44, 74] },
            tracks: baiConflict,
          }],
        },
        { nowLimit },
      ),
    /同一秒.*拒绝重复入库覆盖/,
  )

  // 3. Cross-month 2026-11 -> 2026-12 metadata capture + 2026-12 real update
  const baiDecMeta = structuredClone(baiTracks0)
  baiDecMeta[0].durationMs = (baiDecMeta[0].durationMs || 180000) + 500
  const rDec1 = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T13:05:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: baiDecMeta.length, songs: 95, videos: 4, videoPositions: [1, 26, 44, 74] },
        tracks: baiDecMeta,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(rDec1.updatedMonths, ['2026-12'])
  assert.equal(rDec1.index.playlists.bai.baselineFile, 'music-snapshots/2026-12.json')

  const baiDecUpdate = [
    { pos: 1, songPos: 1, mediaId: 'dec-new-1', kind: 'track', title: '跨月第一首', artist: '歌手甲', durationMs: 205000 },
    ...baiDecMeta.slice(0, 98).map((t, idx) => ({ ...t, pos: idx + 2 })),
  ]
  const rDec2 = applyObservations(
    rDec1.index,
    rDec1.archives,
    {
      checked: '2026-12-18T13:20:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 99, songs: 95, videos: 4, videoPositions: [2, 27, 45, 75] },
        tracks: baiDecUpdate,
      }],
    },
    { nowLimit },
  )

  const decArtifacts = buildMusicArtifacts(rDec2.index, notes, rDec2.archives, { nowLimit })
  // Historical 2026-11 timeline and immutable snapshot must remain byte-for-byte frozen!
  assert.equal(decArtifacts.get('music/timeline/2026-11.json'), novTimelineBefore)
  assert.equal(
    decArtifacts.get('music/snapshots/bai/2026-11/bai_baseline_2026-11-30T23-50-00.json'),
    novBaiSnapBefore,
  )
  assert.ok(decArtifacts.has(timelineArtifactPath('2026-12')))
  const decTimeline = JSON.parse(decArtifacts.get('music/timeline/2026-12.json'))
  assert.equal(decTimeline.counts.metadata, 1)
  assert.ok(decTimeline.counts.substantive >= 1)
  const latestDoc = JSON.parse(decArtifacts.get('music/latest.json'))
  assert.deepEqual(latestDoc.months, ['2026-12', '2026-11'])

  // Every emitted artifact across both months must pass Edge Worker validateArtifact()!
  for (const [relPath, utf8Text] of decArtifacts.entries()) {
    assert.ok(!relPath.includes(':'), `产物路径不得包含冒号: ${relPath}`)
    assert.ok(validateArtifact(relPath, utf8Text), `Edge 校验失败: ${relPath}`)
  }

  // Reversible monthly archive reconstruction across both months
  const rebuilt = reconstructMonthlyArchives(decArtifacts, { nowLimit })
  assert.deepEqual(Object.keys(rebuilt).sort(), ['2026-11', '2026-12'])
  assert.deepEqual(Object.keys(rebuilt['2026-11'].snapshots).sort(), Object.keys(rDec2.archives['2026-11'].snapshots).sort())
  assert.deepEqual(Object.keys(rebuilt['2026-12'].snapshots).sort(), Object.keys(rDec2.archives['2026-12'].snapshots).sort())
  for (const ym of ['2026-11', '2026-12']) {
    for (const [sid, orig] of Object.entries(rDec2.archives[ym].snapshots)) {
      const rec = rebuilt[ym].snapshots[sid]
      assert.equal(rec.trackHash, orig.trackHash)
      assert.equal(rec.semanticHash, computeSemanticTrackHash(orig.tracks))
      assert.deepEqual(rec.tracks, orig.tracks)
      assert.equal(rec.observedAt, orig.observedAt)
      assert.equal(rec.playlistId, orig.playlistId)
    }
  }
  assert.equal(validateMusicStoreCrossRefs(rDec2.index, notes, rebuilt, nowLimit), true)
})

test('music/latest.json 固定体积、兼容 listening.js 与 playlist.js helpers（含单人、同秒双人、大批量新增与无变化心跳不抖动）', () => {
  const { index, notes, archives } = loadLiveTruthCopy()
  const nowLimit = Date.parse('2026-12-19T12:00:00+08:00')

  // 1. Live 5 historical periods + 64 notes + 2 real baselines
  const liveArtifacts = buildMusicArtifacts(index, notes, archives, { nowLimit })
  assert.ok(liveArtifacts instanceof Map)
  const liveLatest = JSON.parse(liveArtifacts.get('music/latest.json'))
  validateMusicLatest(liveLatest, nowLimit)
  assert.equal(liveLatest.schema, MUSIC_SCHEMA)
  assert.ok(liveLatest.checks.length <= 2)
  assert.equal(liveLatest.snapshots.length, 1)
  assert.equal(liveLatest.snapshots[0].id, 'qingzhi:2026-12-18T01:11:38')
  assert.equal('moved' in liveLatest.snapshots[0].diff, false)
  // Must yield identical teaser output as full music-index.json in listening.js!
  assert.deepEqual(simulateListeningLatestRecord(liveLatest), simulateListeningLatestRecord(index))

  // 2. Same-second dual-playlist update (bai + qing at identical second, plus 40 added tracks on bai!)
  const baiBase = archives['2026-12'].snapshots['bai:baseline:2026-12-18T12:47:49'].tracks
  const qingBase = archives['2026-12'].snapshots['qing:baseline:2026-12-18T12:47:49'].tracks
  const fortyNew = Array.from({ length: 40 }, (_, i) => ({
    pos: i + 1,
    songPos: i + 1,
    mediaId: `bulk-${i + 1}`,
    kind: 'track',
    title: `批量新歌${i + 1}`,
    artist: `批量歌手${i + 1}`,
    durationMs: 180000 + i * 100,
  }))
  const baiBulk = [...fortyNew, ...baiBase.slice(0, 59).map((t, i) => ({ ...t, pos: i + 41 }))]
  const qingPlus1 = [
    { pos: 1, songPos: 1, mediaId: 'qing-dual-1', kind: 'track', title: '青稚同秒新歌', artist: '歌手Q', durationMs: 200000 },
    ...qingBase.map((t, i) => ({ ...t, pos: i + 2 })),
  ]
  const dualRes = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T18:00:00+08:00',
      mode: 'scheduled',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 99, songs: 97, videos: 2, videoPositions: [41, 66] }, tracks: baiBulk },
        { playlistId: 'qing', ok: true, status: 'ok', counts: { total: 86, songs: 85, videos: 1, videoPositions: [27] }, tracks: qingPlus1 },
      ],
    },
    { nowLimit },
  )
  const dualArtifacts = buildMusicArtifacts(dualRes.index, notes, dualRes.archives, { nowLimit })
  const dualLatestRaw = dualArtifacts.get('music/latest.json')
  const dualLatestBytes = Buffer.byteLength(dualLatestRaw, 'utf8')
  const fullDualIndexBytes = Buffer.byteLength(JSON.stringify(dualRes.index, null, 2) + '\n', 'utf8')
  assert.ok(
    dualLatestBytes < 8192 && dualLatestBytes < fullDualIndexBytes / 4,
    `即便批量新增 40 首且双人同秒变动，latest.json 仍保持固定小体积（实际 ${dualLatestBytes}B，完整索引 ${fullDualIndexBytes}B）`,
  )
  // Prove O(1) size bound: adding 70 tracks instead of 40 tracks does not inflate latest.json!
  const seventyNew = Array.from({ length: 70 }, (_, i) => ({
    pos: i + 1,
    songPos: i + 1,
    mediaId: `bulk70-${i + 1}`,
    kind: 'track',
    title: `批量新歌${i + 1}`,
    artist: `批量歌手${i + 1}`,
    durationMs: 180000 + i * 100,
  }))
  const baiBulk70 = [...seventyNew, ...baiBase.slice(0, 29).map((t, i) => ({ ...t, pos: i + 71 }))]
  const dualRes70 = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T18:00:00+08:00',
      mode: 'scheduled',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 99, songs: 97, videos: 2, videoPositions: [71, 96] }, tracks: baiBulk70 },
        { playlistId: 'qing', ok: true, status: 'ok', counts: { total: 86, songs: 85, videos: 1, videoPositions: [27] }, tracks: qingPlus1 },
      ],
    },
    { nowLimit },
  )
  const dualLatest70Bytes = Buffer.byteLength(
    buildMusicArtifacts(dualRes70.index, notes, dualRes70.archives, { nowLimit }).get('music/latest.json'),
    'utf8',
  )
  assert.ok(
    Math.abs(dualLatest70Bytes - dualLatestBytes) < 128,
    `latest.json 体积必须为 O(1) 常量：40首=${dualLatestBytes}B vs 70首=${dualLatest70Bytes}B`,
  )
  const dualLatest = JSON.parse(dualLatestRaw)
  assert.equal(dualLatest.snapshots.length, 2)
  assert.equal(dualLatest.snapshots[0].observedAt, dualLatest.snapshots[1].observedAt)
  for (const s of dualLatest.snapshots) {
    assert.equal('moved' in s.diff, false)
    assert.ok((s.diff.added?.length || 0) <= 1)
  }
  const dualTeaser = simulateListeningLatestRecord(dualLatest)
  assert.equal(dualTeaser.title, '两份歌单都有记录')
  assert.deepEqual(dualTeaser, simulateListeningLatestRecord(dualRes.index))

  // 3. Subsequent pure no-change heartbeat -> latest.json must remain byte-for-byte identical
  const heartbeat = applyObservations(
    dualRes.index,
    dualRes.archives,
    {
      checked: '2026-12-18T19:00:00+08:00',
      mode: 'scheduled',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 99, songs: 97, videos: 2, videoPositions: [41, 66] }, tracks: baiBulk },
        { playlistId: 'qing', ok: true, status: 'ok', counts: { total: 86, songs: 85, videos: 1, videoPositions: [27] }, tracks: qingPlus1 },
      ],
    },
    { nowLimit },
  )
  const heartbeatArtifacts = buildMusicArtifacts(heartbeat.index, notes, heartbeat.archives, { nowLimit })
  assert.equal(heartbeatArtifacts.get('music/latest.json'), dualLatestRaw, '无变化巡检心跳不应引起 latest.json 抖动')
})

test('CLI 更正解读标题只更新展示和解读版本，不重写任何已封存差异或曲目', async t => {
  const { index, notes, archives } = loadLiveTruthCopy()
  const root = mkdtempSync(join(tmpdir(), 'chunzhi-music-title-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = writeTempMusicStore(root, index, notes, archives)
  await deriveAll({ dir, targets: ['music'], write: true })
  const read = path => readFileSync(join(dir, path), 'utf8')
  const latest = () => JSON.parse(read('music/latest.json')).snapshots[0]
  const original = latest()
  const key = 'qz-1218-2'
  assert.equal(original.diff.focusKey, key)
  const note = notes.items.find(n => n.key === key)
  assert.notEqual(original.diff.focusTitle, `《${note.title}》`, '初稿特意使用短标题')
  const sealed = [...buildMusicArtifacts(index, notes, archives).keys()].filter(isImmutableMusicArtifactPath)
  assert.ok(sealed.includes(original.diffPath) && sealed.some(isImmutableMusicSnapshotPath))
  const before = new Map(sealed.map(path => [path, read(path)]))
  const file = join(root, 'edit.json')
  const edit = patch => {
    writeFileSync(file, JSON.stringify({ key, ...patch }))
    return runCli(['note', '--dir', dir, '--file', file, '--write'])
  }
  const prose = await edit({ reading: '只改正文，保留编辑短标题。' })
  assert.equal(prose.item.titleRev, undefined)
  assert.deepEqual(latest(), original)

  const title = '同一期更正'
  const revised = await edit({ title })
  assert.equal(revised.status, 'revised')
  assert.equal(revised.item.rev, prose.item.rev + 1)
  assert.equal(revised.item.titleRev, revised.item.rev)
  assert.equal(latest().diff.focusTitle, `《${title}》`)
  assert.equal(latest().diff.headline, `《${title}》本期未显示`)
  assert.equal((await edit({ title })).status, 'unchanged')
  const followup = await edit({ reading: '更正标题后再次修订正文。' })
  assert.equal(followup.item.titleRev, revised.item.rev)
  assert.equal(followup.item.rev, revised.item.rev + 1)
  const storedIndex = JSON.parse(read('music-index.json'))
  const storedNotes = JSON.parse(read('music-notes.json'))
  const round = roundsFromIndex(storedIndex, new Map(storedNotes.items.map(n => [n.key, n])))[0]
  assert.equal(round.feature.title, `《${title}》`)
  assert.equal(round.diff.focusTitle, latest().diff.focusTitle)
  assert.equal(roundTitle(round), latest().diff.headline)
  assert.deepEqual(storedIndex, index)
  for (const [path, bytes] of before) assert.equal(read(path), bytes, path)
  assert.equal((await validateStore(dir, { checkArtifacts: true })).ok, true)
})

test('CLI、derive-data --only music、写前不可变性拦截、路径越界与符号链接保护端到端验证', async (t) => {
  const { index, notes, archives } = loadLiveTruthCopy()
  const tempRoot = mkdtempSync(join(tmpdir(), 'chunzhi-music-layered-'))
  t.after(() => rmSync(tempRoot, { recursive: true, force: true }))
  const tempNews = writeTempMusicStore(tempRoot, index, notes, archives)

  // 1. Pre-derivation validateStore('auto') succeeds while --strict-artifacts rejects until derived
  const preAuto = await validateStore(tempNews)
  assert.equal(preAuto.ok, true)
  assert.equal(preAuto.artifactsPresent, false)
  await assert.rejects(() => validateStore(tempNews, { checkArtifacts: true }), /缺少分层音乐产物目录/)

  // 2. derive-data --only music --write materializes all layered files + music.xml cleanly
  const d1 = await deriveAll({ dir: tempNews, targets: ['music'], write: true })
  assert.ok(d1.changed.includes('news/music/latest.json'))
  assert.ok(d1.changed.includes('news/music/timeline/2026-12.json'))
  assert.ok(d1.changed.includes('news/music/snapshots/bai/2026-12/bai_baseline_2026-12-18T12-47-49.json'))
  assert.ok(d1.changed.includes('news/music/snapshots/qing/2026-12/qing_baseline_2026-12-18T12-47-49.json'))
  assert.ok(d1.changed.includes('news/music/diffs/2026-12/qingzhi_2026-12-18T01-11-38.json'))

  // Idempotent second check & strict validate pass!
  assert.deepEqual((await deriveAll({ dir: tempNews, targets: ['music'], write: false })).changed, [])
  const postStrict = await validateStore(tempNews, { checkArtifacts: true })
  assert.equal(postStrict.ok, true)
  assert.equal(postStrict.artifactsPresent, true)
  assert.equal(postStrict.artifactsSynced, true)

  // CLI derive-artifacts --check also passes
  const cliCheck = await runCli(['derive-artifacts', '--dir', tempNews, '--check'])
  assert.equal(cliCheck.ok, true)
  assert.deepEqual(cliCheck.changed, [])

  // 3. CLI fetch with injected collector (reserving collectors/music boundary) -> metadata change archives cleanly
  const baiMetaTracks = structuredClone(archives['2026-12'].snapshots['bai:baseline:2026-12-18T12:47:49'].tracks)
  baiMetaTracks[0].title = `${baiMetaTracks[0].title} (新版)`
  const fakeCollector = async (pl) => {
    if (pl.id === 'bai') {
      return {
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: baiMetaTracks.length, songs: 95, videos: 4, videoPositions: [1, 26, 44, 74] },
        tracks: baiMetaTracks,
      }
    }
    return {
      playlistId: 'qing',
      ok: true,
      status: 'ok',
      counts: { total: 85, songs: 84, videos: 1, videoPositions: [26] },
      tracks: archives['2026-12'].snapshots['qing:baseline:2026-12-18T12:47:49'].tracks,
    }
  }
  const fetchRes = await runCli(['fetch', '--dir', tempNews, '--mode', 'scheduled', '--write', '--json'], {
    fetchPlaylist: fakeCollector,
  })
  assert.deepEqual(fetchRes.changedPlaylists, [])
  assert.equal(fetchRes.metadataSnapshots.length, 1)
  const metaSnapId = fetchRes.metadataSnapshots[0].id
  const metaSnapRel = snapshotArtifactPath('bai', fetchRes.metadataSnapshots[0].observedAt, metaSnapId)
  assert.equal(existsSync(join(tempNews, metaSnapRel)), true)
  assert.equal((await validateStore(tempNews, { checkArtifacts: true })).ok, true)

  // 4. Pre-write immutability gate: tamper an existing immutable snapshot on disk -> ALL write/derive/validate paths REJECT!
  const baiSnapAbs = join(tempNews, 'music/snapshots/bai/2026-12/bai_baseline_2026-12-18T12-47-49.json')
  const origSnapContent = readFileSync(baiSnapAbs, 'utf8')
  const tamperedSnap = JSON.parse(origSnapContent)
  tamperedSnap.tracks[0].title = '被篡改的曲名'
  writeFileSync(baiSnapAbs, JSON.stringify(tamperedSnap, null, 2) + '\n')

  await assert.rejects(() => deriveAll({ dir: tempNews, targets: ['music'], write: true }), /拒绝覆写不一致的既有不可变音乐快照/)
  await assert.rejects(() => runCli(['derive-artifacts', '--dir', tempNews]), /拒绝覆写不一致的既有不可变音乐快照/)
  await assert.rejects(() => validateStore(tempNews), /不可变音乐快照/)
  await assert.rejects(
    () => persistResult(
      {
        newsDir: tempNews,
        indexPath: join(tempNews, 'music-index.json'),
        notesPath: join(tempNews, 'music-notes.json'),
        rssPath: join(tempNews, 'music.xml'),
        snapshotsDir: join(tempNews, 'music-snapshots'),
        compatPath: join(tempRoot, 'edition.json'),
      },
      { index: fetchRes.index, archives: fetchRes.archives, updatedMonths: [] },
      notes,
    ),
    /拒绝覆写不一致的既有不可变音乐快照/,
  )
  // Restore valid immutable file
  writeFileSync(baiSnapAbs, origSnapContent)

  // 5. Path safety & symlink escape guard
  await assert.rejects(() => resolveSafeMusicArtifactPath(tempNews, '../music-index.json'), /非法音乐公开产物路径/)
  await assert.rejects(() => resolveSafeMusicArtifactPath(tempNews, 'music-index.json'), /非法音乐公开产物路径/)
  await assert.rejects(
    () => resolveSafeMusicArtifactPath(tempNews, 'music/snapshots/bai/2026-12/bad:colon.json'),
    /非法音乐公开产物路径/,
  )
  await assert.rejects(
    () => resolveSafeMusicArtifactPath(tempNews, 'music/snapshots/other/2026-12/valid_id.json'),
    /非法音乐公开产物路径/,
  )
  await assert.rejects(
    () => planMusicArtifactWrites(tempNews, new Map([['music/../evil.json', '{}']])),
    /非法音乐公开产物路径/,
  )

  const symRoot = mkdtempSync(join(tmpdir(), 'chunzhi-music-sym-'))
  t.after(() => rmSync(symRoot, { recursive: true, force: true }))
  const symNews = join(symRoot, 'news')
  const outsideDir = join(symRoot, 'outside')
  mkdirSync(symNews, { recursive: true })
  mkdirSync(outsideDir, { recursive: true })
  symlinkSync(outsideDir, join(symNews, 'music'))
  await assert.rejects(
    () => writeMusicArtifactsAtomic(symNews, new Map([['music/latest.json', '{}']])),
    /符号链接/,
  )

  // 6. Verify tampered snapshot rejected by reconstructMonthlyArchives
  const badMap = buildMusicArtifacts(fetchRes.index, notes, fetchRes.archives)
  const badDoc = JSON.parse(badMap.get('music/snapshots/bai/2026-12/bai_baseline_2026-12-18T12-47-49.json'))
  badDoc.tracks[0].title = '篡改后的曲名'
  badMap.set('music/snapshots/bai/2026-12/bai_baseline_2026-12-18T12-47-49.json', JSON.stringify(badDoc))
  assert.throws(() => reconstructMonthlyArchives(badMap), /trackHash 校验失败/)
})

test('syncRemoteStore 捕获 semanticHash 冲突与 music/latest.json 远端锁，并在同步胜出时原子落盘分层产物', async (t) => {
  const { index, notes, archives } = loadLiveTruthCopy()
  const nowLimit = Date.parse('2026-12-19T12:00:00+08:00')

  const tempLocal = mkdtempSync(join(tmpdir(), 'chunzhi-sync-local-'))
  t.after(() => rmSync(tempLocal, { recursive: true, force: true }))
  const localNews = writeTempMusicStore(tempLocal, index, notes, archives)

  // Remote has a newer metadata archive on bai + music/latest.json served with R2 ETag (timestamps <= wall clock)
  const baiMeta = structuredClone(archives['2026-12'].snapshots['bai:baseline:2026-12-18T12:47:49'].tracks)
  baiMeta[0].durationMs = (baiMeta[0].durationMs || 180000) + 777
  const rRemote = applyObservations(
    index,
    archives,
    {
      checked: '2026-12-18T13:15:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: baiMeta.length, songs: 95, videos: 4, videoPositions: [1, 26, 44, 74] },
        tracks: baiMeta,
      }],
    },
    { nowLimit },
  )
  const remoteArtifacts = buildMusicArtifacts(rRemote.index, notes, rRemote.archives, { nowLimit })
  const mockRemote = async (url, init = {}) => {
    const u = new URL(url)
    const rel = u.pathname.replace(/^\/news\//, '')
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      'x-chunzhi-layer': 'r2',
      etag: `"etag-${rel.replace(/[^a-z0-9]/gi, '-')}"`,
    }
    if (rel === 'music-index.json') return new Response(JSON.stringify(rRemote.index), { status: 200, headers })
    if (rel === 'music-notes.json') return new Response(JSON.stringify(notes), { status: 200, headers })
    if (rel === 'music-snapshots/2026-12.json') {
      return new Response(JSON.stringify(rRemote.archives['2026-12']), { status: 200, headers })
    }
    if (rel === 'music.xml') {
      return new Response(init.method === 'HEAD' ? null : buildMusicRss(rRemote.index, notes), { status: 200, headers })
    }
    if (rel === 'music/latest.json') {
      return new Response(init.method === 'HEAD' ? null : remoteArtifacts.get('music/latest.json'), { status: 200, headers })
    }
    return new Response('Not Found', { status: 404 })
  }

  const syncRes = await syncRemoteStore({ newsDir: localNews, edgeUrl: 'https://edge.example.com', request: mockRemote })
  assert.equal(syncRes.ok, true)
  assert.equal(syncRes.action, 'synced')
  assert.equal(syncRes.remoteLocks['music/latest.json'].layer, 'r2')
  assert.equal(existsSync(join(localNews, 'music/latest.json')), true)
  assert.equal((await validateStore(localNews, { checkArtifacts: true })).ok, true)

  // Semantic-hash conflict on same snapshot ID (identical legacy trackHash, altered durationMs) MUST be rejected!
  const corruptedArchive = structuredClone(rRemote.archives['2026-12'])
  corruptedArchive.snapshots['bai:baseline:2026-12-18T12:47:49'].tracks[0].durationMs = 999999
  const corruptedIndex = structuredClone(rRemote.index)
  corruptedIndex.checked = '2026-12-18T13:30:00+08:00'
  corruptedIndex.updated = '2026-12-18T13:30:00+08:00'
  const conflictRemote = async (url, init = {}) => {
    const rel = new URL(url).pathname.replace(/^\/news\//, '')
    if (rel === 'music-index.json') return new Response(JSON.stringify(corruptedIndex), { status: 200 })
    if (rel === 'music-snapshots/2026-12.json') return new Response(JSON.stringify(corruptedArchive), { status: 200 })
    return mockRemote(url, init)
  }
  const conflictRes = await syncRemoteStore({ newsDir: localNews, edgeUrl: 'https://edge.example.com', request: conflictRemote })
  assert.equal(conflictRes.ok, false)
  assert.equal(conflictRes.action, 'conflict')
  assert.match(conflictRes.reason, /semanticHash 冲突/)
})

test('静态架构守卫：music-core.js 严格同构（无 node: 或 src/ 依赖），浏览器模块无新增 src/ 运行时相对 import', () => {
  const coreSource = readFileSync(join(LIVE_NEWS_DIR, 'music-core.js'), 'utf8')
  assert.doesNotMatch(coreSource, /from\s+['"]node:/, 'music-core.js 不得依赖 node:*')
  assert.doesNotMatch(coreSource, /from\s+['"][^'"]*src\//, 'music-core.js 不得 import src/ 模块')

  for (const browserFile of ['playlist.js', 'music-data.js', 'music-sub.js', 'radar.js']) {
    const p = join(LIVE_NEWS_DIR, browserFile)
    if (!existsSync(p)) continue
    const src = readFileSync(p, 'utf8')
    assert.doesNotMatch(src, /from\s+['"][^'"]*src\/features\/music\/(?:artifacts|storage)\.mjs['"]/, `${browserFile} 不得在浏览器端导入 Node-only 产物模块`)
  }
})

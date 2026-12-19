import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MUSIC_SCHEMA,
  validateMusicIndex,
  validateMusicNotes,
  validateMusicSnapshotArchive,
  diffTrackLists,
  expandDiffMoved,
  parseQishuiHtml,
  applyObservations,
  upsertNote,
  deriveLegacyEdition,
  computeTrackHash,
  computeSemanticTrackHash,
  safeSnapshotId,
  buildMusicRss,
} from './music-core.js'
import { validateStore, runCli } from './music-cli.mjs'
import { validateArtifact, isMusicSnapshotArtifact } from './edge/worker.mjs'

const newsDir = new URL('.', import.meta.url).pathname
const FIXTURE_STAMP = '2026-12-18T01:11:38+08:00'
const MIGRATED_SNAPSHOT_IDS = [
  'qingzhi:2026-12-18T01:11:38',
  '2026-12-15T23:11:47',
  'qingzhi:2026-12-15T08:44:31',
  '2026-12-14T19:48:06',
  '2026-12-14T10:17:24',
]

function makeFixtureStore() {
  const indexDoc = {
    schema: MUSIC_SCHEMA,
    updated: FIXTURE_STAMP,
    checked: FIXTURE_STAMP,
    playlists: {
      bai: {
        id: 'bai',
        owner: '白小纯',
        platform: 'qishui',
        playlistId: '7319041478373720100',
        url: 'https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100',
        publicTitle: 'TJB白小纯喜欢的音乐',
        windowLimit: 100,
        baselineSnapshotId: null,
        baselineFile: null,
      },
      qing: {
        id: 'qing',
        owner: '青稚',
        platform: 'qishui',
        playlistId: '7456121387603771401',
        url: 'https://www.qishui.com/share/playlist?playlist_id=7456121387603771401',
        publicTitle: '天霸青稚喜欢的音乐',
        windowLimit: 100,
        baselineSnapshotId: null,
        baselineFile: null,
      },
    },
    checks: [
      {
        checked: FIXTURE_STAMP,
        mode: 'manual',
        results: { bai: 'ok', qing: 'ok' },
        changed: ['qing'],
      },
    ],
    snapshots: [
      {
        id: 'qingzhi:2026-12-18T01:11:38',
        playlistId: 'qing',
        who: '青稚',
        observedAt: FIXTURE_STAMP,
        observedUntil: null,
        previousSnapshotId: null,
        previousAt: '2026-12-17T23:10:10+08:00',
        kind: 'update',
        coverage: 'partial',
        snapshotFile: null,
        counts: { total: 85, songs: null, videos: null },
        noteKeys: ['qz-1218-2'],
        diff: null,
      },
      {
        id: '2026-12-14T10:17:24',
        playlistId: 'bai',
        who: '白小纯',
        observedAt: '2026-12-14T10:17:24+08:00',
        observedUntil: null,
        previousSnapshotId: null,
        previousAt: null,
        kind: 'opening',
        coverage: 'partial',
        snapshotFile: null,
        counts: { total: 135, songs: 131, videos: 4 },
        noteKeys: ['spring'],
        diff: null,
      },
    ],
    curations: {
      echoes: [],
      featured: { all: ['spring', 'qz-1218-2'], bai: ['spring'], qing: ['qz-1218-2'] },
      storyPrompts: ['测试提示词'],
      coverLabels: {},
    },
  }
  const notesDoc = {
    schema: MUSIC_SCHEMA,
    updated: FIXTURE_STAMP,
    items: [
      {
        key: 'spring',
        who: '白小纯',
        playlistId: 'bai',
        snapshotId: '2026-12-14T10:17:24',
        date: '2026-12-14',
        observedAt: '2026-12-14T10:17:24+08:00',
        change: null,
        pagePosition: 25,
        previousPagePosition: null,
        position: 24,
        also: null,
        title: '春泥',
        artist: '庾澄庆',
        version: null,
        group: '旧歌单公开项',
        summary: '测试摘要',
        lead: '测试导语',
        reading: '测试正文',
        fact: '测试公开事实',
        caveat: '测试说明文字。',
        links: [],
        related: [],
        rev: 1,
        updatedAt: FIXTURE_STAMP,
      },
      {
        key: 'qz-1218-2',
        who: '青稚',
        playlistId: 'qing',
        snapshotId: 'qingzhi:2026-12-18T01:11:38',
        date: '2026-12-18',
        observedAt: FIXTURE_STAMP,
        change: 'removed',
        pagePosition: null,
        previousPagePosition: 2,
        position: null,
        also: null,
        title: '天亮以前说再见',
        artist: '何野',
        version: null,
        group: '近期轨迹',
        summary: '测试摘要',
        lead: '测试导语',
        reading: '测试正文',
        fact: '测试公开事实',
        caveat: '测试说明文字。',
        links: [],
        related: [],
        rev: 1,
        updatedAt: FIXTURE_STAMP,
      },
    ],
  }
  const archiveDec = {
    schema: MUSIC_SCHEMA,
    month: '2026-12',
    updated: FIXTURE_STAMP,
    snapshots: {},
  }
  return { indexDoc, notesDoc, archiveDec }
}

test('线上单一真源（music-index / music-notes / music-snapshots / edition.json）全部通过 Schema v2 交叉校验并保留 5 期 64 篇历史迁移记录', async () => {
  const result = await validateStore(newsDir)
  assert.equal(result.ok, true)
  assert.ok(result.snapshots >= 5, `历史快照不应少于 5 期，实际 ${result.snapshots}`)
  assert.ok(result.notes >= 64, `历史单曲解读不应少于 64 篇，实际 ${result.notes}`)
  assert.equal(result.compatSynced, true)
  const liveIndex = JSON.parse(readFileSync(new URL('./music-index.json', import.meta.url), 'utf8'))
  const liveSnapIds = new Set(liveIndex.snapshots.map(s => s.id))
  for (const id of MIGRATED_SNAPSHOT_IDS) {
    assert.ok(liveSnapIds.has(id), '历史迁移快照缺失：' + id)
  }
})

test('自动 Diff 引擎精准区分顶部顺延、缺项前移、展示窗口自然滑出与无变化幂等', () => {
  const base = Array.from({ length: 99 }, (_, i) => ({
    pos: i + 1,
    mediaId: `id-${i + 1}`,
    kind: i === 55 ? 'video' : 'track',
    title: `曲目${i + 1}`,
    artist: `歌手${i + 1}`,
  }))

  // 1. 完全相同 -> changed: false
  const same = diffTrackLists(base, base)
  assert.equal(same.changed, false)
  assert.equal(same.shifts.length, 0)

  // 2. 顶部插入 1 首并因 99 条窗口挤出末尾第 99 首 -> added(1), missing(0), windowEvicted(1), shift 1-98 -> 2-99
  const withTop = [
    { pos: 1, mediaId: 'id-new-top', kind: 'video', title: '坦荡赤子书', artist: '可问春风' },
    ...base.slice(0, 98).map((t, idx) => ({ ...t, pos: idx + 2 })),
  ]
  const topDiff = diffTrackLists(base, withTop, { windowLimit: 100 })
  assert.equal(topDiff.changed, true)
  assert.equal(topDiff.added.length, 1)
  assert.equal(topDiff.added[0].title, '坦荡赤子书')
  assert.equal(topDiff.missing.length, 0)
  assert.equal(topDiff.windowEvicted.length, 1)
  assert.equal(topDiff.windowEvicted[0].prevPos, 99)
  assert.deepEqual(topDiff.shifts[0], {
    fromStart: 1,
    fromEnd: 98,
    toStart: 2,
    toEnd: 99,
    delta: 1,
    anchorTitle: '曲目1',
    anchorFrom: 1,
    anchorTo: 2,
  })
  assert.equal(topDiff.badge, '首次出现')

  // 3. 第 2 项未显示 -> missing(1), shift 3-99 -> 2-98 (delta: -1)，措辞严谨保持「本期未显示」
  const withoutSecond = [base[0], ...base.slice(2).map((t, idx) => ({ ...t, pos: idx + 2 }))]
  const missDiff = diffTrackLists(base, withoutSecond)
  assert.equal(missDiff.changed, true)
  assert.equal(missDiff.missing.length, 1)
  assert.equal(missDiff.missing[0].prevPos, 2)
  assert.equal(missDiff.badge, '本期未显示')
  assert.match(missDiff.headline, /本期未显示/)
  assert.doesNotMatch(missDiff.summary, /删除/)
  assert.deepEqual(missDiff.shifts[0], {
    fromStart: 3,
    fromEnd: 99,
    toStart: 2,
    toEnd: 98,
    delta: -1,
    anchorTitle: '曲目3',
    anchorFrom: 3,
    anchorTo: 2,
  })
})

test('汽水公开分享页 SSR 解析器正确区分 track/video，遇到风控或残缺页安全降级为 limited', () => {
  const payload = {
    loaderData: {
      playlist_page: {
        playlistInfo: {
          id: '7319041478373720100',
          public_title: 'TJB白小纯喜欢的音乐',
          owner: { nickname: 'TJB白小纯' },
          resource_cnt: { track_cnt: 131, ugc_video_cnt: 5 },
          stats: { count_visible: 136 },
        },
        medias: [
          {
            id: '7712848431875050058',
            type: 'video',
            entity: {
              video: {
                title: '白小纯个人曲《坦荡赤子书》',
                duration: 179634,
                artists: [{ name: '可问春风' }],
              },
            },
          },
          {
            id: '7504478285504595969',
            type: 'track',
            entity: {
              track: {
                name: '过度理解',
                duration: 207710,
                artists: [{ name: 'LBI利比' }],
                album: { name: '过度理解' },
              },
            },
          },
        ],
      },
    },
  }
  const html = `<!doctype html><html><head><script>window._ROUTER_DATA = ${JSON.stringify(payload)};window.__OTHER__ = 1;</script></head><body>${' '.repeat(200)}</body></html>`
  const ok = parseQishuiHtml(html, '7319041478373720100')
  assert.equal(ok.ok, true)
  assert.equal(ok.counts.total, 2)
  assert.equal(ok.counts.songs, 1)
  assert.equal(ok.counts.videos, 1)
  assert.deepEqual(ok.counts.videoPositions, [1])
  assert.equal(ok.tracks[0].kind, 'video')
  assert.equal(ok.tracks[0].artist, '可问春风')
  assert.equal(ok.tracks[1].kind, 'track')
  assert.equal(ok.tracks[1].songPos, 1)

  const blocked = parseQishuiHtml('<html><body>Please complete captcha verify' + ' '.repeat(200) + '</body></html>', '7319041478373720100')
  assert.equal(blocked.ok, false)
  assert.equal(blocked.status, 'limited')

  const wrongId = parseQishuiHtml(html, '9999999999999999999')
  assert.equal(wrongId.ok, false)
  assert.equal(wrongId.status, 'error')
})

test('applyObservations 基线建立、无变化不造新期、真实变动生成不可变快照、受限不覆写且拒绝时钟回退', () => {
  const { indexDoc, archiveDec } = makeFixtureStore()
  const tracksV1 = [
    { pos: 1, songPos: 1, mediaId: 'm1', kind: 'track', title: '春泥', artist: '庾澄庆' },
    { pos: 2, songPos: 2, mediaId: 'm2', kind: 'track', title: '命运', artist: '家家' },
    { pos: 3, songPos: 3, mediaId: 'm3', kind: 'track', title: '爱我还是他', artist: '陶喆' },
    { pos: 4, songPos: 4, mediaId: 'm4', kind: 'track', title: '一眼万年', artist: '林俊杰' },
  ]
  const obsBase = {
    playlistId: 'qing',
    ok: true,
    status: 'ok',
    counts: { total: 4, songs: 4, videos: 0, videoPositions: [] },
    trackHash: computeTrackHash(tracksV1),
    tracks: tracksV1,
  }

  // Step 1: 基线录入不产生虚假轨迹新期
  const r1 = applyObservations(
    indexDoc,
    { '2026-12': archiveDec },
    { checked: '2026-12-18T10:00:00+08:00', mode: 'baseline', observations: [obsBase] },
    { baseline: true, nowLimit: Date.parse('2026-12-18T15:00:00+08:00') },
  )
  assert.equal(r1.createdSnapshots.length, 0)
  assert.equal(r1.index.snapshots.length, indexDoc.snapshots.length)
  assert.ok(r1.index.playlists.qing.baselineSnapshotId)
  assert.ok(r1.archives['2026-12'].snapshots[r1.index.playlists.qing.baselineSnapshotId])

  // Step 2: 同曲目表再核对 -> unchanged，不造新期
  const r2 = applyObservations(
    r1.index,
    r1.archives,
    { checked: '2026-12-18T11:00:00+08:00', mode: 'scheduled', observations: [obsBase] },
    { nowLimit: Date.parse('2026-12-18T15:00:00+08:00') },
  )
  assert.equal(r2.createdSnapshots.length, 0)
  assert.equal(r2.checkEntry.results.qing, 'unchanged')

  // Step 3: 遇到受限 -> 保留全部已有快照，仅记 limited
  const rLimited = applyObservations(
    r2.index,
    r2.archives,
    { checked: '2026-12-18T11:30:00+08:00', mode: 'scheduled', observations: [{ playlistId: 'qing', ok: false, status: 'limited', reason: 'WAF' }] },
    { nowLimit: Date.parse('2026-12-18T15:00:00+08:00') },
  )
  assert.equal(rLimited.checkEntry.results.qing, 'limited')
  assert.equal(rLimited.index.snapshots.length, r2.index.snapshots.length)

  // Step 4: 真实顶部新增 1 首 -> 自动生成不可变快照 + 结构化 diff + 月度冷档
  const tracksV2 = [
    { pos: 1, songPos: 1, mediaId: 'm-new', kind: 'track', title: '晴天', artist: '周杰伦' },
    ...tracksV1.map((t, i) => ({ ...t, pos: i + 2, songPos: i + 2 })),
  ]
  const r3 = applyObservations(
    rLimited.index,
    rLimited.archives,
    {
      checked: '2026-12-18T12:00:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'qing',
        ok: true,
        status: 'ok',
        counts: { total: 5, songs: 5, videos: 0, videoPositions: [] },
        trackHash: computeTrackHash(tracksV2),
        tracks: tracksV2,
      }],
    },
    { nowLimit: Date.parse('2026-12-18T15:00:00+08:00') },
  )
  assert.equal(r3.createdSnapshots.length, 1)
  const snap = r3.createdSnapshots[0]
  assert.equal(snap.id, 'qingzhi:2026-12-18T12:00:00')
  assert.equal(snap.coverage, 'full')
  assert.equal(snap.snapshotFile, 'music-snapshots/2026-12.json')
  assert.equal(snap.diff.added[0].title, '晴天')
  assert.equal(snap.diff.shifts[0].fromStart, 1)
  assert.equal(snap.diff.shifts[0].toEnd, 5)
  assert.equal(r3.archives['2026-12'].snapshots[snap.id].tracks.length, 5)

  // Step 5: 时钟回退必须拒绝
  assert.throws(() =>
    applyObservations(
      r3.index,
      r3.archives,
      { checked: '2026-12-18T11:59:00+08:00', observations: [obsBase] },
      { nowLimit: Date.parse('2026-12-18T15:00:00+08:00') },
    ),
    /时钟回退/,
  )
})

test('解读局部修订继承原歌单，不可改写原始观测、串到别人的歌单或引用不存在的快照', () => {
  const { indexDoc, notesDoc } = makeFixtureStore()
  const note = notesDoc.items.find(n => n.playlistId === 'qing')
  const snap = indexDoc.snapshots.find(s => s.id === note.snapshotId)
  snap.diff = { ...snap.diff, focusKey: note.key, focusTitle: '《编辑短标题》' }
  const edit = patch => upsertNote(notesDoc, indexDoc, { key: note.key, ...patch }, {
    updatedAt: '2026-12-18T09:10:00+08:00',
    nowLimit: Date.parse('2026-12-18T15:00:00+08:00'),
  })
  const replay = edit({ reading: note.reading })
  assert.equal(replay.status, 'unchanged')
  assert.deepEqual(replay.index, indexDoc)
  const revised = edit({ reading: '只修订正文。' })
  assert.deepEqual(revised.index, indexDoc)
  assert.equal(revised.item.who, '青稚')
  assert.equal(revised.item.playlistId, 'qing')
  assert.equal(revised.item.rev, note.rev + 1)
  assert.throws(() => edit({ who: '白小纯' }), /不可变更 playlistId/)
  assert.throws(() => edit({ observedAt: null }), /不可变更 observedAt/)
  assert.throws(() => edit({ date: '2026-12-17' }), /不可变更 date/)
  assert.throws(() => edit({ snapshotId: '2026-12-14T10:17:24' }), /不可变更 snapshotId/)
  assert.throws(() => edit({ ...note, key: 'new-note', snapshotId: 'missing-snapshot' }), /快照不存在/)
  assert.throws(() => edit({ ...note, key: 'new-note', who: '白小纯' }), /归属无效或冲突/)
})

test('upsertNote 修订文案自动升 rev 且不污染轨迹顺序，CLI 离线 ingest 与 note 端到端通过', async () => {
  const { indexDoc, notesDoc, archiveDec } = makeFixtureStore()
  const nowLimit = Date.parse('2026-12-18T15:00:00+08:00')

  const unchanged = upsertNote(notesDoc, indexDoc, { key: 'spring', who: '白小纯' }, { updatedAt: '2026-12-18T09:10:00+08:00', nowLimit })
  assert.equal(unchanged.status, 'unchanged')
  assert.equal(unchanged.item.rev, 1)

  const revised = upsertNote(
    notesDoc,
    indexDoc,
    { key: 'spring', who: '白小纯', caveat: '测试修订版说明文字。' },
    { updatedAt: '2026-12-18T09:10:00+08:00', nowLimit },
  )
  assert.equal(revised.status, 'revised')
  assert.equal(revised.item.rev, 2)
  assert.equal(revised.index.snapshots[0].id, indexDoc.snapshots[0].id)

  // Verify compat edition.json reflects revised prose directly (zero runtime override!)
  const compat = deriveLegacyEdition(revised.index, revised.notes, { nowLimit })
  assert.equal(compat.stories.find(s => s.key === 'spring').caveat, '测试修订版说明文字。')

  // End-to-end CLI smoke test in isolated fixture copy (independent of live music-index.json)
  const tempRoot = mkdtempSync(join(tmpdir(), 'chunzhi-music-cli-'))
  try {
    const tempNews = join(tempRoot, 'news')
    mkdirSync(join(tempNews, 'music-snapshots'), { recursive: true })
    writeFileSync(join(tempNews, 'music-index.json'), JSON.stringify(indexDoc, null, 2) + '\n')
    writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(notesDoc, null, 2) + '\n')
    writeFileSync(join(tempNews, 'music-snapshots', '2026-12.json'), JSON.stringify(archiveDec, null, 2) + '\n')
    writeFileSync(join(tempRoot, 'edition.json'), JSON.stringify(deriveLegacyEdition(indexDoc, notesDoc, { nowLimit })) + '\n')

    const sampleFile = join(tempRoot, 'sample-tracks.json')
    writeFileSync(sampleFile, JSON.stringify([
      { mediaId: 't1', kind: 'track', title: '春泥', artist: '庾澄庆' },
      { mediaId: 't2', kind: 'track', title: '命运', artist: '家家' },
    ]))
    await runCli(['ingest', '--playlist', 'qing', '--file', sampleFile, '--at', '2026-12-18T09:20:00+08:00', '--baseline', '--write'], { newsDir: tempNews })
    const v = await validateStore(tempNews)
    assert.equal(v.ok, true)
    assert.equal(v.snapshots, indexDoc.snapshots.length)
    const patch = join(tempRoot, 'patch.json')
    writeFileSync(patch, JSON.stringify({ key: 'qz-1218-2', reading: '补充正文。' }))
    const edit = () => runCli(['note', '--file', patch, '--write'], { newsDir: tempNews })
    const changed = await edit()
    assert.equal(changed.item.playlistId, 'qing')
    assert.equal(changed.item.rev, 2)
    assert.equal((await edit()).status, 'unchanged')
    assert.equal((await validateStore(tempNews)).ok, true)
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('Edge Worker 数据面校验放行合法听歌记 v2 产物并拦截非法载荷、未来时间与危险链接', () => {
  const { indexDoc, notesDoc, archiveDec } = makeFixtureStore()
  const indexRaw = JSON.stringify(indexDoc)
  const notesRaw = JSON.stringify(notesDoc)
  const snapRaw = JSON.stringify(archiveDec)

  assert.equal(isMusicSnapshotArtifact('music-snapshots/2026-12.json'), true)
  assert.equal(isMusicSnapshotArtifact('music-snapshots/../feed.json'), false)

  assert.equal(validateArtifact('music-index.json', indexRaw).stamp, FIXTURE_STAMP)
  assert.equal(validateArtifact('music-notes.json', notesRaw).stamp, FIXTURE_STAMP)
  assert.equal(validateArtifact('music-snapshots/2026-12.json', snapRaw).stamp, FIXTURE_STAMP)

  // Live truth sources must also pass Edge Worker validation with their own current stamps
  const liveIndexRaw = readFileSync(new URL('./music-index.json', import.meta.url), 'utf8')
  const liveNotesRaw = readFileSync(new URL('./music-notes.json', import.meta.url), 'utf8')
  const liveSnapRaw = readFileSync(new URL('./music-snapshots/2026-12.json', import.meta.url), 'utf8')
  assert.equal(validateArtifact('music-index.json', liveIndexRaw).stamp, JSON.parse(liveIndexRaw).checked)
  assert.equal(validateArtifact('music-notes.json', liveNotesRaw).stamp, JSON.parse(liveNotesRaw).updated)
  assert.equal(validateArtifact('music-snapshots/2026-12.json', liveSnapRaw).stamp, JSON.parse(liveSnapRaw).updated)

  const badFuture = JSON.parse(indexRaw)
  badFuture.checked = '2099-01-01T00:00:00+08:00'
  assert.throws(() => validateArtifact('music-index.json', JSON.stringify(badFuture)), /不能晚于当前时间/)

  const badLink = JSON.parse(notesRaw)
  badLink.items[0].links = [['坏链', 'javascript:alert(1)']]
  assert.throws(() => validateArtifact('music-notes.json', JSON.stringify(badLink)), /非法外链/)

  const badSchema = { schema: MUSIC_SCHEMA - 1, items: [] }
  assert.throws(() => validateMusicNotes(badSchema), /schema/)
  assert.throws(() => validateMusicIndex({ schema: 1 }), /schema/)
  assert.throws(() => validateMusicSnapshotArchive({ schema: 2, month: 'bad' }), /非法归档月份/)
})

test('整体顺延压缩 moved 并支持无损复原，纯语义元数据变化独立归档且不发 RSS 也不污染后续基线', () => {
  const { indexDoc, notesDoc, archiveDec } = makeFixtureStore()
  const nowLimit = Date.parse('2026-12-19T12:00:00+08:00')

  // 1. 99 条顶部 +1：moved 压缩为 0 条，shifts 覆盖 1-98 -> 2-99，expandDiffMoved 无损复原全部 98 条
  const base99 = Array.from({ length: 99 }, (_, i) => ({
    pos: i + 1,
    songPos: i + 1,
    mediaId: `m-${i + 1}`,
    kind: 'track',
    title: `测试曲目${i + 1}`,
    artist: `测试歌手${i + 1}`,
    album: `专辑${i + 1}`,
    durationMs: 200000 + i * 1000,
  }))
  const topPlusOne = [
    { pos: 1, songPos: 1, mediaId: 'm-new-1', kind: 'track', title: '置顶新歌', artist: '新歌手', album: '新专', durationMs: 185000 },
    ...base99.slice(0, 98).map((t, idx) => ({ ...t, pos: idx + 2, songPos: idx + 2 })),
  ]
  const compressed = diffTrackLists(base99, topPlusOne, { windowLimit: 100 })
  assert.equal(compressed.changed, true)
  assert.equal(compressed.moved.length, 0, '整体顺延条目应压缩出 diff.moved，避免索引膨胀')
  assert.equal(compressed.shifts.length, 1)
  const restored = expandDiffMoved(compressed, topPlusOne)
  assert.equal(restored.length, 98)
  assert.equal(restored[0].prevPos, 1)
  assert.equal(restored[0].pos, 2)
  assert.equal(restored[97].prevPos, 98)
  assert.equal(restored[97].pos, 99)

  // 2. 纯语义元数据变化：改名 / 同歌手同标题换 mediaId / 时长变化 -> 独立归档、不记 changed、不发 RSS、保留历史、作为下次基线
  const base4 = base99.slice(0, 4)
  const rBase = applyObservations(
    indexDoc,
    { '2026-12': archiveDec },
    {
      checked: '2026-12-18T10:00:00+08:00',
      mode: 'baseline',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 4, songs: 4, videos: 0, videoPositions: [] },
        tracks: base4,
      }],
    },
    { baseline: true, nowLimit },
  )
  const rssBefore = buildMusicRss(rBase.index, notesDoc, { nowLimit })
  const baseSnapId = rBase.index.playlists.bai.baselineSnapshotId

  // 2a. 瞬态字段变化必须忽略
  const withTransient = base4.map(t => ({ ...t, playCount: 88888, coverUrl: 'https://cdn.example/x.jpg' }))
  const rTransient = applyObservations(
    rBase.index,
    rBase.archives,
    {
      checked: '2026-12-18T10:30:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 4, songs: 4, videos: 0, videoPositions: [] },
        tracks: withTransient,
      }],
    },
    { nowLimit },
  )
  assert.equal(rTransient.checkEntry.results.bai, 'unchanged')
  assert.equal(rTransient.metadataSnapshots.length, 0)

  // 2b. 改名 + 同歌手同标题更换 mediaId + 修改时长
  const metaEdited = base4.map((t, i) => {
    if (i === 0) return { ...t, title: '测试曲目1 (重制版)' }
    if (i === 1) return { ...t, mediaId: 'm-2-replaced' }
    if (i === 2) return { ...t, durationMs: 255555, version: 'Live' }
    return { ...t }
  })
  assert.notEqual(computeSemanticTrackHash(base4), computeSemanticTrackHash(metaEdited))
  const rMeta = applyObservations(
    rTransient.index,
    rTransient.archives,
    {
      checked: '2026-12-18T11:00:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 4, songs: 4, videos: 0, videoPositions: [] },
        tracks: metaEdited,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(rMeta.changedPlaylists, [])
  assert.equal(rMeta.createdSnapshots.length, 0)
  assert.equal(rMeta.metadataSnapshots.length, 1)
  const metaId = rMeta.metadataSnapshots[0].id
  assert.equal(rMeta.index.playlists.bai.baselineSnapshotId, metaId)
  assert.ok(rMeta.archives['2026-12'].snapshots[baseSnapId], '旧基线快照必须完整保留')
  assert.ok(rMeta.archives['2026-12'].snapshots[metaId], '元数据快照必须独立入档')
  assert.equal(rMeta.archives['2026-12'].snapshots[metaId].kind, 'metadata')
  assert.equal(buildMusicRss(rMeta.index, notesDoc, { nowLimit }), rssBefore, '纯元数据变化绝不触发 RSS 变更')

  // 2c. 随后发生真实变动：严格以元数据快照为基线
  const afterMetaReal = [
    { pos: 1, songPos: 1, mediaId: 'm-real-new', kind: 'track', title: '真正新增', artist: '歌手X', durationMs: 190000 },
    ...metaEdited.map((t, i) => ({ ...t, pos: i + 2, songPos: i + 2 })),
  ]
  const rReal = applyObservations(
    rMeta.index,
    rMeta.archives,
    {
      checked: '2026-12-18T12:00:00+08:00',
      mode: 'scheduled',
      observations: [{
        playlistId: 'bai',
        ok: true,
        status: 'ok',
        counts: { total: 5, songs: 5, videos: 0, videoPositions: [] },
        tracks: afterMetaReal,
      }],
    },
    { nowLimit },
  )
  assert.deepEqual(rReal.changedPlaylists, ['bai'])
  assert.equal(rReal.createdSnapshots.length, 1)
  assert.equal(rReal.createdSnapshots[0].previousSnapshotId, metaId)
  assert.equal(rReal.createdSnapshots[0].previousAt, '2026-12-18T11:00:00+08:00')
  assert.equal(rReal.createdSnapshots[0].diff.metadataChanges, undefined, '已归档元数据变化不应重复计入下次变动')
  assert.equal(rReal.createdSnapshots[0].diff.shifts[0].anchorTitle, '测试曲目1 (重制版)')

  // 3. safeSnapshotId 严格输出无冒号 ASCII
  for (const id of [
    '2026-12-18T12:47:49',
    'qingzhi:2026-12-18T01:11:38',
    'bai:baseline:2026-12-18T12:47:49',
    'bai:meta:2026-12-18T11:00:00',
  ]) {
    const safe = safeSnapshotId(id)
    assert.match(safe, /^[A-Za-z0-9_-]+$/)
    assert.ok(!safe.includes(':'))
  }
})

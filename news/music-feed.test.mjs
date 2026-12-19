// Data-side unit & simulated patrol tests for Phase 2 Listening Journal (music.xml, hardening, Edge sync, hourly patrol).
// Strictly isolated in temporary directories / in-memory R2 mocks — never mutates live repository truth sources.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MUSIC_RSS_CAP,
  MUSIC_SCHEMA,
  applyObservations,
  buildMusicRss,
  computeTrackHash,
  deriveLegacyEdition,
  detectDegradedObservation,
  musicNoteGuid,
  musicNoteUrl,
  musicSnapshotGuid,
  musicSnapshotUrl,
  parseQishuiHtml,
  upsertNote,
  validateMusicStoreCrossRefs,
} from './music-core.js'
import { persistResult, runCli, syncRemoteStore, validateStore } from './music-cli.mjs'
import { deriveAll } from './derive-data.mjs'
import { buildPublishPlan, publishToEdge } from './publish-edge.mjs'
import worker, { validateArtifact } from './edge/worker.mjs'

const NEWS_DIR = fileURLToPath(new URL('.', import.meta.url))
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))

function makeTracks(count, { prefix = 't', startAt = 1, withIds = true, titlePrefix = '曲目' } = {}) {
  return Array.from({ length: count }, (_, idx) => {
    const n = startAt + idx
    return {
      pos: idx + 1,
      songPos: idx + 1,
      mediaId: withIds ? `${prefix}-${n}` : '',
      kind: 'track',
      title: `${titlePrefix}${n}`,
      artist: `歌手${(n % 7) + 1}`,
    }
  })
}

function makeQishuiHtml(playlistId, tracks, { visible = tracks.length, trackCnt = tracks.length } = {}) {
  const payload = {
    loaderData: {
      playlist_page: {
        playlistInfo: {
          id: playlistId,
          title: '测试公开歌单',
          owner: { nickname: '测试歌单主' },
          resource_cnt: { track_cnt: trackCnt, ugc_video_cnt: 0 },
          stats: { count_visible: visible },
        },
        medias: tracks.map((t) => ({
          id: t.mediaId,
          type: t.kind === 'video' ? 'video' : 'track',
          entity:
            t.kind === 'video'
              ? { video: { title: t.title, artists: [{ name: t.artist }] } }
              : { track: { name: t.title, artists: [{ name: t.artist }], album: { name: '测试专辑' }, duration: 210000 } },
        })),
      },
    },
  }
  return `<!doctype html><html><head><script>window._ROUTER_DATA = ${JSON.stringify(payload)};</script></head><body>${'x'.repeat(240)}</body></html>`
}

function makeBaseFixture(stamp = '2026-12-18T10:00:00+08:00') {
  const indexDoc = {
    schema: MUSIC_SCHEMA,
    updated: stamp,
    checked: stamp,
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
        checked: stamp,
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
        observedAt: '2026-12-18T01:11:38+08:00',
        observedUntil: null,
        previousSnapshotId: null,
        previousAt: '2026-12-17T23:10:10+08:00',
        kind: 'update',
        coverage: 'partial',
        snapshotFile: null,
        counts: { total: 85, songs: null, videos: null },
        noteKeys: ['qz-1218-2'],
        diff: {
          headline: '《天亮以前说再见》本期未显示',
          badge: '本期未显示',
          detail: '原 3–86 项前移至 2–85',
          summary: '原第 2 项本期未显示，后续顺移。',
          added: [],
          missing: [{ kind: 'track', title: '天亮以前说再见', artist: '何野', prevPos: 2 }],
          windowEvicted: [],
          moved: [],
          shifts: [],
        },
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
      storyPrompts: ['测试提示'],
      coverLabels: {},
    },
  }

  const notesDoc = {
    schema: MUSIC_SCHEMA,
    updated: stamp,
    items: [
      {
        key: 'qz-1218-2',
        who: '青稚',
        playlistId: 'qing',
        snapshotId: 'qingzhi:2026-12-18T01:11:38',
        date: '2026-12-18',
        observedAt: '2026-12-18T01:11:38+08:00',
        change: 'removed',
        pagePosition: null,
        previousPagePosition: 2,
        position: null,
        also: null,
        title: '天亮以前说再见',
        artist: '何野',
        version: null,
        group: '歌单变化',
        summary: '原第 2 项本期未显示。',
        lead: '原第 2 项本期未显示。',
        reading: '测试正文内容。',
        fact: '测试公开事实。',
        caveat: '测试注记。',
        links: [],
        related: [],
        rev: 1,
        updatedAt: stamp,
      },
      {
        key: 'spring',
        who: '白小纯',
        playlistId: 'bai',
        snapshotId: '2026-12-14T10:17:24',
        date: '2026-12-14',
        observedAt: '2026-12-14T10:17:24+08:00',
        change: null,
        pagePosition: 1,
        previousPagePosition: null,
        position: 1,
        also: null,
        title: '春泥',
        artist: '庾澄庆',
        version: null,
        group: '呼应',
        summary: '首日观测记录。',
        lead: '首日观测记录。',
        reading: '测试首日正文。',
        fact: '公开页第 1 项。',
        caveat: '仅记录公开分享页。',
        links: [],
        related: [],
        rev: 1,
        updatedAt: stamp,
      },
    ],
  }

  const archiveDec = {
    schema: MUSIC_SCHEMA,
    month: '2026-12',
    updated: stamp,
    snapshots: {},
  }
  return { indexDoc, notesDoc, archiveDec }
}

function createMemoryR2() {
  const store = new Map()
  return {
    store,
    async get(key) {
      const entry = store.get(key)
      if (!entry) return null
      return {
        key,
        body: entry.body,
        text: async () => entry.body,
        json: async () => JSON.parse(entry.body),
        etag: entry.etag,
        httpEtag: entry.httpEtag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
      }
    },
    async head(key) {
      const entry = store.get(key)
      if (!entry) return null
      return {
        key,
        etag: entry.etag,
        httpEtag: entry.httpEtag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
      }
    },
    async put(key, value, options = {}) {
      const body = typeof value === 'string' ? value : await new Response(value).text()
      const current = store.get(key)
      const match = options.onlyIf?.etagMatches
      const reject = options.onlyIf?.etagDoesNotMatch
      if (match && current?.etag !== match) return null
      if (current && (reject === '*' || reject === current.etag)) return null
      const md5 = createHash('md5').update(Buffer.from(body, 'utf8')).digest('hex')
      const entry = {
        body,
        etag: md5,
        httpEtag: `"${md5}"`,
        httpMetadata: options.httpMetadata || {},
        customMetadata: options.customMetadata || {},
      }
      store.set(key, entry)
      return entry
    },
  }
}

function writeStoreToTempDir(tempRoot, indexDoc, notesDoc, archives) {
  const tempNews = join(tempRoot, 'news')
  mkdirSync(join(tempNews, 'music-snapshots'), { recursive: true })
  for (const [ym, doc] of Object.entries(archives)) {
    writeFileSync(join(tempNews, 'music-snapshots', `${ym}.json`), JSON.stringify(doc, null, 2) + '\n')
  }
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(notesDoc, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music-index.json'), JSON.stringify(indexDoc, null, 2) + '\n')
  writeFileSync(join(tempNews, 'music.xml'), buildMusicRss(indexDoc, notesDoc))
  writeFileSync(join(tempRoot, 'edition.json'), JSON.stringify(deriveLegacyEdition(indexDoc, notesDoc)) + '\n')
  return tempNews
}

test('buildMusicRss 输出稳定 GUID 与规范直链，跳过基线/无变化/受限，修订文案保持身份与 pubDate，且 XML 转义安全', () => {
  const nowLimit = Date.parse('2026-12-18T18:00:00+08:00')
  const { indexDoc, notesDoc, archiveDec } = makeBaseFixture()
  const xml0 = buildMusicRss(indexDoc, notesDoc, { nowLimit })

  // 稳定 GUID 与统一正式直链
  assert.ok(xml0.includes(`<guid isPermaLink="false">${musicSnapshotGuid('qingzhi:2026-12-18T01:11:38')}</guid>`))
  assert.ok(xml0.includes(`<link>${musicSnapshotUrl('qingzhi:2026-12-18T01:11:38')}</link>`))
  assert.ok(xml0.includes('https://ppdbxdawj.github.io/chunzhi/music/?snapshot=qingzhi%3A2026-12-18T01%3A11%3A38'))
  assert.ok(xml0.includes(`<guid isPermaLink="false">${musicNoteGuid('qz-1218-2')}</guid>`))
  assert.ok(xml0.includes(`<link>${musicNoteUrl('qz-1218-2')}</link>`))
  assert.ok(xml0.includes('https://ppdbxdawj.github.io/chunzhi/music/?note=qz-1218-2'))
  assert.equal((xml0.match(/<item>/g) || []).length, 4)
  assert.equal(validateArtifact('music.xml', xml0).contentType, 'application/rss+xml; charset=utf-8')

  // 1) 基线初始化（silent baseline & explicit kind:'baseline'）绝不发新 RSS 条目，music.xml 字节完全一致
  const baiTracks = makeTracks(40, { prefix: 'b' })
  const qingTracks = makeTracks(35, { prefix: 'q' })
  const rBase = applyObservations(
    indexDoc,
    { '2026-12': archiveDec },
    {
      checked: '2026-12-18T11:00:00+08:00',
      mode: 'baseline',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 40, songs: 40, videos: 0, videoPositions: [] }, tracks: baiTracks },
      ],
    },
    { baseline: true, nowLimit },
  )
  assert.deepEqual(rBase.changedPlaylists, [])
  assert.equal(buildMusicRss(rBase.index, notesDoc, { nowLimit }), xml0)

  const rExplicitBase = applyObservations(
    rBase.index,
    rBase.archives,
    {
      checked: '2026-12-18T11:05:00+08:00',
      mode: 'manual',
      observations: [
        { playlistId: 'qing', ok: true, status: 'ok', counts: { total: 35, songs: 35, videos: 0, videoPositions: [] }, tracks: qingTracks },
      ],
    },
    { nowLimit },
  )
  assert.equal(rExplicitBase.createdSnapshots[0].kind, 'baseline')
  assert.deepEqual(rExplicitBase.changedPlaylists, [], '独立基线初始化不得进入 changed 触发假提醒')
  assert.equal(buildMusicRss(rExplicitBase.index, notesDoc, { nowLimit }), xml0)

  // 2) 无变化、受限、报错检查均不改变 music.xml 哪怕一个字节
  const rUnchanged = applyObservations(
    rExplicitBase.index,
    rExplicitBase.archives,
    {
      checked: '2026-12-18T12:00:00+08:00',
      mode: 'scheduled',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 40, songs: 40, videos: 0, videoPositions: [] }, tracks: baiTracks },
        { playlistId: 'qing', ok: false, status: 'limited', reason: 'WAF' },
      ],
    },
    { nowLimit },
  )
  assert.equal(rUnchanged.checkEntry.results.bai, 'unchanged')
  assert.equal(rUnchanged.checkEntry.results.qing, 'limited')
  assert.equal(buildMusicRss(rUnchanged.index, notesDoc, { nowLimit }), xml0)

  // 3) 真实变动快照进入 music.xml
  const baiV2 = [
    { pos: 1, songPos: 1, mediaId: 'b-new', kind: 'track', title: 'R&B <Live> "双星" \'26\u0007\uD800', artist: 'A & B <script>alert(1)</script>' },
    ...baiTracks.map((t, i) => ({ ...t, pos: i + 2, songPos: i + 2 })),
  ]
  const rChanged = applyObservations(
    rUnchanged.index,
    rUnchanged.archives,
    {
      checked: '2026-12-18T13:00:00+08:00',
      mode: 'scheduled',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 41, songs: 41, videos: 0, videoPositions: [] }, tracks: baiV2 },
      ],
    },
    { nowLimit },
  )
  assert.deepEqual(rChanged.changedPlaylists, ['bai'])
  const xmlChanged = buildMusicRss(rChanged.index, notesDoc, { nowLimit })
  assert.equal((xmlChanged.match(/<item>/g) || []).length, 5)
  assert.ok(xmlChanged.includes('<guid isPermaLink="false">music:snap:2026-12-18T13:00:00</guid>'))
  assert.ok(xmlChanged.includes('https://ppdbxdawj.github.io/chunzhi/music/?snapshot=2026-12-18T13%3A00%3A00'))
  assert.ok(!xmlChanged.includes('<script>'), 'XML 不得出现未转义脚本标签')
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(xmlChanged), 'XML 不得含非法控制字符')
  assert.equal(validateArtifact('music.xml', xmlChanged).contentType, 'application/rss+xml; charset=utf-8')

  // 4) 修订解读文案：rev 递增、正文更新，但 GUID 与 pubDate 完全保持不变
  const beforePubDate = xml0.match(/<guid isPermaLink="false">music:note:spring<\/guid>\s*<pubDate>([^<]+)<\/pubDate>/)?.[1]
  const revised = upsertNote(
    notesDoc,
    indexDoc,
    { key: 'spring', who: '白小纯', lead: '修订后的导语 & 细节 <补充>', caveat: '修订后的注记。' },
    { updatedAt: '2026-12-18T15:30:00+08:00', nowLimit },
  )
  assert.equal(revised.status, 'revised')
  assert.equal(revised.item.rev, 2)
  const xmlRevised = buildMusicRss(revised.index, revised.notes, { nowLimit })
  const afterPubDate = xmlRevised.match(/<guid isPermaLink="false">music:note:spring<\/guid>\s*<pubDate>([^<]+)<\/pubDate>/)?.[1]
  assert.equal(afterPubDate, beforePubDate, '修订文案不得改变既有条目的 pubDate')
  assert.ok(xmlRevised.includes('修订后的导语 &amp;amp; 细节 &amp;lt;补充&amp;gt;'))
})

test('node -e import music-cli.mjs 在无 process.argv[1] 时不报错', () => {
  const out = execFileSync(
    process.execPath,
    ['-e', "import('./music-cli.mjs').then(m => console.log(typeof m.runCli, typeof m.syncRemoteStore))"],
    { cwd: NEWS_DIR, encoding: 'utf8' },
  )
  assert.equal(out.trim(), 'function function')
})

test('缺损/异常骤减公开页识别为 limited，同时不误拦正常少 1–5 首歌且不硬编码 85/99', () => {
  const nowLimit = Date.parse('2026-12-18T18:00:00+08:00')
  // 1) parseQishuiHtml 拒绝结构缺损（>20% 无标题/无实体）
  const badPayload = {
    loaderData: {
      playlist_page: {
        playlistInfo: { id: '7319041478373720100', title: '坏页' },
        medias: [
          { id: '1', type: 'track', entity: { track: { name: '好歌', artists: [{ name: '甲' }] } } },
          { id: '2', type: 'track', entity: null },
          { id: '3', type: 'track', entity: { track: { name: '' } } },
        ],
      },
    },
  }
  const badHtml = `<html><script>window._ROUTER_DATA = ${JSON.stringify(badPayload)};</script>${'a'.repeat(220)}</html>`
  const parsedBad = parseQishuiHtml(badHtml, '7319041478373720100')
  assert.equal(parsedBad.ok, false)
  assert.equal(parsedBad.status, 'limited')

  // 2) 以任意规模基线（42 首，非 85/99）验证正常删歌放行、异常骤减/visible 矛盾/低重合/丢 ID 拦截
  const base42 = makeTracks(42, { prefix: 'c' })
  const prevFull = { snapshotId: 'bai:baseline', observedAt: '2026-12-18T10:00:00+08:00', tracks: base42 }

  // 正常少 1 首 / 少 3 首（且 visible 同步下降）-> 允许
  const minus1 = base42.slice(1).map((t, i) => ({ ...t, pos: i + 1, songPos: i + 1 }))
  assert.equal(
    detectDegradedObservation({ tracks: minus1, resourceCounts: { songs: 41, videos: 0, visible: 41 } }, prevFull).degraded,
    false,
  )
  const minus3 = base42.slice(3).map((t, i) => ({ ...t, pos: i + 1, songPos: i + 1 }))
  assert.equal(
    detectDegradedObservation({ tracks: minus3, resourceCounts: { songs: 39, videos: 0, visible: 39 } }, prevFull).degraded,
    false,
  )

  // 异常骤减（42 -> 20）-> limited
  const plunge20 = base42.slice(0, 20)
  assert.equal(detectDegradedObservation({ tracks: plunge20 }, prevFull).degraded, true)

  // SSR 声称 visible=42 却只返回 30 首（差 >=10）-> limited
  const truncated30 = base42.slice(0, 30)
  assert.equal(
    detectDegradedObservation({ tracks: truncated30, resourceCounts: { songs: 42, videos: 0, visible: 42 } }, prevFull).degraded,
    true,
  )

  // 窗口基线 99 首、声称 visible=136：正常少 1 首（99 -> 98）必须放行，但截断到 82 首必须拦截
  const base99 = makeTracks(99, { prefix: 'w' })
  const prev99 = { snapshotId: 'bai:99', observedAt: '2026-12-18T10:00:00+08:00', tracks: base99 }
  assert.equal(
    detectDegradedObservation(
      { tracks: base99.slice(1).map((t, i) => ({ ...t, pos: i + 1, songPos: i + 1 })), resourceCounts: { songs: 136, videos: 0, visible: 136 } },
      prev99,
    ).degraded,
    false,
  )
  assert.equal(
    detectDegradedObservation({ tracks: base99.slice(0, 82), resourceCounts: { songs: 136, videos: 0, visible: 136 } }, prev99).degraded,
    true,
  )

  // 低重合度（替换成 42 首完全无关曲目）-> limited
  const alien42 = makeTracks(42, { prefix: 'alien', titlePrefix: '占位歌' })
  assert.equal(detectDegradedObservation({ tracks: alien42 }, prevFull).degraded, true)

  // 突然大面积丢失 mediaId -> limited
  const noId42 = base42.map((t) => ({ ...t, mediaId: '' }))
  assert.equal(detectDegradedObservation({ tracks: noId42 }, prevFull).degraded, true)

  // 接入 applyObservations：骤减页记为 limited，保留基线和旧快照；正常少 1 首真实出新快照
  const { indexDoc, archiveDec } = makeBaseFixture()
  const rBase = applyObservations(
    indexDoc,
    { '2026-12': archiveDec },
    {
      checked: '2026-12-18T11:00:00+08:00',
      mode: 'baseline',
      observations: [{ playlistId: 'qing', ok: true, status: 'ok', counts: { total: 42, songs: 42, videos: 0, videoPositions: [] }, tracks: base42 }],
    },
    { baseline: true, nowLimit },
  )
  const rDeg = applyObservations(
    rBase.index,
    rBase.archives,
    {
      checked: '2026-12-18T12:00:00+08:00',
      mode: 'scheduled',
      observations: [{ playlistId: 'qing', ok: true, status: 'ok', counts: { total: 20, songs: 20, videos: 0, videoPositions: [] }, tracks: plunge20 }],
    },
    { nowLimit },
  )
  assert.equal(rDeg.checkEntry.results.qing, 'limited')
  assert.equal(rDeg.createdSnapshots.length, 0)
  assert.equal(rDeg.index.playlists.qing.baselineTrackHash, rBase.index.playlists.qing.baselineTrackHash)
  assert.ok(rDeg.degradedReasons.qing)

  const rMinus1 = applyObservations(
    rDeg.index,
    rDeg.archives,
    {
      checked: '2026-12-18T13:00:00+08:00',
      mode: 'scheduled',
      observations: [
        {
          playlistId: 'qing',
          ok: true,
          status: 'ok',
          counts: { total: 41, songs: 41, videos: 0, videoPositions: [] },
          resourceCounts: { songs: 41, videos: 0, visible: 41 },
          tracks: minus1,
        },
      ],
    },
    { nowLimit },
  )
  assert.equal(rMinus1.checkEntry.results.qing, 'ok')
  assert.equal(rMinus1.createdSnapshots.length, 1)
  assert.equal(rMinus1.createdSnapshots[0].diff.badge, '本期未显示')
})

test('基线引用/哈希校验、缺失冷档硬失败、冷档不可变与时钟单调保护', async () => {
  const nowLimit = Date.parse('2026-12-18T18:00:00+08:00')
  const { indexDoc, notesDoc, archiveDec } = makeBaseFixture()
  const baseTracks = makeTracks(12, { prefix: 'm' })
  const rBase = applyObservations(
    indexDoc,
    { '2026-12': archiveDec },
    {
      checked: '2026-12-18T11:00:00+08:00',
      mode: 'baseline',
      observations: [{ playlistId: 'bai', ok: true, status: 'ok', counts: { total: 12, songs: 12, videos: 0, videoPositions: [] }, tracks: baseTracks }],
    },
    { baseline: true, nowLimit },
  )

  // 1) 缺失索引声明的基线冷档 -> 必须抛错，绝不静默重跑基线
  assert.throws(
    () =>
      applyObservations(
        rBase.index,
        {},
        {
          checked: '2026-12-18T12:00:00+08:00',
          mode: 'scheduled',
          observations: [{ playlistId: 'bai', ok: true, status: 'ok', counts: { total: 12, songs: 12, videos: 0, videoPositions: [] }, tracks: baseTracks }],
        },
        { nowLimit },
      ),
    /基线冷档缺失/,
  )

  // 2) 基线 trackHash 被篡改 -> cross-ref 与 applyObservations 双重拒绝
  const badHashIdx = structuredClone(rBase.index)
  badHashIdx.playlists.bai.baselineTrackHash = '0'.repeat(24)
  assert.throws(() => validateMusicStoreCrossRefs(badHashIdx, notesDoc, rBase.archives, nowLimit), /trackHash/)

  // 3) 冷档 counts.total 与 tracks 长度不符 -> 拒绝
  const badArchive = structuredClone(rBase.archives['2026-12'])
  const baseId = rBase.index.playlists.bai.baselineSnapshotId
  badArchive.snapshots[baseId].counts.total = 999
  assert.throws(() => validateMusicStoreCrossRefs(rBase.index, notesDoc, { '2026-12': badArchive }, nowLimit), /counts\.total/)

  // 4) 禁止覆写已有不可变冷档快照（同秒冲突或已有 key）
  const dupArch = structuredClone(rBase.archives['2026-12'])
  dupArch.snapshots['2026-12-18T12:00:00'] = structuredClone(dupArch.snapshots[baseId])
  const tracksV2 = [{ pos: 1, songPos: 1, mediaId: 'new-1', kind: 'track', title: '新歌', artist: '某人' }, ...baseTracks.map((t, i) => ({ ...t, pos: i + 2, songPos: i + 2 }))]
  assert.throws(
    () =>
      applyObservations(
        rBase.index,
        { '2026-12': dupArch },
        {
          checked: '2026-12-18T12:00:00+08:00',
          mode: 'scheduled',
          observations: [{ playlistId: 'bai', ok: true, status: 'ok', counts: { total: 13, songs: 13, videos: 0, videoPositions: [] }, tracks: tracksV2 }],
        },
        { nowLimit },
      ),
    /拒绝覆写已有不可变冷档快照/,
  )

  // 5) 时钟单调：observedAt 晚于 checked 或早于上一基线、note 时钟回退均拒绝
  assert.throws(
    () =>
      applyObservations(
        rBase.index,
        rBase.archives,
        {
          checked: '2026-12-18T12:00:00+08:00',
          observations: [{ playlistId: 'bai', observedAt: '2026-12-18T12:01:00+08:00', ok: true, status: 'ok', counts: { total: 12, songs: 12, videos: 0, videoPositions: [] }, tracks: baseTracks }],
        },
        { nowLimit },
      ),
    /观测时间晚于巡检时间/,
  )
  assert.throws(
    () =>
      applyObservations(
        rBase.index,
        rBase.archives,
        {
          checked: '2026-12-18T12:00:00+08:00',
          observations: [{ playlistId: 'bai', observedAt: '2026-12-18T10:30:00+08:00', ok: true, status: 'ok', counts: { total: 12, songs: 12, videos: 0, videoPositions: [] }, tracks: baseTracks }],
        },
        { nowLimit },
      ),
    /观测时钟回退/,
  )
  assert.throws(
    () => upsertNote(notesDoc, indexDoc, { key: 'spring', who: '白小纯', caveat: '旧时间' }, { updatedAt: '2026-12-18T09:00:00+08:00', nowLimit }),
    /解读时钟回退/,
  )

  // 6) persistResult 交叉校验失败时不写入残缺索引
  const tempRoot = mkdtempSync(join(tmpdir(), 'chunzhi-order-'))
  try {
    const tempNews = writeStoreToTempDir(tempRoot, rBase.index, notesDoc, rBase.archives)
    const beforeIdx = readFileSync(join(tempNews, 'music-index.json'), 'utf8')
    await assert.rejects(
      () =>
        persistResult(
          {
            indexPath: join(tempNews, 'music-index.json'),
            notesPath: join(tempNews, 'music-notes.json'),
            rssPath: join(tempNews, 'music.xml'),
            snapshotsDir: join(tempNews, 'music-snapshots'),
            compatPath: join(tempRoot, 'edition.json'),
          },
          { index: badHashIdx, archives: rBase.archives, updatedMonths: ['2026-12'] },
          notesDoc,
        ),
      /trackHash/,
    )
    assert.equal(readFileSync(join(tempNews, 'music-index.json'), 'utf8'), beforeIdx)
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('derive-data.mjs music 目标支持满 100 条正常滚动，拦截缩减、非尾部丢 GUID 与 pubDate 漂移', async (t) => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'chunzhi-music-roll-'))
  t.after(() => rmSync(tempRoot, { recursive: true, force: true }))
  const stamp = '2026-12-18T10:00:00+08:00'
  const { indexDoc, archiveDec } = makeBaseFixture(stamp)
  indexDoc.snapshots = [
    {
      id: '2026-05-01T12:00:00',
      playlistId: 'bai',
      who: '白小纯',
      observedAt: '2026-05-01T12:00:00+08:00',
      observedUntil: null,
      previousSnapshotId: null,
      previousAt: null,
      kind: 'opening',
      coverage: 'partial',
      snapshotFile: null,
      counts: { total: 10, songs: 10, videos: 0 },
      noteKeys: [],
      diff: null,
    },
  ]
  indexDoc.curations.featured = { all: [], bai: [], qing: [] }

  const makeNotes = (count, startIdx = 1) => ({
    schema: MUSIC_SCHEMA,
    updated: stamp,
    items: Array.from({ length: count }, (_, idx) => {
      const n = startIdx + idx
      const ms = Date.parse('2026-06-01T12:00:00+08:00') + n * 86400000
      const iso = new Date(ms + 8 * 3600000).toISOString().slice(0, 19) + '+08:00'
      return {
        key: `note-${String(n).padStart(3, '0')}`,
        who: '白小纯',
        playlistId: 'bai',
        snapshotId: null,
        date: iso.slice(0, 10),
        observedAt: iso,
        change: null,
        pagePosition: 1,
        previousPagePosition: null,
        position: null,
        also: null,
        title: `曲目 ${n}`,
        artist: '歌手',
        version: null,
        group: '测试',
        summary: `摘要 ${n}`,
        lead: `导语 ${n}`,
        reading: `正文 ${n}`,
        fact: `事实 ${n}`,
        caveat: `注记 ${n}`,
        links: [],
        related: [],
        rev: 1,
        updatedAt: stamp,
      }
    }),
  })

  const tempNews = join(tempRoot, 'news')
  mkdirSync(join(tempNews, 'music-snapshots'), { recursive: true })
  writeFileSync(join(tempNews, 'music-index.json'), JSON.stringify(indexDoc, null, 2) + '\n')
  // 1 snapshot + 99 notes = 100 items (full MUSIC_RSS_CAP)
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(makeNotes(MUSIC_RSS_CAP - 1, 1), null, 2) + '\n')
  writeFileSync(join(tempNews, 'music-snapshots', '2026-12.json'), JSON.stringify(archiveDec, null, 2) + '\n')

  const first = await deriveAll({ dir: tempNews, targets: ['music'], write: true })
  assert.ok(first.changed.includes('news/music.xml'))
  assert.ok(first.changed.includes('news/music/latest.json'))
  assert.deepEqual((await deriveAll({ dir: tempNews, targets: ['music'], write: false })).changed, [])

  // 新增 2 条更新条目 -> 尾部正常滚出最老快照与 note-001，维持 100 条上限
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(makeNotes(MUSIC_RSS_CAP + 1, 1), null, 2) + '\n')
  const rolled = await deriveAll({ dir: tempNews, targets: ['music'], write: true })
  assert.deepEqual(rolled.changed, ['news/music.xml'])
  const rolledXml = readFileSync(join(tempNews, 'music.xml'), 'utf8')
  assert.equal((rolledXml.match(/<item>/g) || []).length, MUSIC_RSS_CAP)
  assert.ok(rolledXml.includes('music:note:note-101'))
  assert.ok(!rolledXml.includes('music:note:note-001<'))

  // 回归拦截 1：修改既有条目 observedAt（pubDate 漂移）必须拒绝
  const drifted = makeNotes(MUSIC_RSS_CAP + 1, 1)
  drifted.items.find((x) => x.key === 'note-080').observedAt = '2026-12-18T08:00:00+08:00'
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(drifted, null, 2) + '\n')
  await assert.rejects(() => deriveAll({ dir: tempNews, targets: ['music'], write: false }), /pubDate 漂移/)

  // 回归拦截 2：删除中间条目导致缩减必须拒绝
  const shrunk = makeNotes(MUSIC_RSS_CAP - 3, 5)
  writeFileSync(join(tempNews, 'music-notes.json'), JSON.stringify(shrunk, null, 2) + '\n')
  await assert.rejects(() => deriveAll({ dir: tempNews, targets: ['music'], write: false }), /数量意外减少/)
})

test('端到端模拟每小时巡检：基线无假提醒 → 真实变动入 R2 → 旧仓库先同步防覆盖 → 断网保留旧快照', async (t) => {
  const r2 = createMemoryR2()
  const TOKEN = 'test-music-patrol-secret-token-2026'
  const EDGE_URL = 'https://edge.example.com'
  const env = {
    DATA_BUCKET: r2,
    CHUNZHI_PUBLISH_TOKEN: TOKEN,
    UPSTREAM_ORIGIN: 'https://upstream.invalid',
  }
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)
  const origFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input?.url || ''
    if (href.startsWith('https://upstream.invalid')) {
      return new Response('Not Found', { status: 404 })
    }
    return origFetch(input, init)
  }
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const tempA = mkdtempSync(join(tmpdir(), 'chunzhi-patrol-a-'))
  const tempB = mkdtempSync(join(tmpdir(), 'chunzhi-patrol-b-'))
  t.after(() => {
    rmSync(tempA, { recursive: true, force: true })
    rmSync(tempB, { recursive: true, force: true })
  })

  // 初始仓库状态：两个歌单均尚未建全量基线
  const { indexDoc, notesDoc, archiveDec } = makeBaseFixture('2026-12-18T01:11:38+08:00')
  const newsA = writeStoreToTempDir(tempA, indexDoc, notesDoc, { '2026-12': archiveDec })
  // 模拟下一小时运行时的“旧仓库 checkout”副本（不包含第 0/1 轮 R2 写入的新快照）
  const newsStale = writeStoreToTempDir(tempB, indexDoc, notesDoc, { '2026-12': archiveDec })

  const baiV1 = makeTracks(28, { prefix: 'pb' })
  const qingV1 = makeTracks(25, { prefix: 'pq' })
  let currentBai = baiV1
  let currentQing = qingV1
  let failQishui = false

  const mockQishuiFetch = async (url) => {
    if (failQishui) return new Response('Service Unavailable', { status: 503 })
    if (String(url).includes('7319041478373720100')) {
      return new Response(makeQishuiHtml('7319041478373720100', currentBai), { status: 200 })
    }
    if (String(url).includes('7456121387603771401')) {
      return new Response(makeQishuiHtml('7456121387603771401', currentQing), { status: 200 })
    }
    return new Response('Not Found', { status: 404 })
  }

  // Round 0: 冷启动 R2（404）-> syncRemoteStore 沿用本地；scheduled fetch 静默补齐基线，零假提醒，零新 RSS 项
  const syncCold = await syncRemoteStore({ newsDir: newsA, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(syncCold.ok, true)
  assert.equal(syncCold.action, 'local-kept')

  const rssBefore = readFileSync(join(newsA, 'music.xml'), 'utf8')
  const r0 = await runCli(['fetch', '--mode', 'scheduled', '--write', '--json'], { newsDir: newsA, request: mockQishuiFetch })
  assert.deepEqual(r0.changedPlaylists, [], '定时巡检首次自动建基线绝不触发假变动提醒')
  assert.equal(r0.createdSnapshots.length, 0)
  assert.equal(readFileSync(join(newsA, 'music.xml'), 'utf8'), rssBefore)

  // 发布 Round 0 到 R2：验证先发月档再发索引与 music.xml
  const plan0 = await buildPublishPlan({ dir: newsA, files: ['music-index.json', 'music-notes.json'], derive: true })
  assert.ok(plan0.findIndex((x) => x.name === 'music-snapshots/2026-12.json') < plan0.findIndex((x) => x.name === 'music-index.json'))
  const pub0 = await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: plan0, request: workerFetch })
  assert.equal(pub0.ok, true)
  assert.equal(pub0.uploadedCount, plan0.length)
  for (const name of ['music-snapshots/2026-12.json', 'music-index.json', 'music-notes.json', 'music.xml', 'music/latest.json'])
    assert.ok(pub0.uploaded.some(item => item.name === name), name)

  // Round 1: 白小纯歌单顶部新增 1 首歌 -> 定时巡检产出新快照、更新月档与 music.xml 并入 R2
  await new Promise((r) => setTimeout(r, 1100))
  currentBai = [
    { pos: 1, songPos: 1, mediaId: 'pb-new-1', kind: 'track', title: '春风十里', artist: '鹿先森' },
    ...baiV1.map((x, i) => ({ ...x, pos: i + 2, songPos: i + 2 })),
  ]
  const r1 = await runCli(['fetch', '--mode', 'scheduled', '--write', '--json'], { newsDir: newsA, request: mockQishuiFetch })
  assert.deepEqual(r1.changedPlaylists, ['bai'])
  assert.equal(r1.createdSnapshots.length, 1)
  const newSnapId = r1.createdSnapshots[0].id
  assert.equal((await validateStore(newsA)).rssSynced, true)

  const plan1 = await buildPublishPlan({ dir: newsA, files: ['music-index.json', 'music-notes.json'], derive: true })
  const pub1 = await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: plan1, request: workerFetch })
  assert.equal(pub1.ok, true)
  // Only changed artifacts can be published. Old versions and notes must remain byte-identical.
  const before = new Map(plan0.map(item => [item.name, item.sha256]))
  const changedNames = plan1.filter(item => before.get(item.name) !== item.sha256).map(item => item.name)
  assert.deepEqual(pub1.uploaded.map(item => item.name).sort(), changedNames.sort())
  assert.equal(pub1.skippedCount, plan1.length - changedNames.length)
  assert.ok(!changedNames.includes('music-notes.json'))
  assert.ok(changedNames.includes('music/latest.json'))
  assert.ok(changedNames.some(name => name.startsWith('music/snapshots/bai/')))
  assert.ok(changedNames.some(name => name.startsWith('music/diffs/')))
  assert.ok(changedNames.every(name => !name.startsWith('music/snapshots/') || !before.has(name)))

  const liveRssRes = await workerFetch(`${EDGE_URL}/news/music.xml`)
  const liveRss = await liveRssRes.text()
  assert.ok(liveRss.includes(`music:snap:${newSnapId}`))
  assert.ok(liveRss.includes(`/music/?snapshot=${encodeURIComponent(newSnapId)}`))

  // Round 2: 下一小时从旧 Git 仓库（newsStale）启动 -> 先 syncRemoteStore 拉回 R2 最新索引与月档，绝不覆盖 R2！
  const syncRes = await syncRemoteStore({ newsDir: newsStale, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(syncRes.ok, true)
  assert.equal(syncRes.action, 'synced')
  assert.ok(syncRes.syncedArchives.includes('music-snapshots/2026-12.json'))
  const syncedIndex = JSON.parse(readFileSync(join(newsStale, 'music-index.json'), 'utf8'))
  assert.ok(syncedIndex.snapshots.some((s) => s.id === newSnapId), '旧仓库必须同步到 R2 新快照')

  // 在同步后的目录跑一轮无变化巡检：不得产生假变动，music.xml 保持字节一致，R2 保留新快照
  await new Promise((r) => setTimeout(r, 1100))
  const r2Run = await runCli(['fetch', '--mode', 'scheduled', '--write', '--json'], { newsDir: newsStale, request: mockQishuiFetch })
  assert.deepEqual(r2Run.changedPlaylists, [])
  assert.equal(r2Run.checkEntry.results.bai, 'unchanged')
  assert.equal(r2Run.checkEntry.results.qing, 'unchanged')
  const plan2 = await buildPublishPlan({ dir: newsStale, files: ['music-index.json', 'music-notes.json'], derive: true })
  const pub2 = await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: plan2, request: workerFetch })
  // 月档、notes、music.xml 全部 SHA-256 命中跳过，只刷新 music-index.json 心跳
  assert.equal(pub2.uploadedCount, 1)
  assert.equal(pub2.uploaded[0].name, 'music-index.json')

  // Round 3: 远端 Edge 网络异常 -> syncRemoteStore 返回 ok:false 且原样保留本地快照；汽水 503 -> 保留既有快照与基线
  const beforeIdxText = readFileSync(join(newsStale, 'music-index.json'), 'utf8')
  const beforeRssText = readFileSync(join(newsStale, 'music.xml'), 'utf8')
  const failSync = await syncRemoteStore({
    newsDir: newsStale,
    edgeUrl: EDGE_URL,
    request: async () => new Response('Bad Gateway', { status: 502 }),
  })
  assert.equal(failSync.ok, false)
  assert.equal(readFileSync(join(newsStale, 'music-index.json'), 'utf8'), beforeIdxText)
  assert.equal(readFileSync(join(newsStale, 'music.xml'), 'utf8'), beforeRssText)

  // 缺依赖月档时同样严格失败且不污染本地
  const missingArchFetch = async (url, init) => {
    if (String(url).includes('music-snapshots/2026-12.json')) return new Response('Not Found', { status: 404 })
    return workerFetch(url, init)
  }
  const staleTempC = mkdtempSync(join(tmpdir(), 'chunzhi-patrol-c-'))
  t.after(() => rmSync(staleTempC, { recursive: true, force: true }))
  const newsC = writeStoreToTempDir(staleTempC, indexDoc, notesDoc, { '2026-12': archiveDec })
  const missingSync = await syncRemoteStore({ newsDir: newsC, edgeUrl: EDGE_URL, request: missingArchFetch })
  assert.equal(missingSync.ok, false)
  assert.match(missingSync.reason, /依赖月档/)
  assert.equal(JSON.parse(readFileSync(join(newsC, 'music-index.json'), 'utf8')).snapshots.length, indexDoc.snapshots.length)

  // 汽水上游 503 -> 记 error，保留上一有效快照、基线哈希与 music.xml
  failQishui = true
  await new Promise((r) => setTimeout(r, 1100))
  const rErr = await runCli(['fetch', '--mode', 'scheduled', '--write', '--json'], { newsDir: newsStale, request: mockQishuiFetch })
  assert.equal(rErr.checkEntry.results.bai, 'error')
  assert.equal(rErr.checkEntry.results.qing, 'error')
  assert.deepEqual(rErr.changedPlaylists, [])
  assert.ok(rErr.index.snapshots.some((s) => s.id === newSnapId))
  assert.equal(readFileSync(join(newsStale, 'music.xml'), 'utf8'), beforeRssText)
})

test('syncRemoteStore 绝不因远端索引旧而跳过解读，严格拦截时钟分叉、历史快照丢失、rev 回退与冷档冲突', async (t) => {
  const r2 = createMemoryR2()
  const TOKEN = 'test-sync-conflict-secret-token-2026'
  const EDGE_URL = 'https://edge.example.com'
  const env = {
    DATA_BUCKET: r2,
    CHUNZHI_PUBLISH_TOKEN: TOKEN,
    UPSTREAM_ORIGIN: 'https://upstream.invalid',
  }
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)
  const origFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input?.url || ''
    if (href.startsWith('https://upstream.invalid')) return new Response('Not Found', { status: 404 })
    return origFetch(input, init)
  }
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const nowLimit = Date.parse('2026-12-18T13:00:00+08:00')
  const { indexDoc: baseIdx, notesDoc: baseNotes, archiveDec: baseArch } = makeBaseFixture('2026-12-18T08:00:00+08:00')
  const tracksV1 = makeTracks(25, { prefix: 'sc' })
  const rBase = applyObservations(
    baseIdx,
    { '2026-12': baseArch },
    {
      checked: '2026-12-18T08:30:00+08:00',
      mode: 'baseline',
      observations: [{ playlistId: 'bai', ok: true, status: 'ok', counts: { total: 25, songs: 25, videos: 0, videoPositions: [] }, tracks: tracksV1 }],
    },
    { baseline: true, nowLimit },
  )

  const seedR2 = async (idx, notes, archives) => {
    r2.store.clear()
    const seedRoot = mkdtempSync(join(tmpdir(), 'chunzhi-seed-'))
    try {
      const seedNews = writeStoreToTempDir(seedRoot, idx, notes, archives)
      const plan = await buildPublishPlan({ dir: seedNews, files: ['music-index.json', 'music-notes.json'], derive: true })
      await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: plan, force: true, request: workerFetch })
    } finally {
      rmSync(seedRoot, { recursive: true, force: true })
    }
  }

  // 场景 1: 远端索引旧于本地，但远端 music-notes.json 修订更新（rev 1 -> 2） -> 绝不跳过文章，保留本地较新索引并同步远端新文章
  const revisedRemoteNotes = upsertNote(
    baseNotes,
    null,
    { key: 'spring', who: '白小纯', caveat: 'R2 刚修订的较新注记。' },
    { updatedAt: '2026-12-18T09:30:00+08:00', nowLimit },
  ).notes
  await seedR2(rBase.index, revisedRemoteNotes, rBase.archives)

  const tracksV2 = [
    { pos: 1, songPos: 1, mediaId: 'sc-new', kind: 'track', title: '本地新增曲', artist: '歌手A' },
    ...tracksV1.map((x, i) => ({ ...x, pos: i + 2, songPos: i + 2 })),
  ]
  const localNewer = applyObservations(
    rBase.index,
    rBase.archives,
    {
      checked: '2026-12-18T10:00:00+08:00',
      mode: 'manual',
      observations: [{ playlistId: 'bai', ok: true, status: 'ok', counts: { total: 26, songs: 26, videos: 0, videoPositions: [] }, tracks: tracksV2 }],
    },
    { nowLimit },
  )

  const dir1 = mkdtempSync(join(tmpdir(), 'chunzhi-sync-1-'))
  t.after(() => rmSync(dir1, { recursive: true, force: true }))
  const news1 = writeStoreToTempDir(dir1, localNewer.index, baseNotes, localNewer.archives)
  const res1 = await syncRemoteStore({ newsDir: news1, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(res1.ok, true)
  assert.equal(res1.action, 'synced')
  assert.equal(res1.indexSynced, false, '本地较新索引应保留')
  assert.equal(res1.notesSynced, true, '远端较新解读必须同步，不得因远端索引旧而跳过')
  const mergedNotes1 = JSON.parse(readFileSync(join(news1, 'music-notes.json'), 'utf8'))
  assert.equal(mergedNotes1.items.find((x) => x.key === 'spring').rev, 2)
  assert.ok(readFileSync(join(news1, 'music.xml'), 'utf8').includes('R2 刚修订的较新注记。'))
  assert.equal(res1.remoteLocks['music-notes.json'].layer, 'r2')
  assert.ok(res1.remoteLocks['music-index.json'].etag.startsWith('"'))

  // 场景 2: 时钟分叉 — 远端 checked 较新（11:00）但 updated 落后（08:30 < 本地 10:00） -> 安全冲突失败，不覆盖本地新基线/快照
  const remoteHeartbeatOlderUpdated = applyObservations(
    rBase.index,
    rBase.archives,
    {
      checked: '2026-12-18T11:00:00+08:00',
      mode: 'scheduled',
      observations: [{ playlistId: 'bai', ok: true, status: 'ok', counts: { total: 25, songs: 25, videos: 0, videoPositions: [] }, tracks: tracksV1 }],
    },
    { nowLimit },
  )
  assert.equal(remoteHeartbeatOlderUpdated.index.checked, '2026-12-18T11:00:00+08:00')
  assert.equal(remoteHeartbeatOlderUpdated.index.updated, '2026-12-18T08:30:00+08:00')
  await seedR2(remoteHeartbeatOlderUpdated.index, baseNotes, remoteHeartbeatOlderUpdated.archives)

  const dir2 = mkdtempSync(join(tmpdir(), 'chunzhi-sync-2-'))
  t.after(() => rmSync(dir2, { recursive: true, force: true }))
  const news2 = writeStoreToTempDir(dir2, localNewer.index, baseNotes, localNewer.archives)
  const beforeIdx2 = readFileSync(join(news2, 'music-index.json'), 'utf8')
  const res2 = await syncRemoteStore({ newsDir: news2, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(res2.ok, false)
  assert.equal(res2.action, 'conflict')
  assert.match(res2.reason, /updated.*落后|分叉/)
  assert.equal(readFileSync(join(news2, 'music-index.json'), 'utf8'), beforeIdx2)

  // 场景 3: 对称分叉 — 本地 checked 较新但 updated 落后于远端 -> 安全冲突失败
  await seedR2(localNewer.index, baseNotes, localNewer.archives)
  const dir3 = mkdtempSync(join(tmpdir(), 'chunzhi-sync-3-'))
  t.after(() => rmSync(dir3, { recursive: true, force: true }))
  const news3 = writeStoreToTempDir(dir3, remoteHeartbeatOlderUpdated.index, baseNotes, remoteHeartbeatOlderUpdated.archives)
  const res3 = await syncRemoteStore({ newsDir: news3, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(res3.ok, false)
  assert.equal(res3.action, 'conflict')
  assert.match(res3.reason, /updated.*落后|分叉/)

  // 场景 4: 远端时间戳更新但抹去了本地已有历史快照 -> 安全冲突失败
  const remoteDroppedSnap = structuredClone(localNewer.index)
  remoteDroppedSnap.checked = '2026-12-18T11:30:00+08:00'
  remoteDroppedSnap.updated = '2026-12-18T11:30:00+08:00'
  // 有解读引用的快照在发布前就应被拦截；无解读引用的历史丢失仍须在同步时拦截。
  const dangling = structuredClone(remoteDroppedSnap)
  dangling.snapshots = dangling.snapshots.filter((s) => s.id !== '2026-12-14T10:17:24')
  await assert.rejects(seedR2(dangling, baseNotes, localNewer.archives), /解读\(spring\).*快照不存在/)
  remoteDroppedSnap.snapshots = remoteDroppedSnap.snapshots.filter((s) => s.id !== localNewer.createdSnapshots[0].id)
  await seedR2(remoteDroppedSnap, baseNotes, localNewer.archives)
  const dir4 = mkdtempSync(join(tmpdir(), 'chunzhi-sync-4-'))
  t.after(() => rmSync(dir4, { recursive: true, force: true }))
  const news4 = writeStoreToTempDir(dir4, localNewer.index, baseNotes, localNewer.archives)
  const res4 = await syncRemoteStore({ newsDir: news4, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(res4.ok, false)
  assert.equal(res4.action, 'conflict')
  assert.match(res4.reason, /缺少既有历史快照/)

  // 场景 5: 远端解读 updated 更新但既有解读 rev 回退 -> 安全冲突失败
  const localRev3Notes = upsertNote(
    revisedRemoteNotes,
    null,
    { key: 'spring', who: '白小纯', caveat: '本地 rev=3 版本。' },
    { updatedAt: '2026-12-18T10:10:00+08:00', nowLimit },
  ).notes
  const regressedRemoteNotes = structuredClone(baseNotes)
  regressedRemoteNotes.updated = '2026-12-18T11:10:00+08:00'
  await seedR2(localNewer.index, regressedRemoteNotes, localNewer.archives)
  const dir5 = mkdtempSync(join(tmpdir(), 'chunzhi-sync-5-'))
  t.after(() => rmSync(dir5, { recursive: true, force: true }))
  const news5 = writeStoreToTempDir(dir5, localNewer.index, localRev3Notes, localNewer.archives)
  const beforeNotes5 = readFileSync(join(news5, 'music-notes.json'), 'utf8')
  const res5 = await syncRemoteStore({ newsDir: news5, edgeUrl: EDGE_URL, request: workerFetch })
  assert.equal(res5.ok, false)
  assert.equal(res5.action, 'conflict')
  assert.match(res5.reason, /rev 回退/)
  assert.equal(readFileSync(join(news5, 'music-notes.json'), 'utf8'), beforeNotes5)
})

test('读到发布全程绑定 R2 ETag 并发锁，并发写入拦截且临时目录隔离确保发布失败不污染主目录', async (t) => {
  const r2 = createMemoryR2()
  const TOKEN = 'test-etag-lock-secret-token-202600'
  const EDGE_URL = 'https://edge.example.com'
  const env = {
    DATA_BUCKET: r2,
    CHUNZHI_PUBLISH_TOKEN: TOKEN,
    UPSTREAM_ORIGIN: 'https://upstream.invalid',
  }
  const workerFetch = (url, init) => worker.fetch(new Request(url, init), env)
  const origFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const href = typeof input === 'string' ? input : input?.url || ''
    if (href.startsWith('https://upstream.invalid')) return new Response('Not Found', { status: 404 })
    return origFetch(input, init)
  }
  t.after(() => {
    globalThis.fetch = origFetch
  })

  const nowLimit = Date.parse('2026-12-18T22:00:00+08:00')
  const { indexDoc, notesDoc, archiveDec } = makeBaseFixture('2026-12-18T01:11:38+08:00')
  const tracksV1 = makeTracks(24, { prefix: 'lk' })
  const rBase = applyObservations(
    indexDoc,
    { '2026-12': archiveDec },
    {
      checked: '2026-12-18T10:00:00+08:00',
      mode: 'baseline',
      observations: [
        { playlistId: 'bai', ok: true, status: 'ok', counts: { total: 24, songs: 24, videos: 0, videoPositions: [] }, tracks: tracksV1 },
        { playlistId: 'qing', ok: true, status: 'ok', counts: { total: 24, songs: 24, videos: 0, videoPositions: [] }, tracks: tracksV1 },
      ],
    },
    { baseline: true, nowLimit },
  )

  const mainRoot = mkdtempSync(join(tmpdir(), 'chunzhi-main-'))
  const stageRoot = mkdtempSync(join(tmpdir(), 'chunzhi-stage-'))
  t.after(() => {
    rmSync(mainRoot, { recursive: true, force: true })
    rmSync(stageRoot, { recursive: true, force: true })
  })
  const mainNews = writeStoreToTempDir(mainRoot, rBase.index, notesDoc, rBase.archives)
  const initPlan = await buildPublishPlan({ dir: mainNews, files: ['music-index.json', 'music-notes.json'], derive: true })
  await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: initPlan, request: workerFetch })

  // Step 1: sync-remote --lock-out 记录读时 R2 ETag 版本锁
  const lockFile = join(stageRoot, 'locks.json')
  await runCli(['sync-remote', '--dir', mainNews, '--url', EDGE_URL, '--lock-out', lockFile, '--strict'], { request: workerFetch })
  const savedLocks = JSON.parse(readFileSync(lockFile, 'utf8'))
  assert.equal(savedLocks.locks['music-index.json'].layer, 'r2')
  assert.equal(savedLocks.locks['music-notes.json'].layer, 'r2')
  assert.equal(savedLocks.locks['music-snapshots/2026-12.json'].layer, 'r2')
  assert.equal(savedLocks.locks['music.xml'].layer, 'r2')

  // Step 2: 模拟工作流在独立临时目录 STAGE_DIR 执行 fetch --dir + validate --dir
  const stageNews = writeStoreToTempDir(stageRoot, rBase.index, notesDoc, rBase.archives)
  const tracksV2 = [
    { pos: 1, songPos: 1, mediaId: 'lk-new', kind: 'track', title: '待发布新歌', artist: '歌手B' },
    ...tracksV1.map((x, i) => ({ ...x, pos: i + 2, songPos: i + 2 })),
  ]
  const mockQishui = async (url) => {
    if (String(url).includes('7319041478373720100')) return new Response(makeQishuiHtml('7319041478373720100', tracksV2), { status: 200 })
    return new Response(makeQishuiHtml('7456121387603771401', tracksV1), { status: 200 })
  }
  const mainIdxBefore = readFileSync(join(mainNews, 'music-index.json'), 'utf8')
  const mainRssBefore = readFileSync(join(mainNews, 'music.xml'), 'utf8')

  const stagedFetch = await runCli(['fetch', '--dir', stageNews, '--mode', 'scheduled', '--write', '--json'], { request: mockQishui })
  assert.deepEqual(stagedFetch.changedPlaylists, ['bai'])
  assert.equal((await runCli(['validate', '--dir', stageNews, '--no-compat'])).ok, true)

  // Step 3A: 在读取与发布之间模拟 R2 被并发写入新的 music-notes.json -> publishToEdge 必须凭锁拦截并保持主目录原样
  const concurrentNotes = upsertNote(
    notesDoc,
    null,
    { key: 'spring', who: '白小纯', caveat: '读写窗口内并发写入的编辑版注记。' },
    { updatedAt: '2026-12-18T11:15:00+08:00', nowLimit },
  ).notes
  const concRoot = mkdtempSync(join(tmpdir(), 'chunzhi-conc-'))
  t.after(() => rmSync(concRoot, { recursive: true, force: true }))
  const concNews = writeStoreToTempDir(concRoot, rBase.index, concurrentNotes, rBase.archives)
  const concPlan = await buildPublishPlan({ dir: concNews, files: ['music-notes.json'], derive: true })
  await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: concPlan, request: workerFetch })

  const stagePlan = await buildPublishPlan({ dir: stageNews, files: ['music-index.json', 'music-notes.json'], derive: true })
  await assert.rejects(
    () => publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: stagePlan, expectedLocks: savedLocks, request: workerFetch }),
    /R2 并发版本冲突/,
  )
  // 确认发布失败后：主目录未被污染（后续 dispatch 绝不会发出未发布的新期或死链），且 R2 仍保留并发编辑的新文章
  assert.equal(readFileSync(join(mainNews, 'music-index.json'), 'utf8'), mainIdxBefore)
  assert.equal(readFileSync(join(mainNews, 'music.xml'), 'utf8'), mainRssBefore)
  const r2NotesAfter = JSON.parse(await (await workerFetch(`${EDGE_URL}/news/music-notes.json`)).text())
  assert.equal(r2NotesAfter.items.find((x) => x.key === 'spring').rev, 2)

  // Step 3B: 在 HEAD 与 POST 毫秒级窗口内发生并发写入 -> Worker Phase 2 凭固定 If-Match 拒绝 HTTP 412
  await runCli(['sync-remote', '--dir', mainNews, '--url', EDGE_URL, '--lock-out', lockFile, '--strict'], { request: workerFetch })
  const freshLocks = JSON.parse(readFileSync(lockFile, 'utf8'))
  const freshStage = writeStoreToTempDir(
    stageRoot,
    JSON.parse(readFileSync(join(mainNews, 'music-index.json'), 'utf8')),
    JSON.parse(readFileSync(join(mainNews, 'music-notes.json'), 'utf8')),
    { '2026-12': JSON.parse(readFileSync(join(mainNews, 'music-snapshots', '2026-12.json'), 'utf8')) },
  )
  await new Promise((r) => setTimeout(r, 1100))
  await runCli(['fetch', '--dir', freshStage, '--mode', 'scheduled', '--write', '--json'], { request: mockQishui })
  const racePlan = await buildPublishPlan({ dir: freshStage, files: ['music-index.json', 'music-notes.json'], derive: true })

  let injectedRace = false
  const racingFetch = async (url, init) => {
    if (!injectedRace && init?.method === 'POST' && String(url).includes('/_edge/publish')) {
      injectedRace = true
      // Compete through the real publisher: writing a legacy bare key cannot change a manifest release.
      const competingIndex = { ...rBase.index, checked: '2026-12-18T11:20:00+08:00' }
      const competingNews = writeStoreToTempDir(concRoot, competingIndex, concurrentNotes, rBase.archives)
      const competingPlan = await buildPublishPlan({ dir: competingNews, files: ['music-index.json', 'music-notes.json'] })
      await publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: competingPlan, request: workerFetch })
    }
    return workerFetch(url, init)
  }
  await assert.rejects(
    () => publishToEdge({ edgeUrl: EDGE_URL, token: TOKEN, items: racePlan, expectedLocks: freshLocks, request: racingFetch }),
    /HTTP 412.*(?:ETag|版本|并发|冲突)/,
  )
  assert.equal(injectedRace, true)
  assert.equal((await (await workerFetch(`${EDGE_URL}/news/music-index.json`)).json()).checked, '2026-12-18T11:20:00+08:00')
  assert.equal(readFileSync(join(mainNews, 'music-index.json'), 'utf8'), mainIdxBefore)
})

test('入口页、文档与采集/雷达工作流巡检开关/隔离/安全边界静态契约', () => {
  const collectWf = readFileSync(join(REPO_ROOT, '.github/workflows/chunzhi-collect.yml'), 'utf8')
  const radarWf = readFileSync(join(REPO_ROOT, '.github/workflows/chunzhi-radar.yml'), 'utf8')
  const musicJob = readFileSync(join(REPO_ROOT, 'scripts/jobs/collect-music.mjs'), 'utf8')
  const weiboJob = readFileSync(join(REPO_ROOT, 'scripts/jobs/collect-weibo.mjs'), 'utf8')

  for (const wf of [collectWf, radarWf]) {
    assert.match(wf, /permissions:\s*\n\s*contents:\s*read/)
    assert.doesNotMatch(wf, /contents:\s*write/)
    assert.doesNotMatch(wf, /git\s+(commit|push)/)
    assert.doesNotMatch(wf, /sparse-checkout:\s*news\b/)
    assert.doesNotMatch(wf, /echo[^\n]*\$\{?CHUNZHI_PUBLISH_TOKEN/)
    assert.doesNotMatch(wf, /echo[^\n]*\$\{?CHUNZHI_FEISHU_SECRET/)
  }

  // 歌单采集与推送已解耦：默认关闭、独立 job、Pages 权限最小化仅给 project-pages 调用方
  assert.match(collectWf, /music_check:[\s\S]*?default:\s*false/)
  assert.match(collectWf, /CHUNZHI_MUSIC_WATCH/)
  assert.match(collectWf, /node scripts\/jobs\/collect-music\.mjs/)
  assert.match(collectWf, /node scripts\/jobs\/collect-weibo\.mjs/)
  assert.match(collectWf, /uses:\s*\.\/\.github\/workflows\/chunzhi-pages\.yml/)
  assert.match(collectWf, /vars\.CHUNZHI_PAGES_ACTIONS == '1'/)
  assert.match(collectWf, /uses:\s*\.\/\.github\/workflows\/chunzhi-radar\.yml/)
  assert.doesNotMatch(radarWf, /music-cli\.mjs\s+fetch|weibo-snapshot\.mjs|publish-edge\.mjs/)
  assert.match(radarWf, /node scripts\/jobs\/run-radar\.mjs/)
  assert.match(radarWf, /chunzhi-radar-state-/)

  // 编排器核心安全边界：strict sync-remote + lock-out + preview/无 Edge 降级 dry-run + 临时目录隔离 + 仅发布成功后才回写
  assert.match(musicJob, /'sync-remote',\s*'--dir',\s*stageDir,\s*'--url',\s*edgeUrl,\s*'--lock-out',\s*lockFile,\s*'--strict'/)
  assert.match(musicJob, /mode === 'preview'[\s\S]*?'--dry-run'/)
  assert.match(musicJob, /未配置 CHUNZHI_EDGE_URL 或 CHUNZHI_PUBLISH_TOKEN/)
  assert.match(musicJob, /mkdtemp\(/)
  assert.match(musicJob, /finally\s*\{\s*\n\s*await rm\(workRoot,\s*\{\s*recursive:\s*true,\s*force:\s*true\s*\}\)/)
  assert.match(musicJob, /'fetch',\s*'--dir',\s*stageDir,\s*'--mode',\s*'scheduled',\s*'--write'/)
  assert.match(musicJob, /'validate',\s*'--dir',\s*stageDir,\s*'--no-compat'/)
  assert.match(musicJob, /PUBLISH_EDGE,\s*'--dir',\s*stageDir,\s*'--lock-file',\s*lockFile,\s*'music-index\.json',\s*'music-notes\.json'/)
  const pubIdx = musicJob.indexOf("PUBLISH_EDGE, '--dir', stageDir, '--lock-file', lockFile")
  const promoteIdx = musicJob.indexOf('await promoteMusicStore(stageDir, newsDir)')
  assert.ok(pubIdx > 0 && promoteIdx > pubIdx, '仅在 Edge 发布成功后才能回写音乐数据到主目录')
  // 手动 preview 不发布微博数据
  assert.match(weiboJob, /isPreview \|\| !rawEdgeUrl \|\| !publishToken/)
  assert.ok(weiboJob.indexOf('isPreview || !rawEdgeUrl || !publishToken') < weiboJob.indexOf("PUBLISH_EDGE, '--dir', stageDir"))

  const rootHtml = readFileSync(join(REPO_ROOT, 'index.html'), 'utf8')
  assert.match(rootHtml, /<link\s+rel="alternate"\s+type="application\/rss\+xml"\s+title="春至 · 纯稚听歌记"\s+href="music\.xml"\s*\/>/)

  const agentHtml = readFileSync(join(REPO_ROOT, 'agent/index.html'), 'utf8')
  assert.match(agentHtml, /<link\s+rel="alternate"\s+type="application\/rss\+xml"\s+title="春至 · 纯稚听歌记"\s+href="\.\.\/news\/music\.xml"\s*\/>/)
  assert.match(agentHtml, /id="musicRss"[^>]*href="\.\.\/news\/music\.xml"/)
  assert.match(agentHtml, /data-copy="musicRss"/)

  const llms = readFileSync(join(REPO_ROOT, 'news/llms.txt'), 'utf8')
  assert.match(llms, /news\/music\.xml/)
  assert.match(llms, /music\/\?snapshot=/)
  assert.match(llms, /music\/\?note=/)

  const editor = readFileSync(join(REPO_ROOT, 'news/EDITOR.md'), 'utf8')
  assert.match(editor, /CHUNZHI_MUSIC_WATCH/)
  assert.match(editor, /sync-remote/)
  assert.match(editor, /music\.xml/)
})

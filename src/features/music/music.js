import { catalogFor, catalogRows } from './catalog.js'
import {
  BAI,
  QING,
  EVENING,
  changeNames,
  playlistOwner,
  roundsFromIndex,
  roundTitle,
  roundHighlights,
  versionOf,
  requestMusicSnapshot,
} from '../../../news/playlist.js'
import * as runtime from '../../../news/music-react.js'
import {
  GUEST,
  isGuest,
  qingEntry,
  ownerOf,
  summaryOf,
  loadMusicBundle,
  isEveningAddition,
  eveningNotes,
  openingCountsFor,
  eveningPositionsFor,
  byObservation,
  pagePositionFor,
} from '../../../news/music-data.js'
import { musicNoteUrl } from '../../../news/music-sub.js'
export { musicEntries } from '../../../news/music-data.js'

const MUSIC_URL = 'https://ppdbxdawj.github.io/chunzhi/music/'
const DEFAULT_QING_URL = 'https://www.qishui.com/share/playlist?playlist_id=7456121387603771401'
const DEFAULT_BAI_URL = 'https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100'
const COAST_SM = new URL('./listening-coast-sm.webp', import.meta.url).href
const COAST_MD = new URL('./listening-coast-preview.webp', import.meta.url).href
const COAST_FULL = new URL('./listening-coast.webp', import.meta.url).href
const COAST_ALT = '海边，白衣 1 号和青衣 8 号并肩坐在海堤上，背影朝着蔚蓝海面，共戴一副白色有线耳机听歌，天空有海鸥与白云。'
const mounts = new WeakMap()

/** `initial` is a legacy path without '#'. Only the first render consumes it. */
export async function mountMusic(
  host,
  initial = 'playlist',
  onUpdate,
  { index, notes, requestIndex, requestNotes } = {},
) {
  const bundle = await loadMusicBundle({ index, notes })
  mounts.get(host)?.()
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
  const style = document.createElement('link')
  style.rel = 'stylesheet'
  style.href = new URL('./music.css', import.meta.url).href
  const container = document.createElement('div')
  container.className = 'music'
  shadow.replaceChildren(style, container)

  // Inherit the site's cloud palette; mirror the settings for browsers without :host-context.
  function settings() {
    container.dataset.theme = document.documentElement.dataset.theme || 'day'
    container.dataset.size = document.documentElement.dataset.size || 'normal'
  }
  settings()
  const observer = new MutationObserver(settings)
  observer.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-size'] })
  const Music = createApp(shadow, runtime)
  const root = runtime.createRoot(container)
  let lastContent, lastDay
  const render = nextBundle => {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
    // Same observation time can still carry corrected copy. Compare index + notes.
    const content = JSON.stringify(nextBundle)
    if (content !== lastContent || today !== lastDay) {
      root.render(runtime.jsx(Music, { index: nextBundle.index, allNotes: nextBundle.notes, initial, today }))
      lastContent = content
      lastDay = today
    }
    onUpdate?.(nextBundle.index, nextBundle.notes)
  }
  let checked = Date.now()
  let refreshing = false
  async function refresh() {
    if (!host.isConnected) return dispose()
    if (document.hidden || host.hidden || refreshing || Date.now() - checked < 60000) return
    refreshing = true
    try {
      const updated = await loadMusicBundle({
        index: requestIndex?.(),
        notes: requestNotes?.(),
      })
      if (mounts.get(host) === dispose) render(updated)
    } catch {
      // Keep the last successful snapshot and all local reader state until the next refresh.
    } finally {
      checked = Date.now()
      refreshing = false
    }
  }
  const interval = setInterval(refresh, 300000)
  document.addEventListener('visibilitychange', refresh)
  shadow.addEventListener('music-tab', refresh)
  function dispose() {
    if (mounts.get(host) !== dispose) return
    mounts.delete(host)
    clearInterval(interval)
    document.removeEventListener('visibilitychange', refresh)
    shadow.removeEventListener('music-tab', refresh)
    observer.disconnect()
    root.unmount()
    shadow.replaceChildren()
  }
  mounts.set(host, dispose)
  runtime.flushSync(() => render(bundle))
  return dispose
}

const formatCounts = (e2) => [e2.songCount + e2.videoCount + ` 行`, e2.songCount + ` 首歌曲`, e2.videoCount + ` 条视频`].join(` · `);
function positionChange({ previousPagePosition, pagePosition }) {
  if (pagePosition && previousPagePosition === pagePosition) return '#' + pagePosition + ' · 位置不变'
  return pagePosition ? `#${previousPagePosition} → #${pagePosition}` : `原 #${previousPagePosition} · 本期未显示`
}

function formatPosition(song) {
  if (song.previousPagePosition) return '歌单 ' + positionChange(song)
  return [song.pagePosition && `歌单 #${song.pagePosition}`, song.position && `第 ${song.position} 首歌`].filter(Boolean).join(' · ')
}

function parsePosition(e2) {
  var t2, n2;
  let r2 = e2.normalize(`NFKC`).replace(/\s+/g, ``).match(/^(原页|歌曲|纯歌曲)?(?:第|#)?(\d+)(项|首歌?|位|行)?$/);
  return r2 ? {
    field: (t2 = r2[1]) != null && t2.includes(`歌曲`) || (n2 = r2[3]) != null && n2.startsWith(`首`) ? `position` : `pagePosition`,
    value: Number(r2[2])
  } : null;
}

var searchTip = `搜「26」看第 26 行，搜「26首」只数歌。`;

function noResults(e2, t2, openingCounts) {
  return (t2 && (e2 == null ? void 0 : e2.field) === `pagePosition` && openingCounts.videos.some((t3) => t3 === e2.value)
    ? `12 月 14 日上午，第 ` + e2.value + ` 行是视频。想找第 ` + e2.value + ` 首歌，试试搜「` + e2.value + `首」。`
    : e2 ? `这个位置暂时没有解读，试试搜歌名或歌手。` : `没有找到匹配的解读。`);
}

// Each refresh supplies new note objects. Keep the two different search vocabularies separate.
const storyText = new WeakMap()
const rowText = new WeakMap()
function matchesStory(note, query, position) {
  if (!query) return true
  const qing = qingEntry(note)
  if (position) return note.title === query || isGuest(note) && query === '1899' ||
    note[position.field] === position.value || !!(qing && position.field === 'pagePosition' &&
      (qing.also === position.value || qing.previousPagePosition === position.value))
  if (!storyText.has(note)) {
    storyText.set(note, normalize([ownerOf(note), note.title, note.artist, qing?.version, note.group,
      summaryOf(note), note.lead, note.fact, note.reading, note.caveat].join(' ')))
  }
  return storyText.get(note).includes(query)
}

const formatTime = (e2, t2 = false) => e2.slice(0, 10).split(`-`).join(`.`) + ` ` + e2.slice(11, t2 ? 19 : 16);

function byPosition(a, b) {
  return (a.pagePosition ?? a.previousPagePosition ?? Infinity) - (b.pagePosition ?? b.previousPagePosition ?? Infinity) ||
    (a.position ?? Infinity) - (b.position ?? Infinity) || a.title.localeCompare(b.title, 'zh')
}

// Build structured shift pairs directly from Schema v2 diff.shifts[] (no prose regexes).
function structuredShift(round, prior, previous) {
  const diff = round.diff
  if (!diff?.shifts?.length || !previous) return null
  const s = diff.shifts[0]
  if (s.delta !== 1 || !diff.added?.length || diff.added.length !== 1 || diff.missing?.length) return null
  const focus = round.changes.find(c => c.key === diff.focusKey) || (round.changes.length === 1 ? round.changes[0] : null)
  if (!focus || focus.pagePosition !== s.fromStart) return null
  // Do not turn the 12/14 mid-list evening insertion into a top-card ShiftCard (it has its own MorningEvening card).
  if (isEveningAddition(focus)) return null
  const old = prior.filter(song => song.observedAt >= previous.at && song.observedAt <= previous.until &&
    Number.isInteger(song.pagePosition)).sort(byPosition)
  if (old.some(p => p.key === focus.key || trackId(p) === trackId(focus))) return null
  const affected = old.filter(p => p.pagePosition >= s.fromStart && p.pagePosition <= s.fromEnd)
  const pairs = affected.map(before => ({
    before,
    after: {
      ...before,
      observedAt: round.at,
      pagePosition: before.pagePosition + s.delta,
      position: null,
      change: undefined,
    },
  }))
  return {
    at: round.at,
    item: focus,
    first: s.fromStart,
    last: s.fromEnd,
    to: s.toStart,
    end: s.toEnd,
    pairs,
    summary: diff.summary || `原第 ${s.fromStart}–${s.fromEnd} 项整体顺延一位。`,
    seen: prior.some(p => trackId(p) === trackId(focus)),
  }
}

export function snapshots(indexDoc, notesList = []) {
  if (!indexDoc || indexDoc.schema !== 2 || !Array.isArray(indexDoc.snapshots)) return []
  const notesByKey = new Map(notesList.map(n => [n.key, n]))
  const baiStories = notesList.filter(n => playlistOwner(n) === BAI)
  const openingCounts = openingCountsFor(indexDoc)
  const eveningPos = eveningPositionsFor(indexDoc)
  const rounds = roundsFromIndex(indexDoc, notesByKey)
  const previous = new Map()
  const identity = song => JSON.stringify([normalize(song.title), normalize(song.artist)])
  // Replay chronologically within each playlist. Only the displayed timeline is shared.
  for (const round of [...rounds].reverse()) {
    const prior = previous.get(round.who)
    const tracks = prior?.tracks || new Map()
    const changes = round.changes.sort(byPosition)
    round.shift = structuredShift(round, [...tracks.values()], prior)
    for (const song of changes) {
      const id = identity(song)
      const old = tracks.get(id)
      // A missing public row still has an article, but no current chart position.
      if (song.change === 'removed' || (song.previousPagePosition && !song.pagePosition)) tracks.delete(id)
      else if (song.change !== 'cover' &&
        !(song.change === 'clue' && !song.position && !song.pagePosition && (old?.position || old?.pagePosition)))
        tracks.set(id, song)
    }
    if (changes.some(isEveningAddition)) {
      for (const song of eveningNotes(baiStories, round.eveningPositions || eveningPos)) {
        tracks.set(identity(song), song)
      }
    }
    for (const { after } of round.shift?.pairs || []) tracks.set(identity(after), after)
    round.counts = round.opening
      ? openingCounts
      : (round.countsRaw?.songs != null && round.countsRaw?.videos != null
        ? { songCount: round.countsRaw.songs, videoCount: round.countsRaw.videos, videos: round.countsRaw.videoPositions || [] }
        : null)
    round.songs = [...tracks.values()].sort(byPosition)
    previous.set(round.who, { at: round.at, until: round.until || round.at, tracks })
  }
  return rounds
}

const normalize = (e2) => e2.normalize(`NFKC`).trim().toLowerCase();
const trackId = (e2) => JSON.stringify([e2.title, e2.artist].map((e3) => normalize(e3).replace(/\s+/g, ``)));
const compactText = (s) => normalize(String(s || '')).replace(/[\s\x27\u2018\u2019`]+/g, '')
const stripSubtitle = (s) => compactText(String(s || '').split(/[（(\[]/)[0])

function matchSnapshotTrackNote(track, editionChanges = [], ownerNotes = []) {
  if (track?.noteKey) {
    const byKey = editionChanges.find(n => n.key === track.noteKey) || ownerNotes.find(n => n.key === track.noteKey)
    if (byKey) return byKey
  }
  const pool = [...editionChanges, ...ownerNotes]
  const tt = compactText(track?.title)
  const ta = compactText(track?.artist)
  const ts = stripSubtitle(track?.title)
  return (
    pool.find(n => compactText(n.title) === tt && (compactText(n.artist) === ta || compactText(n.artist).startsWith(ta))) ||
    pool.find(n => stripSubtitle(n.title) === ts && ts.length >= 2 && (compactText(n.artist) === ta || compactText(n.artist).includes(ta) || ta.includes(stripSubtitle(n.artist)))) ||
    pool.find(n => tt.includes(`《${compactText(n.title)}》`) && (compactText(n.artist).includes(ta) || ta.includes(stripSubtitle(n.artist)))) ||
    null
  )
}

function parseLocalTracks(text, stories, openingCounts) {
  var table;
  let r2 = (table = text.split(/^## 首次公开页曲目表 · 2026 年 12 月 14 日\s*$/m)[1]) == null ? void 0 : table.split(/^## /m)[0];
  if (!r2 || !r2.includes(`| 歌曲序号 | 分享页位置 | 歌名及版本 | 歌手 |`)) throw Error(`请选择包含 2026 年 12 月 14 日首日曲目表的观察文档。`);
  let tracks = r2.split(/\r?\n/).filter((e3) => /^\|\s*\d+\s*\|/.test(e3)).map((e3, t3) => {
    let n3 = e3.split(`|`).map((e4) => e4.trim()), [, r3, i3, a2, o2] = n3;
    if (n3.length !== 6 || r3 !== String(t3 + 1) || i3 !== String(pagePositionFor(t3 + 1, openingCounts.videos)) || !a2 || !o2 || a2.length > 300 || o2.length > 300) throw Error(`首日曲目表的顺序或格式不符，未载入。`);
    return { position: t3 + 1, pagePosition: Number(i3), title: a2, artist: o2 };
  });
  if (tracks.length !== openingCounts.songCount) throw Error(`首日曲目表应有 93 首歌曲，请检查文件是否完整。`);
  for (let e3 of stories) {
    if (e3.observedAt !== `2026-12-14T10:17:24+08:00` || !e3.position || e3.change === `omit`) continue;
    let t3 = tracks[e3.position - 1];
    if (!t3 || trackId(t3) !== trackId(e3) || e3.pagePosition && t3.pagePosition !== e3.pagePosition) throw Error(`文件与已公开的首日记录有出入，未载入。`);
  }
  return tracks;
}

function openingRows(stories, openingCounts, local = []) {
  let notes = stories.filter((e3) => e3.observedAt === `2026-12-14T10:17:24+08:00` && e3.change !== `omit` && e3.change !== `removed` && e3.change !== `cover`);
  let number = 0;
  return Array.from({ length: openingCounts.songCount + openingCounts.videoCount }, (e3, i2) => {
    let a2 = i2 + 1;
    if (openingCounts.videos.some((e4) => e4 === a2)) return { pagePosition: a2, video: true };
    number++;
    let o2 = notes.find((e4) => (e4.position === number || e4.pagePosition === a2) && (!e4.pagePosition || e4.pagePosition === a2) && (!e4.position || e4.position === number));
    return { pagePosition: a2, position: number, note: o2, local: local[number - 1] };
  });
}

function toRow(e2) {
  return { note: e2, position: e2.position, pagePosition: e2.pagePosition };
}

function rowMatcher(value) {
  const position = parsePosition(value)
  if (position) return row => row[position.field] === position.value
  const term = normalize(value)
  if (!term) return () => true
  return ({ note, local, video }) => {
    if (!note) return normalize(local ? `${local.title} ${local.artist}` : video ? '视频' : '本站未收录').includes(term)
    if (!rowText.has(note)) {
      rowText.set(note, normalize([note.title, note.artist, note.group, summaryOf(note), note.lead,
        note.fact, note.reading, note.caveat, ...note.links.map(([label]) => label)].join(' ')))
    }
    return rowText.get(note).includes(term)
  }
}

function compareTracks(current, previousRows) {
  let byTrack = new Map();
  for (let e3 of previousRows) {
    var r2, i2, a2;
    let t3 = (r2 = e3.note) == null ? e3.local : r2;
    if (!t3 || ((i2 = e3.note) == null ? void 0 : i2.change) === `removed` || ((a2 = e3.note) == null ? void 0 : a2.change) === `cover`) continue;
    let o2 = trackId(t3);
    byTrack.set(o2, [...byTrack.get(o2) || [], e3]);
  }
  return current.map((e3) => {
    let t3 = byTrack.get(trackId(e3)) || [];
    return { note: e3, previous: t3.length === 1 && e3.change !== `cover` ? t3[0] : void 0 };
  });
}

function shiftIndex(stories, editions) {
  const byKey = new Map(), follow = new Map();
  for (const { shift } of editions) {
    if (!shift) continue;
    byKey.set(shift.item.key, shift);
    for (const pair of shift.pairs) {
      if (!follow.has(pair.before.key)) follow.set(pair.before.key, { ...pair, at: shift.at });
    }
  }
  return {
    byKey,
    follow,
    evening: stories.some(isEveningAddition) && stories.some((t2) => t2.key === "spring" && t2.pagePosition === 24) && stories.some((t2) => t2.key === "chapter" && t2.pagePosition === 25)
  };
}

// Keep every view, DOM lookup and listener local to this mounted journal.
function createApp(shadow, { React, jsx, Fragment, notices, ArrowRight, ArrowUp, BookOpen, CalendarDays, Check, ChevronRight, Clock, FileText, Flag, FolderOpen, Headphones, LayoutGrid, LinkIcon, ListMusic, MusicIcon, Search, Share, VideoIcon, Close }) {
  function toTop() {
    shadow.host.scrollIntoView({block: 'start'})
  }

  function Tabs({ playlist, switchTab }) {
    function navigate(event) {
      const { key } = event
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(key)) return
      event.preventDefault()
      const next = key === 'Home' || (key !== 'End' && !playlist)
      switchTab(next)
      shadow.getElementById(next ? 'playlist-tab' : 'journal-tab').focus()
    }
    function tab(name, label, selected) {
      return jsx('button', {
        type: 'button', id: name + '-tab', role: 'tab',
        'aria-selected': selected, 'aria-controls': name + '-panel',
        tabIndex: selected ? 0 : -1, onClick: () => switchTab(name === 'playlist'),
        children: label
      }, name)
    }
    return jsx('div', {
      className: 'tabbar', role: 'tablist', 'aria-label': '听歌记', onKeyDown: navigate,
      children: [tab('playlist', '歌单轨迹', playlist), tab('journal', '解读', !playlist)]
    })
  }

  var formatDay = (e2) => e2.slice(0, 10).split(`-`).join(`.`);

  function ReadingDays({ stories, today }) {
    const h2 = React.createElement, counts = new Map();
    for (const story of stories) {
      const day = story.observedAt?.slice(0, 10) || story.date;
      if (/^20\d\d-\d\d-\d\d$/.test(day) && day <= today)
      counts.set(day, (counts.get(day) || 0) + 1);
    }
    if (!counts.size) return null;
    const days = [...counts.keys()].sort(), start = days[0], latest = days[days.length - 1];
    const total = 1 + Math.floor((Date.parse(today) - Date.parse(start)) / 864e5);
    if (!(total > 0)) return null;
    const row = (i2) => {
      const day = new Date(Date.parse(today) - i2 * 864e5).toISOString().slice(0, 10);
      const count = counts.get(day);
      const jump = () => {
        const target = shadow.getElementById("date-" + day);
        if (!target) return;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "start" });
      };
      return h2(
      count ? "button" : "span",
      { key: day, className: "dayStamp" + (count ? " hasEntry" : ""), onClick: count ? jump : void 0 },
      h2("time", { dateTime: day }, day.slice(day.slice(0, 4) === today.slice(0, 4) ? 5 : 0).replaceAll("-", ".")),
      h2("span", null, (i2 === 0 ? "今日" : "") + (count ? "收录 " + count + " 篇" : i2 === 0 ? "暂未更新" : "当日未更新"))
    );
    };
    return h2(
    "section",
    { className: "readingDays", "aria-label": "公开解读日历" },
    h2(
      "details",
      { className: "dayArchive" },
      h2(
        "summary",
        null,
        h2("strong", null, "解读日历"),
        h2("time", { dateTime: latest }, latest.slice(latest.slice(0, 4) === today.slice(0, 4) ? 5 : 0).replaceAll("-", ".") + " · " + counts.get(latest) + " 篇"),
        h2("b", null, "往日记录")
      ),
      h2("div", { className: "dateGrid" }, Array.from({ length: total }, (_2, i2) => row(i2))),
      h2("p", null, "按北京时间的发现日统计。点有收录的日期，跳到那一天。")
    )
  );
  }

  function ShiftCard({ shift, read, small = false, compare, compareLabel }) {
    const h2 = React.createElement, { item, at: at2, first, last, to, end, pairs } = shift;
    const focus = pairs.filter(({ before: p2 }) => p2.pagePosition === first || isEveningAddition(p2) || p2.key === "spring" || p2.key === "chapter").slice(0, 4);
    const label = item.change === "returned" ? "再次出现" : shift.seen ? "位置变化" : "首次出现";
    const line = ({ before, after }) => h2(
    "button",
    {
      key: before.key,
      type: "button",
      onClick: () => read(before.key),
      className: "moveRow",
      "aria-label": before.title + "，从第 " + before.pagePosition + " 项顺延到第 " + after.pagePosition + " 项，读解读"
    },
    h2("strong", null, before.title),
    h2("span", null, "#" + before.pagePosition),
    h2(
      "svg",
      {
      viewBox: "0 0 36 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      "aria-hidden": true
    },
      h2("path", { d: "M1 3h8c9 0 9 10 18 10h6m-4-5 5 5-5 3" })
    ),
    h2("b", null, "#" + after.pagePosition)
  );
    return h2(
    "section",
    { className: "changeStory moveCard" + (small ? " compact" : ""), "aria-label": "原页顺延对照" },
    h2(
      "div",
      { className: "arrival" },
      h2("div", { className: "positionDisc", role: "img", "aria-label": "原页第 " + first + " 项" }, h2("b", null, "#" + first), h2("small", null, "原页位置")),
      h2(
        "div",
        null,
        h2("div", { className: "moveDate" }, h2("strong", null, label), small && h2("time", { dateTime: at2 }, formatTime(at2).slice(5))),
        h2("h2", null, "《" + item.title + "》"),
        !small && item.artist && h2("p", { className: "moveArtist" }, item.artist)
      )
    ),
    h2("p", { className: "moveRange" }, `原第 ${first}–${last} 项顺延至 `, h2('span', { style: { whiteSpace: 'nowrap' } }, `${to}–${end}`), '，顺序不变。'),
    focus.length > 0 && h2(
      "div",
      { className: "moveLines" },
      h2("div", { className: "moveLabels" }, h2("span", null, "原页编号含视频"), h2("span", null, "之前"), h2("span", null, "本次")),
      focus.map(line)
    ),
    !small && h2(
      "div",
      { className: "moveFoot" },
      h2("button", { type: "button", onClick: () => read(item.key), className: "readDiscovery" }, "读这篇解读"),
      compare && h2("button", { type: "button", className: "openCompare", onClick: compare }, compareLabel || "查看逐项对照")
    )
  );
  }

  function ShiftBrief({ note, index }) {
    const change = index.byKey.get(note.key);
    if (change) return React.createElement("span", { className: "moveBrief" }, change.summary);
    if (isEveningAddition(note) && index.evening) return React.createElement("span", { className: "moveBrief" }, "《春》从第 24 项顺延到第 25 项，《下一篇章》从第 25 项顺延到第 26 项。");
    return null;
  }

  function LaterPosition({ pair, open }) {
    const h2 = React.createElement;
    return h2(
    "div",
    { className: "originalNote" },
    h2("span", null, formatTime(pair.at).slice(5) + " · 原页第 " + pair.before.pagePosition + " 项顺延到第 " + pair.after.pagePosition + " 项。"),
    h2("button", { onClick: () => open(versionOf(pair.at, ownerOf(pair.before))) }, "看这次顺延")
  );
  }

  function MorningEvening({ stories, read, small = false }) {
    let addition = stories.find(isEveningAddition);
    let spring = stories.find((e3) => e3.key === `spring`);
    let chapter = stories.find((e3) => e3.key === `chapter`);
    if (!addition || (spring == null ? void 0 : spring.pagePosition) !== 24 || (chapter == null ? void 0 : chapter.pagePosition) !== 25) return null;
    let song = (e3, i3, a3) => jsx(`button`, {
      className: `pairSong ` + a3,
      disabled: small && e3 === addition,
      onClick: () => read(e3.key),
      children: [
        jsx(`b`, { children: i3 }),
        jsx(`span`, { children: [e3.title.replace(`(DJ版)`, ``), ` `, e3 === addition && jsx(`small`, { children: `DJ版` })] }),
        jsx(ChevronRight, { size: 14 })
      ]
    });
    return jsx(`section`, {
      className: `changeStory` + (small ? ` compact` : ``),
      "aria-label": `上午和晚上的歌单`,
      children: [
        small && jsx(`div`, {
          className: `editionTop`,
          children: [jsx(`span`, { children: `12 月 14 日 · 白小纯的歌单` }), jsx(`span`, { children: `第 24 行附近` })]
        }),
        jsx(`h2`, { children: `《春》往后挪了一行。` }),
        jsx(`div`, {
          className: `pairShift`,
          children: [
            jsx(`div`, {
              children: [
                jsx(`strong`, { children: [`11:13 `, jsx(`small`, { children: `上午` })] }),
                song(spring, 24, `old`),
                song(chapter, 25, `old`)
              ]
            }),
            jsx(`div`, { className: `flowArrow`, children: jsx(ArrowRight, { size: 17 }) }),
            jsx(`div`, {
              children: [
                jsx(`strong`, { children: [`19:48 `, jsx(`small`, { children: `晚上` })] }),
                song(addition, 24, `appeared`),
                song(spring, 25, `after`),
                song(chapter, 26, `after`)
              ]
            })
          ]
        }),
        !small && jsx(`div`, {
          className: `shiftFoot`,
          children: [
            jsx(`p`, { children: [`前面多了一首《`, addition.title.replace(`(DJ版)`, ``), `》，这两首还挨着。`] }),
            jsx(`button`, { onClick: () => read(addition.key), children: [jsx(BookOpen, { size: 17 }), `读那晚的解读`, jsx(ChevronRight, { size: 15 })] })
          ]
        })
      ]
    });
  }

  function sourceType(e2, t2) {
    return (/转会公告|加盟公告/.test(e2)
      ? `俱乐部公告`
      : (/直播间|观众回忆/.test(e2)
        ? `网络转述`
        : (/观众的|粉丝串起/.test(e2)
          ? `粉丝联想`
          : (/队列/.test(e2)
            ? `播放队列`
            : (/夺冠报道|新秀记录|职业生涯回顾/.test(e2)
              ? `赛事资料`
              : (/节目|悬崖小屋|关灯的细节/.test(e2)
                ? `节目回顾`
                : (/粉丝原帖|歌单拼图/.test(e2)
                  ? `粉丝原帖`
                  : /首发文|发行视频/.test(e2) ? `发行资料` : /原图|截图|对照图/.test(e2) ? `截图` : /小芒爱追星/.test(e2) ? `活动消息` : /原歌单/.test(e2) ? `歌单链接` : /^https:\/\/(?:www\.)?mgtv\.com\//.test(t2) ? `节目页面` : `公开讨论`)))))));
  }

  function categoryOf(e2) {
    let t2 = e2.links.map(([e3, t3]) => sourceType(e3, t3));
    return e2.group === `粉丝二创` || e2.group === `剪辑选曲` ? `粉丝二创` : e2.group === `听歌随想` ? `听歌随想` : t2.includes(`网络转述`) ? `网络转述` : e2.group === `赛场记忆` ? `赛场记忆` : e2.group;
  }

  function Cover({ t: e2, small: t2 = false, labels = {} }) {
    let n2 = jsx(`span`, {
      "aria-hidden": true,
      className: `cover pressing ink` + (e2.observedAt === `2026-12-14T19:48:06+08:00` && e2.artist === `DJWH` ? 2 : e2.key === `spring` ? 0 : [...e2.key].reduce((e3, t3) => e3 * 7 + t3.charCodeAt(0), 0) % 6),
      children: [
        jsx(`svg`, {
          viewBox: `0 0 120 120`,
          fill: `none`,
          children: [
            jsx(`circle`, { cx: `86`, cy: `32`, r: `14`, fill: `#ffffff9e` }),
            jsx(`path`, { d: `M-3 86Q21 62 60 75T129 57V128H-3Z`, fill: `#ffffff42` }),
            jsx(`path`, { d: `M-5 89Q35 104 56 90T128 80V128H-5Z`, fill: `#004a5840` }),
            jsx(`path`, {
              stroke: `#ffffffba`,
              strokeWidth: `1.1`,
              d: `M-6 89 Q18 73 57 86T126 77M48 107l32-6m-18 8 44-7m-92-79q6-3 10 2 4-7 11-7M33 32q5-2 7 1 3-4 7-4`
            })
          ]
        }),
        jsx(`b`, { children: labels[e2.key] || e2.title.slice(0, 1) })
      ]
    });
    return t2 ? n2 : jsx(`span`, { className: `sleeve`, children: [jsx(`span`, { className: `vinyl` }), n2] });
  }

  function RoundFocus({ edition }) {
    const h = React.createElement
    const { rename, reading, groups } = roundHighlights(edition)
    if (!rename && !groups.length && !edition.spotlight?.reading) return null
    return h('div', { className: 'roundFocus' },
      rename && h('div', { className: 'titlePair' },
        h('div', { className: 'moveDate' }, h('strong', null, '标题变化'), '原页 #' + rename.pos + (rename.artist ? ' · ' + rename.artist : '')),
        h('div', { className: 'formerTitle' }, '原题　' + rename.before.title),
        h('h3', null, '现题　《' + rename.after.title + '》')),
      reading && h('p', null, reading),
      groups.length > 0 && h('div', { className: 'watchLabel' }, '原页重点位置'),
      groups.map(({ who, status, positions }) => h('div', { className: 'watchPositions', key: who },
        h('strong', null, who + ' · ' + status),
        positions.map(({ pos, title, previousTitle }) =>
          h('div', { key: pos }, h('b', null, '#' + pos),
            h('span', null, previousTitle && h('small', null, previousTitle + ' → '), title))))))
  }

  function Playlist({ editions, bai, notes, version, choose, read, playlists, curations, openingCounts, eveningPos, lastCheck, findNote }) {
    const h = React.createElement
    const first = editions[0]
    const selected = editions.find(entry => version === 'qingzhi' ? entry.who === QING : entry.id === version)
    const active = version === null ? null : selected || first
    // Different players can have updates on the same Beijing calendar day.
    const [opened, setOpened] = React.useState(() => {
      const days = new Set(editions.map(e => e.at.slice(0, 10)))
      const recent = [...days].slice(0, 3)
      return new Set(editions.filter(e => recent.includes(e.at.slice(0, 10)) || e === selected).map(e => e.id))
    })
    function reveal(id) {
      setOpened(ids => ids.has(id) ? ids : new Set([...ids, id]))
    }
    function collapse(id) {
      setOpened(ids => {
        const next = new Set(ids)
        next.delete(id)
        return next
      })
      if (active?.id === id) choose(null)
    }
    const [localTracks, setLocalTracks] = React.useState([])
    const focusRound = id => {
      const header = shadow.getElementById('round-' + id)
      if (!header) return
      header.focus({ preventScroll: true })
      const top = header.getBoundingClientRect().top
      if (top < 0 || top > window.innerHeight * .4) header.scrollIntoView({ block: 'start' })
    }
    // Legacy links, including #playlist/qingzhi, open the matching entry in place.
    React.useEffect(() => {
      if (selected) {
        reveal(selected.id)
        const frame = requestAnimationFrame(() => {
          if (!shadow.querySelector('dialog[open]')) focusRound(selected.id)
        })
        return () => cancelAnimationFrame(frame)
      }
    }, [version])
    function jump(id) {
      reveal(id)
      choose(id === first.id ? '' : id)
      if (id === first.id) requestAnimationFrame(() => focusRound(id))
    }
    if (!first) return h('p', { className: 'playEmpty' }, '暂时还没有可查看的歌单记录。')
    const showYear = first.at.slice(0, 4) !== editions[editions.length - 1].at.slice(0, 4)
    const limitedNotice = lastCheck && Object.values(lastCheck.results || {}).some(st => st === 'limited' || st === 'error')
    return h('div', { className: 'playlist' },
      h('div', { className: 'playWhen' },
        h('span', { className: 'whenIntro' }, h(Clock, { size: 16 }), '北京时间',
          lastCheck?.checked && ` · 最近核对 ${formatTime(lastCheck.checked).slice(5)}${limitedNotice ? '（部分受限）' : ''}`),
        active !== first && h('button', { className: 'backLatest', onClick: () => jump(first.id) }, '回到最新'),
        h('label', { className: 'playSelect' },
          h(CalendarDays, { size: 16 }), '跳到记录', h(ChevronRight, { size: 15 }),
          h('select', {
            'aria-label': '按时间跳到歌单记录（北京时间）', value: active?.id || '',
            onChange: event => jump(event.target.value),
          }, !active && h('option', { value: '', disabled: true }, '选择记录'),
          editions.map(entry => h('option', { key: entry.id, value: entry.id },
            entry.label + ' · ' + entry.who + (entry.latest ? ' · 最新' : ''))))
        )
      ),
      version && !selected && h('p', { role: 'status', className: 'playExplain' }, '这条记录暂不可用，已显示最新一期。'),
      h('div', { className: 'catalogBar', 'aria-label': '按日期查看完整曲目' },
        ['bai', 'qing'].map(pid => {
          const edition = editions.find(e => e.playlistId === pid)
          return edition && h(FullSnapshotPanel, {
            key: pid + edition.id, edition, read, playlists, curations, catalog: true,
            ownerNotes: (notes || []).filter(n => n.playlistId === pid),
          })
        })),
      h('ol', { className: 'rounds', 'aria-label': '歌单更新记录' }, editions.map(entry => {
        const open = opened.has(entry.id)
        const { id, who, at, label, latest } = entry
        const ownerNotes = notes ? notes.filter(n => n.playlistId === entry.playlistId) : (who === BAI ? bai : entry.changes)
        return h('li', { key: id, className: open ? 'round isOpen' : 'round' },
          h('h2', null, h('button', {
            type: 'button', className: 'roundHead', id: 'round-' + id,
            'aria-expanded': open, 'aria-controls': 'snapshot-' + id,
            onClick: () => open ? collapse(id) : jump(id),
          },
          h('span', { className: 'roundMeta' },
            h('strong', null, who + '的歌单'),
            latest && h('span', { className: 'newMark' }, '最新记录'),
            h('time', { dateTime: at }, label.slice(showYear ? 0 : 5))),
          !open && h('span', { className: 'roundBrief' }, roundTitle(entry)),
          h(ChevronRight, { size: 17 }))),
          h('section', { id: 'snapshot-' + id, hidden: !open, 'aria-label': who + '的歌单轨迹' },
            open && h(RoundFocus, { edition: entry }),
            open && (entry.archived
              ? h(ArchivedTracks, { edition: entry, read, playlists, curations, findNote, ownerNotes })
              : h(TrackLedger, {
                edition: entry, earlier: editions.filter(other => other.who === who && other.at < at),
                stories: bai, read, localTracks, setLocalTracks, playlists, curations, openingCounts, eveningPos, findNote, ownerNotes,
              })))
        )
      })),
      h('p', { className: 'playEnd' }, h(FileText, { size: 16 }), '时间记的是我们看到歌单的那一刻。')
    )
  }

  function SourceLinks({ qing, playlists }) {
    let url = qing ? (playlists?.qing?.url || DEFAULT_QING_URL) : (playlists?.bai?.url || DEFAULT_BAI_URL)
    let [status, setStatus] = React.useState(``);
    async function copy() {
      try {
        await navigator.clipboard.writeText(url), setStatus(`已复制`);
      } catch {
        setStatus(`手动复制`);
      }
    }
    return jsx(`div`, {
      className: `sourceRow`,
      children: [
        jsx(`a`, {
          href: url,
          target: `_blank`,
          rel: `noopener noreferrer`,
          "aria-label": qing ? `去汽水看青稚的歌单` : `去汽水看白小纯的歌单`,
          children: [jsx(Headphones, { size: 16 }), `去汽水听歌`]
        }),
        jsx(`button`, {
          onClick: copy,
          "aria-live": `polite`,
          "aria-label": `复制汽水链接`,
          children: [status === `已复制` ? jsx(Check, { size: 16 }) : jsx(LinkIcon, { size: 16 }), status || `复制汽水链接`]
        }),
        status === `手动复制` && jsx(`input`, {
          "aria-label": `歌单链接，选中后复制`,
          readOnly: true,
          autoFocus: true,
          value: url,
          onFocus: (e3) => e3.currentTarget.select(),
          onClick: (e3) => e3.currentTarget.select()
        })
      ]
    });
  }

  function FullSnapshotPanel({ edition, read, playlists, curations, ownerNotes = [], catalog = false }) {
    const h = React.createElement
    const [open, setOpen] = React.useState(false)
    const [loading, setLoading] = React.useState(false)
    const [current, setCurrent] = React.useState(null)
    const [versions, setVersions] = React.useState([])
    const [err, setErr] = React.useState('')
    const [filter, setFilter] = React.useState('')
    const pl = playlists?.[edition.playlistId]
    if (!catalog && !edition.snapshotFile) return null
    const coverLabels = curations?.coverLabels || {}
    const tracks = current?.tracks
    const label = catalog ? edition.who + ' · 完整曲目' : '本期完整曲目'
    async function load(choice) {
      setLoading(true)
      setErr('')
      try {
        if (choice) setCurrent(await catalogRows(choice))
        else if (!catalog) setCurrent(await requestMusicSnapshot(edition))
        else {
          try {
            const options = await catalogFor(edition.playlistId, pl)
            const entry = await catalogRows(options[0])
            setVersions(options)
            setCurrent(entry)
          } catch {
            const base = await requestMusicSnapshot({ id: pl.baselineSnapshotId, playlistId: edition.playlistId, snapshotFile: pl.baselineFile })
            setCurrent(base)
            setErr('版本目录暂不可用，正在显示原始公开存档。')
          }
        }
      } catch {
        setErr(current ? '切换失败，仍显示先前的版本。' : '暂时无法载入曲目。')
      } finally { setLoading(false) }
    }
    function toggle() {
      if (!open && !loading && (!current || err)) load()
      setOpen(!open)
    }
    const q = normalize(filter)
    const pos = parsePosition(q)
    const visible = (tracks || []).filter(t => {
      if (!q) return true
      if (pos) return pos.field === 'position' ? t.songPos === pos.value : t.pos === pos.value
      return String(t.pos) === q || normalize(`${t.title} ${t.artist} ${t.album || ''}`).includes(q)
    })
    const replay = current?.origin === 'reconstructed'
    return h(Fragment, null,
      h('button', {
        type: 'button', 'aria-expanded': open, onClick: toggle,
      }, h(ListMusic, { size: 16 }), (open ? '收起' : '') + label),
      open && h('section', { className: 'playLedger fullArchive', 'aria-label': label, 'aria-busy': loading },
        loading && h('p', { role: 'status', className: 'playExplain' }, '正在载入完整曲目…'),
        err && h('p', { role: 'alert', className: 'fileError' }, err,
          h('button', { type:'button', onClick: () => load() }, '重新载入目录')),
        tracks && h(Fragment, null,
          h('div', { className: 'playControls' },
            h('h3', null, edition.who + ' · ' + tracks.length + ' 项'),
            versions.length > 0 && h('select', {
              'aria-label': edition.who + '的曲目版本（北京时间）', value: current.id, disabled: loading,
              onChange: e => load(versions.find(v => v.id === e.target.value)),
            }, versions.map((v,i) => h('option', { key:v.id, value:v.id },
                formatTime(v.observedAt) + ' · ' + v.total + ' 项' + (i ? '' : ' · 最新存档')))),
            h('label', { className: 'playSearch' },
              h(Search, { size: 17 }),
              h('input', {
                placeholder: '筛序号、歌名或歌手',
                'aria-label': '筛选完整曲目表',
                value: filter,
                onChange: e => setFilter(e.target.value),
              }),
              filter && h('button', { 'aria-label': '清空筛选', onClick: () => setFilter('') }, h(Close, { size: 16 })),
            ),
          ),
          h('p', { className:'catalogInfo', role:'status' },
            formatTime(current.observedAt, true) + ' 北京时间 · ' +
            (replay ? '按公开记录还原，供对照 · ' + current.summary : '原始公开存档') +
            (filter ? ' · 匹配 ' + visible.length + ' 项' : '')),
          h('div', { className:'catalogFocus' }, [1,8,18,24].filter(n => tracks[n-1]).map(n =>
            h('button', { type:'button', key:n, onClick: () => setFilter(filter === '#'+n ? '' : '#'+n),
              'aria-pressed':filter === '#'+n }, h('b', null, '#'+n), h('span', null, tracks[n-1].title)))),
          h('ul', { className: 'songRows', 'aria-label': '完整曲目列表' }, visible.map(t => {
            const linked = t.kind !== 'video' && matchSnapshotTrackNote(t, current.observedAt === edition.at ? edition.changes : [], ownerNotes)
            const seqRow = { pagePosition: t.pos, position: t.songPos }
            return h('li', { key: t.pos },
              linked
                ? h('button', { className: 'songLine', onClick: () => read(linked.key) },
                    h(Sequence, { row: seqRow }),
                    h(Cover, { t: linked, small: true, labels: coverLabels }),
                    h('strong', null, t.title),
                    h('span', { className: 'playArtist' }, t.artist),
                    h('span', { className: 'goRead' }, h(BookOpen, { size: 16 }), h('span', null, '读解读')))
                : h('div', { className: 'songLine myTrack' },
                    h(Sequence, { row: seqRow }),
                    h('span', { className: 'localDisc' }, h(t.kind === 'video' ? VideoIcon : MusicIcon, { size: 18 })),
                    h('strong', null, t.title),
                    h('span', { className: 'playArtist' }, t.artist || (t.kind === 'video' ? '视频' : '')),
                    h('span', { className: 'goRead' }, t.kind === 'video' ? '视频' : t.kind === 'track' ? '歌曲' : '')))
          })),
          !visible.length && h('div', { className: 'playEmpty' },
            '没找到匹配的曲目。',
            filter && h('button', { onClick: () => setFilter('') }, '清空筛选')),
        ),
      ),
    )
  }

  // Universal data-driven diff card driven purely by Schema v2 snapshot.diff (no hardcoded lyrics/positions).
  function DiffCard({ edition, read, expanded, toggle, compare, findNote }) {
    const h = React.createElement
    const { diff, previousAt, changes, who } = edition
    if (!diff) return null
    const focusNote = diff.focusKey ? (changes.find(song => song.key === diff.focusKey) || findNote?.(diff.focusKey)) : null
    const primaryMissing = diff.missing?.[0] || null
    const primaryAdded = diff.added?.[0] || null
    const shift = diff.shifts?.[0] || null
    const discNumber = diff.focusPos ?? diff.focusPrevPos ?? primaryAdded?.pos ?? primaryMissing?.prevPos ?? null
    const discLabel = diff.focusPos != null || primaryAdded ? '原页位置' : '上次位置'
    const headline = diff.focusTitle || diff.headline || roundTitle(edition)
    const artistLine = focusNote?.artist || primaryAdded?.artist || primaryMissing?.artist || ''
    const isForwardShift = Boolean(shift && shift.delta < 0)

    const moveRows = (diff.moved || []).slice(0, 8)
    return h('section', {
      className: 'changeStory moveCard' + (who === QING ? ' qingChange' : ''),
      'aria-label': `${who}歌单变动对照`,
    },
      h('div', { className: 'arrival' },
        discNumber != null && h('div', { className: 'positionDisc' },
          h('b', null, '#' + discNumber), h('small', null, discLabel)),
        h('div', null,
          diff.badge && h('div', { className: 'moveDate' }, h('strong', null, diff.badge)),
          h('h2', null, headline),
          artistLine && h('p', { className: 'moveArtist' }, artistLine))),
      shift
        ? h('p', { className: 'moveRange' },
            previousAt ? `对比 ${formatTime(previousAt).slice(5)}，` : '',
            shift.anchorTitle && h('span', null, `《${shift.anchorTitle}》#${shift.anchorFrom} → #${shift.anchorTo}。`),
            '原 ', h('span', null, `${shift.fromStart}–${shift.fromEnd} 项`),
            isForwardShift ? '前移至 ' : '顺延至 ',
            h('span', null, `${shift.toStart}–${shift.toEnd}，`),
            '顺序未变。')
        : diff.summary && h('p', { className: 'moveRange' }, diff.summary),
      moveRows.length > 0 && h('div', { className: 'moveLines' },
        h('div', { className: 'moveLabels' },
          h('span', null, '原页编号含视频'), h('span', null, '之前'), h('span', null, '本次')),
        moveRows.map((row, idx) => {
          const noteObj = row.noteKey ? (changes.find(s => s.key === row.noteKey) || findNote?.(row.noteKey)) : null
          const labelTitle = (noteObj?.title || row.title).split('（')[0]
          const dirText = row.delta < 0 ? '前移' : '顺延'
          if (noteObj) {
            return h('button', {
              key: row.noteKey || idx, className: 'moveRow', onClick: () => read(noteObj.key),
              'aria-label': `${noteObj.title}，从第 ${row.prevPos} 项${dirText}到第 ${row.pos} 项，读解读`,
            },
            h('strong', null, labelTitle),
            h('span', null, '#' + row.prevPos),
            h(ArrowRight, { size: 16, 'aria-hidden': true }),
            h('b', null, '#' + row.pos))
          }
          return h('div', { key: row.mediaId || idx, className: 'moveRow' },
            h('strong', null, labelTitle),
            h('span', null, '#' + row.prevPos),
            h(ArrowRight, { size: 16, 'aria-hidden': true }),
            h('b', null, '#' + row.pos))
        })),
      (diff.windowEvicted?.length > 0) && h('p', { className: 'qingCaption' },
        `注：末尾 ${diff.windowEvicted.length} 项因顺延滑出公开分享页展示窗口，并非移出。`),
      h('div', { className: 'moveFoot' },
        focusNote && h('button', { className: 'readDiscovery', onClick: () => read(focusNote.key) }, '读这篇解读'),
        toggle && changes.length > 0 && h('button', {
          className: 'openCompare', 'aria-expanded': expanded, onClick: toggle,
        }, expanded ? '收起曲目' : `查看全部 ${changes.length} 篇`),
        !toggle && compare && h('button', { className: 'openCompare', onClick: compare }, '与上次对照'),
      ),
    )
  }

  function ArchivedTracks({ edition, read, playlists, curations, findNote, ownerNotes }) {
    const h = React.createElement
    const list = React.useRef(null)
    const [open, setOpen] = React.useState(false)
    function toggle() {
      setOpen(!open)
      if (!open) requestAnimationFrame(() => {
        list.current?.focus({ preventScroll: true })
        list.current?.scrollIntoView({ block: 'start' })
      })
    }
    const hasDiff = Boolean(edition.diff)
    return h('div', { className: 'playBody' },
      hasDiff && h(DiffCard, { edition, read, expanded: open, toggle, findNote }),
      hasDiff && h('div', { className: 'roundTools' },
        h(FullSnapshotPanel, { edition, read, playlists, curations, ownerNotes }),
        h(SourceLinks, { qing: edition.who === QING, playlists })),
      (!hasDiff || open) && h(ArchiveList, { edition, read, list, playlists, curations })
    )
  }

  function ArchiveList({ edition, read, list, playlists, curations }) {
    const h = React.createElement
    const { changes: songs, feature } = edition
    const coverLabels = curations?.coverLabels || {}
    const [filter, setFilter] = React.useState('')
    const [expanded, setExpanded] = React.useState(false)
    const query = normalize(filter)
    const position = parsePosition(query)
    const results = query ? songs.filter(song => matchesStory(song, query, position)) : songs
    return h('div', { className: 'playLedger qingList' },
      h('div', { className: 'playControls' },
        h('h3', { tabIndex: -1, ref: list }, feature ? `本期变化 · ${songs.length} 篇解读` : `已写解读的 ${songs.length} 首曲目`),
        h('label', { className: 'playSearch' },
          h(Search, { size: 17 }),
          h('input', {
            placeholder: '筛这期的歌名、歌手或编号', 'aria-label': '筛选青稚的歌单',
            value: filter, onChange: event => setFilter(event.target.value),
          }),
          filter && h('button', { 'aria-label': '清空筛选', onClick: () => setFilter('') }, h(Close, { size: 16 }))
        )
      ),
      h('p', { className: 'qingNote', 'aria-live': 'polite' },
        query ? `找到 ${results.length} 首` : feature ? '公开页从 86 项变为 85 项。可按变化前后的编号查找。' :
          '那天早上翻到第 86 行。这里只列写过解读的歌，编号和当时的原页一致。'),
      (feature || query || expanded ? results : results.slice(0, 3)).map(song =>
        h('button', { key: song.key, className: 'qingRow', onClick: () => read(song.key) },
          h('span', { className: 'qingPos' }, h('b', null, song.previousPagePosition ? positionChange(song) : '#' + song.pagePosition),
            song.also && h('small', null, ' · #' + song.also)),
          h('span', { className: 'qingCover' }, h(Cover, { t: song, small: true, labels: coverLabels })),
          h('span', { className: 'qingSong' },
            h('strong', null, song.title),
            h('small', null, song.artist, song.version === song.title ? '' : ' · ' + song.version)),
          h('span', { className: 'qingStory' }, h('b', null, summaryOf(song))),
          h(BookOpen, { size: 17, 'aria-hidden': true })
        )),
      !feature && !query && results.length > 3 && h('button', {
        className: 'more', 'aria-expanded': expanded,
        onClick: () => setExpanded(!expanded),
      }, expanded ? '收起曲目' : `查看全部 ${results.length} 首`),
      !results.length && h('p', { className: 'playEmpty' }, '这几首里没找到。',
        h('button', { onClick: () => { setFilter(''); setExpanded(true) } }, '显示全部曲目')),
      h('p', { className: 'qingCaption' }, feature ? '项号包含视频。公开页未显示的原因仍待确认。' :
        '数字照着汽水歌单往下数，遇到视频也算一行。'),
      !feature && h(SourceLinks, { qing: true, playlists })
    )
  }

  function Sequence({ row }) {
    return jsx(`span`, {
      className: `seq`,
      children: [
        row.pagePosition ? jsx(`b`, { children: [jsx(`span`, { className: `srPlaylist`, children: `歌单` }), `#`, row.pagePosition] }) : !row.position && jsx(`span`, { children: `—` }),
        row.position && row.position !== row.pagePosition && jsx(`small`, { children: [jsx(`span`, { className: `srPlaylist`, children: `歌曲` }), `第 `, row.position, ` 首`] })
      ]
    });
  }

  function SongRow({ row, read, round, detail, coverLabels }) {
    let note = row.note;
    return row.video ? jsx(`div`, {
      className: `songLine filmSlot`,
      children: [jsx(Sequence, { row }), jsx(VideoIcon, { size: 17 }), jsx(`span`, { children: `视频` })]
    }) : !note && !row.local ? jsx(`div`, {
      className: `songLine blankSlot`,
      children: [jsx(Sequence, { row }), jsx(MusicIcon, { size: 15 }), jsx(`span`, { children: `还没写到` })]
    }) : !note && row.local ? jsx(`div`, {
      className: `songLine myTrack`,
      children: [
        jsx(Sequence, { row }),
        jsx(`span`, { className: `localDisc`, children: jsx(MusicIcon, { size: 20 }) }),
        jsx(`strong`, { children: row.local.title }),
        jsx(`span`, { className: `playArtist`, children: row.local.artist }),
        jsx(`span`, { className: `goRead`, children: `本地` })
      ]
    }) : note ? jsx(`button`, {
      className: detail ? `songLine withStory` : `songLine`,
      onClick: () => read(note.key),
      children: [
        jsx(Sequence, { row }),
        jsx(Cover, { t: note, small: true, labels: coverLabels }),
        detail ? jsx(`span`, {
          className: `trackStory`,
          children: [
            jsx(`span`, {
              className: `trackTop`,
              children: [
                jsx(`strong`, { children: note.title }),
                jsx(`span`, { className: `playArtist`, children: note.artist })
              ]
            }),
            jsx(`span`, { className: `storyLead`, children: summaryOf(note) })
          ]
        }) : jsx(Fragment, {
          children: [
            jsx(`strong`, { children: note.title }),
            jsx(`span`, { className: `playArtist`, children: note.artist })
          ]
        }),
        detail && jsx(`span`, { className: `trackCategory`, children: categoryOf(note) }),
        jsx(`span`, {
          className: `goRead`,
          children: [
            note.observedAt !== round && note.observedAt ? jsx(`small`, { children: formatTime(note.observedAt).slice(5) }) : note.change ? jsx(`b`, { children: changeNames[note.change] }) : null,
            jsx(BookOpen, { size: 16 }),
            !note.change && note.observedAt === round && jsx(`span`, { children: `读解读` })
          ]
        })
      ]
    }) : null;
  }

  function TrackLedger({ edition, earlier, stories, read, localTracks, setLocalTracks, playlists, curations, openingCounts, eveningPos, findNote, ownerNotes }) {
    const coverLabels = curations?.coverLabels || {}
    const storyPrompts = curations?.storyPrompts || ['捧杯', '故人', '悬崖小屋', '关灯']
    let [filter, setFilter] = React.useState(``);
    let [mode, setMode] = React.useState(`notes`);
    const single = !edition.shift && !edition.changes.some(isEveningAddition) && !edition.opening &&
      edition.changes.length === 1 ? edition.changes[0] : null
    const hasGeneralDiff = Boolean(edition.diff && !edition.shift && !single && !edition.changes.some(isEveningAddition))
    const [showLedger, setShowLedger] = React.useState(!edition.shift && !single && !hasGeneralDiff)
    let [showJump, setShowJump] = React.useState(false);
    React.useEffect(() => {
      let e3 = () => setShowJump(window.scrollY > 900);
      return e3(), window.addEventListener(`scroll`, e3, { passive: true }), () => window.removeEventListener(`scroll`, e3);
    }, []);
    let [error, setError] = React.useState(``);
    let [compareAt, setCompareAt] = React.useState(``);
    let [highlight, setHighlight] = React.useState(0);
    let fileInput = React.useRef(null);
    let body = React.useRef(null);
    const opening = React.useMemo(() => edition.who === BAI ? openingRows(stories, openingCounts, localTracks) : [],
      [edition.who, stories, openingCounts, localTracks])
    let prior = earlier.find((e3) => e3.at === compareAt) || earlier[0];
    let isOpening = edition.opening;
    let isEvening = Boolean(edition.eveningPositions) && edition.changes.some(isEveningAddition) && stories.some((e3) => e3.key === `spring` && e3.pagePosition === 24) && stories.some((e3) => e3.key === `chapter` && e3.pagePosition === 25);
    const evening = React.useMemo(() => isEvening ? eveningNotes(stories, edition.eveningPositions || eveningPos) : [], [isEvening, stories, edition.eveningPositions, eveningPos])
    let trio = evening.filter((e3) => [24, 25, 26].includes(e3.pagePosition || 0));
    let modes = (isEvening
      ? [[`all`, `那晚的三首`, null], [`history`, `已写解读`, evening.length], ...prior ? [[`compare`, `早晚对照`, null]] : []]
      : (isOpening
        ? [[`notes`, `已写解读`, opening.filter((e3) => e3.note).length], [`all`, `原页 97 项`, null]]
        : [
          [`all`, `本期变动`, edition.changes.length],
          [`history`, `历次收录`, edition.songs.length],
          ...prior ? [[`compare`, `对照`, null]] : []
        ]));
    let active = isOpening && mode === `songs` ? `songs` : modes.some((e3) => e3[0] === mode) ? mode : isOpening ? `notes` : `all`;
    let comparing = active === `compare` && prior;
    let query = filter.trim();
    let notesOnly = isOpening && active === `notes`;
    const matchesRow = rowMatcher(query)
    const prompts = React.useMemo(() => isOpening ? storyPrompts.filter(term => {
      const matches = rowMatcher(term)
      return opening.some(row => row.note && matches(row))
    }) : [], [isOpening, opening, storyPrompts])
    let showMissing = notesOnly && parsePosition(query) && !opening.some(row => row.note && matchesRow(row))
    let rows = (isOpening
      ? opening.filter((e3) => active === `all` || (active === `notes` ? e3.note || showMissing : !e3.video))
      : (isEvening ? active === `history` ? evening : trio : active === `history` ? edition.shift ? edition.songs : edition.songs.slice().sort(byObservation) : edition.changes).map(toRow));
    const filtered = !query ? rows : (isEvening && active === 'all' ? evening.map(toRow)
      : edition.shift && active === 'all' ? [...edition.changes, ...edition.shift.pairs.map(pair => pair.after)].map(toRow)
      : rows).filter(matchesRow)
    const pairs = React.useMemo(() => {
      if (!comparing) return []
      const current = isEvening ? evening : edition.shift
        ? [...edition.changes, ...edition.shift.pairs.map(pair => pair.after)].sort((a, b) => a.pagePosition - b.pagePosition)
        : edition.changes
      const previous = prior.opening ? opening : prior.changes.some(isEveningAddition) ? eveningNotes(stories, prior.eveningPositions || eveningPos).map(toRow)
        : prior.shift ? [...prior.changes, ...prior.shift.pairs.map(pair => pair.after)].map(toRow) : prior.changes.map(toRow)
      return compareTracks(current, previous)
    }, [comparing, edition, evening, isEvening, opening, prior, stories, eveningPos])
    const comparisons = query ? pairs.filter(pair => matchesRow(toRow(pair.note)) || pair.previous && matchesRow(pair.previous)) : pairs
    let count = comparing ? comparisons.length : filtered.length;
    function openComparison() {
      setShowLedger(true)
      setFilter('')
      setCompareAt('')
      setMode('compare')
      requestAnimationFrame(() => body.current?.querySelector('.playLedger')?.scrollIntoView({ block: 'start' }))
    }
    function jumpTo(e3) {
      setHighlight(e3), setFilter(``), setMode(`all`), requestAnimationFrame(() => {
        var t3;
        return (t3 = shadow.getElementById(`slot-` + e3)) == null ? void 0 : t3.scrollIntoView({ block: `center` });
      });
    }
    async function openLocal(t3) {
      try {
        if (t3.size > 2e6) throw Error(`文件太大，请选择首日观察文档。`);
        setLocalTracks(parseLocalTracks(await t3.text(), stories, openingCounts)), setError(``), setMode(`all`), setFilter(``), setHighlight(0);
      } catch (e3) {
        setError(e3 instanceof Error ? e3.message : `文件读取失败。`);
      }
    }
    return jsx(`div`, {
          className: `wrap playBody`,
          ref: body,
          children: [
            isEvening && active === `all` && !query && jsx(MorningEvening, { stories, read }),
            single && !showLedger && jsx('section', {
              className: 'changeStory singleUpdate',
              children: [
                !roundHighlights(edition).rename && jsx('div', { className: 'arrival', children: [
                  jsx(Cover, { t: single, labels: coverLabels }),
                  jsx('div', { children: [
                    jsx('div', { className: 'moveDate', children: [
                      jsx('strong', { children: changeNames[single.change] || '本次记录' }),
                      formatPosition(single),
                    ] }),
                    jsx('h2', { children: `《${single.title}》` }),
                    jsx('p', { className: 'moveArtist', children: single.artist }),
                  ] }),
                ] }),
                jsx('div', { className: 'moveFoot', children: [
                  jsx('button', { className: 'readDiscovery', onClick: () => read(single.key), children: '读这篇解读' }),
                  prior && !roundHighlights(edition).rename && jsx('button', { className: 'openCompare', onClick: openComparison, children: '与上次对照' }),
                ] }),
              ],
            }),
            hasGeneralDiff && (!showLedger || active === `all` && !query) &&
              jsx(DiffCard, { edition, read, compare: prior ? openComparison : null, findNote }),
            edition.shift && (!showLedger || active === `all` && !query) &&
              jsx(ShiftCard, { shift: edition.shift, read, compare: openComparison }),
            edition.counts && jsx(`div`, {
              className: `countLine`,
              children: [
                jsx(`div`, {
                  children: [jsx(`span`, { children: isOpening ? `那天上午` : `当时能看到` }), ` `, jsx(`b`, { children: formatCounts(edition.counts) })]
                }),
                isOpening && jsx(`span`, { children: `10:17–10:34 核对` })
              ]
            }),
            jsx('div', {
              className: 'roundTools',
              children: [
                (edition.shift || single || (hasGeneralDiff && (edition.changes.length > 0 || edition.songs.length > 0))) && jsx('button', {
                  'aria-expanded': showLedger, onClick: () => setShowLedger(!showLedger),
                  children: [jsx(ListMusic, { size: 16 }), showLedger ? '收起曲目' : '查看曲目']
                }),
                jsx(FullSnapshotPanel, { edition, read, playlists, curations, ownerNotes }),
                jsx(SourceLinks, { qing: edition.who === QING, playlists }),
              ]
            }),
            showLedger && jsx(`section`, {
              className: `playLedger`,
              children: [
                jsx(`div`, {
                  className: `playControls`,
                  children: [
                    jsx(`div`, {
                      className: `playMode`,
                      role: `group`,
                      "aria-label": `显示范围`,
                      children: modes.map(([e3, t3, n3]) => jsx(`button`, {
                        "aria-pressed": active === e3 || active === `songs` && e3 === `all`,
                        onClick: () => {
                          setMode(String(e3)), setHighlight(0);
                        },
                        children: [e3 === `all` && isOpening && jsx(LayoutGrid, { size: 15 }), t3, n3 != null && jsx(`b`, { children: n3 })]
                      }, e3))
                    }),
                    jsx(`label`, {
                      className: `playSearch`,
                      children: [
                        jsx(Search, { size: 17 }),
                        jsx(`input`, {
                          placeholder: `筛这期的序号、歌名或故事`,
                          value: filter,
                          "aria-label": `在这期歌单中搜索`,
                          onChange: (e3) => {
                            setFilter(e3.target.value), setHighlight(0);
                          }
                        }),
                        filter && jsx(`button`, { "aria-label": `清空歌单搜索`, onClick: () => setFilter(``), children: jsx(Close, { size: 16 }) })
                      ]
                    })
                  ]
                }),
                notesOnly && jsx(`div`, {
                  className: `storyHunt`,
                  role: `group`,
                  "aria-label": `从故事找歌`,
                  children: [
                    jsx(`span`, { children: `从故事找歌` }),
                    prompts.map((e3) => jsx(`button`, {
                      "aria-pressed": query === e3,
                      onClick: () => {
                        setFilter(query === e3 ? `` : e3), setHighlight(0);
                      },
                      children: e3
                    }, e3))
                  ]
                }),
                isOpening && !notesOnly && jsx(`details`, {
                  className: `slotFold`,
                  open: highlight > 0 || localTracks.length > 0 || void 0,
                  children: [
                    jsx(`summary`, {
                      className: `slotSummary`,
                      children: [jsx(`strong`, { children: `首日 97 格原页位置索引与本地核对` }), jsx(`b`, { children: `展开工具` })]
                    }),
                    jsx(`section`, {
                      className: `slotGuide`,
                      "aria-label": `首日位置索引`,
                      children: [
                        jsx(`div`, {
                          className: `guideHead`,
                          children: [
                            jsx(`div`, {
                              className: `legend`,
                              children: [
                                jsx(`span`, { children: [jsx(`i`, { className: `ink` }), `有解读`] }),
                                jsx(`span`, { children: [jsx(`i`, {}), localTracks.length ? `本地曲目` : `还没写到`] }),
                                jsx(`span`, { children: [jsx(`i`, { className: `film` }), `视频`] })
                              ]
                            }),
                            jsx(`label`, {
                              className: `hideFilm`,
                              children: [
                                jsx(`input`, {
                                  type: `checkbox`,
                                  checked: active === `songs`,
                                  onChange: (e3) => setMode(e3.target.checked ? `songs` : `all`)
                                }),
                                `下方只列歌曲`
                              ]
                            })
                          ]
                        }),
                        jsx(`div`, {
                          className: `slotGrid`,
                          children: opening.map((e3) => {
                            var t3, n3;
                            let r3 = ((t3 = e3.note) == null ? void 0 : t3.title) || ((n3 = e3.local) == null ? void 0 : n3.title) || (e3.video ? `视频` : `还没写到`);
                            let i3 = `歌单 #` + e3.pagePosition + (e3.position ? ` · 歌曲第 ` + e3.position + ` 首` : ``) + ` · ` + r3;
                            return jsx(`button`, {
                              onClick: () => jumpTo(e3.pagePosition),
                              className: e3.note ? `ink` : e3.video ? `film` : ``,
                              title: i3,
                              "aria-label": i3,
                              "aria-current": highlight === e3.pagePosition ? `true` : void 0,
                              children: e3.pagePosition
                            }, e3.pagePosition);
                          })
                        }),
                        jsx(`div`, {
                          className: `guideFoot`,
                          children: [
                            jsx(`span`, { children: `点数字就能跳到那一行。视频也占一行。` }),
                            jsx(`input`, {
                              ref: fileInput,
                              type: `file`,
                              hidden: true,
                              accept: `.md,.txt`,
                              onChange: (e3) => {
                                var t3;
                                let n3 = (t3 = e3.target.files) == null ? void 0 : t3[0];
                                e3.target.value = ``, n3 && openLocal(n3);
                              }
                            }),
                            localTracks.length ? jsx(`button`, { onClick: () => {
                              setLocalTracks([]), setError(``), setFilter(``);
                            }, children: [jsx(Close, { size: 15 }), `关闭本地曲目表`] }) : jsx(`button`, {
                              onClick: () => {
                                var e3;
                                return (e3 = fileInput.current) == null ? void 0 : e3.click();
                              },
                              children: [jsx(FolderOpen, { size: 16 }), `打开本地曲目表`]
                            })
                          ]
                        }),
                        jsx(`p`, {
                          className: `localHelp`,
                          role: `status`,
                          children: localTracks.length ? `已载入首日 93 首歌，仅此页可见。关闭或刷新后清除。` : `可在本机打开首日观察文档（.md），文件不会上传。`
                        }),
                        error && jsx(`p`, { className: `fileError`, role: `alert`, children: error })
                      ]
                    })
                  ]
                }),
                isEvening && !query && jsx(`p`, {
                  className: `editionHelp`,
                  children: comparing ? `对照上午和晚上的歌单。横线表示那次没记下位置。` : active === `history` ? `晚上能翻到第 98 行。这里按晚上的顺序排，点进解读还能看见上午的编号。` : `晚上能翻到第 98 行。这三首刚好挨着，点开就能读。`
                }),
                comparing && jsx(`label`, {
                  className: `compareWhen`,
                  children: [
                    `对照日期`,
                    jsx(`select`, {
                      value: prior.at,
                      onChange: (e3) => setCompareAt(e3.target.value),
                      children: earlier.map((e3) => jsx(`option`, { value: e3.at, children: e3.label }, e3.at))
                    })
                  ]
                }),
                (!isEvening || query) && jsx(`p`, {
                  className: `playExplain`,
                  role: `status`,
                  children: [
                    (query
                      ? `找到 ` + count + ` 条记录。`
                      : (notesOnly
                        ? `这里只列写过解读的歌。`
                        : isOpening ? `` : active === `history` ? edition.shift ? "显示已收录解读，顺延项按本期原页编号。" : `按收录时间从新到旧排列，编号取自各期原页。` : comparing ? edition.shift ? "只对照已公开的解读。横线表示该期没有可核对的位置。" : `空白的地方，那次没记下位置。` : `只列这次核实的内容，编号取自当时的原页。`)),
                    ` `,
                    jsx(`span`, { children: isOpening ? `搜「92」看第 92 行，搜「92首」只数歌。` : `搜「26」看第 26 行，搜「26首」只数歌。` })
                  ]
                }),
                comparing ? jsx(`div`, {
                  className: `compareTable`,
                  children: [
                    jsx(`div`, {
                      className: `comparison heading`,
                      children: [
                        jsx(`span`, { children: `本期曲目` }),
                        jsx(`span`, { children: prior.label.slice(5) }),
                        jsx(`span`, { children: edition.label.slice(5) })
                      ]
                    }),
                    comparisons.map(({ note: e3, previous: n3 }) => {
                      let isFirst = !!(edition.shift && edition.shift.item.key === e3.key && !edition.shift.seen);
                      let delta = n3 && n3.pagePosition && e3.pagePosition && e3.pagePosition > n3.pagePosition ? e3.pagePosition - n3.pagePosition : 0;
                      return jsx(`button`, {
                        className: `comparison` + (isFirst || isEveningAddition(e3) ? ` isNew` : delta ? ` isMoved` : ``),
                        onClick: () => read(e3.key),
                        children: [
                          jsx(`span`, {
                            children: [
                              jsx(`strong`, { children: e3.title }),
                              jsx(`small`, { children: e3.artist }),
                              isFirst ? jsx(`em`, { className: `badgeNew`, children: `首次出现` }) : e3.change ? jsx(`em`, { children: changeNames[e3.change] }) : delta ? jsx(`em`, { className: `badgeShift`, children: `顺延 +` + delta }) : null
                            ]
                          }),
                          n3 ? jsx(Sequence, { row: n3 }) : jsx(`span`, { children: `—` }),
                          e3.change === `removed` ? jsx(`span`, { children: `已移出` }) : jsx(Sequence, { row: e3 })
                        ]
                      }, e3.key);
                    })
                  ]
                }) : jsx(Fragment, {
                  children: [
                    jsx(`div`, {
                      className: notesOnly ? `playCols hasStory` : `playCols`,
                      "aria-hidden": true,
                      children: [
                        jsx(`span`, { children: `编号` }),
                        jsx(`span`, { children: notesOnly ? `歌曲与故事` : `曲目` }),
                        jsx(`span`, { children: notesOnly ? `主题` : `歌手` }),
                        jsx(`span`, { children: isOpening || isEvening ? `解读` : `收录记录` })
                      ]
                    }),
                    jsx(`ul`, {
                      className: `songRows`,
                      "aria-label": `曲目列表`,
                      children: filtered.map((e3) => jsx(`li`, {
                        id: isOpening ? `slot-` + e3.pagePosition : void 0,
                        className: isOpening && highlight === e3.pagePosition ? `pointed` : ``,
                        children: jsx(SongRow, { row: e3, read, round: edition.at, detail: notesOnly, coverLabels })
                      }, isOpening ? e3.pagePosition : e3.note.key))
                    })
                  ]
                }),
                !count && jsx(`div`, {
                  className: `playEmpty`,
                  children: isOpening && active !== `all` && opening.some(matchesRow) ? jsx(`button`, { onClick: () => setMode(`all`), children: [`去歌单里找 `, jsx(ChevronRight, { size: 15 })] }) : jsx(Fragment, {
                    children: [parsePosition(query) ? `这里还没写到那一行。` : `没找到这首歌。`, query && jsx(`button`, { onClick: () => setFilter(``), children: `清空搜索` })]
                  })
                })
              ]
            }),
            showLedger && showJump && count > 10 && jsx(`button`, {
              className: `goIndex`,
              onClick: () => {
                var e3;
                return (e3 = body.current) == null ? void 0 : e3.scrollIntoView({ block: `start` });
              },
              children: [jsx(ArrowUp, { size: 15 }), isOpening && !notesOnly ? `位置索引` : `回到筛选`]
            })
          ]
    });
  }

  function ShareBar({ title, detail = false, url = MUSIC_URL }) {
    var r2;
    let [copied, setCopied] = React.useState(false);
    let [manual, setManual] = React.useState(false);
    let dialog = React.useRef(null);
    let field = React.useRef(null);
    let timer = React.useRef(void 0);
    let canShare = typeof navigator < `u` && typeof navigator.share == `function`;
    React.useEffect(() => {
      var e3;
      return setCopied(false), setManual(false), (e3 = dialog.current) == null || e3.close(), () => {
        window.clearTimeout(timer.current);
      };
    }, [url]);
    function showLink(e3 = false) {
      var t3, n3;
      setManual(e3), (t3 = dialog.current) != null && t3.open || (n3 = dialog.current) == null || n3.showModal(), e3 && requestAnimationFrame(() => {
        var e4, t4;
        (e4 = field.current) == null || e4.focus(), (t4 = field.current) == null || t4.select();
      });
    }
    async function copy() {
      try {
        var e3;
        if (!((e3 = navigator.clipboard) != null && e3.writeText)) throw Error();
        await navigator.clipboard.writeText(url), setManual(false), setCopied(true), window.clearTimeout(timer.current), timer.current = window.setTimeout(() => setCopied(false), 2400);
      } catch {
        showLink(true);
      }
    }
    async function share() {
      if (!canShare) {
        showLink();
        return;
      }
      try {
        await navigator.share({ title, url });
      } catch (e3) {
        (e3 == null ? void 0 : e3.name) !== `AbortError` && showLink();
      }
    }
    return jsx(`div`, {
      className: `shareBar` + (detail ? ` articleShare` : ``),
      children: [
        jsx(`button`, {
          type: `button`,
          onClick: share,
          className: `forwardLink`,
          "aria-label": `分享听歌记`,
          title: `分享听歌记`,
          children: [jsx(Share, { size: 18 }), jsx(`span`, { children: `分享听歌记` })]
        }),
        jsx(`button`, {
          type: `button`,
          onClick: copy,
          "aria-label": `复制链接`,
          title: `复制链接`,
          children: [copied ? jsx(Check, { size: 18 }) : jsx(LinkIcon, { size: 18 }), jsx(`span`, { children: copied ? `已复制` : `复制链接` })]
        }),
        jsx(`div`, {
          role: `status`,
          "aria-live": `polite`,
          className: `feedbackCopy`,
          children: copied && !((r2 = dialog.current) != null && r2.open) ? `链接已复制` : ``
        }),
        jsx(`dialog`, {
          "aria-label": `分享链接`,
          ref: dialog,
          className: `shareSheet`,
          onClose: () => {
            setManual(false);
          },
          onClick: (e3) => {
            e3.target === dialog.current && dialog.current.close();
          },
          children: jsx(`section`, {
            children: [
              jsx(`div`, {
                children: [
                  jsx(`h3`, { children: `分享听歌记` }),
                  jsx(`button`, {
                    type: `button`,
                    className: `endShare`,
                    onClick: () => {
                      var e3;
                      return (e3 = dialog.current) == null ? void 0 : e3.close();
                    },
                    "aria-label": `关闭分享`,
                    children: jsx(Close, { size: 20 })
                  })
                ]
              }),
              jsx(`p`, { children: title }),
              jsx(`input`, {
                "aria-label": `公开链接`,
                value: url,
                ref: field,
                readOnly: true,
                onFocus: (e3) => e3.target.select(),
                onClick: (e3) => e3.currentTarget.select()
              }),
              jsx(`button`, {
                type: `button`,
                onClick: copy,
                className: `copyHere`,
                children: [copied ? jsx(Check, { size: 17 }) : jsx(LinkIcon, { size: 17 }), copied ? `已复制` : `复制链接`]
              }),
              jsx(`div`, { role: `status`, children: manual ? `请选中上方网址，使用设备的复制功能。` : copied ? `链接已复制，可以发给朋友了。` : `链接打开听歌记首页。` })
            ]
          })
        })
      ]
    });
  }

  function Feedback({ stories, initial }) {
    var n2;
    let note = stories.find((e3) => e3.key === initial);
    let [copied, setCopied] = React.useState(false);
    let label = note ? `《春至》解读 · ` + ownerOf(note) + ` · ` + formatPosition(note) + `《` + note.title + `》 · ` + note.artist : `《春至 · 纯稚听歌记》阅读版`;
    return jsx(`section`, {
      className: `reading`,
      children: [
        jsx(`h3`, { children: label }),
        jsx(`p`, { children: `想补署名、改错或撤下内容，可以匿名告诉站主。记得带上歌名。` }),
        jsx(`div`, {
          className: `links`,
          children: [
            jsx(`a`, {
              href: `../about/#feedback`,
              children: `去关于与纠错页留言 →`
            }),
            ((n2 = navigator.clipboard) == null ? void 0 : n2.writeText) && jsx(`button`, {
              className: `read`,
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(label), setCopied(true);
                } catch {
                  setCopied(false);
                }
              },
              children: copied ? `已复制` : `复制解读标题`
            })
          ]
        }),
        jsx(`p`, { children: `不用留下联系方式，也请别贴私人聊天记录。` })
      ]
    });
  }

  const external = { target: `_blank`, rel: `noopener noreferrer` };
  const owners = [`全部`, `白小纯`, `青稚`, GUEST];
  const filterFor = (e2) => e2 === `pel` ? GUEST : e2 === `qingzhi` ? `青稚` : e2 === `bai` ? `白小纯` : `全部`;

  function Rank({ song, detail = false }) {
    var n2;
    if (song.previousPagePosition) return jsx('span', {
      className: 'rankGroup', title: formatDay(song.date) + ' · ' + formatPosition(song),
      children: jsx('strong', { children: positionChange(song) }),
    })
    if (!song.pagePosition && !song.position) return null;
    let also = (n2 = qingEntry(song)) == null ? void 0 : n2.also;
    return jsx(`span`, {
      className: `rankGroup`,
      title: formatDay(song.date) + ` · ` + formatPosition(song),
      children: [
        jsx(`span`, {
          className: `songPosition`,
          children: song.pagePosition ? jsx(`strong`, { children: [`#`, song.pagePosition, also ? ` · #` + also : ``] }) : `第 ` + song.position + ` 首`
        }),
        detail && song.position && song.pagePosition !== song.position && jsx(`span`, { className: `rankAlt`, children: [`第 `, song.position, ` 首歌`] })
      ]
    });
  }

  var dialogTitles = { detail: `单曲解读`, info: `关于纯稚听歌记`, feedback: `纠错与侵权反馈`, search: `搜索曲目与解读`, artwork: `海边共听原画` };

  function DuoEchoes({ findNote, read, echoes = [], coverLabels = {} }) {
    let [index, setIndex] = React.useState(0);
    if (!echoes.length) return null;
    let choice = echoes[index] || echoes[0];
    let rows = choice.rows.map(([t3, n3]) => [findNote(t3), n3]).filter(([e3]) => !!e3);
    return rows.length ? jsx(`section`, {
      className: `changeStory echoHub`,
      "aria-label": `双人歌单呼应`,
      children: [
        jsx(`div`, {
          className: `echoHead`,
          children: [
            jsx(`span`, { className: `echoTitle`, children: `双人歌单呼应 · 两边一起读` }),
            jsx(`div`, {
              className: `echoTabs`,
              role: `group`,
              "aria-label": `选择呼应组合`,
              children: echoes.map((e3, t3) => jsx(`button`, { type: `button`, "aria-pressed": index === t3, onClick: () => setIndex(t3), children: e3.label }, e3.label))
            })
          ]
        }),
        jsx(`h2`, { "aria-live": `polite`, children: choice.headline }),
        jsx(`div`, {
          className: `echoCards` + (rows.length === 3 ? ` three` : ``),
          children: rows.map(([e3, n3]) => jsx(`button`, {
            type: `button`,
            className: `echoItem`,
            onClick: () => read(e3.key),
            children: [
              jsx(Cover, { t: e3, small: true, labels: coverLabels }),
              jsx(`span`, {
                className: `echoCopy`,
                children: [
                  jsx(`small`, { children: n3 }),
                  jsx(`strong`, { children: e3.title }),
                  jsx(`span`, { children: e3.artist })
                ]
              }),
              jsx(`span`, { className: `echoGo`, children: `读解读 →` })
            ]
          }, e3.key))
        })
      ]
    }) : null;
  }

  function Music({ index: musicIndex, allNotes: notesInput, today, initial }) {
    const {useMemo, useState, useRef, useEffect} = React
    const isObjInit = Boolean(initial && typeof initial === 'object')
    const [page, selection, kind, id] = isObjInit ? [] : String(initial || 'playlist').split('/')
    const firstOwner = isObjInit
      ? (initial.owner || '全部')
      : (page === 'journal' ? filterFor(selection) : '全部')
    const firstKey = isObjInit
      ? (initial.noteKey || '')
      : (page === 'journal' && firstOwner === '全部' ? selection : page === 'playlist' && kind === 'note' ? id : '')
    const firstVersion = isObjInit
      ? (initial.snapshotId || '')
      : (page === 'playlist' && selection && selection !== 'latest' ? selection : '')
    const firstPlaylist = isObjInit
      ? (initial.tab !== 'journal')
      : (page !== 'journal' && page !== 'pairs')
    const firstModal = firstKey
      ? 'detail'
      : isObjInit
        ? (initial.modal || '')
        : (['info', 'search', 'feedback'].includes(page) ? page : '')
    const [playlist, setPlaylist] = useState(firstPlaylist)
    const [version, choose] = useState(firstVersion)
    const [visit, setVisit] = useState(0)
    const [owner, setOwner] = useState(firstOwner)
    const [topic, setTopic] = useState('全部主题')
    const [expandedDates, setExpanded] = useState(null)
    const [feedbackTarget, setFeedbackTarget] = useState('整站')
    const [modal, setModal] = useState(firstModal)
    const [key, setKey] = useState(firstKey || '')
    const [previousModal, setPreviousModal] = useState('')
    const [searchText, setSearchText] = useState('')
    const [zoomed, setZoomed] = useState(false)
    const dialog = useRef(null)
    const inside = useRef(null)
    const artScene = useRef(null)
    const searchScroll = useRef(0)
    const playlists = musicIndex?.playlists || {}
    const qingUrl = playlists.qing?.url || DEFAULT_QING_URL
    const baiUrl = playlists.bai?.url || DEFAULT_BAI_URL
    const curations = musicIndex?.curations || {}
    const coverLabels = curations.coverLabels || {}
    const lastCheck = musicIndex?.checks?.[0] || null
    const openingCounts = useMemo(() => openingCountsFor(musicIndex), [musicIndex])
    const eveningPos = useMemo(() => eveningPositionsFor(musicIndex), [musicIndex])
    const notes = useMemo(() => notesInput || [], [notesInput])
    const bai = useMemo(() => notes.filter(entry => playlistOwner(entry) === BAI), [notes])
    const guest = useMemo(() => notes.filter(isGuest), [notes])
    const editions = useMemo(() => snapshots(musicIndex, notes), [musicIndex, notes])
    const moves = useMemo(() => shiftIndex(bai, editions), [bai, editions])
    const newest = editions.filter(entry => entry.latest)
    const latestArticle = newest.length === 1 && (
      newest[0].feature ||
      (newest[0].diff?.focusKey && { key: newest[0].diff.focusKey }) ||
      (newest[0].changes.length === 1 && newest[0].changes[0])
    )
    const byOwner = useMemo(() => owner === '全部' ? notes : notes.filter(entry => ownerOf(entry) === owner), [notes, owner])
    const topics = useMemo(() => ['全部主题', ...new Set(byOwner.map(entry => entry.group))], [byOwner])
    const byKey = useMemo(() => {
      const idx = new Map()
      for (const entry of notes) if (!idx.has(entry.key)) idx.set(entry.key, entry)
      return idx
    }, [notes])
    const findNote = value => byKey.get(value)
    const note = findNote(key)
    const qingNote = qingEntry(note)
    const evening = useMemo(() => eveningNotes(bai, eveningPos), [bai, eveningPos])
    const eveningPair = note && evening.find(entry => entry.key === note.key && entry.pagePosition !== note.pagePosition)
    const days = useMemo(() => {
      const groups = new Map()
      for (const entry of byOwner) {
        if (topic !== topics[0] && entry.group !== topic) continue
        if (!groups.has(entry.date)) groups.set(entry.date, [])
        groups.get(entry.date).push(entry)
      }
      return [...groups]
    }, [byOwner, topic, topics])
    const expanded = expandedDates ?? days.slice(0, 3).map(([date]) => date)
    const query = normalize(searchText)
    const position = parsePosition(query)
    const matches = (modal !== 'search'
      ? []
      : notes.filter(entry => {
        if (owners.includes(query) && query !== '全部') return ownerOf(entry) === query
        if (matchesStory(entry, query, position)) return true
        return position?.field === 'pagePosition' && (
          evening.some(item => item.key === entry.key && item.pagePosition === position.value) ||
          moves.follow.get(entry.key)?.after.pagePosition === position.value)
      }))
    function selectOwner(value) {
      setOwner(value)
      setTopic('全部主题')
      setExpanded(null)
    }
    function switchTab(isPlaylist) {
      setPlaylist(isPlaylist)
      setModal('')
      setPreviousModal('')
    }
    function showSnapshot(value) {
      choose(value)
      switchTab(true)
      toTop()
    }
    useEffect(() => {
      const navigate = ({ detail }) => {
        if (!detail) return
        if (typeof detail === 'string') {
          if (detail === 'playlist') {
            choose('')
            setVisit(n => n + 1)
          }
          switchTab(detail === 'playlist')
          return
        }
        if (detail.closeModal) {
          setModal('')
          setPreviousModal('')
          return
        }
        if (detail.snapshotId) {
          choose(detail.snapshotId)
          setPlaylist(true)
        } else if (detail.tab === 'playlist') {
          choose('')
          setVisit(n => n + 1)
          setPlaylist(true)
        } else if (detail.tab === 'journal') {
          if (detail.owner) selectOwner(detail.owner)
          setPlaylist(false)
        }
        if (detail.noteKey) {
          setPreviousModal('')
          setKey(detail.noteKey)
          setModal('detail')
        } else if (detail.modal) {
          setPreviousModal('')
          setModal(detail.modal)
        } else {
          setModal('')
          setPreviousModal('')
        }
        toTop()
      }
      shadow.addEventListener('music-tab', navigate)
      return () => shadow.removeEventListener('music-tab', navigate)
    }, [])
    function showEvening() {
      const eveningRound = editions.find(entry => entry.eveningPositions)
      showSnapshot(eveningRound ? eveningRound.id : versionOf(EVENING))
    }
    function expandAll() {
      selectOwner('全部')
      setExpanded([...new Set(notes.map(entry => entry.date))])
      shadow.getElementById('stories')?.scrollIntoView({block:'start'})
    }
    function open(view, value = '') {
      if (view === 'detail' && modal === 'search') {
        setPreviousModal('search')
        searchScroll.current = inside.current.scrollTop
      } else if (view !== 'detail') setPreviousModal('')
      if (view === 'feedback') setFeedbackTarget(value || '整站')
      if (view === 'search') setSearchText('')
      if (view === 'detail') setKey(value)
      if (view !== 'artwork') setZoomed(false)
      setModal(view)
    }
    function toggleZoom() {
      setZoomed(prev => {
        const next = !prev
        requestAnimationFrame(() => {
          const box = artScene.current
          if (!box) return
          box.scrollLeft = next ? box.scrollWidth * 0.72 - box.clientWidth * 0.5 : 0
          box.scrollTop = next ? box.scrollHeight * 0.48 - box.clientHeight * 0.5 : 0
        })
        return next
      })
    }
    function read(value) {
      open('detail', value)
    }
    function backToSearch() {
      setModal('search')
      setPreviousModal('')
      requestAnimationFrame(() => inside.current?.scrollTo(0, searchScroll.current))
    }
    useEffect(() => {
      const sheet = dialog.current
      if (!modal) return sheet.close()
      if (!sheet.open) sheet.showModal()
      inside.current.scrollTo(0, 0)
      if (modal === 'search') sheet.querySelector('input')?.focus()
      else sheet.querySelector('button')?.focus({ preventScroll: true })
    }, [modal, key])
    function miniRow(e3) {
      let t3 = (modal === `search` && (position == null ? void 0 : position.field) === `pagePosition`
        ? evening.find((t4) => e3.key === t4.key && t4.pagePosition === position.value) || (moves.follow.get(e3.key)?.after.pagePosition === position.value ? moves.follow.get(e3.key).after : void 0)
        : void 0);
      return jsx(`div`, {
        className: `row mini`,
        children: jsx(`button`, {
          onClick: () => read(e3.key),
          children: [
            jsx(Cover, { t: e3, small: true, labels: coverLabels }),
            jsx(`span`, {
              className: `titles`,
              children: [
                jsx(`b`, { children: e3.title }),
                jsx(`small`, {
                  children: [
                    ownerOf(e3),
                    ` · `,
                    e3.artist,
                    t3 && t3.pagePosition !== e3.pagePosition ? " · " + formatTime(t3.observedAt).slice(5) : ``
                  ]
                })
              ]
            }),
            jsx(Rank, { song: t3 || e3 }),
            !e3.pagePosition && !e3.position && !e3.previousPagePosition && jsx(`span`, { className: `annotated`, children: jsx(BookOpen, { size: 16 }) })
          ]
        })
      }, e3.key);
    }
    const visibleTabs = owners;
    return jsx(Fragment, {
      children: [
        jsx('header', {
          className: 'musicHero',
          children: [
            jsx('div', {
              className: 'heroScene',
              children: [
                jsx('img', {
                  className: 'heroArt',
                  src: COAST_MD,
                  srcSet: `${COAST_SM} 780w, ${COAST_MD} 1200w`,
                  sizes: '(max-width: 760px) 480px, 640px',
                  width: 1200,
                  height: 400,
                  decoding: 'async',
                  alt: '',
                  onClick: () => open('artwork'),
                }),
                jsx('div', {
                  className: 'musicTitle',
                  children: [
                    jsx('h1', { children: '纯稚听歌记' }),
                    jsx('span', { children: notes.length + ' 篇解读' }),
                    jsx('p', { className: 'heroLead', children: '白小纯 × 青稚 · 公开歌单轨迹与单曲解读' }),
                  ]
                }),
              ]
            }),
            jsx('div', {
              className: 'heroDock',
              children: [
                jsx(Tabs, { playlist, switchTab }),
                jsx('button', {
                  type: 'button',
                  className: 'artOpen',
                  onClick: () => open('artwork'),
                  'aria-label': '打开海边共听背影原画，放大看细节',
                  children: [jsx('span', { children: '海边' }), '原画 ↗'],
                })
              ]
            })
          ]
        }),
        jsx('section', {
          role: 'tabpanel',
          id: 'playlist-panel',
          'aria-labelledby': 'playlist-tab',
          hidden: !playlist,
          children: playlist && jsx(Playlist, {
            editions, bai, notes, read, version, choose, playlists, curations, openingCounts, eveningPos, lastCheck, findNote,
          }, visit + ':' + (editions[0]?.id || ''))
        }),
        jsx('section', {
          role: 'tabpanel',
          id: 'journal-panel',
          'aria-labelledby': 'journal-tab',
          hidden: playlist,
          children: !playlist && jsx('div', {
            className: 'journalMain',
            children: [
              newest.length > 0 && jsx(`section`, {
                className: `trajStrip`,
                "aria-label": `最新歌单轨迹`,
                children: [
                  jsx(`div`, {
                    className: `trajInfo`,
                    children: [
                      jsx(`strong`, { children: `最新轨迹` }),
                      jsx('span', { children: newest.map(entry => {
                        const { who, shift, feature, diff } = entry
                        const { rename, reading } = roundHighlights(entry)
                        if (rename) return who + '的歌单 · #' + rename.pos + ' 从「' + rename.before.title +
                          '」变为《' + rename.after.title + '》。' + reading
                        return who + '的歌单 · ' + roundTitle(entry) +
                          (feature ? `，${feature.detail}` : shift ? `，原 ${shift.first}–${shift.last} 项顺延至 ${shift.to}–${shift.end}` : diff?.detail ? `，${diff.detail}` : '')
                      }).join('；') })
                    ]
                  }),
                  jsx(`div`, {
                    className: `trajActions`,
                    children: [
                      latestArticle && jsx(`button`, { type: `button`, onClick: () => read(latestArticle.key), children: `读解读` }),
                      jsx(`button`, {
                        type: `button`,
                        className: `goTraj`,
                        onClick: () => {
                          showSnapshot('')
                        },
                        children: `去歌单轨迹 →`
                      })
                    ]
                  })
                ]
              }),
              (owner === `全部` || owner === owners[3]) && topic === topics[0] && jsx(DuoEchoes, { findNote, read, echoes: curations.echoes, coverLabels }),
              jsx(`div`, {
                className: `journalHead`,
                id: `stories`,
                children: [
                  jsx(`div`, {
                    className: `whoTabs`,
                    role: `group`,
                    "aria-label": `按人物筛选解读`,
                    children: visibleTabs.map((e3) => jsx(`button`, {
                      "aria-pressed": owner === e3,
                      onClick: () => selectOwner(e3),
                      children: [e3, jsx(`small`, { children: e3 === `全部` ? notes.length : notes.filter((t3) => ownerOf(t3) === e3).length })]
                    }, e3))
                  }),
                  jsx('button', {className:'expandAll', onClick: expandAll, children:'展开全部解读'}),
                  jsx(`label`, {
                    className: `sort`,
                    children: jsx(`select`, {
                      "aria-label": `按主题筛选`,
                      value: topic,
                      onChange: (e3) => {
                        setTopic(e3.target.value), setExpanded(null);
                      },
                      children: topics.map((e3) => jsx(`option`, { children: e3 }, e3))
                    })
                  })
                ]
              }),
              jsx(`div`, {
                className: `columns`,
                children: [
                  jsx(`section`, {
                    className: `timeline`,
                    "aria-label": `解读时间线`,
                    children: [
                      topic === topics[0] && jsx(ReadingDays, { stories: byOwner, today, key: owner }),
                      days.map(([e3, t3]) => {
                        let n3 = expanded.includes(e3);
                        let r2 = n3 || topic !== topics[0] ? t3 : t3.slice(0, 6);
                        return jsx(`div`, {
                          className: `day`,
                          id: `date-` + e3,
                          children: [
                            jsx(`div`, {
                              className: `daytop`,
                              children: [
                                jsx(`span`, { className: `dot` }),
                                jsx(`h2`, { children: formatDay(e3) }),
                                jsx(`span`, {
                                  className: `badge`,
                                  children: [new Set(t3.map(ownerOf)).size === 1 ? ownerOf(t3[0]) + ` · ` : ``, t3.length, ` 篇`]
                                })
                              ]
                            }),
                            jsx(`div`, {
                              className: `cards`,
                              children: [
                                ` `,
                                r2.map((e4, t4) => jsx(`div`, {
                                  children: [
                                    (t4 === 0 || e4.observedAt !== r2[t4 - 1].observedAt) && jsx(`div`, {
                                      className: `editionKicker`,
                                      children: e4.observedAt ? jsx(`time`, {
                                        dateTime: e4.observedAt,
                                        children: e4.observedAt.slice(11, r2.some((o2) => o2.observedAt && o2.observedAt !== e4.observedAt && o2.observedAt.slice(0, 16) === e4.observedAt.slice(0, 16)) ? 19 : 16) + ` · 北京时间` + (e4.observedAt === `2026-12-14T10:17:24+08:00` ? ` · 从「24 春」写起` : ``)
                                      }) : jsx(`span`, { children: `当日收录 · 具体时间未记` })
                                    }),
                                    jsx(`article`, {
                                      className: `note` + (moves.byKey.has(e4.key) ? ` isFresh` : ``),
                                      children: jsx(`button`, {
                                        className: `story`,
                                        onClick: () => read(e4.key),
                                        children: [
                                          jsx(Cover, { t: e4, labels: coverLabels }),
                                          jsx(`span`, {
                                            className: `copy`,
                                            children: [
                                              jsx(`span`, {
                                                className: `labels`,
                                                children: [
                                                  jsx(`span`, { className: `author` + (qingEntry(e4) ? ` jade` : ``), children: ownerOf(e4) }),
                                                  jsx(Rank, { song: e4 }),
                                                  moves.byKey.has(e4.key) && jsx(`span`, {
                                                    className: `tag freshTag`,
                                                    children: moves.byKey.get(e4.key).item.change === `returned` ? `再次出现` : moves.byKey.get(e4.key).seen ? `位置变化` : `首次出现`
                                                  }),
                                                  jsx(`span`, { className: `tag`, children: isGuest(e4) ? `诚C` : isEveningAddition(e4) ? `晚上再看` : e4.group })
                                                ]
                                              }),
                                              jsx(`span`, { className: `trackTitle`, children: [e4.title, ` `, jsx(`span`, { children: e4.artist })] }),
                                              jsx(`span`, { className: `lead`, children: summaryOf(e4) }),
                                              jsx(ShiftBrief, { note: e4, index: moves }),
                                              jsx(`span`, { className: `read`, children: `读解读 →` })
                                            ]
                                          })
                                        ]
                                      })
                                    })
                                  ]
                                }, e4.key))
                              ]
                            }),
                            t3.length > 6 && topic === topics[0] && jsx(`div`, {
                              className: `center`,
                              children: jsx(`button`, {
                                className: `more`,
                                onClick: () => {
                                  var t4;
                                  setExpanded(n3 ? expanded.filter((t5) => t5 !== e3) : [...expanded, e3]), n3 && ((t4 = shadow.getElementById(`date-` + e3)) == null || t4.scrollIntoView());
                                },
                                children: n3 ? `收起这一天` : `再读 ` + (t3.length - 6) + ` 篇`
                              })
                            })
                          ]
                        }, e3);
                      }),
                      !days.length && jsx(`p`, { children: `这个主题还没有解读。` })
                    ]
                  }),
                  jsx(`aside`, {
                    children: jsx(`section`, {
                      className: `sheet`,
                      children: [
                        jsx(`div`, {
                          className: `sheetTop`,
                          children: [
                            jsx(`h3`, { children: [jsx(ListMusic, {}), owner === `青稚` ? `青稚重点曲目` : owner === `白小纯` ? `白小纯重点曲目` : `重点曲目速查`] }),
                            jsx(`button`, { onClick: () => open(`search`), children: `找一首歌` })
                          ]
                        }),
                        jsx(`div`, {
                          className: `updated`,
                          children: [jsx(MusicIcon, { size: 15 }), owner === `青稚` ? `从十七岁，读到一场球` : owner === `白小纯` ? `从最新发现读回夺冠那年` : `从新发现读回 24《春》`]
                        }),
                        [...new Set([
                          ...newest.filter(entry => (entry.feature || entry.diff?.focusKey || entry.changes.length === 1) && (owner === '全部' || owner === entry.who))
                            .map(entry => entry.feature?.key || entry.diff?.focusKey || entry.changes[0]?.key)
                            .filter(Boolean),
                          ...(owner === QING ? (curations.featured?.qing || ['q1', 'q12', 'q13', 'q14', 'q26', 'q84']) :
                            owner === BAI ? (curations.featured?.bai || ['spring', 'chapter', 'petals', 'patience', 'visitor']) :
                              (curations.featured?.all || ['spring', 'q1', 'chapter', 'q26', 'december']))
                        ])].map(findNote).filter(Boolean).map(miniRow),
                        jsx(`div`, {
                          className: `sheetFoot`,
                          children: [
                            jsx(`span`, { children: `编号取自当时的原页` }),
                            jsx(`button`, { onClick: () => {
                              switchTab(true);
                              toTop()
                            }, children: `看歌单轨迹 →` })
                          ]
                        })
                      ]
                    })
                  })
                ]
              })
            ]
          })
        }),
        jsx('footer', {
          children: [
            jsx(ShareBar, { title: '春至 · 纯稚听歌记' }),
            jsx('button', { onClick: () => open('feedback'), children: '纠错或申请撤下' }),
            jsx('button', { onClick: () => open('info'), children: '关于听歌记' }),
            jsx('button', { onClick: toTop, children: '回到顶部' })
          ]
        }),
        jsx('dialog',  {
          ref: dialog,
          className: modal === 'artwork' ? 'artDialog' : void 0,
          onClose: () => {
            if (!dialog.current?.open) open('')
          },
          onCancel: (e3) => {
            e3.preventDefault(), open(``);
          },
          onClick: (e3) => {
            e3.target === dialog.current && open(``);
          },
          "aria-label": dialogTitles[modal],
          children: [
            jsx(`div`, {
              className: `dtop`,
              children: [
                modal === `detail` && playlist && !previousModal ? jsx(`button`, { className: `back`, onClick: () => open(``), children: `返回歌单轨迹` }) : modal === `detail` && previousModal ? jsx(`button`, { className: `back`, onClick: backToSearch, children: `返回搜索` }) : jsx(`b`, { children: dialogTitles[modal] }),
                jsx(`button`, { onClick: () => open(``), "aria-label": `关闭`, children: jsx(Close, {}) })
              ]
            }),
            jsx(`div`, {
              ref: inside,
              className: `inside`,
              children: modal === `artwork` ? jsx(`section`, {
                className: `artPanorama`,
                children: [
                  jsx(`div`, {
                    ref: artScene,
                    className: `artScene`,
                    children: jsx(`img`, {
                      src: COAST_FULL,
                      width: 2172,
                      height: 724,
                      className: zoomed ? `near` : void 0,
                      alt: COAST_ALT,
                      onClick: toggleZoom,
                    })
                  }),
                  jsx(`div`, {
                    className: `artControls`,
                    children: [
                      jsx(`p`, { className: `artCaption`, children: `白衣 1 号与青衣 8 号并肩坐在海堤上，共戴一副有线耳机看海。` }),
                      jsx(`button`, {
                        type: `button`,
                        className: `artZoom`,
                        'aria-pressed': zoomed,
                        onClick: toggleZoom,
                        children: zoomed ? `看完整画幅 −` : `放大看耳机细节 ＋`,
                      })
                    ]
                  })
                ]
              }) : modal === `feedback` ? jsx(Feedback, { stories: notes, initial: feedbackTarget }) : modal === `search` ? jsx(Fragment, {
                children: [
                  jsx(`label`, {
                    className: `field`,
                    children: [
                      jsx(Search, { size: 19 }),
                      jsx(`input`, {
                        "aria-label": `搜索曲目与解读`,
                        value: searchText,
                        onChange: (e3) => setSearchText(e3.target.value),
                        placeholder: `搜歌名、歌手、选手或编号`
                      }),
                      searchText && jsx(`button`, { "aria-label": `清空搜索`, onClick: () => setSearchText(``), children: jsx(Close, { size: 17 }) })
                    ]
                  }),
                  jsx(`p`, { className: `muted`, children: searchText ? `找到 ` + matches.length + ` 篇` : `` + searchTip }),
                  matches.map(miniRow),
                  !matches.length && jsx(`div`, { className: `empty`, children: noResults(position, days.length === 1 && days[0][0] === `2026-12-14`, openingCounts) })
                ]
              }) : modal === `info` ? jsx(`section`, {
                className: `reading`,
                children: [
                  jsx(`h3`, { children: `为什么叫「春至」？` }),
                  jsx(`p`, {
                    children: `「春至」，念快了，就听见了「纯稚」。2024 年 5 月 19 日，白小纯和青稚一起捧起春季赛的奖杯；过了两年，有人翻到白小纯的歌单，陈文非的《春》旁边刚好写着 24。比赛结束那天，谁能想到两年后我们还会为了一个「春」字把歌单翻来翻去——好在开站那天早上，我们记下来了。`
                  }),
                  jsx(`button`, { className: `read`, onClick: () => read(`spring`), children: `读第一篇《春》 →` }),
                  jsx(`h3`, { children: `为什么要记歌单轨迹` }),
                  jsx(`p`, {
                    children: `因为《春》在 24 待过，后来又顺延去了 25、26。过些日子再点进汽水，那天让我们高兴了半天的小巧合可能就变了位置，「歌单轨迹」负责把每次公开可见的原页顺序与顺延证据留下来。`
                  }),
                  jsx(`h3`, { children: `歌名前面的数字` }),
                  jsx(`p`, {
                    children: `在汽水歌单里从上往下数，视频也占一行。#26 就是第 26 行。能把视频和歌分清的时候，还会在「日期和出处」里写上这是第几首歌。时间按北京时间记，指我们看到的那一刻。收藏的日子，歌单上没写。`
                  }),
                  jsx(`h3`, { children: `关于纯稚听歌记` }),
                  jsx(`p`, {
                    children: [
                      `目前收录了白小纯的歌单解读 `,
                      bai.length,
                      ` 篇、青稚的 `,
                      notes.filter(qingEntry).length,
                      ` 篇，另有一条第 18 行的 PEL 串门呼应。翻到每篇末尾，点开「日期和出处」就能核对当时的记录。`
                    ]
                  }),
                  jsx(`p`, {
                    children: `《春至》由粉丝独立制作，与选手、俱乐部及平台无关。部分线索整理自公开讨论与粉丝二创，文中的联想只代表听众。首页插画由 AI 生成，文字有 AI 协助，唱片图案由本站绘制。`
                  }),
                  jsx(`p`, { children: `搜索和本机打开的曲目表都留在这台设备上。点出处会前往其他网站，相关服务按各自的隐私规则运行。` }),
                  jsx('details', {
                    className:'notices',
                    children:[jsx('summary',{children:'开源软件与字体许可'}), jsx('pre', {children: notices})]
                  }),
                  jsx(`button`, { className: `read`, onClick: () => open(`feedback`), children: [jsx(Flag, { size: 16 }), `纠错或申请撤下`] })
                ]
              }) : note ? jsx(`section`, {
                className: `reading`,
                children: [
                  jsx(`div`, {
                    className: `profile`,
                    children: [
                      jsx(Cover, { t: note, labels: coverLabels }),
                      jsx(`div`, {
                        children: [
                          jsx(`div`, {
                            className: `positionMeta`,
                            children: [
                              jsx(`b`, { children: isGuest(note) ? `PEL 串门 · 诚C` : ownerOf(note) + `的歌单` }),
                              jsx(Rank, { song: note }),
                              jsx(`small`, {
                                children: [
                                  note.date.slice(5).replace(`-`, `.`),
                                  note.observedAt ? ` ` + note.observedAt.slice(11, 16) + ` · 北京时间` : ` 解读`
                                ]
                              })
                            ]
                          }),
                          jsx(`h2`, { children: note.title }),
                          jsx(`p`, { children: [note.artist, qingNote?.version && qingNote.version !== note.title ? ` · ` + qingNote.version : ``] })
                        ]
                      })
                    ]
                  }),
                  jsx(`blockquote`, { children: note.lead }),
                  jsx(`div`, {
                    className: `essay`,
                    children: note.reading.split(/\n+/).map((e3, t3) => jsx(`p`, { children: e3 }, t3))
                  }),
                  isGuest(note) && jsx(`div`, {
                    className: `guestLines`,
                    "aria-label": `第 18 行对照`,
                    children: [
                      jsx(`h3`, { children: `都翻到第 18 行` }),
                      note.related.map(findNote).filter((e3) => !!e3).map(miniRow),
                      jsx(`div`, {
                        className: `guestAnswer`,
                        children: [
                          jsx(`span`, { children: `诚C · 粉丝截图` }),
                          jsx(`b`, { children: `#18` }),
                          jsx(`strong`, { children: `99` })
                        ]
                      })
                    ]
                  }),
                  isEveningAddition(note) && jsx(MorningEvening, { stories: bai, read, small: true }),
                  moves.byKey.has(note.key) && jsx(ShiftCard, { shift: moves.byKey.get(note.key), read, small: true }),
                  eveningPair && jsx(`div`, {
                    className: `originalNote`,
                    children: [
                      jsx(`span`, { children: [`12 月 14 日晚上再看，《`, note.title, `》到了第 `, eveningPair.pagePosition, ` 行。`] }),
                      jsx(`button`, { onClick: showEvening, children: `看那晚的歌单` })
                    ]
                  }),
                  moves.follow.has(note.key) && jsx(LaterPosition, { pair: moves.follow.get(note.key), open: showSnapshot }),
                  jsx(`details`, {
                    className: `origins`,
                    open: isGuest(note) || void 0,
                    children: [
                      jsx(`summary`, { children: `日期和出处` }),
                      jsx(`p`, {
                        children: [
                          note.observedAt ? formatTime(note.observedAt) : formatDay(note.date),
                          ` · 北京时间`,
                          jsx(`br`, {}),
                          isGuest(note) ? `粉丝截图 · ` : ownerOf(note) + `的`,
                          formatPosition(note),
                          qingNote != null && qingNote.also ? `，另见 #` + qingNote.also : ``
                        ]
                      }),
                      jsx(`p`, { children: note.fact }),
                      jsx(`p`, { children: note.caveat }),
                      jsx(`div`, {
                        className: `noteSources`,
                        children: [
                          !isGuest(note) && jsx(`a`, {
                            href: qingNote ? qingUrl : baiUrl,
                            ...external,
                            children: [jsx(`b`, { children: [`汽水音乐 · `, ownerOf(note), `的歌单`] }), ` ↗`]
                          }),
                          note.links.filter(([, e3]) => e3 !== baiUrl && e3 !== qingUrl && !e3.includes(`qishui.douyin.com/s/`)).map(([e3, t3]) => jsx(`a`, { href: t3, ...external, children: [jsx(`b`, { children: e3 }), ` ↗`] }, t3)),
                          qingNote && [`q26`, `q18`, `q14`, `q1`, `q24`].includes(note.key) && jsx(`a`, {
                            href: baiUrl,
                            ...external,
                            children: [jsx(`b`, { children: `汽水音乐 · 白小纯的歌单` }), ` ↗`]
                          })
                        ]
                      }),
                      jsx(`button`, {
                        className: `read`,
                        onClick: () => open(`feedback`, note.key),
                        children: [jsx(Flag, { size: 15 }), `更正这篇解读`]
                      })
                    ]
                  }),
                  jsx(`div`, {
                    className: `readTools`,
                    children: [
                      jsx(`button`, {
                        className: `read`,
                        onClick: () => {
                          setModal(``), setPlaylist(false), setPreviousModal(``);
                          let target = isGuest(note) ? `全部` : ownerOf(note);
                          selectOwner(target);
                          toTop();
                        },
                        children: [isGuest(note) ? `回到全部解读` : `再读几篇` + ownerOf(note) + `的解读`, ` →`]
                      }),
                      !isGuest(note) && jsx(`a`, {
                        href: qingNote ? qingUrl : baiUrl,
                        ...external,
                        children: [jsx(Headphones, { size: 16 }), ` 去汽水听歌`]
                      })
                    ]
                  }),
                  jsx(ShareBar, { detail: true, title: `春至 · 《` + note.title + `》 · ` + note.artist, url: musicNoteUrl(note.key) }),
                  !isGuest(note) && !!note.related.length && jsx(Fragment, {
                    children: [
                      jsx(`h3`, { children: `接着读` }),
                      [...note.related, ...guest.filter((e3) => e3.related.includes(note.key)).map((e3) => e3.key)].map(findNote).filter((e3) => !!e3).map(miniRow)
                    ]
                  })
                ]
              }, note.key) : jsx(`div`, { className: `empty`, children: `这篇解读暂时读不到了。` })
            })
          ]
        })
      ]
    });
  }

  return Music
}

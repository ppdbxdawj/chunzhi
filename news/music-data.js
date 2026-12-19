// Shared zero-React listening-journal data layer (Schema v2).
// All 64+ essays and snapshot metadata now live in news/music-notes.json & news/music-index.json.
// Global search and single-note reading load only this tiny adapter + pure JSON, never React.

import {
  BAI,
  QING,
  GUEST,
  OPENING,
  EVENING,
  CHANGE_NAMES,
  playlistIdOf,
  ownerNameOf,
  validTime,
  validPositions,
  pagePositionFor,
} from './music-core.js'
import { requestMusicIndex, requestMusicNotes } from './playlist.js'

const DEFAULT_OPENING_COUNTS = { songCount: 93, videoCount: 4, videos: [56, 65, 72, 92] }

export { BAI, QING, GUEST, OPENING, EVENING, pagePositionFor, validPositions }

export const isGuest = (note) => playlistIdOf(note?.who ?? note?.playlistId) === 'guest'
export const qingEntry = (note) => (playlistIdOf(note?.who ?? note?.playlistId) === 'qing' ? note : undefined)
export const ownerOf = (note) => ownerNameOf(note?.who ?? note?.playlistId) || BAI
export const summaryOf = (note) => (note?.summary && note.summary.trim()) || note?.lead || ''

export function validNote(item) {
  return Boolean(
    item &&
    typeof item === 'object' &&
    typeof item.key === 'string' && /^[\w-]+$/.test(item.key) &&
    typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
    (item.observedAt == null || validTime(item.observedAt)) &&
    (item.change == null || item.change in CHANGE_NAMES) &&
    validPositions(item) &&
    typeof item.title === 'string' && item.title.trim() &&
    typeof item.artist === 'string' && item.artist.trim() &&
    typeof item.lead === 'string' && item.lead.trim() &&
    typeof item.reading === 'string' && item.reading.trim() &&
    typeof item.fact === 'string' && item.fact.trim() &&
    typeof item.caveat === 'string' && item.caveat.trim() &&
    Array.isArray(item.links) &&
    item.links.every(pair => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && /^https:\/\//i.test(pair[1])) &&
    Array.isArray(item.related) && item.related.every(k => typeof k === 'string')
  )
}

export function normalizeNotesDoc(raw) {
  const list = Array.isArray(raw) ? raw : raw?.schema === 2 && Array.isArray(raw.items) ? raw.items : []
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (!validNote(item) || seen.has(item.key)) continue
    seen.add(item.key)
    const who = ownerOf(item)
    out.push({
      ...item,
      who,
      playlistId: playlistIdOf(who),
      pagePosition: item.pagePosition ?? undefined,
      previousPagePosition: item.previousPagePosition ?? undefined,
      position: item.position ?? undefined,
      also: item.also ?? undefined,
      version: item.version ?? undefined,
      observedAt: item.observedAt ?? undefined,
      change: item.change ?? undefined,
      summary: summaryOf(item),
    })
  }
  return out
}

export async function loadNotes(prefetched) {
  const raw = prefetched ? await prefetched : await requestMusicNotes()
  return normalizeNotesDoc(raw)
}

export async function loadMusicBundle({ index, notes } = {}) {
  const [indexDoc, notesRaw] = await Promise.all([
    index ? Promise.resolve(index) : requestMusicIndex(),
    notes ? Promise.resolve(notes) : requestMusicNotes(),
  ])
  if (!indexDoc || indexDoc.schema !== 2 || !Array.isArray(indexDoc.snapshots)) {
    throw new Error('未能载入歌单索引')
  }
  const items = normalizeNotesDoc(notesRaw)
  if (!items.length) throw new Error('未能载入单曲解读')
  return { index: indexDoc, notes: items }
}

export function musicEntries(rawNotes) {
  const items = normalizeNotesDoc(rawNotes)
  return items.map(note => ({
    ...note,
    who: ownerOf(note),
    links: (note.links || []).filter(([, url]) => /^https:\/\//i.test(url)),
  }))
}

export const isEveningAddition = (note) =>
  ownerOf(note) === BAI &&
  note.observedAt === EVENING &&
  note.pagePosition === 24 &&
  note.position === 24 &&
  note.change === 'clue' &&
  note.artist === 'DJWH'

export function openingCountsFor(indexDoc) {
  const snap = indexDoc?.snapshots?.find(s => s.kind === 'opening')
  if (snap?.counts?.songs != null && snap?.counts?.videos != null) {
    return {
      songCount: snap.counts.songs,
      videoCount: snap.counts.videos,
      videos: snap.counts.videoPositions || DEFAULT_OPENING_COUNTS.videos,
    }
  }
  return DEFAULT_OPENING_COUNTS
}

export function eveningPositionsFor(indexDoc) {
  const snap = indexDoc?.snapshots?.find(s => s.eveningPositions && typeof s.eveningPositions === 'object')
  return snap?.eveningPositions || {}
}

export function eveningNotes(baiNotes, positions = {}) {
  if (!baiNotes.some(isEveningAddition)) return []
  return baiNotes.flatMap(entry => {
    if (isEveningAddition(entry)) return [entry]
    const pos = positions[entry.key]
    if (entry.observedAt !== OPENING || !pos || entry.change === 'removed' || entry.change === 'omit') return []
    return [{
      ...entry,
      pagePosition: pos,
      position: pos <= 54 ? pos : null,
      observedAt: EVENING,
      change: undefined,
    }]
  }).sort((a, b) => a.pagePosition - b.pagePosition)
}

export function byObservation(a, b) {
  return b.date.localeCompare(a.date) || (b.observedAt || '').localeCompare(a.observedAt || '')
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareSpotlight } from './music-core.js'
import { roundHighlights } from './playlist.js'

test('重点位置以原页为准，兼容视频、同名换版和未核对的旧位置', () => {
  const old = [
    { pos: 1, title: '开头', kind: 'video' },
    { pos: 8, title: '八', version: '现场' },
    { pos: 18, title: '十八' },
  ]
  const now = [...old, { pos: 24, title: '二十四' }, { pos: 25, songPos: 24, title: '二十五' }]
  now[1] = { pos: 8, title: '八', version: '录音室' }
  now[2] = { pos: 18, title: '原十九' }
  const positions = compareSpotlight(old, now)
  assert.deepEqual(positions.map(p => p.pos), [1, 8, 18, 24])
  assert.deepEqual(positions.map(p => p.state), ['same', 'changed', 'changed', 'unknown'])
  assert.equal(positions[1].previousTitle, '八 · 现场')
  assert.equal(positions[2].previousTitle, '十八')
  const { groups } = roundHighlights({ who: '青稚', playlistId: 'qing', spotlight: { positions } })
  assert.doesNotMatch(groups[0].status, /未变/)
})

test('两人的原页对照独立，置顶的标题变动保留前后文字', () => {
  const rows = [1, 8, 18, 24].map(pos => ({ pos, title: String(pos) }))
  const positions = compareSpotlight(rows, rows)
  const changed = compareSpotlight(rows, rows.map(t => t.pos === 8 ? { ...t, title: '新标题' } : t))
  const rename = { pos: 8, fields: ['title'], before: { title: '8' }, after: { title: '新标题' } }
  const { groups, rename: change } = roundHighlights({
    who: '青稚', playlistId: 'qing', diff: { focusPos: 8, metadataChanges: [rename] },
    spotlight: { positions: changed, also: { playlistId: 'bai', mode: 'sample', positions } },
  })
  assert.deepEqual(change, rename)
  assert.deepEqual(groups.map(g => [g.who, g.status]), [['青稚', '1 项有变化'], ['白小纯', '抽查 · 4 项未变']])
})

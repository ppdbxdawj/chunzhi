import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {isAllowedMusicDerivedSubpath} from '../config/site-assets.mjs'
const read = file => JSON.parse(readFileSync(new URL('./music/catalog/'+file,import.meta.url),'utf8'))
const {playlists} = read('index.json')
test('public display versions are complete, isolated and ordered',()=>{
  assert.ok(isAllowedMusicDerivedSubpath('catalog/index.json'))
  assert.ok(!isAllowedMusicDerivedSubpath('catalog/private/2026-12/secret.json'))
  for(const [pid,pl] of Object.entries(playlists)){
    assert.equal(pl.latest,pl.versions[0].id)
    for(const [i,v] of pl.versions.entries()){
      assert.ok(isAllowedMusicDerivedSubpath('catalog/'+v.file))
      const {tracks,...meta} = read(v.file)
      const {file,...expected} = v
      assert.deepEqual(meta,{schema:1,...expected})
      assert.equal(v.playlistId,pid)
      assert.equal(v.previousId,pl.versions[i+1]?.id??null)
      if(i) assert.ok(v.observedAt<pl.versions[i-1].observedAt)
      assert.ok(tracks.length===v.total&&tracks.every((r,j)=>r.pos===j+1&&r.title))
      assert.equal(createHash('sha256').update(JSON.stringify(tracks)).digest('hex'),v.contentHash)
    }
  }
})
test('Qingzhi archives retain the previous title and all 56 shifted entries',()=>{
  const [a,b,c]=['2026-12-18','2026-12-20','2026-12-21'].map(day=>read(playlists.qing.versions.findLast(v=>v.observedAt.startsWith(day)).file).tracks)
  assert.deepEqual([a.length,b.length,c.length],[85,85,86])
  assert.ok(a[43].title!==b[43].title&&b[43].title==='Баллада（民谣）')
  assert.ok(a.every((t,i)=>i===43||JSON.stringify(t)===JSON.stringify(b[i])))
  assert.ok(c[29].title==='不潮不用花钱'&&c[30].title==='江南'&&b[29].title==='江南')
  assert.ok(b.every((t,i)=>{const r=c[i+(i>=29?1:0)];return t.title===r.title&&t.artist===r.artist&&t.kind===r.kind}))
})

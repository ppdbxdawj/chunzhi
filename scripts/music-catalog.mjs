import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// Display projection only. Read the published archive and explicitly supported public diffs.
// Reject incomplete replay chains and never replace an existing version.
const [news=fileURLToPath(new URL('../news/',import.meta.url)),out=join(news,'music/catalog')]=process.argv.slice(2)
const read=p=>JSON.parse(readFileSync(p,'utf8')), idx=read(join(news,'music-index.json')),sha=s=>createHash('sha256').update(s).digest('hex')
const json=x=>JSON.stringify(x,null,2)+'\n'
const index={schema:1,timeZone:'Asia/Shanghai',playlists:{}}
const check=(rows,n)=>{assert.equal(rows.length,n);assert.ok(rows.every((r,i)=>r.pos===i+1&&typeof r.title==='string'&&r.title.trim().length&&(!r.artist||typeof r.artist==='string')))}
const fileSafe=s=>s.replace(/[^A-Za-z0-9_-]/g,'_')
for (const pid of ['bai','qing']) {
 const pl=idx.playlists[pid], versions=[]
 const save=(id,at,tracks,origin,summary,sourceId)=>{
  check(tracks,tracks.length)
  const contentHash=sha(JSON.stringify(tracks))
  if(versions[0]?.contentHash===contentHash)return
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(at))
  const meta={id,playlistId:pid,observedAt:at,origin,sourceId,previousId:versions[0]?.id??null,total:tracks.length,summary,contentHash}
  const file=pid+'/'+at.slice(0,7)+'/'+fileSafe(id)+'.json', target=join(out,file)
  const body=json({schema:1,...meta,tracks})
  mkdirSync(join(out,pid,at.slice(0,7)),{recursive:true})
  if(existsSync(target)){if(readFileSync(target,'utf8')!==body)throw Error('旧版本内容冲突，已停止')}
  else writeFileSync(target,body,{flag:'wx'})
  versions.unshift({...meta,file})
 }
 const baseId=pl.baselineSnapshotId
 assert.ok(/^music-snapshots\/\d{4}-\d{2}\.json$/.test(pl.baselineFile))
 const base=read(join(news,pl.baselineFile)).snapshots[baseId]
 assert.ok(base.coverage==='full'&&base.playlistId===pid&&base.trackHash===pl.baselineTrackHash)
 let rows=base.tracks.map(t=>({pos:t.pos,title:t.title,artist:t.artist||null,kind:t.kind,...(t.songPos?{songPos:t.songPos}:{}),...(t.album?{album:t.album}:{})}))
 check(rows,base.counts.total)
 save(baseId,base.observedAt,rows,'public_archive','公开存档',baseId)
 for(const ev of idx.snapshots.filter(e=>e.playlistId===pid&&e.observedAt>base.observedAt).sort((a,b)=>a.observedAt.localeCompare(b.observedAt))){
  const d=ev.diff
  if(!d||ev.coverage!=='partial'||d.missing.length||d.windowEvicted.length||d.moved.length)throw Error('需要新的完整公开存档')
  const meta=d.metadataChanges||[]
  rows=structuredClone(rows)
  if(meta.length===1&&!d.added.length&&!d.shifts.length){
   const m=meta[0],t=rows[m.pos-1]
   assert.ok(m.prevPos===m.pos&&m.fields.join() ==='title'&&t.title===m.before.title&&m.after.title)
   t.title=m.after.title
   if(!t.artist&&m.artist)t.artist=m.artist
  }else if(!meta.length&&d.added.length===1&&d.shifts.length===1){
   const a=d.added[0],s=d.shifts[0]
   assert.ok(s.delta===1&&s.fromStart===a.pos&&s.fromEnd===rows.length&&s.toStart===a.pos+1&&s.toEnd===rows.length+1&&s.anchorTo===s.anchorFrom+1&&rows[s.anchorFrom-1].title===s.anchorTitle)
   rows.splice(a.pos-1,0,{pos:a.pos,title:a.title,artist:a.artist||null,kind:a.kind})
   rows.forEach((r,i)=>{r.pos=i+1;delete r.songPos})
  }else throw Error('记录不足以还原，已停止')
  assert.ok(!versions[0].previousId||ev.previousSnapshotId===versions[0].sourceId)
  check(rows,ev.counts.total)
  save('replay:'+ev.id,ev.observedAt,rows,'reconstructed',d.headline,ev.id)
 }
 index.playlists[pid]={name:pl.owner,playlistId:pl.playlistId,latest:versions[0].id,versions}
}
const dest=join(out,'index.json')
if(existsSync(dest))for(const [pid,pl] of Object.entries(read(dest).playlists))for(const v of pl.versions)assert.ok(index.playlists[pid].versions.some(c=>c.id===v.id&&c.contentHash===v.contentHash))
writeFileSync(dest+'.tmp',json(index))
renameSync(dest+'.tmp',dest)

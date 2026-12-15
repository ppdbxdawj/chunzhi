// All files are assembled from local, same-origin assets with no remote services.
const SpringDownload = (()=>{
  const enc=new TextEncoder();
  const table=Array.from({length:256},(_,x)=>{for(let k=0;k<8;k++)x=(x>>>1)^((x&1)?0xedb88320:0);return x>>>0})
  function crc(d){let c=-1;for(const b of d)c=(c>>>8)^table[(c^b)&255];return (c^-1)>>>0}
  function record(fields) {
    const size=fields.reduce((n,[len])=>n+len,0),a=new Uint8Array(size),v=new DataView(a.buffer);
    let at=0;for(const [len,x] of fields){len===2?v.setUint16(at,x,true):v.setUint32(at,x,true);at+=len}
    return a
  }
  function zip(files){
    const contents=[],central=[];let offset=0,cs=0,count=0
    for(let [name,body] of Object.entries(files)){
      let n=enc.encode(name), b=typeof body==='string'?enc.encode(body):body,sz=b.length
      if(!(b instanceof Uint8Array)||!sz)throw Error('缺少文件 '+name)
      const info=[[2,20],[2,2048],[2,0],[2,0],[2,23951],[4,crc(b)],[4,sz],[4,sz],[2,n.length],[2,0]]
      let local=record([[4,0x04034b50],...info]),dir=record([[4,0x02014b50],[2,20],...info,[2,0],[2,0],[2,0],[4,0],[4,offset]])
      contents.push(local,n,b);central.push(dir,n);offset+=local.length+n.length+sz;cs+=dir.length+n.length;count++
    }
    let finish=record([[4,0x06054b50],[2,0],[2,0],[2,count],[2,count],[4,cs],[4,offset],[2,0]])
    let result=new Uint8Array(offset+cs+finish.length),i=0
    for(let x of [...contents,...central,finish]){result.set(x,i);i+=x.length}
    return result
  }
  function themed(d,source,png){
    let t=source[d.id],k='chunzhi-'+d.id;
    return {
      ['01-壁纸/'+k+'.png']:png,
      ['02-Codex配色/'+k+'-light.txt']:d.theme.light,
      ['02-Codex配色/'+k+'-dark.txt']:d.theme.dark,
      ['03-Codex-Dream-Skin/'+k+'.zip']:zip({...t.ds,'background.png':png}),
      ['04-WorkBuddy-Manager/'+k+'.zip']:zip({...t.wbm,'artwork.png':png,'preview.png':png}),
      ['05-WorkBuddy-Dream-Skin/'+k+'/theme.json']:t.wbd,
      ['05-WorkBuddy-Dream-Skin/'+k+'/background.png']:png
    }
  }
  async function get(url) {
    const r=await fetch(url);if(!r.ok)throw Error('下载失败 '+url)
    const data=new Uint8Array(await r.arrayBuffer())
    if((url.endsWith('.png')&&data[0]!==137)||(url.endsWith('.webp')&&data[0]!==82))throw Error('图片加载失败')
    return data
  }
  async function build(rows,kind) {
    const meta=await (await fetch('themes.json')).json()
    const files={'00-使用说明.txt':meta.guide}
    for(const d of rows){
      if(kind!=='pets')Object.assign(files,themed(d,meta,await get(d.art)))
      if(kind!=='themes'&&d.sheet){
        const dest='06-桌面宠物/chunzhi-'+d.id+'/'
        files[dest+'pet.json']=meta[d.id].pet
        files[dest+'spritesheet.webp']=await get(d.sheet)
        files['07-网页宠物/'+d.id+'.webp']=await get(d.web)
      }
    }
    return zip(files)
  }
  async function save(button,rows,kind,title){
    let old=button.textContent
    button.disabled=true;button.textContent='打包中…'
    try{
      let result=await build(rows,kind),u=URL.createObjectURL(new Blob([result],{type:'application/zip'})),a=document.createElement('a')
      a.download=title+'.zip';a.href=u;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);button.textContent='已准备好'
    }catch(e){console.error(e);button.textContent='下载失败，请重试'}
    finally{setTimeout(()=>{button.disabled=false;button.textContent=old},2400)}
  }
  return {save,build}
})()

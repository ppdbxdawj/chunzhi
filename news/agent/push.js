import {editionText} from '../bot-text.js'
import {fetchDataJson} from '../data-client.js'
const $ = s=>document.querySelector(s)
const all = s=>[...document.querySelectorAll(s)]
const channels={
  wechat:{name:'微信',target:'pushplus', title:'微信订阅码还没开放', intro:'开通后，用微信扫推送加的订阅码就能收小报。不用加好友。现在可以先复制下面这份发给同好。',
    live:'使用微信扫码，确认加入推送加订阅组。消息通过第三方服务发送，退订时在推送加退出该组。', what:'推送加订阅组',
    how:'站主需在推送加完成实名。先用自己的微信试收，再去“一对多消息”创建专用群组。群组编码建议用 chunzhi，公开的只用群组二维码。普通微信群请用上方的复制功能手动转发。',
    docs:'https://pushplus.plus/doc/function/more.html', label:'看微信订阅组说明',
    keys:{PUSHPLUS_TOKEN:'推送加的消息令牌',PUSHPLUS_TOPIC:'群组编码。仅自己试收时填写 self'}},
  douyin:{name:'抖音',target:'douyin', title:'抖音群推送还没开通', intro:'群主需要先申请「群聊小助手」。下面是适合发进群的纯文字版，复制后去抖音粘贴就行。',
    live:'用抖音加入公开群，在群内收小报。可以随时静音或退群。',what:'抖音公开群',
    how:'由群主申请指定公开群，拿到平台发放的两项授权后再填。请确认群聊 AI 开关已打开。普通抖音号不能直接代发。每群每天最多 10 次，测试也算。春至只发简短文字。',
    docs:'https://github.com/bytedance/douyin-im-group-open-capabilities', label:'去字节官方说明找内测申请',
    keys:{DOUYIN_TOKEN:'审批后收到的 access-token',DOUYIN_CONVERSATION_ID:'该群获批的 conversation_id，不是群昵称'}},
  feishu:{name:'飞书',target:'feishu', title:'飞书群暂未开放邀请',intro:'已经有同好群？把这页发给群主，加一个自定义机器人，大家就能在群里一起收。',
    live:'加入飞书群后，小报会发到群里。可以随时静音或退群。',what:'飞书自定义机器人',
    how:'在飞书桌面端进群设置，找到群机器人，添加自定义机器人。安全设置建议开启签名校验。若设置关键词，请填“春至”。',
    docs:'https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN', label:'看飞书官方说明',
    keys:{FEISHU_WEBHOOK:'该群机器人的完整 Webhook 地址',FEISHU_SECRET:'可选，开启签名校验时填写签名密钥'}},
  wecom:{name:'企业微信',target:'wecom',title:'企业微信群暂未开放邀请',intro:'适合群里已经有企业微信机器人的同好。想直接在个人微信里收，请切到上面的“微信”。',
    live:'用企业微信加入群聊，权限由群管理员设置。退订可静音或退群。',what:'企业微信群机器人',
    how:'在企业微信桌面端打开目标群的聊天信息，添加能接收 Webhook 的群机器人。先确认目标群支持这个功能。它不能接入普通个人微信群。',
    docs:'https://cloud.tencent.cn/document/product/1759/128391',label:'看腾讯云操作图解',
    keys:{WECOM_WEBHOOK:'企业微信群机器人的完整 Webhook 地址'}}
}
const params=new URLSearchParams(location.search)
let id=Object.hasOwn(channels,params.get('via'))?params.get('via'):'wechat'
let period=params.get('period')==='weekly'?'weekly':'daily'
let issues,invites,loading=true,draft=''
const reportPrefixes=['https://ppdbxdawj.github.io/chunzhi/reports/','https://ppdbxdawj.github.io/chunzhi/news/']
const reports='../../reports/'
const inviteHost={feishu:['feishu.cn','larkoffice.com','larksuite.com'],douyin:['douyin.com'],wecom:['work.weixin.qq.com']}
function invitation() {
  const invite=invites?.[id]
  if(!invite || !['daily','weekly'].includes(invite.mode) || !Number.isFinite(Date.parse(invite.until)) || Date.parse(invite.until)<=Date.now())return
  if(invite.image===id+'-invite.png') return {image:invite.image,mode:invite.mode}
  try{
    const u=new URL(invite.url)
    if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&inviteHost[id]?.some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))return {url:u.href,mode:invite.mode}
  }catch{}
}
function renderInvite(){
  const c=channels[id], invite=invitation()
  clearTimeout(renderInvite.timer)
  if(invite)renderInvite.timer=setTimeout(renderInvite,Math.max(1000,Math.min(86400000,Date.parse(invites[id].until)-Date.now())))
  $('#qr').onerror=null
  $('#qr').hidden=true
  $('#join').hidden=true
  $('#fallback').hidden=!!invite
  $('#join').removeAttribute('href')
  $('#qr').removeAttribute('src')
  $('#joinTitle').textContent=invite?c.name+' · '+(invite.mode==='daily'?'每天收日报':'周一收周报'):c.title
  $('#joinHint').textContent=invite?c.live:c.intro
  if(invite?.image){
    const owner=id
    $('#qr').onerror=()=>{if(id===owner){invites[owner]=null;renderInvite()}}
    $('#qr').src=new URL(invite.image,import.meta.url).href
    $('#qr').hidden=false
  }else if(invite?.url){
    $('#join').href=invite.url
    $('#join').hidden=false
  }
}
async function copy(text, status, message) {
  try {await navigator.clipboard.writeText(text);$(status).textContent=message}
  catch{$(status).textContent='没有取得剪贴板权限，请长按文字复制。'}
}
function renderAdmin(){
  const c=channels[id]
  $('#where').textContent=c.what
  $('#how').textContent=c.how
  $('#target').textContent=c.target
  $('#docs').href=c.docs
  $('#docs').textContent=c.label+' ↗'
  $('#keys').replaceChildren()
  $('#ownerStatus').textContent=''
  for(const [k,v] of Object.entries(c.keys)){
    const button=document.createElement('button'),help=document.createElement('small')
    const key='CHUNZHI_'+k
    button.textContent=key+' ⧉'
    button.setAttribute('aria-label','复制 '+key)
    help.textContent=v
    button.append(help)
    button.onclick=()=>copy(key,'#ownerStatus','已复制 '+key).then(()=>{help.textContent=$('#ownerStatus').textContent.startsWith('已复制')?'已复制名称 · '+v:'请长按上面的名称复制'})
    $('#keys').append(button)
  }
}
function renderDraft(){
  const c=channels[id]
  const list=issues?.[period]
  const issue=Array.isArray(list)?list[0]:null
  draft=''
  $('#preview').replaceChildren()
  $('#number').textContent=''
  $('#stamp').textContent=c.name+'群消息'
  $('#receipt').textContent=id==='douyin'?'抖音版不含外链，复制后由你自己转发。':'复制后由你自己转发。'
  $('#full').href=reports
  $('#full').textContent='翻往期 →'
  const expectedQuery='?report='+(period==='daily'?'day':'week')+'&date='+issue?.start
  const matchedPrefix=issue && /^\d{4}-\d{2}-\d{2}$/.test(issue.start) && reportPrefixes.find(p=>issue.url===p+expectedQuery)
  if(matchedPrefix){
    try{
      const issueHref=reports+expectedQuery
      const canonicalUrl=reportPrefixes[0]+expectedQuery
      draft=editionText(issue,c.target)
      const [head,...paras]=draft.split('\n\n')
      const [name,...sub]=head.split('\n')
      $('#stamp').textContent=name
      $('#number').textContent=id==='douyin'?draft.length+' 字':c.name
      for(const part of [...sub,...paras]){
        const row=document.createElement('p')
        if(part==='打开小报 '+canonicalUrl){
          const link=document.createElement('a')
          link.href=issueHref
          link.textContent='查看这期的所有原帖 ↗'
          row.append(link)
        }else row.textContent=part
        $('#preview').append(row)
      }
      if(id==='douyin'){
        $('#full').href=issueHref
        $('#full').textContent='打开整期 →'
      }
    }catch{}
  }
  $('#copy').disabled=!draft
  if(!draft) $('#preview').textContent=loading?'正在取最近一期…':'暂时没取到这一期，去往期小报里看看吧。'
}
function update(){
  for(const b of all('[data-channel]'))b.setAttribute('aria-pressed',b.dataset.channel===id)
  for(const b of all('[data-period]'))b.setAttribute('aria-pressed',b.dataset.period===period)
  renderInvite();renderAdmin();renderDraft()
}
function urlState(){
  const u=new URL(location.href)
  u.search=new URLSearchParams({via:id,period}).toString()
  history.replaceState(null,'',u)
}
for(const b of all('[data-channel]'))b.onclick=()=>{id=b.dataset.channel;update();urlState()}
for(const b of all('[data-period]'))b.onclick=()=>{period=b.dataset.period;update();urlState()}
$('#copy').onclick=()=>{if(draft)copy(draft,'#receipt','已复制。去群聊里粘贴就好，还没有发出去。')}
$('#owner').onclick=()=>{$('#setup').open=true}
if(location.hash==='#setup'){$('#setup').open=true;$('#setup').scrollIntoView()}
function routeChanged(){
  const values=all('select').filter(s=>s.value).map(s=>s.name+'='+s.value)
  $('#config').hidden=!values.length
  $('#off').hidden=!!values.length
  $('#value').textContent=values.join(',')
  $('#ownerStatus').textContent=''
}
for(const c of Object.values(channels)){
  const row=document.createElement('label'), menu=document.createElement('select')
  row.textContent=c.name
  menu.name=c.target
  menu.add(new Option('不发',''));menu.add(new Option('每天','daily'));menu.add(new Option('每周一','weekly'))
  menu.onchange=routeChanged
  row.append(menu)
  $('#schedule').append(row)
}
$('#copyRoutes').onclick=()=>copy($('#value').textContent,'#ownerStatus','已复制。保存在仓库 Variables 后才会生效。')
async function json(path){
  return fetchDataJson(path,{cache:'no-cache',referrerPolicy:'no-referrer'})
}
update()
json('issues.json').then(v=>{issues=v}).catch(()=>{}).finally(()=>{loading=false;renderDraft()})
json('agent/invites.json').then(v=>{invites=v;renderInvite()}).catch(()=>{})
document.addEventListener('visibilitychange',()=>{if(!document.hidden)renderInvite()})

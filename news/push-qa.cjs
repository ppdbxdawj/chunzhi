// Browser checks for the unbound state plus isolated invitation fixtures.
const {chromium}=require('playwright'),bin=require('@sparticuz/chromium'),assert=require('node:assert/strict')
;(async()=>{
  const b=await chromium.launch({args:bin.args,executablePath:await bin.executablePath()})
  const base=process.argv[2].replace(/\/news\/$/,'/'),live=base.startsWith('https:')
  const p=await b.newPage({viewport:{width:393,height:852},locale:'zh-CN',timezoneId:'Australia/Sydney',permissions:['clipboard-read','clipboard-write']})
  try{
    p.setDefaultTimeout(live?48000:6500)
    const errors=[],unexpected=[],cache=new Map()
    let invited
    p.on('pageerror',e=>errors.push(e.message))
    await p.route('**/*',async r=>{
      const url=r.request().url()
      if(!url.startsWith(base)||r.request().method()!=='GET'){unexpected.push(url);return r.abort()}
      if(invited&&url===base+'news/agent/invites.json')return r.fulfill({json:invited})
      if(!live)return r.continue()
      if(!cache.has(url))cache.set(url,(async()=>{
        const res=await fetch(url,{signal:AbortSignal.timeout(39000)})
        const headers=Object.fromEntries(res.headers)
        for (const h of ['content-length','content-encoding','transfer-encoding'])delete headers[h]
        return {status:res.status,headers,body:Buffer.from(await res.arrayBuffer())}
      })())
      return r.fulfill(await cache.get(url))
    })
    const go=s=>p.goto(base+s,{waitUntil:'domcontentloaded'})
    const click=s=>p.locator(s).first().click()
    const clip=()=>p.evaluate(()=>navigator.clipboard.readText())
    const width=async w=>{
      await p.setViewportSize({width:w,height:856})
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'overflow '+w)
    }
    await go('')
    await p.waitForSelector('#list article')
    await click('[data-act=agent]')
    await click('a[href$="agent/push/"]')
    await p.waitForSelector('#copy:enabled')
    assert.equal(p.url(),base+'agent/push/')
    assert.ok(await p.locator('#join').isHidden())
    await p.screenshot({path:'/tmp/push-mobile.png'})
    console.log('PASS 首页订阅直达群推送')
    for(const channel of ['wechat','feishu','douyin','wecom']){
      await click('[data-channel='+channel+']')
      for (const period of ['daily','weekly']){
        await click('[data-period='+period+']')
        await click('#copy')
        const text=await clip()
        assert.match(text,period==='weekly'?/春至周报/:/春至日报/)
        if(channel==='douyin'){assert.ok(text.length<=500);assert.doesNotMatch(text,/https?:/)}
        else assert.match(text,/https:\/\/ppdbxdawj.github.io\/chunzhi\/news\/\?report=/)
        const issue=await p.locator(channel==='douyin'?'#full':'#preview a').evaluate(a=>a.href)
        assert.ok(issue.startsWith(base+'reports/?report='+(period==='daily'?'day':'week')+'&date='))
        assert.equal(new URL(p.url()).searchParams.get('via'),channel)
      }
    }
    console.log('PASS 4 个平台切换、8 组文案与复制')
    await click('[data-channel=douyin]')
    await click('#owner')
    await p.waitForSelector('details[open]')
    await p.selectOption('[name=feishu]','daily')
    await p.selectOption('[name=douyin]','weekly')
    await click('#copyRoutes')
    assert.equal(await clip(),'douyin=weekly,feishu=daily')
    await click('#keys button')
    assert.equal(await clip(),'CHUNZHI_DOUYIN_TOKEN')
    for(const w of [320,360,390,430,740,1366])await width(w)
    await p.screenshot({path:'/tmp/push-owner.png',fullPage:true})
    console.log('PASS 设置值、变量名、320 至 1366 像素无横向滚动')
    invited={feishu:{mode:'weekly',until:'2030-04-10T23:59+08:00',url:'https://feishu.cn.evil.example/test'},
             douyin:{mode:'daily',until:'2020-01-01T00:00+08:00',url:'https://v.douyin.com/demo/'},
             wecom:{mode:'daily',until:'2030-04-10T23:59+08:00',url:'https://work.weixin.qq.com/demo'}}
    await go('agent/push/?via=wecom#setup')
    await p.waitForSelector('#join')
    assert.ok(await p.locator('#setup').evaluate(el=>el.open))
    assert.equal(await p.locator('#join').getAttribute('href'),invited.wecom.url)
    for(const id of ['feishu','douyin']){
      await click('[data-channel='+id+']')
      assert.ok(await p.locator('#join').isHidden());assert.equal(await p.locator('#join').getAttribute('href'),null)
    }
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[])
    console.log('PASS 过期或伪造域名不出邀请，无站外请求')
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)})

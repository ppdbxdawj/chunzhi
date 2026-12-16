// For the scheduled job. No package installation or third-party server needed.
import { pathToFileURL } from 'node:url'
import { notify, testBinding } from './notify.mjs'
import { day } from './core.js'
import { editionText } from './bot-text.js'
import { readFile } from 'node:fs/promises'

const platforms = ['feishu','wecom','pushplus','douyin']
export function routes(input = '') {
  const entries = input.trim() ? input.split(',').map(v=>v.trim().split('=')) : []
  const result = new Map()
  for(const [k,v,...extra] of entries) {
    if(!platforms.includes(k) || !['daily','weekly'].includes(v) || extra.length || result.has(k))
      throw Error('检查 CHUNZHI_ROUTES。每个平台只选一种频率。')
    result.set(k,v)
  }
  return result
}
export async function dispatch(env, { now=Date.now(), request=fetch, file='feed.json', stateDir } = {}) {
  const event = env.GITHUB_EVENT_NAME
  if (!['schedule','workflow_dispatch'].includes(event) || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_RUN_ATTEMPT !== '1') return []
  const deps = {env,now,request}
  if(event==='workflow_dispatch') {
    const target = env.TEST_CHANNEL
    if(!target || target==='preview') return []
    if(env.TEST_CONFIRM !== '试收一条') throw Error('手动测试需要确认。')
    return [{target,...await testBinding(target,deps)}]
  }
  const date = new Date(day(now)+'T00:00:00Z')
  const out=[]
  for (const [target,mode] of routes(env.CHUNZHI_ROUTES)) {
    if (mode==='weekly' && date.getUTCDay()!==1) continue
    try {
      const result=await notify({target, mode, send:true, published:true, file,'state-dir':stateDir},deps)
      out.push({target,status:result.status,reason:result.reason})
    }catch{
      out.push({target,status:'failed'})
    }
  }
  return out
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try {
    const env=process.env
    if(env.GITHUB_EVENT_NAME==='workflow_dispatch' && env.TEST_CHANNEL==='preview'){
      const list=JSON.parse(await readFile('issues.json','utf8'))
      for(const k of ['daily','weekly']) if(list[k]?.length) console.log(editionText(list[k][0],'douyin'))
    } else {
      const results=await dispatch(env)
      for(const r of results) {
        const message={sent:'平台已确认请求。',queued:'推送加已受理，请在后台核对投递结果。',skipped:r.reason,failed:'未确认。请先核对收件情况、来源时间和配置。'}[r.status]
        console.log(r.target, message)
      }
      if(results.some(x=>x.status==='failed')) process.exitCode=1
      if(!results.length) console.log('本次没有到期的推送。')
    }
  } catch {console.error('未完成。请检查渠道、测试确认和本期数据。');process.exitCode=1}
}

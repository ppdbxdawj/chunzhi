import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { answer } from './agent.mjs'
import { askWithin, selectStories, isPair } from './period.js'
import { report, checkpoint, newLinks, checkDelta, shortDigest } from './reader.js'
import { homeLead, storyUpdate, surprise, anniversary, teamStatus } from './home.js'
const current = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url), 'utf8'))
const now = Date.parse('2026-12-16T21:45+08:00')
function sample(...ids) {
  return { ...current, items: current.items.filter((t) => ids.includes(t.id)), removed: [] }
}
const f = sample(
  'teamcut',
  'cup-1216',
  'detail-company',
  'entry-cczz',
  'confetti',
  'team-mic',
  'score',
  'miss-you',
  'newcoat',
  'positions',
  'picturebook',
  'hug',
  'phone',
  'sit',
  'timeline',
  'cup-finish',
  'chang',
)
const call = (tool, args, when = now, feed = f) =>
  answer({ feed, via: 'file' }, 'chunzhi_' + tool, args, when)
test('首页与关于页静态锁死站主心愿，动态导读不返回标题覆盖字段', () => {
  const wish = '但愿来年春至，同篇再写双星。'
  const indexHtml = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
  const aboutHtml = readFileSync(new URL('./about.html', import.meta.url), 'utf8')
  const h1Match = indexHtml.match(/<h1 id="slogan">([\s\S]*?)<\/h1>/)
  assert.ok(h1Match, 'index.html 缺少 h1#slogan')
  assert.ok(indexHtml.indexOf('<h1 id="slogan">') < indexHtml.indexOf('<div id="notices"'), 'h1#slogan 必须独立于 #notices 动态区域外')
  const h1Text = h1Match[1].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').trim()
  assert.equal(h1Text, wish)
  const letterLead = aboutHtml.match(/<div class="letter">\s*<p>([\s\S]*?)<\/p>/)
  assert.ok(letterLead, 'about.html 缺少开篇信首句')
  assert.equal(letterLead[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ''), wish)
  const cases = [
    { today: '2026-12-17', next: { id: 'show-cook', date: '2026-12-17', relation: '节目预告' }, stories: [] },
    { today: '2026-12-17', stale: true, stories: [] },
    { today: '2026-12-17', resume: { name: '雪山谈心', id: 'snow-talk', done: 1, total: 3 }, stories: [] },
    { today: '2026-12-17', changes: 3, stories: [] },
    { today: '2026-12-17', first: true, stories: [] },
    { today: '2026-12-17', stories: [{ id: 'test', category: '二创', title: '测试' }] },
    { today: '2026-12-17', stories: [], memory: { id: 'm', title: '往年' } },
    { today: '2026-12-17', stories: [] },
  ]
  for (const c of cases) assert.equal('lines' in homeLead(c), false)
  assert.match(indexHtml, /id="teamStatus"[\s\S]*?双子星今天同队了吗？[\s\S]*?暂时还没/)
})
test('同队状态小板块默认显示暂时还没，仅有正式同队官宣出处时自动点亮', () => {
  const currentEvents = JSON.parse(readFileSync(new URL('./events.json', import.meta.url), 'utf8')).items
  const waiting = teamStatus({ events: currentEvents })
  assert.equal(waiting.reunited, false)
  assert.equal(waiting.question, '双子星今天同队了吗？')
  assert.equal(waiting.answer, '暂时还没')
  assert.match(waiting.note, /TEC · 天霸/)
  assert.doesNotMatch(waiting.note, /WBG/)
  // 综艺、运动会临时分班或缺少公开出处的记录不能误判为同队
  const sportsMeet = [{ id: 'meet', who: 'both', relation: '同一活动', date: '2026-12-29', title: '运动会', refs: [['公告', 'https://www.sina.cn/a']] }]
  const unverified = [{ id: 'rumor', who: 'both', relation: '同队', date: '2027-01-20', title: '网传名单', refs: [] }]
  const history2024 = [{ id: 'cup24', who: 'both', relation: '同队', date: '2024-05-19', title: '天霸春决', refs: [['报道', 'https://www.sina.cn/b']] }]
  assert.equal(teamStatus({ events: [...sportsMeet, ...unverified, ...history2024] }).reunited, false)
  // 正式同队官宣自动切换
  const official = [{ id: 'spring-roster', who: 'both', relation: '同队', date: '2027-02-01', title: '春季赛大名单公布', refs: [['PEL 官宣', 'https://www.sina.cn/c']] }]
  const reunited = teamStatus({ events: [...currentEvents, ...official] })
  assert.equal(reunited.reunited, true)
  assert.equal(reunited.answer, '同队了！')
  assert.equal(reunited.href, '?event=spring-roster')
  assert.match(reunited.note, /02\.01 官宣 · 春季赛大名单公布/)
})
test('全站公开页面具备完整 SEO 元信息、Canonical、OpenGraph、JSON-LD 与站点地图', () => {
  const pages = [
    ['./index.html', 'https://ppdbxdawj.github.io/chunzhi/news/'],
    ['./milestones.html', 'https://ppdbxdawj.github.io/chunzhi/news/milestones.html'],
    ['./watch.html', 'https://ppdbxdawj.github.io/chunzhi/news/watch.html'],
    ['./hot.html', 'https://ppdbxdawj.github.io/chunzhi/news/hot.html'],
    ['./sources.html', 'https://ppdbxdawj.github.io/chunzhi/news/sources.html'],
    ['./postcard.html', 'https://ppdbxdawj.github.io/chunzhi/news/postcard.html'],
    ['./about.html', 'https://ppdbxdawj.github.io/chunzhi/news/about.html'],
    ['./agent/index.html', 'https://ppdbxdawj.github.io/chunzhi/news/agent/'],
    ['./agent/push.html', 'https://ppdbxdawj.github.io/chunzhi/news/agent/push.html'],
    ['../index.html', 'https://ppdbxdawj.github.io/chunzhi/'],
  ]
  const titles = new Set()
  for (const [rel, canonical] of pages) {
    const html = readFileSync(new URL(rel, import.meta.url), 'utf8')
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1]?.trim()
    assert.ok(title && title.length >= 10, `${rel} 缺少有效 title`)
    assert.equal(titles.has(title), false, `${rel} title 与其他页面重复`)
    titles.add(title)
    assert.match(html, /<meta\s+name="description"\s+content="[^"]{20,}"/s, `${rel} 缺少有效 description`)
    assert.ok(html.includes(`href="${canonical}"`), `${rel} canonical 不匹配`)
    assert.match(html, /property="og:image"\s+content="https:\/\/ppdbxdawj\.github\.io\/chunzhi\/news\/og-cover\.jpg"/, `${rel} 缺少 og:image`)
    assert.match(html, /name="twitter:card"\s+content="summary_large_image"/, `${rel} 缺少 twitter:card`)
    for (const block of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
      const parsed = JSON.parse(block[1])
      assert.equal(parsed['@context'], 'https://schema.org', `${rel} JSON-LD @context 错误`)
    }
  }
  const robots = readFileSync(new URL('../robots.txt', import.meta.url), 'utf8')
  assert.match(robots, /Sitemap:\s*https:\/\/ppdbxdawj\.github\.io\/chunzhi\/sitemap\.xml/)
  const rootSitemap = readFileSync(new URL('../sitemap.xml', import.meta.url), 'utf8')
  const newsSitemap = readFileSync(new URL('./sitemap.xml', import.meta.url), 'utf8')
  for (const [, canonical] of pages) assert.ok(rootSitemap.includes(`<loc>${canonical}</loc>`), `根 sitemap 缺少 ${canonical}`)
  assert.ok(newsSitemap.includes('<loc>https://ppdbxdawj.github.io/chunzhi/news/</loc>'))
  const rootLlms = readFileSync(new URL('../llms.txt', import.meta.url), 'utf8')
  assert.match(rootLlms, /但愿来年春至，同篇再写双星。/)
})
test('首页区分预告、二创、进度、真实变动和过期内容', () => {
  const input = { today: '2026-12-17', next: { id: 'show-cook', date: '2026-12-17', relation: '节目预告' }, stories: [] }
  assert.equal(homeLead(input).event, 'show-cook')
  assert.equal(homeLead({ ...input, stale: true }).action, 'refresh')
  const resume = { name: '雪山谈心', id: 'snow-talk', done: 1, total: 3 }
  assert.equal(homeLead({ ...input, resume }).resume, resume.id)
  assert.equal(homeLead({ ...input, resume, changes: 4 }).action, 'catch')
  assert.equal(homeLead({ ...input, next: null, first: true }).action, 'startHere')
  assert.equal(homeLead({ ...input, next: null }).action, 'surprise')
  const fan = homeLead({ ...input, next: null, stories: [{ id: 'test', category: '二创' }] })
  assert.match(fan.label, /二创/)
  assert.equal(fan.story, 'test')
  const old = homeLead({ ...input, next: null, stories: [{ id: 'old', category: '补课' }] })
  assert.match(old.label, /回看/)
})
test('变动标签以本机分界线和阅读版本为准，不拿总修订次数当作新补', () => {
  const t = { id: 't', rev: 3, links: [{ at: '2026-12-15T12:00+08:00', url: 'https://www.douyin.com/video/123' }] }
  const mark = { seen: { t: 2 }, links: { t: [] }, stamp: '2026-12-14T13:00+08:00' }
  assert.equal(storyUpdate(t, mark, 0), '新补 1 条原帖')
  assert.equal(storyUpdate(t, mark, 3), '')
  const same = checkpoint({ items: [t], checked: mark.stamp })
  assert.equal(storyUpdate(t, same, 0), '')
  assert.equal(storyUpdate({ ...t, rev: 4 }, same, 3), '资料已修订')
  assert.equal(storyUpdate(t, { ...mark, seen: {} }, 0, '2026-12-17T12:00+08:00'), '新收录')
  assert.equal(storyUpdate(t, { ...mark, seen: {} }, 0, '2026-12-17T12:01+08:00'), '补收旧帖')
})
test('随机回看优先未读双人内容，往年今日只能依据真实原帖日期', () => {
  const fan = { id: 'fan', title: '双人二创', rev: 1, links: [{ at: '2025-12-17T12:10+08:00' }] }
  const other = { ...fan, id: 'other', links: [{ at: '2026-12-17T12:10+08:00' }] }
  const solo = { ...fan, id: 'single', title: '单人训练' }
  assert.equal(surprise([fan, other, solo], { other: 1 }), fan)
  assert.equal(surprise([solo], {}), undefined)
  assert.equal(anniversary([solo, other, fan], '2026-12-17'), fan)
  assert.equal(anniversary([fan], '2026-12-18'), undefined)
})
test('昵称和梗在网页、CLI 和 MCP 的第一条命中一致', () => {
  for (const [query, id] of [
    ['礼根生日', 'confetti'],
    ['青稚哄白小纯', 'team-mic'],
    ['8.5', 'score'],
    ['青稚转会想念', 'miss-you'],
    ['炸牛粪', 'newcoat'],
    ['兔子和刺猬', 'picturebook'],
    ['彩排站位', 'positions'],
    ['接电话', 'phone'],
    ['坐姿', 'sit'],
    ['铁幕演讲', 'timeline'],
  ]) {
    if (!f.items.some((t) => t.id === id)) continue
    assert.equal(askWithin(f, query, now).items[0]?.id, id, query)
    assert.equal(call('ask', { question: query }).items[0]?.id, id, query)
  }
})
test('二创和个人赛况不能冒充今天的新互动', () => {
  const sub = sample('teamcut', 'cup-1216', 'entry-cczz', 'detail-company')
  const pair = selectStories(sub, { period: 'day', pair: true }, now)
  for (const q of ['今天有新糖吗', '今天有同框吗', '今天发糖了吗']) {
    const r = call('ask', { question: q }, now, sub)
    assert.equal(r.items.length, 0)
    assert.deepEqual(r.alternatives || [], pair)
  }
  assert.deepEqual(askWithin(sub, '今天的双人剪辑', now).items, pair)
  assert.ok(askWithin(f, '最近有什么新的糖点', now).items.every((t) => t.category === '新糖'))
})
test('新话题能进双人选集，单人合集和动态不自动混入', () => {
  assert.ok(isPair({ title: '新比赛的双人片段', category: '动态', note: '回放' }))
  assert.equal(isPair({ title: '青稚和小纯的单人剪辑', category: '二创', note: '两条比赛剪辑' }), false)
  const result = call('updates', { seen: {}, pair: true })
  assert.ok(result.items.every(isPair))
  assert.equal(call('updates', { seen: result.batchVersions, pair: true }).pending, 0)
})
test('有过记录的旧话题只在新增原链上显示新补', () => {
  const t = { id: 'demo', rev: 1, links: [{ url: 'https://www.douyin.com/video/1234567890123456789' }] }
  const m = checkpoint({ checked: current.checked, items: [t] })
  const link = { url: 'https://www.douban.com/group/topic/12345678/' }
  const revised = { ...t, rev: 2, links: [link, ...t.links] }
  assert.deepEqual(newLinks(revised, m), [link])
  assert.deepEqual(newLinks(t, m), [])
  assert.deepEqual(newLinks(revised, { seen: m.seen }), [])
  assert.deepEqual(checkDelta({ ...f, items: [revised] }, m).revised, [revised])
})
test('同一份原帖在小报和订阅中按北京时间分组，精选双人优先', () => {
  for (const period of ['day', 'week', 'month', '24h']) {
    const data = report(f, period, '2026-12-16', now)
    const agent = call('report', { period, limit: 50 })
    assert.equal(data.items.length, agent.summary.topics)
    assert.equal(data.items.flatMap((t) => t.links).length, agent.summary.links)
    assert.ok(shortDigest(data).includes(data.url))
    if (data.items.some(isPair)) assert.ok(isPair(data.sorted[0]))
  }
})
test('两小时没更新时读取端提示过期', () => {
  const t = Date.parse(f.checked)
  assert.equal(call('status', {}, t + 7200e3).stale, false)
  assert.equal(call('status', {}, t + 7200e3 + 1).stale, true)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ask, find, stamp } from './core.js'
import { collections, keyword } from './collections.js'
import { teamStatus } from './home.js'
import { sourceReport, validateSources } from './sources.js'
import { cleanFollows } from './source-follow.js'
import { apply } from './round.mjs'
import {
  validateSiteConfig,
  applySiteConfig,
  getSiteConfig,
  getDynamicReaderPaths,
  resetSiteConfig,
  safeOutletHref,
} from './site-config.js'
import { applyExtrasToDom, chineseCount, formatBodyWithHighlights } from '../src/features/extras/extras-live.js'

const seedConfig = JSON.parse(readFileSync(new URL('./site-config.json', import.meta.url), 'utf8'))
const feedDoc = JSON.parse(readFileSync(new URL('./feed.json', import.meta.url), 'utf8'))
const sourcesDoc = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'))

test('site-config.json 种子通过强校验，且单调时间锁阻止旧配置覆盖新配置', (t) => {
  t.after(() => resetSiteConfig())
  const valid = validateSiteConfig(seedConfig)
  assert.equal(valid.schema, 1)
  assert.equal(valid.collections.length, 4)
  assert.equal(valid.radar.eveningHourBj, '22:30')
  assert.deepEqual(valid.radar.vipSources, ['tang', 'yue', 'rex'])
  assert.throws(() => validateSiteConfig({ ...seedConfig, radar: { eveningHourBj: '25:00' } }))
  assert.throws(() => validateSiteConfig({ ...seedConfig, radar: { hotMatchRank: 0 } }))
  assert.throws(() => validateSiteConfig({ ...seedConfig, radar: { vipSources: ['tang', 'tang'] } }))

  applySiteConfig({ ...seedConfig, updated: '2026-12-17T14:05+08:00' })
  assert.equal(getSiteConfig().updated, '2026-12-17T14:05+08:00')

  // 更旧的时间戳被静默忽略，保留新快照
  const ignored = applySiteConfig({
    ...seedConfig,
    updated: '2026-12-17T12:00+08:00',
    collections: [seedConfig.collections[0]],
  })
  assert.equal(ignored.updated, '2026-12-17T14:05+08:00')
  assert.equal(collections.length, 4)

  // 未来时间戳被严格拦截
  assert.throws(() => validateSiteConfig({ ...seedConfig, updated: '2099-01-01T00:00+08:00' }))
})

test('模块 1 & 2：零构建动态注入新梗词表、搜索直达、第五个主题书架与同队官宣覆盖', (t) => {
  t.after(() => resetSiteConfig())
  assert.equal(find(feedDoc, { q: '薄荷糖宇宙' }).length, 0)

  const updatedCfg = {
    ...structuredClone(seedConfig),
    updated: '2026-12-17T14:10+08:00',
    search: {
      aliases: {
        ...seedConfig.search.aliases,
        picturebook: seedConfig.search.aliases.picturebook + ' 薄荷糖宇宙 咖喱饭绝交(名场面)',
      },
      extraTerms: ['薄荷糖宇宙', '咖喱饭绝交(名场面)'],
      copyWords: {
        ...seedConfig.search.copyWords,
        picturebook: '薄荷糖 小白小刺',
      },
    },
    collections: [
      ...seedConfig.collections,
      {
        slug: 'reunion-cut',
        name: '重逢特辑',
        icon: 'film',
        blurb: '无需重新打包前端，直接由 JSON 下发的第五个专题书架。',
        ids: ['hello', 'hug'],
      },
    ],
    readerPaths: [
      {
        terms: ['第九期加更', '番外彩蛋+'],
        href: 'milestones.html#snow',
        label: '番外彩蛋指路 · 雪山谈心后记',
      },
    ],
    teamReunion: {
      date: '2026-12-17',
      title: '春季大名单同队官宣',
      refs: [['PEL 官方公告', 'https://www.sina.cn/news/detail/5377053093790075.html']],
    },
  }

  applySiteConfig(updatedCfg)
  assert.equal(find(feedDoc, { q: '薄荷糖宇宙' })[0]?.id, 'picturebook')
  assert.equal(ask(feedDoc, '想看薄荷糖宇宙那条', Date.parse('2026-12-17T15:15+08:00')).items[0]?.id, 'picturebook')
  assert.equal(
    ask(feedDoc, '咖喱饭绝交(名场面)在哪', Date.parse('2026-12-17T15:15+08:00')).items[0]?.id,
    'picturebook',
  )
  const pbItem = feedDoc.items.find((x) => x.id === 'picturebook')
  assert.equal(keyword(pbItem), '纯稚 薄荷糖 小白小刺')
  assert.equal(collections.length, 5)
  assert.equal(collections[4].slug, 'reunion-cut')

  const dynPaths = getDynamicReaderPaths()
  assert.equal(dynPaths.length, 1)
  assert.ok(dynPaths[0][0].test('番外彩蛋+'))

  const status = teamStatus({ events: [], override: getSiteConfig().teamReunion })
  assert.equal(status.reunited, true)
  assert.equal(status.answer, '同队了！')

  // 缺少公开 https 出处的传闻不允许写入 teamReunion
  assert.throws(() =>
    validateSiteConfig({
      ...structuredClone(seedConfig),
      teamReunion: { date: '2026-12-17', title: '网传小道消息', refs: [] },
    }),
  )
})

test('模块 3：动态新增第 15 个追更源可校验、可统计、可持久化追更，且核心 14 源不可篡改', (t) => {
  t.after(() => resetSiteConfig())
  const extraBili = {
    id: 'gray-bili',
    name: 'Gray老师在轨道',
    owner: 'Gray老师在轨道',
    kind: 'bili',
    group: '陪看',
    url: 'https://space.bilibili.com/3546914463156935/channel/collectiondetail?sid=8888888',
    reader: 'https://www.bilibili.com/video/BV1p6WH6ZEPE/',
    tip: '波根二象性与分期陪看合集。',
  }

  applySiteConfig({
    ...structuredClone(seedConfig),
    updated: '2026-12-17T14:12+08:00',
    extraSources: [extraBili],
  })

  const nextChecked = stamp(Date.parse(sourcesDoc.checked) + 3600000)
  const updatedSources = apply(
    sourcesDoc,
    {
      checked: nextChecked,
      items: [
        {
          id: 'gray-bili',
          status: 'ok',
          mark: { key: '6', count: 6, ref: 'abcdef0123456789' },
        },
      ],
    },
    Date.parse(nextChecked),
  )

  assert.equal(validateSources(updatedSources).items.length, 15)
  const report = sourceReport(updatedSources, '波根二象性')
  assert.equal(report.count, 1)
  assert.equal(report.items[0].id, 'gray-bili')
  assert.deepEqual(cleanFollows({ 'gray-bili': 1, unknown: 3 }), { 'gray-bili': 1 })

  // 核心内置源 ID 禁止覆盖，非白名单域名禁止注入
  assert.throws(() =>
    validateSiteConfig({
      ...structuredClone(seedConfig),
      extraSources: [{ ...extraBili, id: 'qing' }],
    }),
  )
  assert.throws(() =>
    validateSiteConfig({
      ...structuredClone(seedConfig),
      extraSources: [{ ...extraBili, url: 'https://evil.example.com/list' }],
    }),
  )
})

test('模块 4：大事记与领嗑员增量 DOM 注入保持日期升序、更新中文计数并安全转义 HTML', () => {
  assert.equal(chineseCount(7), '七')
  assert.equal(chineseCount(8), '八')
  assert.equal(chineseCount(12), '十二')
  assert.equal(
    formatBodyWithHighlights('先看 30:33 与 <tag> 再听 45:59', ['30:33', '45:59']),
    '先看 <b>30:33</b> 与 &lt;tag&gt; 再听 <b>45:59</b>',
  )

  // 构造最小 DOM 桩验证按日期排序插入、锚点追加与计数刷新
  function makeEl(tag, attrs = {}) {
    return {
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      href: '',
      textContent: attrs.text || '',
      innerHTML: '',
      dataset: {},
      attrs: { ...attrs },
      children: [],
      getAttribute(k) {
        return this.attrs[k] || ''
      },
      append(child) {
        this.children.push(child)
      },
      insertBefore(child, ref) {
        const idx = this.children.indexOf(ref)
        if (idx >= 0) this.children.splice(idx, 0, child)
        else this.children.push(child)
      },
      remove() {},
      querySelector(sel) {
        if (sel === 'time') return this.timeEl || null
        if (sel === '#others') return this.children.find((c) => c.id === 'others') || null
        if (sel === 'a[href="#study"]') return this.children.find((c) => c.href === '#study') || null
        return null
      },
      querySelectorAll(sel) {
        if (sel === '[data-extra="1"]') return this.children.filter((c) => c.dataset?.extra === '1')
        if (sel === 'article') return this.children.filter((c) => c.tagName === 'ARTICLE')
        return []
      },
    }
  }

  const art1 = Object.assign(makeEl('article', { id: 'cup' }), {
    timeEl: { getAttribute: () => '2024-05-19' },
  })
  const art2 = Object.assign(makeEl('article', { id: 'return' }), {
    timeEl: { getAttribute: () => '2026-12-03' },
  })
  const timeline = makeEl('div')
  timeline.children.push(art1, art2)
  const jump = makeEl('nav')
  const studyLink = Object.assign(makeEl('a'), { href: '#study' })
  jump.children.push(studyLink)
  const countH2 = makeEl('h2', { text: '二个日子' })
  const shelf = makeEl('div')
  const others = makeEl('article', { id: 'others' })
  shelf.children.push(others)

  const fakeDoc = {
    createElement: (tag) => makeEl(tag),
    getElementById: () => null,
    querySelector(sel) {
      if (sel === '.timeline') return timeline
      if (sel === '.shelf') return shelf
      if (sel === 'nav.jump') return jump
      if (sel === 'aside .record h2') return countH2
      return null
    },
  }

  applyExtrasToDom(
    {
      ...structuredClone(seedConfig),
      updated: '2026-12-17T14:16+08:00',
      extraMilestones: [
        {
          id: 'ep-nine',
          date: '2026-12-10',
          badge: '第九期',
          navLabel: '第九期收官',
          title: '收官夜再同台',
          body: '从 18:20 看起。',
          highlights: ['18:20'],
          outlets: [['正片回顾', 'https://www.mgtv.com/b/914227/24844589.html']],
        },
        {
          id: 'mid-nov',
          date: '2026-11-20',
          badge: '加更篇',
          title: '插在十二月之前的节点',
          body: '自动按日期插在 12.03 前面。',
          outlets: [['站内名场面', './?moment=snow-talk']],
        },
      ],
      extraWatch: [
        {
          id: 'new-reactor',
          eyebrow: '逐帧细品',
          navLabel: '新领嗑员',
          title: '新领嗑员 · 第九期陪看',
          body: '连看两集不跳片头。',
          outlets: [['合集入口', 'https://www.bilibili.com/video/BV1p6WH6ZEPE/']],
        },
      ],
    },
    fakeDoc,
  )

  assert.deepEqual(
    timeline.children.map((c) => c.id),
    ['cup', 'mid-nov', 'return', 'ep-nine'],
  )
  assert.equal(countH2.textContent, '四个日子')
  assert.match(timeline.children[3].innerHTML, /<b>18:20<\/b>/)
  assert.deepEqual(
    shelf.children.map((c) => c.id),
    ['new-reactor', 'others'],
  )
  assert.match(timeline.children[1].innerHTML, /moments\/\?moment=snow-talk/)
  assert.equal(safeOutletHref('milestones/#snow'), true)
  assert.equal(safeOutletHref('calendar/?event=cup'), true)
  assert.equal(safeOutletHref('agent/push/#setup'), true)
  assert.equal(safeOutletHref('milestones.html#snow'), true)
  assert.equal(safeOutletHref('./?moment=snow-talk'), true)
  assert.equal(safeOutletHref('../milestones/#snow'), false)
  assert.equal(safeOutletHref('unknown-dir/#x'), false)
  assert.equal(safeOutletHref('javascript:alert(1)'), false)
  assert.equal(safeOutletHref('calendar/?token=abc'), false)
})

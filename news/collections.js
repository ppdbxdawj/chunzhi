// The order follows a story. Withdrawn entries are skipped by the reader.
export const defaultCollections = [
  {
    slug: 'tianba',
    name: '从天霸开始',
    icon: 'book',
    blurb: '刚看完《后会友期》，想知道他俩以前是什么样？从这栋八月就开好的楼看起，接着听听队内语音。',
    ids: [
      'timeline',
      'team-mic',
      'desk',
      'miss-you',
      'confetti',
      'basketball',
      'teammates',
      'pick-show',
      'cup-preview',
    ],
  },
  {
    slug: 'bunny',
    name: '兔子和刺猬',
    icon: 'bun',
    blurb:
      'PEL FRIENDS 里，小纯是「纯仔」，青稚是「兔稚」。后来有人翻到一本绘本，也是一只兔子和一只刺猬，还为了咖喱饭闹过绝交。你猜兔子叫什么？',
    ids: ['picturebook', 'cats', 'phone', 'newcoat', 'voicepack', 'calling'],
  },
  {
    slug: 'scenes',
    name: '名场面回放',
    icon: 'film',
    blurb: '从打招呼到彩排换位，这些地方很容易一晃就过去。点标题找原片，底下还留了大家常用的搜法。',
    ids: [
      'hello',
      'sit',
      'score',
      'menu',
      'choice',
      'portrait',
      'hug',
      'positions',
      'looks',
      'camera',
      'teams',
    ],
  },
  {
    slug: 'watch',
    name: '一起看节目',
    icon: 'mug',
    blurb: '一桌人聊起旧朋友，意见可多了。先给自己做道选择题，再听听选手、解说和豆瓣楼主各自怎么说。',
    ids: ['vote', 'paper', 'pride', 'girls', 'chen', 'teammate-ob', 'nov02', 'mic-echo'],
  },
]
export const collections = defaultCollections.map((c) => ({ ...c, ids: [...c.ids] }))
export const defaultWords = {
  sit: '同款 坐姿',
  'miss-you': '转会 想念',
  phone: '接电话 姿势',
  timeline: '天霸 青训 时间线',
  'team-mic': '天霸麦霸 第十二期',
  desk: '雕哥 OB 四号位',
  confetti: '18岁 礼花',
  basketball: '2025 运动会 篮球',
  teammates: '队友 反应',
  'pick-show': '之望 选人',
  'cup-preview': '刺激杯 突围赛',
  picturebook: '小白 小刺 绘本',
  cats: '两只猫',
  newcoat: '打牛粪 新衣服',
  voicepack: '语音包 片尾',
  calling: '哥哥喊庆波',
  hello: '打招呼 天花板',
  score: '加密打分 8.5',
  menu: '干湿豆皮 菜单卡',
  choice: '四选一',
  portrait: '公示照',
  hug: '公主抱 预告',
  positions: 'Suk 彩排 站位',
  looks: '偷看 对视',
  camera: '不想拍',
  teams: '第三回合',
  vote: '再见朋友 饭桌',
  paper: '张泉灵 电竞',
  pride: '傲慢与偏见',
  girls: '三个女生 解说',
  chen: '陈晓楠 对谈',
  'teammate-ob': '星y OB 点赞',
  nov02: '1102 汇总',
  'mic-echo': '听得见吗',
  'cup-1216': '刺激杯 卡点',
  teamcut: '体坛 天霸',
  'detail-company': '还好有你在',
  'entry-cczz': 'cczz 出场',
  'cup-finish': '白小纯 最后一波',
  strangers: '陌生人 日常',
  racing: '赛车 卡点',
  meteor: '恋爱循环',
  shanghai: '圈住你 上海 黄山',
  sixteen: '十六岁 青春',
  cold: '冷脸',
  chang: '浅唱 刺激杯',
}
let extraWords = Object.create(null)
export function applyCollectionsConfig({ collections: nextShelves, copyWords } = {}) {
  if (Array.isArray(nextShelves) && nextShelves.length) {
    collections.splice(
      0,
      collections.length,
      ...nextShelves.map((c) => ({
        slug: c.slug,
        name: c.name,
        icon: c.icon || 'book',
        blurb: c.blurb,
        ids: [...c.ids],
      })),
    )
  }
  extraWords = Object.create(null)
  for (const [k, v] of Object.entries(copyWords || {})) {
    if (!Object.hasOwn(Object.prototype, k) && /^[a-z][a-z0-9-]{1,49}$/.test(k) && typeof v === 'string' && v.trim()) {
      extraWords[k] = v.trim()
    }
  }
}
export function resetCollectionsConfig() {
  collections.splice(0, collections.length, ...defaultCollections.map((c) => ({ ...c, ids: [...c.ids] })))
  extraWords = Object.create(null)
}
export const keyword = (t) =>
  '纯稚 ' +
  (extraWords[t.id] || (Object.hasOwn(defaultWords, t.id) ? defaultWords[t.id] : '') || t.links[0].label)

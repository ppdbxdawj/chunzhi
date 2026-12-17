import { BAI, QING, OPENING, EVENING, changeNames, playlistOwner, playlistRounds, roundTitle, validTime, versionOf } from './playlist.js'
import { qing1218 } from './qing-1218.js'

// Legacy listening journal, extracted from e6c789e:index.html. Data access does not initialise the UI.
const MUSIC_URL = 'https://ppdbxdawj.github.io/chunzhi/music/'
const qingUpdates = qing1218.map(note => ({ ...note, who: QING }))
const editionURL = new URL('../edition.json', import.meta.url)
const mounts = new WeakMap()
let pendingEdition

function validStory(story) {
  return story && ['key', 'date', 'artist', 'title', 'lead', 'fact', 'reading', 'caveat', 'group']
    .every(field => typeof story[field] === 'string') &&
    Array.isArray(story.related) && Array.isArray(story.links) &&
    story.links.every(link => Array.isArray(link) && typeof link[0] === 'string' &&
      typeof link[1] === 'string' && link[1].startsWith('https://')) &&
    (!story.change || Object.hasOwn(changeNames, story.change)) &&
    !!playlistOwner(story) && (!story.observedAt || validTime(story.observedAt))
}

async function readEdition() {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 14500)
  try {
    const response = await fetch(editionURL, {
      cache: 'no-cache', signal: controller.signal, redirect: 'error', credentials: 'omit',
    })
    if (!response.ok) throw new Error('未能载入歌单轨迹')
    const { edition, stories } = await response.json()
    if (edition !== 1 || !Array.isArray(stories) || !stories.every(validStory))
      throw new Error('歌单数据格式有误')
    return stories.map(story => playlistOwner(story) === QING ? story : editStory(restorePosition(story)))
  } finally {
    clearTimeout(timeout)
  }
}

function loadEdition() {
  // Share an in-flight request between search and the journal. A failure can be retried.
  return pendingEdition ??= readEdition().finally(() => { pendingEdition = undefined })
}

function allNotes(stories) {
  return [...guestNotes, ...qingUpdates, ...qingNotes, ...stories].sort(byObservation)
}

/** Search and the shared reader get the same articles as the journal, not the raw snapshot text. */
export async function musicEntries() {
  return allNotes(await loadEdition()).map(note => ({
    ...note, who: ownerOf(note), summary: summaryOf(note),
    related: [...note.related], links: note.links.map(link => [...link]),
  }))
}

/** `initial` is a legacy path without '#'. Only the first render consumes it. */
export async function mountMusic(host, initial = 'playlist', onEdition) {
  const [runtime, stories] = await Promise.all([import('./music-react.js'), loadEdition()])
  mounts.get(host)?.()
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
  const style = document.createElement('link')
  style.rel = 'stylesheet'
  style.href = new URL('./music.css', import.meta.url).href
  const container = document.createElement('div')
  container.className = 'music'
  shadow.replaceChildren(style, container)

  // Inherit the site's cloud palette; mirror the settings for browsers without :host-context.
  function settings() {
    container.dataset.theme = document.documentElement.dataset.theme || 'day'
    container.dataset.size = document.documentElement.dataset.size || 'normal'
  }
  settings()
  const observer = new MutationObserver(settings)
  observer.observe(document.documentElement, { attributeFilter: ['data-theme', 'data-size'] })
  const Music = createApp(shadow, runtime)
  const root = runtime.createRoot(container)
  const render = entries => {
    root.render(runtime.jsx(Music, {
      stories: entries, initial, today: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    }))
    onEdition?.(entries)
  }
  let checked = Date.now()
  let refreshing = false
  async function refresh() {
    if (!host.isConnected) return dispose()
    if (document.hidden || host.hidden || refreshing || Date.now() - checked < 60000) return
    refreshing = true
    try {
      const updated = await loadEdition()
      if (mounts.get(host) === dispose) render(updated)
    } catch {
      // Keep the last successful snapshot and all local reader state until the next refresh.
    } finally {
      checked = Date.now()
      refreshing = false
    }
  }
  const interval = setInterval(refresh, 300000)
  document.addEventListener('visibilitychange', refresh)
  shadow.addEventListener('music-tab', refresh)
  function dispose() {
    if (mounts.get(host) !== dispose) return
    mounts.delete(host)
    clearInterval(interval)
    document.removeEventListener('visibilitychange', refresh)
    shadow.removeEventListener('music-tab', refresh)
    observer.disconnect()
    root.unmount()
    shadow.replaceChildren()
  }
  mounts.set(host, dispose)
  runtime.flushSync(() => render(stories))
  return dispose
}

// The guest and Qingzhi entries are embedded in the legacy edition alongside
// the original cover summaries, version notes and corrections to the opening snapshot.
const GUEST = "PEL 串门"
const guestNotes = [
  {
    "key": "pel-1899",
    "date": "2026-12-15",
    "pagePosition": 18,
    "title": "99",
    "artist": "Tizzy T",
    "group": "数字巧合",
    "lead": "翻完白小纯和青稚的第 18 行，我以为今天的作业交完了。结果诚C那边，18 旁边还跟着个 99。",
    "reading": "评论里有人许愿，能不能把《99》往上挪一格？还有人说，早上看它还排在 19，等再点开想截图，嘿，已经在 18 了。\n\n我又把那张图从上往下看了一遍。白小纯的 1，青稚的 8，再把歌名接上去，正好是楼主补的那四个数。\n\n1899。\n\n这回轮到我往下多看了一行。第 19 行，《嗯嗯（新版）》。\n\n行，连点头的都有了。",
    "fact": "小红书 · Mint是薄荷绿呀《cc叔叔真把99挪到18了》。楼主说这是诚C的歌单。截图中第 18 行是 Tizzy T《99》，第 19 行是蓝色狗尾草《嗯嗯（新版）》。楼主在二编里写了「1899」。",
    "caveat": "之前排在 19 是评论里的回忆。图片只拍到了这一刻，看不出曲序怎么变的。「1、8、久久」是大家接的梗。",
    "links": [
      [
        "小红书搜原帖 · cc叔叔真把99挪到18了",
        "https://www.rednote.com/search_result?keyword=cc%E5%8F%94%E5%8F%94%E7%9C%9F%E6%8A%8A99%E6%8C%AA%E5%88%B018%E4%BA%86&type=51"
      ]
    ],
    "related": [
      "december",
      "q18"
    ]
  }
]

const summaries = {
  "note-4d4974bd-747d-454b-abd4-30885a108cdf": "12 月 14 日上午，白小纯歌单第 24 首还是《春》。晚上再看，这个位置多了一首 DJWH 版的《叹云兮》，《春》和《下一篇章》都往后挪了一位。",
  "spring": "白小纯歌单里的《春》刚好排在第 24 首。大家把序号和歌名连起来念成「24 春」，一下就想起了 2024 年春季赛，白小纯和青稚一起捧杯的那天。",
  "visitor": "为什么听《张桂珍》会想到青稚？有观众记得，白小纯在直播里哼过唱到「故人」的那一句。也有人记得，青稚曾用这两个字形容白小纯。",
  "december": "12 月 12 日下午，小芒爱追星分别发帖欢迎白小纯和青稚参加湖南卫视跨年。当天晚上，粉丝晒出白小纯的歌单，第 18 首偏偏就叫《12.31》。",
  "patience": "《后会友期》里，白小纯想说「包容」，一开口说成了「包庇」。青稚也没好到哪儿去，把「归咎」说成了「归功」。现在一看到白小纯歌单里的《包容》，我就想笑。",
  "fairytale": "12 月 13 日那张截图里，白小纯的《童话》出现在播放队列里，光看那张图还不知道他有没有收藏。15 日再看，两个人喜欢的音乐里都有光良的《童话》。",
  "wind": "有粉丝听《问风》，想起白小纯写过的那场关于十七岁的梦。过了 47 分钟，另一条帖子晒出了截图，白小纯点过喜欢的正是希芙唱的这一版。",
  "petals": "马天宇在《后会友期》里问过青稚，想不想和白小纯和好。后来粉丝晒出白小纯的歌单，排在第一首的《落花》，唱的人刚好是马天宇。",
  "return": "12 月 8 日，粉丝晒了两张白小纯的歌单截图。第二张里，《思归怨》排到了最前面，原来的前三首都往后挪了一位，可歌单总数却从 86 变成了 85。",
  "chapter": "白小纯歌单里，第 24 首《春》后面紧接着第 25 首《下一篇章》。难怪粉丝会拿序号当年份。2024 年两人一起拿了春季赛冠军，2025 年就穿上了不同队伍的队服。",
  "night": "粉丝把青稚的《我想念》和白小纯的《褪黑素》拼在一起。睡不着的时候会想起谁？我想起了《后会友期》里，白小纯起身去关灯的那一幕。",
  "quiet": "「浅浅雀跃」念起来像一句话，其实是两首歌。粉丝晒出的截图里，白小纯的歌单上有《浅浅》，青稚的歌单上有《雀跃》。",
  "moon": "怎么同一首歌，一张图里排第一，另一张却在倒数第二？仔细看才发现，第一张是白小纯当时的播放顺序，第二张才是他收藏的歌单。",
  "memory": "11 月的截图里，《爱不爱难道我感受不到吗》后面紧跟着《爱也有期限，不过三两年》。12 月再看，两首歌之间多了一首《怎能把你忘掉（千年）》。",
  "overthink": "把白小纯的 1 号和青稚的 8 号拼成 18，再去找歌单第 18 首。正琢磨这数字有什么讲究，翻回第一首一看，好嘛，《过度理解》。",
  "here": "白小纯歌单里，《12.31》下面一首就是《有我呢》。知道他和青稚都要参加跨年晚会以后，我再读这两个歌名，脑子里就有了句对白。「跨年那天呢？」「有我呢。」",
  "calendar": "白小纯歌单里有两首《12.31》，一首排在第 18 行，另一首排在第 22 行。知道他和青稚都要参加跨年晚会后，我一下就记住了这个日期。",
  "imprint": "如果用白小纯歌单里的四首歌剪一条年终回顾，我会按《12.31》《印记》《春》《下一篇章》这个顺序放。唱到《春》，就放他们一起捧杯的画面。",
  "warmth": "酷狗介绍万妮达的《25°C》时，写到老朋友许久没见，一见面就笑了。读到这儿，我想起了白小纯和青稚在《后会友期》里重逢的样子。",
  "smile-slow": "白小纯的歌单里能找到两首《假装快乐》，这一首特意标了 0.9 倍速。要是用它剪视频，我想把镜头多留一会儿，看看他们笑完之后的表情。",
  "autumn": "白小纯歌单第二首叫《秋风突然冷》，第三首就暖和到了《25°C》。再往下翻几首，还有一首《问风》。这天气变得也太快了。",
  "breeze": "白小纯歌单开头有一首《问风》，快翻到底时又看见《你刚走风又来》。两首歌隔了大半份歌单，连起来念，倒像是终于等到了风的回信。",
  "home": "有粉丝把三首歌串成一个故事。从《住进你心里》到《你刚走风又来》，最后只剩《假装快乐》。我舍不得这个结尾，想把《住进你心里》留到最后。",
  "slow": "白小纯歌单里有快慢两版《Miss Her》。慢的这版，我想配给 2024 年春决的颁奖画面，从白小纯和青稚伸手去接奖杯的那一刻开始放。",
  "fast": "同样是剪白小纯和青稚夺冠那场比赛，换成 1.2 倍速的《Miss Her》，我想从天霸落后的时候开始。跟着鼓点看比分一点点追上来，多过瘾。",
  "years": "白小纯歌单里，两首歌的名字都带着「千年」。夹在中间的那首，偏偏叫《爱也有期限，不过三两年》。",
  "question": "粉丝把青稚的《怎么说我不爱你》和白小纯的《爱不爱难道我感受不到吗》拼在一起。以为能等到一句「爱」或「不爱」，结果两边都在反问。",
  "remember": "青稚的《我怀念的》，配上白小纯的《我的回忆不是我的》。看到粉丝拼的这两个歌名，我很好奇，同一场春季赛决赛，他们各自最记得哪一幕？",
  "silence": "白小纯歌单的最后一首是《你失联我失忆》。往前翻了翻粉丝做的歌名拼图，才发现有人给它配了青稚的《寂寞寂寞就好》。",
  "time": "粉丝把青稚的《我爱你但是我要回家》和白小纯的《爱也有期限，不过三两年》放在一起。读到「三两年」，我忍不住从他们一起夺冠那个赛季开始算。",
  "roam": "青稚歌单里有《先说谎的人》，白小纯歌单里有《陪你去流浪》。粉丝把两个歌名排在一起，我加了个逗号，读成了「先说谎的人，陪你去流浪」。",
  "only": "把粉丝做的歌名拼图从右往左读，白小纯这边先问《你把爱情给了谁》，青稚那边就回了两个字，《唯一》。",
  "smile": "白小纯歌单里的《假装快乐》，前面加上青稚歌单里薛之谦的《其实》，就成了「其实，假装快乐」。多了两个字，听起来倒像是终于肯说实话了。",
  "unspoken": "粉丝拼图里，青稚那边的视频标题太长，只看得到「你怪我走的太快，我怪你需要时……」。白小纯那边挨着它的歌，叫《无人知晓的我》。",
  "q26": "12 月 15 日早上，两个人的歌单翻到第 26 行，青稚这边是《最后一页》，白小纯那边是《下一篇章》。把歌名连起来读，刚翻过最后一页，下一篇章就开始了。",
  "q1": "青稚歌单第一首是庾澄庆的《春泥》。一看作词人，居然是伊能静。她后来坐在《后会友期》的观察室里，聊的正是青稚和白小纯。",
  "q18": "青稚歌单第 18 行是《我们的歌》，白小纯同一行是《12.31》。两个人都要参加跨年晚会，看到这两个歌名，我连想点的歌都选好了。",
  "q13": "青稚歌单里，《雀跃》旁边写着电影《再见17岁》的名字。再往下看一行，下一首叫《别怕变老》。刚和十七岁说完再见，就有人来安慰你了。",
  "q14": "白小纯和青稚都收藏了《童话》。我特意看了看歌名下面那行小字，两边都是光良唱的，连专辑名都一样，叫《十光年》。",
  "q24": "12 月 14 日上午，白小纯歌单第 24 首是《春》。第二天翻到青稚歌单的第 24 行，看到的是孙燕姿的《开始懂了》。把这两个歌名放在一起，我又想起了他们夺冠的那个春天。",
  "q25": "听到《遗失的心跳》，我想到的是 2024 年春季赛决赛。白小纯和青稚所在的天霸队，最后一天开打前还领先 21 分，打完两局反而落后了 1 分。",
  "q12": "青稚收藏的《雀跃》是电影《再见17岁》的主题曲。看到电影名，有粉丝又聊起青稚约白小纯看电影的往事。至于当时约的是哪部电影，还没人说得准。",
  "q16": "郭顶的《我们俩》从一张老照片唱起。我看天霸夺冠那张大合照也有个习惯，先看一眼奖杯，再把照片放大，找找白小纯和青稚站在哪儿。",
  "q52": "歌名翻成中文是「我们不再说话了」。可《后会友期》里两人赛前碰面，青稚先打了招呼，白小纯笑着回了声 Hello。要是用这首歌剪视频，我一定把这声招呼留下来。",
  "q38": "青稚的歌单里，蔡诗芸的《雨过后的风景》出现了两次。看到这个歌名，我想起节目里雨还没停，白小纯把伞往青稚那边偏了偏。",
  "q84": "青稚说过，他怀念以前和白小纯一起打球、一起训练的日子。所以再听孙燕姿的《我怀念的》，我总想在歌名后面接一句，「是一起打球」。",
  "q6": "青稚歌单里有两版《富士山下》。听到歌里那件风衣，我想起节目里下雨的那天。白小纯撑着伞，往青稚那边偏了偏。",
  "q41": "粉丝把青稚歌单里的《其实》和白小纯歌单里的《假装快乐》放在一起。要是先收到一句「其实」，等了半天才等到「假装快乐」，你会怎么回？",
  "q61": "看粉丝做的歌名拼图，青稚这边写着《我想念》。我以为后面会接个人名，结果白小纯那边接的是《褪黑素》。这下连他在节目里关灯的画面都想起来了。",
  "q80": "白小纯歌单里有首《你把爱情给了谁》，粉丝用青稚的《唯一》来答。光看歌名，答案挺干脆。可邓紫棋一开口，问的却是对方到底懂不懂「唯一」。",
  "q63": "听青稚歌单里的《倒带》，我想把《后会友期》倒着看一遍。从两人赛前见面打招呼，倒回他们坐在小屋里，紧张得连词都说错的那一晚。",
  "q10": "青稚歌单第 10 行是鹿晗的《我们的明天》演唱会版，这首歌也是电影《重返20岁》的主题曲。往下两行，《雀跃》旁边写着另一部电影，《再见17岁》。",
  "q71": "《怎么说我不爱你》这句，停顿的位置一换，意思就变了。可以是「我怎么开口说不爱你」，也可以是「你怎么能说我不爱你」。",
  "q72": "青稚歌单里的《我爱你但是我要回家》，被粉丝配上了白小纯的《爱也有期限，不过三两年》。一个说要回家，一个已经开始算日子了。",
  "q49": "粉丝拼图里，青稚这首歌的副标题只露出「苍白的话语刺痛着……」，旁边恰好是白小纯的《陪你去流浪》。直到看见完整歌名，才知道被刺痛的是耳朵。",
  "q4": "青稚歌单第 4 行和第 17 行都是陶喆的《爱我还是他》。点开看，一首收在现场专辑里，另一首来自《太平盛世》。原来同一首歌，他留了两个版本。",
  "pel-1899": "粉丝晒出的诚C歌单截图里，第 18 行是 Tizzy T 的《99》。把白小纯的 1 号、青稚的 8 号和歌名连起来，就是大家说的「1899」。最后两个 9，读作「久久」。"
}

const isGuest = note => !!note && guestNotes.some(item => item.key === note.key)
const QING_URL = "https://www.qishui.com/share/playlist?playlist_id=7456121387603771401"
const BAI_URL = "https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100"
const qingNotes = [
  {
    "key": "q26",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:39+08:00",
    "pagePosition": 26,
    "title": "最后一页",
    "artist": "江语晨",
    "version": "恋习",
    "group": "两边一起读",
    "lead": "两份歌单都翻到 26。青稚这边是《最后一页》，白小纯那边，刚好接了一首《下一篇章》。",
    "reading": "江语晨在歌里问，故事写到这里，还能不能重写？\n\n要我选，我舍不得改掉 2024 年 5 月 19 日。天霸的奖杯，谁都别动。倒是后来那段见了面也不知道怎么开口的日子，能不能剪短一点？\n\n算了，写到这儿，我又想把笔还给他们。12 月 3 日那篇节目报道我很喜欢。赛前碰上，青稚先打了招呼，白小纯笑着回了声 Hello。",
    "fact": "12 月 15 日早上，两份歌单的第 26 行分别是江语晨《最后一页》和无尾兔《下一篇章》。12 月 14 日上午，白小纯这首还排在 25，晚上前面多显示了《叹云兮(DJ版)》，才到了 26。打招呼的经过见四川网络广播电视台的节目报道。",
    "caveat": "两首歌碰巧排在同一行，收藏的日子未必挨得近。",
    "links": [
      [
        "LINE MUSIC · 江语晨《最后一页》",
        "https://music-tw.line.me/track/1018375002"
      ],
      [
        "四川网络广播电视台 · 12 月 3 日，赛前打招呼",
        "https://m.weibo.cn/2/detail/5372075960701390"
      ],
      [
        "芒果TV · 《后会友期》第 8 期（下）",
        "https://www.mgtv.com/b/914227/24844589.html"
      ],
      [
        "澎湃新闻 · 2024 PEL 春季赛决赛",
        "https://www.thepaper.cn/newsDetail_forward_27440493"
      ]
    ],
    "related": [
      "chapter",
      "q24",
      "q25"
    ]
  },
  {
    "key": "q1",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 1,
    "title": "春泥",
    "artist": "庾澄庆",
    "version": "我...真的受伤了",
    "group": "节目回声",
    "lead": "白小纯那边的「24 春」我记了好久。翻开青稚的歌单，头一首《春泥》。再去看谁写的词，居然是伊能静。",
    "reading": "她写过一首歌，把难熬的事埋进土里，等下一回开花。好多年后，她坐在《后会友期》的观察室里，聊起了青稚和白小纯。\n\n读到她说的那段话，我还有点不服气。都一起拿过冠军了，怎么还说不够了解？\n\n后来想想，知道队友下一秒往哪儿跑，和知道他今天为什么不说话，好像真是两回事。\n\n顺手又翻了翻白小纯那边的《落花》。唱歌的马天宇，恰好问过青稚想不想和好。怎么连节目里替他俩操过心的人，也在两份歌单里碰头了。",
    "fact": "庾澄庆《春泥》的词作者是伊能静。11 月 19 日新派新闻报道了她对两人的观察。马天宇提问的细节见 10 月 30 日巨星相遇記的节目回顾。",
    "caveat": "汽水这行标的是《我...真的受伤了》。下方《哈林天堂》里的《春泥》用来查词曲署名，录音是否相同还不清楚。",
    "links": [
      [
        "LINE MUSIC · 庾澄庆《春泥》词曲署名",
        "https://music-tw.line.me/track/1026979002"
      ],
      [
        "新派新闻 · 伊能静在观察室聊两位队友",
        "https://www.sina.cn/news/detail/5367025516152194.html"
      ],
      [
        "巨星相遇記 · 马天宇的提问",
        "https://www.sina.cn/news/detail/5359793181297030.html"
      ]
    ],
    "related": [
      "petals",
      "spring",
      "q24"
    ]
  },
  {
    "key": "q18",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 18,
    "title": "我们的歌",
    "artist": "王力宏",
    "version": "改变自己",
    "group": "两边一起读",
    "lead": "把白小纯的 18 写在左边，青稚的 18 写在右边。左边有日期，右边有歌名，还缺个点歌人。",
    "reading": "白小纯，18，《12.31》。青稚，18，《我们的歌》。\n\n拿这张点歌条去跨年，署谁的名好呢？想了想，还是填「纯稚粉」最合适。\n\n王力宏写的是一首怎么听也听不腻的歌。等到很多年以后，哪怕跨年晚会唱了什么都记不清，我大概还会记得，曾经有一群人，看见 1 和 8 就想把它俩挨着写。",
    "fact": "12 月 15 日早上，白小纯歌单第 18 行是无关风月《12.31(正式版)》，青稚同一行是王力宏《我们的歌》。12 月 12 日，小芒爱追星分别发了两条跨年欢迎帖。",
    "caveat": "这张点歌条是我写着玩的。两条帖子都没说他们会合唱，也没公布这首歌。",
    "links": [
      [
        "小芒爱追星 · 白小纯的跨年欢迎帖",
        "https://www.sina.cn/news/detail/5375315339382337.html"
      ],
      [
        "小芒爱追星 · 青稚的跨年欢迎帖",
        "https://www.sina.cn/news/detail/5375315381847175.html"
      ],
      [
        "LINE MUSIC · 王力宏《我们的歌》",
        "https://music-tw.line.me/track/7165351005"
      ]
    ],
    "related": [
      "december",
      "here",
      "q16"
    ]
  },
  {
    "key": "q13",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:39+08:00",
    "pagePosition": 13,
    "title": "别怕变老",
    "artist": "王以太、艾热 AIR",
    "version": "幸存者的负罪感",
    "group": "歌单随笔",
    "lead": "大家忙着看《雀跃》的小字「再见17岁」，我多往下滑了一行。紧挨着它的歌，叫《别怕变老》。",
    "reading": "把这两个标题抄在一起，我忽然觉得十七岁没那么难告别了。\n\n十七岁的时候，能说的以后太多了。以后进一队，以后上场，以后拿冠军。长大一点，愿望倒可以小很多。下回见面能不能先打个招呼？\n\n我喜欢这份歌单给十七岁挑的下一个词。是「别怕」。",
    "fact": "青稚这页的 12、13、14，依次是《雀跃》《别怕变老》《童话》。12 月 2 日椰椰夜夜耶发帖聊过「再见17岁」。后来节目里赛前打招呼的片段由四川网络广播电视台报道。",
    "caveat": "这一段写给看比赛的人。歌单上挨得近，实际收藏时间可能隔得很远。",
    "links": [
      [
        "椰椰夜夜耶 · 12 月 2 日的《雀跃》",
        "https://www.sina.cn/news/detail/5371651296333175.html"
      ],
      [
        "Apple Music · 王以太、艾热 AIR《别怕变老》",
        "https://music.apple.com/us/song/1751785993"
      ],
      [
        "四川网络广播电视台 · 12 月 3 日，赛前打招呼",
        "https://m.weibo.cn/2/detail/5372075960701390"
      ]
    ],
    "related": [
      "q12",
      "q14",
      "wind"
    ]
  },
  {
    "key": "q14",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 14,
    "title": "童话",
    "artist": "光良",
    "version": "十光年",
    "group": "两边一起读",
    "lead": "你拿手把两边的《童话》都挡住，看看底下那行小字。连专辑名都一样，光良，《十光年》。",
    "reading": "12 月 2 日，大家顺着《雀跃》聊起十七岁。我往下看了两行，记住了光良。\n\n隔了快两周，终于可以把两边的歌单摊开来看了。青稚的第 14 行，白小纯的第 38 行。手指在两张歌单之间来回切，只有前面的数字在变。\n\n《童话》太熟了，熟到你在人群里起个头，旁边随便谁都能接。我偏偏在两份歌单里把这行小字看了三遍。",
    "fact": "12 月 15 日早上，两张汽水歌单都写着《童话》、光良、《十光年》。12 月 13 日讨论里那张播放队列没有用来排号。",
    "caveat": "歌手和专辑标注一致。没有曲目编号，没法认定是同一条录音，更排不出谁先听到。",
    "links": [
      [
        "椰椰夜夜耶 · 12 月 2 日的《雀跃》",
        "https://www.sina.cn/news/detail/5371651296333175.html"
      ],
      [
        "SromanticismL · 12 月 13 日的帖子",
        "https://www.sina.cn/news/detail/5375763966591919.html"
      ]
    ],
    "related": [
      "fairytale",
      "q13",
      "q16"
    ]
  },
  {
    "key": "q24",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:39+08:00",
    "pagePosition": 24,
    "title": "开始懂了",
    "artist": "孙燕姿",
    "version": "我要的幸福",
    "group": "节目回声",
    "lead": "以前看到 24，我只会往后接一个「春」。今天看青稚的歌单，24 后面跟的却是「开始懂了」。",
    "reading": "最喜欢孙燕姿给歌名留的那两个字，开始。\n\n悬崖小屋里，白小纯把包容说成包庇，青稚把归咎说成归功。刚看的时候光顾着笑了，后来才觉得，两个人都这么着急把话讲清楚，结果一个比一个词不达意。\n\n比赛结束，当晚就有成绩单。两个人坐下来复盘从前的事，聊了好几期，能多听懂一句也挺好的。",
    "fact": "12 月 14 日上午，白小纯的 24 是《春》，晚上变成了《叹云兮(DJ版)》。青稚的 24 记于 12 月 15 日。第三期小屋对话见首席人物观的节目回顾。",
    "caveat": "「24 春」说的是白小纯当时那份歌单。这里借了同一个数字，隔着一天读。",
    "links": [
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ],
      [
        "碎嘴小喇叭 · 11 月 23 日聊复盘",
        "https://www.sina.cn/news/detail/5368446427860377.html"
      ],
      [
        "LINE MUSIC · 孙燕姿《开始懂了》词曲",
        "https://music-tw.line.me/track/1028711032"
      ]
    ],
    "related": [
      "spring",
      "patience",
      "q25"
    ]
  },
  {
    "key": "q25",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:39+08:00",
    "pagePosition": 25,
    "title": "遗失的心跳",
    "artist": "萧亚轩",
    "version": "Super Girl 爱 无畏 新歌＋精选",
    "group": "赛场记忆",
    "lead": "2024 年春决，天霸带着 21 分的优势进最后一天。两局过后，反倒落后 1 分。说起心跳，我先想起那张积分榜。",
    "reading": "歌里的人一到夜里就被回忆叫醒。我看旧比赛也有个毛病，明明知道最后谁举杯，还是会把进度条拖回比分反过来的那一刻。\n\n最好再关掉弹幕，别让人提前打出恭喜天霸。让我跟那天一样，再紧张一次。",
    "fact": "澎湃新闻的决赛报道写到，江西 TJB 在最后一天打完两局后领先苏州天霸 1 分。天霸最终以 172 分夺冠，青稚拿到总决赛 FMVP。",
    "caveat": "《遗失的心跳》写感情里的失落。这里借歌名记一次看比赛的心情，没把它算成比赛配乐。",
    "links": [
      [
        "LINE MUSIC · 萧亚轩《遗失的心跳》",
        "https://music-tw.line.me/track/3776890013"
      ],
      [
        "澎湃新闻 · 2024 PEL 春季赛决赛",
        "https://www.thepaper.cn/newsDetail_forward_27440493"
      ]
    ],
    "related": [
      "q26",
      "q24",
      "spring"
    ]
  },
  {
    "key": "q12",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 12,
    "title": "雀跃",
    "artist": "任然、小来",
    "version": "电影《再见17岁》主题曲",
    "group": "旧照片",
    "lead": "说来好笑，让我记住《雀跃》的，是后面那串平时嫌长、恨不得让播放器藏起来的电影名。",
    "reading": "「再见17岁」。只看这几个字，我想到的是一件挺小的事。\n\n12 月 2 日晚上，又有人翻到青稚约白小纯看电影的旧事。网友忙着找当年的片段，我倒想问，要是真去看，两个人会挑刚好赶得上的一场，还是能睡个懒觉的午后场？\n\n电影叫什么，后来去没去，我都不知道。光是想到他们得先商量几点出门，就够我高兴一会儿了。",
    "fact": "12 月 2 日中午，椰椰夜夜耶晒出《雀跃》。当天晚上，岱岱爱吃薯片发帖聊到约看电影的往事。汽水在这首歌后面标着电影《再见17岁》主题曲。",
    "caveat": "没找到那次直播的完整回放，也不知道他们看了哪部电影。两件事只在这篇手记里碰巧遇上。",
    "links": [
      [
        "椰椰夜夜耶 · 12 月 2 日的《雀跃》",
        "https://www.sina.cn/news/detail/5371651296333175.html"
      ],
      [
        "岱岱爱吃薯片 · 12 月 2 日的电影话题",
        "https://m.weibo.cn/2/detail/5371817344893310"
      ]
    ],
    "related": [
      "quiet",
      "q13",
      "wind"
    ]
  },
  {
    "key": "q16",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 16,
    "title": "我们俩",
    "artist": "郭顶",
    "version": "微微",
    "group": "赛场记忆",
    "lead": "听郭顶唱到那张老照片，我才发现，自己每次看天霸的夺冠合照，都要把一张大合影看上两遍。",
    "reading": "第一遍看奖杯。第二遍，手指按住屏幕往外一推，找青稚，再往旁边找白小纯。\n\n郭顶这首歌开头，把两个人站哪边都记得清清楚楚。我却老记不牢。好在合影里的人谁也不会走，认错了就缩回去，再找一遍。",
    "fact": "郭顶《我们俩》从一张合影写起。2024 年 5 月 19 日天霸拿到春季赛冠军，两人是当时的队友。",
    "caveat": "这是我看合照的习惯，没拿歌词里的左右站位去套某一张照片。",
    "links": [
      [
        "酷狗音乐 · 郭顶《我们俩》",
        "https://www.kugou.com/song-36/16yr66.html"
      ],
      [
        "澎湃新闻 · 2024 PEL 春季赛决赛",
        "https://www.thepaper.cn/newsDetail_forward_27440493"
      ],
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ]
    ],
    "related": [
      "q18",
      "q84",
      "spring"
    ]
  },
  {
    "key": "q52",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 52,
    "title": "We Don’t Talk Anymore",
    "artist": "Charlie Puth、Selena Gomez",
    "version": "Mr. Collipark Remix",
    "group": "节目回声",
    "lead": "要是拿这首剪纯稚，我会故意少放一句。等他们迎面碰上，把音乐切掉，留给白小纯那声 Hello。",
    "reading": "英文歌名念完要好几拍。把它推翻，两个音节就够了。\n\n我喜欢那声 Hello 还有一个缘故。等在旁边的人可以问他们和好了没有，网上也可以剪出几十分钟的长视频。可真到了见面的几秒钟，青稚先打招呼，白小纯回了一声，谁也不用先把这两年的事情讲完。",
    "fact": "12 月 3 日四川网络广播电视台的报道写了这次赛前碰面。青稚歌单里是 Mr. Collipark 混音，曲名中另有 feat. Selena Gomez。",
    "caveat": "这是我给剪辑想的停顿。节目当时放的音乐还没核到。",
    "links": [
      [
        "四川网络广播电视台 · 12 月 3 日，赛前打招呼",
        "https://m.weibo.cn/2/detail/5372075960701390"
      ],
      [
        "芒果TV · 《后会友期》第 8 期（下）",
        "https://www.mgtv.com/b/914227/24844589.html"
      ],
      [
        "Apple Music · Mr. Collipark 混音",
        "https://music.apple.com/us/song/1484826371"
      ]
    ],
    "related": [
      "q26",
      "silence",
      "q41"
    ]
  },
  {
    "key": "q38",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:45:03+08:00",
    "pagePosition": 38,
    "title": "雨过后的风景",
    "artist": "Dizzy Dizzo（蔡诗芸）",
    "version": "雨过后的风景",
    "group": "节目回声",
    "lead": "同一页里，两次看见《雨过后的风景》。我想起的却是雨还没停的时候，白小纯把伞往青稚那边偏了偏。",
    "reading": "蔡诗芸唱雨，连哪年哪月都记不真切了，还记得有人为自己淋过雨。\n\n读到节目回顾里那把伞，我脑子里先冒出个有点扫兴的问题。往那边多遮一点，自己这边的肩膀是不是就要湿了？\n\n算了。伞要是够大，哪还看得见他把手往哪边挪。",
    "fact": "首席人物观的 12 月 9 日回顾提到偏伞。歌单第 38 行和第 56 行 都署名蔡诗芸，前一行下面写着《雨过后的风景》，后一处是《黑色彩虹》。",
    "caveat": "偏伞来自文字回顾。两处专辑名不同，光看歌单分不出录音有没有差别。",
    "links": [
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ],
      [
        "酷狗音乐 · 《黑色彩虹》里的《雨过后的风景》",
        "https://www.kugou.com/song-36/ks06a.html"
      ]
    ],
    "related": [
      "warmth",
      "q6",
      "q61"
    ],
    "also": 56
  },
  {
    "key": "q84",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 84,
    "title": "我怀念的",
    "artist": "孙燕姿",
    "version": "逆光",
    "group": "粉丝二创",
    "lead": "「我怀念的」后面还缺几个字。看完青稚聊从前，我想给这里填上「一起打球」。",
    "reading": "先把奖杯和漫天的彩带都拿走。\n\n孙燕姿唱到有人曾经无话不谈，也曾一起做梦。我能想到最合适的画面，反而没有观众。两个人训练完，一个问另一个，走不走，打球去。\n\n前半句能让好多人想起那场春决。后半句，留给没有比赛的日子。",
    "fact": "11 月 17 日，笨蛋侦探把这首和《我的回忆不是我的》拼在一起。首席人物观后来写到，青稚怀念两人打球、训练的日子。",
    "caveat": "打球的事见报道。那句邀约是我补的，没当成直播原话。",
    "links": [
      [
        "LINE MUSIC · 孙燕姿《我怀念的》",
        "https://music-tw.line.me/track/1018277005"
      ],
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ],
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ]
    ],
    "related": [
      "remember",
      "q61",
      "q16"
    ]
  },
  {
    "key": "q6",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:45:03+08:00",
    "pagePosition": 6,
    "title": "富士山下",
    "artist": "陈奕迅",
    "version": "Eason Moving On Stage 1 - Live",
    "group": "听歌随想",
    "lead": "《富士山下》里我最舍不得的东西，是那件风衣。天冷了，明知该说再见，还是想让人穿暖一点再走。",
    "reading": "后来读到白小纯偏伞那一段，我倒回去找这首歌。找到两次，一次在第 6 行，一次在第 19 行。\n\n想把现场版放在散场时听，人声还很热闹。等回家收好伞，抖抖袖子上的水，再放一遍《What’s Going On…?》里的那首。到那时，歌里的风衣大概也该晾干了。",
    "fact": "第 6 行标着现场专辑，第 19 行写的是《What’s Going On…?》。偏伞的细节出自 12 月 9 日首席人物观的节目回顾。",
    "caveat": "这两次怎么听，是我给自己排的顺序。",
    "links": [
      [
        "LINE MUSIC · 陈奕迅《富士山下》现场版",
        "https://music-tw.line.me/track/1011868010"
      ],
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ]
    ],
    "related": [
      "q38",
      "warmth",
      "q4"
    ],
    "also": 19
  },
  {
    "key": "q41",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 41,
    "title": "其实",
    "artist": "薛之谦",
    "version": "意外",
    "group": "粉丝二创",
    "lead": "试着在聊天框打两个字，「其实」。就这么发出去。收消息的那个人，大概要盯着「对方正在输入」看好久。",
    "reading": "11 月那张拼图里，右边接的是《假装快乐》。我每次念到中间，都会不自觉加个逗号。\n\n薛之谦给这首歌起名字的时候也真舍得，后面那么多话，偏偏全给省了。有时候最难等的就是那个逗号。你明明已经知道他还有话说了。",
    "fact": "11 月 17 日笨蛋侦探把薛之谦《其实》和呆呆破《假装快乐》拼在一行。白小纯的歌单里还能找到另一首标着 0.9 降速的《假装快乐》。",
    "caveat": "聊天框是读这两个歌名时想象的场景。拼图没写降速。",
    "links": [
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ]
    ],
    "related": [
      "smile",
      "smile-slow",
      "q52"
    ]
  },
  {
    "key": "q61",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 61,
    "title": "我想念",
    "artist": "汪苏泷",
    "version": "我想念",
    "group": "粉丝二创",
    "lead": "本来以为《我想念》后面会接个人名。把拼图放大一看，三个字，《褪黑素》。",
    "reading": "我第一次把它念通，是想起节目里关灯那段的时候。\n\n睡前有时候特别想念一个人。具体想他什么呢？比如已经困得眼睛都睁不开，忽然听见墙边轻轻「嗒」的一声。好了，今天可以不用爬起来了。\n\n再读一遍，想念后面跟着的，也可以是一件不用自己起床去做的小事。",
    "fact": "11 月 13 日，剧综班主任发帖聊白小纯关灯的片段。四天后，笨蛋侦探把《我想念》和《褪黑素》拼成一组。",
    "caveat": "关灯见节目帖。开关声和睡前的念头是我写的，没核到现场声音。",
    "links": [
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ],
      [
        "剧综班主任 · 11 月 13 日的关灯片段",
        "https://www.sina.cn/news/detail/5364588396941503.html"
      ]
    ],
    "related": [
      "night",
      "q84",
      "q38"
    ]
  },
  {
    "key": "q80",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 80,
    "title": "唯一",
    "artist": "G.E.M. 邓紫棋",
    "version": "T.I.M.E.",
    "group": "粉丝二创",
    "lead": "「你把爱情给了谁？」要是只看歌名，两个字就能答完。等邓紫棋一开口，这份标准答案就作废了。",
    "reading": "《唯一》的第一句，先问对方懂不懂这两个字。\n\n于是把拼图从右念到左，原本以为会听见一问一答，结果两个人各有一个问题。光看标题的时候我还嫌「唯一」太短，现在觉得，整首歌拿来答也未必够。",
    "fact": "11 月 17 日的拼图把《唯一》和《你把爱情给了谁（抠抠版）》放在一起。这里按青稚歌单上邓紫棋的版本读歌词。",
    "caveat": "这一来一回是拼图的读法，和两个人说过什么无关。",
    "links": [
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ],
      [
        "LINE MUSIC · 邓紫棋《唯一》",
        "https://music-tw.line.me/track/7333826002"
      ]
    ],
    "related": [
      "only",
      "q71",
      "q4"
    ]
  },
  {
    "key": "q63",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 63,
    "title": "倒带",
    "artist": "蔡依林",
    "version": "城堡",
    "group": "节目回声",
    "lead": "要给《后会友期》装一个倒带键，我想从赛前那声 Hello 开始，往回倒。",
    "reading": "先让笑容收回去。再让两个人各自退回人群里。倒到小屋那场复盘，错说成「包庇」的那两个字也收回去，还给白小纯一次说对的机会。\n\n《倒带》最让人泄气的地方，是想等的那句话，等来了又嫌晚。幸好看节目可以随时按播放。再来一遍，还是会有人先打招呼。",
    "fact": "打招呼见 12 月 3 日四川网络广播电视台的节目报道。悬崖小屋里的口误见首席人物观的回顾。",
    "caveat": "倒放是剪辑设想。这里按节目呈现的先后写，录制日期没有排过。",
    "links": [
      [
        "LINE MUSIC · 蔡依林《倒带》",
        "https://music-tw.line.me/track/1029367010"
      ],
      [
        "四川网络广播电视台 · 12 月 3 日，赛前打招呼",
        "https://m.weibo.cn/2/detail/5372075960701390"
      ],
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ]
    ],
    "related": [
      "patience",
      "q52",
      "q24"
    ]
  },
  {
    "key": "q10",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 10,
    "title": "我们的明天（Live in Beijing）",
    "artist": "鹿晗",
    "version": "2016鹿晗重启 Reloaded 巡回演唱会-北京站",
    "group": "听歌随想",
    "lead": "鹿晗的《我们的明天》有个电影版，电影叫《重返20岁》。隔了两行，青稚歌单里的另一部电影叫《再见17岁》。",
    "reading": "我在纸上写了个「重返」，又写了个「再见」。写完才发现，怎么连年纪都排反了。\n\n看纯稚的剪辑也是这样。前一秒还在节目里，下一秒已经穿回同一件队服。多亏有那么多人存着旧比赛。想再看他们做一回队友，进度条往左一拖就到了。",
    "fact": "青稚这里列的是北京演唱会版。电影《重返20岁》的主题曲也叫《我们的明天》。《雀跃》旁边的电影名是《再见17岁》。",
    "caveat": "电影原声和演唱会分开记。这里的年纪取自片名。",
    "links": [
      [
        "LINE MUSIC · 鹿晗《我们的明天》电影主题曲",
        "https://music-tw.line.me/track/7729578001"
      ],
      [
        "椰椰夜夜耶 · 12 月 2 日的《雀跃》",
        "https://www.sina.cn/news/detail/5371651296333175.html"
      ]
    ],
    "related": [
      "q12",
      "q13",
      "wind"
    ]
  },
  {
    "key": "q71",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 71,
    "title": "怎么说我不爱你(DJAh)",
    "artist": "DJAh",
    "version": "怎么说我不爱你(DJAh)",
    "group": "粉丝二创",
    "lead": "我给这七个字试了两种断句。第一遍还在犹豫，第二遍就有点委屈了。",
    "reading": "「怎么说，『我不爱你』？」难的是怎么开口。\n\n「怎么说我不爱你？」这回倒要问问，谁说的？\n\n再把白小纯那边的《爱不爱难道我感受不到吗》放回来。第一种念法，像被人抢先说破。换成第二种，两边都急着反问，怕是连停下来听一句的空隙都没有。",
    "fact": "笨蛋侦探在 11 月 17 日把这两首歌配成一组。青稚这边署名 DJAh。",
    "caveat": "标点是我添的。两种读法都只看歌名。",
    "links": [
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ]
    ],
    "related": [
      "question",
      "q80",
      "q41"
    ]
  },
  {
    "key": "q72",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 72,
    "title": "我爱你但是我要回家",
    "artist": "无面小生、口古口古、ET、Happer",
    "version": "我爱你但是我要回家",
    "group": "粉丝二创",
    "lead": "念到「但是」，我已经替这首歌想好一大段苦衷。后面跟的居然是「我要回家」。",
    "reading": "「我要回家」太日常了，听起来很像球打到一半，天黑了，有人从楼上喊你吃饭。\n\n想起青稚怀念过一起训练、打球的日子。最让人羡慕的，可能就是那会儿打一半各自回去了，也不用郑重其事约下一次。反正明天还要见。",
    "fact": "11 月的歌名拼图给它配了《爱也有期限，不过三两年》。一起打球、训练的往事见首席人物观的回顾。",
    "caveat": "天黑喊人吃饭是歌名让我想到的情景。",
    "links": [
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ],
      [
        "首席人物观 · 12 月 9 日的节目回顾",
        "https://m.thepaper.cn/newsDetail_forward_34660145"
      ]
    ],
    "related": [
      "time",
      "q84",
      "q16"
    ]
  },
  {
    "key": "q49",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 49,
    "title": "先说谎的人（苍白的话语刺痛着耳朵）",
    "artist": "张鑫、h3R3",
    "version": "先说谎的人（苍白的话语刺痛着耳朵）",
    "group": "粉丝二创",
    "lead": "那张旧图偏偏在「刺痛着」这里截住了。我往右读，一不留神，就把《陪你去流浪》读成了刺痛人的那句话。",
    "reading": "再看青稚这份歌单，藏在省略号后面的两个字终于露了面。耳朵。\n\n我倒有点舍不得刚才那场误会了。答应陪你走很远的人，后来要是只陪了一小段，想起当初说过的话，耳朵也会跟着疼吧。",
    "fact": "11 月 17 日的拼图左边是截短的标题，右边是薛之谦《陪你去流浪》。12 月 15 日这行可以读到完整标题和歌手。",
    "caveat": "两处标题开头和署名对得上，旧图被截断的部分没法拿来认定录音版本。",
    "links": [
      [
        "笨蛋侦探 · 11 月 17 日的歌名拼图",
        "https://m.weibo.cn/2/detail/5366311850607921"
      ]
    ],
    "related": [
      "roam",
      "q41",
      "q6"
    ]
  },
  {
    "key": "q4",
    "date": "2026-12-15",
    "observedAt": "2026-12-15T08:44:31+08:00",
    "pagePosition": 4,
    "title": "爱我还是他",
    "artist": "陶喆",
    "version": "Live Again 陶喆小人物狂想曲",
    "group": "听歌随想",
    "lead": "青稚这份歌单问了两遍「爱我还是他」。第一次在第 4 行。滑到第 17 行，陶喆又问了一遍。",
    "reading": "第一回底下写着 Live Again。第二回是《太平盛世》。\n\n有些歌留两个版本，实在太好懂了。戴着耳机的时候想听清歌手换气，去过一次现场的人，回家又会满世界找那一晚，全场接唱把歌手盖过去的那几秒。\n\n换我来存，大概还要多留一份。一开头就能听见朋友在旁边唱跑调的那份。",
    "fact": "青稚歌单第 4 行和第 17 行都写着陶喆《爱我还是他》，下面的专辑名不同。",
    "caveat": "这里写我收藏现场版的理由。这两行谁先放进去、为什么留两版，歌单上都看不出来。",
    "links": [
      [
        "LINE MUSIC · 陶喆《爱我还是他》",
        "https://music-tw.line.me/track/1039729006"
      ],
      [
        "陶喆《爱我还是他》MV",
        "https://www.youtube.com/watch?v=zetqiTl1Lyo"
      ]
    ],
    "related": [
      "q6",
      "q80",
      "slow"
    ],
    "also": 17
  }
].map(note => ({ ...note, who: QING }))

const qingEntry = note => note && playlistOwner(note) === QING ? note : undefined
const ownerOf = note => isGuest(note) ? GUEST : playlistOwner(note)
const eveningPositions = {
  "overthink": 1,
  "autumn": 2,
  "warmth": 3,
  "return": 4,
  "petals": 5,
  "quiet": 6,
  "wind": 7,
  "visitor": 8,
  "smile-slow": 9,
  "patience": 11,
  "smile": 14,
  "december": 18,
  "here": 19,
  "calendar": 22,
  "imprint": 23,
  "spring": 25,
  "chapter": 26,
  "fairytale": 38,
  "slow": 40,
  "roam": 44,
  "fast": 46,
  "remember": 54,
  "only": 77,
  "home": 80,
  "question": 86,
  "memory": 87,
  "time": 88,
  "breeze": 90,
  "years": 91,
  "night": 92,
  "unspoken": 96,
  "moon": 97,
  "silence": 98
}

const editorial = {
  "evening": [
    "晚上照旧去找「24 春」，迎面撞上一首《叹云兮》。再往下，咦，《下一篇章》到 26 了。",
    "上午还在算，24 年一起捧杯，25 年换了队服，接下来呢？\n\n陈文非的《春》往后挪了一行，把《下一篇章》也带到了 26。要是继续拿年份念，刚好念到 2026。这一年，打开《后会友期》，又能等到他俩一起出场了。\n\n算来算去，留给我一道真不会的题。偏偏夹在《印记》和《春》之间的这首歌，为什么是 DJWH 这一版呢？",
    "目前没找到他们在直播或作品里用这版混音的片段。歌单也可能重新显示了旧歌，后两首跟着顺延。"
  ],
  "spring": [
    "「24 春」。打完这三个字，我连后面的「季赛」都不用写，看过那场决赛的人就知道我在说哪一天了。",
    "2024 年 5 月 19 日，苏州天霸捧杯。青稚是总决赛 FMVP，白小纯是那个赛季的最佳新秀。\n\n后来有人把陈文非的《春》截给大家看。单看一个春字，哪一年都行。偏偏左边还跟着个 24。难怪大家舍不得让这首歌挪地方。",
    "那张图里《春》刚好排在 24。到了 14 日晚上，它已经往后挪了一行。"
  ],
  "visitor": [
    "《张桂珍》这个歌名，怎么看也猜不到大家在找哪两个字。翻到留言才知道，原来在找「故人」。",
    "有观众记得，青稚这样说过白小纯。还有人记得白小纯哼过一小段唱到故人的歌。我想把这两个瞬间拼在一起，可惜手里只有听过的人留下来的几句话。\n\n倒是截图很清楚。歌名左边，一个 8。",
    "关于直播，眼下能找到的是听众的回忆。还想再听一遍前后说了什么。"
  ],
  "december": [
    "12 月 12 日下午等来两条跨年消息。到了晚上，又有人圈出了歌单里的 18。",
    "把队服背后的 1 和 8 挨着写，往右看，正好是《12.31》。\n\n以前跨年晚会的名单，我都直接搜歌手。今年倒好，先把两条欢迎帖存到了一起，连那天该听哪首歌，歌单上都有人替我圈好了。",
    "两条欢迎帖没提合唱。我们知道截图是哪天发的，歌是哪天收藏的就不知道了。"
  ],
  "patience": [
    "「包容」说成「包庇」，「归咎」又说成「归功」。这一段我得替字幕老师说一句，辛苦了。",
    "悬崖小屋那场谈话，单看文字都替两个人着急。一个刚把词说岔，另一个也没好到哪儿去。\n\n再翻歌单，看见江屿帆把「包容」两个字端端正正写在那儿，我就忍不住想把这一行递进小屋。",
    "有人还提到直播开场的歌。这一段没找到完整回放。"
  ],
  "fairytale": [
    "差一点，我就给光良的《童话》记错了位置。还好又往截图上面看了一眼，「播放队列」。",
    "12 月 2 日，大家在青稚那张图里找《雀跃》，顺带看见了光良。到了 13 日，白小纯这边也有人截到《童话》。\n\n等到 14 日上午，在白小纯的歌单找到它，排在 37。当天晚上又滑到 38。我就知道，光记数字迟早得弄混，还是记住「光良」靠谱。",
    "两张旧图拍的地方不同，没法拿来比较谁先收藏。"
  ],
  "wind": [
    "凌晨零点零九分，有人听《问风》，想起白小纯写过的十七岁。四十七分钟后，另一条帖子里，这首歌旁边多了一颗看得见的心。",
    "这四十七分钟，我喜欢拿来想象一个人给另一个人找歌。前一个人只说听到这里想起他，后一个人就能从好多版《问风》里，把希芙那一版指给你看。\n\n至于白小纯自己是哪天点的喜欢，图上倒没写。",
    "四十七分钟是两条帖子的间隔。关于这首歌为谁而写，还缺创作者自己的说法。"
  ],
  "petals": [
    "看《落花》的截图，我先认出来的居然是马天宇。好巧，节目里替我们问那一句的也是他。",
    "他问青稚，想不想和好。\n\n有些歌手，听到名字就能哼出副歌。马天宇在我这里添了个例外。12 月 7 日的歌单上，他排在第一，我一眼看过去，脑子里先跳出来的居然是个问号。",
    "也许看过节目，顺手就去听了他的歌。"
  ],
  "return": [
    "12 月 8 日那两张图，我来回数了好几遍。开头明明多看见一首，怎么底下的 86 反倒成了 85？",
    "从《落花》往下看，《浅浅》《问风》都还在，大家齐齐往后让了个位置。排在最前面的换成姜姜，封面也跟着换了。\n\n这半道题算完了。少掉的那个 1，翻遍这两张图也没地方找。",
    "图的拍摄先后和没拍到的部分都不清楚。少了一个数，点不出是哪一首。"
  ],
  "chapter": [
    "把上午的歌单折一下，只露出「24 春」和「25 下一篇章」。这两年，居然这么省纸。",
    "真要展开讲，可就太长了。先是天霸一起捧杯，等翻过年，白小纯租借去 WBG，青稚还在天霸。\n\n我最不习惯的事，是从此想在赛前名单上找齐这两个名字，得看两支队伍了。",
    "这里把歌前面的数字当年份读，是粉丝给自己出的填空题。"
  ],
  "night": [
    "别人记得那一晚聊了什么。我倒记得帖子里一件很小的事，白小纯去关了灯。",
    "四天后，有人把汪苏泷的《我想念》和这首《褪黑素》排在了一起。\n\n想起小时候睡前装睡，等着有人进来把灯关掉。明明只要自己下床走两步，那两步，总觉得别人替你走了更高兴。",
    "关灯见节目帖。把这两首歌连起来讲，是后来粉丝的读法。"
  ],
  "quiet": [
    "「浅浅雀跃」这四个字，要给它加一对书名号，还是两对？",
    "我找到的两张图，刚好一人一半。12 月 2 日，青稚那张有《雀跃》。6 天后，白小纯这张有《浅浅》。\n\n连起来读一遍。连个「地」都不用加。",
    "有人说两边都收过这两首。手上的旧图各拍到了一首。"
  ],
  "moon": [
    "月亮怎么从第一跑到倒数第二去了？点开大图才看清，昨晚截的是接下来要播的歌。",
    "播放队列是这一次怎么听。换成歌单，从头一行一行找，得一直滑到快见底。\n\n我还挺喜欢这两个位置。一个让人等不及，一个让人舍不得听完。",
    "那条帖子还提到一支剪辑。首发时间、用的哪版音乐、白小纯有没有看过，都没能确定。"
  ],
  "memory": [
    "11 月那张图上，还在问爱不爱，下一句就说不过三两年。12 月再读，两句中间横进来一个「千年」。",
    "平时播放器嫌歌名太长，总爱把括号里的字藏起来。这次偏偏要读到最末尾才有意思。\n\n《怎能把你忘掉》到这里就停，回的是上一句。再添上「千年」，又跟下一句的「三两年」较上劲了。",
    "两次看见的顺序不同，中间什么时候变的，还说不准。"
  ],
  "overthink": [
    "提议把这首印在《春至》扉页。每逢我开始拿两个背号做阅读理解，先请 LBI利比念一遍歌名。",
    "1 和 8，先并排写。换成 18，翻到《12.31》。再往下数到 24，刚好是《春》。\n\n做完一整套题，回到最上面一看，《过度理解》。行，这四个字我认。",
    "这首歌在 2025 年 5 月就发行了。拿来打趣的是我们自己。"
  ],
  "here": [
    "要是把歌单竖着读成聊天记录，我最想在 12 月 31 日收到的回复，就在下一行。",
    "「12.31」\n「有我呢」\n\n连标点都没打，地点也没说。可我读第二遍的时候，已经想把那天晚上空出来了。",
    "这两句是拿歌名拼的。"
  ],
  "calendar": [
    "才把 12 月 31 日圈好，往下滑了四行，怎么又到 12 月 31 日了？",
    "第一次看见，底下写无关风月。第二次，歌手栏长了不少。连时长都对不上。\n\n以前我很怕跨年倒计时，一数到零，一年就算过完了。照这份歌单的走法，倒是可以再跨一回。",
    "两首歌的标题写了同一个日子，录音各是哪一版，还得分开听。"
  ],
  "imprint": [
    "《12.31》《印记》《春》《下一篇章》。拿这四个歌名剪年终视频，剪到第三首，我大概要超时。",
    "日历撕掉一张，一秒就够。下一篇章，字幕一出也就过去了。\n\n偏偏轮到《春》，想从春季赛第一天剪到最后一天，还要把捧杯那一下从不同人的镜头里各看一遍。",
    "这是我想剪的片子。没找到当年比赛用这版《印记》的记录。"
  ],
  "warmth": [
    "万妮达这首歌的介绍里写到，老友重逢，见了面先笑。我读到这句就想起了小屋里那两位。",
    "歌单前一首还叫《秋风突然冷》，到这儿，气温已经回到二十五度了。\n\n出门不用带外套，见面也不用提前想好第一句话。要是每一次久别重逢都能自己挑天气，我就挑这一天。",
    "歌曲介绍写到好几种相遇。小屋是我读到这里想起的地方。"
  ],
  "smile-slow": [
    "0.9 倍速。要在《假装快乐》里多留这么一点时间，我想留给笑完的那一秒。",
    "剪视频最容易在笑起来的时候切镜头。多停一小会儿，能看见人慢慢把嘴角放下来，扭头去找旁边的人。\n\n同一个镜头，多这几帧，我就舍不得剪掉了。",
    "这是剪辑想法。11 月那张拼图没写降速，另有一篇《假装快乐》讲它。"
  ],
  "autumn": [
    "给纯稚报个天气。开头有点冷，下一首回暖到 25°C。再往后呢？得去问风。",
    "迎福唱《秋风突然冷》，万妮达接《25°C》。一冷一暖，连外套都来不及脱。\n\n翻到第七行，希芙的《问风》居然也在。好，这条天气预报连结尾都有了。",
    "天气是三个歌名凑的。"
  ],
  "breeze": [
    "《问风》在前面。等到风真的又来了一趟，歌单都快翻到底了。",
    "中间隔了八十多行。我一路往下找，差点忘了开头问过什么，到这里，庄东茹把「你刚走」三个字放在风前面。\n\n原来一句话迟了这么久才接上，也还认得出来。",
    "这两首歌隔得远，是我挑出来连着读的。"
  ],
  "home": [
    "来玩个换位置的游戏。把《住进你心里》从第一句挪到最后一句，试试看。",
    "原先是《住进你心里》，接《你刚走风又来》，最后只剩《假装快乐》。\n\n我偏心，想换个结尾。先让风来，让人逞一会儿强，末了再给他一个地方住。",
    "三首歌的排法借自 11 月 18 日的帖子。歌单上它们没挨在一起。"
  ],
  "slow": [
    "同一场捧杯，给我两条音轨。慢的这条，想从奖杯还没举起来的时候开始放。",
    "总有人先伸手，又往旁边让一点。等大家的手都搭稳了，再一起举高。\n\n谁先笑出来，谁又回头看了谁，这才是我会按下 0.8 倍的地方。",
    "慢放是剪辑设想。歌单里还有一首 1.2 倍的。"
  ],
  "fast": [
    "换成 1.2 倍，再剪一遍。开头那几秒庆祝我全舍了，从比分还没追上的地方开始。",
    "看比赛回放有个坏习惯。知道赢了，就喜欢直接拖到最后。\n\n这回反过来，把每次比分变动卡在拍子上。先紧张完这一整段，再让慢的那首进来。",
    "两条音轨都署名灵感菇，怎么接是我想的。"
  ],
  "years": [
    "这段歌单算起日子来可真大方。前边一个千年，后边又一个，中间匀出三两年。",
    "一个「千年」藏在花小小的括号里，另一个让 DJ大鱼写在歌名最前头。\n\n夹在当中的那句「不过三两年」，本来已经很短了。往两边一看，越发短了。",
    "两首歌的署名不同，这里只读了标题。"
  ],
  "question": [
    "原本等着「爱」或者「不爱」。白小纯这边又问回来一句，比上句还长。",
    "「爱不爱难道我感受不到吗」\n\n最有意思的是中间那个「难道」。把它拿掉，人还在等你回答。放回去，这人好像已经有自己的主意了。",
    "这组歌名出自粉丝拼图，收藏的先后没有写在图上。"
  ],
  "remember": [
    "青稚那栏写「我怀念的」。白小纯这栏偏偏把「我的」写了两遍，末了还要说一句「不是我的」。",
    "那天捧杯，转播镜头里只有一座奖杯。坐在台下看，隔着屏幕看，站在台上看，记住的总不会是同一幅画面。\n\n同一场春决，光是我们这些看比赛的人，就能讲出多少个开头。",
    "这组歌名是笨蛋侦探配的。"
  ],
  "silence": [
    "把白小纯的歌单翻到底，最后留着《你失联我失忆》。好在 11 月有人给这句留了个伴。",
    "旁边那首叫《寂寞寂寞就好》。\n\n要真觉得寂寞一会儿就会好，为什么还要把「寂寞」说两遍？我每次念这句，到第二个寂寞，总要比第一个轻一点。",
    "这篇说的是拼图里的两个歌名。"
  ],
  "time": [
    "「不过三两年」。看比赛的人听到这句，第一反应居然是，等一下，让我按赛季算。",
    "一个春天一个秋天，转会期夹在中间。每到新赛季，先看一遍大名单，再去看赛程。\n\n把这些事全放进「不过」两个字里，我总嫌它念得太快。",
    "按赛季数日子是我的习惯。歌名里的三两年没写从哪年起算。"
  ],
  "roam": [
    "「先说谎的人，陪你去流浪。」我试着在中间换了个标点。",
    "「先说谎的人？」「陪你去流浪。」\n\n逗号还在的时候，读着像一句后来会后悔的承诺。换了问号，后一句突然就有点答非所问。问谁先撒了谎，怎么已经开始收行李了？",
    "11 月的拼图里已经有这首歌。12 月再在播放队列里看见它，算不出收藏日期。"
  ],
  "only": [
    "这组我偏要从右往左读。右边的问题占了大半行，左边只写了两个字。",
    "「你把爱情给了谁？」\n「唯一。」\n\n我本来挺满意这个答案，直到再看一眼问题。问的是谁，等了半天，名字还是没说。",
    "把歌名倒过来念，是我看拼图时的小把戏。"
  ],
  "smile": [
    "我把《假装快乐》打完，又把光标移回最前面，补上薛之谦那两个字。",
    "其实，假装快乐。\n\n只多一个开头，原先写给自己看的四个字，忽然就有了一个坐在对面、等着听下去的人。",
    "这篇读的是拼图上没有标降速的那一行。"
  ],
  "unspoken": [
    "左边的标题太长，屏幕装不下。右边的《无人知晓的我》倒是一个字都没落下。",
    "放大那张旧图，读到「我怪你需要时」就断了。手机截歌名从来不讲道理，偏偏挑了个最想知道后半句的地方。\n\n我又缩回去看了一遍。旁边那六个字，倒很适合接在省略号后面。",
    "左边是音乐视频，图里没显示的字就留空了。"
  ]
}

function summaryOf(e2) {
  return Object.prototype.hasOwnProperty.call(summaries, e2.key) ? summaries[e2.key] : e2.lead;
}

var openingCounts = { songCount: 93, videoCount: 4, videos: [56, 65, 72, 92] };

function pagePositionFor(e2, t2) {
  let n2 = e2;
  for (let e3 of t2) e3 <= n2 && n2++;
  return n2;
}

function validPositions(e2) {
  let { position: t2, pagePosition: n2, songCount: r2, videoCount: i2 } = e2;
  let a2 = (e3, t3) => Number.isSafeInteger(e3) && e3 >= t3 && e3 <= 999999;
  return (n2 != null && !a2(n2, 1) || t2 != null && !a2(t2, 1) || n2 != null && t2 != null && n2 < t2
    ? false
    : (r2 == null && i2 == null
      ? true
      : r2 == null || i2 == null || !a2(r2, 0) || !a2(i2, 0) ? false : (t2 == null || t2 <= r2) && (n2 == null || n2 <= r2 + i2) && (n2 == null || t2 == null || n2 - t2 <= i2)));
}

function editionCounts(e2) {
  let t2 = null;
  for (let n2 of e2) if (!(n2.songCount == null || n2.videoCount == null)) {
    if (!validPositions(n2) || t2 && (t2.songCount !== n2.songCount || t2.videoCount !== n2.videoCount)) return null;
    t2 = { songCount: n2.songCount, videoCount: n2.videoCount };
  }
  return t2 && e2.some((e3) => !validPositions({ ...e3, ...t2 })) ? null : t2;
}

const formatCounts = (e2) => [e2.songCount + e2.videoCount + ` 行`, e2.songCount + ` 首歌曲`, e2.videoCount + ` 条视频`].join(` · `);
function positionChange({ previousPagePosition, pagePosition }) {
  return pagePosition ? `#${previousPagePosition} → #${pagePosition}` : `原 #${previousPagePosition} · 本期未显示`
}

function formatPosition(song) {
  if (song.previousPagePosition) return '歌单 ' + positionChange(song)
  return [song.pagePosition && `歌单 #${song.pagePosition}`, song.position && `第 ${song.position} 首歌`].filter(Boolean).join(' · ')
}

function parsePosition(e2) {
  var t2, n2;
  let r2 = e2.normalize(`NFKC`).replace(/\s+/g, ``).match(/^(原页|歌曲|纯歌曲)?(?:第|#)?(\d+)(项|首歌?|位|行)?$/);
  return r2 ? {
    field: (t2 = r2[1]) != null && t2.includes(`歌曲`) || (n2 = r2[3]) != null && n2.startsWith(`首`) ? `position` : `pagePosition`,
    value: Number(r2[2])
  } : null;
}

var searchTip = `搜「26」看第 26 行，搜「26首」只数歌。`;

function noResults(e2, t2) {
  return (t2 && (e2 == null ? void 0 : e2.field) === `pagePosition` && openingCounts.videos.some((t3) => t3 === e2.value)
    ? `12 月 14 日上午，第 ` + e2.value + ` 行是视频。想找第 ` + e2.value + ` 首歌，试试搜「` + e2.value + `首」。`
    : e2 ? `这个位置暂时没有解读，试试搜歌名或歌手。` : `没有找到匹配的解读。`);
}

function matchesStory(e2, t2) {
  let n2 = parsePosition(t2), r2 = qingEntry(e2);
  return (n2
    ? e2.title === t2 || isGuest(e2) && t2 === `1899` || e2[n2.field] === n2.value ||
      !!(r2 && n2.field === `pagePosition` && (r2.also === n2.value || r2.previousPagePosition === n2.value))
    : [
      ownerOf(e2),
      e2.title,
      e2.artist,
      r2 == null ? void 0 : r2.version,
      e2.group,
      summaryOf(e2),
      e2.lead,
      e2.fact,
      e2.reading,
      e2.caveat
    ].join(` `).normalize(`NFKC`).toLowerCase().includes(t2));
}

const isEveningAddition = (e2) => playlistOwner(e2) === BAI && e2.observedAt === EVENING && e2.pagePosition === 24 && e2.position === 24 && e2.change === `clue` && e2.artist === `DJWH`;

function eveningNotes(e2) {
  return (e2.some(isEveningAddition)
    ? e2.flatMap((e3) => {
      if (isEveningAddition(e3)) return [e3];
      let t2 = eveningPositions[e3.key];
      return (e3.observedAt !== `2026-12-14T10:17:24+08:00` || !t2 || e3.change === `removed` || e3.change === `omit`
        ? []
        : [
          {
            ...e3,
            pagePosition: t2,
            position: t2 <= 54 ? t2 : null,
            songCount: void 0,
            videoCount: void 0,
            observedAt: EVENING,
            change: void 0
          }
        ]);
    }).sort((e3, t2) => e3.pagePosition - t2.pagePosition)
    : []);
}

function editStory(story) {
  let evening = isEveningAddition(story);
  let copy = evening ? editorial.evening : story.observedAt === `2026-12-14T10:17:24+08:00` ? editorial[story.key] : void 0;
  if (!copy) return story;
  let links = [...story.links];
  let related = [...new Set([...qingNotes.filter((t3) => t3.related.includes(story.key)).map((e3) => e3.key), ...story.related])].slice(0, 6);
  let fact = evening ? `12 月 14 日 11:13，《印记》后面就是《春》。到了 19:48，中间多看见一首 DJWH《叹云兮(DJ版)》。《春》和《下一篇章》从 24、25 顺延到 25、26。19:55 再看，歌单上能看到 98 行。` : story.fact.replace(/这是二创选曲。$/, ``).replace(`能看到 白`, `能看到白`);
  return {
    ...story,
    group: evening ? `那晚的歌单` : story.group === `公开线索` ? `翻旧帖` : story.group === `旧图对照` ? `旧照片` : story.group,
    lead: copy[0],
    reading: copy[1],
    caveat: copy[2] || story.caveat,
    related,
    links,
    fact
  };
}

const formatTime = (e2, t2 = false) => e2.slice(0, 10).split(`-`).join(`.`) + ` ` + e2.slice(11, t2 ? 19 : 16);

function byPosition(a, b) {
  return (a.pagePosition ?? a.previousPagePosition ?? Infinity) - (b.pagePosition ?? b.previousPagePosition ?? Infinity) ||
    (a.position ?? Infinity) - (b.position ?? Infinity) || a.title.localeCompare(b.title, 'zh')
}

export function snapshots(stories) {
  const rounds = playlistRounds(stories, qingNotes, qingUpdates)
  const previous = new Map()
  const identity = song => JSON.stringify([normalize(song.title), normalize(song.artist)])
  // Replay chronologically within each playlist. Only the displayed timeline is shared.
  for (const round of [...rounds].reverse()) {
    const prior = previous.get(round.who)
    const tracks = prior?.tracks || new Map()
    const changes = round.changes.sort(byPosition)
    round.shift = publishedShift(changes, [...tracks.values()], prior)
    for (const song of changes) {
      const id = identity(song)
      const old = tracks.get(id)
      // A missing public row still has an article, but no current chart position.
      if (song.change === 'removed' || (song.previousPagePosition && !song.pagePosition)) tracks.delete(id)
      else if (song.change !== 'cover' &&
        !(song.change === 'clue' && !song.position && !song.pagePosition && (old?.position || old?.pagePosition)))
        tracks.set(id, song)
    }
    if (changes.some(isEveningAddition)) {
      for (const song of eveningNotes(stories.filter(s => playlistOwner(s) === BAI))) tracks.set(identity(song), song)
    }
    for (const { after } of round.shift?.pairs || []) tracks.set(identity(after), after)
    round.counts = round.opening ? openingCounts : editionCounts(changes)
    round.songs = [...tracks.values()].sort(byPosition)
    previous.set(round.who, { at: round.at, until: round.until || round.at, tracks })
  }
  return rounds
}

const normalize = (e2) => e2.normalize(`NFKC`).trim().toLowerCase();
const trackId = (e2) => JSON.stringify([e2.title, e2.artist].map((e3) => normalize(e3).replace(/\s+/g, ``)));

function restorePosition(story) {
  if (story.observedAt === OPENING) {
    if (story.position && Number.isInteger(story.position) && story.position > 0 && story.position <= openingCounts.songCount) {
      let t3 = pagePositionFor(story.position, openingCounts.videos);
      if (story.pagePosition == null) return { ...story, pagePosition: t3 };
    }
    return story;
  }
  if (!story.observedAt) return story;
  let match = story.fact.match(/^(?:原页第\s*(\d+)\s*项(?:，歌曲第\s*(\d+)\s*首)?。|歌曲第\s*(\d+)\s*首。)?\s*(?:本期可见\s*(\d+)\s*首歌曲、\s*(\d+)\s*条视频。)?/);
  if (!match || !match[0].trim()) return story;
  let restored = { ...story }, values = [match[1], match[2] || match[3], match[4], match[5]];
  for (let [t3, i2] of [`pagePosition`, `position`, `songCount`, `videoCount`].entries()) if (values[t3] != null) {
    if (restored[i2] != null && restored[i2] !== Number(values[t3])) return story;
    restored[i2] = Number(values[t3]);
  }
  return validPositions(restored) ? restored : story;
}

function parseLocalTracks(text, stories) {
  var table;
  let r2 = (table = text.split(/^## 首次公开页曲目表 · 2026 年 12 月 14 日\s*$/m)[1]) == null ? void 0 : table.split(/^## /m)[0];
  if (!r2 || !r2.includes(`| 歌曲序号 | 分享页位置 | 歌名及版本 | 歌手 |`)) throw Error(`请选择包含 2026 年 12 月 14 日首日曲目表的观察文档。`);
  let tracks = r2.split(/\r?\n/).filter((e3) => /^\|\s*\d+\s*\|/.test(e3)).map((e3, t3) => {
    let n3 = e3.split(`|`).map((e4) => e4.trim()), [, r3, i3, a2, o2] = n3;
    if (n3.length !== 6 || r3 !== String(t3 + 1) || i3 !== String(pagePositionFor(t3 + 1, openingCounts.videos)) || !a2 || !o2 || a2.length > 300 || o2.length > 300) throw Error(`首日曲目表的顺序或格式不符，未载入。`);
    return { position: t3 + 1, pagePosition: Number(i3), title: a2, artist: o2 };
  });
  if (tracks.length !== openingCounts.songCount) throw Error(`首日曲目表应有 93 首歌曲，请检查文件是否完整。`);
  for (let e3 of stories) {
    if (e3.observedAt !== `2026-12-14T10:17:24+08:00` || !e3.position || e3.change === `omit`) continue;
    let t3 = tracks[e3.position - 1];
    if (!t3 || trackId(t3) !== trackId(e3) || e3.pagePosition && t3.pagePosition !== e3.pagePosition) throw Error(`文件与已公开的首日记录有出入，未载入。`);
  }
  return tracks;
}

function openingRows(stories, local = []) {
  let notes = stories.filter((e3) => e3.observedAt === `2026-12-14T10:17:24+08:00` && e3.change !== `omit` && e3.change !== `removed` && e3.change !== `cover`);
  let number = 0;
  return Array.from({ length: openingCounts.songCount + openingCounts.videoCount }, (e3, i2) => {
    let a2 = i2 + 1;
    if (openingCounts.videos.some((e4) => e4 === a2)) return { pagePosition: a2, video: true };
    number++;
    let o2 = notes.find((e4) => (e4.position === number || e4.pagePosition === a2) && (!e4.pagePosition || e4.pagePosition === a2) && (!e4.position || e4.position === number));
    return { pagePosition: a2, position: number, note: o2, local: local[number - 1] };
  });
}

function toRow(e2) {
  return { note: e2, position: e2.position, pagePosition: e2.pagePosition };
}

function matchesRow(e2, t2) {
  var n2;
  let r2 = parsePosition(t2);
  if (r2) return e2[r2.field] === r2.value;
  let i2 = (n2 = e2.note) == null ? e2.local : n2;
  let a2 = normalize(t2);
  let s2 = (e2.note
    ? [
      e2.note.title,
      e2.note.artist,
      e2.note.group,
      summaryOf(e2.note),
      e2.note.lead,
      e2.note.fact,
      e2.note.reading,
      e2.note.caveat,
      ...e2.note.links.map(([e3]) => e3)
    ].join(` `)
    : i2 ? i2.title + ` ` + i2.artist : e2.video ? `视频` : `本站未收录`);
  return !a2 || normalize(s2).includes(a2);
}

function compareTracks(current, previousRows) {
  let byTrack = new Map();
  for (let e3 of previousRows) {
    var r2, i2, a2;
    let t3 = (r2 = e3.note) == null ? e3.local : r2;
    if (!t3 || ((i2 = e3.note) == null ? void 0 : i2.change) === `removed` || ((a2 = e3.note) == null ? void 0 : a2.change) === `cover`) continue;
    let o2 = trackId(t3);
    byTrack.set(o2, [...byTrack.get(o2) || [], e3]);
  }
  return current.map((e3) => {
    let t3 = byTrack.get(trackId(e3)) || [];
    return { note: e3, previous: t3.length === 1 && e3.change !== `cover` ? t3[0] : void 0 };
  });
}

function publishedShift(notes, prior, previous) {
  if (notes.length !== 1 || !previous) return null;
  const item = notes[0], at2 = item.observedAt;
  if (!["clue", "added", "returned"].includes(item.change) || !Number.isInteger(item.pagePosition) || item.pagePosition < 1) return null;
  const head = item.fact.match(/此前可见的\s*(\d+)\s*项依次排在第\s*2\s*至\s*(\d+)\s*项。/);
  const moved = item.fact.match(/原页第\s*(\d+)\s*至\s*(\d+)\s*项依次顺延至第\s*(\d+)\s*至\s*(\d+)\s*项。/);
  if (!head && !moved || head && moved) return null;
  const [first, last, to, end] = head ? [1, +head[1], 2, +head[2]] : moved.slice(1).map(Number);
  if (first !== item.pagePosition || last < first || to !== first + 1 || end !== last + 1 || !Number.isSafeInteger(end)) return null;
  const old = prior.filter(song => song.observedAt >= previous.at && song.observedAt <= previous.until &&
    Number.isInteger(song.pagePosition)).sort(byPosition)
  if (old.some((p2) => p2.key === item.key || trackId(p2) === trackId(item)) || new Set(old.map((p2) => p2.pagePosition)).size !== old.length) return null;
  const affected = old.filter((p2) => p2.pagePosition >= first && p2.pagePosition <= last);
  if (head && (!old.some((p2) => p2.pagePosition === last) || old.some((p2) => p2.pagePosition > last) || !affected[0] || affected[0].pagePosition !== 1 || !item.fact.includes("从《" + affected[0].title + "》开始"))) return null;
  const pairs = affected.map((before) => ({
    before,
    after: {
      ...before,
      observedAt: at2,
      pagePosition: before.pagePosition + 1,
      position: null,
      change: void 0,
      songCount: void 0,
      videoCount: void 0
    }
  }));
  const summary = (affected[0]?.pagePosition === first ? "《" + affected[0].title + "》从第 " + first + " 项移到第 " + to + " 项，" : "") + "原第 " + first + "–" + last + " 项整体顺延一位。";
  return {
    at: at2,
    item,
    first,
    last,
    to,
    end,
    pairs,
    summary,
    seen: prior.some((p2) => trackId(p2) === trackId(item))
  };
}

function shiftIndex(stories, editions) {
  const byKey = new Map(), follow = new Map();
  for (const { shift } of editions) {
    if (!shift) continue;
    byKey.set(shift.item.key, shift);
    for (const pair of shift.pairs) {
      if (!follow.has(pair.before.key)) follow.set(pair.before.key, { ...pair, at: shift.at });
    }
  }
  return {
    byKey,
    follow,
    evening: stories.some(isEveningAddition) && stories.some((t2) => t2.key === "spring" && t2.pagePosition === 24) && stories.some((t2) => t2.key === "chapter" && t2.pagePosition === 25)
  };
}

function byObservation(a2, b2) {
  return b2.date.localeCompare(a2.date) || (b2.observedAt || "").localeCompare(a2.observedAt || "");
}

// Keep every view, DOM lookup and listener local to this mounted journal.
function createApp(shadow, { React, jsx, Fragment, notices, ArrowRight, ArrowUp, BookOpen, CalendarDays, Check, ChevronRight, Clock, FileText, Flag, FolderOpen, Headphones, LayoutGrid, LinkIcon, ListMusic, MusicIcon, Search, Share, VideoIcon, Close }) {
  function toTop() {
    shadow.host.scrollIntoView({block: 'start'})
  }

  function Tabs({ playlist, switchTab }) {
    function navigate(event) {
      const { key } = event
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(key)) return
      event.preventDefault()
      const next = key === 'Home' || (key !== 'End' && !playlist)
      switchTab(next)
      shadow.getElementById(next ? 'playlist-tab' : 'journal-tab').focus()
    }
    function tab(name, label, selected) {
      return jsx('button', {
        type: 'button', id: name + '-tab', role: 'tab',
        'aria-selected': selected, 'aria-controls': name + '-panel',
        tabIndex: selected ? 0 : -1, onClick: () => switchTab(name === 'playlist'),
        children: label
      }, name)
    }
    return jsx('div', {
      className: 'tabbar', role: 'tablist', 'aria-label': '听歌记', onKeyDown: navigate,
      children: [tab('playlist', '歌单轨迹', playlist), tab('journal', '解读', !playlist)]
    })
  }

  var formatDay = (e2) => e2.slice(0, 10).split(`-`).join(`.`);

  function ReadingDays({ stories, today }) {
    const h2 = React.createElement, counts = new Map();
    for (const story of stories) {
      const day = story.observedAt?.slice(0, 10) || story.date;
      if (/^20\d\d-\d\d-\d\d$/.test(day) && day <= today)
      counts.set(day, (counts.get(day) || 0) + 1);
    }
    if (!counts.size) return null;
    const days = [...counts.keys()].sort(), start = days[0], latest = days[days.length - 1];
    const total = 1 + Math.floor((Date.parse(today) - Date.parse(start)) / 864e5);
    if (!(total > 0)) return null;
    const row = (i2) => {
      const day = new Date(Date.parse(today) - i2 * 864e5).toISOString().slice(0, 10);
      const count = counts.get(day);
      const jump = () => {
        const target = shadow.getElementById("date-" + day);
        if (!target) return;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "start" });
      };
      return h2(
      count ? "button" : "span",
      { key: day, className: "dayStamp" + (count ? " hasEntry" : ""), onClick: count ? jump : void 0 },
      h2("time", { dateTime: day }, day.slice(day.slice(0, 4) === today.slice(0, 4) ? 5 : 0).replaceAll("-", ".")),
      h2("span", null, (i2 === 0 ? "今日" : "") + (count ? "收录 " + count + " 篇" : i2 === 0 ? "暂未更新" : "当日未更新"))
    );
    };
    return h2(
    "section",
    { className: "readingDays", "aria-label": "公开解读日历" },
    h2(
      "details",
      { className: "dayArchive" },
      h2(
        "summary",
        null,
        h2("strong", null, "解读日历"),
        h2("time", { dateTime: latest }, latest.slice(latest.slice(0, 4) === today.slice(0, 4) ? 5 : 0).replaceAll("-", ".") + " · " + counts.get(latest) + " 篇"),
        h2("b", null, "往日记录")
      ),
      h2("div", { className: "dateGrid" }, Array.from({ length: total }, (_2, i2) => row(i2))),
      h2("p", null, "按北京时间的发现日统计。点有收录的日期，跳到那一天。")
    )
  );
  }

  function ShiftCard({ shift, read, small = false, compare, compareLabel }) {
    const h2 = React.createElement, { item, at: at2, first, last, to, end, pairs } = shift;
    const focus = pairs.filter(({ before: p2 }) => p2.pagePosition === first || isEveningAddition(p2) || p2.key === "spring" || p2.key === "chapter").slice(0, 4);
    const label = item.change === "returned" ? "再次出现" : shift.seen ? "位置变化" : "首次出现";
    const line = ({ before, after }) => h2(
    "button",
    {
      key: before.key,
      type: "button",
      onClick: () => read(before.key),
      className: "moveRow",
      "aria-label": before.title + "，从第 " + before.pagePosition + " 项顺延到第 " + after.pagePosition + " 项，读解读"
    },
    h2("strong", null, before.title),
    h2("span", null, "#" + before.pagePosition),
    h2(
      "svg",
      {
      viewBox: "0 0 36 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.6,
      "aria-hidden": true
    },
      h2("path", { d: "M1 3h8c9 0 9 10 18 10h6m-4-5 5 5-5 3" })
    ),
    h2("b", null, "#" + after.pagePosition)
  );
    return h2(
    "section",
    { className: "changeStory moveCard" + (small ? " compact" : ""), "aria-label": "原页顺延对照" },
    h2(
      "div",
      { className: "arrival" },
      h2("div", { className: "positionDisc", role: "img", "aria-label": "原页第 " + first + " 项" }, h2("b", null, "#" + first), h2("small", null, "原页位置")),
      h2(
        "div",
        null,
        h2("div", { className: "moveDate" }, h2("strong", null, label), small && h2("time", { dateTime: at2 }, formatTime(at2).slice(5))),
        h2("h2", null, "《" + item.title + "》"),
        !small && item.artist && h2("p", { className: "moveArtist" }, item.artist)
      )
    ),
    h2("p", { className: "moveRange" }, `原第 ${first}–${last} 项顺延至 `, h2('span', { style: { whiteSpace: 'nowrap' } }, `${to}–${end}`), '，顺序不变。'),
    focus.length > 0 && h2(
      "div",
      { className: "moveLines" },
      h2("div", { className: "moveLabels" }, h2("span", null, "原页编号含视频"), h2("span", null, "之前"), h2("span", null, "本次")),
      focus.map(line)
    ),
    !small && h2(
      "div",
      { className: "moveFoot" },
      h2("button", { type: "button", onClick: () => read(item.key), className: "readDiscovery" }, "读这篇解读"),
      compare && h2("button", { type: "button", className: "openCompare", onClick: compare }, compareLabel || "查看逐项对照")
    )
  );
  }

  function ShiftBrief({ note, index }) {
    const change = index.byKey.get(note.key);
    if (change) return React.createElement("span", { className: "moveBrief" }, change.summary);
    if (isEveningAddition(note) && index.evening) return React.createElement("span", { className: "moveBrief" }, "《春》从第 24 项顺延到第 25 项，《下一篇章》从第 25 项顺延到第 26 项。");
    return null;
  }

  function LaterPosition({ pair, open }) {
    const h2 = React.createElement;
    return h2(
    "div",
    { className: "originalNote" },
    h2("span", null, formatTime(pair.at).slice(5) + " · 原页第 " + pair.before.pagePosition + " 项顺延到第 " + pair.after.pagePosition + " 项。"),
    h2("button", { onClick: () => open(versionOf(pair.at, ownerOf(pair.before))) }, "看这次顺延")
  );
  }

  function MorningEvening({ stories, read, small = false }) {
    let addition = stories.find(isEveningAddition);
    let spring = stories.find((e3) => e3.key === `spring`);
    let chapter = stories.find((e3) => e3.key === `chapter`);
    if (!addition || (spring == null ? void 0 : spring.pagePosition) !== 24 || (chapter == null ? void 0 : chapter.pagePosition) !== 25) return null;
    let song = (e3, i3, a3) => jsx(`button`, {
      className: `pairSong ` + a3,
      disabled: small && e3 === addition,
      onClick: () => read(e3.key),
      children: [
        jsx(`b`, { children: i3 }),
        jsx(`span`, { children: [e3.title.replace(`(DJ版)`, ``), ` `, e3 === addition && jsx(`small`, { children: `DJ版` })] }),
        jsx(ChevronRight, { size: 14 })
      ]
    });
    return jsx(`section`, {
      className: `changeStory` + (small ? ` compact` : ``),
      "aria-label": `上午和晚上的歌单`,
      children: [
        small && jsx(`div`, {
          className: `editionTop`,
          children: [jsx(`span`, { children: `12 月 14 日 · 白小纯的歌单` }), jsx(`span`, { children: `第 24 行附近` })]
        }),
        jsx(`h2`, { children: `《春》往后挪了一行。` }),
        jsx(`div`, {
          className: `pairShift`,
          children: [
            jsx(`div`, {
              children: [
                jsx(`strong`, { children: [`11:13 `, jsx(`small`, { children: `上午` })] }),
                song(spring, 24, `old`),
                song(chapter, 25, `old`)
              ]
            }),
            jsx(`div`, { className: `flowArrow`, children: jsx(ArrowRight, { size: 17 }) }),
            jsx(`div`, {
              children: [
                jsx(`strong`, { children: [`19:48 `, jsx(`small`, { children: `晚上` })] }),
                song(addition, 24, `appeared`),
                song(spring, 25, `after`),
                song(chapter, 26, `after`)
              ]
            })
          ]
        }),
        !small && jsx(`div`, {
          className: `shiftFoot`,
          children: [
            jsx(`p`, { children: [`前面多了一首《`, addition.title.replace(`(DJ版)`, ``), `》，这两首还挨着。`] }),
            jsx(`button`, { onClick: () => read(addition.key), children: [jsx(BookOpen, { size: 17 }), `读那晚的解读`, jsx(ChevronRight, { size: 15 })] })
          ]
        })
      ]
    });
  }

  function sourceType(e2, t2) {
    return (/转会公告|加盟公告/.test(e2)
      ? `俱乐部公告`
      : (/直播间|观众回忆/.test(e2)
        ? `网络转述`
        : (/观众的|粉丝串起/.test(e2)
          ? `粉丝联想`
          : (/队列/.test(e2)
            ? `播放队列`
            : (/夺冠报道|新秀记录|职业生涯回顾/.test(e2)
              ? `赛事资料`
              : (/节目|悬崖小屋|关灯的细节/.test(e2)
                ? `节目回顾`
                : (/粉丝原帖|歌单拼图/.test(e2)
                  ? `粉丝原帖`
                  : /首发文|发行视频/.test(e2) ? `发行资料` : /原图|截图|对照图/.test(e2) ? `截图` : /小芒爱追星/.test(e2) ? `活动消息` : /原歌单/.test(e2) ? `歌单链接` : /^https:\/\/(?:www\.)?mgtv\.com\//.test(t2) ? `节目页面` : `公开讨论`)))))));
  }

  function categoryOf(e2) {
    let t2 = e2.links.map(([e3, t3]) => sourceType(e3, t3));
    return e2.group === `粉丝二创` || e2.group === `剪辑选曲` ? `粉丝二创` : e2.group === `听歌随想` ? `听歌随想` : t2.includes(`网络转述`) ? `网络转述` : e2.group === `赛场记忆` ? `赛场记忆` : e2.group;
  }

  var coverLabels = {
    "pel-1899": `99`,
    spring: `春`,
    visitor: `故`,
    december: `冬`,
    patience: `容`,
    fairytale: `童`,
    wind: `风`,
    petals: `花`,
    moon: `月`,
    chapter: `章`
  };

  function Cover({ t: e2, small: t2 = false }) {
    let n2 = jsx(`span`, {
      "aria-hidden": true,
      className: `cover pressing ink` + (e2.observedAt === `2026-12-14T19:48:06+08:00` && e2.artist === `DJWH` ? 2 : e2.key === `spring` ? 0 : [...e2.key].reduce((e3, t3) => e3 * 7 + t3.charCodeAt(0), 0) % 6),
      children: [
        jsx(`svg`, {
          viewBox: `0 0 120 120`,
          fill: `none`,
          children: [
            jsx(`circle`, { cx: `86`, cy: `32`, r: `14`, fill: `#ffffff9e` }),
            jsx(`path`, { d: `M-3 86Q21 62 60 75T129 57V128H-3Z`, fill: `#ffffff42` }),
            jsx(`path`, { d: `M-5 89Q35 104 56 90T128 80V128H-5Z`, fill: `#004a5840` }),
            jsx(`path`, {
              stroke: `#ffffffba`,
              strokeWidth: `1.1`,
              d: `M-6 89 Q18 73 57 86T126 77M48 107l32-6m-18 8 44-7m-92-79q6-3 10 2 4-7 11-7M33 32q5-2 7 1 3-4 7-4`
            })
          ]
        }),
        jsx(`b`, { children: coverLabels[e2.key] || e2.title.slice(0, 1) })
      ]
    });
    return t2 ? n2 : jsx(`span`, { className: `sleeve`, children: [jsx(`span`, { className: `vinyl` }), n2] });
  }

  function Playlist({ editions, bai, version, choose, read }) {
    const h = React.createElement
    const first = editions[0]
    const selected = editions.find(entry => version === 'qingzhi' ? entry.who === QING : entry.id === version)
    const active = version === null ? null : selected || first
    const [localTracks, setLocalTracks] = React.useState([])
    const focusRound = id => {
      const header = shadow.getElementById('round-' + id)
      if (!header) return
      header.focus({ preventScroll: true })
      const top = header.getBoundingClientRect().top
      if (top < 0 || top > window.innerHeight * .4) header.scrollIntoView({ block: 'start' })
    }
    // Legacy links, including #playlist/qingzhi, open the matching entry in place.
    React.useEffect(() => {
      if (selected) {
        const frame = requestAnimationFrame(() => {
          if (!shadow.querySelector('dialog[open]')) focusRound(selected.id)
        })
        return () => cancelAnimationFrame(frame)
      }
    }, [version])
    function jump(id) {
      choose(id === first.id ? '' : id)
      if (id === first.id) requestAnimationFrame(() => focusRound(id))
    }
    if (!first) return h('p', { className: 'playEmpty' }, '暂时还没有可查看的歌单记录。')
    const showYear = first.at.slice(0, 4) !== editions[editions.length - 1].at.slice(0, 4)
    return h('div', { className: 'playlist' },
      h('div', { className: 'playWhen' },
        h('span', { className: 'whenIntro' }, h(Clock, { size: 16 }), '北京时间'),
        active !== first && h('button', { className: 'backLatest', onClick: () => jump(first.id) }, '回到最新'),
        h('label', { className: 'playSelect' },
          h(CalendarDays, { size: 16 }), '跳到记录', h(ChevronRight, { size: 15 }),
          h('select', {
            'aria-label': '按时间跳到歌单记录（北京时间）', value: active?.id || '',
            onChange: event => jump(event.target.value),
          }, !active && h('option', { value: '', disabled: true }, '选择记录'),
          editions.map(entry => h('option', { key: entry.id, value: entry.id },
            entry.label + ' · ' + entry.who + (entry.latest ? ' · 最新' : ''))))
        )
      ),
      version && !selected && h('p', { role: 'status', className: 'playExplain' }, '这条记录暂不可用，已显示最新一期。'),
      h('ol', { className: 'rounds', 'aria-label': '歌单更新记录' }, editions.map(entry => {
        const open = active === entry
        const { id, who, at, label, latest } = entry
        return h('li', { key: id, className: open ? 'round isOpen' : 'round' },
          h('h2', null, h('button', {
            type: 'button', className: 'roundHead', id: 'round-' + id,
            'aria-expanded': open, 'aria-controls': 'snapshot-' + id,
            onClick: () => open ? choose(null) : jump(id),
          },
          h('span', { className: 'roundMeta' },
            h('strong', null, who + '的歌单'),
            latest && h('span', { className: 'newMark' }, '最新记录'),
            h('time', { dateTime: at }, label.slice(showYear ? 0 : 5))),
          !open && h('span', { className: 'roundBrief' }, roundTitle(entry)),
          h(ChevronRight, { size: 17 }))),
          h('section', { id: 'snapshot-' + id, hidden: !open, 'aria-label': who + '的歌单轨迹' },
            open && (entry.archived
              ? h(ArchivedTracks, { edition: entry, read })
              : h(TrackLedger, {
                edition: entry, earlier: editions.filter(other => other.who === who && other.at < at),
                stories: bai, read, localTracks, setLocalTracks,
              })))
        )
      })),
      h('p', { className: 'playEnd' }, h(FileText, { size: 16 }), '时间记的是我们看到歌单的那一刻。')
    )
  }

  function SourceLinks({ qing }) {
    let url = qing ? QING_URL : BAI_URL, [status, setStatus] = React.useState(``);
    async function copy() {
      try {
        await navigator.clipboard.writeText(url), setStatus(`已复制`);
      } catch {
        setStatus(`手动复制`);
      }
    }
    return jsx(`div`, {
      className: `sourceRow`,
      children: [
        jsx(`a`, {
          href: url,
          target: `_blank`,
          rel: `noopener noreferrer`,
          "aria-label": qing ? `去汽水看青稚的歌单` : `去汽水看白小纯的歌单`,
          children: [jsx(Headphones, { size: 16 }), `去汽水听歌`]
        }),
        jsx(`button`, {
          onClick: copy,
          "aria-live": `polite`,
          "aria-label": `复制汽水链接`,
          children: [status === `已复制` ? jsx(Check, { size: 16 }) : jsx(LinkIcon, { size: 16 }), status || `复制汽水链接`]
        }),
        status === `手动复制` && jsx(`input`, {
          "aria-label": `歌单链接，选中后复制`,
          readOnly: true,
          autoFocus: true,
          value: url,
          onFocus: (e3) => e3.currentTarget.select(),
          onClick: (e3) => e3.currentTarget.select()
        })
      ]
    });
  }

  function QingComparison({ edition, read, expanded, toggle }) {
    const h = React.createElement
    const { feature, previousAt, changes } = edition
    const focus = changes.find(song => song.key === feature.key)
    return h('section', { className: 'changeStory moveCard qingChange', 'aria-label': '青稚歌单前移对照' },
      h('div', { className: 'arrival' },
        h('div', { className: 'positionDisc' },
          h('b', null, '#' + focus.previousPagePosition), h('small', null, '上次位置')),
        h('div', null,
          h('div', { className: 'moveDate' }, h('strong', null, feature.badge)),
          h('h2', null, feature.title),
          h('p', { className: 'moveArtist' }, focus.artist))),
      h('p', { className: 'moveRange' },
        `对比 ${formatTime(previousAt).slice(5)}，`, h('span', null, '《命运》#3 → #2。'),
        '原 ', h('span', null, '3–86 项'), '前移至 ', h('span', null, '2–85，'), '顺序未变。'),
      h('div', { className: 'moveLines' },
        h('div', { className: 'moveLabels' },
          h('span', null, '原页编号含视频'), h('span', null, '之前'), h('span', null, '本次')),
        changes.filter(song => song.pagePosition).map(song => h('button', {
          key: song.key, className: 'moveRow', onClick: () => read(song.key),
          'aria-label': `${song.title}，从第 ${song.previousPagePosition} 项前移到第 ${song.pagePosition} 项，读解读`,
        },
        h('strong', null, song.title.split('（')[0]),
        h('span', null, '#' + song.previousPagePosition),
        h(ArrowRight, { size: 16, 'aria-hidden': true }),
        h('b', null, '#' + song.pagePosition)))),
      h('div', { className: 'moveFoot' },
        h('button', { className: 'readDiscovery', onClick: () => read(focus.key) }, '读这篇解读'),
        h('button', { className: 'openCompare', 'aria-expanded': expanded, onClick: toggle },
          expanded ? '收起曲目' : `查看全部 ${changes.length} 篇`))
    )
  }

  function ArchivedTracks({ edition, read }) {
    const h = React.createElement
    const list = React.useRef(null)
    const [open, setOpen] = React.useState(false)
    function toggle() {
      setOpen(!open)
      if (!open) requestAnimationFrame(() => {
        list.current?.focus({ preventScroll: true })
        list.current?.scrollIntoView({ block: 'start' })
      })
    }
    return h('div', { className: 'playBody' },
      edition.feature && h(QingComparison, { edition, read, expanded: open, toggle }),
      edition.feature && h('div', { className: 'roundTools' }, h(SourceLinks, { qing: true })),
      (!edition.feature || open) && h(ArchiveList, { edition, read, list })
    )
  }

  function ArchiveList({ edition, read, list }) {
    const h = React.createElement
    const { changes: songs, feature } = edition
    const [filter, setFilter] = React.useState('')
    const [expanded, setExpanded] = React.useState(false)
    const query = normalize(filter)
    const results = songs.filter(song => matchesStory(song, query))
    return h('div', { className: 'playLedger qingList' },
      h('div', { className: 'playControls' },
        h('h3', { tabIndex: -1, ref: list }, feature ? `本期变化 · ${songs.length} 篇解读` : `已写解读的 ${songs.length} 首曲目`),
        h('label', { className: 'playSearch' },
          h(Search, { size: 17 }),
          h('input', {
            placeholder: '筛这期的歌名、歌手或编号', 'aria-label': '筛选青稚的歌单',
            value: filter, onChange: event => setFilter(event.target.value),
          }),
          filter && h('button', { 'aria-label': '清空筛选', onClick: () => setFilter('') }, h(Close, { size: 16 }))
        )
      ),
      h('p', { className: 'qingNote', 'aria-live': 'polite' },
        query ? `找到 ${results.length} 首` : feature ? '公开页从 86 项变为 85 项。可按变化前后的编号查找。' :
          '那天早上翻到第 86 行。这里只列写过解读的歌，编号和当时的原页一致。'),
      (feature || query || expanded ? results : results.slice(0, 3)).map(song =>
        h('button', { key: song.key, className: 'qingRow', onClick: () => read(song.key) },
          h('span', { className: 'qingPos' }, h('b', null, song.previousPagePosition ? positionChange(song) : '#' + song.pagePosition),
            song.also && h('small', null, ' · #' + song.also)),
          h('span', { className: 'qingCover' }, h(Cover, { t: song, small: true })),
          h('span', { className: 'qingSong' },
            h('strong', null, song.title),
            h('small', null, song.artist, song.version === song.title ? '' : ' · ' + song.version)),
          h('span', { className: 'qingStory' }, h('b', null, summaryOf(song))),
          h(BookOpen, { size: 17, 'aria-hidden': true })
        )),
      !feature && !query && results.length > 3 && h('button', {
        className: 'more', 'aria-expanded': expanded,
        onClick: () => setExpanded(!expanded),
      }, expanded ? '收起曲目' : `查看全部 ${results.length} 首`),
      !results.length && h('p', { className: 'playEmpty' }, '这几首里没找到。',
        h('button', { onClick: () => { setFilter(''); setExpanded(true) } }, '显示全部曲目')),
      h('p', { className: 'qingCaption' }, feature ? '项号包含视频。公开页未显示的原因仍待确认。' :
        '数字照着汽水歌单往下数，遇到视频也算一行。'),
      !feature && h(SourceLinks, { qing: true })
    )
  }

  function Sequence({ row }) {
    return jsx(`span`, {
      className: `seq`,
      children: [
        row.pagePosition ? jsx(`b`, { children: [jsx(`span`, { className: `srPlaylist`, children: `歌单` }), `#`, row.pagePosition] }) : !row.position && jsx(`span`, { children: `—` }),
        row.position && row.position !== row.pagePosition && jsx(`small`, { children: [jsx(`span`, { className: `srPlaylist`, children: `歌曲` }), `第 `, row.position, ` 首`] })
      ]
    });
  }

  function SongRow({ row, read, round, detail }) {
    let note = row.note;
    return row.video ? jsx(`div`, {
      className: `songLine filmSlot`,
      children: [jsx(Sequence, { row }), jsx(VideoIcon, { size: 17 }), jsx(`span`, { children: `视频` })]
    }) : !note && !row.local ? jsx(`div`, {
      className: `songLine blankSlot`,
      children: [jsx(Sequence, { row }), jsx(MusicIcon, { size: 15 }), jsx(`span`, { children: `还没写到` })]
    }) : !note && row.local ? jsx(`div`, {
      className: `songLine myTrack`,
      children: [
        jsx(Sequence, { row }),
        jsx(`span`, { className: `localDisc`, children: jsx(MusicIcon, { size: 20 }) }),
        jsx(`strong`, { children: row.local.title }),
        jsx(`span`, { className: `playArtist`, children: row.local.artist }),
        jsx(`span`, { className: `goRead`, children: `本地` })
      ]
    }) : note ? jsx(`button`, {
      className: detail ? `songLine withStory` : `songLine`,
      onClick: () => read(note.key),
      children: [
        jsx(Sequence, { row }),
        jsx(Cover, { t: note, small: true }),
        detail ? jsx(`span`, {
          className: `trackStory`,
          children: [
            jsx(`span`, {
              className: `trackTop`,
              children: [
                jsx(`strong`, { children: note.title }),
                jsx(`span`, { className: `playArtist`, children: note.artist })
              ]
            }),
            jsx(`span`, { className: `storyLead`, children: summaryOf(note) })
          ]
        }) : jsx(Fragment, {
          children: [
            jsx(`strong`, { children: note.title }),
            jsx(`span`, { className: `playArtist`, children: note.artist })
          ]
        }),
        detail && jsx(`span`, { className: `trackCategory`, children: categoryOf(note) }),
        jsx(`span`, {
          className: `goRead`,
          children: [
            note.observedAt !== round && note.observedAt ? jsx(`small`, { children: formatTime(note.observedAt).slice(5) }) : note.change ? jsx(`b`, { children: changeNames[note.change] }) : null,
            jsx(BookOpen, { size: 16 }),
            !note.change && note.observedAt === round && jsx(`span`, { children: `读解读` })
          ]
        })
      ]
    }) : null;
  }

  function TrackLedger({ edition, earlier, stories, read, localTracks, setLocalTracks }) {
    let [filter, setFilter] = React.useState(``);
    let [mode, setMode] = React.useState(`notes`);
    const single = !edition.shift && !edition.changes.some(isEveningAddition) && !edition.opening &&
      edition.changes.length === 1 ? edition.changes[0] : null
    const [showLedger, setShowLedger] = React.useState(!edition.shift && !single)
    let [showJump, setShowJump] = React.useState(false);
    React.useEffect(() => {
      let e3 = () => setShowJump(window.scrollY > 900);
      return e3(), window.addEventListener(`scroll`, e3, { passive: true }), () => window.removeEventListener(`scroll`, e3);
    }, []);
    let [error, setError] = React.useState(``);
    let [compareAt, setCompareAt] = React.useState(``);
    let [highlight, setHighlight] = React.useState(0);
    let fileInput = React.useRef(null);
    let body = React.useRef(null);
    const opening = React.useMemo(() => edition.who === BAI ? openingRows(stories, localTracks) : [],
      [edition.who, stories, localTracks])
    let prior = earlier.find((e3) => e3.at === compareAt) || earlier[0];
    let isOpening = edition.opening;
    let isEvening = edition.at === `2026-12-14T19:48:06+08:00` && edition.changes.some(isEveningAddition) && stories.some((e3) => e3.key === `spring` && e3.pagePosition === 24) && stories.some((e3) => e3.key === `chapter` && e3.pagePosition === 25);
    let evening = isEvening ? eveningNotes(stories) : [];
    let trio = evening.filter((e3) => [24, 25, 26].includes(e3.pagePosition || 0));
    let modes = (isEvening
      ? [[`all`, `那晚的三首`, null], [`history`, `已写解读`, evening.length], ...prior ? [[`compare`, `早晚对照`, null]] : []]
      : (isOpening
        ? [[`notes`, `已写解读`, opening.filter((e3) => e3.note).length], [`all`, `原页 97 项`, null]]
        : [
          [`all`, `本期变动`, edition.changes.length],
          [`history`, `历次收录`, edition.songs.length],
          ...prior ? [[`compare`, `对照`, null]] : []
        ]));
    let active = isOpening && mode === `songs` ? `songs` : modes.some((e3) => e3[0] === mode) ? mode : isOpening ? `notes` : `all`;
    let comparing = active === `compare` && prior;
    let query = filter.trim();
    let notesOnly = isOpening && active === `notes`;
    let showMissing = notesOnly && parsePosition(query) && !opening.some((e3) => e3.note && matchesRow(e3, query));
    let rows = (isOpening
      ? opening.filter((e3) => active === `all` || (active === `notes` ? e3.note || showMissing : !e3.video))
      : (isEvening ? active === `history` ? evening : trio : active === `history` ? edition.shift ? edition.songs : edition.songs.slice().sort(byObservation) : edition.changes).map(toRow));
    let filtered = (query && isEvening && active === `all` ? evening.map(toRow) : query && edition.shift && active === `all` ? [...edition.changes, ...edition.shift.pairs.map((pair) => pair.after)].map(toRow) : rows).filter((e3) => matchesRow(e3, query));
    let comparisons = (comparing
      ? compareTracks(isEvening ? evening : edition.shift ? [...edition.changes, ...edition.shift.pairs.map((pair) => pair.after)].sort((a3, b3) => a3.pagePosition - b3.pagePosition) : edition.changes, prior.opening ? opening : prior.changes.some(isEveningAddition) ? eveningNotes(stories).map(toRow) : prior.shift ? [...prior.changes, ...prior.shift.pairs.map((pair) => pair.after)].map(toRow) : prior.changes.map(toRow)).filter((e3) => matchesRow(toRow(e3.note), query) || !!e3.previous && matchesRow(e3.previous, query))
      : []);
    let count = comparing ? comparisons.length : filtered.length;
    function openComparison() {
      setShowLedger(true)
      setFilter('')
      setCompareAt('')
      setMode('compare')
      requestAnimationFrame(() => body.current?.querySelector('.playLedger')?.scrollIntoView({ block: 'start' }))
    }
    function jumpTo(e3) {
      setHighlight(e3), setFilter(``), setMode(`all`), requestAnimationFrame(() => {
        var t3;
        return (t3 = shadow.getElementById(`slot-` + e3)) == null ? void 0 : t3.scrollIntoView({ block: `center` });
      });
    }
    async function openLocal(t3) {
      try {
        if (t3.size > 2e6) throw Error(`文件太大，请选择首日观察文档。`);
        setLocalTracks(parseLocalTracks(await t3.text(), stories)), setError(``), setMode(`all`), setFilter(``), setHighlight(0);
      } catch (e3) {
        setError(e3 instanceof Error ? e3.message : `文件读取失败。`);
      }
    }
    return jsx(`div`, {
          className: `wrap playBody`,
          ref: body,
          children: [
            isEvening && active === `all` && !query && jsx(MorningEvening, { stories, read }),
            single && !showLedger && jsx('section', {
              className: 'changeStory singleUpdate',
              children: [
                jsx('div', { className: 'arrival', children: [
                  jsx(Cover, { t: single }),
                  jsx('div', { children: [
                    jsx('div', { className: 'moveDate', children: [
                      jsx('strong', { children: changeNames[single.change] || '本次记录' }),
                      formatPosition(single),
                    ] }),
                    jsx('h2', { children: `《${single.title}》` }),
                    jsx('p', { className: 'moveArtist', children: single.artist }),
                  ] }),
                ] }),
                jsx('div', { className: 'moveFoot', children: [
                  jsx('button', { className: 'readDiscovery', onClick: () => read(single.key), children: '读这篇解读' }),
                  prior && jsx('button', { className: 'openCompare', onClick: openComparison, children: '与上次对照' }),
                ] }),
              ],
            }),
            edition.shift && (!showLedger || active === `all` && !query) &&
              jsx(ShiftCard, { shift: edition.shift, read, compare: openComparison }),
            edition.counts && jsx(`div`, {
              className: `countLine`,
              children: [
                jsx(`div`, {
                  children: [jsx(`span`, { children: isOpening ? `那天上午` : `当时能看到` }), ` `, jsx(`b`, { children: formatCounts(edition.counts) })]
                }),
                isOpening && jsx(`span`, { children: `10:17–10:34 核对` })
              ]
            }),
            jsx('div', {
              className: 'roundTools',
              children: [
                (edition.shift || single) && jsx('button', {
                  'aria-expanded': showLedger, onClick: () => setShowLedger(!showLedger),
                  children: [jsx(ListMusic, { size: 16 }), showLedger ? '收起曲目' : '查看曲目']
                }),
                jsx(SourceLinks, { qing: edition.who === QING }),
              ]
            }),
            showLedger && jsx(`section`, {
              className: `playLedger`,
              children: [
                jsx(`div`, {
                  className: `playControls`,
                  children: [
                    jsx(`div`, {
                      className: `playMode`,
                      role: `group`,
                      "aria-label": `显示范围`,
                      children: modes.map(([e3, t3, n3]) => jsx(`button`, {
                        "aria-pressed": active === e3 || active === `songs` && e3 === `all`,
                        onClick: () => {
                          setMode(String(e3)), setHighlight(0);
                        },
                        children: [e3 === `all` && isOpening && jsx(LayoutGrid, { size: 15 }), t3, n3 != null && jsx(`b`, { children: n3 })]
                      }, e3))
                    }),
                    jsx(`label`, {
                      className: `playSearch`,
                      children: [
                        jsx(Search, { size: 17 }),
                        jsx(`input`, {
                          placeholder: `筛这期的序号、歌名或故事`,
                          value: filter,
                          "aria-label": `在这期歌单中搜索`,
                          onChange: (e3) => {
                            setFilter(e3.target.value), setHighlight(0);
                          }
                        }),
                        filter && jsx(`button`, { "aria-label": `清空歌单搜索`, onClick: () => setFilter(``), children: jsx(Close, { size: 16 }) })
                      ]
                    })
                  ]
                }),
                notesOnly && jsx(`div`, {
                  className: `storyHunt`,
                  role: `group`,
                  "aria-label": `从故事找歌`,
                  children: [
                    jsx(`span`, { children: `从故事找歌` }),
                    [`捧杯`, `故人`, `悬崖小屋`, `关灯`].filter((e3) => opening.some((t3) => t3.note && matchesRow(t3, e3))).map((e3) => jsx(`button`, {
                      "aria-pressed": query === e3,
                      onClick: () => {
                        setFilter(query === e3 ? `` : e3), setHighlight(0);
                      },
                      children: e3
                    }, e3))
                  ]
                }),
                isOpening && !notesOnly && jsx(`details`, {
                  className: `slotFold`,
                  open: highlight > 0 || localTracks.length > 0 || void 0,
                  children: [
                    jsx(`summary`, {
                      className: `slotSummary`,
                      children: [jsx(`strong`, { children: `首日 97 格原页位置索引与本地核对` }), jsx(`b`, { children: `展开工具` })]
                    }),
                    jsx(`section`, {
                      className: `slotGuide`,
                      "aria-label": `首日位置索引`,
                      children: [
                        jsx(`div`, {
                          className: `guideHead`,
                          children: [
                            jsx(`div`, {
                              className: `legend`,
                              children: [
                                jsx(`span`, { children: [jsx(`i`, { className: `ink` }), `有解读`] }),
                                jsx(`span`, { children: [jsx(`i`, {}), localTracks.length ? `本地曲目` : `还没写到`] }),
                                jsx(`span`, { children: [jsx(`i`, { className: `film` }), `视频`] })
                              ]
                            }),
                            jsx(`label`, {
                              className: `hideFilm`,
                              children: [
                                jsx(`input`, {
                                  type: `checkbox`,
                                  checked: active === `songs`,
                                  onChange: (e3) => setMode(e3.target.checked ? `songs` : `all`)
                                }),
                                `下方只列歌曲`
                              ]
                            })
                          ]
                        }),
                        jsx(`div`, {
                          className: `slotGrid`,
                          children: opening.map((e3) => {
                            var t3, n3;
                            let r3 = ((t3 = e3.note) == null ? void 0 : t3.title) || ((n3 = e3.local) == null ? void 0 : n3.title) || (e3.video ? `视频` : `还没写到`);
                            let i3 = `歌单 #` + e3.pagePosition + (e3.position ? ` · 歌曲第 ` + e3.position + ` 首` : ``) + ` · ` + r3;
                            return jsx(`button`, {
                              onClick: () => jumpTo(e3.pagePosition),
                              className: e3.note ? `ink` : e3.video ? `film` : ``,
                              title: i3,
                              "aria-label": i3,
                              "aria-current": highlight === e3.pagePosition ? `true` : void 0,
                              children: e3.pagePosition
                            }, e3.pagePosition);
                          })
                        }),
                        jsx(`div`, {
                          className: `guideFoot`,
                          children: [
                            jsx(`span`, { children: `点数字就能跳到那一行。视频也占一行。` }),
                            jsx(`input`, {
                              ref: fileInput,
                              type: `file`,
                              hidden: true,
                              accept: `.md,.txt`,
                              onChange: (e3) => {
                                var t3;
                                let n3 = (t3 = e3.target.files) == null ? void 0 : t3[0];
                                e3.target.value = ``, n3 && openLocal(n3);
                              }
                            }),
                            localTracks.length ? jsx(`button`, { onClick: () => {
                              setLocalTracks([]), setError(``), setFilter(``);
                            }, children: [jsx(Close, { size: 15 }), `关闭本地曲目表`] }) : jsx(`button`, {
                              onClick: () => {
                                var e3;
                                return (e3 = fileInput.current) == null ? void 0 : e3.click();
                              },
                              children: [jsx(FolderOpen, { size: 16 }), `打开本地曲目表`]
                            })
                          ]
                        }),
                        jsx(`p`, {
                          className: `localHelp`,
                          role: `status`,
                          children: localTracks.length ? `已载入首日 93 首歌，仅此页可见。关闭或刷新后清除。` : `可在本机打开首日观察文档（.md），文件不会上传。`
                        }),
                        error && jsx(`p`, { className: `fileError`, role: `alert`, children: error })
                      ]
                    })
                  ]
                }),
                isEvening && !query && jsx(`p`, {
                  className: `editionHelp`,
                  children: comparing ? `对照上午和晚上的歌单。横线表示那次没记下位置。` : active === `history` ? `晚上能翻到第 98 行。这里按晚上的顺序排，点进解读还能看见上午的编号。` : `晚上能翻到第 98 行。这三首刚好挨着，点开就能读。`
                }),
                comparing && jsx(`label`, {
                  className: `compareWhen`,
                  children: [
                    `对照日期`,
                    jsx(`select`, {
                      value: prior.at,
                      onChange: (e3) => setCompareAt(e3.target.value),
                      children: earlier.map((e3) => jsx(`option`, { value: e3.at, children: e3.label }, e3.at))
                    })
                  ]
                }),
                (!isEvening || query) && jsx(`p`, {
                  className: `playExplain`,
                  role: `status`,
                  children: [
                    (query
                      ? `找到 ` + count + ` 条记录。`
                      : (notesOnly
                        ? `这里只列写过解读的歌。`
                        : isOpening ? `` : active === `history` ? edition.shift ? "显示已收录解读，顺延项按本期原页编号。" : `按收录时间从新到旧排列，编号取自各期原页。` : comparing ? edition.shift ? "只对照已公开的解读。横线表示该期没有可核对的位置。" : `空白的地方，那次没记下位置。` : `只列这次核实的内容，编号取自当时的原页。`)),
                    ` `,
                    jsx(`span`, { children: isOpening ? `搜「92」看第 92 行，搜「92首」只数歌。` : `搜「26」看第 26 行，搜「26首」只数歌。` })
                  ]
                }),
                comparing ? jsx(`div`, {
                  className: `compareTable`,
                  children: [
                    jsx(`div`, {
                      className: `comparison heading`,
                      children: [
                        jsx(`span`, { children: `本期曲目` }),
                        jsx(`span`, { children: prior.label.slice(5) }),
                        jsx(`span`, { children: edition.label.slice(5) })
                      ]
                    }),
                    comparisons.map(({ note: e3, previous: n3 }) => {
                      let isFirst = !!(edition.shift && edition.shift.item.key === e3.key && !edition.shift.seen);
                      let delta = n3 && n3.pagePosition && e3.pagePosition && e3.pagePosition > n3.pagePosition ? e3.pagePosition - n3.pagePosition : 0;
                      return jsx(`button`, {
                        className: `comparison` + (isFirst || isEveningAddition(e3) ? ` isNew` : delta ? ` isMoved` : ``),
                        onClick: () => read(e3.key),
                        children: [
                          jsx(`span`, {
                            children: [
                              jsx(`strong`, { children: e3.title }),
                              jsx(`small`, { children: e3.artist }),
                              isFirst ? jsx(`em`, { className: `badgeNew`, children: `首次出现` }) : e3.change ? jsx(`em`, { children: changeNames[e3.change] }) : delta ? jsx(`em`, { className: `badgeShift`, children: `顺延 +` + delta }) : null
                            ]
                          }),
                          n3 ? jsx(Sequence, { row: n3 }) : jsx(`span`, { children: `—` }),
                          e3.change === `removed` ? jsx(`span`, { children: `已移出` }) : jsx(Sequence, { row: e3 })
                        ]
                      }, e3.key);
                    })
                  ]
                }) : jsx(Fragment, {
                  children: [
                    jsx(`div`, {
                      className: notesOnly ? `playCols hasStory` : `playCols`,
                      "aria-hidden": true,
                      children: [
                        jsx(`span`, { children: `编号` }),
                        jsx(`span`, { children: notesOnly ? `歌曲与故事` : `曲目` }),
                        jsx(`span`, { children: notesOnly ? `主题` : `歌手` }),
                        jsx(`span`, { children: isOpening || isEvening ? `解读` : `收录记录` })
                      ]
                    }),
                    jsx(`ul`, {
                      className: `songRows`,
                      "aria-label": `曲目列表`,
                      children: filtered.map((e3) => jsx(`li`, {
                        id: isOpening ? `slot-` + e3.pagePosition : void 0,
                        className: isOpening && highlight === e3.pagePosition ? `pointed` : ``,
                        children: jsx(SongRow, { row: e3, read, round: edition.at, detail: notesOnly })
                      }, isOpening ? e3.pagePosition : e3.note.key))
                    })
                  ]
                }),
                !count && jsx(`div`, {
                  className: `playEmpty`,
                  children: isOpening && active !== `all` && opening.some((e3) => matchesRow(e3, query)) ? jsx(`button`, { onClick: () => setMode(`all`), children: [`去歌单里找 `, jsx(ChevronRight, { size: 15 })] }) : jsx(Fragment, {
                    children: [parsePosition(query) ? `这里还没写到那一行。` : `没找到这首歌。`, query && jsx(`button`, { onClick: () => setFilter(``), children: `清空搜索` })]
                  })
                })
              ]
            }),
            showLedger && showJump && count > 10 && jsx(`button`, {
              className: `goIndex`,
              onClick: () => {
                var e3;
                return (e3 = body.current) == null ? void 0 : e3.scrollIntoView({ block: `start` });
              },
              children: [jsx(ArrowUp, { size: 15 }), isOpening && !notesOnly ? `位置索引` : `回到筛选`]
            })
          ]
    });
  }

  function ShareBar({ title, detail = false }) {
    var r2;
    let url = MUSIC_URL;
    let [copied, setCopied] = React.useState(false);
    let [manual, setManual] = React.useState(false);
    let dialog = React.useRef(null);
    let field = React.useRef(null);
    let timer = React.useRef(void 0);
    let canShare = typeof navigator < `u` && typeof navigator.share == `function`;
    React.useEffect(() => {
      var e3;
      return setCopied(false), setManual(false), (e3 = dialog.current) == null || e3.close(), () => {
        window.clearTimeout(timer.current);
      };
    }, [url]);
    function showLink(e3 = false) {
      var t3, n3;
      setManual(e3), (t3 = dialog.current) != null && t3.open || (n3 = dialog.current) == null || n3.showModal(), e3 && requestAnimationFrame(() => {
        var e4, t4;
        (e4 = field.current) == null || e4.focus(), (t4 = field.current) == null || t4.select();
      });
    }
    async function copy() {
      try {
        var e3;
        if (!((e3 = navigator.clipboard) != null && e3.writeText)) throw Error();
        await navigator.clipboard.writeText(url), setManual(false), setCopied(true), window.clearTimeout(timer.current), timer.current = window.setTimeout(() => setCopied(false), 2400);
      } catch {
        showLink(true);
      }
    }
    async function share() {
      if (!canShare) {
        showLink();
        return;
      }
      try {
        await navigator.share({ title, url });
      } catch (e3) {
        (e3 == null ? void 0 : e3.name) !== `AbortError` && showLink();
      }
    }
    return jsx(`div`, {
      className: `shareBar` + (detail ? ` articleShare` : ``),
      children: [
        jsx(`button`, {
          type: `button`,
          onClick: share,
          className: `forwardLink`,
          "aria-label": `分享听歌记`,
          title: `分享听歌记`,
          children: [jsx(Share, { size: 18 }), jsx(`span`, { children: `分享听歌记` })]
        }),
        jsx(`button`, {
          type: `button`,
          onClick: copy,
          "aria-label": `复制链接`,
          title: `复制链接`,
          children: [copied ? jsx(Check, { size: 18 }) : jsx(LinkIcon, { size: 18 }), jsx(`span`, { children: copied ? `已复制` : `复制链接` })]
        }),
        jsx(`div`, {
          role: `status`,
          "aria-live": `polite`,
          className: `feedbackCopy`,
          children: copied && !((r2 = dialog.current) != null && r2.open) ? `链接已复制` : ``
        }),
        jsx(`dialog`, {
          "aria-label": `分享链接`,
          ref: dialog,
          className: `shareSheet`,
          onClose: () => {
            setManual(false);
          },
          onClick: (e3) => {
            e3.target === dialog.current && dialog.current.close();
          },
          children: jsx(`section`, {
            children: [
              jsx(`div`, {
                children: [
                  jsx(`h3`, { children: `分享听歌记` }),
                  jsx(`button`, {
                    type: `button`,
                    className: `endShare`,
                    onClick: () => {
                      var e3;
                      return (e3 = dialog.current) == null ? void 0 : e3.close();
                    },
                    "aria-label": `关闭分享`,
                    children: jsx(Close, { size: 20 })
                  })
                ]
              }),
              jsx(`p`, { children: title }),
              jsx(`input`, {
                "aria-label": `公开链接`,
                value: url,
                ref: field,
                readOnly: true,
                onFocus: (e3) => e3.target.select(),
                onClick: (e3) => e3.currentTarget.select()
              }),
              jsx(`button`, {
                type: `button`,
                onClick: copy,
                className: `copyHere`,
                children: [copied ? jsx(Check, { size: 17 }) : jsx(LinkIcon, { size: 17 }), copied ? `已复制` : `复制链接`]
              }),
              jsx(`div`, { role: `status`, children: manual ? `请选中上方网址，使用设备的复制功能。` : copied ? `链接已复制，可以发给朋友了。` : `链接打开听歌记首页。` })
            ]
          })
        })
      ]
    });
  }

  function Feedback({ stories, initial }) {
    var n2;
    let note = stories.find((e3) => e3.key === initial);
    let [copied, setCopied] = React.useState(false);
    let label = note ? `《春至》解读 · ` + ownerOf(note) + ` · ` + formatPosition(note) + `《` + note.title + `》 · ` + note.artist : `《春至 · 纯稚听歌记》阅读版`;
    return jsx(`section`, {
      className: `reading`,
      children: [
        jsx(`h3`, { children: label }),
        jsx(`p`, { children: `想补署名、改错或撤下内容，可以匿名告诉站主。记得带上歌名。` }),
        jsx(`div`, {
          className: `links`,
          children: [
            jsx(`a`, {
              href: `https://chunzhi-notes.ppdbxdawj.chatgpt.site/#feedback`,
              target: `_blank`,
              rel: `noreferrer noopener`,
              children: `给站主留言 ↗`
            }),
            ((n2 = navigator.clipboard) == null ? void 0 : n2.writeText) && jsx(`button`, {
              className: `read`,
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(label), setCopied(true);
                } catch {
                  setCopied(false);
                }
              },
              children: copied ? `已复制` : `复制解读标题`
            })
          ]
        }),
        jsx(`p`, { children: `不用留下联系方式，也请别贴私人聊天记录。` })
      ]
    });
  }

  const external = { target: `_blank`, rel: `noopener noreferrer` };
  const owners = [`全部`, `白小纯`, `青稚`, GUEST];
  const filterFor = (e2) => e2 === `pel` ? GUEST : e2 === `qingzhi` ? `青稚` : e2 === `bai` ? `白小纯` : `全部`;

  function Rank({ song, detail = false }) {
    var n2;
    if (song.previousPagePosition) return jsx('span', {
      className: 'rankGroup', title: formatDay(song.date) + ' · ' + formatPosition(song),
      children: jsx('strong', { children: positionChange(song) }),
    })
    if (!song.pagePosition && !song.position) return null;
    let also = (n2 = qingEntry(song)) == null ? void 0 : n2.also;
    return jsx(`span`, {
      className: `rankGroup`,
      title: formatDay(song.date) + ` · ` + formatPosition(song),
      children: [
        jsx(`span`, {
          className: `songPosition`,
          children: song.pagePosition ? jsx(`strong`, { children: [`#`, song.pagePosition, also ? ` · #` + also : ``] }) : `第 ` + song.position + ` 首`
        }),
        detail && song.position && song.pagePosition !== song.position && jsx(`span`, { className: `rankAlt`, children: [`第 `, song.position, ` 首歌`] })
      ]
    });
  }

  var dialogTitles = { detail: `单曲解读`, info: `关于纯稚听歌记`, feedback: `纠错与侵权反馈`, search: `搜索曲目与解读` };

  function DuoEchoes({ findNote, read }) {
    let [index, setIndex] = React.useState(0);
    let choices = [
      {
        label: `翻页相接`,
        headline: `翻过《最后一页》，正好是《下一篇章》。`,
        rows: [[`q26`, `青稚 · 原页 #26`], [`chapter`, `白小纯 · 原页 #25 → #26`]]
      },
      {
        label: `第 18 行与串门`,
        headline: `三份歌单都翻到第 18 行，像把跨年点歌条填好了。`,
        rows: [[`december`, `白小纯 · 原页 #18`], [`q18`, `青稚 · 原页 #18`], [`pel-1899`, `PEL 串门 · 诚C #18`]]
      },
      {
        label: `十光年 · 童话`,
        headline: `两边都写着「光良 · 十光年」。`,
        rows: [[`q14`, `青稚 · #14 · #38`], [`fairytale`, `白小纯 · 原页 #37 → #38`]]
      },
      {
        label: `第 1 行开篇`,
        headline: `一边刚开春，一边提醒别多想。`,
        rows: [[`q1`, `青稚 · 原页 #1`], [`overthink`, `白小纯 · 原页 #1 → #2`]]
      }
    ];
    let choice = choices[index];
    let rows = choice.rows.map(([t3, n3]) => [findNote(t3), n3]).filter(([e3]) => !!e3);
    return rows.length ? jsx(`section`, {
      className: `changeStory echoHub`,
      "aria-label": `双人歌单呼应`,
      children: [
        jsx(`div`, {
          className: `echoHead`,
          children: [
            jsx(`span`, { className: `echoTitle`, children: `双人歌单呼应 · 两边一起读` }),
            jsx(`div`, {
              className: `echoTabs`,
              role: `group`,
              "aria-label": `选择呼应组合`,
              children: choices.map((e3, t3) => jsx(`button`, { type: `button`, "aria-pressed": index === t3, onClick: () => setIndex(t3), children: e3.label }, e3.label))
            })
          ]
        }),
        jsx(`h2`, { "aria-live": `polite`, children: choice.headline }),
        jsx(`div`, {
          className: `echoCards` + (rows.length === 3 ? ` three` : ``),
          children: rows.map(([e3, n3]) => jsx(`button`, {
            type: `button`,
            className: `echoItem`,
            onClick: () => read(e3.key),
            children: [
              jsx(Cover, { t: e3, small: true }),
              jsx(`span`, {
                className: `echoCopy`,
                children: [
                  jsx(`small`, { children: n3 }),
                  jsx(`strong`, { children: e3.title }),
                  jsx(`span`, { children: e3.artist })
                ]
              }),
              jsx(`span`, { className: `echoGo`, children: `读解读 →` })
            ]
          }, e3.key))
        })
      ]
    }) : null;
  }

  function Music({ stories, today, initial }) {
    const {useMemo, useState, useRef, useEffect} = React
    const [page, selection, kind, id] = initial.split('/')
    const firstOwner = page === 'journal' ? filterFor(selection) : '全部'
    const firstKey = page === 'journal' && firstOwner === '全部' ? selection :
      page === 'playlist' && kind === 'note' ? id : ''
    const firstVersion = page === 'playlist' && selection && selection !== 'latest' ? selection : ''
    const [playlist, setPlaylist] = useState(page !== 'journal' && page !== 'pairs')
    const [version, choose] = useState(firstVersion)
    const [visit, setVisit] = useState(0)
    const [owner, setOwner] = useState(firstOwner)
    const [topic, setTopic] = useState('全部主题')
    const [expanded, setExpanded] = useState([])
    const [feedbackTarget, setFeedbackTarget] = useState('整站')
    const [modal, setModal] = useState(firstKey ? 'detail' : ['info', 'search', 'feedback'].includes(page) ? page : '')
    const [key, setKey] = useState(firstKey || '')
    const [previousModal, setPreviousModal] = useState('')
    const [searchText, setSearchText] = useState('')
    const dialog = useRef(null)
    const inside = useRef(null)
    const searchScroll = useRef(0)
    const bai = useMemo(() => stories.filter(entry => playlistOwner(entry) === BAI), [stories])
    const notes = useMemo(() => allNotes(stories), [stories])
    const editions = useMemo(() => snapshots(stories), [stories])
    const moves = useMemo(() => shiftIndex(bai, editions), [bai, editions])
    const newest = editions.filter(entry => entry.latest)
    const latestArticle = newest.length === 1 && (newest[0].feature ||
      (newest[0].changes.length === 1 && newest[0].changes[0]))
    const byOwner = notes.filter(entry => owner === '全部' || ownerOf(entry) === owner)
    const topics = ['全部主题', ...new Set(byOwner.map(entry => entry.group))]
    const findNote = value => notes.find(entry => entry.key === value)
    const note = findNote(key)
    const qingNote = qingEntry(note)
    const evening = useMemo(() => eveningNotes(bai), [bai])
    const eveningPair = note && evening.find(entry => entry.key === note.key && entry.pagePosition !== note.pagePosition)
    const byTopic = byOwner.filter(entry => topic === topics[0] || entry.group === topic)
    const days = [...new Set(byTopic.map(entry => entry.date))]
    const query = normalize(searchText)
    const position = parsePosition(query)
    const matches = (modal !== 'search'
      ? []
      : notes.filter(entry => {
        if (owners.includes(query) && query !== '全部') return ownerOf(entry) === query
        if (matchesStory(entry, query)) return true
        return position?.field === 'pagePosition' && (
          evening.some(item => item.key === entry.key && item.pagePosition === position.value) ||
          moves.follow.get(entry.key)?.after.pagePosition === position.value)
      }))
    function selectOwner(value) {
      setOwner(value)
      setTopic('全部主题')
      setExpanded([])
    }
    function switchTab(isPlaylist) {
      setPlaylist(isPlaylist)
      setModal('')
      setPreviousModal('')
    }
    function showSnapshot(value) {
      choose(value)
      switchTab(true)
      toTop()
    }
    useEffect(() => {
      const navigate = ({ detail }) => {
        if (detail === 'playlist') {
          choose('')
          setVisit(n => n + 1)
        }
        switchTab(detail === 'playlist')
      }
      shadow.addEventListener('music-tab', navigate)
      return () => shadow.removeEventListener('music-tab', navigate)
    }, [])
    function showEvening() {
      showSnapshot(versionOf(EVENING))
    }
    function expandAll() {
      selectOwner('全部')
      setExpanded([...new Set(notes.map(entry => entry.date))])
      shadow.getElementById('stories')?.scrollIntoView({block:'start'})
    }
    function open(view, value = '') {
      if (view === 'detail' && modal === 'search') {
        setPreviousModal('search')
        searchScroll.current = inside.current.scrollTop
      } else if (view !== 'detail') setPreviousModal('')
      if (view === 'feedback') setFeedbackTarget(value || '整站')
      if (view === 'search') setSearchText('')
      if (view === 'detail') setKey(value)
      setModal(view)
    }
    function read(value) {
      open('detail', value)
    }
    function backToSearch() {
      setModal('search')
      setPreviousModal('')
      requestAnimationFrame(() => inside.current?.scrollTo(0, searchScroll.current))
    }
    useEffect(() => {
      const sheet = dialog.current
      if (!modal) return sheet.close()
      if (!sheet.open) sheet.showModal()
      inside.current.scrollTo(0, 0)
      if (modal === 'search') sheet.querySelector('input')?.focus()
      else sheet.querySelector('button')?.focus({ preventScroll: true })
    }, [modal, key])
    function miniRow(e3) {
      let t3 = (modal === `search` && (position == null ? void 0 : position.field) === `pagePosition`
        ? evening.find((t4) => e3.key === t4.key && t4.pagePosition === position.value) || (moves.follow.get(e3.key)?.after.pagePosition === position.value ? moves.follow.get(e3.key).after : void 0)
        : void 0);
      return jsx(`div`, {
        className: `row mini`,
        children: jsx(`button`, {
          onClick: () => read(e3.key),
          children: [
            jsx(Cover, { t: e3, small: true }),
            jsx(`span`, {
              className: `titles`,
              children: [
                jsx(`b`, { children: e3.title }),
                jsx(`small`, {
                  children: [
                    ownerOf(e3),
                    ` · `,
                    e3.artist,
                    t3 && t3.pagePosition !== e3.pagePosition ? " · " + formatTime(t3.observedAt).slice(5) : ``
                  ]
                })
              ]
            }),
            jsx(Rank, { song: t3 || e3 }),
            !e3.pagePosition && !e3.position && !e3.previousPagePosition && jsx(`span`, { className: `annotated`, children: jsx(BookOpen, { size: 16 }) })
          ]
        })
      }, e3.key);
    }
    const visibleTabs = owners;
    return jsx(Fragment, {
      children: [
        jsx('div', {
          className: 'musicTitle',
          children: [
            jsx('h1', { children: '纯稚听歌记' }),
            jsx('span', { children: notes.length + ' 篇解读' })
          ]
        }),
        jsx(Tabs, { playlist, switchTab }),
        jsx('section', {
          role: 'tabpanel',
          id: 'playlist-panel',
          'aria-labelledby': 'playlist-tab',
          hidden: !playlist,
          children: playlist && jsx(Playlist, { editions, bai, read, version, choose }, visit)
        }),
        jsx('section', {
          role: 'tabpanel',
          id: 'journal-panel',
          'aria-labelledby': 'journal-tab',
          hidden: playlist,
          children: !playlist && jsx('div', {
            className: 'journalMain',
            children: [
              newest.length > 0 && jsx(`section`, {
                className: `trajStrip`,
                "aria-label": `最新歌单轨迹`,
                children: [
                  jsx(`div`, {
                    className: `trajInfo`,
                    children: [
                      jsx(`strong`, { children: `最新轨迹` }),
                      jsx('span', { children: newest.map(entry => {
                        const { who, shift, feature } = entry
                        return who + '的歌单 · ' + roundTitle(entry) +
                          (feature ? `，${feature.detail}` : shift ? `，原 ${shift.first}–${shift.last} 项顺延至 ${shift.to}–${shift.end}` : '')
                      }).join('；') })
                    ]
                  }),
                  jsx(`div`, {
                    className: `trajActions`,
                    children: [
                      latestArticle && jsx(`button`, { type: `button`, onClick: () => read(latestArticle.key), children: `读解读` }),
                      jsx(`button`, {
                        type: `button`,
                        className: `goTraj`,
                        onClick: () => {
                          showSnapshot('')
                        },
                        children: `去歌单轨迹 →`
                      })
                    ]
                  })
                ]
              }),
              (owner === `全部` || owner === owners[3]) && topic === topics[0] && jsx(DuoEchoes, { findNote, read }),
              jsx(`div`, {
                className: `journalHead`,
                id: `stories`,
                children: [
                  jsx(`div`, {
                    className: `whoTabs`,
                    role: `group`,
                    "aria-label": `按人物筛选解读`,
                    children: visibleTabs.map((e3) => jsx(`button`, {
                      "aria-pressed": owner === e3,
                      onClick: () => selectOwner(e3),
                      children: [e3, jsx(`small`, { children: e3 === `全部` ? notes.length : notes.filter((t3) => ownerOf(t3) === e3).length })]
                    }, e3))
                  }),
                  jsx('button', {className:'expandAll', onClick: expandAll, children:'展开全部解读'}),
                  jsx(`label`, {
                    className: `sort`,
                    children: jsx(`select`, {
                      "aria-label": `按主题筛选`,
                      value: topic,
                      onChange: (e3) => {
                        setTopic(e3.target.value), setExpanded([]);
                      },
                      children: topics.map((e3) => jsx(`option`, { children: e3 }, e3))
                    })
                  })
                ]
              }),
              jsx(`div`, {
                className: `columns`,
                children: [
                  jsx(`section`, {
                    className: `timeline`,
                    "aria-label": `解读时间线`,
                    children: [
                      topic === topics[0] && jsx(ReadingDays, { stories: byOwner, today, key: owner }),
                      days.map((e3) => {
                        let t3 = byTopic.filter((t4) => t4.date === e3);
                        let n3 = expanded.includes(e3);
                        let r2 = n3 || topic !== topics[0] ? t3 : t3.slice(0, 6);
                        return jsx(`div`, {
                          className: `day`,
                          id: `date-` + e3,
                          children: [
                            jsx(`div`, {
                              className: `daytop`,
                              children: [
                                jsx(`span`, { className: `dot` }),
                                jsx(`h2`, { children: formatDay(e3) }),
                                jsx(`span`, {
                                  className: `badge`,
                                  children: [new Set(t3.map(ownerOf)).size === 1 ? ownerOf(t3[0]) + ` · ` : ``, t3.length, ` 篇`]
                                })
                              ]
                            }),
                            jsx(`div`, {
                              className: `cards`,
                              children: [
                                ` `,
                                r2.map((e4, t4) => jsx(`div`, {
                                  children: [
                                    (t4 === 0 || e4.observedAt !== r2[t4 - 1].observedAt) && jsx(`div`, {
                                      className: `editionKicker`,
                                      children: e4.observedAt ? jsx(`time`, {
                                        dateTime: e4.observedAt,
                                        children: e4.observedAt.slice(11, r2.some((o2) => o2.observedAt && o2.observedAt !== e4.observedAt && o2.observedAt.slice(0, 16) === e4.observedAt.slice(0, 16)) ? 19 : 16) + ` · 北京时间` + (e4.observedAt === `2026-12-14T10:17:24+08:00` ? ` · 从「24 春」写起` : ``)
                                      }) : jsx(`span`, { children: `当日收录 · 具体时间未记` })
                                    }),
                                    jsx(`article`, {
                                      className: `note` + (moves.byKey.has(e4.key) ? ` isFresh` : ``),
                                      children: jsx(`button`, {
                                        className: `story`,
                                        onClick: () => read(e4.key),
                                        children: [
                                          jsx(Cover, { t: e4 }),
                                          jsx(`span`, {
                                            className: `copy`,
                                            children: [
                                              jsx(`span`, {
                                                className: `labels`,
                                                children: [
                                                  jsx(`span`, { className: `author` + (qingEntry(e4) ? ` jade` : ``), children: ownerOf(e4) }),
                                                  jsx(Rank, { song: e4 }),
                                                  moves.byKey.has(e4.key) && jsx(`span`, {
                                                    className: `tag freshTag`,
                                                    children: moves.byKey.get(e4.key).item.change === `returned` ? `再次出现` : moves.byKey.get(e4.key).seen ? `位置变化` : `首次出现`
                                                  }),
                                                  jsx(`span`, { className: `tag`, children: isGuest(e4) ? `诚C` : isEveningAddition(e4) ? `晚上再看` : e4.group })
                                                ]
                                              }),
                                              jsx(`span`, { className: `trackTitle`, children: [e4.title, ` `, jsx(`span`, { children: e4.artist })] }),
                                              jsx(`span`, { className: `lead`, children: summaryOf(e4) }),
                                              jsx(ShiftBrief, { note: e4, index: moves }),
                                              jsx(`span`, { className: `read`, children: `读解读 →` })
                                            ]
                                          })
                                        ]
                                      })
                                    })
                                  ]
                                }, e4.key))
                              ]
                            }),
                            t3.length > 6 && topic === topics[0] && jsx(`div`, {
                              className: `center`,
                              children: jsx(`button`, {
                                className: `more`,
                                onClick: () => {
                                  var t4;
                                  setExpanded(n3 ? expanded.filter((t5) => t5 !== e3) : [...expanded, e3]), n3 && ((t4 = shadow.getElementById(`date-` + e3)) == null || t4.scrollIntoView());
                                },
                                children: n3 ? `收起这一天` : `再读 ` + (t3.length - 6) + ` 篇`
                              })
                            })
                          ]
                        }, e3);
                      }),
                      !days.length && jsx(`p`, { children: `这个主题还没有解读。` })
                    ]
                  }),
                  jsx(`aside`, {
                    children: jsx(`section`, {
                      className: `sheet`,
                      children: [
                        jsx(`div`, {
                          className: `sheetTop`,
                          children: [
                            jsx(`h3`, { children: [jsx(ListMusic, {}), owner === `青稚` ? `青稚重点曲目` : owner === `白小纯` ? `白小纯重点曲目` : `重点曲目速查`] }),
                            jsx(`button`, { onClick: () => open(`search`), children: `找一首歌` })
                          ]
                        }),
                        jsx(`div`, {
                          className: `updated`,
                          children: [jsx(MusicIcon, { size: 15 }), owner === `青稚` ? `从十七岁，读到一场球` : owner === `白小纯` ? `从最新发现读回夺冠那年` : `从新发现读回 24《春》`]
                        }),
                        [...new Set([
                          ...newest.filter(entry => (entry.feature || entry.changes.length === 1) && (owner === '全部' || owner === entry.who))
                            .map(entry => entry.feature?.key || entry.changes[0].key),
                          ...(owner === QING ? ['q1', 'q12', 'q13', 'q14', 'q26', 'q84'] :
                            owner === BAI ? ['spring', 'chapter', 'petals', 'patience', 'visitor'] :
                              ['spring', 'q1', 'chapter', 'q26', 'december'])
                        ])].map(findNote).filter(Boolean).map(miniRow),
                        jsx(`div`, {
                          className: `sheetFoot`,
                          children: [
                            jsx(`span`, { children: `编号取自当时的原页` }),
                            jsx(`button`, { onClick: () => {
                              switchTab(true);
                              toTop()
                            }, children: `看歌单轨迹 →` })
                          ]
                        })
                      ]
                    })
                  })
                ]
              })
            ]
          })
        }),
        jsx('footer', {
          children: [
            jsx(ShareBar, { title: '春至 · 纯稚听歌记' }),
            jsx('button', { onClick: () => open('feedback'), children: '纠错或申请撤下' }),
            jsx('button', { onClick: () => open('info'), children: '关于听歌记' }),
            jsx('button', { onClick: toTop, children: '回到顶部' })
          ]
        }),
        jsx('dialog',  {
          ref: dialog,
          onClose: () => {
            if (!dialog.current?.open) open('')
          },
          onCancel: (e3) => {
            e3.preventDefault(), open(``);
          },
          onClick: (e3) => {
            e3.target === dialog.current && open(``);
          },
          "aria-label": dialogTitles[modal],
          children: [
            jsx(`div`, {
              className: `dtop`,
              children: [
                modal === `detail` && playlist && !previousModal ? jsx(`button`, { className: `back`, onClick: () => open(``), children: `返回歌单轨迹` }) : modal === `detail` && previousModal ? jsx(`button`, { className: `back`, onClick: backToSearch, children: `返回搜索` }) : jsx(`b`, { children: dialogTitles[modal] }),
                jsx(`button`, { onClick: () => open(``), "aria-label": `关闭`, children: jsx(Close, {}) })
              ]
            }),
            jsx(`div`, {
              ref: inside,
              className: `inside`,
              children: modal === `feedback` ? jsx(Feedback, { stories: notes, initial: feedbackTarget }) : modal === `search` ? jsx(Fragment, {
                children: [
                  jsx(`label`, {
                    className: `field`,
                    children: [
                      jsx(Search, { size: 19 }),
                      jsx(`input`, {
                        "aria-label": `搜索曲目与解读`,
                        value: searchText,
                        onChange: (e3) => setSearchText(e3.target.value),
                        placeholder: `搜歌名、歌手、选手或编号`
                      }),
                      searchText && jsx(`button`, { "aria-label": `清空搜索`, onClick: () => setSearchText(``), children: jsx(Close, { size: 17 }) })
                    ]
                  }),
                  jsx(`p`, { className: `muted`, children: searchText ? `找到 ` + matches.length + ` 篇` : `` + searchTip }),
                  matches.map(miniRow),
                  !matches.length && jsx(`div`, { className: `empty`, children: noResults(position, days.length === 1 && days[0] === `2026-12-14`) })
                ]
              }) : modal === `info` ? jsx(`section`, {
                className: `reading`,
                children: [
                  jsx(`h3`, { children: `为什么叫「春至」？` }),
                  jsx(`p`, {
                    children: `「春至」，念快了，就听见了「纯稚」。2024 年 5 月 19 日，白小纯和青稚一起捧起春季赛的奖杯；过了两年，有人翻到白小纯的歌单，陈文非的《春》旁边刚好写着 24。比赛结束那天，谁能想到两年后我们还会为了一个「春」字把歌单翻来翻去——好在开站那天早上，我们记下来了。`
                  }),
                  jsx(`button`, { className: `read`, onClick: () => read(`spring`), children: `读第一篇《春》 →` }),
                  jsx(`h3`, { children: `为什么要记歌单轨迹` }),
                  jsx(`p`, {
                    children: `因为《春》在 24 待过，后来又顺延去了 25、26。过些日子再点进汽水，那天让我们高兴了半天的小巧合可能就变了位置，「歌单轨迹」负责把每次公开可见的原页顺序与顺延证据留下来。`
                  }),
                  jsx(`h3`, { children: `歌名前面的数字` }),
                  jsx(`p`, {
                    children: `在汽水歌单里从上往下数，视频也占一行。#26 就是第 26 行。能把视频和歌分清的时候，还会在「日期和出处」里写上这是第几首歌。时间按北京时间记，指我们看到的那一刻。收藏的日子，歌单上没写。`
                  }),
                  jsx(`h3`, { children: `关于纯稚听歌记` }),
                  jsx(`p`, {
                    children: [
                      `目前收录了白小纯的歌单解读 `,
                      bai.length,
                      ` 篇、青稚的 `,
                      notes.filter(qingEntry).length,
                      ` 篇，另有一条第 18 行的 PEL 串门呼应。翻到每篇末尾，点开「日期和出处」就能核对当时的记录。`
                    ]
                  }),
                  jsx(`p`, {
                    children: `《春至》由粉丝独立制作，与选手、俱乐部及平台无关。部分线索整理自公开讨论与粉丝二创，文中的联想只代表听众。首页插画由 AI 生成，文字有 AI 协助，唱片图案由本站绘制。`
                  }),
                  jsx(`p`, { children: `搜索和本机打开的曲目表都留在这台设备上。点出处会前往其他网站，相关服务按各自的隐私规则运行。` }),
                  jsx('details', {
                    className:'notices',
                    children:[jsx('summary',{children:'开源软件与字体许可'}), jsx('pre', {children: notices})]
                  }),
                  jsx(`button`, { className: `read`, onClick: () => open(`feedback`), children: [jsx(Flag, { size: 16 }), `纠错或申请撤下`] })
                ]
              }) : note ? jsx(`section`, {
                className: `reading`,
                children: [
                  jsx(`div`, {
                    className: `profile`,
                    children: [
                      jsx(Cover, { t: note }),
                      jsx(`div`, {
                        children: [
                          jsx(`div`, {
                            className: `positionMeta`,
                            children: [
                              jsx(`b`, { children: isGuest(note) ? `PEL 串门 · 诚C` : ownerOf(note) + `的歌单` }),
                              jsx(Rank, { song: note }),
                              jsx(`small`, {
                                children: [
                                  note.date.slice(5).replace(`-`, `.`),
                                  note.observedAt ? ` ` + note.observedAt.slice(11, 16) + ` · 北京时间` : ` 解读`
                                ]
                              })
                            ]
                          }),
                          jsx(`h2`, { children: note.title }),
                          jsx(`p`, { children: [note.artist, qingNote?.version && qingNote.version !== note.title ? ` · ` + qingNote.version : ``] })
                        ]
                      })
                    ]
                  }),
                  jsx(`blockquote`, { children: note.lead }),
                  jsx(`div`, {
                    className: `essay`,
                    children: note.reading.split(/\n+/).map((e3, t3) => jsx(`p`, { children: e3 }, t3))
                  }),
                  isGuest(note) && jsx(`div`, {
                    className: `guestLines`,
                    "aria-label": `第 18 行对照`,
                    children: [
                      jsx(`h3`, { children: `都翻到第 18 行` }),
                      note.related.map(findNote).filter((e3) => !!e3).map(miniRow),
                      jsx(`div`, {
                        className: `guestAnswer`,
                        children: [
                          jsx(`span`, { children: `诚C · 粉丝截图` }),
                          jsx(`b`, { children: `#18` }),
                          jsx(`strong`, { children: `99` })
                        ]
                      })
                    ]
                  }),
                  isEveningAddition(note) && jsx(MorningEvening, { stories: bai, read, small: true }),
                  moves.byKey.has(note.key) && jsx(ShiftCard, { shift: moves.byKey.get(note.key), read, small: true }),
                  eveningPair && jsx(`div`, {
                    className: `originalNote`,
                    children: [
                      jsx(`span`, { children: [`12 月 14 日晚上再看，《`, note.title, `》到了第 `, eveningPair.pagePosition, ` 行。`] }),
                      jsx(`button`, { onClick: showEvening, children: `看那晚的歌单` })
                    ]
                  }),
                  moves.follow.has(note.key) && jsx(LaterPosition, { pair: moves.follow.get(note.key), open: showSnapshot }),
                  jsx(`details`, {
                    className: `origins`,
                    open: isGuest(note) || void 0,
                    children: [
                      jsx(`summary`, { children: `日期和出处` }),
                      jsx(`p`, {
                        children: [
                          note.observedAt ? formatTime(note.observedAt) : formatDay(note.date),
                          ` · 北京时间`,
                          jsx(`br`, {}),
                          isGuest(note) ? `粉丝截图 · ` : ownerOf(note) + `的`,
                          formatPosition(note),
                          qingNote != null && qingNote.also ? `，另见 #` + qingNote.also : ``
                        ]
                      }),
                      jsx(`p`, { children: note.fact }),
                      jsx(`p`, { children: note.caveat }),
                      jsx(`div`, {
                        className: `noteSources`,
                        children: [
                          !isGuest(note) && jsx(`a`, {
                            href: qingNote ? `https://www.qishui.com/share/playlist?playlist_id=7456121387603771401` : `https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100`,
                            ...external,
                            children: [jsx(`b`, { children: [`汽水音乐 · `, ownerOf(note), `的歌单`] }), ` ↗`]
                          }),
                          note.links.filter(([, e3]) => e3 !== `https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100` && e3 !== `https://www.qishui.com/share/playlist?playlist_id=7456121387603771401` && !e3.includes(`qishui.douyin.com/s/`)).map(([e3, t3]) => jsx(`a`, { href: t3, ...external, children: [jsx(`b`, { children: e3 }), ` ↗`] }, t3)),
                          qingNote && [`q26`, `q18`, `q14`, `q1`, `q24`].includes(note.key) && jsx(`a`, {
                            href: `https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100`,
                            ...external,
                            children: [jsx(`b`, { children: `汽水音乐 · 白小纯的歌单` }), ` ↗`]
                          })
                        ]
                      }),
                      jsx(`button`, {
                        className: `read`,
                        onClick: () => open(`feedback`, note.key),
                        children: [jsx(Flag, { size: 15 }), `更正这篇解读`]
                      })
                    ]
                  }),
                  jsx(`div`, {
                    className: `readTools`,
                    children: [
                      jsx(`button`, {
                        className: `read`,
                        onClick: () => {
                          setModal(``), setPlaylist(false), setPreviousModal(``);
                          let target = isGuest(note) ? `全部` : ownerOf(note);
                          selectOwner(target);
                          toTop();
                        },
                        children: [isGuest(note) ? `回到全部解读` : `再读几篇` + ownerOf(note) + `的解读`, ` →`]
                      }),
                      !isGuest(note) && jsx(`a`, {
                        href: qingNote ? `https://www.qishui.com/share/playlist?playlist_id=7456121387603771401` : `https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100`,
                        ...external,
                        children: [jsx(Headphones, { size: 16 }), ` 去汽水听歌`]
                      })
                    ]
                  }),
                  jsx(ShareBar, { detail: true, title: `春至 · 《` + note.title + `》 · ` + note.artist }),
                  !isGuest(note) && !!note.related.length && jsx(Fragment, {
                    children: [
                      jsx(`h3`, { children: `接着读` }),
                      [...note.related, ...guestNotes.filter((e3) => e3.related.includes(note.key)).map((e3) => e3.key)].map(findNote).filter((e3) => !!e3).map(miniRow)
                    ]
                  })
                ]
              }, note.key) : jsx(`div`, { className: `empty`, children: `这篇解读暂时读不到了。` })
            })
          ]
        })
      ]
    });
  }

  return Music
}

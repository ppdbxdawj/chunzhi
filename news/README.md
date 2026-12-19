# 春至 · 白小纯 × 青稚

> 但愿来年春至，同篇再写双星。

这是「春至」名字的由来，也是首页不随消息更新的[固定心愿](AGENTS.md#不可自动更改的核心主题)。

[打开网站](https://ppdbxdawj.github.io/chunzhi/) · [接入助手](https://ppdbxdawj.github.io/chunzhi/agent/) · [订阅日历](https://ppdbxdawj.github.io/chunzhi/news/calendar.ics) · [订阅 RSS](https://ppdbxdawj.github.io/chunzhi/news/rss.xml) · [站点地图](https://ppdbxdawj.github.io/chunzhi/news/sitemap.xml) · [llms.txt](https://ppdbxdawj.github.io/chunzhi/news/llms.txt) · [检查记录](https://ppdbxdawj.github.io/chunzhi/news/checks.json) · [订阅 JSON](https://ppdbxdawj.github.io/chunzhi/news/feed.json)

打开就能读，原作和讨论留在原平台。按话题看多个剪辑，按原帖的时间找新内容。首页配有实时核对的「双子星今天同队了吗？」状态栏（未同队时显示「暂时还没」，有俱乐部或 PEL 正式同队官宣出处时自动点亮，首屏固定心愿保持不变）。已读、收藏和来源偏好存在浏览器本地。顶部搜索支持关键词、日期和已收录的作品长链接匹配，页面不会把你的输入发给第三方。想做更开放的问答，可以把 JSON 交给自己的助手。

参考 [AIHOT](https://aihot.news/) 的精选、话题聚合和 Agent 阅读方式，不作为视觉参考。站点、插图与程序独立实现。

## 改样式前必须参考

先看 [Soft Altitude 原图](documents/designs/soft-altitude.jpg) 和 [青白云景视觉规范](documents/designs/soft-altitude_design_system.md)，再按 [根目录总纲](../AGENTS.md) 与 [`news/` 维护约定](AGENTS.md) 对照验收（完整架构与交接手册见 [HANDOFF.md](../HANDOFF.md)）。全站沿用图中的云海纵深、银边透明外壳、乳白阅读面和立体物件，整体必须是**青白配色**。独立页面和分享图同样适用。

## 想从头看，或找一句上过热搜的话

[大事记](https://ppdbxdawj.github.io/chunzhi/milestones/)收七个日子，点期数看芒果 TV 正片。分秒按节目页的章节定位。想跟着别人看，去[领嗑员](https://ppdbxdawj.github.io/chunzhi/watch/)。搜「袁记云饺」「泪海」「雪山告白」「波根二象性」也能找到。

[微博热搜](https://ppdbxdawj.github.io/chunzhi/weibo/)与 CLI、MCP 共用 `weibo.js`。数据来自 [solarhell 的前 20 快照和日汇总](https://github.com/solarhell/hot-search-crawler)以及 [nateafish 的整点前 50](https://github.com/nateafish/weibo-hot-hub)。仅访问免登录公开文件，不使用微博账号或令牌。页面打开且可见时每十分钟检查一次，命令行和 MCP 按需读取。页面关闭后春至不会在后台持续轮询，第三方档案各自更新。短暂上榜、同名歧义、榜单延迟和网络受限都会造成遗漏。

页面只在本机缓存筛过的样本，不发送搜索词。CLI 加 `--file feed.json` 时仅使用同目录的 `weibo-sample.json`。文件里的 samples 按采样时间倒排，rows 依次为标题、名次、首次与末次出现时间，时间戳为毫秒。日汇总中的最好名次不对应具体时刻。离线样本只供回看，更新时在 news 目录运行 `node weibo-snapshot.mjs > weibo-new.json`，成功后核对覆盖与内容再替换原样本。12 月 11 日和 16 日的回看例子保留。


## 在微信、抖音或飞书收一份

[先看群消息长什么样](https://ppdbxdawj.github.io/chunzhi/agent/push/)。可切日报、周报，复制到群里。群主在[设置页](https://ppdbxdawj.github.io/chunzhi/agent/push/#setup)按平台准备机器人。抖音需通过群聊小助手内测，个人微信需用第三方推送加，企业微信和飞书可用群机器人。只有发布了正式邀请才显示扫码或入群按钮。

[定时推送](../.github/workflows/chunzhi-push.yml)默认关闭。为每个平台单独选日报或周报，消息不需要经过读者自己的 Agent。定时指令、试收、停止和凭据说明见[群主指南](NOTIFY.md)。

## 先选你想看的

首页默认显示双人精选。手机端「筛选」里可以切换只看标题、只看未读。点「收藏」可以一起找收藏的话题、名场面和片单。目录里的「随机吃颗糖」优先选还没读过的双人话题。

[纯稚听歌记](https://ppdbxdawj.github.io/chunzhi/music/)可以从首页唱片或目录打开。「歌单轨迹」把白小纯和青稚的记录按北京时间从新到旧排在一起，打开就能看到最新一次核对。点往期记录可以看当时的曲目，顺延只对照同一个人的歌单。切到「解读」仍能按人物、日期或主题找文章。用[全站搜索](https://ppdbxdawj.github.io/chunzhi/search/)搜歌名或「24 春」，可直接读解读，再返回刚才的搜索结果。

搜「蒜苗原片」试试：有明确出处时，先给节目期数、原片入口和剪辑，再列相关话题。进入整组名场面，点「看完并继续」才会记录这一段。回到首页可以续看；「分享整组」只复制公开链接，不会带上进度。

朋友只记得一只叫小白的兔子？先把[这张片单](https://ppdbxdawj.github.io/chunzhi/postcard/?s=2.1wlntht.0elnmxb.07keyu8)发给她。展开原片与出处，点开想补的那段，看完可以做个记号。也可以[自己挑片](https://ppdbxdawj.github.io/chunzhi/postcard/?edit)，选一到四组名场面，调顺序、换封面，复制链接或保存带二维码的小卡。链接只携带封面和片目编号，观看进度与收藏留在本机浏览器。

在名场面里收藏一组，后来补了片段或修订了出处，再来时就能看到变化。小报里同一件事有了下文，也能翻到上次收录它的那一天。

用助手配片单时，先查名场面编号，再从 news 目录执行 `node agent.mjs --moments --card little-white,one-point-five --cover book --json`。在装有 Playwright 与 @sparticuz/chromium 的环境下，用 `node card-qa.cjs http://127.0.0.1:8080/` 检查本地小卡下载、片单编排、收藏进度与小报前情。已有本地 Chrome 和 `playwright-core` 时，`qa.cjs` 与 `card-qa.cjs` 也支持设置 `CZ_QA_CHROME` 指向可执行文件。

- 只有半分钟？打开[最近值得看](https://ppdbxdawj.github.io/chunzhi/highlights/)。只看近 48 小时的双人话题，最长可以放宽到一周。一条帖子会按发帖时间归档，旧片重剪不能说明当事人又碰了面。按时间新旧、编辑推荐、同题多帖来排序。这里没有统计平台播放量。
- [名场面](https://ppdbxdawj.github.io/chunzhi/moments/)把一个梗需要的节目原片、剪辑、采访和讨论串在一起。比如[小白为什么是兔子](https://ppdbxdawj.github.io/chunzhi/moments/?moment=little-white)，可以先翻联赛发的两份档案，再去看绘本。点「记为看完」保存进度，复制片单也能发给同好。
- [回看往期](https://ppdbxdawj.github.io/chunzhi/reports/)按月份找日期。想把一天或一周攒起来看，可以在[订阅页](https://ppdbxdawj.github.io/chunzhi/agent/#rss-list)选日报、周报、月报。
- [关于春至](https://ppdbxdawj.github.io/chunzhi/about/)写明了收录范围、来源、隐私和反馈渠道。

- [公开日历](https://ppdbxdawj.github.io/chunzhi/calendar/) 可按人、比赛、活动和商务找日程。单场可以下载，全站日历可以用系统日历订阅。时刻默认北京时间，已确定时间的活动还会显示设备所在时区的时间。只有日期的安排按全天展示。赛果由读者手动展开。
- [补片](https://ppdbxdawj.github.io/chunzhi/archive/) 里有节目、图册、两人的时间线、采访、粉丝联创和看赛指南。外部作品在原平台查看，站内壁纸另列。求出处可复制文字，也可去 GitHub 确认发布一个公开 Issue。
- [我蹲的](https://ppdbxdawj.github.io/chunzhi/following/) 按版本提示新进展。可只蹲某一场的首发、赛果、照片或花絮，也可以等双人商务、跨年官宣，或直接关注白小纯/青稚/双人歌单（`m:bai:any`、`m:qing:any`、`m:both:any`，客观快照变动与新增/修订单曲解读分开提示，首次关注建立基线不刷历史）。浏览器清除数据前，建议在阅读设置里导出备份。仅在本地保存清单不会产生系统通知。

## 从哪儿看起

- [从天霸开始](https://ppdbxdawj.github.io/chunzhi/?book=tianba)　从青训时间线到队内语音。
- [兔子和刺猬](https://ppdbxdawj.github.io/chunzhi/?book=bunny)　小白、小刺和粉丝们攒下的巧合。
- [名场面回放](https://ppdbxdawj.github.io/chunzhi/?book=scenes)　打招呼、打分、豆皮、换位。
- [一起看节目](https://ppdbxdawj.github.io/chunzhi/?book=watch)　投票、长评和陪看。

网站画的是穿球衣的小刺猬和小兔子。关于这个梗，可以看看 PEL FRIENDS 的[纯仔](https://bbs.hupu.com/644434614.html)和[兔稚](https://sina.cn/news/detail/5372825662916593.html)，再对照[绘本里那盘咖喱饭](https://bedtimestory.tw/friends-despite-differences.html)。这几条是专题背景资料，未列入新帖统计。

专题可以单独分享。想扫一眼全部标题就点列表图标。打开标题可以找到原帖、同一专题的下一条和去小红书搜索的关键词。点击去原平台搜索后，对方会收到对应的搜索词。

站主可以查看[三平台采集工具和本机配置](connectors/)。读者不用安装这些工具。

## 只想看这两个人

首页点「双人选集」。想看同一件事的几条原帖，叠加「一题多帖」。两支单人剪辑放在一起不算双人选集。已整理的话题由编辑挑选，新话题根据分类和明确的双人描述初筛，可能漏选。看不同剪辑不等于有多个独立信源。

- 首页小报栏可打开[日报](https://ppdbxdawj.github.io/chunzhi/reports/?report=day)、[周报](https://ppdbxdawj.github.io/chunzhi/reports/?report=week)、[月报](https://ppdbxdawj.github.io/chunzhi/reports/?report=month)。分别先讲最多 3、5、7 个双人话题。每条可以直接点原帖，点介绍能看完整上下文。复制摘要可分享给朋友，复制链接会保留刊期。
- 按各条原帖的北京时间归期，周一开始。先筛时间，再按话题合并多条原帖。旧帖补录后会出现在原日期。图册和活动按各自的日期另列，赛果折叠。「近 24 小时」随打开时间滚动，只计算带具体时间的帖子。
- [早间日报](https://ppdbxdawj.github.io/chunzhi/agent/?mode=day)和[周一周报](https://ppdbxdawj.github.io/chunzhi/agent/?mode=week)可复制指令给自己的助手，默认北京时间早上九点回顾昨天或上周。需由助手确认定时成功。网站不会自动开启提醒。
- 「接着看」从第一次加载或上次点「记到这里」算起，区分新增、补充、旧帖和撤回。已读按版本判断，收藏按话题保存。点开过的原帖单独做记号。浏览器之间可以导出和导入已读及收藏。
- 「我的」可切换字号和夜间阅读。分享图片在浏览器里生成，扫码回到这条话题。二维码算法与许可见 [qr.js](qr.js)。
- 面向助手的 [llms.txt](llms.txt) 和 [OpenAPI 描述](openapi.json) 都可直接读取。接口提供公开静态文件，筛选在客户端完成。RSS 保留最近 40 个话题，完整增量与撤回请读取 JSON。读者可在自己的助手中取消提醒，或从阅读器移除 RSS。

## 如何订阅一整期

| 入口 | 收录范围 |
| --- | --- |
| [原帖 RSS](https://ppdbxdawj.github.io/chunzhi/news/rss.xml) | 最近 40 个话题 |
| [日报](https://ppdbxdawj.github.io/chunzhi/news/daily.xml) | 最多 30 个有原帖的完整自然日 |
| [周报](https://ppdbxdawj.github.io/chunzhi/news/weekly.xml) | 最近 12 个有内容的完整周 |
| [月报](https://ppdbxdawj.github.io/chunzhi/news/monthly.xml) | 最近 12 个有内容的完整月 |

按北京时间计算，RSS 收录有原帖的刊期，活动和图册另在站内小报中列出。只需把地址交给阅读器。回补原帖会更新历史刊期，刊期的 GUID 不变。阅读器的拉取时机和提醒方式各自独立。

- [自托管通知说明](NOTIFY.md)包括微信推送加、抖音群聊小助手、企业微信群机器人、飞书、Telegram 和自定义 Webhook。默认预览，连接器只运行在你自己的环境。公共站不会代管密钥。
- [订阅页](https://ppdbxdawj.github.io/chunzhi/agent/)可下载自用阅读指南，有 18 个本机 MCP 工具，支持 CLI。静态站本身只提供 HTTPS 只读文件。
- [收录与维护](EDITOR.md)列出刊物生成、原帖时间、来源与勘误规则。

## 运行与测试

需要 Node.js 20 或更高版本，无 npm 运行依赖。克隆仓库后在仓库根目录用 `python3 -m http.server 8080` 预览，打开 http://127.0.0.1:8080/ 。直接双击 HTML 会受到浏览器的本地文件限制。以下示例在 news 目录执行。

~~~sh
npm test
node agent.mjs --recent --hours 48 --json
node agent.mjs --moments --q 兔稚 --order earliest
node agent.mjs --weibo --who both
node agent.mjs --weibo --date 2026-12-11 --q 庆波 --json
node agent.mjs --report week --pair
node agent.mjs --report 24h --multi --json
node agent.mjs --status
node agent.mjs --id positions
node agent.mjs --collections
node agent.mjs --today
node agent.mjs --platform 豆瓣 --limit 3 --json
node agent.mjs --category 新糖 --pick
node agent.mjs --ask "彩排站位"
node agent.mjs --file feed.json --ask "公主抱"
node agent.mjs --mcp
~~~

端到端回归脚本单独运行。Linux 环境可用 npm install --no-save --package-lock=false playwright @sparticuz/chromium 安装测试工具，再用 npm run qa 测刷新、回访、数据容错和送达。海报测试用 npm run test:poster，另需 Python、Pillow、libzbar 和中文字体。测试数据和浏览器存储在本机临时目录。

默认读取 Pages 的公开 JSON，失败时尝试同仓库 main 的原始文件。传入 `--file feed.json` 时只读本地。两处均无法访问会返回失败，不能当作今天没有内容。超过 2 小时未核对会提示。MCP 使用 stdio 与 JSON-RPC，客户端配置见[接入页](https://ppdbxdawj.github.io/chunzhi/agent/)。

| 工具 | 用途 |
| --- | --- |
| chunzhi_weibo | 查微博热搜。默认近 48 小时，按北京时间传 date。who 可选 all、both、bai、qing，q 搜词。默认隐藏赛况。 |
| chunzhi_moments | 按 id 或 q 找名场面及其原帖。order 可选 story、earliest、latest，只返回可解析的步骤。 |
| chunzhi_recent | 取站内双人选读，hours 可用 48、168，最多 10 条。 |
| chunzhi_status | 最近核对、来源状态、原帖及修订时间。 |
| chunzhi_item | 按 id 或站内分享链接找完整条目和撤回。 |
| chunzhi_collections | 取四个专题的阅读顺序和链接。 |
| chunzhi_report | 按 day、week、month 或 24h 汇总，先筛原帖，后统计和分页。highlights 返回全体命中里的双人精选和本期链接。 |
| chunzhi_digest | 可传 q、platform、category、pair、multi、pick、book、period、date、from、to、after、offset、limit。date 匹配原帖日期，after 是站内最近一次修订时间的严格下界。 |
| chunzhi_ask | 传 question，匹配已收录的话题，最多返回五条。不能解析需要登录的短链接。 |
| chunzhi_updates | 传 seen 对象，如 `{"positions":1}`，获得未送达条目、更正及已读条目的撤回。首次传空对象会从全部历史开始，指定 limit 时需处理剩余批次。支持 pair、multi、category 等筛选。 |
| chunzhi_calendar | 按人、时间、类型和阶段查公开日程。默认隐藏赛果，想看时传 `spoilers: true`。 |
| chunzhi_archive | 查资料库，支持按话题编号 `topic`、关键词和类别筛选。 |
| chunzhi_sources | 用 q 查选手、陪看合集和豆列的更新位置、检查状态和原始入口。 |
| chunzhi_watch | 传关注串 `watch`（`e:/a:/g:`）和已送达的版本表 `seen`，返回待提醒的后续。歌单关注（`m:`）请改用 `chunzhi_music_updates`。 |
| chunzhi_evening | 今晚三分钟全站汇总，融合赛历、节目正片、双人糖精选、微博热搜峰值、大博主追更与听歌记实质曲序变动；默认折叠赛果。 |
| chunzhi_alerts | 重大节点即时雷达（赛场突破、正片与双人糖井喷、大博主与出圈二创、同队/合体官宣与 `music-diff:<snapshotId>` 歌单实质变动）；按确定性 `id` 防重。 |
| chunzhi_music | 查纯稚听歌记：默认返回最新歌单轨迹与解读；可按 `snapshot`（或 `?snapshot=` 直链）查某一期轨迹、按 `note`（或 `?note=` 直链）查单曲解读，支持 `who`、`group`、`q`、日期筛选及 `includeNotes: false`。 |
| chunzhi_music_updates | 查纯稚听歌记增量变动（对应 `m:bai:any`、`m:qing:any`、`m:both:any`）。客观快照（`s:<snapshotId>`）与新增/修订解读（`n:<noteKey>`）分开返回；首次省略或传空 `seen` 仅建立基线不刷历史，同秒双人更新不漏，送达后才合并 `batchVersions`。 |

### 听歌记直链与 CLI / MCP 用法

公开直链统一落在 `/music/` 下：`https://ppdbxdawj.github.io/chunzhi/music/?snapshot=<encodeURIComponent(snapshot.id)>`（定位某一期轨迹）与 `https://ppdbxdawj.github.io/chunzhi/music/?note=<encodeURIComponent(note.key)>`（打开单曲解读），并兼容历史 `#playlist/...`、`#journal/...` 锚点。以下命令在 `news/` 目录运行，默认读公开站，离线或本地验证可加 `--file feed.json`（或 `--file music-index.json`）：

~~~sh
node agent.mjs --file feed.json --music --json
node agent.mjs --file feed.json --music --snapshot "qingzhi:2026-12-18T01:11:38" --json
node agent.mjs --file feed.json --music --note spring --json
node agent.mjs --file feed.json --music --view snapshots --who bai --no-notes --json
node agent.mjs --file feed.json --music-updates --who both --state "$HOME/.chunzhi-music-seen.json" --json
# 首次运行返回 baseline: true（不刷历史）；确认基线后再开始增量追踪：
node agent.mjs --file feed.json --music-updates --who both --state "$HOME/.chunzhi-music-seen.json" --ack baseline
# 后续按实际送达结果确认（支持 s:<snapshotId>@1 与 n:<noteKey>@<rev>）：
node agent.mjs --file feed.json --music-updates --who both --state "$HOME/.chunzhi-music-seen.json" --ack "s:2026-12-19T14:00:00@1,n:spring@2"
~~~

### 先看赛程，晚点再补结果

以下命令在 news 目录中运行。默认读取网站。离线时追加 `--file feed.json`，程序从同一目录读取需要的 events.json、archive.json、moments.json、sources.json，不会请求网络。日历和资料库的核对时间独立于小报。

~~~sh
node agent.mjs --calendar --kind 比赛 --who bai --period week
node agent.mjs --calendar --kind 活动 --from 2026-12-01 --to 2026-12-31
node agent.mjs --calendar --stage result --spoilers --json
node agent.mjs --archive --kind 采访
node agent.mjs --archive --topic positions
node agent.mjs --watch "g:deal:any,g:gala:any" --state "$HOME/.chunzhi-watch.json" --limit 5 --json
~~~

- `who` 用 bai 查白小纯，用 qing 查青稚，两者都会带上双人条目。both 只看双人，league 只看联赛。用 `--id` 精确找单条。日历 `kind` 可选比赛、活动、商务，资料库可选视频、图册、时间线、采访、联创、看赛指南。
- `date`、`from`、`to` 用 YYYY-MM-DD。也可传 `period` 为 day、week 或 month。按北京时间匹配，跨日活动含结束当天。只标有月份的资料在整月查询中可见，日期不详的资料不会混入某一天。按收录或修订时间查询用 `after`。
- `e:事件编号:any` 蹲这条日程的每个新版本。把 any 换成 lineup、result、interview、video、photo、show、announce、live 或 change 可以只看指定阶段。`a:资料编号:any` 蹲资料更新。`g:deal:any` 只看双人商务，`g:gala:any` 看标题或地点带“跨年”的活动。用英文逗号连接，命中多项的同一条只提醒一次。
- 关注串和版本表保存在自己设备或助手里。每组关注单独使用状态文件，与小报已读文件分开。首次查询会含已有资料。每次只在送达后合并本批 `batchVersions`。命令行重用相同的 `--watch` 和 `--state`，去掉 `--limit`，加 `--ack "e:事件编号@版本,a:资料编号@版本"`，把示例替换为刚送达的实际编号和版本号。只送达一条就只确认一条。失败时原样重试。更换关注条件时请另用新文件。
- [订阅公开日历](calendar.ics) 时，在日历应用中添加订阅网址。只含标明确认并允许导出的场次，时间未定的场次按全天显示。刷新频率取决于日历应用，下载导入一次不会自动刷新。单独运行 CLI 或 MCP 不会创建定时任务。

发布者在更新源文件后运行以下命令。先校验，再生成并替换日历文件。浏览器和 Agent 共用 channels.js，命令行入口为 channels.mjs。请使用稳定的 id，时间变化或更正时提高 rev，已确认的订阅条目用 `export: true`。日历使用固定 UID，版本对应 SEQUENCE，结束日期按 iCalendar 的不含终点规则转换。

~~~sh
npm run check:channels && node channels.mjs ical events.json > calendar.tmp && mv calendar.tmp calendar.ics
~~~

### 示例订阅

让一个具备通知、定时和存储能力的宿主按用户选择的频率运行。首次为旧条目建立基线，后续根据偏好过滤，只在实际交付后确认对应 id 和 rev。按人、按订阅分开保存状态，串行确认。不要把用户状态放进公开目录。

~~~sh
node agent.mjs --state "$HOME/.chunzhi-seen.json" --json
# 下行仅是示例。用上一步实际送达的 id@rev 替换。
node agent.mjs --state "$HOME/.chunzhi-seen.json" --ack positions@1
~~~

## 来源和更新

本站按小时计划检索公开内容。网页在前台时约每五分钟读取快照，查看弹窗期间可延后。时间看「来源与时间」的实际记录。每轮即使没收进新帖也会尝试留下检查记录。站点和助手共读一份 `feed.json`。公开索引发现、内容取舍及同题判断由站外的联网编辑 Agent 承担。仓库提供清洗、校验、增量发布、阅读和接入程序。单独克隆不会获得搜索服务、后台定时任务或平台账号。可用自己的联网助手按[编辑步骤](EDITOR.md)运行，或使用获准的元数据输入。

- `schema` 当前为 1。`checked` 指本轮核对，`sources` 表示每个来源本轮情况。部分受限时保留此前已发布条目。任何一次搜索都只覆盖可访问的部分。
- `items[].id` 代表话题，`rev` 随实质更新增加。`updated` 为站内收录或修订时间。`links[].at` 为原帖发布或编辑时间，`basis` 区分索引、原帖和编辑。不把其中任何一个时间推断为实际事件日期。
- 最新链接时间倒序，同题多来源只显示一次。`pick` 是编辑精选标记，和热度无关。合并时保留有独立看点的来源。`removed` 仅保留撤回编号、版本和时间。已公开的 Git 历史不会因移除当前稿件自动消失。
- GitHub Pages 发布的是静态文件。外链受原平台登录与访问政策影响。页面不接入第三方统计。阅读记录不会跨设备同步。

### 发布前检查

~~~sh
node collector.mjs extract /tmp/public-search.json > /tmp/links.json
node collector.mjs edition /tmp/edited-batch.json feed.json checks.json /tmp/chunzhi-edition scheduled
node collector.mjs check /tmp/chunzhi-edition/feed.json > /dev/null
~~~

第一步接收宿主公开搜索结果字符串数组，提取有时间的原帖元数据，不会自动选稿。第二步接收本轮状态和编辑选中的增量话题。格式见 EDITOR.md。仅当所有校验通过，且远端原文件仍是读取时的版本，才替换公开文件。失败时保留上次成功发布的内容。

本项目为粉丝独立整理，所有观点仅供交流，不代表任何当事人。请在原平台支持作者。若有错误或需要撤下，欢迎通过 [Issues](https://github.com/ppdbxdawj/chunzhi/issues) 提供公开话题编号，勿附隐私信息。

## 维护公开日历和补片

详见 [编辑说明](EDITOR.md)。运行 `node update-channels.mjs batch.json out` 生成经过校验的更新。网页、MCP 和命令行共用 channels.js 的校验、筛选及日历生成逻辑。日历按单一事件编号修订，阶段关注只匹配当前发布的进展。站内提醒需回访网页，系统日历更新和个人助手通知由宿主处理。外部投稿在 GitHub 上需登录确认，不想登录也可以只复制求助文本。

使用 Node 20 以上版本执行 `npm test`。安装 Playwright 与 @sparticuz/chromium 后还可运行 `node qa.cjs` 和 `node full-v2.cjs https://ppdbxdawj.github.io/chunzhi/news/ V X`。后者使用初版日历与补片中的具体记录做回归，发布新赛历后请按读者日期和样例更新预期。

封面为主题插画，取材于 1 号与 8 号球衣、兔子和刺猬的意象。站内壁纸缩略图来自本项目既有作品，另见 [壁纸页](../skins/)。图片不是选手的现场记录。

## 追更

[追更](https://ppdbxdawj.github.io/chunzhi/sources/)里可以直接看作者、节目和豆列，选一两家长期跟。清单存于当前浏览器，跟站内话题、活动的关注分开保存。要在其他设备上用，可以从「已追」复制清单给自己的助手。阅读备份包括已追的作者和栏目。导入时按编号合并，保留较新的已读版本。

- 用 `node agent.mjs --sources --q 陪看 --json` 查看三份陪看合集和可读稿件。用 `--q 本人` 查两位选手。MCP 工具名为 `chunzhi_sources`。
- 读 [sources.json](sources.json) 时，先按 `id` 记住 `rev`。以后只有目录变化才涨版本。时间 `attempt` 记录检查，`success` 是最后成功，`mark.key` 的含义由平台决定。看到 `misses` 非零，先提示用户页面受限，再给最后一次成功的结果。
- 同一作者既可能发新作品，也可能调整旧合集。B 站目录按稿件数量和分段文本指纹对照，豆列按收藏列表的更新时间、首帖和条数，节目按更新日期。微博只记录最新公开帖的时间与编号。只有原作本身有新内容，才值得发提醒。
- 来源读取由支持公开网页检索的定时助手执行。开源仓库单独部署只会展示已保存的快照。配置和验收见 [编辑说明](EDITOR.md)。

## 网页打包

根目录 `index.html` 是首页，也是主站各栏目的共享模板；全站对外页面统一使用正式站点入口 `https://ppdbxdawj.github.io/chunzhi/...`，`routes.js` 定义固定入口、旧地址单跳映射与站内链接解析。`build-pages.mjs` 生成主站栏目目录的 `index.html`、旧入口跳转页（含无 JS 安全兜底）和站点地图；单独维护的专题页（如 `../sources/index.html`）直接改对应目录。`news/` 下的长期数据/订阅文件（JSON、RSS、ICS、静态资源）和根目录自动派生兼容层 `edition.json` 保持原址，既有 RSS GUID 与 iCal UID 永久锁定不漂移。旧歌单锚点仅在首次打开时用于定位，不再生成新锚点。

听歌记前端已完全收口至 Schema v2，不再读取根 `edition.json`：`news/music-index.json` 存放歌单元数据、核对历史 `checks[]`、按时间倒序的不可变快照 `snapshots[]`（含结构化 `diff`）与策展配置 `curations`；`news/music-notes.json` 统一存放全部单曲解读（每篇 `key` 全站唯一，修订自增 `rev`，不扰动轨迹顺序）；`news/music-snapshots/<YYYY-MM>.json` 按月归档全量曲目冷档；根目录 `edition.json` 由 `music-cli.mjs derive-compat` / `npm run derive:data` 自动派生保留给旧外部消费者。巡检、离线录入、增改解读与校验统一使用零依赖 `node music-cli.mjs <fetch|ingest|note|validate|derive-compat>`，当前目录边界、版本发布和数据恢复见[运行说明](../docs/operations.md)。

UI 构建与数据派生职责严格分离：改网页源文件后在 `news/` 目录运行 `npm run build`（绝不修改任何业务数据）；更新公开真源数据后通过确定性命令 `npm run derive:data`（只读核对可用 `npm run check:derived`）派生 `rss.xml`、`daily/weekly/monthly.xml`、`music.xml`、`issues.json`、`calendar.ics` 与根 `edition.json`；不要手改 `front.js`、`front.css`、`music-view.js`、`source-view.js`、`extras-view.js` 或生成的 HTML。首页冷启动仅加载 `music/latest.json`（旧部署缺摘要时回退 `music-index.json`）；搜索和单篇阅读按需加载零 React 依赖的 `music-data.js` 与 `music-notes.json`，仅打开 `/music/` 时才加载 `music-view.js` 与 React，查看历史整份曲目表时按需拉取单版快照，旧月档为兼容回退。

换插画时保留 `summer.webp`（原画弹窗）、`listening-coast.webp`（听歌记背影原画弹窗）和 `postcards.webp`（分享图绘制）。网页预览由原图另存：海边的 `summer-frame`、`summer-preview`、`summer-cover` 分别等比缩到 432、648、1080 像素宽；听歌记头图的 `listening-coast-sm`、`listening-coast-preview` 分别等比缩到 780、1200 像素宽；片单把四格按从左到右、从上到下裁成 `postcard-0.webp` 至 `postcard-3.webp`，每格 768 × 512，选择器用整图缩到 576 × 384 的 `postcards-preview.webp`。普通构建不会重压图片。

```sh
npm ci
npm run build
npm run check:derived
npm run verify
node qa.cjs
node routes-qa.cjs
```

本地预览从仓库根目录启动静态服务器。浏览器回归依赖 Playwright；已有本机 Chrome 与 `playwright-core` 时可设置 `CZ_QA_CHROME`。`routes-qa.cjs` 在 `/chunzhi/` 子路径验证新旧地址、听歌记和浏览器后退。运行命令行和 MCP 不需要安装构建依赖。构建命令不会修改任何订阅数据或下载内容。

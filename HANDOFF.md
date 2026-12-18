# 《春至》项目完整交接手册（GPT / 新维护者接手指南）

> **交接日期**：2026-12-18
> **仓库地址**：`https://github.com/ppdbxdawj/chunzhi.git`（GitHub Pages 线上地址：`https://ppdbxdawj.github.io/chunzhi/`）
> **基线说明**：基于 `origin/main` 数据快照 `506d012` 合入 2026-12-18 全站性能优化、听歌记背影玻璃头图与治理文档并发布上线。
> **规范配套**：日常开发红线已固化至根目录 [`AGENTS.md`](AGENTS.md)、[`news/AGENTS.md`](news/AGENTS.md) 与 [`.cursor/rules/`](.cursor/rules/)；本文档承接完整架构、2026-12-18 改动台账、素材规格、QA Runbook 与接手后注意事项。

---

## 1. 接手必看：当前发布状态与三大前置提醒

### 1.1 2026-12-18 随本次交接同步发布的三大块升级

本版本已在最新公开数据基线（`506d012`）之上完成全量构建、测试与 GitHub Pages 上线，涵盖以下三块工作：

1. **战役一：全站性能优化与资源分层**（图片按展示尺寸派生、非首页冷启动零多余解码与列表构建、`music-data.js` 与 React 界面层彻底拆分、`edition.json` 并发请求合并、名场面倒排索引、检索字段 `WeakMap` 缓存、独立页并行加载 `site-config.json`）。
2. **战役二：找回并融入「海边背影共听」原画头图**（从历史提交 `c7433a5` 无损还原 `2172 × 724` 原画 `news/listening-coast.webp`，作为 `/music/` 顶部 `.musicHero` 冰透玻璃头图，支持点开原画弹窗与放大聚焦共戴有线耳机细节，首页 0 字节新增）。
3. **治理与交接文档固化**：根目录 `AGENTS.md`、`HANDOFF.md`、`news/AGENTS.md`、`.cursor/rules/chunzhi-wish.mdc`、`.cursor/rules/chunzhi-engineering-gates.mdc` 及关联文档路径勘误。

> **后续开发铁律**：后续任何新改动仍严格执行显式发布闸门——**未经站主明确授权，禁止执行 `git commit`、`git push` 或部署动作**，本地改完后先跑通第 7 节全量门禁再向站主汇报。

### 1.2 仓库独立性与稀疏检出（Sparse Checkout）

- 本仓库是独立 Git 仓库，与本机可能同时打开的其他项目/Monorepo **完全隔离**，切勿跨仓库误改。
- 当前本地克隆启用了 `--filter=blob:none` 与 `git sparse-checkout`：**`skins/`（壁纸皮肤页）与 `pets/`（互动桌宠页）存在于 `HEAD` 远端主分支，但未在本地工作树检出**。
  - 看到根目录没有 `skins/` 和 `pets/` 属于正常现象，**切勿误认为被删除**，也不要从 `sitemap.xml` 或 `README.md` 里删掉它们的链接。
  - 如后续任务确实需要修改它们，先执行 `git sparse-checkout list` 确认，再按需 `git sparse-checkout add skins pets`。
- 仓库里还保留着一条历史特性分支 `feat/chunzhi-cloud-window`（远端仅 `origin/main`），是否清理需等站主决定。

### 1.3 本地预览与运行前置

- **运行环境**：Node.js ≥ 20（零运行时 npm 依赖，仅构建用 `esbuild@0.27.3`）、Python 3.11+（静态预览、`connectors/`、海报测试）、可选 `cwebp`（仅换插画派生预览图时使用）。
- **本地预览**（仓库根目录启动，不可双击 HTML 打开）：
  ```sh
  python3 -m http.server 8080
  # 浏览器访问 http://127.0.0.1:8080/ 与 http://127.0.0.1:8080/music/
  ```

---

## 2. 项目全貌与不可动摇的业务原则

**春至（Chunzhi）** 是由同担自制的公开资料整理与静态阅读站，围绕 PEL 和平精英职业选手 **白小纯**（湖南 TEC / 原苏州天霸 1 号，形象：白衣 1 号刺猬「纯仔」）与 **青稚**（苏州天霸 8 号，形象：戴圆黑框眼镜的青衣 8 号白兔「兔稚」）的赛场动态、综艺《后会友期》正片出处、歌单故事与同担二创做长期归档。

核心硬原则（同时受自动化测试锁死）：

1. **永久心愿红线**：**「但愿来年春至，同篇再写双星。」**
   - 写死在根目录 `index.html` 的 `h1#slogan`（位于 `#notices` 之外）、`about/index.html` 开篇信首句、以及生成的旧入口兜底页 `news/index.html`。
   - 永不随日程、跨年、换队或同队消息自动替换，受 `news/reader.test.mjs` 与 `news/qa.cjs` 双重断言锁死。
2. **双子星同队状态栏（`#teamStatus`）**：
   - 「双子星今天同队了吗？」与永久心愿彻底分离。默认「暂时还没（TEC · 天霸）」。
   - 只有当 `news/events.json` 录入 `who: "both"`、`relation: "同队"`、`date > "2025-01-13"` 且含公开 `refs`，或 `news/site-config.json` 配置带公开 `refs` 的 `teamReunion` 时，才会自动点亮为「同队了！」（综艺/运动会临时同队或无出处网传不得误判）。
3. **非官方、零登录、零追踪**：
   - 无后端登录、无第三方埋点，已读进度、收藏、追更名单和偏好设置全部保存在浏览器 `localStorage`（支持导出/导入 JSON 备份）。
   - 只收录公开可访问链接与独立撰写的指路文案，不搬运正文/评论/图片/视频，不绕过任何平台登录墙。
4. **北京时间与防剧透**：
   - 全站刊期、日历、歌单观察时间（`observedAt`）和微博热搜日期统一采用**北京时间（`+08:00`）**。
   - 比赛赛果（`score`、`expl` 及含赛果词条）在公开网页、RSS 与日历中默认折叠防剧透，仅在用户主动展开或显式传 `--spoilers` 时展示。

---

## 3. 整体架构、路由地图与构建流水线

### 3.1 静态多目录路由架构（GitHub Pages `/chunzhi/` 无 SPA Fallback）

所有页面均采用真实目录 `index.html`，通过 `<base href="./news/" />`（根目录）或 `<base href="../news/" />`（一级目录）和 `news/routes.js`（以 `import.meta.url` 反推 `siteBase`）实现根路径与 `/chunzhi/` 子路径双兼容。

| 路由目录 | 页面用途 | 维护方式 | 模块标识 |
| --- | --- | --- | --- |
| `/`（根 `index.html`） | 首页（纯稚新糖速递、云上摆件、心愿、双人精选、小报与听歌记入口） | **手工维护（主站共享模板）** | `home` |
| `calendar/` | 公开日历（比赛、活动、商务，支持单场 `.ics` 与全站订阅） | `news/build-pages.mjs` 自动生成 | `cal` |
| `archive/` | 补片资料库（节目、图册、时间线、采访、联创、看赛指南） | `news/build-pages.mjs` 自动生成 | `archive` |
| `following/` | 我蹲的（本地版本追踪与进展提示） | `news/build-pages.mjs` 自动生成 | `mine` |
| `music/` | **纯稚听歌记**（海边背影玻璃头图 + 歌单轨迹 + 64 篇解读） | `news/build-pages.mjs` 自动生成 | `music` |
| `moments/` | 名场面与原片分秒指路（自动展开对应 sheet） | `news/build-pages.mjs` 自动生成 | `moments` |
| `highlights/` | 近 48 小时（可放宽至 168h）双人速读 | `news/build-pages.mjs` 自动生成 | `hot` |
| `reports/` | 春至小报（日/周/月报与今晚三分钟汇总） | `news/build-pages.mjs` 自动生成 | `issues` |
| `search/` | 全站搜索（话题、补片、日历、听歌记、原帖长链接反查） | `news/build-pages.mjs` 自动生成 | `ask` |
| `milestones/` | 纯稚大事记（静态正文 + `extras-view.js` 增量挂载） | **独立手工维护** | — |
| `watch/` | 领嗑员陪看合集（静态正文 + `extras-view.js` 增量挂载） | **独立手工维护** | — |
| `weibo/` | 微博热搜历史与近 48h 采样（`news/weibo.js`） | **独立手工维护** | — |
| `postcard/` | 同担片单浏览、编排器与带二维码小卡生成（`news/postcard.js`） | **独立手工维护** | — |
| `sources/` | 定点追更名单与目录变动状态（`news/source-view.js`） | **独立手工维护** | — |
| `about/` | 关于春至、开篇信、收录口径、隐私与反馈（`news/about.js`） | **独立手工维护** | — |
| `agent/`、`agent/push/` | Agent / CLI / MCP 接入指南与群推送配置页（`news/agent/copy.js`、`push.js`） | **独立手工维护** | — |
| `skins/`、`pets/` | 壁纸皮肤与互动桌宠（位于远端 `HEAD`，本地稀疏检出未展开） | 独立静态子站 | — |

**旧地址兼容跳转层**（均由 `news/build-pages.mjs` 自动生成，加载 `news/redirect.js`，不复制主站代码）：
- `news/index.html` → 根目录或按旧查询串映射到 `/calendar/`、`/archive/`、`/following/`、`/moments/`、`/highlights/`、`/reports/`、`/search/`
- `news/{milestones,watch,hot,postcard,sources,about}.html` 与 `news/agent/{index,push}.html` → 对应新目录路径
- 首页旧听歌记锚点（`#playlist/...`、`#journal/...` 等）自动由 `redirect.js` / `routes.js` 映射到 `music/#...` 后清理地址栏，不再生成新锚点。

### 3.2 构建流水线（`news/build.mjs` + `news/build-pages.mjs`）

在 `news/` 运行 `npm run build`（即 `node build.mjs`），使用 `esbuild` 依次生成：

| 源入口文件 | 输出产物（**严禁手改**） | External（运行时独立模块/资产） | 说明 |
| --- | --- | --- | --- |
| `news/app.js` | `news/front.js`（~203 KB） | `./poster.js`、`./music-view.js`、`./music-data.js` | 主站核心运行时，含 `redirect.js`、`studio.js`、`discover-view.js`、`listening.js`、`radar.js` 等 |
| `news/music.js` | `news/music-view.js`（~56 KB） | `./music-react.js`、`./playlist.js*`、`./music-data.js` | 听歌记界面层（仅 `/music/` 按需加载） |
| `news/source-page.js` | `news/source-view.js`（~22 KB） | — | 定点追更页运行时 |
| `news/extras-live.js` | `news/extras-view.js`（~18 KB） | — | 大事记与领嗑员零重部署增量挂载模块 |
| 8 份 CSS（`cloud-materials` + `style` + `reading` + `desk` + `comfort` + `coast` + `discovery` + `celadon`） | `news/front.css`（~114 KB） | `./postcard-0.webp`、`./window-sky.webp` | 主站聚合样式（**不含** `music.css`、`listening.css`、`postcard.css`、`sources.css`、`about.css`、`extras.css`） |
| 根目录 `index.html` + `news/routes.js` | 8 个模块目录 `*/index.html` + 9 个旧页跳转 HTML + 双份 `sitemap.xml` | — | `build-pages.mjs` 自动为非首页模块给隐藏 `#homePage` 补 `loading="lazy"`，为 `music/index.html` 注入 `modulepreload`（`music-view.js`、`music-react.js`）与 `preload`（`music.css`） |

> **关键不变量**：`npm run build` 必须是**幂等**的（连续构建两次不应产生额外 `git diff`），且绝不重压图片、不修改 `news/*.json`、`news/*.xml`、`news/calendar.ics` 或根 `edition.json`。

---

## 4. 核心子系统深潜

### 4.1 主站阅读器与频道中心

- **`news/app.js`**：主站调度中心（数据拉取、首页双人精选/全部/收藏列表、顶部搜索与 sheet 弹层、原画弹窗、已读分界线与备份导出导入、小报与今晚汇总展示）。
- **`news/studio.js`**：`/calendar/`、`/archive/`、`/following/` 三栏视图，负责赛历日轨、补片检索、本地关注（`follows`）及与首页切换的联动。
- **`news/discover-view.js`**：名场面（`moments.json`）索引、48h 双人速读（`highlights/`）、观看进度（`cz1.scenes`）及与话题/补片之间的双向跳转。
- **`news/core.js` / `news/home.js` / `news/period.js` / `news/channels.js` / `news/reader.js` / `news/collections.js`**：纯 ESM 业务逻辑层，浏览器与 Node CLI/MCP/Worker 100% 共享。
- **`news/radar.js`**：纯 ESM 的「今晚三分钟全站汇总（22:30 BJT）」与四类重大节点雷达（`official` 同队/双人官宣、`match` 赛场捷报、`show` 节目/双人糖井喷/双人热搜、`creator` 大博主追更/跨平台高热），网页与 GitHub Actions 推送共用同一份逻辑。

### 4.2 纯稚听歌记双轨架构（重点）

听歌记将**数据层**与**UI 层**彻底解耦：

1. **零 React 公共数据层（`news/music-data.js` + `news/playlist.js` + `news/qing-1218.js` + 根 `edition.json`）**：
   - `news/music-data.js`（65 KB）承载白小纯、青稚（含 12 月 15 日归档与 `qing-1218.js` 12 月 18 日六篇）及串门条目合计 64 篇解读，以及 `loadEdition()`、`musicEntries()` 等纯数据函数，**零 React 依赖**。
   - `news/playlist.js` 提供 `requestEdition()` 合并并发的 `edition.json` 请求（单次 in-flight Promise，失败后自动清除缓存允许立即重试，下一次访问重新核对最新版）。
   - `news/listening.js` 被打进 `front.js`：首页只拉 `edition.json` 展示最新轨迹预告；全站搜索和单篇解读弹层按需动态 `import('./music-data.js')`，**全程不加载 React 或 `music-view.js`**。
2. **按需 React + Shadow DOM 界面层（`news/music.js` → `news/music-view.js` + `news/music-react.js` + `news/music.css`）**：
   - 仅当用户进入 `/music/` 时，由 `mountListening()` 并行 `import('./music-view.js')` 与 `requestEdition()`。
   - 挂载在 `#musicPage` 的开放 Shadow DOM 内，内部独立加载 `music.css`（33 KB），并通过 `MutationObserver` 将根 `<html>` 的 `data-theme`（日/夜）和 `data-size`（常规/大字）同步到 `.music` 容器。
   - 顶部为 `<header class="musicHero">`：
     - `.heroScene`：左侧放置 `.musicTitle`（`<h1>纯稚听歌记</h1>`、`64 篇解读`、桌面副标题 `.heroLead`），右侧平滑融出双人海边背影图（`srcSet` 在 `listening-coast-sm.webp` 780w 与 `listening-coast-preview.webp` 1200w 之间自选），点击画面任意处或下方按钮均可打开原画弹窗。
     - `.heroDock`：左侧为「歌单轨迹 / 解读」切换 Tab，右侧为 `.artOpen`（「海边原画 ↗」，窄屏收起为「原画 ↗」）。
     - `dialog.artDialog`：仅在点击打开弹窗时加载无损 `2172 × 724` 的 `listening-coast.webp`；点击「放大看耳机细节 ＋」（`.artZoom`）将可滚动画布定位到横向 `0.72`、纵向 `0.48` 处，正对白衣 1 号、青衣 8 号背影及共戴的白色有线耳机。
   - **歌单数据新增规范**：新增歌单记录写入根 `edition.json` 的 `stories`，`key` 全站唯一，用 `who: "qing"` / `who: "bai"` 区分归属，同一次核对共享相同的 `observedAt`（北京时间精确到秒含 `+08:00`），仅改文案加 `change: "omit"` 不顶回轨迹顶部。

### 4.3 零重部署数据面与边缘层（`news/site-config.js` + `news/edge/`）

详见 [`news/docs/plans/2026-12-17-zero-deploy-data-plane.md`](news/docs/plans/2026-12-17-zero-deploy-data-plane.md) 与 [`news/edge/README.md`](news/edge/README.md)：

- **四类运营热配**集中于 `news/site-config.json`（由 `news/site-config.js` 强校验 Schema v1，防 ReDoS 与非法协议）：
  1. `search`（`aliases` / `extraTerms` / `copyWords`）与 `readerPaths`（注意：`safeOutletHref` 校验站内路径仍匹配 `*.html` 如 `milestones.html#...`，运行时会干净跳转到目录路由）；
  2. `collections`（四个补课书架热增删改）与 `teamReunion`（双子星同队官宣点亮开关）；
  3. `extraSources`（锁死 14 个核心源不可篡改，支持扩展合法白名单平台追更源）；
  4. `extraMilestones` / `extraWatch`（由 `news/extras-view.js` 渐进插入大事记与领嗑员页面）。
- **`news/data-client.js`**：统一浏览器与 CLI 读取入口，默认读同源 `./*.json`；若配置 `<meta name="chunzhi-data-base">` 或环境变量 `CHUNZHI_DATA_BASE`，优先读边缘层并自动同源兜底。
- **`news/edge/worker.mjs` + `news/publish-edge.mjs`**：Cloudflare Worker + R2 方案，带常量时间 Token 鉴权、边缘二次 Schema 校验、`If-Match` / 单调时间戳乐观锁、304 缓存与空桶自动回源 GitHub Pages。**当前代码与单测均已完备，Cloudflare 线上桶尚未开通（待站主决定）**。

### 4.4 订阅、CLI、13 个 MCP 工具与 GitHub Actions

- **CLI & MCP（`news/agent.mjs`）**：零依赖运行，支持 `node agent.mjs --mcp` 暴露 13 个 stdio JSON-RPC 工具（完整列表见 [`news/README.md`](news/README.md)）。
- **静态订阅产物**：`news/rss.xml`、`news/daily.xml`、`news/weekly.xml`、`news/monthly.xml`、`news/issues.json`、`news/calendar.ics`、`llms.txt`、`news/llms.txt`、`news/openapi.json`。
- **GitHub Actions**：
  - `.github/workflows/chunzhi-push.yml`：每日 09:17 BJT（`17 1 * * *` UTC）按 `vars.CHUNZHI_ROUTES` 发日报/周报，默认关闭。
  - `.github/workflows/chunzhi-radar.yml`：每小时（`12 * * * *`）刷新微博热搜并跑四类重大节点雷达 + 每晚 22:30 BJT（`30 14 * * *` UTC）发三分钟全站汇总，支持飞书机器人/自建应用、企微、抖音、推送加、Telegram、Webhook。
- **本机辅助采集器**：`news/connectors/collect.py`（纯本机只读选题候选，绝不自动入库或提交凭据）。

---

## 5. 2026-12-18 版本改动完整台账（合入 `main` 数据基线 `506d012` 之上）

### 5.1 战役一：全站性能优化与资源分层

| 优化项 | 关键文件 | 实现原理与验收效果 |
| --- | --- | --- |
| 图片按展示尺寸与画格派生 | `index.html`、`news/postcard.js`、`news/postcard.css`、`news/extras.css`、`news/celadon.css`、`news/discovery.css`、独立页 `*/index.html`、新增 10 张派生 WebP | 首页相框从 267 KB 原画降为 `summer-frame.webp`（18 KB）/ `summer-preview.webp`（43 KB）`srcset`；片单与专题背景改用单格 `postcard-0..3.webp`（98–141 KB）与选择器 `postcards-preview.webp`（77 KB）；完整原画只在弹窗或 Canvas 生成分享图时加载 |
| 非首页零首页图解码与延迟列表渲染 | `news/build-pages.mjs`、`news/app.js`、`news/studio.js` | 生成非首页模块页时移除 `cloud-pair.webp` preload、将隐藏 `#homePage` 内图片标为 `loading="lazy"`；`app.js` 新增 `listPending` / `listMarkup`，页面隐藏时不构建 `#list`，切回首页时按需渲染且跳过相同 HTML 的重复重写 |
| 听歌记数据层与 React 界面层彻底拆分 | 新增 `news/music-data.js`、`news/music-view.js`；修改 `news/build.mjs`、`news/music.js`、`news/listening.js` | 首页搜索与单篇解读只加载 65 KB 纯数据 `music-data.js`，不再拖入 `music-react.js`（202 KB）与 `music-view.js`（56 KB） |
| 合并并发 `edition.json` 请求与缓存 | `news/playlist.js`、`news/listening.js`、`news/music.js`、`news/routes.test.mjs` | 新增 `requestEdition()` 合并并发拉取，失败不锁死重试，后续刷新仍查 `no-cache` 最新版 |
| 名场面倒排索引 & 检索缓存 | `news/discover-view.js`、`news/studio.js`、`news/listening.js`、`news/app.js`、`news/postcard.js` | `discover-view.js` 建立 `appearances` Map 替代 O(N²) 遍历；`studio.js` 与 `listening.js` 用 `WeakMap` 缓存规范化检索字段；`app.js` 缓存当天/昨天日期与排序权重；`postcard.js` 用 `Set` 判定进度并过滤 `storage` 事件键 |
| 并行拉取配置与业务数据 | `news/source-page.js`、`news/agent/copy.js` | 用 `Promise.allSettled` 并行请求 `site-config.json` 与 `sources.json` / `feed.json`，消除串行等待 |

**实测资源体积对比（交付基线）**：
- 手机首页：约 **757 KB**（不加载任何听歌记 JS/CSS、原画 `summer.webp` 或 `listening-coast*.webp`）
- 桌面首页：约 **898 KB**
- 搜索与单篇听歌解读：仅追加 `music-data.js`（65 KB），零 React 开销
- `/music/` 首次加载：约 **1,032 KB**（含新恢复的背影预览图与原画弹窗代码，仍较优化前 1,427 KB 减少约 **28%**）

### 5.2 战役二：找回并融入「海边背影共听」原画头图

- **来源找回**：原图曾以 base64 CSS 变量 `--coast` 嵌在早期独立页（`c7433a5:index.html`），在 `6b5dd44` 融入主站重构时被简化移除。现已逐字节无损还原至 `news/listening-coast.webp`（`2172 × 724`，185,622 B），并用 `cwebp -q 85` 派生 `news/listening-coast-preview.webp`（`1200 × 400`，61,786 B）与 `news/listening-coast-sm.webp`（`780 × 260`，31,864 B）。
- **页面融入**：
  - `news/music.js` + `news/music.css`：将听歌记顶部升级为单列冰透玻璃外框 `.music` + `.musicHero`（`.heroScene` 右对齐海边背影图 + 左侧留白标题区 + `.heroDock` 底部标签栏与「海边原画 ↗」入口）。
  - **视觉与防溢出细节**：改用 `overflow: clip`，移动端 `.heroArt` 用 `inset: 0; object-fit: cover; object-position: 86% 50%`（`<=375px` 为 `84% 50%`）彻底消除负偏移溢出；日间与夜间分别调优 `mask-image` 与左侧柔雾渐变，避免中段过渡缝；适配 320px 窄屏与 `data-size="large"` 大字号。
  - **原画弹窗与放大**：`dialog.artDialog` 仅在打开时请求 `listening-coast.webp`；点击 `.artZoom`（「放大看耳机细节 ＋」）将 `.artScene` 滚动聚焦至 `(0.72, 0.48)` 正对两人背影与共戴的白色有线耳机。
- **回归锁死**：`news/routes-qa.cjs` 新增断言——首页不请求任何 `listening-coast*.webp`；直达 `/music/` 仅加载 `sm`/`preview` 预览档而不提前拉取原图；点击 `.artOpen` 打开弹窗加载原图、点击 `.artZoom` 切换放大并正常关闭。

### 5.3 本次发布涉及的文件索引

- **核心源码（18）**：`index.html`、`news/app.js`、`news/build.mjs`、`news/build-pages.mjs`、`news/discover-view.js`、`news/listening.js`、`news/music.js`、`news/music.css`、`news/music-data.js`（新增）、`news/playlist.js`、`news/postcard.js`、`news/postcard.css`、`news/source-page.js`、`news/agent/copy.js`、`news/studio.js`、`news/celadon.css`、`news/discovery.css`、`news/extras.css`
- **独立页小改动（7）**：`about/index.html`、`agent/index.html`、`milestones/index.html`、`postcard/index.html`、`sources/index.html`、`watch/index.html`、`weibo/index.html`
- **自动构建产物（12）**：`news/front.js`、`news/front.css`、`news/music-view.js`（新增）、`news/source-view.js`，以及 8 个模块目录 `*/index.html`（`archive`、`calendar`、`following`、`highlights`、`moments`、`music`、`reports`、`search`）
- **新增 WebP 资源（11）**：`news/listening-coast.webp`、`news/listening-coast-preview.webp`、`news/listening-coast-sm.webp`、`news/summer-frame.webp`、`news/summer-preview.webp`、`news/summer-cover.webp`、`news/postcard-0.webp`～`news/postcard-3.webp`、`news/postcards-preview.webp`
- **测试与文档**：`news/routes.test.mjs`、`news/routes-qa.cjs`、`news/README.md`、`AGENTS.md`（新增）、`HANDOFF.md`（新增）、`news/AGENTS.md`、`.cursor/rules/chunzhi-wish.mdc`、`.cursor/rules/chunzhi-engineering-gates.mdc`（新增）、`news/EDITOR.md`、`news/edge/README.md`

---

## 6. 视觉系统与图片资产派生规范

视觉最高基准见 [`news/documents/designs/soft-altitude.jpg`](news/documents/designs/soft-altitude.jpg) 与 [`news/documents/designs/soft-altitude_design_system.md`](news/documents/designs/soft-altitude_design_system.md)。

### 6.1 核心 WebP 资产台账（2026-12-18 实测）

| 文件路径 | 像素尺寸 | 体积 | 用途与加载时机 |
| --- | --- | --- | --- |
| `news/documents/designs/cloud-pair.webp` | 1280 × 720 | 79.5 KB | 首页主角云上摆件（仅首页 `preload`，非首页延迟加载） |
| `news/window-sky.webp` | 1890 × 1400 | 60.1 KB | 全站共用连续青白云海远景 |
| `news/summer.webp` | 2061 × 763 | 273.2 KB | 首页海边双人原画（**仅点开原画弹窗加载**） |
| `news/summer-frame.webp` | 432 × 160 | 18.0 KB | 首页右下银边相框小屏/常屏预览 |
| `news/summer-preview.webp` | 648 × 240 | 43.0 KB | 首页银边相框高分屏预览 |
| `news/summer-cover.webp` | 1080 × 400 | 69.9 KB | 宽幅场景预览 |
| `news/listening-coast.webp` | 2172 × 724 | 185.6 KB | 听歌记海边背影共听原画（**仅点开 `/music/` 原画弹窗加载**） |
| `news/listening-coast-preview.webp` | 1200 × 400 | 61.8 KB | 听歌记头图高分屏桌面预览 |
| `news/listening-coast-sm.webp` | 780 × 260 | 31.9 KB | 听歌记头图手机与常规桌面预览 |
| `news/postcards.webp` | 1536 × 1024 | 482.7 KB | 同担片单四格原画整图（**仅 Canvas 分享图绘制加载**） |
| `news/postcard-0.webp`～`postcard-3.webp` | 各 768 × 512 | 98–141 KB | 独立页背景与片单单格预览（从左到右、从上到下四等分） |
| `news/postcards-preview.webp` | 576 × 384 | 78.7 KB | 片单封面选择器缩略图 |

### 6.2 更换插画时的派生命令参考（`cwebp`）

普通 `npm run build` 不会重压图片；如需替换原画，保持原图无损并按以下尺寸派生预览：

```sh
# 海边相框预览（以 news/summer.webp 为源）
cwebp -q 85 -resize 432 0 news/summer.webp -o news/summer-frame.webp
cwebp -q 85 -resize 648 0 news/summer.webp -o news/summer-preview.webp
cwebp -q 85 -resize 1080 0 news/summer.webp -o news/summer-cover.webp

# 听歌记背影头图预览（以 news/listening-coast.webp 为源）
cwebp -q 85 -resize 780 0 news/listening-coast.webp -o news/listening-coast-sm.webp
cwebp -q 85 -resize 1200 0 news/listening-coast.webp -o news/listening-coast-preview.webp

# 片单四格与选择器预览（以 news/postcards.webp 1536x1024 为源）
cwebp -q 85 -crop 0 0 768 512 news/postcards.webp -o news/postcard-0.webp
cwebp -q 85 -crop 768 0 768 512 news/postcards.webp -o news/postcard-1.webp
cwebp -q 85 -crop 0 512 768 512 news/postcards.webp -o news/postcard-2.webp
cwebp -q 85 -crop 768 512 768 512 news/postcards.webp -o news/postcard-3.webp
cwebp -q 85 -resize 576 384 news/postcards.webp -o news/postcards-preview.webp
```

---

## 7. 测试、QA 与发布 Runbook

### 7.1 零依赖单测与数据校验（每次改动必跑）

在 `news/` 目录执行：

```sh
npm run build            # 连续跑两次并确认 git diff 无新增波动
npm test                 # 运行全部 16 个 *.test.mjs（2026-12-18 基线：138/138 通过）
npm run check:channels   # 校验 events.json 与 archive.json Schema 及约束
```

16 个单测套件：`test.mjs`、`agent.test.mjs`、`channels.test.mjs`、`edition.test.mjs`、`reader.test.mjs`（含永久心愿与同队状态锁）、`update-channels.test.mjs`、`sources.test.mjs`、`brief.test.mjs`、`discovery.test.mjs`、`issues.test.mjs`、`notify.test.mjs`、`weibo.test.mjs`、`site-config.test.mjs`、`edge.test.mjs`、`radar.test.mjs`、`routes.test.mjs`（含并发 `requestEdition` 与路由/歌单测试）。

### 7.2 全部 11 个 Playwright 浏览器 QA 脚本清单

| 脚本 | 启动方式（在 `news/` 执行） | 覆盖范围 |
| --- | --- | --- |
| **`qa.cjs`**（必跑） | `node qa.cjs`（自启随机端口本地服务） | 主站 77 项端到端回归（W/N/B 三组：心愿锁、首屏底栏、更新/续看/跨日/过期/重试/备份/收藏） |
| **`routes-qa.cjs`**（必跑） | `node routes-qa.cjs`（自启 `/chunzhi/` 前缀服务） | 全部模块入口冷启动、旧页重定向、资源隔离（首页无 React/无原画）、听歌记头图与原画放大弹窗、主题与后退 |
| `card-qa.cjs` | `node card-qa.cjs http://127.0.0.1:8080/` | 同担片单编排、短码还原、小卡下载、收藏进度与小报前情 |
| `source-qa.cjs` | `node source-qa.cjs http://127.0.0.1:8080/` | 定点追更名单、模拟目录变动与版本更新 |
| `weibo-qa.cjs` | `node weibo-qa.cjs http://127.0.0.1:8080/` | 微博热搜榜单、日期筛选、防剧透与本地缓存 |
| `push-qa.cjs` | `node push-qa.cjs http://127.0.0.1:8080/` | 群推送未绑定态与隔离邀请态 |
| `discovery-qa.cjs` | `node discovery-qa.cjs http://127.0.0.1:8080/news/` | 名场面、速读、延迟/断网/过期容错与条目关联 |
| `brief-qa.cjs` | `node brief-qa.cjs http://127.0.0.1:8080/news/` | 2026-12-16 历史刊期回放 |
| `reading-qa.cjs` | `node reading-qa.cjs http://127.0.0.1:8080/news/` | 阅读设置、字号与夜间态 |
| `full-v2.cjs` | `node full-v2.cjs http://127.0.0.1:8080/news/ V X` | 日历/补片/我蹲的深度交互（V 组 16 项 + X 组 8 项） |
| `postertest.cjs` | `npm run test:poster`（需 Python + Pillow + libzbar） | 话题海报与片单小卡生成及多缩比真实二维码扫描 |

**Playwright 环境配置说明**：
- **macOS 本机 Chrome（推荐，零下载 Chromium）**：安装 `playwright-core` 到独立临时或工具目录，设置 `NODE_PATH`（若未在当前目录安装）与 `CZ_QA_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`；目前 `qa.cjs`、`routes-qa.cjs`、`card-qa.cjs` 原生支持 `CZ_QA_CHROME`。
- **Linux / CI 环境**：在临时环境安装 `playwright` 与 `@sparticuz/chromium`（使用 `--no-save --package-lock=false`，切勿污染 `news/package.json` 或 `news/package-lock.json`）。

### 7.3 视觉改动必查清单（对照 `soft-altitude.jpg`）

涉及任何界面改动时，除通过上述 QA 外，还必须截取并人工/视觉核查以下 6 种视口与状态，并与 `news/documents/designs/soft-altitude.jpg` 并排复核：
1. `390 × 844` 手机日间
2. `1366 × 900`（或 ≥ 1280 宽）桌面日间
3. `320 × 568` 极窄屏（确认零横向滚动条、标题不截断）
4. 夜间模式（`data-theme="night"`，手机与桌面）
5. 大字号模式（`data-size="large"`，尤其 320px 窄屏不遮挡/重叠）
6. 无模糊降级（关闭 `backdrop-filter` / `prefers-reduced-transparency: reduce`，靠底色、1px 亮暗边与阴影维持层级）

### 7.4 站主批准后的发布流程

仅在站主**明确指示提交与部署**后执行：
1. 运行 `git status --short`、`git diff --check`，确认无临时文件、无意外改动 `package-lock.json`。
2. 在 `news/` 复跑 `npm run build`（验证无额外 diff）、`npm test`、`npm run check:channels`、`node qa.cjs`、`node routes-qa.cjs`。
3. 按逻辑分批或整批 `git add`（注意把第 5.3 节新增的 11 张 `.webp`、`news/music-data.js`、`news/music-view.js` 与治理文档一并纳入）→ `git commit` → `git push origin main`。
4. 等待 GitHub Pages 构建完成后，核查线上 `https://ppdbxdawj.github.io/chunzhi/` 与 `https://ppdbxdawj.github.io/chunzhi/music/` 实际返回状态、资源版本号与心愿正文。

---

## 8. 已知踩坑、待办事项与 GPT 开工 Checklist

### 8.1 踩坑警示

1. **Shadow DOM 样式隔离**：`/music/` 渲染在 `#musicPage` 的 Shadow DOM 内，全局 `front.css` 规则不会穿透进去；修改听歌记样式必须改 `news/music.css`，修改日夜/大字响应要注意 `music.css` 里基于 `.music[data-theme='night']` / `.music[data-size='large']` 的选择器。
2. **禁止在 `front.css` / `music.css` 用负偏移把大图推出容器**：曾导致水平溢出检测失败；统一使用 `overflow: clip` + `inset: 0; object-fit: cover; object-position` 控制画幅焦点。
3. **`site-config.js` 的站内链接白名单**：`safeOutletHref` 目前只允许 `./`、`?...` 以及 `(milestones|watch|hot|sources|postcard|about).html`，编辑 `readerPaths` 时沿用 `.html` 格式即可自动由 `redirect.js` 跳往目录路由，除非同步升级 `safeOutletHref` 及单测。
4. **`/chunzhi/` 子路径无 SPA fallback**：任何新加静态资源或路由绝对不能写 `/news/xxx` 这类根绝对路径，必须通过相对路径、`news/routes.js` 或 `new URL(..., import.meta.url)` 解析。
5. **不依赖 `/tmp` 脚本**：本机此前存在若干 `/tmp` 下的辅助测量/拼图脚本，它们不在仓库内且重启即失；所有长期门禁均以仓库内 `npm test` + `news/*-qa.cjs` 为准。

### 8.2 待站主拍板事项与后续可选优化线索

**待站主拍板**：
- [x] **2026-12-18 版本发布**：性能优化 + 听歌记背影头图 + 治理交接文档已合入 `origin/main` 并触发 GitHub Pages 部署。
- [ ] **边缘数据层上线**：决定是否按 `news/edge/README.md` 开通 Cloudflare Workers + R2（`chunzhi-data`）以启用零重部署小时级数据发布。
- [ ] **分支清理**：决定是否删除已合并的历史本地分支 `feat/chunzhi-cloud-window`。

**后续可选性能优化线索（前序只读调研已识别、尚未实施，供 GPT 按需排期）**：
- **独立页加载链路**：8 个独立页 CSS 首行 `@import cloud-materials.css` 存在串行发现，可改为 HTML 并列 `<link>`（保留同步 `comfort.js` 首绘前恢复日夜/大字）；`postcard.js` 与 `about.js` 可评估纳入 `build.mjs` 独立打包裁剪，并让 `about.js` 分批展示避免最慢 JSON 阻塞首屏统计。
- **微博热搜并发与刷新**：`news/weibo.js` `updateBoard()` 切日期时可取消过期在途请求、按现有 350ms 节流合并增量，减少每次响应全量 `joinSamples()` 与重建折叠详情。
- **听歌记 React 渲染与搜索索引**：`news/music.js` 可将解读时间线、`ReadingDays`、`Cover` 等拆为 `React.memo` 隔离弹窗输入引起的背景重渲染；按解读搜索、歌单行搜索、全站搜索**三套独立口径**分别缓存索引（不可强行合并规则，例如「24 春」在全站命中 4 篇、解读命中 5 篇）；并可缓存首日 97 行位置表与顺延对照计算。

### 8.3 给下一任 AI（GPT）的开局 Checklist

每次开启新会话接手本项目，建议按以下顺序用 1 分钟建立准确上下文：

1. 读根目录 [`AGENTS.md`](AGENTS.md)（红线与命令）与本文 [`HANDOFF.md`](HANDOFF.md) 第 1 节。
2. 执行 `git status --short --branch`、`git fetch origin` 与 `git log -n 5 --oneline` 核实基线（注意远端可能存在小时级自动采集数据提交）。
3. 若任务涉及任何视觉/布局/插画改动，先打开 [`news/documents/designs/soft-altitude.jpg`](news/documents/designs/soft-altitude.jpg) 并阅读 [`news/documents/designs/soft-altitude_design_system.md`](news/documents/designs/soft-altitude_design_system.md)。
4. 改完源码后在 `news/` 跑 `npm run build` + `npm test` + `npm run check:channels` + `node qa.cjs` + `node routes-qa.cjs`，视觉改动补做 6 态截图对照，**不经站主明确许可不执行 commit/push/deploy**。

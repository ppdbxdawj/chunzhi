# 《春至》`news/` 目录维护约定

> 全仓总纲与发布闸门见根目录 [`AGENTS.md`](../AGENTS.md)；完整架构与 GPT 交接手册见 [`HANDOFF.md`](../HANDOFF.md)。

## 不可自动更改的核心主题

**但愿来年春至，同篇再写双星。**

这是站主盼白小纯与青稚再做队友（同一页名单、同一篇故事里再写下双星）的永久心愿，不是消息或官宣。除非站主明确要求修改这句心愿，否则原文和标点永久保留。不要替换为年份、倒计时、当日看点或重聚结论。过了春天、跨年、换队、同队消息得到证实或被否认，都不改这句话。

- 根目录 [`index.html`](../index.html) 的 `h1#slogan` 直接写原句，放在 `#notices` 动态区域外，并保留 `max-width` 防止遮挡右侧云上摆件。可在逗号后断行，手机和桌面首屏都应完整可见，不依赖 JS、图片或数据加载。[`about/index.html`](../about/index.html) 的信与生成的旧入口跳转页 `news/index.html` 也保留这句原话。
- `homeLead()` 和 `updateTodayLead()` 仅负责心愿下方的动态导读。首页 `#teamStatus`（「双子星今天同队了吗？」）负责真实同队状态：当前未同队时显示「暂时还没」；日后若有俱乐部或 PEL 正式同队官宣，在 `events.json` 录入 `who: "both"`、`relation: "同队"`（带公开 `refs` 且 `date > "2025-01-13"`）或通过 `site-config.json` 配置有效 `teamReunion`，该小板块会自动点亮为「同队了！」，但首屏 `h1#slogan` 心愿仍保持原句不改。
- 涉及首页或「关于春至」时，构建后必须同时运行 `npm test`（`reader.test.mjs` 静态锁）、`node qa.cjs`（浏览器态锁）与 `node routes-qa.cjs`，确认更新、续看、跨日、过期和失败重试时心愿不变。另见[项目规则](../.cursor/rules/chunzhi-wish.mdc)。

## 改样式前必须参考

适用于 `news/` 及下属页面的布局、排版、配色、动效、图标、插画、夜间模式，以及 HTML、JS 模板、SVG、Canvas 分享图中的视觉改动。**即使只改一个组件也适用。**

1. 动手前必须打开 [Soft Altitude 原始参考图](documents/designs/soft-altitude.jpg)，并阅读 [《春至》青白云景视觉规范](documents/designs/soft-altitude_design_system.md)。图片缺失时先恢复原图，不得凭记忆换参考。
2. **构图、材质和光影以原图为准，整体配色以青白为准。** 这是本站的视觉基准，优先于旧的平面信笺、电竞斜体和页面各自的主题色。保留「春至」、白小纯 × 青稚、纯仔与兔稚的身份；不可将参考图作为线上背景或切出其中的品牌、商品、文案来拼页面。
3. 核心视觉资产不可互换主次或丢弃细节：
   - **首页云窗**（按[全站设计说明](docs/plans/2026-12-17-cloud-window-design.md)）：[纯仔（刺猬 1 号）和兔稚（圆黑框眼镜白兔 8 号）](documents/designs/cloud-pair.webp)是红线相连的云上立体摆件；[海边双人原画](summer.webp)保留在可点击的银边相框里，打开看完整原画。不能裁掉挂件、眼镜和红线。
   - **纯稚听歌记 `/music/`**：[海边背影共听原画](listening-coast.webp)（2172 × 724）作为 `/music/` 顶部 `.musicHero` 冰透玻璃头图（左侧留白排标题，右侧展现 1 号、8 号并肩共戴有线耳机背影），点击头图或「海边原画 ↗」弹出完整原画并支持放大看耳机细节；`../src/features/music/music.js` 运行在 Shadow DOM 内，样式改动直接改 `music.css`。
4. 交付前将改后截图与原图并排核对，说明改动对应原图的哪个细节。至少检查 390 × 844 和桌面，另查 320px、夜间、大字和无模糊降级。不能只凭构建通过或配色相近判定视觉通过。

## 实现边界与性能红线

- **只改源码并重建（UI 与数据派生分离）**：按 [网页打包](README.md#网页打包) 在 `news/` 执行 `npm run build`（绝不改写业务数据）；派生产物（`rss.xml`、`daily/weekly/monthly.xml`、`music.xml`、`issues.json`、`calendar.ics`、根 `edition.json`）统一走确定性命令 `npm run derive:data` / `npm run check:derived`，严守既有 RSS GUID、iCal UID 与历史刊期不漂移。**严禁直接编辑** `front.css`、`front.js`、`music-view.js`、`source-view.js`、`extras-view.js`，以及由 `build-pages.mjs` 生成的栏目目录 `*/index.html`、旧入口跳转页与 `sitemap.xml`。独立页和 Canvas 不随首页样式自动更新。
- **单站正式入口与性能隔离不可回退**：
  - 所有新页面分享、搜索、雷达、MCP 与通知统一生成 `siteUrl`（`https://ppdbxdawj.github.io/chunzhi/...`）正式地址，`/news/` 仅承载长期数据/订阅/静态资源与兼容跳转壳（无 JS 时保留手动入口且不加抢跑 `meta refresh`）。
  - 听歌记前端严格仅走 Schema v2（`music-index.json`、`music-notes.json`、月度冷档），不读取根 `edition.json`；首页冷启动只请求 `music/latest.json`（缺摘要时兼容旧 `music-index.json`），搜索和单篇解读按需加载零 React 依赖的 `music-data.js` 与解读数据，已关注歌单的「我蹲的」按需加载解读。严禁提前拉取 `music-view.js`、`music-react.js` 或 `playlist.js`。
  - 页面预览一律走派生图档（`summer-frame/preview/cover`、`listening-coast-sm/preview`、`postcard-0..3/postcards-preview`），原画仅在点击原画弹窗或绘制分享图时加载；首页绝不请求任何 `listening-coast*.webp`。
  - 非首页入口（`/calendar/`、`/archive/`、`/following/`、`/music/`）冷启动不预加载首页图、不构建隐藏 `#list` DOM；所有路由与静态资源路径必须兼容 `/chunzhi/` 项目子路径。
- **内容与发布边界**：保留搜索、双人精选、原帖出处、赛果折叠、北京时间、历史链接、片单短码、收藏和阅读进度。改视觉不改定时采集数据、订阅文件或依赖清单；日常运营增量优先走 `site-config.json` 与零重部署数据面。未经站主明确指令，不执行 `git commit`、`git push` 或线上部署。

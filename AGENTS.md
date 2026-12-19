# 《春至》仓库 AI 开发与维护总纲（AGENTS.md）

> 适用对象：在本仓库（`ppdbxdawj/chunzhi`）工作的全部 AI（GPT / Codex / Cursor / Claude 等）与维护者。
> 本文是**规则手册与硬红线**，不包含变更流水账；完整架构、2026-12-18 升级台账与接手 Runbook 见 [`HANDOFF.md`](HANDOFF.md)。

---

## 1. 不可自动更改的永久心愿

**但愿来年春至，同篇再写双星。**

这是站主盼白小纯（1 号，纯仔）与青稚（8 号，兔稚）再做队友的永久心愿，不是新闻、预测或官宣。**除非站主明确要求修改，原文与标点永久保留**；无论跨年、换队或同队消息证实/否认，均不得替换为年份、倒计时、当日看点或重聚结论。

- 根目录 `index.html` 的 `h1#slogan` 直接写出原句，必须位于 `#notices` 动态区域之外，保留 `max-width` 防止遮挡右侧云上摆件，手机与桌面首屏均不依赖 JS/图片即可完整读出。
- `about/index.html` 开篇信首句、生成的旧入口跳转兜底页 `news/index.html` 均保留原句。
- `news/home.js` 的 `homeLead()` 与 `updateTodayLead()` 只负责心愿下方的动态导读，禁止返回覆盖标题字段。
- 首页 `#teamStatus`（「双子星今天同队了吗？」）负责真实同队状态：未同队时显示「暂时还没」；仅在 `news/events.json` 存在带公开 `refs` 且 `date > "2025-01-13"` 的 `who: "both", relation: "同队"` 记录，或 `news/site-config.json` 配置有效 `teamReunion` 官宣时才自动点亮为「同队了！」，但首屏 `h1#slogan` 心愿不变。

---

## 2. 工作区边界与显式发布闸门

- **严禁未经授权的 Git / 部署操作**：除非站主明确指令，**禁止执行 `git commit`、`git push`、`git rebase`、强制重置或任何线上发布/部署动作**。所有改动默认停留在「本地源码更新 + 构建完成 + 回归测试通过」状态，交由站主确认。
- **独立仓库隔离**：本仓库独立于其他外部工作区；任何改动只落在当前仓库，不修改外部项目、不私自变更 `news/package-lock.json` 或无关数据快照。
- **稀疏检出提示**：本仓库主分支 `HEAD` 包含 `skins/` 与 `pets/`，本地若处于 `git sparse-checkout` 模式未检出这两个目录，**切勿误判为被删除**，也不要把缺失目录当报错处理；需要维护时先执行 `git sparse-checkout list` 核对。
- **编辑原则（非官方与合规）**：仅收录公开可访问的原帖链接与独立撰写的指路文案，不搬运原文/评论/音视频、不绕过登录墙、不引入第三方追踪或用户登录、不把私人密钥或 Cookie 写入仓库。赛果默认折叠防剧透，所有日期时间统一按**北京时间（`+08:00`）**处理。

---

## 3. 视觉基准与核心资产保护（改样式前必读）

适用于任何页面的布局、排版、配色、动效、图标、插画、夜间模式、SVG 与 Canvas 分享图（**哪怕只改一个组件**）：

1. **必须先看原图与规范**：打开 [`news/documents/designs/soft-altitude.jpg`](news/documents/designs/soft-altitude.jpg) 并阅读 [`news/documents/designs/soft-altitude_design_system.md`](news/documents/designs/soft-altitude_design_system.md)。以原图的云海纵深、银边透明厚壳、乳白阅读面、左上光源与主次层次为准，整体保持**青白配色**；严禁把参考图直接当作线上背景或裁切其中商品/文字。
2. **三大核心插画资产不可破坏或互换主次**：
   - **首页云窗**：[`news/documents/designs/cloud-pair.webp`](news/documents/designs/cloud-pair.webp)（红线相连的白衣 1 号刺猬纯仔与戴圆黑框眼镜的青衣 8 号白兔兔稚）为前景主角；[`news/summer.webp`](news/summer.webp) 留在右下可点击银边相框里，点开看完整原画与挂件细节，禁止裁掉耳朵、眼镜、球衣号或红线。
   - **听歌记 `/music/` 玻璃头图**：[`news/listening-coast.webp`](news/listening-coast.webp)（2172 × 724，海边背影共戴一副有线耳机听歌）作为 `/music/` 顶部 `.musicHero` 冰透玻璃头图（左侧留白排标题，右侧展现双人背影，日夜间过渡自然），点击头图或「海边原画 ↗」弹出完整原画弹窗并支持放大聚焦耳机细节。
   - **同担片单 `/postcard/`**：[`news/postcards.webp`](news/postcards.webp) 保留原画比例，展示与分享图扫码白底静区不可被光效覆盖。
3. **并排视觉验收**：交付前必须将改后截图与 `soft-altitude.jpg` 并排复核，明确说明改动对应原图细节；至少检查 **390 × 844 手机、1280+ 桌面、320px 窄屏、夜间模式、大字号（`data-size="large"`）和无模糊降级**，确保无横向溢出、无文字遮挡、点击区 ≥ 44px。

---

## 4. 源码、构建产物与路由硬边界

- **单向构建流，严禁手改产物**：改源码后在 `news/` 目录运行 `npm run build`（即 `node build.mjs`），并随源码保留生成结果。**禁止直接手工编辑以下自动生成文件**：
  - JS/CSS 产物：`news/front.js`、`news/front.css`、`news/music-view.js`、`news/source-view.js`、`news/extras-view.js`
  - 生成的主站栏目页：`calendar/index.html`、`archive/index.html`、`following/index.html`、`music/index.html`、`moments/index.html`、`highlights/index.html`、`reports/index.html`、`search/index.html`
  - 生成的旧页跳转页：`news/index.html`、`news/milestones.html`、`news/watch.html`、`news/hot.html`、`news/postcard.html`、`news/sources.html`、`news/about.html`、`news/agent/index.html`、`news/agent/push.html`
  - 生成的站点地图：`sitemap.xml`、`news/sitemap.xml`
- **模板与独立页划分（单站化与职责分离）**：
  - 全站统一唯一正式页面基址 `siteUrl`（`https://ppdbxdawj.github.io/chunzhi/`），主站共享模板是根目录 **`index.html`**，路由表与旧地址兼容映射唯一真源在 **`news/routes.js`**；新分享、搜索、导航、雷达、MCP、通知与订阅内页面链接一律输出正式页面地址，旧 `news/*.html` / `news/index.html` 仅保留自动生成的兼容跳转壳（无 JS 时保留说明与手动入口，不加抢跑 `meta refresh` 以免丢失深链）。
  - 独立维护目录页直接改对应文件：`about/index.html`、`agent/index.html`、`agent/push/index.html`、`milestones/index.html`、`postcard/index.html`、`sources/index.html`、`watch/index.html`、`weibo/index.html`。
  - 长期公开数据、订阅与静态资源基址 `dataBase`（`home`）保持在 `news/`（`news/*.json`、`news/*.xml`、`news/calendar.ics`、`news/llms.txt`、`news/openapi.json`、`news/og-cover.jpg` 等）及根目录自动派生兼容层 `edition.json`。既有 RSS `<guid>` 与 iCal `UID` 永久锁定不可漂移。
  - **UI 构建与数据派生严格分离**：`npm run build`（`node build.mjs`）只构建前端 bundle、页面与站点地图，绝不改写任何业务数据；派生产物（`rss.xml`、`daily/weekly/monthly.xml`、`music.xml`、`issues.json`、`calendar.ics`、`../edition.json`）统一走确定性命令 `npm run derive:data` / `npm run check:derived`（`news/derive-data.mjs`，锚定既有刊期与 `feed.checked`、不依赖本机时钟、写前校验 GUID/UID 与刊期不回退）。
  - **源码与发布包分离**：前端入口在 `src/web/`，栏目源码在 `src/features/`，采集在 `collectors/`，助手与投递在 `services/`。不能只检出 `news/` 运行这些程序。仓库根目录的 `npm run build` 先构建同一套页面，再按白名单输出 `dist/`。在 Pages 正式切换与验收前，保留根目录托管能力、原有公开路径及稀疏检出的 `skins/` 与 `pets/`；切换须单独授权，见 [运行说明](docs/operations.md)。
- **项目子路径兼容**：GitHub Pages 部署在 `/chunzhi/` 下且无 SPA fallback。所有页面内资源、接口与跳转必须通过 `<base>`、`news/routes.js` 或 `new URL(..., import.meta.url)` 解析，**禁止写死根绝对路径 `/news/...` 或 `/...`**。
- **听歌记 Shadow DOM 隔离**：`src/features/music/music.js` 挂载在 `#musicPage` 的开放 Shadow DOM 内，靠 `MutationObserver` 同步根节点 `data-theme` 与 `data-size`；改听歌记样式直接改 `news/music.css`（它不打包进 `front.css`）。

---

## 5. 性能与资源分层红线

以下约束已在 `news/routes-qa.cjs` 与构建配置中锁死，后续开发不得回退：

1. **听歌记数据与 UI 强隔离**：首页冷启动仅拉取 `news/music/latest.json`（旧部署缺摘要时才回退 `music-index.json`）；全站搜索、单篇解读弹窗只按需加载零 React 依赖的 `news/music-data.js` 与 `news/music-notes.json`；**仅打开 `/music/` 时才允许加载 `news/music-view.js`、`news/music-react.js` 与 `news/music.css`**，历史全量曲目表按版本懒加载，旧月档为兼容回退。首页冷启动绝不可请求 `playlist.js`、`music-core.js`、`music-data.js`、`music-view.js`、`music-react.js` 或 `music-notes.json`。
2. **图片按展示尺寸分档加载（普通构建不重压图片）**：
   - 首页相框与缩略图只加载派生预览档，**绝不把原画直接塞进首屏 `<img>`**：
     - 海边相框：原画 `summer.webp`（仅弹窗）← 派生 `summer-frame.webp`（432w）、`summer-preview.webp`（648w）、`summer-cover.webp`（1080w）
     - 听歌记头图：原画 `listening-coast.webp`（2172 × 724，仅弹窗）← 派生 `listening-coast-sm.webp`（780w）、`listening-coast-preview.webp`（1200w）；**首页绝不可请求任何 `listening-coast*.webp`**
     - 同担片单：整图 `postcards.webp`（仅分享图绘制）← 派生四格 `postcard-0.webp`～`postcard-3.webp`（各 768 × 512）与选择器 `postcards-preview.webp`（576 × 384）
3. **非首页冷启动零多余解码与渲染**：直达 `/calendar/`、`/archive/`、`/following/`、`/music/` 时，隐藏的 `#homePage` 必须保持 `loading="lazy"`、`fetchpriority="auto"`（不预加载 `cloud-pair.webp` / `summer*` / `glass-*`），且在切回首页前延迟构建 `#list` 文章 DOM（`#list article` 初始为 0）。
4. **请求合并与零重部署数据面**：
   - 听歌记前端严格仅走 Schema v2（`news/music-index.json`、`news/music-notes.json` 与按月冷档 `news/music-snapshots/<YYYY-MM>.json`），全部经 `news/playlist.js` 合并并发请求且失败不污染后续重试，前端绝不读取根目录 `edition.json`；歌单数据维护统一走 `node news/music-cli.mjs`，根目录 `edition.json` 仅作为自动派生外部兼容层（严禁手工篡改）；独立页并行拉取 `site-config.json` 与主数据。
   - 新增搜索同义词/新梗、调整主题书架、增补追更源、大事记/领嗑员增量或点亮 `teamReunion`，优先通过 **`news/site-config.json`**（配合 `news/edge/` 零重部署数据层）完成，不硬编码进前端源码。

---

## 6. 常用命令与交付前必跑验证门禁

本地预览（仓库根目录）：`python3 -m http.server 8080` → 访问 `http://127.0.0.1:8080/`。

以下代码命令均在 **`news/`** 目录执行（需要 Node.js ≥ 20）：

```sh
# 1. 重建前端产物与全部生成页（仅 UI/页面/跳转壳/sitemap，不改业务数据；验证两次构建幂等）
npm run build

# 2. 校验真源与派生产物（rss.xml / daily|weekly|monthly.xml / music.xml / issues.json / calendar.ics / edition.json）一致
npm run check:derived          # 需要同步写入时运行 npm run derive:data

# 3. 统一门禁：日历/补片校验 + 听歌记 Schema v2 校验 + 派生一致性检查 + 全部零依赖测试
npm run verify

# 4. 核心浏览器回归（主站 77 项 + 全路由/旧入口/资源隔离/听歌记原画弹窗）
# 已有本机 Chrome + playwright-core 时设置 CZ_QA_CHROME；Linux CI 可用 playwright + @sparticuz/chromium
CZ_QA_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node qa.cjs
CZ_QA_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node routes-qa.cjs
```

- 涉及片单小卡、追更、微博热搜、群推送、海报扫码或日历/补片深度交互时，加跑对应专项脚本：`card-qa.cjs`、`source-qa.cjs`、`weibo-qa.cjs`、`push-qa.cjs`、`discovery-qa.cjs`、`brief-qa.cjs`、`full-v2.cjs`、`postertest.cjs`。
- 禁止依赖 `/tmp` 下的临时脚本作为长期工作流；验证完成后执行 `git status --short` 与 `git diff --check` 确认无空白符错误或误入临时文件。

---

## 7. 深入文档索引

| 文档 | 内容与用途 |
| --- | --- |
| [`HANDOFF.md`](HANDOFF.md) | **完整项目交接手册（GPT 接手必读）**：架构全景、当前本地未提交改动台账、素材规格、QA Runbook 与已知踩坑 |
| [`news/AGENTS.md`](news/AGENTS.md) | `news/` 目录级维护约定（与本文保持一致） |
| [`.cursor/rules/`](.cursor/rules/) | Cursor 常驻护栏（`chunzhi-wish.mdc`、`chunzhi-engineering-gates.mdc`） |
| [`news/documents/designs/soft-altitude_design_system.md`](news/documents/designs/soft-altitude_design_system.md) | 青白云景视觉规范（附原图 `soft-altitude.jpg`） |
| [`news/README.md`](news/README.md) | 功能使用、CLI/MCP 工具、歌单录入与网页打包说明 |
| [`news/EDITOR.md`](news/EDITOR.md) | 公开索引编辑口径、固定来源巡检与刊期发布步骤 |
| [`news/NOTIFY.md`](news/NOTIFY.md) | 微信/抖音/飞书/企微/Telegram 定时群推送与密钥安全说明 |
| [`news/edge/README.md`](news/edge/README.md) | Cloudflare Workers + R2 零重部署数据面开通与四类热配速查 |
| [`news/connectors/README.md`](news/connectors/README.md) | 本机三平台（抖音/小红书/豆瓣）只读辅助采集工具说明 |
| [`news/docs/plans/`](news/docs/plans/) | 历史设计方案归档（云窗改版、模块路由、零重部署数据面） |

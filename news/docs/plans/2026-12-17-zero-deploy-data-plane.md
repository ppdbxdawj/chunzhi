# 零重部署数据面架构（Cloudflare Workers + R2 同域层 + 四模块全面 JSON 化）

> 日期：2026-12-17
> 决策基准：用户已拍板 `route_b_cloudflare`（Cloudflare Workers + R2 同域数据层）+ `externalize_all_4`（新梗词表 + 补课书架 + 追更源 + 大事记/领嗑员增量全部 JSON 化）

---

## 1. 设计目标与边界（Goals & Non-Goals）

### 核心目标（Goals）
1. **UI 层与数据层彻底解耦（UI Plane vs. Data Plane Separation）**：
   - **UI 层（低频，仅重大改版才部署）**：`*.html`、`front.js`、`source-view.js`、`extras-live.js`、`*.css`、`*.webp`、`*.svg`。`h1#slogan`（「但愿来年春至，同篇再写双星。」）静态锁死在 `news/index.html` 与 `news/about.html`。
   - **数据层（高频，小时级自动采集秒级生效，零构建、零重部署页面、零 Git 历史刷屏）**：
     - 结构化快照：`feed.json`、`checks.json`、`events.json`、`archive.json`、`moments.json`、`sources.json`、`issues.json`、`site-config.json`、`weibo-sample.json`
     - 订阅与日历：`rss.xml`、`daily.xml`、`weekly.xml`、`monthly.xml`、`calendar.ics`
2. **四处日常运营硬编码全面外置到 JSON（Zero-Rebuild Operations）**：
   - **模块 A · 新梗词表与搜索直达**：`core.js` 的 `aliases` 与口语 token、`collections.js` 的复制词 `words`、`app.js` 的 `readerPaths` 搜索直达全部支持由 `site-config.json` 动态扩展。
   - **模块 B · 补课书架与双人同队状态**：`collections.js` 四个主题书架（可改名、改导语、增删话题 `ids`、新增第五个书架）与 `home.js` 的 `teamReunion` 官宣覆盖全部接入 `site-config.json`。
   - **模块 C · 追更源动态注册表**：`sources.js` 与 `source-follow.js` 在严格锁死既有 14 个核心源不可篡改的前提下，支持通过 `site-config.json`（`extraSources`）及自描述 `sources.json` 动态新增微博/B站合集/豆列/芒果TV 源，无需重编 `source-view.js`。
   - **模块 D · 大事记与领嗑员增量节点**：`milestones.html` 与 `watch.html` 保留现有静态正文保障首屏免脚本直读与 SEO，同时挂载轻量模块 `extras-live.js` 读取 `site-config.json` 的 `extraMilestones` / `extraWatch`，按日期顺序动态插入新节点、顶部锚点与计数。
3. **平滑渐进迁移（Zero-Downtime Fallback）**：
   - 未绑定 Cloudflare 自定义域名、本地开发（`127.0.0.1:8080`）或离线测试（`qa.cjs` / `weibo-qa.cjs`）时，同源 `./*.json` 100% 原样工作；
   - 部署 Cloudflare Worker + R2 后，即使 R2 初始为空桶，Worker 读路径也会自动回源静态层（`ASSETS` 或 `UPSTREAM_ORIGIN`），零 404 切换。

---

## 2. 数据流与接口契约（Architecture & Contracts）

```
[每小时自动采集 / Agent]
        │
        ├─ 本地强校验: validate / validateChannel / assertScenes / validateSources / validateSiteConfig
        ├─ 携带 Bearer Secret + If-Match (ETag) / 单调时间戳防回退
        ▼
[Cloudflare Worker: news/edge/worker.mjs]
        ├─ PUT /_edge/publish/<name> 或 POST /_edge/publish (批量)
        │   1. 常量时间鉴权 env.CHUNZHI_PUBLISH_TOKEN (未配密钥默认 503 拒绝)
        │   2. 边缘二次 Schema 强校验（拦截坏格式、未来时间、撤稿残留、非法外链）
        │   3. 乐观并发控制：校验 If-Match 与 customMetadata.stamp 单调递增（防并发覆盖，冲突返 409/412）
        │   4. 写入 R2 (DATA_BUCKET) + 更新 ETag 与 Content-Type
        │
        └─ GET / HEAD /news/<data-or-feed-file>
            1. 优先命中 R2 (支持 If-None-Match -> 304, Cache-Control: public, max-age=60, stale-while-revalidate=300)
            2. R2 未命中时自动透明回源 ASSETS / UPSTREAM_ORIGIN (GitHub Pages)
            3. 其余静态 HTML/CSS/JS 走静态资源缓存，永不因小时级数据更新而重部署
```

---

## 3. 文件级变更清单（File Plan）

| 文件 | 变更性质 | 说明 |
| --- | --- | --- |
| `news/site-config.js` | 新增 | `site-config.json` Schema v1 校验器与运行时安全注入器（含防 ReDoS 字面量转义、域名白名单与时间戳单调保护） |
| `news/site-config.json` | 新增 | 运营热配种子文件（承载 4 个书架、搜索同义词、复制词，及 `extraTerms` / `extraSources` / `extraMilestones` / `extraWatch` / `readerPaths` / `teamReunion` 扩展槽） |
| `news/data-client.js` | 新增 | 浏览器与 CLI 统一数据读取客户端（默认同源零改动，支持 `<meta name="chunzhi-data-base">` / `CHUNZHI_DATA_BASE` 边缘源优先 + 自动同源降级） |
| `news/core.js` | 修改 | 导出 `applySearchConfig()` / `resetSearchConfig()`，使 `haystack()` 与 `ask()` 动态融合 `site-config.json` 的新梗词表 |
| `news/collections.js` | 修改 | 导出 `applyCollectionsConfig()` / `resetCollectionsConfig()`，原位更新 `collections` 与 `keyword()`，全站同步生效 |
| `news/sources.js` & `news/source-follow.js` | 修改 | 锁死 14 个内置源不可篡改，同时导出 `validateSourceDescriptor()` / `applyExtraSources()` 支持新增合法平台追更源并持久化追更状态 |
| `news/app.js` / `studio.js` / `discover-view.js` / `source-page.js` / `postcard.js` / `about.js` / `agent.mjs` | 修改 | 统一接入 `data-client.js` 与 `site-config.json`（含 `teamStatus` 动态覆盖与动态 `readerPaths` 搜索直达） |
| `news/extras-live.js` + `milestones.html` + `watch.html` | 新增/修改 | 严格遵守 `default-src 'self'` CSP，在 `milestones.html` 与 `watch.html` 渐进式挂载 `extraMilestones` 与 `extraWatch` |
| `news/edge/worker.mjs` + `news/edge/wrangler.toml` + `news/edge/README.md` | 新增 | Cloudflare Worker + R2 同域数据面服务、配置模板与上线手册 |
| `news/publish-edge.mjs` | 新增 | 采集端原子发布 CLI（本地全量校验 -> `PUT/POST` 边缘写入 -> 读后一致性核验 Read-After-Write） |
| `news/site-config.test.mjs` + `news/edge.test.mjs` | 新增 | 四模块热更新单测 + Worker 鉴权/并发锁/304/回源/非法载荷拦截单测 |

---

## 4. 验收标准（Acceptance Criteria）

1. **零重部署验证**：不运行 `node build.mjs`、不修改任何 `.html/.js` 的前提下，仅更新 `site-config.json` 或 `feed.json` / `sources.json`，页面刷新即可看到新梗命中、书架调整、新增追更源、大事记第 8 个节点、领嗑员新卡片与双人同队状态切换。
2. **边缘安全与并发锁验证**：无 Token / 错 Token 返回 `401`；未配密钥返回 `503`；坏格式 JSON 或 `javascript:` 注入返回 `422`；旧时间戳或过期 `ETag` 返回 `409` / `412`；`If-None-Match` 命中返回 `304`；空桶首次读取自动回源 `200`。
3. **全量回归**：`node build.mjs` + `npm test`（含新增套件）100% 通过 + `qa.cjs` 76/76 全绿（含移动端首屏底栏折叠不越界 B00 与 `h1#slogan` 锁死检查）。

# 纯稚听歌记 v2 · 线上级数据面、快照 Diff 与订阅架构设计

> 日期：2026-12-18
> 决策基准：
> 1. 汽水公开分享页已只读实测确认（免登录 HTTPS GET 返回完整 SSR `_ROUTER_DATA`）
> 2. 分两期推进：**Phase 1** 完成数据结构 / 分层存储 / Diff 引擎 / CLI / 通用展示 / Edge 数据面接入；**Phase 2** 打通独立 RSS、站内「我蹲的」、今晚汇总与即时雷达推送、MCP/CLI 工具与小时级定时巡检
> 3. 根目录旧 `edition.json` 保留为**自动派生的只读兼容层**，主站内部统一切换至 `news/music-index.json` + `news/music-notes.json` + `news/music-snapshots/<YYYY-MM>.json`

---

## 1. 迁移前的问题（v1）

1. **同一份数据分裂在 4 个文件、2 种格式里，且存在运行时硬编码覆写**：
   - 白小纯 35 篇在根目录 `edition.json`，但正文不是最终版本——运行时被 `news/music-data.js` 里的 `editStory()` 与 `editorial` 字典覆写 `lead`/`reading`/`caveat`/`group`/`fact`，导致修改 JSON 旧稿不生效。
   - 青稚 12.15 的 22 篇、诚C 1 篇、64 条摘要、12.14 晚间位置映射写死在 `news/music-data.js`。
   - 青稚 12.18 的 6 篇又拆出 `news/qing-1218.js`，期次封面 `dec18` 与 `firstQing` 写死在 `news/playlist.js`。
2. **快照事实与单曲解读强耦合，甚至靠中文自然语言正则反推结构化顺延**：
   - `news/listening.js` 与 `news/music.js` 用正则 `/此前可见的\s*(\d+)\s*项依次排在第\s*2\s*至\s*(\d+)\s*项。/` 和 `/从《([^》]+)》开始/` 从中文 `fact` 正文提取顺延区间与锚点曲目；标点或措辞微调就会导致顺延对照静默失效。
   - `QingComparison` 把 `《命运》#3 → #2`、`原 3–86 项前移至 2–85` 硬编码进 React JSX，无法通用渲染未来任意一期变化。
   - 无法记录「歌单客观变了但暂未写长篇解读」的快照，也不能持久化历史完整曲目表（早期只能由读者上传本机 `.md` 文件临时补全首日 93 首歌）。
3. **运营编排硬编码在 UI 组件，存在过期遗留链接**：
   - 双人歌单呼应（`DuoEchoes`）、重点曲目速查、唱片单字标、找歌快捷词、歌单 URL 全部写死在 `news/music.js`，改运营配置必须改源码重编 `music-view.js`。
   - `Feedback` 弹窗还连着已废弃的外部测试域名 `https://chunzhi-notes.ppdbxdawj.chatgpt.site/#feedback`。
4. **游离在主站线上数据面与订阅体系之外**：
   - 没有 Schema 校验器、没有自动 Diff / 录入 CLI、没有纳入 `news/edge/worker.mjs` 与 `news/publish-edge.mjs` 零重部署数据面。
   - 没有独立 RSS、不能在 `/following/`「我蹲的」里追歌单、未接入 `news/radar.js` 今晚汇总/群推送雷达、`news/agent.mjs` 的 MCP 工具覆盖率为 0。

---

## 2. 汽水公开分享页只读实测结论（2026-12-18）

对两条公开分享页执行免登录纯 HTTPS GET 实测：
- 白小纯：`https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100`
- 青稚：`https://www.qishui.com/share/playlist?playlist_id=7456121387603771401`

### 实测可得的公开 SSR 数据契约
页面内联 `window._ROUTER_DATA.loaderData.playlist_page`（HTTP 200，纯 Node `fetch()` 约 1.4s，无需 Cookie 或无头浏览器）：
- **`playlistInfo`**：
  - `id`、`title` / `public_title`、`owner.{id, nickname}`、`count_tracks`、`resource_cnt.{track_cnt, ugc_video_cnt}`、`stats.count_visible`、`create_time`、`update_time`
- **`medias[]`**（有序数组，1-based 位置即展示页原页位置）：
  - 白小纯实测返回 **99 条**（`track: 94, video: 5`，`stats.count_visible: 136`）
  - 青稚实测返回 **85 条**（`track: 73, video: 12`，`stats.count_visible: 89`）
  - 每条含稳定唯一 **`id`（`mediaId`）**、明确类型 **`type`（`"track"` | `"video"`）**、实体 **`entity.track` / `entity.video`**（两者均有 `artists[].name` 与 `duration`，曲目有 `name` / `album.name`，视频有 `title` / `description`）
  - `collect_info` 仅含 `{ source_app_id }`，**不含收藏时间**——因此站点继续严格恪守「时间记的是我们看到歌单的那一刻，不臆测收藏时间」。

### 四条工程防坑铁律（由实测直接得出）
1. **严禁以 `playlistInfo.update_time` 判断歌单变动**：实测该时间戳会因点赞/评论/统计刷新而变化（即便曲目表完全没变）。是否产生新快照，**必须且只能**以有序 `medias[]` 的精确 Diff 结果为准。
2. **区分「缺项未显示」与「窗口自然滑出（`windowEvicted`）」**：公开分享页 SSR 展示窗口约为前 99–100 项（白小纯总可见 136 项、分享页展示前 99 项）。当顶部新增 k 首导致尾部第 N-k+1..N 项滑出窗口时，Diff 引擎必须标为 `windowEvicted` 而非 `missing`，避免误报。
3. **坚持严谨措辞「本期未显示」**：版权、版本下架或公开页展示策略都可能导致某项暂不可见，所有面向读者的文案均只写「本期未显示」，绝不武断写「选手删除」。
4. **风控 / 受限保护**：若上游返回非 200、缺 `_ROUTER_DATA`、或 `medias` 为空，本次核对记为 `status: "limited"` 或 `"error"`，**保留最后一份成功快照、绝不清空或误报变动**，同时支持人工/本机通过 `music-cli.mjs ingest` 补录。

---

## 3. Schema v2 数据模型与分层存储架构

通过「**热索引 + 单曲解读单一真源 + 按月不可变冷归档 + 旧版只读兼容派生**」四层分离，同时满足长期可回溯、零重部署热更新与首页性能红线。

| 文件路径 | 定位与体积 | 消费者与加载时机 | 是否进 Edge R2 |
| --- | --- | --- | --- |
| `news/music-index.json` | **高频热索引**（~14 KB） | 首页卡片（冷启动唯一请求，比旧 39.5 KB `edition.json` 小 64%）、`/music/` 轨迹首屏、雷达告警、MCP 列表 | ✅ 是 |
| `news/music-notes.json` | **解读单一真源**（迁移时约 115 KB） | 全站搜索、单篇解读弹窗、`/music/`、已关注歌单的 `/following/` | ✅ 是 |
| `news/music-snapshots/<YYYY-MM>.json` | **按月全量曲目冷档** | 仅当读者点开某期「完整曲目表 / 两期逐项对照」时按需懒加载，不拖慢首屏 | ✅ 按路径校验支持 |
| `edition.json`（仓库根） | **自动派生只读兼容层** | 外部历史脚本/旧引用只读兼容，由 `deriveLegacyEdition()` 确定性生成，严禁手改 | 静态留存 |
| `news/music.xml`（Phase 2） | **独立歌单 RSS** | RSS 阅读器、`/agent/#rss-list` | ✅ Phase 2 接入 |

### 3.1 `news/music-index.json` 契约（`schema: 2`）

```json
{
  "schema": 2,
  "updated": "2026-12-18T01:11:38+08:00",
  "checked": "2026-12-18T01:11:38+08:00",
  "playlists": {
    "bai": {
      "id": "bai",
      "owner": "白小纯",
      "platform": "qishui",
      "playlistId": "7319041478373720100",
      "url": "https://music.douyin.com/qishui/share/playlist?playlist_id=7319041478373720100",
      "publicTitle": "TJB白小纯喜欢的音乐",
      "windowLimit": 100,
      "baselineSnapshotId": null,
      "baselineFile": null
    },
    "qing": {
      "id": "qing",
      "owner": "青稚",
      "platform": "qishui",
      "playlistId": "7456121387603771401",
      "url": "https://www.qishui.com/share/playlist?playlist_id=7456121387603771401",
      "publicTitle": "天霸青稚喜欢的音乐",
      "windowLimit": 100,
      "baselineSnapshotId": null,
      "baselineFile": null
    }
  },
  "checks": [
    {
      "checked": "2026-12-18T01:11:38+08:00",
      "mode": "manual",
      "results": { "bai": "ok", "qing": "ok" },
      "changed": ["qing"]
    }
  ],
  "snapshots": [
    {
      "id": "qingzhi:2026-12-18T01:11:38",
      "playlistId": "qing",
      "who": "青稚",
      "observedAt": "2026-12-18T01:11:38+08:00",
      "observedUntil": null,
      "previousSnapshotId": "qingzhi:2026-12-15T08:44:31",
      "previousAt": "2026-12-17T23:10:10+08:00",
      "kind": "update",
      "coverage": "partial",
      "snapshotFile": null,
      "counts": { "total": 85, "songs": null, "videos": null },
      "noteKeys": ["qz-1218-2", "qz-1218-12", "qz-1218-14", "qz-1218-18", "qz-1218-26", "qz-1218-60"],
      "diff": {
        "headline": "《天亮以前说再见》本期未显示",
        "badge": "本期未显示",
        "detail": "《命运》#3 → #2，原 3–86 项前移至 2–85",
        "summary": "对比 12.17 23:10，《命运》#3 → #2，原 3–86 项前移至 2–85，顺序未变。",
        "focusKey": "qz-1218-2",
        "focusTitle": "《天亮以前说再见》",
        "added": [],
        "missing": [
          { "title": "天亮以前说再见（雪花多舍不得冬天）", "artist": "徐化文", "prevPos": 2, "kind": "track", "noteKey": "qz-1218-2" }
        ],
        "windowEvicted": [],
        "moved": [
          { "title": "雀跃（电影《再见17岁》主题曲）", "artist": "任然、小来", "prevPos": 12, "pos": 11, "delta": -1, "noteKey": "qz-1218-12" }
        ],
        "shifts": [
          { "fromStart": 3, "fromEnd": 86, "toStart": 2, "toEnd": 85, "delta": -1, "anchorTitle": "命运", "anchorFrom": 3, "anchorTo": 2 }
        ]
      }
    }
  ],
  "curations": {
    "echoes": [
      { "id": "turn-page", "label": "翻页相接", "headline": "翻过《最后一页》，正好是《下一篇章》。", "rows": [["q26", "青稚 · 原页 #26"], ["chapter", "白小纯 · 原页 #25 → #26"]] }
    ],
    "featured": {
      "all": ["spring", "q1", "chapter", "q26", "december"],
      "bai": ["spring", "chapter", "petals", "patience", "visitor"],
      "qing": ["q1", "q12", "q13", "q14", "q26", "q84"]
    },
    "storyPrompts": ["捧杯", "故人", "悬崖小屋", "关灯"],
    "coverLabels": { "pel-1899": "99", "spring": "春", "visitor": "故", "december": "冬", "patience": "容", "fairytale": "童", "wind": "风", "petals": "花", "moon": "月", "chapter": "章" }
  }
}
```

### 3.2 `news/music-notes.json` 契约（`schema: 2`）

```json
{
  "schema": 2,
  "updated": "2026-12-18T01:11:38+08:00",
  "items": [
    {
      "key": "spring",
      "who": "白小纯",
      "playlistId": "bai",
      "snapshotId": "2026-12-14T10:17:24",
      "date": "2026-12-14",
      "observedAt": "2026-12-14T10:17:24+08:00",
      "change": null,
      "pagePosition": 24,
      "previousPagePosition": null,
      "position": 24,
      "also": null,
      "title": "春",
      "artist": "陈文非",
      "version": null,
      "group": "赛场记忆",
      "summary": "……",
      "lead": "……",
      "reading": "……",
      "fact": "……",
      "caveat": "……",
      "links": [["标题", "https://..."]],
      "related": ["chapter"],
      "rev": 1
    }
  ]
}
```

- **彻底消灭 `editStory()` 运行时覆写**：所有 64 篇解读直接以最终审定版存入 `music-notes.json`；修改文案只改一处并递增 `rev`，绝不伪造新快照或顶回轨迹顶部。
- **`snapshotId` 与轨迹解耦**：客观快照允许暂不附解读（`noteKeys: []`），后续补写单曲解读只需把 `snapshotId` 指向该快照并在 `noteKeys` 注册，实现「先报客观变动、后补深度解读」的线上节奏。

### 3.3 `news/music-snapshots/<YYYY-MM>.json` 契约（`schema: 2`）

首份基线为 2026-12-18 12:47:49（北京时间）的公开页展示范围：白小纯 99 项、青稚 85 项。两份基线均只记核对，不新增历史期次。下例省略后续曲目，指纹对应完整归档。

```json
{
  "schema": 2,
  "month": "2026-12",
  "updated": "2026-12-18T12:47:49+08:00",
  "snapshots": {
    "bai:baseline:2026-12-18T12:47:49": {
      "playlistId": "bai",
      "observedAt": "2026-12-18T12:47:49+08:00",
      "coverage": "full",
      "counts": { "total": 99, "songs": 94, "videos": 5 },
      "resourceCounts": { "songs": 131, "videos": 5, "visible": 136 },
      "trackHash": "8c2ce664a1751b07083d4301",
      "tracks": [
        { "pos": 1, "songPos": null, "mediaId": "7712848431875050058", "kind": "video", "title": "白小纯个人曲《坦荡赤子书》…", "artist": "可问春风", "album": "", "durationMs": 179634 }
      ]
    }
  }
}
```

---

## 4. 核心引擎与 CLI 流水线（`news/music-core.js` + `news/music-cli.mjs`）

### 4.1 同构纯引擎 `news/music-core.js`（浏览器 / Node / Cloudflare Worker 共享）
- **强校验器**：`validateMusicIndex`、`validateMusicNotes`、`validateMusicSnapshotArchive`
  - 严格校验 `schema === 2`、北京时间 `+08:00` 格式与防未来时间（容差 10 分钟）、ID/key 唯一性、外链 `https://` 安全协议、位置数字与类型约束。
- **自动 Diff 引擎 `diffTrackLists(prevTracks, nextTracks, opts)`**：
  - 优先用稳定 `mediaId` 精确配对，历史无 ID 条目自动回退规范化 `(title, artist)` 唯一配对；
  - 自动分离 `added[]`、`missing[]`、`windowEvicted[]`（顶部净增导致末尾滑出分享页展示窗口）、`moved[]`；
  - 将连续 >= 3 条相同 `delta`（如全员 `+1` 顺延或 `-1` 前移）合并为紧凑的 `shifts[]`，并标注首条锚点曲目；
  - 自动生成严谨客观的 `headline` / `badge` / `detail` / `summary`。
- **公开页 SSR 解析器 `parseQishuiHtml(html, playlistId)`**：
  - 平衡括号扫描提取 `_ROUTER_DATA`，输出标准化 `tracks[]` 与 `counts`；遇登录墙/残缺页面安全返回 `{ ok: false, status: 'limited', reason }`。
- **只读兼容派生 `deriveLegacyEdition(indexDoc, notesDoc)`**：
  - 从单一真源确定性派生 `{ edition: 1, stories: [...] }` 同步回仓库根 `edition.json`。

### 4.2 命令行工具 `news/music-cli.mjs`（零第三方依赖）
- `node music-cli.mjs validate`：全量校验 `music-index.json`、`music-notes.json`、`music-snapshots/*.json` 与根 `edition.json`。
- `node music-cli.mjs fetch [--playlist bai|qing|all] [--baseline] [--dry-run] [--write]`：实时只读拉取汽水公开分享页 → 解析 → 与上一次全量快照自动 Diff → 无变化只更新 `checks[]`、有变化写入新不可变快照与按月冷档；`--baseline` 模式下首次从历史局部轨迹升级为全量曲目基线而不伪造假新期。
- `node music-cli.mjs ingest --playlist <bai|qing> --file <tracks.json> [--at <iso>] [--baseline] [--dry-run] [--write]`：离线/人工核对曲目表入库，走完全相同的 Diff 与强校验管道。
- `node music-cli.mjs note --file <note.json> [--dry-run] [--write]`：新增或修订单曲解读（自动校验、升 `rev`、不扰动轨迹时间线、自动同步 `edition.json`）。
- `node music-cli.mjs derive-compat`：重算并写回根 `edition.json`。

---

## 5. 前端改造与性能红线守护（Phase 1）

1. **首页冷启动瘦身（`news/listening.js` + `news/playlist.js`）**：
   - 首页只拉取 `news/music-index.json`（~14 KB，比原 `edition.json` 减小 >60%），直接读取 `snapshot.diff` 渲染最新轨迹、徽标与「看对照 / 读这首歌」；**彻底删除中文正则解析**；
   - 严守红线：首页冷启动零请求 `music-data.js`、`music-notes.json`、`music-view.js`、`music-react.js`、`listening-coast*.webp`。
2. **零 React 公共数据层瘦身（`news/music-data.js`）**：
   - 删除 65 KB 硬编码正文、覆写补丁表与 `qing-1218.js` 依赖，瘦身为 ~5 KB 纯逻辑模块；全站搜索与单篇阅读按需加载 `music-data.js` + `music-notes.json`。
3. **通用展示与运营配置数据化（`news/music.js`）**：
   - 新增通用结构化变动卡 `DiffCard`，按 `snapshot.diff` 统一渲染白小纯、青稚及未来任意一期变动（支持「仅有客观变动、暂未附解读」的新快照，并 100% 保留既有 5 期历史视觉与交互细节）；
   - 双人歌单呼应、重点曲目速查、唱片标、快捷词、汽水链接全部从 `music-index.json` 读取；
   - 支持全量曲目冷档按需懒加载查看与两期对照；
   - 轨迹栏顶部透明呈现最新公开核对时间（北京时间）；
   - `Feedback` 弹窗遗留旧测试域名 `chunzhi-notes.ppdbxdawj.chatgpt.site` 统一收口回本站 `../about/#feedback`。
4. **接入统一数据面客户端与 Cloudflare Edge（`data-client.js` + `edge/worker.mjs` + `publish-edge.mjs`）**：
   - 听歌记所有 JSON 均经 `data-client.js` 发起（支持边缘 R2 同域优先 + 本地降级、并发合并、失败重试、`no-cache`）；
   - `edge/worker.mjs` 与 `publish-edge.mjs` 注册 `music-index.json`、`music-notes.json`（及按月冷档校验支持），实现听歌记**零重部署热更新**。

---

## 6. Phase 2 实现（订阅、雷达、MCP 与自动化巡检）

所有入口读取同一套 Schema v2 数据。下面的自动巡检和对外投递需要另行配置，部署静态页面不会自行开启。
1. **独立歌单 RSS（`news/music.xml`）**：由 `music-core.js` 的 `buildMusicRss()` 确定性派生，稳定 GUID（`music:snap:<snapshotId>` / `music:note:<key>`），接入 `/agent/#rss-list`、`<link rel="alternate">`、`llms.txt` 与 Edge 数据面。
2. **站内「我蹲的（`/following/`）」原生追歌单**：新增 `m:bai:any`、`m:qing:any`、`m:both:any` 订阅槽，复用现有 `rev`/snapshot 本地游标与导入导出备份。
3. **今晚汇总 & 即时雷达（`news/radar.js` + `chunzhi-radar.yml`）**：歌单实质变动自动进入每晚 22:30 BJT「今晚三分钟全站汇总」，并触发按 `music-diff:<snapshotId>` 幂等防重的即时群推送（飞书 / 企微 / 推送加 / 抖音 / Telegram / Webhook）。
4. **CLI & MCP 工具（`news/agent.mjs`）**：新增 `chunzhi_music`（查最新轨迹、快照明细与单曲解读）与 `chunzhi_music_updates`（基于游标增量追更）。
5. **定时自动巡检工作流**：默认关闭。启用后先对齐 Edge 版本，再在临时目录抓取、校验，带读时版本锁发布到 R2；只有发布成功的新数据才交给雷达。受限时保留上次有效快照，预览或缺发布配置时不写远端。任务不会提交 Git，配置见[编辑说明](../../EDITOR.md#每小时自动巡检开关与限制githubworkflowschunzhi-radaryml)。

---

## 7. Phase 1 验收标准

- [x] `node news/music-cli.mjs validate` 通过：保留 64 篇解读与 5 期历史快照，根 `edition.json` 与兼容投影一致。
- [x] `node news/music-cli.mjs fetch --dry-run` 实测可解析白小纯（99 项）与青稚（85 项）公开页并输出结构化摘要。
- [x] `npm run build`（幂等）、`npm run verify`、`node qa.cjs`、`node routes-qa.cjs` 通过。
- [x] 首页冷启动仅拉取 `music-index.json`，不加载 `music-data.js`、`music-notes.json`、`music-view.js`、`music-react.js` 或 `/music/` 专属图片。
- [x] `news/edge/worker.mjs` 本地校验能放行合法 `music-index.json`/`music-notes.json` 并拦截畸形 JSON、未来时间、重复 key 与非法链接。

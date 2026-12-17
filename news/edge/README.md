# 春至边缘数据层部署与日常自动更新指南（Cloudflare Workers + R2）

本目录实现 **UI 层（静态页面）与数据层（JSON / RSS / ICS）彻底解耦**：
- **日常自动采集 / 追更 / 新梗词表 / 书架调整 / 新增追更源 / 大事记与领嗑员追加**：直接通过 `publish-edge.mjs` 原子推送到 Cloudflare R2，**秒级生效、不触发前端构建、不重新部署页面、不刷屏 Git 提交历史**。
- **重大页面改版（改布局、改交互、改视觉）**：才需要修改 HTML/CSS/JS 并部署静态层。

---

## 一、首次开通（仅需执行一次，约 3 分钟）

在 `/Users/bytedance/Desktop/tt/chunzhi/news/edge` 目录执行：

```bash
# 1. 登录 Cloudflare 账号
npx wrangler login

# 2. 创建 R2 数据桶
npx wrangler r2 bucket create chunzhi-data

# 3. 写入发布鉴权密钥（至少 16 位随机高熵字符串，永不入 Git 仓库）
# 生成示例：openssl rand -hex 32
npx wrangler secret put CHUNZHI_PUBLISH_TOKEN

# 4. 部署边缘 Worker
npx wrangler deploy
```

部署完成后，可在 Cloudflare Dashboard -> Workers & Pages -> `chunzhi-edge` -> **Domains & Routes** 一键绑定你的自定义域名（国内直连访问稳定，且全站同源无需改 CSP）。

---

## 二、首次灌入现有快照 & 日常自动采集发布

回到 `/Users/bytedance/Desktop/tt/chunzhi/news` 目录：

```bash
# 1. 本地预演校验（无需网络与密钥，验证全部 JSON + 自动派生 RSS/刊期/日历无误）
node publish-edge.mjs --dry-run

# 2. 首次全量灌入 R2（含自动派生 rss.xml / daily.xml / weekly.xml / monthly.xml / issues.json / calendar.ics，并执行读后核验）
CHUNZHI_EDGE_URL="https://<你的域名或worker地址>" \
CHUNZHI_PUBLISH_TOKEN="<你的密钥>" \
node publish-edge.mjs --all

# 3. 每小时定时任务增量发布（仅上传 SHA-256 / ETag 有变化的快照，带 If-Match 乐观锁防并发覆盖）
CHUNZHI_EDGE_URL="https://<你的域名或worker地址>" \
CHUNZHI_PUBLISH_TOKEN="<你的密钥>" \
node publish-edge.mjs feed.json checks.json sources.json events.json
```

---

## 三、四类日常运营「零改代码、零重部署」操作速查

全部集中在 `news/site-config.json`（修改后执行 `node publish-edge.mjs site-config.json` 即刻生效）：

1. **加新梗 / 搜索同义词 / 搜索直达卡片**：
   - 在 `search.aliases["话题id"]` 补充新叫法，或在 `search.extraTerms` 数组加入新梗词，或在 `readerPaths` 增加 `{"terms": ["新词"], "href": "milestones.html#...", "label": "..."}`。
2. **调整「按主题补课」书架或一键点亮「双子星同队了！」**：
   - 在 `collections` 增删话题 `ids`、修改导语或新增第五个主题书架；
   - 若未来俱乐部/PEL 官宣两人同队，既可在 `events.json` 录入 `who: "both", relation: "同队"` 赛历，也可直接在 `site-config.json` 填写带官宣链接 `refs` 的 `teamReunion` 对象，首页「双子星今天同队了吗？」自动切换为「同队了！」，且 `h1#slogan` 永远保持「但愿来年春至，同篇再写双星。」不变。
3. **新增追更源（新 UP 主陪看合集 / 新豆列 / 新俱乐部微博）**：
   - 在 `site-config.json` 的 `extraSources` 加入符合白名单域名的源描述，运行 `node round.mjs` 与 `publish-edge.mjs site-config.json sources.json`，`sources.html` 与 MCP 自动展示并支持追更。
4. **纯稚大事记 / 领嗑员新增条目**：
   - 在 `extraMilestones`（自动按日期排序插入时间线、更新「八个日子」计数与顶部锚点）或 `extraWatch` 追加节点即可，无需手改 `milestones.html` 或 `watch.html`。

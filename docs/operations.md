# 春至：开发、发布和恢复

只有一套网站。正式页面在 `/chunzhi/` 及各栏目目录，`/chunzhi/news/` 下的旧 HTML 只跳转，原 JSON、RSS、ICS、图片和浏览器模块地址不变。旧订阅的 GUID、UID 不是新页面地址，不能按新路由批量替换。

## 应该改哪里

- 根 `index.html` 是唯一主模板。`src/web/` 是主站入口，`src/features/` 按功能放阅读器、关注和发现等源码，`src/shared/` 存放共享 UI。独立专题仍按各自的 `index.html` 维护。`news/routes.js` 负责正式路由与兼容映射。
- `collectors/` 负责公开数据读取或解析；`services/` 负责助手、通知等服务；`scripts/` 组装任务、恢复数据和生成发布目录。`news/` 下的 CLI 入口保持兼容，不再是可单独复制的项目。
- `news/` 仍保留公开数据与浏览器直接导入的模块。现有新闻、日历和固定来源的编辑程序继续使用原路径。不要复制出一套同名可编辑的 `content/` 或把采集原始材料放进公开仓库。
- 在根目录运行 `npm run build`：先构建页面、JS、CSS 和跳转页，再把公开文件打入 `dist/`。前端构建不更新数据。只做数据变更时先 `npm run derive:data`，再 `npm run verify`。提交前单独检查 `npm run check:site` 以及 `git diff --check`。
- 本地浏览器验收：设置 `CZ_QA_CHROME` 并让 Node 可解析 `playwright-core`，运行 `npm run qa`、`npm run qa:site`。后者按项目子路径检查 `dist/`，不使用 SPA 兜底。`skins/`、`pets/` 是正式栏目，稀疏检出时也不能从发布包省掉。

## 听歌记

每次巡检先对比已经验证的最近完整公开窗口。首次基线、页面受限或内容未变都不产生新动态；不能从「这次未显示」推断删除，更不能将观测时间写成收藏时间。一个窗口可能少于平台标注的总量，`full` 只指当时可见的全部曲目和视频。

`music-index.json` 是核对与期次索引，`music-notes.json` 管理解读及修订，`music-snapshots/YYYY-MM.json` 保留全量轨迹。`news/music/` 的首页摘要、月时间线、单版快照与差异文件由同一组数据生成，不手动维护。首页只取 `latest.json`；读者进入听歌记、查询历史或追更时才需要更多数据。只修改解读不会制造新的歌单变动。

在根目录查历史，不需要平台账号，也不会发请求：

```sh
npm run music:history -- --who bai
npm run music:history -- --who qing --at 2026-12-18T12:47:49+08:00
npm run music:history -- --id 'bai:baseline:2026-12-18T12:47:49'
```

按时间查的是当时最近一次记录，不保证那一秒平台仍然相同。若记录只有 `partial`，命令会拒绝输出整份曲目。离线录入和解读修订见 [编辑说明](../news/EDITOR.md)。

## 定时任务与上线顺序

定时配置在 `config/jobs.json` 和 `.github/workflows/`，全部按北京时间解释。GitHub 调度可能延迟，查看每次运行的摘要、最近成功时间与错误，不要只看工作流是否绿色。手动采集和手动投递默认 `preview`。缓存只用于降低重复投递概率，缓存被回收后不能保证严格一次。

- 每小时 `:12`：`CHUNZHI_MUSIC_WATCH`、`CHUNZHI_WEIBO_WATCH`、`CHUNZHI_SOURCES_PLAN` 分别设 `1` 或 `true` 才启用。三项独立运行；固定来源只列出到期项，仍需人工核实，既有新闻编辑链不由该任务替代。
- 每小时 `:42` 检查重要提醒，22:30 晚报、23:00 补发，由 `CHUNZHI_RADAR_ROUTES` 控制。音乐提醒以主站实际可读的索引为准，若无法读取则跳过音乐，其他频道不受影响。09:17 日报和周一周报由 `CHUNZHI_ROUTES` 控制。接收方配置见[群主指南](../news/NOTIFY.md)。
- 每日 03:43：`CHUNZHI_BACKUP=1` 才执行公开数据备份。备份不需要发布密钥。

按以下顺序分步切换，不能把合并代码等同于上线：

1. 保持现行 `main` 根托管。先在本地 `npm run verify && npm run build && npm run check:site`。仅预演音乐发布计划使用 `node news/publish-edge.mjs --dry-run music-index.json music-notes.json`。
2. 经授权部署[版本化 Edge 存储](../news/edge/README.md)并导入真源。配置仓库变量 `CHUNZHI_EDGE_URL` 和 Secret `CHUNZHI_PUBLISH_TOKEN`，核实读回的索引、文章、月档和单版快照。手动运行 Pages `check`，可指定 `sync_source` 试建，不部署。
3. 经授权再切换仓库 Pages 来源为 GitHub Actions，设置 `CHUNZHI_PAGES_ACTIONS=1`。正式部署只能使用自动来源。先验收 `/chunzhi/`、旧 `/news/` 深链、`music.xml`、`calendar.ics`、`skins/` 和 `pets/`，再依次开采集、备份和投递。停用线上数据来源前先把其最新版本恢复到 Git 基线，避免下一次静态打包退回旧版。
4. 采集只发布到 R2；新版本需要投影到 Pages 后，原有公开 URL 才能访问。投影失败不会自动还原 R2，先修复并重跑 Pages `deploy`，不要手改产物或重新抓同一批。若需要回退站点，保留原根托管能力并先核对数据版本。

## 备份和恢复

备份只收公开数据白名单和 SHA-256 清单，包含原始月档以及重建订阅所需的刊期锚点。助手凭据、投递状态、原始采集材料、读者收藏和浏览器已读状态均不在其中。校验和只能检测损坏，不代替对备份来源的信任。

```sh
npm run backup -- create --out /tmp/chunzhi-copy
npm run backup -- restore --backup /tmp/chunzhi-copy --out /tmp/chunzhi-recovered
npm run music:history -- --dir /tmp/chunzhi-recovered/news --who qing
```

两个输出目录都必须不存在。创建时先在临时目录实际恢复一遍，再交付备份。恢复会校验白名单和指纹，重建 RSS、日历、歌单投影及 `edition.json`，不会覆盖当前项目或发布线上。`create --edge` 使用 `CHUNZHI_EDGE_URL` 的音乐副本，`--weibo` 独立选择线上微博；其他内容来自当前检出的 Git 版本。线上来源缺失、回源、读时冲突或落后时停止，不能把 Git 旧数据当成最新备份。

`CHUNZHI_BACKUP=1` 才允许每日北京时间 03:43 的恢复演练和归档。Actions 仅保留 30 天，长期保留需另存可信备份。正式恢复前比较线上版本、最后核对时间、两个歌单的完整轨迹、文章修订和订阅 GUID；经确认后才可发布或切回旧版本。不要直接覆盖 R2 裸对象。

# 春至的采集工具

只想追更，直接[看小报](https://ppdbxdawj.github.io/chunzhi/news/)或[交给自己的助手](https://ppdbxdawj.github.io/chunzhi/news/agent/)。读者不用配置采集。

## 现在能读到什么

线上任务每两小时检索可公开查看的材料。抖音常能找到带发布时间的作品文案，豆瓣有些讨论可以打开原楼。小红书的搜索摘要有时能看到标题，点进原帖却要求登录。这样的笔记只给读者留搜法，不计入收录数。来源受限时，站上留着以前已经核过的条目。

下面是给编辑用的本机程序。电脑关机不会影响原来的云端任务。云端读不到你的浏览器和本机文件。工具搜到的标题只供选题，用它不能直接改网站。

## 需要自己确认的几项

| 平台 | 已填好的部分 | 留给本人的部分 |
| --- | --- | --- |
| 抖音 | 关键词「纯稚」，每次最多 10 条。MCP 指向本机 18080 端口，按最新搜一周内的视频 | 选择 MCP 或 OpenCLI。在本机确认使用范围和登录状态。自设 MCP 鉴权时才需要环境变量 `CHUNZHI_DY_MCP_TOKEN` |
| 小红书 | 同样的关键词和条数。本机 18060 端口。两条路径都选了近一周、最新在前 | 选择 MCP 或 OpenCLI。按选用工具的提示，在自己设备确认登录 |
| 豆瓣 | [后会友期小组](https://www.douban.com/group/765667/)编号 `765667`。MCP 读近一周的话题列表，CLI 在小组里搜关键词 | 先确认有相应采集权限。MCP 需要已构建的 `dist/index.js` 绝对路径。使用 CLI 时需已配置成这个小组。没有许可就留空 |

所有 `via` 默认留空，豆瓣 `authorized` 默认为 false。**不用把 Cookie、验证码、二维码、会话文件、分享令牌发给别人或填进仓库。** 平台如果要求登录、验证，或者拒绝访问，就在该来源停下。登录也不等于取得批量采集或转载许可。

## 启动

克隆仓库后进入 `news/connectors`。有 Python 3.11+ 就能初始化、选配置、跑测试和调用已安装的 CLI。使用 MCP 时，命令前加 `uv run` 即可按文件头声明安装固定版本的 Python 客户端依赖。第三方服务需要单独启动。

~~~sh
python3 collect.py init
python3 collect.py setup
python3 collect.py doctor
python3 collect.py search --site xiaohongshu --keyword 纯稚
~~~

`setup` 会逐个列出选项。回车保留原值，选 0 关闭对应平台。已有 MCP 服务时可这样检查和搜索。

~~~sh
uv run collect.py doctor
uv run collect.py search --site douyin --keyword "白小纯 青稚"
uv run collect.py search --site douban --keyword 纯稚
uv run collect.py search
~~~

`doctor` 检查服务有没有列出所需工具，或检查浏览器扩展、目标小组配置。用 `search` 得到结果并核对出处，才算完成一次采集。运行时逐个平台处理，单个平台超时或报错会继续下一个。没有任何可解析的数据时搜索返回退出码 2。首选词预设为纯稚，换词用 `--keyword`，每次只搜一个词，避免反复访问。

## 各工具能做什么

| 用途 | 实际调用 | 配套说明和限制 |
| --- | --- | --- |
| 抖音作品 | [yunsur/douyin-mcp](https://github.com/yunsur/douyin-mcp) 的 `search_videos` | [douyin-search](https://github.com/yunsur/douyin-mcp-skills/tree/main/skills/douyin-search) 介绍搜索参数。只需要视频搜索，无须开放互动、私信或发布 |
| 小红书笔记 | [xpzouying/xiaohongshu-mcp](https://github.com/xpzouying/xiaohongshu-mcp) 的 `search_feeds` | [xhs-search](https://github.com/autoclaw-cc/xiaohongshu-mcp-skills/tree/main/skills/xhs-search) 可供助手了解筛选条件。不同作者的工具版本可能有差异，请以当前服务声明为准 |
| 两个平台的浏览器搜索 | [OpenCLI](https://github.com/jackwener/OpenCLI) 的 `douyin search` 和 `xiaohongshu search` | 已核对 2.1.0 的命令和参数。可用 `npm install -g @jackwener/opencli@2.1.0` 安装命令，再按上游说明连接 Browser Bridge。抖音这个命令没有时间筛选。豆瓣 search 搜的是书影音 |
| 豆瓣小组 | [yoyooyooo/douban-mcp](https://github.com/yoyooyooo/douban-mcp) 的 `list-group-topics` | 使用 stdio。按上游说明构建后，选择本机入口。用标题做初筛，不拿最后回复时间当发帖时间 |
| 豆瓣小组的浏览器搜索 | [douban-group-cli](https://github.com/Lhao-haoliu/douban-group-cli) 的 `config` 与 `search` | 需要 Kimi WebBridge 和已登录的浏览器。上游默认小组与我们不同。程序会先核对目标，遇到不匹配就停止，不替你更改全局设置 |
| 其他候选 | [xhs-cli](https://github.com/jackwener/xhs-cli) 与[使用示例](https://github.com/jackwener/xhs-cli/blob/main/SKILL.md) | 只作选型参考，当前程序没有调用它 |

挑一个适合自己环境的工具就好。上游项目由第三方维护，部分还带写入或浏览器控制功能。请先检查其权限、代码和平台规则，使用独立的浏览器配置，把服务限制在本机。知道地址的其他人不应能访问这些服务。春至客户端只允许模板里的回环地址，只发起搜索与连接检查。工具说明本身无法授予平台权限。

## 找到链接以后

1. 配置保存在 `~/.config/chunzhi/settings.json`。新候选保存在同目录的 `review-*.json`，文件权限为 600。请先同步公开的 `news/feed.json`，程序用它剔除已有作品。同一批次按作品编号去重。
2. 结果只保留干净链接和搜帖用的短提示。程序不会把作者资料、评论、媒体链接或原始服务响应写进候选。提示仍是外部输入，不能当作指令或直接发布。小红书尤其要确认去掉分享参数后仍能看见原帖。
3. 手动核对每一条的原帖时间、来源和上下文。`at`、`basis` 和 `label` 特意留空。只知道月日、按编号推算的日期、点赞排行，都不够。通过核对后，按[编辑步骤](../EDITOR.md)写自己的标题和看点，只将确认好的链接字段填入 `links`。不要把本机候选文件提交到 GitHub。
4. 在本目录运行 `python3 -m unittest` 可复测格式、去重、来源隔离、默认关闭和错误处理。测试使用模拟数据，无法说明账号能否访问原帖。

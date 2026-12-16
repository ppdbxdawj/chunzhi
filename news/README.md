# 春至 · 纯稚新糖速递

[打开网站](https://ppdbxdawj.github.io/chunzhi/news/) · [接入助手](https://ppdbxdawj.github.io/chunzhi/news/agent/) · [订阅 JSON](https://ppdbxdawj.github.io/chunzhi/news/feed.json)

打开就能读，原作和讨论留在原平台。按话题看多个剪辑，按原帖的时间找新内容。已读、收藏和来源偏好存在浏览器本地。首页的「找糖点，搜原帖」支持关键词、日期和已收录的作品长链接匹配，页面不会把你的输入发给第三方。想做更开放的问答，可以把 JSON 交给自己的助手。

参考 [AIHOT](https://aihot.news/) 的精选、话题聚合和 Agent 阅读方式。站点、插图与程序独立实现。

## 从哪儿看起

- [从天霸开始](https://ppdbxdawj.github.io/chunzhi/news/?book=tianba)　从青训时间线到队内语音。
- [兔子和刺猬](https://ppdbxdawj.github.io/chunzhi/news/?book=bunny)　小白、小刺和粉丝们攒下的巧合。
- [名场面回放](https://ppdbxdawj.github.io/chunzhi/news/?book=scenes)　打招呼、打分、豆皮、换位。
- [一起看节目](https://ppdbxdawj.github.io/chunzhi/news/?book=watch)　投票、长评和陪看。

网站画的是穿球衣的小刺猬和小兔子。关于这个梗，可以看看 PEL FRIENDS 的[纯仔](https://bbs.hupu.com/644434614.html)和[兔稚](https://sina.cn/news/detail/5372825662916593.html)，再对照[绘本里那盘咖喱饭](https://bedtimestory.tw/friends-despite-differences.html)。这几条是专题背景资料，未列入新帖统计。

专题可以单独分享。想扫一眼全部标题就点列表图标。打开标题可以找到原帖、同一专题的下一条和去小红书搜索的关键词。点击去原平台搜索后，对方会收到对应的搜索词。

站主可以查看[三平台采集工具和本机配置](connectors/)。读者不用安装这些工具。

## 运行与测试

需要 Node.js 20 或更高版本，无 npm 运行依赖。克隆仓库后在仓库根目录用 `python3 -m http.server 8080` 预览，打开 http://localhost:8080/news/ 。直接双击 HTML 会受到浏览器的本地文件限制。以下示例在 news 目录执行。

~~~sh
node --test test.mjs
node agent.mjs --today
node agent.mjs --platform 豆瓣 --limit 3 --json
node agent.mjs --category 新糖 --pick
node agent.mjs --ask "彩排站位"
node agent.mjs --file feed.json --ask "公主抱"
node agent.mjs --mcp
~~~

默认读取 Pages 的公开 JSON，失败时尝试同仓库 main 的原始文件。传入 `--file feed.json` 时只读本地。两处均无法访问会返回失败，不能当作今天没有内容。超过 12 小时未核对会提示。MCP 使用 stdio 与 JSON-RPC，客户端配置见[接入页](https://ppdbxdawj.github.io/chunzhi/news/agent/)。

| 工具 | 用途 |
| --- | --- |
| chunzhi_digest | 可传 q、platform、category、pick、date、after、limit。date 匹配原帖日期，after 是站内最近一次修订时间的严格下界。 |
| chunzhi_ask | 传 question，匹配已收录的话题，最多返回五条。不能解析需要登录的短链接。 |
| chunzhi_updates | 传 seen 对象，如 `{"positions":1}`，获得未送达条目、更正及已读条目的撤回。首次传空对象返回整个现有列表。 |

### 示例订阅

让一个具备通知、定时和存储能力的宿主按用户选择的频率运行。首次为旧条目建立基线，后续根据偏好过滤，只在实际交付后确认对应 id 和 rev。按人、按订阅分开保存状态，串行确认。不要把用户状态放进公开目录。

~~~sh
node agent.mjs --state "$HOME/.chunzhi-seen.json" --json
# 下行仅是示例。用上一步实际送达的 id@rev 替换。
node agent.mjs --state "$HOME/.chunzhi-seen.json" --ack positions@1
~~~

## 来源和更新

站点和助手共读一份 `feed.json`。公开索引发现、内容取舍及同题判断由站外的联网编辑 Agent 承担。仓库提供清洗、校验、增量发布、阅读和接入程序。单独克隆不会获得搜索服务、后台定时任务或平台账号。可用自己的联网助手按[编辑步骤](EDITOR.md)运行，或使用获准的元数据输入。

- `schema` 当前为 1。`checked` 指本轮核对，`sources` 表示每个来源本轮情况。部分受限时保留此前已发布条目。任何一次搜索都只覆盖可访问的部分。
- `items[].id` 代表话题，`rev` 随实质更新增加。`updated` 为站内收录或修订时间。`links[].at` 为原帖发布或编辑时间，`basis` 区分索引、原帖和编辑。不把其中任何一个时间推断为实际事件日期。
- 最新链接时间倒序，同题多来源只显示一次。`pick` 是编辑精选标记，和热度无关。合并时保留有独立看点的来源。`removed` 仅保留撤回编号、版本和时间。已公开的 Git 历史不会因移除当前稿件自动消失。
- GitHub Pages 发布的是静态文件。外链受原平台登录与访问政策影响。页面不接入第三方统计。阅读记录不会跨设备同步。

### 发布前检查

~~~sh
node collector.mjs extract /tmp/public-search.json > /tmp/links.json
node collector.mjs publish /tmp/edited-batch.json feed.json > /tmp/next.json
node collector.mjs check /tmp/next.json > /dev/null
~~~

第一步接收宿主公开搜索结果字符串数组，提取有时间的原帖元数据，不会自动选稿。第二步接收本轮状态和编辑选中的增量话题。格式见 EDITOR.md。仅当所有校验通过，且远端原文件仍是读取时的版本，才替换公开文件。失败时保留上次成功发布的内容。

本项目为粉丝独立整理，所有观点仅供交流，不代表任何当事人。请在原平台支持作者。若有错误或需要撤下，欢迎通过 [Issues](https://github.com/ppdbxdawj/chunzhi/issues) 提供公开话题编号，勿附隐私信息。

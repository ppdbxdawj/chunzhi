# 让春至把小报发到自己的群里

想在早饭时补昨天的帖子，就选日报。只在周末有空，选周报。想知道之前收藏的话题有没有补上另一个视角，可以用增量提醒。

## 不开电脑也能收

[先在手机上选平台](https://ppdbxdawj.github.io/chunzhi/agent/push/#setup)。没配置口令、没开定时的群不会收到消息。群主只需设置一次。读者收到邀请后按所在平台订阅，随时可以静音或退群。

1. 从下表选一个平台。使用个人仓库时，先同步整个仓库与 [Actions 文件](../.github/workflows/chunzhi-push.yml)。`news/dispatch.mjs` 是兼容入口，实际逻辑位于 `services/notification/`，不能只复制 `news/`。工作流使用 main 分支，读取该分支的公开索引。
2. 在自己管理的仓库 Settings → Secrets and variables → Actions → Secrets 里创建密钥。切勿把密钥、群机器人地址、后台截图或任何私人信息写到代码、Issues、公开网页、群公告和 Variables。
3. 打开 Actions → 春至小报 → Run workflow。用 main 分支，选 preview 只会在日志预览公开刊物。选一个真实平台并在确认框填“试收一条”会立刻向该目标发送一条测试消息。先在测试群检查。别在正式群反复点。
4. 到同一设置页的 Variables 新建仓库变量 `CHUNZHI_ROUTES`。例如只收飞书日报填 `feishu=daily`。也可填 `douyin=weekly,feishu=daily,pushplus=daily,wecom=weekly`。该变量只填平台和频率，加入新群时保留还要用的项目。每个平台最多绑定一个接收目标。修改频率直接改变量即可。删除某一项暂停该渠道，删除整个变量暂停所有定时发送。停用后还应删除不再使用的密钥，必要时在平台撤销。已经开始的运行需在 Actions 单独取消。
5. [定时任务](https://github.com/ppdbxdawj/chunzhi/actions/workflows/chunzhi-push.yml)计划在北京时间每天 09:17 发前一自然日的日报，周一同一时刻发上周周报。GitHub 可能延迟或漏跑，公开仓库长期无活动可能停用日程。无内容跳过，数据未检查到期末则拦截。项目不投递采集脚本的原始结果，只使用已经公开的话题。每次只对每个目标尝试一次，重跑相同任务不会再发。托管运行器之间没有本机持久记录，不能保证跨独立运行绝对去重。失败会在运行记录标红，先核对平台是否已收到。
6. 有公开招募意愿时，站主可另行在 [invites.json](agent/invites.json) 设置正式邀请。仅发布经过群主同意的邀请，不要填任何密钥。默认四项为空。微信请把推送加生成的限时公开订阅码放在 `news/agent/wechat-invite.png`，把 wechat 一项设为 `{"image":"wechat-invite.png","mode":"daily","until":"2027-01-01T00:00:00+08:00"}`，将时间换成实际有效期。douyin、feishu、wecom 可用相应平台的群邀请，设置 url 或同名的 -invite.png 图片，其余字段一样。到期后停止展示。停止招募请把对应项恢复为 null，在平台撤销邀请，并移除公开图片。文件历史可能保留旧邀请。公开群二维码可以转发，私人群勿填。已有订阅需在原平台退出。

### 目标和权限

| 接收方式 | Actions 密钥名称 | 说明 |
| --- | --- | --- |
| 飞书 | `CHUNZHI_FEISHU_WEBHOOK`、可选 `CHUNZHI_FEISHU_SECRET` | [添加自定义机器人](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN)。建议开启签名校验，关键词用“春至”。 |
| 抖音 | `CHUNZHI_DOUYIN_TOKEN`、`CHUNZHI_DOUYIN_CONVERSATION_ID` | 由公开群群主在[字节官方说明](https://github.com/bytedance/douyin-im-group-open-capabilities)找到内测申请。开放与否以平台回复为准。使用获批的 access-token 和该群的 conversation_id。按官方错误表将正文控制在 500 字以内，去掉外链。接口每天每群至多 10 次，手动测试和其他服务也算。 |
| 个人微信 | `CHUNZHI_PUSHPLUS_TOKEN`、`CHUNZHI_PUSHPLUS_TOPIC` | 通过第三方[推送加](https://pushplus.plus/doc/function/more.html)收取。发件人需实名。先用专用消息令牌，群组编码填 self 只发给自己。正式推送前改为真实群组编码，推荐 chunzhi，不要把 self 作为群组名。核对渠道、消息规则、[额度](https://www.pushplus.plus/doc/guide/use.html)和成员。只有接口返回成功且带流水号时记为已受理，最终结果到推送加后台确认。平台能接触订阅和消息数据。 |
| 企业微信 | `CHUNZHI_WECOM_WEBHOOK` | [在目标企业微信群添加群机器人](https://cloud.tencent.cn/document/product/1759/128391)。与普通微信群不同。 |

如需自建服务、按小时追更或发到其他平台，使用下面的程序。定时运行与自建程序请勿绑定同一目标和同一刊期，以免重复。

## 先在自己电脑上预览

需要 Node.js 20 或更高版本。保留仓库里的整个 news 目录，在这个目录下运行。发送程序复用小报和 Agent 的查询逻辑，无需安装额外的运行依赖。

~~~sh
node notify.mjs --mode daily --file feed.json --dry-run
node notify.mjs --mode weekly --file feed.json --dry-run
node notify.mjs --mode updates --file feed.json --dry-run
node notify.mjs --mode daily --date 2026-12-15 --pair --file feed.json --dry-run
node notify.mjs --mode weekly --date 2026-12-15 --file feed.json --dry-run --json
~~~

这些示例都不联网，也不创建投递记录。省略 `--dry-run` 仍然只预览。去掉 `--file feed.json` 才会读取网站的最新公开快照，失败时尝试同一仓库的备用地址。即使配置好了机器人，不加 `--send` 也不会向它发请求。

| 选项 | 会收到什么 |
| --- | --- |
| `--mode daily` | 默认看昨天。最多摘三条，附整期链接。 |
| `--mode weekly` | 看上个自然周，周一到周日。最多摘五条，附整期链接。 |
| `--mode updates` | 追还没送过的新话题、已送过话题的补充和撤回。一次最多五条。 |
| `--date YYYY-MM-DD` | 日报看指定日期，周报看这一天所在的整周。增量只追在这天有原帖的话题，与不指定日期的订阅分开记。 |
| `--pair` | 只发双人选集。选集里也有二创和回看。点进整期链接后，网站会显示这一期的所有内容。 |
| `--json` | 输出预览结果或投递状态，方便自己的程序读取。 |

日期按北京时间计算。日报和周报按原帖发布或编辑日期整理，抓到一支新剪辑，不代表两个人当天有新互动。这里仅统计 feed.json 里的公开话题，日历、赛果和资料库不另发。站点有时只能查到公开索引，受限平台和上次核对时间会写在消息末尾。

日报和周报没有匹配项时不发。指定的日期还没过完、或者快照核对时间还没到期末时，可以先预览，正式发送会停下。已经发过的同一期，即使后来补了帖子也不会再发一遍。要接收后续修订，可以另开一份增量订阅。

增量提醒第一次运行会从已有内容里挑最早收录的一批，**也包括旧帖**。运行前请先预览，避免刚接入就把旧内容发进群里。已经送过的内容撤回后优先提醒，接着按站内收录或修订时间由早到晚发送。控制台提示还有几条时，下一次运行会接着发。一次运行只向一个目标提交一条消息，不自动循环或重试。

## 选一个接收目标

只在运行机器的私有环境或服务管理器中设置所需的变量。不要写进仓库、网址参数、网站前端、工单或命令行参数。机器人完整地址本身就是凭据。程序使用纯文本，每条最多 1840 个 UTF-8 字节，不拆开半条话题。群里的人能看到消息内容和公开链接。

| `--target` | 需要的环境变量 | 接收端如何确认成功 |
| --- | --- | --- |
| `webhook` | `CHUNZHI_WEBHOOK_URL` 设为自己的 HTTPS 地址。可选 `CHUNZHI_WEBHOOK_TOKEN` 作为 Bearer 令牌。 | HTTP 204，或 HTTP 2xx 且 JSON 中 `ok` 为 true。 |
| `douyin` | 上表中的抖音两项密钥。 | HTTP 成功且 data.error_code 为 0，冲突状态拒发。 |
| `pushplus` | 上表中的微信两项密钥。 | 接口受理时为 queued，以后台投递结果为准。 |
| `wecom` | `CHUNZHI_WECOM_WEBHOOK` 设为企业微信群机器人的完整地址，域名为 qyapi.weixin.qq.com。 | HTTP 2xx 且 `errcode` 为数字 0。 |
| `feishu` | `CHUNZHI_FEISHU_WEBHOOK` 设为 open.feishu.cn 下自定义机器人的完整 v2 地址。如果开启了签名校验，还需设置 `CHUNZHI_FEISHU_SECRET`。 | HTTP 2xx，返回的 `code` 或 `StatusCode` 为数字 0。若同时返回，两项都须为 0。 |
| `telegram` | `CHUNZHI_TELEGRAM_TOKEN` 和 `CHUNZHI_TELEGRAM_CHAT_ID`。聊天 ID 可以是带负号的数字，也可用公开频道的 @用户名。机器人须有发言权限。 | HTTP 2xx 且 `ok` 为 true，并返回消息编号。 |

企业微信这里仅指[企业微信群机器人](https://developer.work.weixin.qq.com/document/path/99110)。个人微信可通过第三方推送加订阅。普通微信群自动群发和抖音私信不在支持范围内。飞书机器人若有关键词或 IP 限制，需由群管理员按实际设置确认。可查阅[飞书自定义机器人文档](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot)和 [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)。

自己写接收器时，脚本向指定地址 POST JSON，例如 `{"id":"…","text":"春至 · 纯稚小报…" }`。同一个编号也放在请求头 `Idempotency-Key` 里。请在服务端按这个键去重，持久保存或成功转交消息后再确认。不要在反向代理日志里记录请求头中的凭据或整个机器人地址。发送请求不会跟随重定向。

## 预览自己的订阅，再决定要不要发

先在私有环境里配置好一个目标。下面用企业微信举例。带目标的预览会检查配置，读取这组订阅在本机的进度，不写状态，也不会向机器人请求验证。它能检查要发什么，无法证明机器人已获群内发言权限。

~~~sh
node notify.mjs --mode daily --target wecom --dry-run
node notify.mjs --mode updates --target wecom --pair --dry-run
~~~

**下面这条会向真实的群发送消息。** 仅在核对过群、内容和发送权限后使用。不要把预览和发送两个开关同时传入。

~~~sh
node notify.mjs --mode daily --target wecom --send
~~~

脚本每次运行完就退出。需要自动投递时，由你自己的定时器运行同一条命令。可将日报安排在北京时间每天早上 8 点，周报安排在每周一早上 8 点。调度器要能读取相同的私有环境变量、Node.js 路径和持久化目录。请先核实调度器的时区。想停掉提醒，禁用相应定时任务即可。网页每小时检查一次公开内容，和这台机器何时发消息是两件事。

## 如何避免重复和漏发

- 默认目录为 `~/.local/state/chunzhi-notify`。可以用 `--state-dir` 指定另一个只允许自己访问的持久目录。容器重建后要挂回原目录。不要放在网站根目录或公开仓库下。
- 接收目标、日报或周报或增量、是否仅看双人、增量指定日期分别隔离。状态文件名是摘要，文件内只保留范围标记、刊期和话题版本等信息，不存正文或明文凭据。不同群机器人地址通常会得到新的记录。换地址、换机器或清空目录前，注意可能重发。相同 Telegram 机器人和聊天 ID 复用原进度。
- 日报按日期、周报按该周周一去重，增量按话题编号和版本去重。只有本批实际送出且得到确认的版本才会记入进度。若缺少可用数据、文件校验失败、平台拒绝或回执无法识别，脚本不会确认这批。没有变化时不会发空消息。命令行出错会返回非零退出码。
- 同一组订阅通过本地独占锁防止并发。进度先写入临时文件并刷盘，收到成功回执后再原子替换旧文件。进程被强制终止时可能留下 `.lock` 或 `.tmp`。确认原进程已经停止并核对群内最后一条消息之后，再处理对应的残留文件。不要删掉已提交的 `.json` 记录。多台机器各用自己的目录时不会互相拦截。
- 接收端确认只说明平台接收了请求，无法保证每位群友都看过。请求超时、机器人已经接收但回执丢失、确认后本地写盘失败，都可能导致下次重复。先在群里核对再处理。自建接收器可以通过幂等键进一步减少重复。脚本不会为第三方群机器人承诺绝对只发一次。

## 离线测试

~~~sh
node --test notify.test.mjs
~~~

测试在临时目录里造数据，用模拟 HTTP 回执覆盖机器人签名、失败重试、并发、双人过滤和去重。不会读取你的真实机器人配置，也不会向群里发消息。

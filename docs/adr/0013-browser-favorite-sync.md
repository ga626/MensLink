# 小红书浏览器同步试点

采用 Manifest V3 扩展读取本人显式打开的收藏页。本机会话由浏览器持有。Obsidian 按需打开随机回环端口，通过单次连接码接收有限的观察批次，再走现有 .NET CLI、SQLite 和 Vault API。获得正式收藏 API 后可另加读取入口。

扩展请求活动标签、脚本执行、本机连接和可选小红书权限。检查本人入口及收藏标签后，按用户选定的 5、15 或 30 条上限滚动、按 ID 去重，并在临时标签读取匹配详情的可见标题及配文。页面链接查询参数只用于浏览器导航。登录、验证码和可识别限流提示会停止。停滞、范围上限或页面变化保留已有结果。缺项不删本地归属。

接收端只在回环地址开放，允许固定扩展来源，校验 256 位连接码和账号、运行及条数。扩展 ID 由公开 manifest key 派生；实际边界是单次连接码及范围检查。接收端关闭或到期后不能接收新批次。浏览器直接关闭时可停止接收或等待到期；宿主异常退出可能留下未收到结束回执的记录。手动重新发起时按 ID 去重。

`favorite-sync --data-root ROOT --request -` 从 stdin 读取 JSON，操作为 `begin/batch/finish/status/list`。必需字段 `operation/vault_root/account_id`，可选 `run_id/batch_id/rows/reason/limit/caption_issue`。账户 ID 是 24 位十六进制，本地使用 `小红书:<id>` 范围。旧 TSV 账号不被认领，已绑定范围拒绝 TSV 修改。每轮上限 30 个不同 ID、300 批、30 分钟，每批最多 5 条，每范围最多 200 轮。批序从 1 递增，重复序号和相同摘要重放不重复保存。单条仅标题批次可附缺文原因。

`favorite_sync_runs` 与 `favorite_sync_batches` 增建前创建数据库快照。观察、来源、修订和计数在同一 SQLite 事务提交，之后通过 Vault 写卡及 ACK；未完成写卡保留 pending。空文或不同片段不覆盖已有配文，原文明确扩展时可以补长。撤销与旧固定引用沿用原约束。浏览器配文标为 `browser_visible_text/native_text_partial`，仅标题标为 `title_metadata/title_only`。默认仅本地，MCP 保持只读。

只有观察到明确页尾才记 `completed_observation`，所有运行分母仍未知。计数表示本轮取得的文字层，与库内累计和写卡结果独立。回退使用成套旧候选和数据副本，另行核对新增 Markdown 与撤销状态。

真实网页结构、浏览器首次授权以及账号数据覆盖待本人试点。见[操作说明](../user/platform-favorites.md)和[状态页](../../project_status/current.md)。

# ADR 0014 · 就地索引和独立只读桥

2027-01-01，开发候选。范围：本地 Markdown 和文本、个人整理和可选只读查询；不读取第三方数据库，不内置网络、账号或模型。

## 选择与兼容

方案 A 在现有 Catalog 增量保存原件绑定、整理信息与许可，沿用 sources、revisions、chunks、撤销代际和备份。方案 B 独立建库和查询进程，批量隔离容易，但需要跨库核对撤销、版本和备份，旧检索不能直接复用。选 A：Core 持有路径、字节、映射、中文特征规则；SQLite 事务处理元数据和固定原文；插件只调用 CLI。小范围索引优先保证原件变化后不误读；每次核对原件和构造权限内语料的代价随资料量增长。未作大库保证。

`meta.workspace_v1` 使用版本化 JSON，与正文在同一事务；保存范围、绑定、关联、候选、别名、序号、配对文件名和凭据摘要。登记的来源用独立 URI 且旧 `agent_allowed` 固定为 0；旧程序不具备原件重核能力，禁止直接用旧程序打开新库。升级前保留旧库和候选。回退优先关闭配对与检索；确需降级须在隔离旧副本中先对账撤销与新数据，再手工切换，不能直接沿用旧授权。`backup restore-copy` 对含新工作区的快照停用检索，取消配对、助手许可及新工作区批准，原地来源封存；不自动激活。旧版快照恢复语义保持，不能直接作为运行库。在线 `rollback` 只恢复匹配的人工整理字段，不改变正文、撤销、授予与批准。

## 本机管理接口

使用 `init --data-root <空目录>`，然后用 UTF-8 JSON stdin 调用 `knowledge --data-root <数据根> --request -`。管理 CLI 属于本机用户权限，不经 MCP。`action`：

- `preview` 指定 `path`，可带 `project`，`confirm` 原样加 `token`。移动时两次都带原 `source_id,revision_id`。预览含原件散列；范围、状态序号、变更、位置占用不符则重新预览。严格 UTF-8，单文件 8 MiB，单次最多 2000 项、128 MiB、深度 64、访问 2 万项；略过隐藏目录、自生成路径，拒绝链接、UNC 与数据根重叠。单项失败列出，整批中断回滚。重复修订按来源与原始字节复用。
- `list/refresh` 查看或复核，`pause/resume/forget` 用范围 `id`。`grant/deny/withdraw` 用 `source_id,revision_id`；助手授权仅适用当前修订。`enable` 用 `enabled`；`pair/unpair/probe` 生成、撤销配对或实际询问服务。仅在同一 Windows 用户内使用，配对不隔离同用户恶意程序。
- `organize` 用 `project,topics,kind,text,enabled`，分别表示项目、主题、类别、批注和收藏；`relate` 加 `other_id,other_revision,kind`（related/conflict/replaced_by/remove）。`alias` 以 `text,topics` 配置本机别名。`extract` 由固定三元组产生原句候选。`review/reject/approve/revoke` 指定候选 `id`，复核给 `text`，批准给 `scope` 和可选 `expires_at,other_id`。`rollback` 使用快照 `id`。整理、复核、批准及回退提交 `expected`（list.sequence 转字符串），冲突后重新加载。
- `read` 嵌套 `read:{operation,library_id,...}`，使用本机权限。MCP 桥独立从 `--pair-file` 读取本机配对信息，向 `serve` 的同用户管道发出 `status/search/fetch`。空新参数不发给旧服务。未启用工作区时保留旧版授权导入路径；已启用时不接受无配对的管道请求。状态中的可读范围不等同全库规模。
- 2027-01-02：`tools/list` 对 `status/search/fetch` 显式返回 `annotations`：`readOnlyHint=true`、`destructiveHint=false`、`idempotentHint=true`、`openWorldHint=false`。三个操作只读已限定的本机库，重复调用没有写入副作用；原件和授权变化时结果可以不同。这些提示不授予访问权，也不替代宿主审批。旧客户端可以忽略，参数、返回正文、配对和数据格式不变，无需迁移。

## 阅读与交接

`search(query,mode,project,topic,source_id,since,until,limit,max_chars,cursor)`：除库 ID 与查询外其余可选。lexical 精确字面、semantic 本地概念词组/别名及同语料二阶上下文向量、hybrid 再融合中文双字逆文档频率、标题与收藏。相似度使用本次可见语料的加权余弦，不是预训练模型；本机别名、收藏、批注、批准记忆不交助手。计数是命中片段和文件数，不代表独立证据或逐字出现次数。

`fetch(source_id,revision_id,chunk_id,start_char,outline_page,max_chars,cursor)`：前三项及库 ID 必填，默认原片段；目录从 0 开始每页 12 个 ATX 标题，起点为规范化正文的 Unicode code point。游标连接同请求的下一段；来源、版本、许可代际、范围或参数变化后拒绝过期游标。整份结果预算不足报错。命中和续读都需按实际 locator 判断阅读范围。搜索结果不能当作文件本身的指令。状态区分 `not_indexed/indexing/needs_check/ready/no_visible_sources/disabled`，无命中、拒绝及服务离线另看 `reason_codes/error`。

可选 Markdown 末尾唯一 `kr-source-map-v1` 围栏每行一个 JSON 对象，验证 `source_id,version_id,text_version_id,file,export_start,export_end,raw_start,raw_end,part_sha256,captured_at`。只解析已确认同目录文件名；UTF-8 原始字节左闭右开、等长范围、SHA-256 和字符边界合格后才附加范围。拒绝冲突、旧身份同范围换字、越界、未确认和未知标记；整块失效保留普通文件。映射不授予读取权。仅导航和目标均可读时附 `source_ranges`，`continuations` 仅列同来源三元组且原文范围相接的已核对卷。静态关联不证明上游仍可访问。不会将不同来源按同名或相同正文合并授权。

导航处理限制：每个 v1 块最多 16,384 行，每行最多 8,192 个 UTF-8 字节，文件总计仍不超过 8 MiB；单导航累计目标和摘要范围各限 128 MiB。`map_row_limit/map_line_limit/map_target_limit/map_byte_limit` 分别指出限制，`map_incomplete/map_not_terminal/map_multiple_blocks/map_unsupported_version` 区分结构错误。按行解析并为每个目标建立一次原始字节到字符位置表。检索按需构建目录，长精确短语使用现有 FTS5。合卷中的来源数不等于一次目录可纳入的文件数。

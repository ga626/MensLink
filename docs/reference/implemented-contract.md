本轮版本和回退口径见 [ADR 0015](../adr/0015-delivery-and-revocation.md)，覆盖早期切片对应限制。

## 2027-01-02 项目连接与持续归档

[ADR 0015](../adr/0015-daily-readers.md) 扩展本机 `knowledge`。写请求带 `expected`（当前 sequence 字符串）：`connect(project)`、`disconnect(id)`、`allow_reader/deny_reader(id,source_id,revision_id)`、`autostart(enabled)`、`unfollow(id)`。独立连接最多 32 个，名称不重复、最多 80 字符。`list` 返回 `readers`（id、name、pair_file）、`auto_start`、`has_pair` 和条目许可 ID；`probe(id)` 仅检查该连接。旧 `probe` 无 id 仍指默认连接。项目桥 `status` 增加非凭据 `connection_id`。离线或失配返回原错误码及不含路径的提示，不新增 MCP 工具或写权限。

`preview/confirm` 加 `kind=follow` 创建或更新持续目录；自动对账先 `check_archive(scope)`，失效时暂停，后以 `kind=sync,scope=范围 ID,path` 预览并携原 token 确认。`pending/review` 分别提示待更新和需复核项；不将旧普通预览升级为持续许可。`shelves` 新增 follow、markdown_only、directory_id，缺省不跟踪。

# 2027-01-01 本地知识合同

新增 `knowledge` 管理接口、只读配对与可选分页、字节映射、人工整理回退。见 [ADR 0014](../adr/0014-local-knowledge.md)。下文旧版限制按各自日期理解。

# 2026-10-30 增量：原件重新关联

`collection-relink`为本机管理入口，支持单个已入库MD/TXT移动后的preview/confirm。后端核对旧位置不存在、任务全部结束、当前不可变修订中的原件hash、指定新文件的字节与预览版本、位置未占用；确认事务保留稳定来源和引用，追加关联事件、取消旧后台代次。不自动改笔记、不启动整理、不修改授权或撤销。`CollectionInput.identity_path`为仅后端设置的可选身份锚点；未使用时JSON不变。新库降级须连同旧候选和旧数据根/快照成对回退。目录、同时改内容、旧版缺hash暂不支持，见 [ADR 0011](../adr/0011-confirmed-source-relink.md)。安装与实际结果另见状态页。

# 2026-10-27 增量：本地提炼与记忆

工作台新增外部输入与提炼与记忆两个层面，保留旧收集、队列、分类、汇总、经验与右侧助手。建议发现页只预检目录元数据，明确确认后读取；可纳入旧报告，新成果固定为 MensLink/提炼成果并排除回流。本地四类候选的摘录与关联范围、人工复核、正式记忆及自动限制见 [ADR 0008](../adr/0008-local-refinement-memory.md)。

新增管理 CLI：memory --data-root ROOT --request -，stdin JSON 操作为 list、approve、revoke。approve 仅从完成任务的已保留条目读取，入参为 task_id、candidate_id、scope、可选 expires_at；不接受调用者替换内容、版本、证据或外发权限。revoke 使用 id 与 expected_revision。拒绝旧 CAS、未复核任务、空范围、过去到期日和撤销后的原地重批。返回 entries 含具体版本及证据，agent_allowed=false。不加入 MCP 工具面。

独立新增 memory_entries 表，保留 p1-v1、旧表和旧数据，旧版本忽略新表可回退；无自动记忆迁移。插件经既有 CLI 访问，不直写数据库。SQLite事务保证记忆保存幂等，宿主在批准前另核对来源及成果文件摘要；它们不是跨文件系统事务。未接入AI、付费账本、常驻服务、完整不可变来源修订接入及失效传播。

# 第一阶段实现合同

协议标识 `menslink-p1/v1`，数据库标识 `p1-v1`。这是当前程序的实现子集；[完整产品范围](../product.md) 仍有未实现内容，不将规划字段当作现行合同。

## CLI

统一入口为 `scripts/dev.ps1 cli <command> ...`，台账命令显式指定 `--data-root`；下面两个选择处理命令例外。

| 命令 | 额外参数 | 当前行为 |
|---|---|---|
| `init` | 无 | 只在空数据目录建实验库；已有文件就拒绝 |
| `preview` | `--root <获准根> --file <单文件>` | 只返回路径、大小和 mtime，不读正文；仅 MD/TXT |
| `import` | `--manifest <预览JSON>`；可选 `--allow-agent` | 复核范围与版本，严格 UTF-8，规范化 LF，原子保存修订、片段、索引和指针 |
| `status` | 无 | 本地库状态、实际 SQLite、能力与 journal 模式 |
| `search` | `--query <字面查询>`；可选 `--max-chars` | 查询当前已发布修订；本地 CLI 可读该库 local_only 来源 |
| `fetch` | `--source-id --revision-id --chunk-id`；可选 `--max-chars` | 按完整身份取固定修订；缺失不替换成新版本 |
| `withdraw` | `--source-id` | 立即撤销可见性并提高策略/索引代际；不删原件 |
| `serve` | 无 | 启动指定库的同用户只读 Named Pipe；Ctrl+C 停止 |

限制：单文件最多 8MiB；UTF-8 BOM 可读，UTF-16/错误 UTF-8 及空白正文拒绝。路径/祖先目录 reparse point 拒绝；读文件期间只共享读取，并核对 Windows 最终句柄落点。预览不隐含目录订阅。再导入不会解除撤销或扩大既有授权，变更授权的 UI/合同尚未实现。

新片段按段落/换行优先，最多 1200 code points，重叠 499，以覆盖最多 500 code point 的跨块字面查询。旧库再次确认导入时只补缺少范围，不删除旧片段或改变已有引用；有新增片段才增加索引代际。旧来源不自动扫描升级；相同正文重复导入已补齐后保持幂等。见 [ADR 0003](../adr/0003-lexical-boundaries.md)。

## 整理助手的最小处理通道

2026-10-26 入口修复：工作台同时打开中栏仓库与右侧助手，独立命令可分别打开。右侧在当前／所选笔记范围上调用同一 `Refinement.preflight/create/control`；预检与确认绑定范围、方式及分类规则，范围变化拒绝旧确认；任务按同一 ID 在中栏审阅，重复打开保留该任务未保存的审阅。助手展示不读取正文、不复制任务或数据库。添加资料仍在中栏展开，沿用 `Host.collectItems → collection-queue → CLI/SQLite → Vault`；已整理笔记的分类／汇总／经验共用现有提炼后端。全局继续仅恢复已有任务，不读取旧待整理记录。显示选项在视图菜单，任务详情原位展开。没有新增数据库格式、依赖或模型连接。

`prepare-selection --request -` 从 stdin 接收 `{"paths":["本地绝对路径"]}`；`verify-selection --request -` 接收 `{"sources":[{"preview":{"root":"…","path":"…","size":1,"modified_ticks":"精确 ticks 字符串"},"raw_hash":"SHA-256"}]}`。无需 data-root，不建库、不索引、不联网；既有 CLI import 的数值 ticks 合同不变。

prepare 返回 `entries/warnings/truncated`，每项含 `name/path/preview/text/coverage/error/raw_hash/text_hash`。成功项含真实正文、LF 规范化 hash 与原始 hash；不支持格式或读取失败项明确缺正文，链接/凭据/程序目录不纳入。上限为 100 个输入、100 份结果、1000 个遍历项、8 层、每份 512 KiB、共 4 MiB；隐藏子项跳过，达到限制显示部分结果。请求最多 128 Ki 字符；插件处理超时 30 秒并支持取消，选择窗口启动超时 12 秒、最长等待 5 分钟。

verify 重新使用 Core 路径、大小、mtime、编码及 SHA-256 检查；变化返回 changed_since_preview，整批尚不写入。全部复核后由插件 Vault API 新建 Markdown；没有跨文件写入事务，后续写失败会报告已保留的文件。收集持久队列通过下节独立管理接口实现；正式管理配对和数据库版本导入仍未接通。

## MCP 与内部读取

`menslink-mcp` 使用官方 SDK stdio；stdout 仅协议，日志到 stderr。只桥接已启动读服务，不自动启动服务、索引、模型或扫描。管道命名由合法库 UUID 构成，限制同用户并设置 5 秒超时及帧大小上限；不监听网络端口。

`tools/list` 在各参数的 `inputSchema` 中给出必填项、默认值、说明及数值界限。只读声明见 [ADR 0014](../adr/0014-local-knowledge.md)。只传必填项即可开始查询；可选参数不需要时直接省略。范围含两端。

| 工具 | 首次调用 | 其余参数 |
|---|---|---|
| `status` | 已配对用 `{}`；未配对旧入口传 `library_id` | 返回可读范围内的状态，不枚举其他库。 |
| `search` | `library_id, query`；非空白查询 1–500 个 Unicode 码点 | `limit` 为 1–20 条，默认 8。`max_chars` 为 1024–24000，默认 6000；旧版基础搜索上限 20000。 |
| `fetch` | `library_id` 及同一命中的 `source_id, revision_id, chunk_id` | `max_chars` 为 1024–24000，默认 8000。默认读取命中片段；从头读传 `start_char=0`。 |

工作区 `search` 可选 `mode=lexical/semantic/hybrid`，默认 hybrid；`source_id, project, topic, since, until` 省略则不加该过滤，采集时间含两端。未配对的旧版基础搜索只做字面查询。`fetch` 可选非负 `outline_page`（0 为目录首页）；固定范围需 `0 ≤ start_char < end_char ≤ 正文长度`，左闭右开。工作区续页以 `next_cursor` 作为 `cursor`，其余参数不变。修改预算或检索条件须从首页重查。

`max_chars` 是整个紧凑 JSON 的 Unicode 码点预算，包含定位和出处，UTF-8 字节数最多为预算四倍。合法预算仍不足以容纳回复时返回 `budget_too_small`。参数越界仍为 `invalid_argument`，不自动截到边界。MCP 对这两种错误增加可忽略的 `hint`，例如 `limit=30, max_chars=300` 时同时说明两者合法范围和可省略的默认值。不回显查询、标识、路径或凭据。未知字段拒绝；权限、撤销、配对错误不附资料信息。IPC、数据库及成功响应不变。

命中绑定 `source_id/content_version_id/revision_id/artifact_id/chunk_id`，含 `source_uri/captured_at/artifact_sha256/locator/text_kind/coverage/citation`。locator 的字符区间零起、半开、按 Unicode code point；行号一起；指向规范化不可变 artifact，不是原件字节。结果为候选证据，分数、摘要可信度和整体覆盖不能由是否命中推导。

典型错误：`outside_scope`、`links_not_allowed`、`changed_since_preview`、`encoding_not_supported`、`empty_text`、`invalid_argument`、`policy_change_requires_review`、`source_withdrawn`、`not_authorized`、`version_not_found_or_not_authorized`、`budget_too_small`、`service_unavailable`、`index_unavailable`。

本阶段未提供正式安装包、Codex 自动注册或私人库接入说明。开发演示与协议探针的真实回执见 [当前状态](../../project_status/current.md)。

## Obsidian 开发预览

`integrations/obsidian` 在独立合成 Vault 中提供三栏工作台，通过 framework-dependent CLI 执行人的 `status/search/fetch`。不改变 MCP 的 Agent 权限过滤；不接入管理写通道。来源清单来自启动器的合成导入回执，来源筛选只作用于当前已返回命中，详情为固定版本的单个片段。复制前重新 fetch，资料正文只写入 textContent。启动、制品摘要及验收边界见 [开发预览](../user/development-preview.md)。

## 开发收集清单

`collection --data-root <root> --request -` 从 stdin 接受 JSON：`operation` 为 `list/add/remove/complete`。`add.items` 含 name/path/kind（file/url/paste）、可选 text/category/is_folder/size；`remove.ids` 移出清单；`complete.updates` 含 id/expected_revision/note_paths。返回 `entries`，每项含 id/input/created_at/revision/state/note_paths；字段 snake_case。写操作在单个事务内完成，修订不符返回 collection_changed 并全部回滚。

每次1–100项，最多1000条；每段文字250000字符、总计1000000字符。输入类型与路径验证；本地位置去重不区分大小写。清单不产生可检索来源和 Agent 权限。SQLite 加表可回退，旧数据不重建；完整管理配对未接入；提炼任务另表持久化。Vault 笔记创建与清单回写分开，回写失败保留成果并提示。

收集接口不再接受 sample 或 demo=true。旧 Demo 字段仅为读取历史记录保留；普通列表不自动生成演示内容。笔记目标限制为 MensLink/ 下的 Markdown；旧开发演示目录不自动迁移或覆盖。

## 整理建议开发接口

`organization-proposal --request -` 接受 `action=classify/experience/summary`、`provider=scenario` 与 `sources[{id,name,path,text}]`；不读取数据库或未选文件。最多20份、单份1000000字符、合计2000000字符。返回 suggestions、sections、evidence 与 disclosure；依据含选中笔记完整正文 SHA-256。

场景适配器嵌入固定合成正文摘要及预置响应；普通资料或已修改正文返回 scenario_not_matched，其他 provider 返回 model_not_connected。结构化接口为后续模型适配器保留，当前没有网络模型、费用或通用对话。

旧 `organization-host` 接口保留兼容，不再挂接跨页置顶审阅。当前产品使用下面的独立任务通道。场景准备见 [原型场景](../development/prototype-scenarios.md)。

## 提炼任务管理通道

`refinement --data-root <root> --request -` 从 stdin 接受 `list/create/save`。任务含 `id/revision/state/payload`；新建为 queued，save 带 id、expected_revision、state、payload。SQLite 在已有 p1-v1 中增建 refinement_tasks，不重建旧库。事务与乐观修订拒绝旧写入；取消终态不能复活，完成态仅可更新其批准记录。单任务 payload 最大400万字符，总计600万，最多200任务；上限错误不截断已有任务。

此接口只承担本地开发管理，不在 MCP search/fetch/status 暴露。插件经 processing → CLI → SQLite 写入，插件不直接操作数据库。当前管理配对仍是后续工作。

`refinement-host.js` 冻结用户明确选择的 Vault Markdown 路径、大小和修改时间；预检不读正文。排除隐藏／链接路径、草稿／报告／整理记录、收集任务说明与大文件；每批最多500份、8 MiB，单份512 KiB。确认后逐文件读取，保存 SHA256、摘录和候选并检查点；关闭后未完成任务为暂停。全库覆盖与排除显式呈现，执行失败不生成“全库完成”。默认本地 provider 用原文与关键词，不发送网络请求；scenario 仍只匹配合成正文。

分类确认按 Vault.process 乐观核对正文，在原文件属性写 menslink_category / menslink_tags。逐项写入意图及 after hash 先持久化，重开只认精确版本；部分失败保留已应用项并明确报错，不假称跨 SQLite 与 Vault 原子事务。普通报告先持久化确定目标及摘要，后新建 Markdown；重试仅认同一摘要，绝不覆盖人改文件。报告不重新加入收集清单。

经验候选 ID、正文 version、source_sha256、report_sha256 与批准时间分开持久化；保存报告仍是 candidate。批准前重新读来源和报告，任一变化拒绝旧版本；候选仍不自动成为 Agent 可用记忆。编辑候选正文后须新建任务复核。

自动草稿默认关闭；用户设置输入目录后监听 create/modify，稳定8秒后1–20份合批，每UTC日最多20个自动任务。仅处理之后变更，挂起路径随本地配置保存；按路径/mtime/size 去重，输出目录排除。仅本地模板处理，不自动移动、覆盖或批准；关闭宿主后不运行。没有常驻服务、远端模型或后台下载的声明。

## 下载式收集队列（开发合同）

`collection-queue --data-root <root> --request -` 接受 `list/create/save/pause/remove`。返回 `tasks/paused`；任务为 `id/collection_id/revision/state/payload`。创建带 collection_id、state=queued 和 payload；保存带 id/expected_revision/state/payload。pause 带 paused 布尔值，持久化整个队列开关；remove 只接受终态任务并复核修订。最多1000次任务、单任务400万字符、总计600万字符，超出拒绝而不截断。新增 collection_jobs 与 meta 中暂停开关，兼容现有 p1-v1，提炼任务不混表；回退旧插件时旧功能数据保留，新队列不会被旧插件执行。

状态：queued/running/paused/completed/failed/stopped。终态仅可补充同态元数据，不得恢复执行；重试或重新整理创建新 ID，payload.previous_job_id 关联前次并保留 attempt。CLI 负责持久化/CAS，插件负责受限执行；这不是常驻服务或面向外部 Agent 的管理授权接口。

插件的“加入并整理”才授权读取明确选择的范围、创建任务并启动；旧 collection.add 仅登记来源，安装不自动执行旧清单。未完成队列重载后为 paused，用户继续才读取。全局暂停持久化并涵盖新任务，全部控制不受列表筛选影响；暂停／停止请求在读取后、复核后、创建前、检查点后复核。正在进行的单次 Vault 写入不可回滚；停止等待该写入结束，保留已有成果并终结本次任务，不强杀共享 CLI 或提炼处理。

目录先在既有数量／字节／深度限制内冻结来源及原始 hash，再逐份复核、保存检查点；范围遗漏、空白或任何子项失败都不能把目录标为全部成功。仅有正文的 MD/TXT 或粘贴文字生成 collected_text Markdown；网页位置卡和未解析格式不计成功。新正文固定在 MensLink/收集/已整理，路径绑定 collection_id 与来源路径；写入意图及正文 hash 先持久化，新建或核对完全相同的既有文件，不覆盖人改成果。SQLite 与 Vault 非跨库原子事务，崩溃恢复仍用精确意图保证不重复生成。

任务说明在 MensLink/收集/待整理 和 MensLink/收集/整理失败；带 collection_task 标识。更新用 Vault.process 验 hash，清理前检查 hash；人改说明保留并提示。说明投影写失败不改变实际处理结果，错误可在行内查看。成功仅在已有真实正文且清单回写后提交。历史 organized 不自动宣称满足新正文合同，UI 标记旧记录待核验。

失败包含 code/path/reason/next/retry/detail/stage/at。位置／权限／编码／空白及磁盘问题需处理后重试；不支持格式、未接通网页和范围遗漏需转换或缩小范围后重新添加；未知／占用／超时最多3次有限尝试，不自动无限重试。重试保留旧尝试及已有文件，失败或停止任务仍可打开部分成果。删除任务记录不删除原件或正文。

## 2026-10-28：来源检索与批准有效性

CLI 新增本机 `catalog --data-root … --request -`，请求为 `CatalogRequest`，只经 stdin。`publish/lookup` 限已登记的 collection 原来源与受约束 Vault 成果；`capture` 限持久提炼任务的确认范围；`relocate` 需旧位置消失且新内容等于当前修订；`validate` 核对当前来源指针。`search/fetch/status/withdraw` 复用Catalog；不扩大只读MCP工具。

Catalog事务增加 `source_publications` 表（source/revision、collection、origin、vault_root、note_path、note_sha256）。新正文、chunks、索引、发布映射同事务；文件写入以队列意图连接，失败可恢复。命中增加布尔 `is_current`，固定引用语法不变。来源键隔离Vault与collection；取消收集记录不自动撤销来源，撤销是独立确认动作。

新提炼payload增加 `vault_root`、item及候选source的 `source_id/revision_id`，后端捕获来源文本不依赖客户端声称已索引。`memory approve` 核对来源当前/未撤销、修订raw hash、文件原文与Unicode quote、成果hash；`memory list` 返回派生 `validity=current/stale/legacy_unverified/revoked/expired`，不改写批准历史。旧条目缺少身份不自动晋升；`agent_allowed` 仍为false。新增API不等于管理配对、后台worker或完整派生图已实现。


## 2026-10-30 有界后台与快照增量

`collection-read --data-root … --request -`只接受`operation=request/status/cancel/release`和已有`job_id`，后台范围从已确认清单和任务共同核对，不接受路径。`collection-worker --data-root …`取得同库生命周期锁，处理已请求读取、持久化代次与暂存结果后退出；不写Vault/Catalog，不加入MCP。原件发布前再次复核，暂停取消旧代次，宿主重开后点击继续。设置可关闭后台并恢复前台模式。它不是全部队列的独立常驻调度，详见[ADR 0010](../adr/0010-bounded-background-read.md)。

`backup --data-root … --request -`提供create/list/verify及restore-copy（id、target_root）。仅数据库一致快照；SHA和完整性核对；只恢复不存在的新目录，不激活、不覆盖当前库，所有活动任务暂停且暂存取消。原件、Vault、配置和账号不在覆盖内，完整普通用户恢复仍待完成。

## 小红书收藏、来源卡与整理队列

本节记录 2026-12-09 本地清单及 12-10 统一入队合同。右侧“收集资料 → 平台收藏 → 小红书”的同步设置收纳 TSV 预览、确认和历史卡；中栏“外部输入”展示队列。预览每页 30 条，确认处理全部预览项；历史列表每页 50 条。B 站预留标签，账号在线读取试点目前只实现小红书。使用方式见[平台收藏说明](../user/platform-favorites.md)，历史取舍见 [ADR 0012](../adr/0012-local-favorite-import.md)。

### 管理接口

`favorites --data-root ROOT --request -` 仅从 stdin 接受 snake_case JSON。所有操作要求 `vault_root` 为存在、无链接的本地绝对目录，`account` 默认“本人”，非空、最多 80 个 .NET 字符单位且不含控制字符。`account` 去两端空白后参与范围身份，区分大小写；它不证明平台账号或登录。

| operation | 其他请求字段 | 返回和作用 |
|---|---|---|
| `preview` | `path`：选定 TSV 文件位置 | `{token, rows, duplicates, errors}`；无错误才返回 token，不创建来源或卡片 |
| `commit` | `token`，可选 `path`（须等于预览位置）、`enqueue` | `{cards}`，`enqueue:true` 时返回 `{cards,entries}`。复核基线后整批事务保存；插件据此开始整理或等待正文 |
| `list` | 无 | `{cards}`；仅返回该 Vault/账号备注范围，包含派生 `withdrawn` 状态 |
| `get` | `id, card_version` | `{card}`，返回该范围当前未撤销的指定版本 |
| `enqueue` | `id, card_version` | `{entry}`，将该版本加入现有收集仓库，或返回原有条目 |
| `check` | `id, card_version` | `{ready:true}`；插件每次写卡前复核身份、版本与未撤销，不修改完成状态 |
| `ack` | `id, card_version` | `{acknowledged:true}`；版本及撤销复核后置 `pending=false, previous_version=card_version`；不直接读取或写入 Vault |

预览 `rows` 每个不同 ID 一项，含 `id/title/body/albums/category/note_path/action/coverage`；action 当前为“新增、已存在、补充或更新文字、更新资料”。`duplicates` 只计规范化字段相同的重复行，不能当作同 ID 总行数。`errors` 非空则整批不能确认。

`cards` 每项含 `id/title/url/body/albums/category/note_path/card_version/previous_version/pending/coverage/source_id/revision_id/withdrawn`。版本是 ID、标题、规范 URL、配文、分类、排序去重专辑序列化后的 SHA-256；`previous_version` 是最近 ACK 的卡片版本。`pending=true` 表示卡片写入尚未核对完成，内容可能已经能被本地搜索。撤销状态从 Catalog 来源读取，不凭客户端传入。

### TSV 字段和限制

| 标准字段 | 接受的表头 | 合同 |
|---|---|---|
| `id` | `笔记ID`、`笔记 ID`、`note_id`、`id` | 必需；24 位十六进制，保存为小写 |
| `title` | `标题`、`title` | 必需；1–1000 个 .NET 字符单位，无控制字符 |
| `body` | `配文`、`正文`、`body` | 可选；最多 100000 个 .NET 字符单位，可含换行 |
| `album` | `专辑`、`album` | 可选；最多 200 个 .NET 字符单位，无控制字符；每行一个名称 |
| `category` | `分类`、`category` | 可选；最多 200 个 .NET 字符单位，无控制字符 |
| `url` | `原链接`、`链接`、`url` | 可选；仅接受同 ID 的 HTTPS 小红书 `/explore/{id}` 或 `/discovery/item/{id}` 原页 |
| `ordinal` | `序号` | 可选并忽略；兼容历史三列 |

表头去两端空白，英文别名不区分大小写；标准字段及其别名不得重复，未知列忽略。每条记录列数须等于表头；字段去两端空白。支持双引号包裹的制表符、多行内容和双引号转义。读取要求 `.tsv`、严格 UTF-8，可有 BOM；最多 2 MiB、1000 条逻辑数据记录（带引号的多行配文仍是一条记录），拒绝 NUL、空白文件、UNC 与链接路径。原始字节摘要与规范化文本分开保存。

原链接只接受 `xiaohongshu.com` 或 `www.xiaohongshu.com`、默认 HTTPS 端口、无 userinfo 的同 ID 原页。最终保存 `https://www.xiaohongshu.com/explore/{id}`，不保留输入查询参数/片段，不请求网络验证可用性。输入正文作为资料文本处理，写卡时转义 Markdown/HTML，不执行资料里的指令。

同 ID 的本次标题、配文、分类必须一致，允许多行增加专辑；同标题不同 ID 不合并。标题采用本次值，非空配文及分类更新，空值保留原值；专辑与历史并集后去重排序。未出现在本次清单的收藏保留，不据此删除条目、专辑或判定取消收藏。每个本地范围最多 5000 张卡，合并后的卡片 JSON 最多 12 MiB；超过上限整批拒绝。

### 范围、预览与保存顺序

`scope` 为规范化 Vault 绝对路径转大写、换行与去两端空白的 `account` 的 SHA-256。来源 URI 为 `menslink-favorite:xiaohongshu/{scope}/{id}`，目标路径为 `MensLink/收藏/小红书/{scope}/xhs-{id}.md`。账号备注或 Vault 位置变化会形成另一范围；没有范围改名、自动搬库映射或跨范围合并。本地全库搜索不新增账号备注过滤。

预览 token 存在 SQLite，绑定 scope、文件位置、原始 SHA-256、当前范围所有卡片及 `policy_epoch` 基线，有效期 30 分钟。同范围新的成功预览替换旧 token。确认重读文件并核对基线；旧 ACK、其他提交或撤销造成基线变化即拒绝。预览不创建可检索来源或 Markdown，但可触发增表前数据库快照、表迁移和预览记录保存。

确认持有 writer 锁，并在单个 SQLite 事务内保存卡片、不可变修订、片段、索引和覆盖标记，删除本范围预览；任何冲突不部分提交。标题/配文的索引先提交，再由插件逐卡 `check → Vault 创建/更新 → 读回核对 → ack`。数据库和 Vault 不构成原子事务；`pending` 只能在正常写卡流程核对后视为完成。已有 pending 卡收到不同版本时，通常要求先处理上次写卡。同版本重放可继续。例外为已入队、从未 ACK、无活动整理任务且目标文件和目录都不存在的纯标题卡：取得配文可安全更新。

新卡用 `menslink-favorite v2` 标记固定来源区，兼容读取 v1，包含 ID、`card_version` 与来源区摘要；结束标记后的“我的笔记”尾部逐字保留。更新要求现有来源区摘要正确，且版本为本次版本或最近 ACK 的 `previous_version`。同版本的 v1/v2 内容一致时原样保留，下一次来源版本更新用 v2 展示标题、配文和来源链接；来源区人改、目标占用和版本不匹配拒绝更新。已经 ACK 过的卡片若目标文件消失，按可能被移动/删除处理并停止，不自动在旧位置再建一张。

插件取消只停止后续卡片，当前单次写入可能完成；已提交的数据库与已生成文件保留。重开后从 `list` 的 pending 显式恢复，重写前再次检查撤销；未实现常驻收藏 worker 或自动恢复写卡。常见错误包括 `favorite_preview_expired`、`changed_since_preview`、`favorite_changed`、`favorite_conflict`、`source_withdrawn`、`favorite_row_limit`、`favorite_columns_invalid`、`favorite_quotes_invalid`，路径/编码错误沿用 Core。

### SQLite、证据层与撤销

新增表由 SQLite 适配器集中管理：

| 表 | 关键字段 | 用途 |
|---|---|---|
| `favorite_cards` | `scope TEXT, id TEXT, payload TEXT`，联合主键 `(scope,id)` | 保存卡片内容、目标位置、版本、来源/修订映射与 pending |
| `favorite_previews` | `token TEXT PRIMARY KEY, scope TEXT, payload TEXT, created_at INTEGER` | 预览计划与秒级创建时间；payload 含 `path/hash/baseline/ids` |
| `favorite_evidence` | `revision_id TEXT PRIMARY KEY REFERENCES revisions(id), text_kind TEXT, coverage TEXT` | 为固定修订保留实际文字层和覆盖标记 |

补表前创建一致数据库快照，建表事务保留既有数据，数据库/协议标识不变。CLI 调用 `Catalog`，插件不直写 SQLite；无新增依赖。`collection_jobs` 保存共享整理队列的任务及结果，收藏本文版本和文件 ACK 仍归收藏卡。收藏不经普通文件 `source_publications` 再发布。

仅标题索引为标题自身，命中 `text_kind=title_metadata, coverage=title_only`；有配文索引为 `标题 + \n\n + 配文`，命中 `imported_native_text/native_text_partial`。专辑、分类、卡片说明与“我的笔记”不进入该来源索引。有配文不等于图片、视频、评论或完整教程已取得。标题或配文变化生成/选择相应不可变修订，仅专辑/分类更新可复用修订。固定引用与 Unicode code point 定位不变，历史 excerpt 与 coverage 保持原修订；结果 `title` 是来源当前标题元数据。

全部保存 `agent_allowed=false`，默认 `local_only`；管理接口不开放 Agent 授权，MCP 仍仅 `search/fetch/status`。`MensLink/收藏` 从现有提炼输入全部排除，不自动形成经验或正式记忆。

撤销沿用 `withdraw`/`catalog withdraw`，搜索和历史 fetch 都过滤已撤销来源，同时提高策略代际；再导入、check、ACK 均不能恢复。列表派生 `withdrawn=true`，插件跳过该卡，已有 Markdown 和人工笔记保留。单次 Vault 写入与撤销无法原子锁定：若撤销发生在 check 后，卡片可能已写出，ACK 会拒绝；不把撤销解释为删除本地文件。完整旧库回退必须配套旧程序、安装前数据库副本及 Vault 副本，并另行核对新增数据/撤销。

旧卡检查由插件在预览和确认时执行，只扫描用户指定的库内相对目录，按 `xhs-{24位ID}.md` 文件名匹配；不读正文、不全库搜索。隐藏目录、库根、MensLink 工作目录与链接不接受，最多枚举 20000 项；匹配本批任意 ID 即阻断整批确认，不迁移、覆盖或自动认领。未选择目录不证明旧卡不存在。

### 2026-12-10 入队、整理与分类

`favorite-sync.batch` 和 `favorites.commit` 新增可选 `enqueue`，当前宿主固定传 `true`。收藏、Catalog 来源及修订、运行计数（在线批次）和队列引用在同一事务提交。旧调用默认没有 `entries`；已在仓库的来源引用也会跟随版本更新。重放在线批次按同一序号、摘要及入队选项核对，返回当前状态，不恢复用户已经删除的队列条目。单项历史卡可按版本显式 `enqueue`。本地收集仓库共用 1000 项上限，新项超限时回滚本次事务。

`collection_items.identity_key` 使用 `favorite:<source_id>`，输入为 `kind=favorite`、规范 URL、显示标题和 `favorite{account,id,card_version,source_id,revision_id,note_path,has_body}`。正文只从收藏来源取回。重复入队返回已有条目；新版本保留条目 ID、既有笔记路径与人工分类，状态转为 `collected`，活动任务期间以 `collection_changed` 拒绝冲突。普通 `collection.add` 拒绝手工构造收藏输入；`collection-queue.create` 核对当前条目的输入，普通 `catalog.publish`/`lookup` 不为收藏再建来源。

插件有配文才派发整理任务。宿主核对 `favorites.get` 返回的精确版本，按原 `note_path` 写入文章、读回核对并 ACK。`collection.complete` 在标记已整理的同一次事务内复核来源未撤销、当前修订和文章路径一致，撤销或版本冲突会拒绝本次完成。任务结果保存原文件与来源/修订 ID。只有标题时保留来源元数据和待补正文的队列项。复查成功的纯标题来源卡也可 ACK，此时仍无已整理文章。文章输出中的 `suggested_category` 来自本地默认关键词规则匹配标题和配文，未匹配时为空。

`collection` 新增 `favorite-category`，请求 `id/expected_revision/category`，返回 `{entries}`。分类去两端空白后应为 1–60 个 .NET 字符单位且不含控制字符。仅能更改匹配修订、没有活动任务的收藏。手工结果保存在 `input.category_override`，后续同步保留。按分类显示时取手工值、既有清单分类、规则命中的分类三者中第一个有效值，无匹配则待分类。手工分类不改变来源修订、专辑、Markdown 或检索文本。

浏览器同步使用独立的 `favorite-sync` 管理命令。账号、运行、文本覆盖、兼容回退与验证范围见[浏览器同步设计](../adr/0013-browser-favorite-sync.md)。

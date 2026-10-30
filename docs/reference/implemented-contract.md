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

| 工具 | 当前参数 |
|---|---|
| `status` | `library_id` |
| `search` | `library_id, query, limit=8, max_chars=6000` |
| `fetch` | `library_id, source_id, revision_id, chunk_id, max_chars=8000` |

与完整产品合同的差异：未实现 `scope_ids/mode/required_layers/include_history/cursor` 及 locator 联合输入；没有能力协商、配对 UI 或完整错误分类。只支持本阶段工具 schema，不能把未声明字段传给下层当作有效过滤。未知内部 IPC 字段拒绝；外层通过官方 SDK 请求上下文检查参数名，未知参数返回 `invalid_argument`。

搜索 limit 为 1–20，query 为 1–500 code points；search 预算 1024–20000，fetch 预算 1024–24000。紧凑 JSON 使用支持 Unicode 的安全 encoder，按实际序列化字符数核算，UTF-8 字节不超过预算四倍；放不下完整命中返回 `budget_too_small`。第一阶段减少命中数而不删除出处；尚无分页续取，`truncated=true` 表示需收窄查询或增大预算。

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

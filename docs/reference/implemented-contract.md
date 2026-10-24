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

`prepare-selection --request -` 从 stdin 接收 `{"paths":["本地绝对路径"]}`；`verify-selection --request -` 接收 `{"sources":[{"preview":{"root":"…","path":"…","size":1,"modified_ticks":"精确 ticks 字符串"},"raw_hash":"SHA-256"}]}`。无需 data-root，不建库、不索引、不联网；既有 CLI import 的数值 ticks 合同不变。

prepare 返回 `entries/warnings/truncated`，每项含 `name/path/preview/text/coverage/error/raw_hash/text_hash`。成功项含真实正文、LF 规范化 hash 与原始 hash；不支持格式或读取失败项明确缺正文，链接/凭据/程序目录不纳入。上限为 100 个输入、100 份结果、1000 个遍历项、8 层、每份 512 KiB、共 4 MiB；隐藏子项跳过，达到限制显示部分结果。请求最多 128 Ki 字符；插件处理超时 30 秒并支持取消，选择窗口启动超时 12 秒、最长等待 5 分钟。

verify 重新使用 Core 路径、大小、mtime、编码及 SHA-256 检查；变化返回 changed_since_preview，整批尚不写入。全部复核后由插件 Vault API 新建 Markdown；没有跨文件写入事务，后续写失败会报告已保留的文件。仅更新插件后可用，不等于持久队列、正式管理配对或数据库版本导入。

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

每次1–100项，最多1000条；每段文字250000字符、总计1000000字符。输入类型与路径验证；本地位置去重不区分大小写。清单不产生可检索来源和 Agent 权限。SQLite 加表可回退，旧数据不重建；完整管理配对与持久任务未接入。Vault 笔记创建与清单回写分开，回写失败保留成果并提示。

收集接口不再接受 sample 或 demo=true。旧 Demo 字段仅为读取历史记录保留；普通列表不自动生成演示内容。笔记目标限制为 MensLink/ 下的 Markdown；旧开发演示目录不自动迁移或覆盖。

## 整理建议开发接口

`organization-proposal --request -` 接受 `action=classify/experience/summary`、`provider=scenario` 与 `sources[{id,name,path,text}]`；不读取数据库或未选文件。最多20份、单份1000000字符、合计2000000字符。返回 suggestions、sections、evidence 与 disclosure；依据含选中笔记完整正文 SHA-256。

场景适配器嵌入固定合成正文摘要及预置响应；普通资料或已修改正文返回 scenario_not_matched，其他 provider 返回 model_not_connected。结构化接口为后续模型适配器保留，当前没有网络模型、费用或通用对话。

插件在中栏审阅，应用前复核笔记正文摘要与清单 revision。分类经 Vault API 重命名库内笔记，再通过 collection.complete 更新路径；台账失败时尝试回退文件位置，回退失败报告保留位置。报告保存为新 Markdown，经相同清单接口登记；失败保留已写文件并报告，不伪装事务成功。没有跨 Vault 与 SQLite 的完整原子事务，也没有持久审阅队列。场景准备另见 [原型场景](../development/prototype-scenarios.md)。

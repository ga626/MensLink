# 工程结构

`scripts/install_gate.py` 核对本地回执、PR 检查和已装基线，`scripts/check_install_gate.py` 在离线环境测试拒绝条件。`scripts/verify_candidate.py` 在干净导出中验证同包；`scripts/check_dev_switch.py` 用宿主替身、实际 SQLite 和候选 CLI 检查 `install_dev.py` 的安装、升级与回退。见[切换合同](docs/adr/0015-delivery-and-revocation.md)。

`InPlace.cs`、`KnowledgeText.cs` 负责范围、映射和检索特征；`Catalog.Workspace.cs`、`Catalog.Reading.cs`、`Catalog.Insights.cs` 负责事务、读权限和人工提炼。`Catalog.Readers.cs` 管理项目配对与许可；`daily.js` 管理归档对账调度和只读配置展示，见 [ADR 0015](docs/adr/0015-daily-readers.md)。`knowledge.js` 在原工作台调用管理 CLI；只读桥随开发候选冻结。见[ADR 0014](docs/adr/0014-local-knowledge.md)。

浏览器同步由 `integrations/browser` 的 Chrome/Edge 扩展发现收藏并读可见配文。`integrations/obsidian/favorite-sync.js` 创建限时回环接收并锁定用户选择的条数，`FavoriteSync.cs` 和 `Catalog.FavoriteSync.cs` 管理有界运行、批次与重放。见[同步合同](docs/adr/0013-browser-favorite-sync.md)。

右栏 `favorites.js` 提供平台切换、设置、清单预览和历史卡恢复。`FavoriteSheet.cs` 校验 TSV，`favorites-legacy.js` 对用户选择的旧目录检查同名卡。`Catalog.Favorites.cs` 在同一 SQLite 事务保存收藏、Catalog 修订及 `collection_items` 引用。`collection.js` 和 `collection-queue.js` 复用仓库进度及分类，按当前卡版本读配文。`favorites.js` 在原路径写入一篇 Markdown、保留人工尾注并核对 ACK。B 站目前只提供预留标签。见[清单设计](docs/adr/0012-local-favorite-import.md)及[使用说明](docs/user/platform-favorites.md)。

原件位置增量：`CollectionRelinkContracts.cs` / `CollectionRelinkStore.cs` 经CLI管理入口实现单文件预览、字节核对和位置确认，保留首次路径锚点、来源修订与历史任务；中栏详情复用既有表单。见 [ADR 0011](docs/adr/0011-confirmed-source-relink.md)。

后台读取增量：`CollectionReadContracts.cs` 与 `CollectionReadStore.cs` 保存已确认任务的有界后台请求、代次与暂存结果；`CatalogBackup.cs`/`BackupContracts.cs` 提供数据库一致快照、核对及新目录恢复。CLI进程只调用Core限定读取，Vault发布仍归插件API。见 [ADR 0010](docs/adr/0010-bounded-background-read.md)。

统一来源增量：`CatalogContracts.cs` 与 `Catalog.Publications.cs` 将确认后的收集正文、生成路径映射和提炼来源接入同一 Catalog；`MemoryEvidence.cs` 在核心核对文件与原句，MemoryStore 在批准/列出时核对修订及有效性。见 [ADR 0009](docs/adr/0009-catalog-publication-memory-evidence.md)。

本地提炼与记忆：integrations/obsidian/distillation.js 提取可定位原文与显式跨报告线索，复用提炼任务的逐条审阅与成果发布。MemoryContracts.cs、MemoryStore.cs 与 CLI memory 管理正式记忆及撤销；独立增建表，不自动迁移旧批准记录，不改变只读 MCP。见 [ADR 0008](docs/adr/0008-local-refinement-memory.md)。

本文件解释职责；机器检查入口为 [结构清单](config/project-structure.manifest.json)。仅创建实际使用的目录，规划中的目录不放空壳。

| 路径 | 职责与权威 |
|---|---|
| `modules/MensLink.Core/` | 文字读取/范围核查、Unicode 定位、预算与内部 IPC 合同 |
| `adapters/MensLink.Sqlite/` | 样机台账、不可变修订、FTS5、权限和发布过滤 |
| `apps/MensLink.Cli/` | 开发管理命令及只读管道服务；不承担完整插件界面 |
| `integrations/codex/MensLink.Mcp/` | 官方 SDK stdio 桥；只提供三个读取工具 |
| `integrations/obsidian/` | 原生侧栏整理助手、Windows 混选与 Vault 新建笔记；通过 CLI 访问核心，不直写数据库 |
| `tests/` | 核心与协议检查程序；`fixtures/` 只放合成公开样本 |
| `config/` | 工具链、结构及阶段任务清单；不含认证 |
| `scripts/` | 本项目实际可运行的引导、构建、演示与结构检查入口 |
| `docs/` | 公开产品范围、架构/ADR、开发/维护、验证计划和发布准备；历史研究仅本地保留 |
| `.github/` | Issues/PR 模板、只读权限 CI；实际分支保护在 GitHub 配置 |
| `project_status/current.md` | 当前实现、检查结果与下一步的单一入口 |
| `local/` | 忽略的 SDK、NuGet 缓存、研究原始数据、备份、演示库和回执 |

依赖方向：CLI → SQLite → Core；MCP → Core → 内部读管道 → CLI 读服务 → SQLite。Core 不知道 UI 或 SQLite；MCP 进程不打开数据库，不加载模型。

`bin/obj` 是生成物；包锁文件是源码审阅材料。PDF/网页适配器、安装器和平台在线连接适配器尚未创建，待有实际实现再加入结构清单。程序安装根、正式内部数据根与 Vault 是未来运行时目录，不在源码树创建私人资料。

`scripts/package_preview.py` 从干净提交导出并冻结开发制品，`scripts/start_preview.py` 验摘要后创建独立 profile/Vault；`scripts/install_dev.py` 通过 Obsidian CLI 把同一开发候选装入指定实际 Vault，独立数据、备份及回执留本机。它们依赖开发机 Python 与项目 .NET runtime，不构成普通用户稳定安装方案。界面约定见 [DESIGN.md](DESIGN.md)。

`scripts/check_repository.py` 审核受 Git 跟踪的公开文件；`scripts/check_project.py` 检查结构、链接、SDK 和依赖方向。`docs/adr/0003-lexical-boundaries.md` 记录跨块检索、中文输出预算及旧库增补合同。

整理助手：`assistant.js` / `assistant.css` 提供来源选择与入队，`host.js` 对接 Vault 与原生视图，`picker.js` / `picker.ps1` 提供可取消的 Windows 文件 / 文件夹混选；`processing.js` 调用 CLI，`SelectionPreparation.cs` 集中处理限定范围发现、正文与生成前复核。范围见 `docs/user/frontend-prototype.md`，取舍见 ADR 0005。

收集仓库：`collection.js` / `collection.css` 是中栏管理视图，`CollectionContracts.cs` 定义清单合同，`CollectionStore.cs` 集中事务持久化。`collection` CLI 通过 stdin 管理清单，插件不直写数据库；列表与可检索来源分离。见 ADR 0006。

设置与状态：`integrations/obsidian/workflow.js` 显示保存方式和真实连接状态；`tests/obsidian/workflow.test.js` 验证未接入能力不出现无效配置。

场景原型：`OrganizationContracts.cs` 定义建议合同；CLI 的 `ScenarioOrganizationProvider.cs` 只重放匹配合成正文的响应。`organization.js` 与 `organization-host.js` 负责正常 AI 入口、中栏审阅、范围复核与 Vault 应用。`tests/fixtures/scenarios/` 保存合成资料和响应；`scripts/prepare_scenarios.py` 通过正常接口准备待整理／已整理状态，不向产品加入演示按钮。

独立提炼：`refinement.js` / `refinement.css` 提供独立主入口的任务、范围预检和同页审阅；`refinement-host.js` 连接 Vault、本地原文／场景提供方与耐久检查点。`RefinementContracts.cs` 和 `RefinementStore.cs` 定义管理状态与 SQLite CAS 持久化，CLI `refinement` 为唯一存储入口。`tests/obsidian/refinement.test.js` 覆盖真实 CLI、恢复、冲突、报告、批准和自动草稿。新成果不混入收集列表，原生笔记仍为阅读主体。

下载式收集队列：`collection-queue.js` 处理逐文件检查点、单项／全部控制、失败分级及幂等正文发布；`CollectionQueueContracts.cs` / `CollectionQueueStore.cs` 提供独立 collection_jobs 表及全局暂停开关，CLI `collection-queue` 是唯一存储入口。`tests/obsidian/collection-queue.test.js` 验证真实 SQLite、正文成功、混合失败、暂停停止竞争、重载和人改保护；任务说明排除出提炼输入，旧清单不自动读取。

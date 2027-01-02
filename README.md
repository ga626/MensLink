# MensLink

日用开发候选：按项目独立授权只读连接、按需恢复服务、在确认的 Markdown 目录内持续更新本机索引。见[操作步骤](docs/user/local-knowledge.md)与[迁移边界](docs/adr/0015-daily-readers.md)。不自动注册或扩大助手权限。

当前入口：[独立开发与交付计划](docs/plans/knowledge-delivery.md) · [工作台操作](docs/user/local-knowledge.md) · [验证和升级](docs/development.md) · [本机状态](project_status/current.md)。默认只用本机 Markdown，不需要启动或安装 KR。仅授权连接时才提供只读桥。开发版默认先本地验证、开获批 PR、通过对应提交的两项 CI，再按授权安装验收；通过后合并并复验主线。例外见[开发规范](docs/development.md)；以下分日期描述保留历史限制。

2027-01-01 本地开发候选新增中栏「本地知识」，支持原地索引、中文检索与固定续读、批注和记忆复核、独立只读配对。参见[操作与合成验收](docs/user/local-knowledge.md)。当前安装不随源码更新。以下为原有功能与早期记录。

在右侧 **收集资料 → 平台收藏 → 小红书** 选条数并发起同步，或在同步设置中预览导入已有 TSV。中栏 **外部输入** 汇合整理进度：有配文的收藏整理为原生笔记，只有标题的留在待整理。仓库支持本地规则分类与手工改类。B 站预留标签；小红书真实账号与页面覆盖待单独验证。见[平台收藏操作说明](docs/user/platform-favorites.md)与[安装状态](project_status/current.md)。

2026-10-30开发版新增单文件原件移动后的预览与确认关联，保持来源身份和历史引用；已安装并在实际Obsidian用合成原件验过。入口是“外部输入→展开任务详情→重新关联原件”，范围和恢复限制见[操作说明](docs/user/frontend-prototype.md)与[状态页](project_status/current.md)。完整备份/恢复切换仍待完成。

2026-10-30开发版已接入有界后台读取与数据库快照核验/新副本恢复；当前安装及未验项见[状态页](project_status/current.md)。后台不写Vault，重开后继续时才复核发布；数据库快照不包含原件和Vault笔记。

2026-10-28 开发增量开始贯通收集正文、Catalog修订、搜索与提炼/正式记忆证据。现状与未完成阶段见[执行台账](docs/plans/implementation-route.md)和[当前状态](project_status/current.md)；开发实现不等于已安装或正式发布。

为人和 Agent 提供有来源、版本和定位的本地知识。产品以 Obsidian 为主界面，以 Codex 为首个 Agent 接入方；用户先自行安装两个宿主，MensLink 不捆绑宿主。

**当前有维护者自用开发候选与本机安装工具，没有公开稳定版本。** 本机已搭建的范围与实际检查见 [当前状态](project_status/current.md)，执行顺序见 [验证与原型计划](docs/plans/validation-prototype-github.md)。Windows 10 22H2 x64 与 Windows 11 x64 是产品目标；支持情况只按真实回执填写。

2026-10-27 增量原型将中栏分为“外部输入 / 提炼与记忆”。保留收集和右侧助手，新增四类本地候选、每条人工复核、成果保存和独立记忆批准/范围/到期/撤销。按用户选择暂不连接付费 AI，本地关联仅对照显式标签和重复原句；不宣称语义综合。最新操作见 [本地流程](docs/user/frontend-prototype.md)，其余下文保留此前阶段说明。

本轮先看 [收集与提炼原型](docs/user/frontend-prototype.md)：右侧恢复“收集资料 / AI 助手”双入口，直接选择电脑资料、网页链接或粘贴文字，保留待加入清单；AI 页预检当前／所选笔记并跟踪真实任务，按同一身份在中栏审阅。中栏“待整理／已整理／整理失败／提炼整理”保留，视图菜单可打开共享输入的宽收集表单。混选收集、UTF-8 MD/TXT 正文整理、持久队列及新建 Markdown 真实可用；提炼页支持库内笔记范围、暂停继续、报告审阅和逐条经验批准。本地原文整理不调用模型，场景响应仅匹配合成资料。历史模板及其他模块保留用途和边界说明；网络模型、媒体解析、同步和 Codex 配对仍未接通。

## 本阶段可以做什么

- 对单个 MD/TXT 文件做元数据预览，再确认导入；当前只支持严格 UTF-8。
- 保存独立来源和不可变文字修订，进行中文短词/字面检索，取回带字符及行号定位的文字。
- 用只读管道服务和官方 SDK 的 MCP 桥提供 `search/fetch/status`；默认私人来源不返回给 Agent。
- 对重复导入、版本变化、范围、预算及撤销进行本机合成样本检查。

新增 [Obsidian 开发版](docs/user/development-version.md)：可在指定实际 Vault 选择资料、加入整理队列并生成普通 Markdown，支持暂停、继续、停止和失败原因。完整插件管理、PDF/网页解析、语义检索、平台同步、稳定安装升级、正式记忆与规则模块仍待实现。完整计划中的接口字段不代表当前程序已经支持。

## 本机开发

开发机需要 Windows x64、PowerShell 和 .NET SDK。SDK 可装在本项目 `local/`；普通用户未来安装产品不需要 SDK、Python、Node 或 KnowledgeRadar。

```powershell
# 本机已经准备好项目 SDK 时跳过此步；首次下载可传 -ProxyUrl。
.\scripts\bootstrap.ps1
.\scripts\dev.ps1 restore
.\scripts\dev.ps1 build
.\scripts\dev.ps1 test
.\scripts\dev.ps1 mcp-test
.\scripts\dev.ps1 demo
```

`restore` 使用锁文件。演示只读取 [合成资料](tests/fixtures/knowledge.md)，每次生成独立 `local/demo/` 测试库，不使用个人 Vault 或账号。`mcp-test` 使用官方 SDK 客户端测试本产品桥与读服务；不自动配置 Codex，也不证明 Codex Desktop 原生接入已验。

具体命令与未支持字段见 [实现合同](docs/reference/implemented-contract.md)。工程规则见 [AGENTS.md](AGENTS.md)，协作说明见 [CONTRIBUTING.md](CONTRIBUTING.md)，架构与取舍见 [文档索引](docs/README.md)。

## 数据与许可

源文件不移动、不改写。运行数据只进入显式指定的数据根；开发演示数据位于忽略的 `local/`。将片段交给远端 Agent 也属于外发，CLI 导入默认 `local_only`，只有显式 `--allow-agent` 的来源才经 MCP 返回。[隐私与安全边界](docs/user/privacy.md)。

自有代码采用 [MIT](LICENSE)。第三方包及运行时有各自许可证，锁定版本与分发审查见 [维护台账](docs/maintainers/dependencies.md)。历史研究与本机证据留在本地。问题反馈见 [支持入口](SUPPORT.md)，漏洞使用 [安全入口](SECURITY.md)。当前没有正式下载或 Release。

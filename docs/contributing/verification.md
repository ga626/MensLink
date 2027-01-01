# 定向验证与证据

安装前检查：`python -X utf8 scripts/check_install_gate.py -v` 使用合成 GitHub 响应和临时回执，覆盖 PR 身份、最新运行、缺失/跳过任务、验证日志变更、升级基线、样式例外及查询失败。真实部署需按[开发规范](../development.md)用同提交、已验清单与匹配的旧包；离线测试不能代替 PR CI 或用户验收。`check_dev_switch.py` 仅在进程内替换预检和 Obsidian 响应，避免尚未生成的回执自我依赖；真实命令行没有测试绕过参数。

交付门：`python -X utf8 scripts/verify_candidate.py --label <已冻结标签>`。从相同提交另行归档，核插件文件和清单，运行结构、开发切换和整个 Node 套件。Windows `foundation` 复用锁定还原的缓存并执行非交互套件；仅真实选择窗口在本机执行，CI 无法验用户桌面。CI 无需 KR、真实账号、Vault 或配对密钥。敏感回执不得进入 CI 制品。`repository` 与 `foundation` 名称绑定主线保护，改名须先让新门槛成功并单独核准切换。

平台收藏：新增 `favorites.test.js`（真实CLI/SQLite）、`favorites-projection.test.js`（Vault写卡恢复/人改/撤销/取消）、`favorites-ui.test.js`（预览确认与账号列表切换）。核心读取/查询改动另跑Core、SDK只读回归和已有收集/提炼/工作台检查。冻结候选后Node用同一CLI；真实Obsidian只导入两张合成卡，检查同ID补文、批注保留、搜索旧引用与重载。未登录账号、未验证在线同步，不扫描历史私人收藏。

原件重新关联：collection-queue.test.js增加实际CLI/SQLite的移动→预览→确认→更新链、两次移动、历史引用、hash/位置/活动任务冲突、过期/伪造预览、撤销、人改和快照审计恢复。workflow.test.js增加二次确认、输入保留、编辑失效及行内错误/取消。无MCP执行合同变化；候选冻结后运行受影响插件组与Core，再在实际Obsidian只移动项目合成原件、核对旧对象保留和重载，不用私人原件制造故障。

本地提炼与记忆扩展：构建后沿用 refinement.test.js 与 workflow.test.js，覆盖报告输入防循环、Unicode证据、逐条复核、保存/正式记忆分离、来源/报告冲突、范围/到期/CAS撤销以及本地自动时段与每日上限；collection.test.js 与 collection-queue.test.js 复核原功能。冻结候选后通过 MENSLINK_SELECTION_CLI 指向同一候选 CLI 执行一次完整受影响检查，真实宿主另验新增合成样本、旧对象逐一摘要保留、重载和原生笔记。不读取私人正文或付费调用。

当前提供自用开发候选及指定 Vault 本机部署，没有稳定 Release。实际安装与宿主结果以绑定候选身份的本机回执为准，摘要登记在 [当前状态](../../project_status/current.md)。

| 改动影响 | 最小检查 | 证明及限制 |
|---|---|---|
| 结构/规范/计划 | `python scripts/check_project.py` | JSON、路径、文档链接、任务依赖、基线 SHA；不证明运行能力 |
| C# 或依赖 | `scripts/dev.ps1 build` | 全部工程实际编译；包锁和依赖问题不能以代码截图代替 |
| 文字/存储/权限/查询 | `scripts/dev.ps1 test` | 合成输入的可重复断言；不推出中文总体召回或安全保证 |
| IPC/MCP | `scripts/dev.ps1 mcp-test` | 官方 SDK 客户端到 stdio 桥、管道、查询网关的真实调用；不是当前 Desktop 工具卡证据 |
| 用户命令调用链 | `scripts/dev.ps1 demo` | 从实际 CLI 完成预览、提交、查询和固定版本取回；不是完整插件/安装体验 |
| Obsidian 读取入口 | `node --test tests/obsidian/reader.test.js` 与 `node --check integrations/obsidian/main.js` | 管理操作拒绝、逐字参数、Unicode 上限和固定身份；不代替宿主加载与交互 |
| 整理助手选择与正文 | build 后 `node --test tests/obsidian/assistant.test.js tests/obsidian/picker.test.js tests/obsidian/selection.test.js` | Windows 实际隐藏控制台启动下的窗口可见性、取消/重开、限定展开、UTF-8/错误/预算与原始 hash 复核；可用 MENSLINK_SELECTION_CLI 指定冻结候选 CLI；不替代安装宿主完整操作 |

依赖首次准备或有意修改锁文件后需要 restore；日常构建 `--no-restore`，检查程序 `--no-build`。不在每个提交钩子重建全部产品。PR Actions 的 `repository` 检查公开文件与结构，`foundation` 在 Windows runner 上执行锁定 restore、build、核心与 MCP 检查；不代表 Win11 客户端或真实宿主验收。

回执写入唯一 `local/checks/`、`local/mcp-checks/` 或 `local/demo/` 子目录，包含实际环境、通过/失败和未验范围。修复后标明前次失败和改变，不能覆盖旧失败为成功。交付前核对回执确实存在，并绑定当前源码/锁文件哈希；冻结后记录实际 Git SHA。公开 checkout 缺少本机历史台账时明确跳过，不伪造历史验收。

开发预览按 [启动说明](../user/development-preview.md) 冻结候选，再在独立合成 Vault 验证插件加载、真实检索→fetch→复制、空结果、错误、撤销与窄窗口。截图和剪贴板内容不提交；截图只证明静态呈现，复制后读取刚写入的合成引用才可称剪贴板检查通过。开发制品和回执只留 `local/obsidian-preview/`。

完整插件仍需管理配对、用户编辑竞争与持久任务验收；PDF 要逐页定位；发布要同制品真实环境与远端摘要。设备暂缺可以记录待验，不能用 Windows Server CI 或模拟替代客户端兼容。

收集清单改动：build 后执行 `node --test tests/obsidian/collection.test.js tests/obsidian/assistant.test.js tests/obsidian/selection.test.js`；验证跨进程保留、去重、修订/事务、权限分离和原件保留。冻结候选可通过 MENSLINK_SELECTION_CLI 指定同一 CLI。真实宿主另验中栏/侧栏、视图切换、生成与插件重开；截图不等于用户体验确认。

提炼任务改动：build 后 `node --test tests/obsidian/refinement.test.js tests/obsidian/workflow.test.js`。覆盖真实 CLI/SQLite 乐观修订、状态终态、预检不读正文、逐文件恢复、取消后不发布、来源与报告人改、真实属性写回、报告幂等、逐条批准和自动草稿。冻结后通过 MENSLINK_SELECTION_CLI 指向同一候选 CLI；真实宿主另核对三页隔离、任务操作和原生报告。未跑全库私人资料、远端模型或付费接口。

收集队列改动：build 后 `node --test tests/obsidian/collection-queue.test.js tests/obsidian/selection.test.js tests/obsidian/refinement.test.js tests/obsidian/workflow.test.js`。核验正文成功标准、失败分级、目录部分完成、逐文件检查点、全部暂停持久化、读取中暂停／停止、重试新身份、意图恢复和人改保护。冻结后从同一候选 CLI 重跑；实际宿主另验四入口、行内详情、正常接口创建的合成场景、原生正文、重载保留。不得自动扫描私人库来充当测试。


后台与快照增量：Core检查增加真实独立进程在reading时被终止、同请求接续、活动锁拒绝抢占、确认范围拒绝、代次取消、备份完整性与新副本恢复。进程中断只作用项目测试根的子进程。collection-queue检查增加后台暂存接入、宿主对象停止后后台完成、重开手动继续、原件变化拒绝、暂停和前台回退。冻结后从同候选运行这两组，再核对实际Obsidian的新合成资料、设置快照、数据保留与制品身份；不关闭个人宿主制造崩溃，不把测试对象dispose称作真实Obsidian退出。

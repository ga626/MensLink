# 三栏资料工作台开发预览

这是合成库探针的复现说明，尚无 Release 或普通用户安装包。旧冻结包使用 `menslink-preview`，当前源码已采用 `menslink-dev`；旧包与新配置不能混用。插件清单的 0.1.0 对应当前开发系列，不表示已公开发版。实际库使用请读 [开发版怎么用](development-version.md)。

实际库安装采用 `scripts/install_dev.py`，见 [开发与双渠道合同](../development.md)。旧包不支持这一流程，不能改名后直接安装到实际库；本机旧“打开三栏预览.ps1”仍只指向历史包。

## 当前开发版：只准备隔离库

在仓库根运行 `python -X utf8 scripts/start_preview.py --candidate local/obsidian-preview/candidates/<候选名>`。省略 `--obsidian` 时只准备项目 `local/obsidian-preview/sessions` 下的新库和独立配置，不启动宿主。脚本核对开发包及副本的清单和摘要，仅预览并确认 `fixtures/` 顶层的 Markdown、TXT 合成资料，默认仅本机可读。收藏清单与嵌套场景文件保留在候选副本中，不自动登记。

核对输出目录的 `session.json`：`prepared` 表示库已就绪，未验证真实宿主。命令失败时看 `failed_command` 和对应退出码。这里不需要配对、注册助手或更改日用 Vault。新版操作见[本地知识](local-knowledge.md)。

## 历史三栏预览的操作范围

- 左栏：本次合成导入回执中的来源。筛选只作用于当前返回的命中，清单不是实时全库枚举。
- 中栏：真实 SQLite 字面检索，最多返回 8 个片段；超预算/数量时明确提示部分结果。
- 右栏：通过完整 source/revision/chunk 身份重新读取的固定版本片段、行号、Unicode 字符范围、来源及摘要；不是整篇资料阅读器。
- 复制：复制完整 `menslink:` 引用前再取一次同一固定版本，拒绝已撤销资料；不自动插入或修改用户笔记。

不提供导入、授权、撤销或任务按钮。合成样本由开发启动器显式预览并确认导入，全部默认 local_only；没有后台扫描或向 Agent 发片段。管理配对、产品持久队列、人工笔记写入与 Codex 原生接入仍待实现。

## 旧预览的准备与启动

复现旧预览时由 Agent 安装候选、自测并打开工作台。本机旧入口为 `local/obsidian-preview/打开三栏预览.ps1`，重复运行复用当前合成库；可在仓库根执行：

```powershell
& './local/obsidian-preview/打开三栏预览.ps1'
```

如需只核对候选与已装插件摘要，加 `-VerifyOnly`，它不代表宿主已经加载成功。入口与 `latest.json` 是本机生成/维护文件，不在源码包中；缺失时由 Agent 依据下面步骤准备。独立测试实例与日用 Obsidian 可以同时存在；在测试实例的命令面板打开“MensLink 开发预览：打开资料工作台”。当前插件只安装在测试库，日用库看不到属于未接入状态。

查看时依次检索“引用”“版本”“本地”，切换来源并打开命中，核对右栏片段与引用，再复制引用检查结果。请反馈布局、阅读与检索体验；这些操作不表示导入管理、Codex 原生调用或日用库已经可用。开发与日用切换合同见 [开发规范](../development.md)。

## 当前候选与临时测试环境

以下是 Agent 准备新候选和临时测试环境的步骤，普通评审无需重复建库。

开发机需已安装 Obsidian、Python 3.12+，并按 README 准备项目 SDK 与 NuGet 缓存。界面本身使用宿主的 Node API，无需 npm 安装。插件没有新增第三方包或外部资产。

在已提交且受跟踪文件干净的分支执行：

```powershell
python scripts/package_preview.py --label workbench-review-1
python scripts/start_preview.py --candidate local/obsidian-preview/candidates/workbench-review-1 --obsidian '<已安装的 Obsidian.exe>'
```

第一步只从该提交导出，锁定离线 restore 并构建 framework-dependent CLI；不改项目锁。仅本次关闭 NuGet 在线漏洞审计，不形成漏洞审计结论。输出 candidate.json 记录确切 Git SHA 与全部制品 SHA256。第二步逐文件核验后在 `local/obsidian-preview/sessions/` 建新的 profile、Vault 和数据库，记录启动参数与 PID。不要把这些运行目录提交或分发。

在新测试 Vault 允许社区插件后，从命令面板执行“MensLink 开发预览：打开资料工作台”。可以检索“引用”“版本”“本地”，切换来源，打开命中并复制引用。关闭该测试实例即可结束；退出不影响日用 Obsidian。省略 `--obsidian` 只准备文件。`--debug-port` 与 `--hidden` 仅供本机自动验收 helper，不用于日用实例。

插件启动会复核自身与 CLI 的制品摘要、Vault 路径、协议及库身份；读取操作逐字传参，`shell=false`，超时与输出有上限。插件关闭时取消自己的子进程，不结束其他宿主或服务。CLI 在复制期间再次取回，但操作系统剪贴板与数据库无法构成单一事务；不能承诺复制后发生的撤销会收回已经交给人的内容。

## 验收与停止点

真实宿主检查绑定 candidate manifest、源码 SHA、测试 profile/Vault 和进程。覆盖加载、查询、固定版本、复制、无结果、Unicode 上限、撤销、错误恢复和窄窗口；命令/截图/回执保存在本机。测试只读取刚写入的合成剪贴板值，不收集先前用户剪贴板。

本机 Windows 10 检查不证明 Win11、全主题兼容、干净安装或完整产品安全。静态截图不证明用户审美通过。先让用户评审这个范围的界面，再决定功能调整；正式发布仍遵守 [发布合同](../release/README.md)。

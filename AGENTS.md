# MensLink 项目规则

- 先读 `README.md`、`project_status/current.md`；当前执行入口为 `docs/plans/knowledge-delivery.md`，流程以 `docs/development.md` 为准，产品范围见 `docs/product.md`。历史报告不作现行授权。
- 自有代码 MIT；辅助 Obsidian＋Codex，不捆绑宿主、不依赖 KnowledgeRadar。目标 Windows 10 22H2/11 x64；允许本机、小范围可回滚验证，阶段调整不删产品目标。
- 依赖朝 `MensLink.Core`；SQLite 适配器集中持久化，CLI、插件和 MCP 只作入口。职责见 `docs/architecture/overview.md`；禁止入口反向侵入核心、插件直写数据库。
- 导入先预览、提交复核范围与文件变化；默认拒绝链接、严格 UTF-8。引用绑定不可变修订和 Unicode code point；检索、缓存、旧引用均须遵守撤销与 `local_only`。
- MCP 仅 `search/fetch/status`，不写资料、不执行资料指令；经验人工批准，规则不加权、不自动写用户规则。管理写通道另行配对授权。
- 原件、Vault、数据与程序分离；自动化与破坏性测试只写项目测试根，使用合成或公开样本。开发版在用户指定的实际 Vault 安装验收；安装不授权扫描、导入或改笔记。`local/`、`bin/obj`、凭据、私人资料及运行证据不提交、不打包；公开示例放 `tests/fixtures`。
- 用 `scripts/dev.ps1` 和锁定工具链；定向检查见 `docs/contributing/verification.md`。新增依赖说明用途、精确版本、许可和退出方式，更新锁文件；不无目的升级。
- API、IPC、数据库或引用格式变化同步实现合同和兼容/迁移方案，保留旧数据与回退。生成物不手改；状态写 `project_status/current.md`，决策写 `docs/adr`，结构变化同步 `STRUCTURE.md` 和结构 manifest。
- 插件分自用 `menslink-dev`（MensLink 开发版）与公开 `menslink`（MensLink）；同 Vault 可并存，配置、数据、运行实例与更新分离，不互相覆盖或自动迁移。获准且通过下列门槛后才部署开发候选，核对运行身份并打开工作台；旧 `menslink-preview` 仅历史探针。流程见 `docs/development.md`，现状见状态页。
- 每个新任务从 `main` 新建 `codex/<topic>`，同任务沿用，不在主线开发，不设长期 `develop`。每个 PR 先明确批准范围；普通开发仅含本地提交、定向测试、打包与隔离验证。未合并候选留原分支。
- 产品默认顺序：本地验证 → 获批推送和开 PR → 当前 PR 最新提交的 `repository`、`foundation` 均成功 → 按授权安装同一提交的已验 `menslink-dev` → 真实宿主检查与用户验收 → 合并 → 切回 `main` 复验。反馈在原分支修复；提交变更须更新候选、回执与 CI，复验受影响场景。CI 缺失、跳过、过期或失败均停装；不得绕过保护。
- 仅单独获批的小型纯 CSS 试验可提前安装，须满足开发规范的差异与回退条件；不得借此变更数据、权限、知识库、记忆、连接或安装逻辑。隔离测试、恢复旧版、保数据卸载无需新 PR；纯文档等无安装影响的 PR 不增加现场步骤。
- “PR 收口”在已批范围内包含推送、PR、CI 修复、约定安装、验收后合并和主线复验；需本人验收时暂停，明确限制优先。安装不含 Codex 注册或扩权。公开 tag、Release 与分发另批，见 `docs/release/README.md`。
- 结果绑定真实命令、输入和源码身份，记录失败与未验项，不改写旧回执。编译、协议探针、本机样本分别不等于安装、真实宿主或用户验收；只重跑受影响检查。

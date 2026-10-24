# 原型场景：资料走正常流程，界面保留产品操作

2026-10-25。目的：让用户判断最终工作方式。合成案例不是需要删除的虚假功能；只为演示而添加、最终产品不会存在的按钮才应删除。

## 原型合同

- 界面只有正式场景中会使用的操作，如添加资料、预览、分类、提炼、确认保存、打开笔记。没有“载入三份示例”“体验演示流程”等按钮。
- 场景源文件位于公开 fixtures，准备脚本将其复制到本机独立目录，随后调用正常 `collectItems → organizeCollected → publishCollectionReview`。清单和成果来自真实台账与 Vault，不在渲染函数里写死。
- 准备操作只用于这次原型评审，由开发工具执行；正常安装不自动导入场景。已存在的笔记、原件和其他资料不清空、不覆盖。再次准备不重复生成已经整理的笔记。
- AI 走 `OrganizationRequest → provider → OrganizationProposal → 中栏审阅 → 人工应用`。本轮使用只匹配固定合成正文的场景适配器，明确标注“场景资料预置响应 · 未调用模型”。没有真实模型连接、费用、通用对话或自治代理。
- 分类确认会实际移动 MensLink 内所选笔记，并通过 CLI 更新清单；原件不动。报告确认会真实新建 Markdown，并登记到已整理。来源笔记或清单在审阅期间变化时拒绝应用。
- 私人资料或已修改的场景正文不能套用预置响应；没有对应模型时明确拒绝。后台队列、OCR、媒体和同步尚未接通，不模拟其运行进度。经验报告不自动成为正式记忆。

## 场景与查看方式

| 位置 | 场景 | 正常操作与效果 |
|---|---|---|
| 待整理 | 阅读方法摘录、资料夹、网页地址、粘贴文字 | 选择、预览、核对覆盖，确认后产生笔记；未解析格式明确仅有位置 |
| 已整理 | 资料归档项目复盘、会议纪要与改进记录 | 打开真实 Markdown；勾选后进入 AI 助手 |
| AI 助手 | 分类整理 | 生成分类建议；中栏核对位置和依据，可改分类后确认移动 |
| AI 助手 | 提炼经验、生成摘要 | 中栏审阅可编辑报告和证据，确认保存后在已整理打开 |

开发安装使用 `install_dev.py --scenario-provider` 启用场景适配器，再显式运行 `prepare_scenarios.py --obsidian-cli <path> --vault <name>`。两步均生成本机回执；提供方配置不代表接通模型。原型数据准备不计作用户验收或正式发布。

## 定向研究依据

GOV.UK Service Manual 的 Making prototypes 建议用代码原型检验接近实际服务的交互，并区分原型与正式实现。本项目据此采用产品控件配场景数据，避免让评审者学习临时演示操作。这是本项目的设计判断。

来源：`https://www.gov.uk/service-manual/design/making-prototypes`。访问路径：原生 KnowledgeRadar `health_check(summary)`、`get_capabilities(summary=true)`、`kr_research(plan_only)`、`extract_web_page`；2026-10-25 读取官方正文，HTTP 200，collector=trafilatura。另一条 Prototype Kit 文档路径未取得正文，不作依据。路由后的 `host_internal_web_wave` 未返回可用内容，不作证据；未做广泛竞品研究。

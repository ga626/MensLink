---
name: MensLink 整理助手
description: Obsidian 原生收集、预览确认与右侧 AI 状态入口
typography:
  title:
    fontFamily: var(--font-interface)
    fontSize: 17px
    fontWeight: 600
    lineHeight: 1.65
  body:
    fontFamily: var(--font-interface)
    fontSize: 13px
    lineHeight: 1.65
  document-title:
    fontFamily: var(--font-interface)
    fontSize: 15px
  identity:
    fontFamily: var(--font-interface)
    fontSize: 11px
  section:
    fontSize: 14px
  caption:
    fontSize: 12px
  badge:
    fontSize: 10px
  collection-title:
    fontSize: 22px
  collection-empty:
    fontSize: 18px
rounded:
  small: 4px
spacing:
  small: 8px
  medium: 16px
  large: 24px
---

## Overview

**Creative North Star: "收集资料，确认整理，在 Obsidian 阅读成果"**

2026-10-24，Operate 模式。左侧保留原生文件树；中栏收集仓库完成管理、文本预览与确认保存；右栏整理助手发起收集，AI 页面只显示真实连接状态。成果在 Obsidian 原生笔记中阅读和编辑。

当前是本地开发交互原型：收集、MD/TXT 与粘贴文字预览、确认保存普通 Markdown 为真实流程；AI、媒体、同步和后台任务尚未接通。视觉继承宿主主题和字体。

**Key Characteristics:**

- 原生阅读与编辑
- 中栏预览与确认
- 右栏双入口
- 未接通能力只显示边界状态

## Colors

主题变量是颜色权威：`--background-primary/secondary`、`--background-modifier-border`、`--text-normal/muted/accent`、`--interactive-accent`。强调色用于当前入口与主动作，普通内容不另造品牌色。界面颜色和字体继承宿主，不固化某次主题值。

## Typography

继承宿主界面与正文字体。中栏标题22px、侧栏标题17px、小标题14–15px、名称和正文13px、辅助信息11–12px、渠道标识10px；空仓库标题18px。助手基线行高1.65，普通段落1.8；报告与差异使用宿主正文字体，保留换行并折长词。仓库路径省略并提供完整提示，侧栏路径和版本身份继承界面字体并允许换行。

## Layout

中栏以“待整理／已整理”为主状态；文本预览与保存确认在中栏。右栏只保留“收集资料／AI 助手”双入口，提供仓库和原生设置快捷入口。原生设置为单页，按“保存与收集／AI 模型／Codex 只读接入／收藏来源与同步／隐私与维护”五组排列。

仓库保留列表/图标、滑块与 Ctrl+滚轮、筛选、多选、排序分组。以 8/16/24px 间距令牌的紧凑、标准和分组节奏组织控件。工具条和动作允许换行，容器小于700px时列表重排，预览内边距缩小；侧栏字段适应可用宽度，长文本换行。列表和预览各自限高滚动，避免内容挤出操作区。

## Elevation & Depth

用宿主表面和1px分隔线；无装饰投影、玻璃或渐变。主要页面是表单与连续列表，报告章节可展开，不嵌套多层卡片。

## Shapes

控件沿用宿主，局部使用 4px 圆角令牌。中栏以 Obsidian setIcon 的线性图标辅助清晰文字；侧栏动作以文字为主。

## Components

收集页支持文件与文件夹、网页链接、粘贴文字；网页当前只登记位置。中栏文本预览显示标题、来源、覆盖范围和保存位置；缺正文时需明确接受仅保存位置卡，再确认新建普通 Markdown，原件与已有笔记保留。

AI 助手在所选已整理资料上提供分类整理、提炼经验和生成摘要三种正常动作；建议在中栏审阅，分类可改目标目录，报告可编辑正文。场景评审由独立适配器提供内容匹配的预置响应，清楚标注未调用模型；普通资料不套用响应。确认后才真实移动库内笔记或保存 Markdown。无演示专用按钮。

设置显示真实保存方式和连接状态，不提供无效配置、不接收密钥、不建立模型或账号连接；Codex 权限与工具内 AI 分开。按钮有悬停、禁用与键盘焦点反馈，状态和错误使用 live region；仅保留短悬停反馈，尊重 prefers-reduced-motion。

## Do's and Don'ts

### Do:
- 保留 Obsidian 原生阅读与编辑。
- 在中栏完成预览与确认，保存前说明覆盖范围。
- 对未接通能力显示明确状态，不制造替代结果。

### Don't:
- 不把设置项视为已建立连接。
- 不把 Agent 自测视为用户验收。

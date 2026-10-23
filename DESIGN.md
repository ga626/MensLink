---
name: MensLink 整理助手
description: Obsidian 原生读写与右侧整理辅助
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

2026-10-24，Operate 模式。Obsidian 是资料阅读与编辑主体；中栏收集仓库负责管理，右栏整理助手负责发起操作、检查草稿和确认。沿用用户已选三栏和宿主主题，原有“更多”说明折叠项替换为实际操作页。当前是完整交互原型，AI、同步、授权和后台任务使用集中标识的示例状态；既有真实收集与文本导入保留。

## Colors

主题变量是颜色权威：`--background-primary/secondary`、`--background-modifier-border`、`--text-normal/muted/accent`、`--interactive-accent`。强调色用于当前入口与主动作，普通内容不另造品牌色。

## Typography

继承宿主界面与正文字体。中栏标题22px、侧栏标题17px、小标题14–15px、名称和正文13px、辅助信息11–12px、渠道标识10px；空仓库标题18px。助手基线行高1.65，普通段落1.8；报告与差异使用宿主正文字体，保留换行并折长词。仓库路径省略并提供完整提示，侧栏路径和版本身份继承界面字体并允许换行。

## Layout

左侧是原生文件树；中栏是仓库或原生笔记标签；右侧是单列滚动助手。助手五入口：收集资料、AI 整理、待确认、收藏同步、更多。更多按“整理与查找 / 连接与管理”分组，用可点击行进入具体表单，不再堆未来规划。

仓库保留列表/图标、滑块与 Ctrl+滚轮、筛选、多选、排序分组。批量操作区明确区分 AI 整理（原型）与原文整理（既有真实流程）。任务抽屉分别展示本次实际操作与示例后台队列，展开区限高滚动。容器小于700px工具条换行，列表动作换行；侧栏表单始终100%宽度。

## Elevation & Depth

用宿主表面和1px分隔线；无装饰投影、玻璃或渐变。主要页面是表单与连续列表，报告章节可展开，不嵌套多层卡片。

## Shapes

控件沿用宿主，局部4px圆角。中栏图标使用 Obsidian setIcon；侧栏动作以清晰文字为主。

## Components

AI 页包含范围、整理要求、报告模板、格式提取、模型/预算和独立云端权限，生成七段结构的示例报告草稿。经验与规则分别有自己的内容和确认路径。待确认含分类、人工冲突、经验批准与撤销。同步含平台、本人账号状态、范围、频率和增量预览，确认后可保存显式示例来源卡。

更多含经验、规则、任务、检索、模型、Codex、收集过滤、来源权限、备份恢复与诊断。Codex 配对与云端 AI 权限独立；模型凭据用只读演示占位，不收真实密钥。示例任务有检查点暂停、继续、取消、重试和草稿入口，状态只在会话中。

每页顶部只保留一次简短原型标识。保存示例报告是明确确认后的真实新建操作，目标在 MensLink 演示/报告，同名加后缀；原生笔记打开后可直接编辑。无真实模型、账号、权限、配置或备份变更。按钮覆盖 hover/disabled/focus，错误由 live region反馈；次要说明和版本可换行。仅120ms悬停反馈，尊重 prefers-reduced-motion，无加载入场动画。

## Do's and Don'ts

功能名称说明动作，示例状态说明来源；不把模拟连接称实测成功，不把暂停按钮称持久队列，不把经验批准写进正式记忆。旧设计由 Git 历史保留，当前文档和运行界面不混放过时规划。功能检查、静态视觉及用户体验评价分别记录。

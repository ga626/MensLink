/* MensLink 前端交互原型。数据均为手工编写的示例；不访问文件、网络或后端。 */
(function (scope) {
  "use strict";
  const NAV = [
    ["library", "资料库", "library"], ["inbox", "收件箱", "inbox"],
    ["topics", "主题与笔记", "notebook-pen"], ["sync", "收藏同步", "refresh-cw"],
    ["tasks", "处理任务", "list-checks"], ["memory", "经验记忆", "lightbulb"],
    ["rules", "规则整理", "file-check"], ["codex", "Codex 接入", "terminal"],
    ["settings", "设置与数据", "settings"]
  ];
  const seeds = () => [
    { id: "report", title: "项目复盘：让资料先接进来", type: "MD", group: "项目报告", path: "D:\\示例资料\\项目报告\\项目复盘.md", status: "可检索", allowed: false, tags: ["产品设计", "开发经验"], version: 2,
      text: "先把资料接进来，再讨论更聪明的搜索。\n\n我们经常记得某份报告写过一个结论，却不记得它在哪个磁盘、哪个项目文件夹里。资料库的第一步是连接你选定的几个文件夹，把分散的文件列在同一个地方。\n\n文件留在原来的位置。你可以先看清单，再决定收录哪些内容。导入后，搜索会返回相关段落，以及当时的文件版本和位置。\n\n当你需要 Codex 参考这些资料时，再单独允许它读取。没有授权的资料，仍然只供自己查阅。", note: "这份复盘很适合作为第一版的验收任务：我能不能找到上周写过的结论？" },
    { id: "pdf", title: "个人知识库的检索方法", type: "PDF", group: "阅读摘录", path: "E:\\示例资料\\阅读摘录\\检索方法.pdf", status: "部分覆盖", allowed: true, tags: ["知识管理"], version: 1,
      text: "第 3 页 · 可用文字层\n\n关键词检索适合找明确的名称、术语和错误信息。资料组织的首要目标，是让使用者能判断结果来自哪里、是否完整、什么时候收录。\n\n第 4 页 · 可用文字层\n\n保留原始文件与人工笔记的边界。摘要是辅助阅读的信息，不能替代对原文的核对。", note: "", coverage: "共 8 页，6 页有可用文字；第 6–7 页为扫描图片，尚未识别。" },
    { id: "web", title: "如何整理收藏夹里的教程", type: "网页", group: "网页收藏", path: "https://example.com/saved/tutorial", status: "仅标题", allowed: false, tags: ["待补正文"], version: 1, text: "", note: "只有标题，先不要判断教程内容。需要补齐正文后再决定是否保留。" },
    { id: "design", title: "工作台交互设计草稿", type: "TXT", group: "项目报告", path: "D:\\示例资料\\设计\\交互草稿.txt", status: "有更新", allowed: false, tags: ["产品设计"], version: 1,
      text: "资料工作台采用三栏：导航、资料列表、阅读区域。\n\n左边选择资料范围，中间找文件，右边看原文和自己的笔记。批量收录先预览，不直接扫描整台电脑。\n\n原文件有变化时，先显示变更，用户确认后再收录新版本。原来的引用仍然指向原来的文字。", note: "希望在一个界面中完成查找与核对，不需要跳很多页面。" },
    { id: "text", title: "常用命令与故障处理", type: "MD", group: "开发手册", path: "E:\\示例资料\\手册\\故障处理.md", status: "可检索", allowed: true, tags: ["开发经验"], version: 1,
      text: "遇到服务暂时离线，先检查当前连接状态。\n\n不要把“没有搜到”直接理解为“资料不存在”。索引不可用、资料未授权、正文未收录，都可能造成结果缺失。\n\n如果处理任务失败，应该展示失败原因、已经完成的部分和可采取的下一步，而不是只显示一个红色的失败标记。", note: "" }
  ];
  const candidates = [
    { title: "项目结项报告.md", type: "MD", size: "24 KB", status: "可收录", selected: true },
    { title: "方案讨论记录.txt", type: "TXT", size: "8 KB", status: "可收录", selected: true },
    { title: "产品调研.pdf", type: "PDF", size: "1.8 MB", status: "文字层待检查", selected: true },
    { title: "白板照片.png", type: "图片", size: "3.2 MB", status: "仅登记 · OCR 后续支持", selected: false },
    { title: ".env", type: "配置", size: "1 KB", status: "已排除 · 可能含凭据", selected: false, blocked: true }
  ];
  function createState() {
    return { page: "library", docs: seeds(), selected: "report", tab: "原文", filter: "全部", query: "", topic: "全部主题", inbox: new Set(),
      notes: {}, jobs: [{ title: "示例阅读资料收录", status: "已完成", detail: "5 份资料 · 1 份仅标题 · 1 份部分覆盖" },
        { title: "扫描 PDF 的文字识别", status: "等待能力", detail: "尚未安装 OCR 能力；可先登记原件" },
        { title: "收藏正文补全", status: "需处理", detail: "示例会话已过期；需重新授权后新建任务" }],
      memories: [{ title: "先收录资料，再增加复杂检索", state: "待审核", condition: "适用于个人知识库的首个可用版本", method: "先让用户添加明确的资料范围，跑通预览、收录和按关键词找原文。", counter: "当关键词已无法满足明确任务时，再评估语义检索。" },
        { title: "重跑处理任务时保留人工笔记", state: "已批准", condition: "资料发生更新、重新解析时", method: "人工笔记单独保存，不用新抽取内容覆盖。", counter: "若修改了原文映射，需要提示旧引用对应旧版本。" }],
      memoryIndex: 0, ruleIndex: 0, ruleAccepted: false, syncResult: false, pairing: false, codexResult: false, backup: false,
      scopes: ["D:\\示例资料\\项目报告", "E:\\示例资料\\阅读摘录"] };
  }
  function mount(container, options = {}) {
    const doc = container.ownerDocument;
    const state = options.state || createState();
    const root = doc.createElement("div"); root.className = "mlp"; container.replaceChildren(root);
    let overlay = null;
    const e = (parent, tag, cls, text) => {
      const n = doc.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text;
      parent.append(n); return n;
    };
    function icon(parent, name) {
      const n = e(parent, "span", "mlp-icon"); n.setAttribute("aria-hidden", "true");
      if (options.setIcon) options.setIcon(n, name);
      else {
        const paths = { plus: "M12 5v14M5 12h14", search: "m21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0", library: "M4 4v16M9 4v16M14 4v16m4-15 4 14", inbox: "M4 4h16l2 11v5H2v-5L4 4Zm-2 11h6l2 3h4l2-3h6", "notebook-pen": "M5 3h14v18H5V3Zm4 5h6m-6 4h6m-6 4h3", "refresh-cw": "M20 4v6h-6M4 20v-6h6M5 9a8 8 0 0 1 13-5l2 6M4 14l2 6a8 8 0 0 0 13-5", "list-checks": "m3 6 2 2 3-4m3 2h10M3 13l2 2 3-4m3 2h10M4 20h3m4 0h10", lightbulb: "M9 18h6m-6 3h6M8 14a7 7 0 1 1 8 0l-1 2H9l-1-2Z", "file-check": "M14 2H4v20h16V8l-6-6Zm0 0v6h6m-13 7 3 3 6-7", terminal: "m4 6 6 6-6 6m9 0h7", settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2", folder: "M3 5h7l2 3h9v12H3V5Z", "arrow-up-right": "M6 18 18 6M6 6h12v12", check: "m5 12 4 4L19 6", x: "m6 6 12 12M6 18 18 6", copy: "M8 8h13v13H8V8ZM3 16V3h13", shield: "M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6l-9-4Z" };
        const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 24 24");
        for (const [k,v] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" })) svg.setAttribute(k,v);
        const p = doc.createElementNS(svg.namespaceURI, "path"); p.setAttribute("d", paths[name] || paths.library); svg.append(p); n.append(svg);
      }
      return n;
    }
    function btn(parent, text, action, cls = "", name) {
      const b = e(parent, "button", "mlp-btn " + cls); b.type = "button";
      if (name) icon(b, name); e(b, "span", "", text); b.addEventListener("click", action); return b;
    }
    const badge = (parent, text, tone = "") => e(parent, "span", "mlp-badge " + tone, text);
    function toast(text) { feedback.textContent = text; }
    function input(parent, label, value = "", multi = false) {
      const wrap = e(parent, "label", "mlp-field"); e(wrap, "span", "", label);
      const n = e(wrap, multi ? "textarea" : "input", ""); n.value = value; return n;
    }
    function row(parent, label, value) { const r = e(parent, "div", "mlp-meta-row"); e(r, "span", "mlp-muted", label); e(r, "span", "", value); return r; }
    function empty(parent, title, text) { const n = e(parent, "div", "mlp-empty"); icon(n, "search"); e(n, "h3", "", title); e(n, "p", "mlp-muted", text); }
    function callout(parent, title, text) { const n = e(parent, "div", "mlp-callout"); e(n, "strong", "", title); if (text) e(n, "p", "", text); return n; }
    function tabs(parent, labels, current, action) {
      const bar = e(parent, "div", "mlp-tabs");
      labels.forEach(label => { const b = btn(bar, label, () => action(label), current === label ? "is-active" : ""); b.setAttribute("aria-pressed", String(current === label)); });
    }
    function changePage(page) { state.page = page; state.filter = "全部"; state.query = ""; render(); }
    function modal(title, build) {
      if (overlay) overlay.remove();
      const previous = doc.activeElement;
      overlay = e(root, "div", "mlp-overlay"); const panel = e(overlay, "section", "mlp-dialog");
      panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "true"); panel.setAttribute("aria-label", title);
      const close = () => { overlay?.remove(); overlay = null; previous?.focus(); };
      const h = e(panel, "header", "mlp-dialog-header"); e(h, "h2", "", title);
      const cross = btn(h, "关闭", close, "mlp-quiet", "x");
      panel.addEventListener("keydown", event => {
        if (event.key === "Escape") close();
        if (event.key === "Tab") {
          const nodes = [...panel.querySelectorAll("button:not(:disabled),input,textarea,select,[tabindex='0']")];
          const first = nodes[0], last = nodes[nodes.length - 1];
          if (event.shiftKey && doc.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && doc.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      });
      const body = e(panel, "div", "mlp-dialog-body");
      build(body, close); cross.focus();
    }
    const shell = e(root, "div", "mlp-shell");
    const side = e(shell, "aside", "mlp-sidebar");
    const brand = e(side, "div", "mlp-brand"); icon(brand, "library"); e(brand, "strong", "", "MensLink"); badge(brand, "开发版");
    e(side, "p", "mlp-side-description", "你的资料，你的来路。");
    btn(side, "添加资料", () => importFlow(), "mlp-primary mlp-add", "plus");
    const nav = e(side, "nav", "mlp-nav"); nav.setAttribute("aria-label", "MensLink 功能");
    const sideBottom = e(side, "div", "mlp-side-bottom");
    e(sideBottom, "strong", "", "前端交互原型"); e(sideBottom, "p", "", "全部为示例资料\n操作仅在本次演示中生效");
    btn(sideBottom, "重新体验", () => modal("重新开始演示？", (b, close) => {
      e(b, "p", "", "会恢复本次原型中的示例数据，你输入的演示笔记也会清空。");
      btn(b, "恢复示例", () => { Object.assign(state, createState()); close(); render(); toast("已恢复示例资料。"); }, "mlp-primary");
    }), "mlp-quiet", "refresh-cw");
    const workspace = e(shell, "main", "mlp-workspace");
    const banner = e(workspace, "div", "mlp-banner"); badge(banner, "交互演示"); e(banner, "span", "", "先看完整流程，所有数据均为示例。不会扫描硬盘、连接账号或修改笔记。");
    const header = e(workspace, "header", "mlp-page-header");
    const content = e(workspace, "div", "mlp-content");
    const feedback = e(workspace, "footer", "mlp-feedback", "从“添加资料”开始，体验把散落文件收进同一个资料库。"); feedback.setAttribute("role", "status"); feedback.setAttribute("aria-live", "polite");
    function pageHead(title, description, action) {
      const n = e(header, "div", ""); e(n, "h1", "", title); e(n, "p", "mlp-muted", description);
      if (action) action(e(header, "div", "mlp-actions"));
    }
    function render() {
      nav.replaceChildren();
      NAV.forEach(([id, label, name], index) => {
        if (index === 7) e(nav, "div", "mlp-nav-divider");
        const b = btn(nav, label, () => changePage(id), "mlp-nav-item " + (state.page === id ? "is-active" : ""), name);
        if (state.page === id) b.setAttribute("aria-current", "page");
        if (id === "inbox") e(b, "span", "mlp-count", String(3 - state.inbox.size));
      });
      header.replaceChildren(); content.replaceChildren();
      ({ library: libraryPage, inbox: inboxPage, topics: topicsPage, sync: syncPage, tasks: tasksPage,
        memory: memoryPage, rules: rulesPage, codex: codexPage, settings: settingsPage })[state.page]();
    }
    function libraryPage() {
      pageHead("我的资料", "把分散的文件和收藏放在一起，找到原文，也留下自己的理解。", actions => btn(actions, "添加资料", () => importFlow(), "mlp-primary", "plus"));
      const grid = e(content, "div", "mlp-library-grid"); const list = e(grid, "section", "mlp-list-pane");
      const toolbar = e(list, "div", "mlp-list-toolbar");
      const search = e(toolbar, "form", "mlp-search"); icon(search, "search");
      const q = e(search, "input", ""); q.type = "search"; q.placeholder = "搜索标题、正文或标签"; q.value = state.query; q.setAttribute("aria-label", "搜索示例资料");
      btn(search, "搜索", () => {}, "mlp-quiet").type = "submit";
      search.addEventListener("submit", ev => { ev.preventDefault(); state.query = q.value.trim(); render(); });
      tabs(toolbar, ["全部", "本地文件", "网页", "PDF"], state.filter, value => { state.filter = value; render(); });
      const terms = state.query.toLowerCase();
      const docs = state.docs.filter(d => !d.revoked && (!terms || [d.title,d.text,d.tags.join(" ")].some(s => s.toLowerCase().includes(terms))) && (state.filter === "全部" || (state.filter === "本地文件" ? d.type !== "网页" : d.type === state.filter)));
      e(list, "div", "mlp-list-summary", `${docs.length} 份示例资料${terms ? " · 关键词匹配" : " · 原件留在原处"}`);
      const items = e(list, "div", "mlp-doc-list");
      if (!docs.length) empty(items, "没有找到相关资料", "换一个词，或清除筛选。原型只搜索这些示例资料。");
      if (docs.length && !docs.some(d => d.id === state.selected)) state.selected = docs[0].id;
      docs.forEach(d => {
        const b = btn(items, "", () => { state.selected = d.id; state.tab = "原文"; render(); }, "mlp-doc-row " + (d.id === state.selected ? "is-active" : ""));
        b.setAttribute("aria-pressed", String(d.id === state.selected));
        const upper = e(b, "div", "mlp-doc-meta"); badge(upper, d.type); e(upper, "span", "", d.group);
        e(b, "h3", "", d.title); e(b, "p", "mlp-excerpt", d.text ? d.text.slice(0, 85) : "仅保存标题和链接，尚无正文。不能据此总结教程内容。");
        const lower = e(b, "div", "mlp-doc-meta"); badge(lower, d.status, d.status === "可检索" ? "mlp-good" : "mlp-warn"); e(lower, "span", "", d.allowed ? "允许 Agent 读取" : "仅自己使用");
      });
      const detail = e(grid, "section", "mlp-reader");
      const d = docs.find(x => x.id === state.selected);
      if (d) drawDoc(detail, d); else empty(detail, "先找到一份资料", "这里会显示原文、出处和你的笔记。");
    }
    function drawDoc(parent, d) {
      const meta = e(parent, "div", "mlp-doc-meta"); badge(meta, d.type); e(meta, "span", "", "示例来源 · " + d.group); badge(meta, d.allowed ? "已授权 Agent" : "仅本地");
      e(parent, "h2", "mlp-reader-title", d.title);
      const path = e(parent, "p", "mlp-path", d.path); path.title = "演示路径，不对应真实文件";
      tabs(parent, ["原文", "我的笔记", "版本与权限"], state.tab, tab => { state.tab = tab; render(); });
      const body = e(parent, "div", "mlp-reader-body");
      if (state.tab === "原文") {
        if (d.coverage) callout(body, "部分文字可用", d.coverage);
        if (!d.text) {
          callout(body, "只有标题，还不能当作正文证据", "你可以补充正文或尝试同步。仅凭标题不会生成摘要。");
          btn(body, "补充正文", () => modal("补充示例正文", (b, close) => {
            const text = input(b, "粘贴正文（仅本次演示使用）", "", true);
            btn(b, "保存到示例资料", () => { if (!text.value.trim()) { text.focus(); return; } d.text = text.value; d.status = "可检索"; close(); render(); toast("示例正文已补齐，没有保存到真实资料库。"); }, "mlp-primary");
          }), "mlp-primary");
        } else {
          const article = e(body, "article", "mlp-article");
          d.text.split("\n\n").forEach((p,i) => e(article, i === 0 ? "h3" : "p", "", p));
          const cite = e(body, "div", "mlp-citation"); e(cite, "strong", "", "引用这段资料");
          e(cite, "p", "mlp-muted", `导入版本 ${d.version} · ${d.type === "PDF" ? "第 3–4 页" : "第 1–9 行"} · 示例定位`);
          btn(cite, "复制示例引用", async () => {
            const text = `[演示引用] ${d.title} · 版本 ${d.version} · ${d.path}`;
            try { await navigator.clipboard.writeText(text); toast("已复制示例引用，未读取或发送任何私人资料。"); }
            catch { modal("手动复制示例引用", b => { const t = input(b, "复制下面的文字", text, true); t.readOnly = true; t.select(); }); }
          }, "", "copy");
        }
        const actions = e(body, "div", "mlp-actions mlp-separated");
        btn(actions, "查看原件入口", () => modal("原件入口 · 演示", b => { e(b, "p", "", "正式版会打开原文件或网页。这里展示它将指向的位置："); e(b, "code", "mlp-code", d.path); e(b, "p", "mlp-muted", "这是虚构的示例路径，本次不打开磁盘或外部网页。"); }), "mlp-quiet", "arrow-up-right");
      } else if (state.tab === "我的笔记") {
        e(body, "p", "mlp-muted", "写下自己的理解。原文更新或重新处理时，这部分独立保留。");
        const note = input(body, "我的理解与补充", state.notes[d.id] ?? d.note, true); note.placeholder = "这份资料对我有什么用？";
        btn(body, "保存演示笔记", () => { state.notes[d.id] = note.value; toast("演示笔记已保留在本次界面中，重载或重置后清空。"); }, "mlp-primary");
        btn(body, "提出原文修订", () => modal("人工修订 · 演示", (b, close) => {
          e(b, "p", "mlp-muted", "修订另存一个版本，保留导入时的原文。原型只演示无冲突的保存流程。");
          const text = input(b, "修订后的文字", d.text, true);
          btn(b, "保存为示例新版本", () => { if (!text.value.trim()) return; d.previousText = d.text; d.text = text.value; d.version++; close(); render(); toast("已创建示例修订，旧版本保留在“版本与权限”。"); }, "mlp-primary");
        }), "mlp-quiet");
      } else {
        e(body, "h3", "", "版本记录");
        row(body, "当前展示", `版本 ${d.version} · 演示快照`);
        row(body, "原件位置", "保持不动"); row(body, "覆盖范围", d.coverage || (d.text ? "已收录文字" : "仅标题，无正文"));
        if (d.previousText) { const old = e(body, "details", "mlp-separated"); e(old, "summary", "", "查看修订前的文字"); e(old, "p", "mlp-article", d.previousText); }
        e(body, "h3", "mlp-separated", "谁可以使用这份资料");
        const label = e(body, "label", "mlp-check"); const check = e(label, "input", ""); check.type = "checkbox"; check.checked = d.allowed;
        e(label, "span", "", "允许 Agent 读取此资料的已收录文字");
        check.addEventListener("change", () => { d.allowed = check.checked; toast("已更新演示权限；没有更改任何真实授权。"); });
        e(body, "p", "mlp-muted", "授权给云端 Agent 意味着可能外发文字。撤销不能收回先前已经交出的内容。");
        btn(body, "从资料库撤销", () => modal("撤销这份示例资料？", (b, close) => {
          e(b, "p", "", "撤销后，本次演示的资料库和搜索不再显示它。原文件不会删除。");
          btn(b, "确认撤销示例", () => { d.revoked = true; close(); render(); toast("已撤销示例资料，原文件未改动。"); }, "mlp-danger");
        }), "mlp-danger");
      }
    }
    function importFlow() {
      let kind = "文件夹", value = "D:\\示例资料\\项目报告", pasted = "", files = candidates.map(x => ({...x}));
      const choose = () => modal("添加资料", (body, close) => {
        e(body, "p", "mlp-muted", "把散落在不同位置的资料接进来。这里先用示例走一遍，不读取你的硬盘。");
        tabs(body, ["文件夹", "文件", "网页链接", "粘贴文字"], kind, next => { kind = next; value = next === "网页链接" ? "https://example.com/article" : next === "文件" ? "E:\\示例资料\\阅读摘录\\研究报告.pdf" : "D:\\示例资料\\项目报告"; choose(); });
        if (kind === "粘贴文字") {
          const t = input(body, "资料标题", "我的阅读摘录"); const p = input(body, "正文", pasted, true);
          t.addEventListener("input", () => value = t.value); p.addEventListener("input", () => pasted = p.value); value = t.value;
        } else {
          const p = input(body, kind === "网页链接" ? "示例网页地址" : "示例位置（可编辑，仅作演示）", value); p.addEventListener("input", () => value = p.value);
          if (kind === "文件夹") { const choices = e(body, "div", "mlp-actions"); btn(choices, "示例：项目报告", () => { p.value = value = "D:\\示例资料\\项目报告"; }, "mlp-quiet", "folder"); btn(choices, "示例：阅读摘录", () => { p.value = value = "E:\\示例资料\\阅读摘录"; }, "mlp-quiet", "folder"); }
        }
        callout(body, "只处理你确认的范围", "原件不移动；新增文件先进入待确认清单。图片、扫描 PDF 和音视频可先登记，文字识别属于后续能力。");
        btn(body, "预览示例清单", () => {
          if (!value.trim() || (kind === "粘贴文字" && !pasted.trim())) { toast("请填写标题和正文，再查看预览。"); return; }
          if (kind === "网页链接" && !/^https?:\/\//i.test(value)) { toast("请输入以 http:// 或 https:// 开头的示例链接。"); return; }
          if (kind !== "文件夹") files = [{ title: kind === "粘贴文字" ? value : kind === "网页链接" ? "示例网页正文" : value.split(/[\\/]/).pop(), type: kind === "网页链接" ? "网页" : kind === "文件" ? "PDF" : "TXT", size: "演示", status: "待收录", selected: true }];
          close(); preview();
        }, "mlp-primary", "search");
      });
      function preview() {
        modal("确认收录范围 · 示例清单", (body, close) => {
          e(body, "p", "mlp-muted", `${kind}：${value}。下面的文件名与检测结果都是预设示例。`);
          const table = e(body, "div", "mlp-preview-table");
          files.forEach(file => {
            const r = e(table, "label", "mlp-preview-row"); const c = e(r, "input", ""); c.type = "checkbox"; c.checked = file.selected; c.disabled = !!file.blocked;
            c.addEventListener("change", () => file.selected = c.checked);
            const text = e(r, "span", ""); e(text, "strong", "", file.title); e(text, "small", "mlp-muted", file.status); badge(r, file.type); e(r, "span", "mlp-muted", file.size);
          });
          const mode = e(body, "label", "mlp-field"); e(mode, "span", "", "收录方式"); const select = e(mode, "select", "");
          ["收录可用文字，其他仅登记", "全部仅登记，不读取正文"].forEach(s => e(select, "option", "", s));
          const permission = e(body, "label", "mlp-check"); const allow = e(permission, "input", ""); allow.type = "checkbox"; e(permission, "span", "", "允许 Agent 使用这批资料（默认关闭，仅演示）");
          const actions = e(body, "div", "mlp-actions mlp-separated"); btn(actions, "返回修改", () => { close(); choose(); });
          btn(actions, "确认示例收录", () => {
            const selected = files.filter(f => f.selected && !f.blocked);
            if (!selected.length) { toast("至少勾选一份可收录的示例资料。"); return; }
            let first;
            selected.forEach((file, i) => {
              const id = "demo-" + Date.now() + "-" + i; first ||= id;
              const register = select.selectedIndex === 1 || file.type === "图片";
              const path = kind === "文件夹" ? value + "\\" + file.title : kind === "粘贴文字" ? "用户粘贴 · 本次演示" : value;
              state.docs.unshift({ id, title: file.title, type: file.type, path, status: register ? "仅登记" : "可检索", group: "本次演示收录", allowed: allow.checked, tags: ["新收录"], version: 1, note: "", text: register ? "" : kind === "粘贴文字" ? pasted : "这是一份模拟收录的资料。\n\n正式实现后，这里会显示从你确认的文件或网页中提取的文字。当前原型没有打开任何真实文件，也没有请求网页。\n\n你现在可以体验搜索、写笔记、查看版本和调整 Agent 使用权限。" });
            });
            if (kind === "文件夹" && !state.scopes.includes(value)) state.scopes.push(value);
            state.jobs.unshift({ title: "本次示例收录", status: "已完成", detail: `${selected.length} 份示例 · 仅前端状态变化` });
            state.page = "library"; state.query = ""; state.filter = "全部"; state.selected = first; state.tab = "原文";
            close(); render(); toast(`已模拟收录 ${selected.length} 份资料，可以在列表里查看。没有读盘或后台处理。`);
          }, "mlp-primary", "check");
        });
      }
      choose();
    }
    function inboxPage() {
      pageHead("收件箱", "把需要你做决定的事情放在一起，不让问题藏在后台。");
      const pane = e(content, "section", "mlp-page-scroll");
      const entries = [
        ["new", "选定文件夹里有新文件", "示例：阅读摘录新增两份文件。文件夹授权不代表自动收录新增文件。", "预览新文件", () => importFlow()],
        ["changed", "交互草稿有新版本", "对照变化后再收录。你的笔记保留，旧引用继续对应旧文字。", "查看版本差异", () => modal("原文件变化 · 演示", (b, close) => {
          const diff = e(b, "div", "mlp-diff"); e(diff, "del", "", "旧：资料需要按项目分别打开。"); e(diff, "ins", "", "新：在同一个工作台中跨文件夹检索，再返回原件核对。");
          e(b, "p", "mlp-muted", "示例差异，不读取原件。人工笔记不被覆盖。");
          btn(b, "接受示例新版本", () => { const d = state.docs.find(x => x.id === "design"); d.previousText = d.text; d.text += "\n\n在同一个工作台中跨文件夹检索，再返回原件核对。"; d.version++; d.status = "可检索"; state.inbox.add("changed"); close(); render(); toast("已接受示例新版本。"); }, "mlp-primary");
        })],
        ["conflict", "一份人工修订需要确认", "示例：自动提取和人工修订都发生了变化，请选择保留哪个版本。", "对照处理", () => modal("保留哪一份文字？", (b, close) => {
          callout(b, "人工修订", "先接入资料，再优化搜索；用户明确确认后才允许 Agent 读取。");
          callout(b, "新的自动提取", "先接入资料，再优化搜索；资料可用于搜索。");
          btn(b, "保留人工修订", () => { state.inbox.add("conflict"); close(); render(); toast("已模拟保留人工版本。"); }, "mlp-primary");
          btn(b, "保留两份，稍后合并", () => { state.inbox.add("conflict"); close(); render(); toast("已模拟保留两份文字，不覆盖任何一方。"); });
        })]
      ];
      entries.filter(x => !state.inbox.has(x[0])).forEach(([id,title,text,label,action]) => { const r = e(pane, "div", "mlp-review-row"); const textBox = e(r, "div", ""); badge(textBox, "待确认", "mlp-warn"); e(textBox, "h3", "", title); e(textBox, "p", "mlp-muted", text); btn(r, label, action); });
      e(pane, "p", "mlp-muted mlp-separated", "所有待办均为预设场景，用于讨论确认流程。");
    }
    function topicsPage() {
      pageHead("主题与笔记", "文件只收录一次，按主题交叉查看；自己的笔记与原文分开保存。");
      const pane = e(content, "section", "mlp-page-scroll");
      tabs(pane, ["全部主题", "产品设计", "开发经验", "知识管理"], state.topic, t => { state.topic = t; render(); });
      state.docs.filter(d => !d.revoked && (state.topic === "全部主题" || d.tags.includes(state.topic))).forEach(d => {
        const r = e(pane, "div", "mlp-topic-row"); const text = e(r, "div", ""); e(text, "h3", "", d.title);
        e(text, "p", "mlp-muted", state.notes[d.id] ?? (d.note || "还没有笔记，打开资料写下你的理解。"));
        const tags = e(text, "div", "mlp-doc-meta"); d.tags.forEach(t => badge(tags,t));
        btn(r, "写笔记", () => { state.selected = d.id; state.tab = "我的笔记"; changePage("library"); });
      });
      btn(pane, "查看分类建议", () => modal("分类建议 · 演示", (b, close) => {
        e(b, "p", "", "示例建议：将“项目复盘：让资料先接进来”加入“知识管理”。依据是正文中关于文件收录和检索的段落。");
        e(b, "p", "mlp-muted", "正式实现会复用你已有的分类规范，不确定时留待确认。这里不调用 AI。");
        btn(b, "接受示例建议", () => { const tags = state.docs.find(d => d.id === "report").tags; if (!tags.includes("知识管理")) tags.push("知识管理"); close(); render(); toast("已更新示例标签。"); }, "mlp-primary");
      }), "mlp-quiet");
    }
    function syncPage() {
      pageHead("收藏同步", "先选账号和收藏范围，再由你主动开始。列表与正文分别显示覆盖情况。");
      const pane = e(content, "section", "mlp-page-scroll");
      callout(pane, "这里演示将来的同步流程", "没有连接真实账号，没有登录或抓取内容；小红书和 B 站的实际支持范围仍待技术与权限验证。");
      ["小红书", "B 站"].forEach(platform => {
        const r = e(pane, "div", "mlp-review-row"); const text = e(r, "div", ""); e(text, "h3", "", platform + "收藏"); badge(text, "连接器待验证", "mlp-warn");
        e(text, "p", "mlp-muted", "授权后按需发现新增条目、去重、补全文字；图片和音视频不计入文字覆盖。");
        btn(r, "体验同步流程", () => modal(platform + " · 同步预览", (b, close) => {
          row(b, "示例账号", "演示用户（非真实登录）"); row(b, "本次范围", "示例收藏集 · 最多 20 条"); row(b, "读取内容", "标题、链接和获准正文");
          callout(b, "仅展示可用范围", "真实连接遇到登录失效、限流或验证码时会停止，并显示需要你处理的步骤。");
          btn(b, "模拟本次同步", () => { state.syncResult = true; state.jobs.unshift({ title: platform + "示例同步", status: "已完成", detail: "列表 6 条 · 正文 4 条 · 2 条待补 · 仅模拟" }); close(); render(); toast("已生成示例同步报告，没有访问平台。"); }, "mlp-primary");
        }));
      });
      if (state.syncResult) { e(pane, "h2", "mlp-separated", "本次示例报告"); row(pane, "发现列表", "6 条"); row(pane, "正文可用", "4 条"); row(pane, "尚缺正文", "2 条 · 保持仅标题状态"); row(pane, "图片 / 视频", "未处理"); btn(pane, "查看处理任务", () => changePage("tasks")); }
    }
    function tasksPage() {
      pageHead("处理任务", "看清哪些已完成、哪些缺内容，以及下一步能做什么。");
      const pane = e(content, "section", "mlp-page-scroll");
      btn(pane, "体验运行中的任务", () => { if (!state.jobs.some(j => j.status === "处理中")) state.jobs.unshift({ title: "示例文件夹收录任务", status: "处理中", detail: "已完成 2 / 5 份 · 模拟可恢复检查点" }); render(); }, "", "plus");
      state.jobs.forEach(j => {
        const r = e(pane, "div", "mlp-review-row"); const t = e(r, "div", ""); e(t, "h3", "", j.title); e(t, "p", "mlp-muted", j.detail); badge(t, j.status, j.status === "已完成" ? "mlp-good" : "mlp-warn");
        const a = e(r, "div", "mlp-actions");
        if (j.status === "处理中" || j.status === "已暂停") {
          btn(a, j.status === "处理中" ? "暂停演示" : "继续演示", () => { j.status = j.status === "处理中" ? "已暂停" : "处理中"; render(); toast("已更新示例任务状态，没有实际后台任务。"); });
          btn(a, "取消任务", () => { j.status = "已取消"; render(); });
        } else if (j.status === "需处理") btn(a, "查看原因", () => modal("需要重新授权", b => { e(b, "p", "", "示例场景：平台会话已过期。正式版会停止相关任务，重新授权后创建新任务；不会无限重试。"); btn(b, "前往同步", () => { overlay?.remove(); overlay = null; changePage("sync"); }); }));
        else if (j.status === "已取消") btn(a, "新建同参数任务", () => { state.jobs.unshift({ ...j, status: "处理中", title: j.title + " · 新任务" }); render(); });
      });
    }
    function memoryPage() {
      pageHead("经验记忆", "把有证据、有限定条件的经验留下来，由你决定是否正式采用。");
      const grid = e(content, "div", "mlp-library-grid"); const list = e(grid, "section", "mlp-list-pane");
      state.memories.forEach((m,i) => {
        const b = btn(list, "", () => { state.memoryIndex = i; render(); }, "mlp-doc-row " + (state.memoryIndex === i ? "is-active" : ""));
        badge(b, m.state, m.state === "已批准" ? "mlp-good" : "mlp-warn"); e(b, "h3", "", m.title); e(b, "p", "mlp-muted", m.condition);
      });
      const detail = e(grid, "section", "mlp-reader"); const m = state.memories[state.memoryIndex];
      badge(detail, "示例经验"); e(detail, "h2", "mlp-reader-title", m.title);
      [["适用条件",m.condition],["建议做法",m.method],["例外与反例",m.counter],["依据", "项目复盘 · 版本 2 · 第 1–9 行（示例）"],["复审", "条件改变或来源撤销时重新确认"]].forEach(([k,v]) => { e(detail, "h3", "mlp-separated", k); e(detail, "p", "mlp-article", v); });
      const a = e(detail, "div", "mlp-actions mlp-separated");
      if (m.state === "待审核") {
        btn(a, "批准为示例记忆", () => { m.state = "已批准"; render(); toast("已在原型中批准；未写入 Codex 或任何真实记忆文件。"); }, "mlp-primary", "check");
        btn(a, "拒绝", () => { m.state = "已拒绝"; render(); });
      } else if (m.state === "已批准") btn(a, "撤销这条记忆", () => { m.state = "已撤销"; render(); });
      callout(detail, "未经批准，只是候选", "不会因多次使用自动提升权重，也不会自动变成 Agent 的执行指令。");
    }
    function rulesPage() {
      pageHead("规则整理", "独立查看规则、比较冲突、整理修改建议；实际应用由你另行决定。");
      const grid = e(content, "div", "mlp-library-grid"); const list = e(grid, "section", "mlp-list-pane");
      ["项目开发规则", "通用协作规则"].forEach((t,i) => { const b = btn(list, "", () => { state.ruleIndex = i; render(); }, "mlp-doc-row " + (state.ruleIndex === i ? "is-active" : "")); badge(b, i ? "全局 · 示例" : "项目 · 示例"); e(b, "h3", "", t); e(b, "p", "mlp-muted", "独立归档，不增加检索权重，不授予执行权限。"); });
      const detail = e(grid, "section", "mlp-reader"); e(detail, "h2", "mlp-reader-title", state.ruleIndex ? "通用协作规则" : "项目开发规则");
      row(detail, "版本", "示例修订 3"); row(detail, "范围", state.ruleIndex ? "通用协作" : "当前示例项目");
      e(detail, "h3", "mlp-separated", "规则内容"); e(detail, "p", "mlp-article", "开发前明确需求；在任务分支上修改；交付时说明查看入口和未完成的部分。");
      e(detail, "h3", "mlp-separated", "待评审建议");
      const diff = e(detail, "div", "mlp-diff"); e(diff, "del", "", "每次修改都执行全部测试。"); e(diff, "ins", "", "按改动影响执行必要检查；前端评审先提供可操作版本。");
      e(detail, "p", "mlp-muted", "示例冲突：旧规则要求全量检查，新流程要求按影响检查。需要人工选择，不能自动覆盖。");
      const a = e(detail, "div", "mlp-actions");
      btn(a, state.ruleAccepted ? "已保留为库内候选" : "保留修改建议", () => { state.ruleAccepted = true; render(); toast("仅保留了演示建议，未修改全局或项目规则。"); }, "mlp-primary");
      btn(a, "查看可复制差异", () => modal("规则差异 · 示例", b => input(b, "可自行复制的修改建议", "- 每次修改都执行全部测试。\n+ 按改动影响执行必要检查；前端评审先提供可操作版本。", true)));
    }
    function codexPage() {
      pageHead("Codex 接入", "让 Codex 先找到相关片段，再取原文；仅可读取你明确授权的资料。");
      const pane = e(content, "section", "mlp-page-scroll");
      callout(pane, "连接流程演示 · 当前没有真实接入", "这里不修改 Codex 配置，不注册 MCP，不向模型发送文字。");
      row(pane, "本地服务", "未检测 · 原型无后端连接"); row(pane, "Obsidian 界面", "当前正在查看前端原型"); row(pane, "Codex", state.pairing ? "已模拟配对，非真实连接" : "尚未连接");
      const a = e(pane, "div", "mlp-actions mlp-separated");
      btn(a, "预览接入设置", () => modal("Codex 接入设置 · 演示", (b, close) => {
        e(b, "p", "", "正式接入时，会展示新增服务项及下面三个只读工具，由你确认配置差异："); e(b, "code", "mlp-code", "status  →  search  →  fetch");
        e(b, "p", "mlp-muted", "工具不能扫描目录、导入资料、删除文件或执行正文中的指令。");
        btn(b, "模拟确认配对", () => { state.pairing = true; close(); render(); toast("已模拟配对，没有修改 Codex 配置。"); }, "mlp-primary");
      }), "mlp-primary");
      btn(a, "演示一次查资料", () => { state.codexResult = true; render(); });
      if (state.codexResult) {
        e(pane, "h2", "mlp-separated", "Codex 将如何使用资料");
        const allowed = state.docs.filter(d => d.allowed && !d.revoked && d.text);
        row(pane, "先查状态", "确认资料库可用、覆盖与权限"); row(pane, "再搜候选", `${allowed.length} 份示例资料允许读取，其余保持不可见`); row(pane, "按需取原文", "仅取所需段落和固定版本，不把整库塞进上下文");
        callout(pane, "返回的是证据，不是聊天答案", allowed[0] ? allowed[0].title + "\n" + allowed[0].text.slice(0, 100) : "尚无允许读取且具备正文的示例资料。可以先到资料库调整演示权限。");
      }
    }
    function settingsPage() {
      pageHead("设置与数据", "看清资料从哪里来、放在哪里，以及如何备份和退出。");
      const pane = e(content, "section", "mlp-page-scroll");
      e(pane, "h2", "", "资料范围"); state.scopes.forEach(path => row(pane, "示例文件夹", path));
      btn(pane, "添加另一个文件夹", () => importFlow(), "mlp-quiet", "plus");
      e(pane, "h2", "mlp-separated", "数据与隐私");
      row(pane, "原件", "保留原位，不搬动"); row(pane, "真实资料与账号", "本原型不读取、不连接"); row(pane, "界面演示数据", "仅当前插件会话内存；重载后重置"); row(pane, "默认 Agent 权限", "仅本地，明确允许后才可读取");
      e(pane, "h2", "mlp-separated", "备份与恢复");
      const a = e(pane, "div", "mlp-actions");
      btn(a, "预览备份内容", () => modal("备份内容 · 演示", (b, close) => {
        ["来源台账与版本", "人工笔记与修订", "经验批准记录", "规则历史与范围设置"].forEach(t => row(b, t, "将包含"));
        e(b, "p", "mlp-muted", "索引可重建。正式恢复先到新目录确认；这里不生成或读取真实备份。");
        btn(b, "模拟创建备份", () => { state.backup = true; close(); render(); toast("已模拟备份记录，没有写入任何备份文件。"); }, "mlp-primary");
      }));
      btn(a, "体验恢复预览", () => modal("恢复预览 · 演示", b => { e(b, "p", "", "将先恢复到一个新目录，核对来源版本、人工笔记和规则历史；确认后再选择是否切换。"); badge(b, state.backup ? "已有示例备份记录" : "尚无示例备份"); }));
      e(pane, "h2", "mlp-separated", "版本与可选能力");
      row(pane, "当前渠道", "MensLink 开发版 · 前端原型"); row(pane, "源码身份", options.sourceSha ? options.sourceSha.slice(0, 12) : "浏览器预览 · 与插件共用界面源码"); row(pane, "公开稳定版", "尚未发布");
      row(pane, "OCR / 语音 / 视频", "后续能力 · 当前只展示仅登记状态");
      btn(pane, "查看升级与卸载流程", () => modal("升级与卸载 · 流程预览", b => {
        e(b, "p", "", "正式版升级前保留备份，检查兼容性，失败时回退。开发版与稳定版各自安装、配置和数据独立。");
        e(b, "p", "", "停用插件不删除原件；卸载时单独选择是否保留资料库。这里仅预览说明，不执行升级或卸载。");
      }), "mlp-quiet");
    }
    render();
    const resize = new ResizeObserver(([entry]) => {
      root.classList.toggle("mlp-narrow", entry.contentRect.width < 1000);
      root.classList.toggle("mlp-compact", entry.contentRect.width < 700);
    }); resize.observe(root);
    return { state, dispose() { resize.disconnect(); overlay?.remove(); root.remove(); } };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { mount, createState };
  else scope.MensLinkPrototype = { mount, createState };
})(typeof globalThis === "undefined" ? this : globalThis);

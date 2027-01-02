"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");

const repo = path.resolve(__dirname, "../..");
const cli = process.env.MENSLINK_SELECTION_CLI || path.join(repo, "apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
const runtime = process.env.DOTNET_ROOT || path.join(repo, "local/toolchains/dotnet");
const accountId = "00000000000000000000aaaa";
const otherAccount = "00000000000000000000bbbb";
const id = n => n.toString(16).padStart(24, "0");
const row = (n, body = "", extra = {}) => ({id:id(n), title:"合成在线收藏" + n,
  url:"https://www.xiaohongshu.com/explore/" + id(n), body, album:"合成专辑", category:"", ...extra});

function setup(t) {
  const local = path.join(repo, "local");
  fs.mkdirSync(local, {recursive:true});
  const root = fs.mkdtempSync(path.join(local, "favorite-sync-check-"));
  const vault = path.join(root, "vault"), data = path.join(root, "data");
  fs.mkdirSync(vault);
  t.after(() => {
    assert.equal(path.dirname(root), local);
    fs.rmSync(root, {recursive:true, force:true});
  });
  function call(command, request) {
    const args = [command, "--data-root", data, ...(request ? ["--request", "-"] : [])];
    const dll = cli.endsWith(".dll");
    const result = spawnSync(dll ? path.join(runtime, "dotnet.exe") : cli, dll ? [cli, ...args] : args, {
      cwd:repo, env:{...process.env, DOTNET_ROOT:runtime, DOTNET_ROOT_X64:runtime}, windowsHide:true,
      encoding:"utf8", timeout:30000, maxBuffer:32*1024*1024, input:request && JSON.stringify(request)
    });
    assert.ifError(result.error);
    const value = JSON.parse(result.stdout);
    if (value.error) throw Object.assign(Error(value.error), {code:value.error});
    assert.equal(result.status, 0, result.stderr);
    return value;
  }
  call("init");
  function sync(operation, fields = {}, account = accountId) {
    return call("favorite-sync", {operation, vault_root:vault, account_id:account, ...fields});
  }
  const begin = (limit = 30, account = accountId) => sync("begin", {limit}, account);
  const batch = (run, number, rows, account = accountId) => sync("batch", {run_id:run.run_id, batch_id:number, rows}, account);
  const status = (run, account = accountId) => sync("status", {run_id:run.run_id}, account);
  const finish = (run, reason, account = accountId) => sync("finish", {run_id:run.run_id, reason}, account);
  const cards = (account = "小红书:" + accountId) => call("favorites", {operation:"list", vault_root:vault, account}).cards;
  const ack = (card, account = "小红书:" + accountId) => call("favorites", {
    operation:"ack", vault_root:vault, account, id:card.id, card_version:card.card_version
  });
  function db(work) {
    const connection = new DatabaseSync(path.join(data, "catalog.sqlite"));
    try { return work(connection); } finally { connection.close(); }
  }
  const counts = () => db(c => Object.fromEntries(["sources", "revisions", "favorite_cards", "favorite_sync_batches"]
    .map(table => [table, c.prepare("SELECT COUNT(*) AS n FROM " + table).get().n])));
  const search = query => call("catalog", {operation:"search", query}).hits;
  const fetch = hit => call("catalog", {operation:"fetch", source_id:hit.source_id, revision_id:hit.revision_id, chunk_id:hit.chunk_id}).hit;
  return {root, vault, data, call, sync, begin, batch, status, finish, cards, ack, db, counts, search, fetch};
}

test("限定观察建立稳定卡片及正文分层，清单与状态不返回全部正文", t => {
  const s = setup(t);
  assert.deepEqual(s.sync("list"), {runs:[], account:"小红书:" + accountId});
  const {run, account} = s.begin(3);
  assert.equal(account, "小红书:" + accountId);
  assert.equal(run.state, "running");
  assert.equal(run.limit, 3);
  assert.equal(run.denominator, null);
  assert.equal(run.completeness, "unknown");
  assert.equal(Date.parse(run.expires_at) - Date.parse(run.created_at), 30*60*1000);
  const accepted = s.batch(run, 1, [row(1), row(1), row(2, "只来自浏览器的可见配文")]);
  assert.equal(accepted.cards.length, 2);
  assert.deepEqual([accepted.run.observed_count, accepted.run.body_count, accepted.run.title_count, accepted.run.last_batch_id], [2,1,1,1]);
  assert.ok(accepted.cards.every(card => card.pending));
  assert.ok(s.search("可见配文").every(hit => hit.text_kind === "browser_visible_text" && hit.coverage === "native_text_partial"));
  assert.equal(s.search("合成在线收藏1")[0].text_kind, "title_metadata");
  assert.deepEqual(s.status(run).cards, []);
  assert.equal(JSON.stringify(s.status(run)).includes("只来自浏览器"), false);
  assert.equal(JSON.stringify(s.sync("list")).includes("只来自浏览器"), false);
  s.db(c => assert.equal(c.prepare("SELECT COUNT(*) AS n FROM sources WHERE agent_allowed<>0").get().n, 0));
  assert.equal(fs.readdirSync(path.join(s.data, "backups")).length, 1);
});

test("相同批次重试只返回当前卡，不重复计数或创建修订；异内容和跳号拒绝", t => {
  const s = setup(t), {run} = s.begin();
  const rows = [row(1, "可见配文一次提交")];
  const first = s.batch(run, 1, rows);
  const counts = s.counts();
  s.ack(first.cards[0]);
  const replay = s.batch(run, 1, rows);
  assert.deepEqual(s.counts(), counts);
  assert.equal(replay.run.observed_count, 1);
  assert.equal(replay.cards[0].pending, false);
  assert.throws(() => s.batch(run, 1, [row(1, "不同内容")]), {code:"favorite_sync_batch_conflict"});
  assert.throws(() => s.batch(run, 3, [row(2)]), {code:"favorite_sync_batch_order"});
  assert.deepEqual(s.counts(), counts);
  const final = s.finish(run, "page_end");
  assert.equal(final.run.state, "completed_observation");
  assert.equal(s.batch(run, 1, rows).run.state, "completed_observation");
  assert.throws(() => s.batch(run, 2, [row(2)]), {code:"favorite_sync_finished"});
});

test("规范化批次拒绝非法 ID、URL、控制符、超长与超批量输入", t => {
  const s = setup(t), {run} = s.begin();
  for (const rows of [[], Array(6).fill(row(1))]) {
    assert.throws(() => s.batch(run, 1, rows), {code:"favorite_sync_batch_limit"});
  }
  for (const bad of [row(1, "", {id:"not-an-id"}), row(1, "", {title:""}),
    row(1, "", {title:"x".repeat(1001)}), row(1, "\0"), row(1, "x".repeat(100001)),
    row(1, "", {album:"a\nb"}), row(1, "", {category:null})]) {
    assert.throws(() => s.batch(run, 1, [bad]), {code:"invalid_argument"});
  }
  for (const url of ["https://example.invalid/", "file:///C:/data", row(2).url, row(1).url + "?token=private"]) {
    assert.throws(() => s.batch(run, 1, [row(1, "", {url})]), {code:"favorite_sync_url_invalid"});
  }
  assert.throws(() => s.batch(run, 1, [row(1), row(1, "冲突配文")]), {code:"favorite_conflict"});
  assert.throws(() => s.sync("begin", {path:"C:/not-accepted.tsv"}), {code:"operation_failed"});
  assert.throws(() => s.begin(31), {code:"invalid_argument"});
  assert.throws(() => s.begin(0), {code:"invalid_argument"});
  assert.throws(() => s.begin(30, "本人"), {code:"invalid_argument"});
  assert.deepEqual(s.counts(), {sources:0, revisions:0, favorite_cards:0, favorite_sync_batches:0});
  assert.equal(s.status(run).run.last_batch_id, 0);
});

test("账号与 Vault 绑定、范围上限逐个 distinct 计算且失败整批不保存", t => {
  const s = setup(t), {run} = s.begin(2);
  s.batch(run, 1, [row(1), row(1)]);
  assert.throws(() => s.batch(run, 2, [row(2), row(3)]), {code:"favorite_sync_range_limit"});
  assert.equal(s.counts().sources, 1);
  assert.equal(s.status(run).run.last_batch_id, 1);
  assert.throws(() => s.status(run, otherAccount), {code:"favorite_sync_not_found"});
  const otherVault = path.join(s.root, "other-vault"); fs.mkdirSync(otherVault);
  assert.throws(() => s.sync("status", {run_id:run.run_id, vault_root:otherVault}), {code:"favorite_sync_not_found"});
  const other = s.begin(2, otherAccount).run;
  const different = s.batch(other, 1, [row(1)], otherAccount).cards[0];
  assert.notEqual(different.source_id, s.cards()[0].source_id);
  assert.notEqual(different.note_path, s.cards()[0].note_path);
  s.batch(run, 2, [row(2)]);
  assert.equal(s.status(run).run.observed_count, 2);
});

test("检查点保存失败时来源、修订和卡片全部回滚，同序号可重试", t => {
  const s = setup(t), {run} = s.begin();
  s.db(c => c.exec("CREATE TRIGGER reject_sync_batch BEFORE INSERT ON favorite_sync_batches BEGIN SELECT RAISE(ABORT,'synthetic checkpoint failure'); END"));
  assert.throws(() => s.batch(run, 1, [row(1, "事务配文")]), {code:"operation_failed"});
  assert.deepEqual(s.counts(), {sources:0, revisions:0, favorite_cards:0, favorite_sync_batches:0});
  assert.equal(s.status(run).run.last_batch_id, 0);
  s.db(c => c.exec("DROP TRIGGER reject_sync_batch"));
  assert.equal(s.batch(run, 1, [row(1, "事务配文")]).run.last_batch_id, 1);
  assert.deepEqual(s.counts(), {sources:1, revisions:1, favorite_cards:1, favorite_sync_batches:1});
});

test("缺文原因持久化并绑定批次重放，同轮补文后从缺文表移除", t => {
  const s = setup(t), {run} = s.begin();
  const missing = {run_id:run.run_id,batch_id:1,rows:[row(1)],caption_issue:"detail_timeout"};
  const accepted = s.sync("batch", missing);
  assert.deepEqual(s.status(run).run.caption_issues,[{id:id(1),title:row(1).title,reason:"detail_timeout"}]);
  assert.throws(() => s.sync("batch",{...missing,caption_issue:"detail_unavailable"}),{code:"favorite_sync_batch_conflict"});
  assert.throws(() => s.sync("batch",{...missing,batch_id:2,rows:[row(1,"补齐")]}),{code:"invalid_argument"});
  s.ack(accepted.cards[0]);
  assert.deepEqual(s.batch(run,2,[row(1,"补齐")]).run.caption_issues,[]);
});

test("缺文新轮可补齐，pending 冲突拒绝；空文、截断或不同片段都不降级已得配文", t => {
  const s = setup(t), first = s.begin().run;
  const original = s.batch(first, 1, [row(1)]).cards[0];
  const oldHit = s.search("合成在线收藏1")[0];
  assert.throws(() => s.batch(first, 2, [row(1, "完整可见配文")]), {code:"favorite_changed"});
  assert.equal(s.status(first).run.last_batch_id, 1);
  s.ack(original); s.finish(first, "no_progress");
  const second = s.begin().run;
  const enriched = s.batch(second, 1, [row(1, "完整可见配文")]).cards[0];
  assert.equal(enriched.source_id, original.source_id);
  assert.equal(enriched.note_path, original.note_path);
  assert.notEqual(enriched.revision_id, original.revision_id);
  assert.equal(s.fetch(oldHit).citation, oldHit.citation);
  assert.equal(s.fetch(oldHit).coverage, "title_only");
  s.ack(enriched);
  const counts = s.counts();
  for (const [index, body] of ["", "完整", "另一片段不应覆盖原文"].entries()) {
    const result = s.batch(second, index + 2, [row(1, body)]);
    assert.equal(result.cards[0].body, enriched.body);
    assert.equal(result.cards[0].revision_id, enriched.revision_id);
    assert.equal(result.cards[0].pending, false);
  }
  assert.equal(s.counts().revisions, counts.revisions);
  const extended = s.batch(second, 5, [row(1, "完整可见配文\n新增可见段落")]).cards[0];
  assert.match(extended.body, /新增可见段落/);
  assert.notEqual(extended.revision_id, enriched.revision_id);
  assert.equal(s.status(second).run.observed_count, 1);
  assert.equal(s.status(second).run.body_count, 1);
});

test("撤销来源不能由新轮或批次复活，同批次重放只回传撤销状态", t => {
  const s = setup(t), {run} = s.begin();
  const rows = [row(1, "撤销保护合成文")];
  const [card] = s.batch(run, 1, rows).cards;
  const hit = s.search("撤销保护合成文")[0];
  s.call("catalog", {operation:"withdraw", source_id:card.source_id});
  assert.equal(s.batch(run, 1, rows).cards[0].withdrawn, true);
  assert.throws(() => s.batch(run, 2, [row(2), ...rows]), {code:"source_withdrawn"});
  const next = s.begin().run;
  assert.throws(() => s.batch(next, 1, rows), {code:"source_withdrawn"});
  assert.throws(() => s.ack(card), {code:"source_withdrawn"});
  assert.throws(() => s.fetch(hit), {code:"version_not_found_or_not_authorized"});
  assert.deepEqual(s.search("撤销保护合成文"), []);
  assert.equal(s.counts().sources, 1);
  assert.equal(s.status(next).run.observed_count, 0);
});

test("过期阻止新批次，已提交重试及显式 finish 可收尾；所有结束原因保留未知分母", t => {
  const s = setup(t), {run} = s.begin();
  const rows = [row(1)]; s.batch(run, 1, rows);
  s.db(c => c.prepare("UPDATE favorite_sync_runs SET payload=json_set(payload,'$.run.expires_at',?) WHERE id=?")
    .run("2000-01-01T00:00:00.0000000+00:00", run.run_id));
  assert.throws(() => s.batch(run, 2, [row(2)]), {code:"favorite_sync_expired"});
  assert.equal(s.batch(run, 1, rows).cards.length, 1);
  assert.equal(s.finish(run, "cancelled").run.state, "cancelled");
  assert.equal(s.finish(run, "cancelled").run.state, "cancelled");
  assert.throws(() => s.finish(run, "page_end"), {code:"favorite_sync_finished"});
  const states = {range_limit:"partial", page_end:"completed_observation", no_progress:"partial",
    login_required:"blocked", captcha_required:"blocked", rate_limited:"blocked", page_changed:"partial", cancelled:"cancelled",
    browser_closed:"partial", failed:"failed"};
  for (const [reason, state] of Object.entries(states)) {
    const fresh = s.begin().run;
    const stopped = s.finish(fresh, reason).run;
    assert.equal(stopped.reason, reason);
    assert.equal(stopped.state, state);
    assert.equal(stopped.denominator, null);
    assert.equal(stopped.completeness, "unknown");
  }
  assert.throws(() => s.finish(s.begin().run, "all_collections_complete"), {code:"invalid_argument"});
  assert.equal(s.cards().length, 1);
});

test("历史 TSV 账号不合并，保留旧证据层，同名旧scope拒绝在线认领", t => {
  const s = setup(t);
  const file = path.join(s.root, "旧导入.tsv");
  fs.writeFileSync(file, "笔记ID\t标题\t配文\n" + id(1) + "\t旧清单\t原导入配文\n", "utf8");
  function imported(account) {
    const plan = s.call("favorites", {operation:"preview", vault_root:s.vault, account, path:file});
    return s.call("favorites", {operation:"commit", vault_root:s.vault, account, token:plan.token}).cards[0];
  }
  const old = imported("本人");
  const run = s.begin().run;
  const current = s.batch(run, 1, [row(1, "浏览器新观察配文")]).cards[0];
  assert.notEqual(current.source_id, old.source_id);
  assert.notEqual(current.note_path, old.note_path);
  assert.equal(s.search("原导入配文")[0].text_kind, "imported_native_text");
  assert.equal(s.search("浏览器新观察配文")[0].text_kind, "browser_visible_text");
  assert.throws(() => imported("小红书:" + accountId), {code:"favorite_sync_scope_reserved"});
  imported("小红书:" + otherAccount);
  assert.throws(() => s.begin(30, otherAccount), {code:"favorite_sync_scope_conflict"});
});

test("最近20轮只含摘要；每scope历史与每run批次都有硬上限", t => {
  const s = setup(t), {run} = s.begin();
  s.db(c => {
    const seed = JSON.parse(c.prepare("SELECT payload FROM favorite_sync_runs WHERE id=?").get(run.run_id).payload);
    const insert = c.prepare("INSERT INTO favorite_sync_runs VALUES(?,?,?,?)");
    const scope = c.prepare("SELECT scope FROM favorite_sync_runs WHERE id=?").get(run.run_id).scope;
    for (let i=1; i<200; i++) {
      const value = structuredClone(seed), fresh = require("node:crypto").randomUUID();
      value.run.run_id = fresh;
      insert.run(fresh, scope, JSON.stringify(value), Date.now()/1000 + i);
    }
  });
  assert.equal(s.sync("list").runs.length, 20);
  assert.equal(s.sync("list").runs.some(r => r.run_id === run.run_id), false);
  assert.throws(() => s.begin(), {code:"favorite_sync_history_limit"});
  assert.throws(() => s.batch(run, 301, [row(1)]), {code:"favorite_sync_batch_limit"});
});

test("收藏进入队列时复用原文与固定引用；等待补文、手动分类和重复观察共用一条记录", t => {
  const s = setup(t), run = s.begin().run;
  const batch = (n, rows) => s.sync("batch", {run_id:run.run_id,batch_id:n,rows,enqueue:true});
  const list = () => s.call("collection",{operation:"list"}).entries;
  const categorize = (entry, category) => s.call("collection",{operation:"favorite-category",id:entry.id,expected_revision:entry.revision,category});
  const first = batch(1,[row(1)]), card = first.cards[0], entry = first.entries[0];
  const reference = s.search(card.title)[0];
  assert.equal(entry.input.kind,"favorite");
  assert.equal(entry.input.favorite.has_body,false);
  assert.equal(entry.input.favorite.source_id,card.source_id);
  assert.deepEqual(batch(1,[row(1)]).entries,[entry]);
  assert.equal(list().length,1);
  assert.throws(()=>s.call("collection",{operation:"complete",updates:[{id:entry.id,expected_revision:entry.revision,note_paths:[card.note_path]}]}),{code:"outside_scope"});
  const get = (version, operation="get") => s.call("favorites",{operation,account:first.account,vault_root:s.vault,id:card.id,card_version:version});
  assert.equal(get(card.card_version).card.title,card.title);
  assert.deepEqual(get(card.card_version,"enqueue").entry,entry);
  const changed = categorize(entry,"  我的专题  ").entries[0];
  assert.equal(changed.input.category_override,"我的专题");
  assert.throws(()=>categorize(entry,"旧窗口的分类"),{code:"collection_changed"});
  assert.throws(()=>categorize(changed,"多行\n类别"),{code:"invalid_argument"});
  const updated = batch(2,[row(1,"合成可见配文\n\n第二段正文😀")]);
  const next = updated.entries[0], updatedCard = updated.cards[0];
  assert.equal(next.id,changed.id);
  assert.equal(next.input.favorite.has_body,true);
  assert.equal(next.input.category_override,"我的专题");
  assert.equal(next.input.text,null);
  assert.equal(next.input.favorite.note_path,card.note_path);
  assert.notEqual(next.input.favorite.revision_id,entry.input.favorite.revision_id);
  assert.equal(s.fetch(reference).citation,reference.citation);
  assert.equal(get(updatedCard.card_version).card.body,"合成可见配文\n\n第二段正文😀");
  assert.throws(()=>get(card.card_version),{code:"favorite_changed"});
  assert.equal(s.counts().sources,1);
  assert.throws(()=>s.call("collection",{operation:"add",items:[next.input]}),{code:"invalid_argument"});
  assert.throws(()=>s.call("catalog",{operation:"publish",collection_id:next.id,origin:next.input.path,vault_root:s.vault,note_path:card.note_path}),{code:"favorite_evidence_requires_review"});
  const create = input => s.call("collection-queue",{operation:"create",collection_id:next.id,state:"queued",payload:{input}});
  assert.throws(()=>create(entry.input),{code:"outside_scope"});
  const job = create(next.input).tasks[0];
  assert.throws(()=>categorize(next,"活动中"),{code:"collection_changed"});
  s.ack(updatedCard);
  assert.deepEqual(batch(3,[row(1,updatedCard.body)]).entries,[next]);
  assert.throws(()=>batch(4,[row(2),row(1,updatedCard.body+"\n新增段落")]),{code:"collection_changed"});
  assert.equal(s.status(run).run.last_batch_id,3);
  assert.equal(s.counts().sources,1);
  s.call("collection-queue",{operation:"save",id:job.id,expected_revision:job.revision,state:"stopped",payload:job.payload});
  const organized = s.call("collection",{operation:"complete",updates:[{id:next.id,expected_revision:next.revision,note_paths:[card.note_path]}]}).entries[0];
  assert.equal(organized.state,"organized");
  assert.deepEqual(batch(4,[row(1,updatedCard.body)]).entries,[organized]);
  const last=batch(5,[row(1,updatedCard.body+"\n补齐段落")]).entries[0];
  assert.equal(last.id,next.id);
  assert.deepEqual(last.note_paths,[card.note_path]);
  assert.equal(last.state,"collected");
  assert.equal(last.input.category_override,"我的专题");
  // Simulate revocation after the host rechecked the article but before it records completion.
  const finalCard = get(last.input.favorite.card_version).card;
  s.ack(finalCard);
  const completeLast = () => s.call("collection",{operation:"complete",updates:[{id:last.id,expected_revision:last.revision,note_paths:[finalCard.note_path]}]});
  s.call("catalog",{operation:"withdraw",source_id:card.source_id});
  assert.throws(completeLast,{code:"source_withdrawn"});
  assert.deepEqual(list(),[last]);
  assert.deepEqual(batch(5,[row(1,updatedCard.body+"\n补齐段落")]).entries,[]);
  assert.throws(()=>get(last.input.favorite.card_version,"enqueue"),{code:"source_withdrawn"});
  assert.throws(()=>create(last.input),{code:"favorite_changed"});
});

test("清单入队和浏览器检查点均在事务内提交，账号隔离与历史笔记保留", t => {
  const s=setup(t), file=path.join(s.root,"收藏.tsv");
  const sheet=(account,body="")=>{
    fs.writeFileSync(file,`笔记ID\t标题\t配文\n${id(1)}\t测试条目\t${body}\n`,"utf8");
    const plan=s.call("favorites",{operation:"preview",vault_root:s.vault,account,path:file});
    if(plan.errors.length)return plan;
    return s.call("favorites",{operation:"commit",vault_root:s.vault,account,path:file,token:plan.token,enqueue:true});
  };
  const first=sheet("导入一"), second=sheet("导入二","正文");
  assert.notEqual(first.entries[0].id,second.entries[0].id);
  assert.equal(first.entries[0].input.favorite.note_path,first.cards[0].note_path);
  const oldFile=path.join(s.vault,first.cards[0].note_path);
  fs.mkdirSync(path.dirname(oldFile),{recursive:true});fs.writeFileSync(oldFile,"尚未 ACK 的旧投影","utf8");
  assert.ok(sheet("导入一","后续配文").errors.length);
  assert.equal(fs.readFileSync(oldFile,"utf8"),"尚未 ACK 的旧投影");
  const run=s.begin().run;
  s.db(c=>c.exec("CREATE TRIGGER reject_queue_insert BEFORE INSERT ON collection_items BEGIN SELECT RAISE(ABORT,'synthetic queue write failure'); END"));
  const fields={run_id:run.run_id,batch_id:1,rows:[row(1,"合成观察")],enqueue:true};
  assert.throws(()=>s.sync("batch",fields),{code:"operation_failed"});
  assert.equal(s.cards().length,0);
  assert.equal(s.status(run).run.last_batch_id,0);
  assert.deepEqual(s.search("合成观察"),[]);
  s.db(c=>c.exec("DROP TRIGGER reject_queue_insert"));
  const saved=s.sync("batch",fields);
  assert.equal(saved.entries.length,1);
  assert.equal(s.call("collection",{operation:"list"}).entries.length,3);
  assert.equal(fs.existsSync(path.join(s.vault,saved.cards[0].note_path)),false);
});

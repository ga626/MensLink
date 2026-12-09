"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {DatabaseSync} = require("node:sqlite");
const {createHash} = require("node:crypto");
const {mergeCard} = require("../../integrations/obsidian/favorites");
const {inspectLegacyFavorites} = require("../../integrations/obsidian/favorites-legacy");

const repo = path.resolve(__dirname, "../..");
const cli = process.env.MENSLINK_SELECTION_CLI || path.join(repo, "apps/MensLink.Cli/bin/Debug/net10.0/menslink.dll");
const runtime = process.env.DOTNET_ROOT || path.join(repo, "local/toolchains/dotnet");
const fixtures = path.join(repo, "tests/fixtures/favorites");
const initialFile = path.join(fixtures, "收藏清单-首次.tsv");
const updateFile = path.join(fixtures, "收藏清单-更新.tsv");
const firstId = "0000000000000000000000a1";
const otherId = "0000000000000000000000b2";
const title = "合成示例：工作笔记";
const sentence = "蓝色刻度尺标记了第三次测量";

function setup(t) {
  const local = path.join(repo, "local");
  fs.mkdirSync(local, {recursive:true});
  const root = fs.mkdtempSync(path.join(local, "favorites-check-"));
  const vault = path.join(root, "vault");
  const data = path.join(root, "data");
  fs.mkdirSync(vault);
  t.after(() => {
    assert.equal(path.dirname(root), local);
    fs.rmSync(root, {recursive:true, force:true});
  });

  function call(command, request) {
    const args = [command, "--data-root", data];
    if (request) args.push("--request", "-");
    const isDll = cli.endsWith(".dll");
    const processResult = spawnSync(isDll ? path.join(runtime, "dotnet.exe") : cli, isDll ? [cli, ...args] : args, {
      cwd:repo, env:{...process.env, DOTNET_ROOT:runtime, DOTNET_ROOT_X64:runtime}, windowsHide:true,
      encoding:"utf8", timeout:30000, maxBuffer:32 * 1024 * 1024,
      input: request && JSON.stringify(request)
    });
    assert.ifError(processResult.error);
    const result = JSON.parse(processResult.stdout);
    if (result.error) throw Object.assign(Error(result.error), {code:result.error});
    assert.equal(processResult.status, 0, processResult.stderr);
    return result;
  }
  call("init");
  function favorite(operation, fields = {}, account = "本人") {
    return call("favorites", {operation, vault_root:vault, account, ...fields});
  }
  function preview(file, account) {
    return favorite("preview", {path:file}, account);
  }
  function commit(file, account) {
    const plan = preview(file, account);
    assert.deepEqual(plan.errors, []);
    return favorite("commit", {path:file, token:plan.token}, account);
  }
  function cards(account) {
    return favorite("list", {}, account).cards;
  }
  function acknowledge(card, account) {
    return favorite("ack", {id:card.id, card_version:card.card_version}, account);
  }
  function write(name, lines) {
    const file = path.join(root, name);
    fs.writeFileSync(file, lines.join("\n") + "\n", "utf8");
    return file;
  }
  function search(query) {
    return call("catalog", {operation:"search", query}).hits;
  }
  function fetch(hit) {
    return call("catalog", {operation:"fetch", source_id:hit.source_id, revision_id:hit.revision_id, chunk_id:hit.chunk_id}).hit;
  }
  return {root, data, vault, call, favorite, preview, commit, cards, acknowledge, search, fetch, write};
}

test("历史三列表头：同标题不同 ID 分卡，同 ID 重复仅计一次，预览不入库", t => {
  const s = setup(t);
  const plan = s.preview(initialFile);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.duplicates, 1);
  assert.deepEqual(plan.rows.map(r => r.id).sort(), [firstId, otherId]);
  assert.deepEqual(s.cards(), []);
  assert.deepEqual(s.search(title), []);
  s.commit(initialFile);
  const cards = s.cards();
  assert.equal(cards.length, 2);
  assert.equal(new Set(cards.map(c => c.note_path)).size, 2);
  assert.ok(cards.every(c => c.coverage === "title_only" && !c.body && c.pending));
  assert.ok(cards.every(c => c.url === "https://www.xiaohongshu.com/explore/" + c.id));
  const hits = s.search(title);
  assert.equal(new Set(hits.map(h => h.source_id)).size, 2);
  assert.ok(hits.every(h => h.coverage === "title_only"));
  for (const card of cards) s.acknowledge(card);
  s.commit(initialFile);
  assert.deepEqual(s.cards().map(c => [c.id, c.card_version, c.pending]).sort(),
    cards.map(c => [c.id, c.card_version, false]).sort());
});

test("旧预览在原文件等长变化时失效，失败不写入任何来源", t => {
  const s = setup(t);
  const file = s.write("会变化.tsv", ["笔记ID\t标题", firstId + "\t上午清单"]);
  const before = fs.statSync(file);
  const plan = s.preview(file);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("上午", "下午"), "utf8");
  fs.utimesSync(file, before.atime, before.mtime);
  assert.throws(() => s.favorite("commit", {path:file, token:plan.token}));
  assert.deepEqual(s.cards(), []);
  assert.deepEqual(s.search("清单"), []);
});

test("改标题和补正文维持身份和旧引用；随后仅有标题不会清空配文或既有专辑", t => {
  const s = setup(t);
  s.commit(initialFile);
  const baseline = s.cards();
  baseline.forEach(card => s.acknowledge(card));
  const oldHits = s.search(title);
  const previous = baseline.find(c => c.id === firstId);
  s.commit(updateFile);
  let changed = s.cards().find(c => c.id === firstId);
  assert.equal(changed.note_path, previous.note_path);
  assert.notEqual(changed.card_version, previous.card_version);
  assert.equal(changed.previous_version, previous.card_version);
  assert.match(changed.title, /修订/);
  assert.match(changed.body, /蓝色刻度尺/);
  assert.ok(changed.albums.includes("复盘收藏夹"));
  const [current] = s.search(sentence);
  assert.ok(current);
  assert.equal(current.title, changed.title);
  assert.notEqual(current.coverage, "title_only");
  const old = oldHits.find(h => h.source_id === current.source_id);
  assert.ok(old);
  assert.notEqual(old.revision_id, current.revision_id);
  const historical = s.fetch(old);
  assert.equal(historical.citation, old.citation);
  assert.equal(historical.excerpt, old.excerpt);
  assert.equal(historical.coverage, "title_only");
  assert.equal(historical.is_current, false);
  assert.throws(() => s.acknowledge(previous));
  s.acknowledge(changed);

  const metadataOnly = s.write("追加归属.tsv", ["笔记ID\t标题\t专辑",
    firstId + "\t" + changed.title + "\t二次整理"]);
  s.commit(metadataOnly);
  changed = s.cards().find(c => c.id === firstId);
  assert.deepEqual([...changed.albums].sort(), ["复盘收藏夹", "二次整理"].sort());
  assert.equal(changed.category, "知识整理");
  assert.equal(s.search(sentence)[0].revision_id, current.revision_id);
  assert.equal(s.cards().length, 2);
});

test("账号切换隔离、撤销禁止复活，收藏内容默认不授权 Agent", t => {
  const s = setup(t);
  s.commit(updateFile);
  const [mine] = s.cards();
  s.acknowledge(mine);
  const [original] = s.search(sentence);
  assert.deepEqual(s.cards("另一账号"), []);
  s.commit(updateFile, "另一账号");
  const [other] = s.cards("另一账号");
  assert.notEqual(other.note_path, mine.note_path);
  const copies = s.search(sentence);
  assert.equal(new Set(copies.map(h => h.source_id)).size, 2);
  const db = new DatabaseSync(path.join(s.data, "catalog.sqlite"), {readOnly:true});
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sources WHERE agent_allowed<>0").get().n, 0);
  } finally { db.close(); }
  s.call("catalog", {operation:"withdraw", source_id:original.source_id});
  assert.throws(() => s.fetch(original));
  assert.equal(s.search(sentence).length, 1);
  const withdrawn = s.preview(updateFile);
  if (!withdrawn.errors.length) {
    try { s.favorite("commit", {path:updateFile, token:withdrawn.token}); }
    catch (error) { assert.match(error.message, /withdrawn|conflict|preview/); }
  }
  assert.equal(s.search(sentence).length, 1);
  assert.notEqual(s.search(sentence)[0].source_id, original.source_id);
});

test("选择旧卡目录时仅检查该范围；多个同 ID 的本地文件都需显示", t => {
  const s = setup(t);
  for (const dir of ["旧卡", "旧卡/以前", "无关资料", "旧卡/.隐藏"]) {
    fs.mkdirSync(path.join(s.vault, dir), {recursive:true});
    fs.writeFileSync(path.join(s.vault, dir, "xhs-" + firstId + ".md"), "合成旧笔记");
  }
  const host = {adapter:{getBasePath:() => s.vault}};
  const rows = [{id:firstId}, {id:otherId}];
  assert.deepEqual(inspectLegacyFavorites(host, "", rows).matches, []);
  const result = inspectLegacyFavorites(host, "旧卡", rows);
  assert.deepEqual(result.matches, [{item_id:firstId, paths:[
    "旧卡/xhs-" + firstId + ".md", "旧卡/以前/xhs-" + firstId + ".md"
  ]}]);
  assert.throws(() => inspectLegacyFavorites(host, "../", rows));
});

test("收藏增表中断：三张表分别缺失后均可补全并完成预览确认", async t => {
  for (const missing of ["favorite_cards", "favorite_previews", "favorite_evidence"]) {
    await t.test(missing, t => {
      const s = setup(t);
      s.preview(initialFile);
      const db = new DatabaseSync(path.join(s.data, "catalog.sqlite"));
      try {
        db.exec("DROP TABLE " + missing);
      } finally { db.close(); }

      const plan = s.preview(initialFile);
      assert.deepEqual(plan.errors, []);
      assert.ok(plan.token);
      s.favorite("commit", {path:initialFile, token:plan.token});
      assert.equal(s.cards().length, 2);
      const hits = s.search(title);
      assert.equal(new Set(hits.map(hit => hit.source_id)).size, 2);
      assert.ok(hits.every(hit => hit.coverage === "title_only"));
      const recovered = new DatabaseSync(path.join(s.data, "catalog.sqlite"), {readOnly:true});
      try {
        const tables = recovered.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('favorite_cards','favorite_previews','favorite_evidence') ORDER BY name").all();
        assert.deepEqual(tables.map(row => row.name), ["favorite_cards", "favorite_evidence", "favorite_previews"]);
      } finally { recovered.close(); }
    });
  }
});

test("写卡前核对版本与账号；待写来源撤销后 list 显示撤销且 check 和 ACK 均拒绝", t => {
  const s = setup(t);
  s.commit(updateFile);
  const [card] = s.cards();
  assert.equal(card.pending, true);
  const identity = {id:card.id, card_version:card.card_version};
  assert.deepEqual(s.favorite("check", identity), {ready:true});
  assert.throws(() => s.favorite("check", {...identity, card_version:"0".repeat(64)}), {code:"favorite_changed"});
  assert.throws(() => s.favorite("check", identity, "另一账号"), {code:"favorite_changed"});

  s.call("catalog", {operation:"withdraw", source_id:card.source_id});
  const [withdrawn] = s.cards();
  assert.equal(withdrawn.withdrawn, true);
  assert.equal(withdrawn.pending, true);
  assert.equal(withdrawn.card_version, card.card_version);
  assert.throws(() => s.favorite("check", identity), {code:"source_withdrawn"});
  assert.throws(() => s.acknowledge(card), {code:"source_withdrawn"});
  assert.deepEqual(s.search(sentence), []);
  assert.equal(s.cards()[0].pending, true);
});

test("收藏来源卡不能由通用 capture 重新登记为完整正文", t => {
  const s = setup(t);
  s.commit(updateFile);
  const [card] = s.cards();
  const text = mergeCard(null, card) + "\n人工笔记仍只留在 Vault。\n";
  const file = path.join(s.vault, card.note_path);
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, text, "utf8");
  const task = s.call("refinement", {operation:"create", state:"queued", payload:{
    vault_root:s.vault, manifest:[{path:card.note_path}]
  }}).tasks[0];
  const before = s.search(sentence);
  assert.equal(before.length, 1);
  assert.throws(() => s.call("catalog", {operation:"capture", task_id:task.id,
    vault_root:s.vault, note_path:card.note_path,
    expected_sha256:createHash("sha256").update(text).digest("hex")
  }), {code:"favorite_evidence_requires_review"});
  const after = s.search(sentence);
  assert.deepEqual(after, before);
  assert.equal(fs.readFileSync(file, "utf8"), text);
  const db = new DatabaseSync(path.join(s.data, "catalog.sqlite"), {readOnly:true});
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sources").get().n, 1);
  } finally { db.close(); }
});

test("TSV 兼容 BOM、CRLF、双引号与多行配文；链接错配、同 ID 冲突及非法 UTF-8 不入库", t => {
  const s = setup(t);
  const file = path.join(s.root, "带BOM多行.tsv");
  const lines = ["笔记ID\t标题\t配文\t链接",
    firstId + '\t"多行 ""合成"" 标题"\t"第一行\r\n第二行\t合成配文"\thttps://www.xiaohongshu.com/explore/' + firstId];
  fs.writeFileSync(file, "\uFEFF" + lines.join("\r\n") + "\r\n", "utf8");
  s.commit(file);
  const [card] = s.cards();
  assert.equal(card.title, '多行 "合成" 标题');
  assert.equal(card.body, "第一行\n第二行\t合成配文");
  assert.equal(s.search("合成配文")[0].coverage, "native_text_partial");

  const wrongUrl = s.write("链接错配.tsv", ["笔记ID\t标题\t链接",
    otherId + "\t链接错配的合成资料\thttps://www.xiaohongshu.com/explore/" + firstId]);
  const mismatched = s.preview(wrongUrl);
  assert.ok(mismatched.errors.length);
  assert.equal(mismatched.token, null);
  const conflicting = s.write("同ID冲突.tsv", ["笔记ID\t标题",
    otherId + "\t冲突标题一", otherId + "\t冲突标题二"]);
  const conflict = s.preview(conflicting);
  assert.ok(conflict.errors.length);
  assert.equal(conflict.token, null);
  const malformed = path.join(s.root, "非法UTF8.tsv");
  fs.writeFileSync(malformed, Buffer.concat([Buffer.from("笔记ID\t标题\n" + otherId + "\t", "utf8"), Buffer.from([0xff])]));
  assert.throws(() => s.preview(malformed), {code:"encoding_not_supported"});
  assert.deepEqual(s.cards(), [card]);
  assert.deepEqual(s.search("冲突标题"), []);
});

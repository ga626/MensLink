"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {createFavoritesHost, mergeCard, managed} = require("../../integrations/obsidian/favorites");

function favorite(overrides = {}) {
  const id = "0000000000000000000000a1";
  return {id, title:"合成收藏", url:"https://www.xiaohongshu.com/explore/" + id,
    body:"首次导入的合成配文", albums:["合成专辑"], category:"测试",
    note_path:"MensLink/收藏/小红书/合成账号/xhs-" + id + ".md",
    card_version:"a".repeat(64), previous_version:null, pending:true,
    coverage:"native_text_partial", source_id:"合成来源", revision_id:"合成修订",
    withdrawn:false, ...overrides};
}

function setup(initialCards, {ackFailures = 0, checkFailure = null} = {}) {
  const cards = initialCards.map(card => structuredClone(card));
  const files = new Map(), contents = new Map(), writes = [], events = [], requests = [];
  class TFile { constructor(path) { this.path = path; } }
  const vault = {
    adapter:{getBasePath:() => "D:\\synthetic-favorites-vault"},
    getAbstractFileByPath:path => files.get(path),
    async read(file) { assert.ok(file instanceof TFile); return contents.get(file.path); },
    async create(path, text) {
      assert.equal(files.has(path), false, "不得重复建卡");
      const file = new TFile(path);
      files.set(path, file); contents.set(path, text); writes.push({operation:"create", path});
      events.push("create"); return file;
    },
    async process(file, change) {
      assert.ok(file instanceof TFile);
      const text = change(contents.get(file.path));
      contents.set(file.path, text); writes.push({operation:"process", path:file.path});
      events.push("process"); return text;
    }
  };
  const processing = {async favorites(request) {
    requests.push(structuredClone(request)); events.push(request.operation);
    if (request.operation === "list") return {cards:cards.map(card => structuredClone(card))};
    const card = cards.find(card => card.id === request.id);
    assert.ok(card, "请求必须指向已确认的收藏");
    assert.equal(request.card_version, card.card_version);
    if (request.operation === "check") {
      if (checkFailure) throw Object.assign(Error(checkFailure), {code:checkFailure});
      return {ready:true};
    }
    if (request.operation === "ack") {
      if (ackFailures-- > 0) throw Error("合成 ACK 中断");
      card.pending = false; card.previous_version = card.card_version;
      return {acknowledged:true};
    }
    throw Error("未预期的请求：" + request.operation);
  }};
  const makeHost = () => createFavoritesHost({app:{vault}}, {
    TFile, processing,
    checked:path => assert.ok(path.startsWith("MensLink/收藏/")),
    ensureFolder:async () => { events.push("ensureFolder"); },
    openNote:async path => assert.ok(files.has(path))
  });
  function seed(card, text) {
    files.set(card.note_path, new TFile(card.note_path)); contents.set(card.note_path, text);
  }
  return {host:makeHost(), restart:makeHost, processing, cards, files, contents, writes, events, requests, seed};
}

test("更新来源区逐字保留尾部我的笔记，再合并同版本保持全文不变", () => {
  const old = favorite();
  const notes = "\n## 我的笔记\n\n手写理解 😀\n\n[[关联笔记]]\n<!-- 自定义批注 -->\n";
  const existing = managed(old) + notes;
  const updated = favorite({title:"修订后的标题", body:"第二版合成配文",
    card_version:"b".repeat(64), previous_version:old.card_version});
  const merged = mergeCard(existing, updated);
  assert.equal(merged, managed(updated) + notes);
  assert.equal(mergeCard(merged, updated), merged);
  assert.equal((merged.match(/## 我的笔记/g) || []).length, 1);
});

test("来源区人工修改时停止更新，假 Vault 原文件及我的笔记保留且不 ACK", async () => {
  const old = favorite();
  const edited = mergeCard(null, old).replace("首次导入的合成配文", "人工修改来源区") + "\n人工尾注\n";
  const updated = favorite({body:"第二版合成配文", card_version:"b".repeat(64), previous_version:old.card_version});
  assert.throws(() => mergeCard(edited, updated), /来源区已被修改/);
  const s = setup([updated]);
  s.seed(old, edited);
  const result = await s.host.retry("本人");
  assert.equal(result.written, 0);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0].message, /来源区已被修改/);
  assert.equal(s.contents.get(old.note_path), edited);
  assert.deepEqual(s.writes, []);
  assert.equal(s.requests.some(request => request.operation === "ack"), false);
  assert.equal(s.host.busy, false);
});

test("ACK 失败后重建 host 再试：同版本不重写、不重复建卡，并保留中途新增笔记", async () => {
  const card = favorite();
  const s = setup([card], {ackFailures:1});
  const first = await s.host.retry("本人");
  assert.equal(first.written, 0);
  assert.equal(first.failures.length, 1);
  assert.match(first.failures[0].message, /ACK 中断/);
  assert.equal(s.files.size, 1);
  assert.deepEqual(s.writes.map(write => write.operation), ["create"]);
  const withNotes = s.contents.get(card.note_path) + "\nACK 中断后的人工批注 😀\n";
  s.contents.set(card.note_path, withNotes);
  const restoredHost = s.restart();
  const second = await restoredHost.retry("本人");
  assert.deepEqual(second, {written:1, failures:[], cancelled:false});
  assert.equal(s.files.size, 1);
  assert.deepEqual(s.writes.map(write => write.operation), ["create"]);
  assert.equal(s.contents.get(card.note_path), withNotes);
  assert.equal(s.cards[0].pending, false);
  assert.equal(s.requests.filter(request => request.operation === "ack").length, 2);
  assert.ok(s.events.indexOf("check") < s.events.indexOf("create"));
  assert.equal(s.host.busy, false);
});

test("list 后发生撤销：check 拒绝即停止，不能创建目录或卡片，也不能 ACK", async () => {
  const card = favorite({withdrawn:false});
  const s = setup([card], {checkFailure:"source_withdrawn"});
  const result = await s.host.retry("本人");
  assert.equal(result.written, 0);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0].message, /source_withdrawn|撤销/);
  assert.equal(s.files.size, 0);
  assert.deepEqual(s.writes, []);
  assert.equal(s.events.includes("ensureFolder"), false);
  assert.deepEqual(s.requests.map(request => request.operation), ["list", "check"]);
  assert.equal(s.host.busy, false);
});

test("第一张卡完成后取消会保留其余 pending，再次继续只写剩余卡片", async () => {
  const first = favorite();
  const otherId = "0000000000000000000000b2";
  const second = favorite({id:otherId, title:"第二张合成收藏",
    url:"https://www.xiaohongshu.com/explore/" + otherId,
    note_path:first.note_path.replace(first.id, otherId)});
  const s = setup([first, second]);
  const api = s.processing.favorites;
  s.processing.favorites = async request => {
    const result = await api(request);
    if (request.operation === "ack" && request.id === first.id) s.host.cancel();
    return result;
  };
  const stopped = await s.host.retry("本人");
  assert.deepEqual(stopped, {written:1, failures:[], cancelled:true});
  assert.equal(s.files.has(first.note_path), true);
  assert.equal(s.files.has(second.note_path), false);
  assert.deepEqual(s.cards.map(card => card.pending), [false, true]);
  const retained = s.contents.get(first.note_path);
  s.processing.favorites = api;
  const resumed = await s.host.retry("本人");
  assert.deepEqual(resumed, {written:1, failures:[], cancelled:false});
  assert.equal(s.files.size, 2);
  assert.deepEqual(s.writes, [{operation:"create", path:first.note_path}, {operation:"create", path:second.note_path}]);
  assert.equal(s.contents.get(first.note_path), retained);
  assert.ok(s.cards.every(card => !card.pending));
  assert.equal(s.host.busy, false);
});

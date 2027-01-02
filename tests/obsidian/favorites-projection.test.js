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
    if (request.operation === "get") return {card:structuredClone(card)};
    if (request.operation === "enqueue") return {entry:{input:{favorite:{account:request.account,id:card.id,card_version:card.card_version}}}};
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

function input(card){return {favorite:{account:"本人",id:card.id,card_version:card.card_version,source_id:card.source_id,revision_id:card.revision_id,note_path:card.note_path,has_body:!!card.body}};}

test("旧版来源卡同版本核对不改文件，下一版更新保留人工段落",()=>{
  const card=favorite(),notes="\n## 我的笔记\n\n[[笔记]]\n",old=managed(card,1)+notes;
  assert.equal(mergeCard(old,card),old);
  const newer=favorite({card_version:"b".repeat(64),previous_version:card.card_version,body:"新的正文"});
  assert.equal(mergeCard(old,newer),managed(newer)+notes);
});

test("来源区人工修改会停止文章写入，保留人工文字，不能 ACK",async()=>{
  const old=favorite(),edited=mergeCard(null,old).replace(old.body,"人工修改来源区")+"\n人工尾注\n";
  const card=favorite({body:"第二版合成配文",card_version:"b".repeat(64),previous_version:old.card_version});
  const s=setup([card]);s.seed(old,edited);
  await assert.rejects(s.host.projectArticle(input(card),()=>false),/来源区已被修改/);
  assert.equal(s.contents.get(old.note_path),edited);assert.deepEqual(s.writes,[]);
  assert.equal(s.requests.some(r=>r.operation==="ack"),false);
});

test("正文已写入而 ACK 中断，重启后核对原文并保留人工批注",async()=>{
  const card=favorite(),s=setup([card],{ackFailures:1});
  await assert.rejects(s.host.projectArticle(input(card),()=>false),/ACK 中断/);
  const withNotes=s.contents.get(card.note_path)+"\nACK 中断后的人工批注 😀\n";s.contents.set(card.note_path,withNotes);
  const output=await s.restart().projectArticle(input(card),()=>false);
  assert.equal(output.source_id,card.source_id);assert.equal(output.revision_id,card.revision_id);assert.equal(output.indexed,true);
  assert.equal(s.contents.get(card.note_path),withNotes);assert.deepEqual(s.writes.map(w=>w.operation),["create"]);
  assert.equal(s.cards[0].pending,false);assert.equal(s.requests.filter(r=>r.operation==="ack").length,2);
});

test("版本读回后发生撤销，不能创建目录、写卡或 ACK",async()=>{
  const card=favorite(),s=setup([card],{checkFailure:"source_withdrawn"});
  await assert.rejects(s.host.projectArticle(input(card),()=>false),/source_withdrawn/);
  assert.deepEqual(s.events,["get","check"]);assert.equal(s.files.size,0);
});

test("手动继续旧版未写入收藏：取消后保留余下标题待办，重复恢复不建第二份",async()=>{
  const first=favorite({body:""}),other="0000000000000000000000b2";
  const second={...first,id:other,title:"第二个标题",url:first.url.replace(first.id,other),note_path:first.note_path.replace(first.id,other)};
  const s=setup([first,second]),api=s.processing.favorites;
  s.processing.favorites=async request=>{const result=await api(request);if(request.operation==="ack"&&request.id===first.id)s.host.cancel();return result;};
  const stopped=await s.host.retry("本人");assert.deepEqual(stopped,{written:1,queued:0,awaitingBody:1,failures:[],cancelled:true});
  assert.deepEqual(s.cards.map(c=>c.pending),[false,true]);const retained=s.contents.get(first.note_path);
  const resumed=await s.host.retry("本人");assert.equal(resumed.written,1);assert.deepEqual(resumed.failures,[]);assert.equal(s.contents.get(first.note_path),retained);
  assert.deepEqual(s.writes.map(w=>w.path),[first.note_path,second.note_path]);assert.ok(s.cards.every(c=>!c.pending));
});

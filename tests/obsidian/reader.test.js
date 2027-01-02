"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { argumentsFor, PreviewReader } = require("../../integrations/obsidian/reader");

test("读取入口拒绝管理操作与额外命令", () => {
  for (const command of ["import", "init", "withdraw", "serve", "cmd.exe", "search && whoami"])
    assert.throws(() => argumentsFor(command), { code: "read_only" });
});
test("查询逐字传参，Unicode 上限按 code point", () => {
  const query = '资料 & $(whoami) "引用"';
  assert.deepEqual(argumentsFor("search", { query }), ["--query", query, "--max-chars", "20000"]);
  assert.doesNotThrow(() => argumentsFor("search", { query: "😀".repeat(500) }));
  for (const query of [" ", "😀".repeat(501), null])
    assert.throws(() => argumentsFor("search", { query }), { code: "invalid_argument" });
});
test("固定版本需要三个完整 UUID，不能把路径放进身份", () => {
  const id = "aabbccdd-1234-4567-89ab-aabbccddeeff";
  assert.deepEqual(argumentsFor("fetch", { source_id: id, revision_id: id, chunk_id: id }),
    ["--source-id", id, "--revision-id", id, "--chunk-id", id, "--max-chars", "24000"]);
  assert.throws(() => argumentsFor("fetch", { source_id: "../x", revision_id: id, chunk_id: id }), { code: "invalid_argument" });
  assert.throws(() => argumentsFor("fetch", { source_id: id, chunk_id: id }), { code: "invalid_argument" });
});
test("没有冻结候选身份时拒绝配置", () => {
  assert.throws(() => new PreviewReader({}, "unused"), { code: "preview_not_configured" });
});

test("实际 Vault 的独立开发安装校验摘要、自定义配置目录与渠道", t => {
  const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
  const { createHash } = require("node:crypto");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "menslink-dev-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = path.join(root, "real-vault"), install = path.join(root, "dev-install");
  const candidate = path.join(install, "candidate"), plugin = path.join(vault, "custom-config/plugins/menslink-dev");
  fs.mkdirSync(path.join(candidate, "plugin"), { recursive: true });
  fs.mkdirSync(path.join(candidate, "cli"));
  fs.mkdirSync(plugin, { recursive: true });
  const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const files = {};
  for (const name of ["main.js", "reader.js", "styles.css", "manifest.json"]) {
    fs.writeFileSync(path.join(candidate, "plugin", name), "fixture-" + name);
    fs.copyFileSync(path.join(candidate, "plugin", name), path.join(plugin, name));
    files["plugin/" + name] = hash(path.join(plugin, name));
  }
  fs.writeFileSync(path.join(candidate, "cli/menslink.exe"), "fixture");
  files["cli/menslink.exe"] = hash(path.join(candidate, "cli/menslink.exe"));
  const manifest = path.join(candidate, "candidate.json"), sourceSha = "a".repeat(40);
  fs.writeFileSync(manifest, JSON.stringify({ source_sha: sourceSha, kind: "synthetic_development_preview",
    channel: "dev", plugin_id: "menslink-dev", files }));
  const config = { synthetic: true, channel: "dev", pluginId: "menslink-dev", configDir: "custom-config",
    libraryId: "aabbccdd-1234-4567-89ab-aabbccddeeff", sourceSha, vaultRoot: vault,
    dataRoot: path.join(install, "data"), candidateRoot: candidate, candidateManifestSha256: hash(manifest) };
  const reader = new PreviewReader(config, vault, "custom-config");
  reader.close();
  // 用户开发库不再自动注入示例；身份仍由渠道、Vault 与候选摘要校验。
  const realReader = new PreviewReader({ ...config, synthetic: false }, vault, "custom-config");
  realReader.close();
  for (const changed of [{ channel: "stable" }, { pluginId: "menslink" }, { vaultRoot: root },
    { dataRoot: path.join(vault, "data") }, { candidateRoot: root }])
    assert.throws(() => new PreviewReader({ ...config, ...changed }, vault, "custom-config"), { code: "unexpected_vault" });
  assert.throws(() => new PreviewReader(config, vault), { code: "unexpected_vault" });
  assert.throws(() => new PreviewReader({ ...config, candidateManifestSha256: "b".repeat(64) }, vault, "custom-config"),
    { code: "candidate_mismatch" });
  fs.writeFileSync(path.join(plugin, "main.js"), "changed");
  assert.throws(() => new PreviewReader(config, vault, "custom-config"), { code: "candidate_mismatch" });
});

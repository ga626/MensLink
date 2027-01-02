"use strict";

const fs = require("node:fs");
const path = require("node:path");

// 历史试点以 xhs-平台ID.md 命名。只检查选定目录中的文件名，不读卡片正文。
function inspectLegacyFavorites(vault, selectedFolder, rows) {
  const folder = (selectedFolder || "").trim().replaceAll("\\", "/");
  const result = {folder, matches: [], checked_files: 0};
  if (!folder) return result;
  const parts = folder.split("/");
  if (parts.some(part => !part || part.startsWith(".") || /[:*?"<>|]/.test(part) || /[. ]$/.test(part)) ||
      parts[0].toLowerCase() === "menslink") {
    throw Error("请输入库内旧卡的相对目录，避开隐藏目录、库根目录和 MensLink 工作目录。");
  }
  const root = vault.adapter.getBasePath();
  let selected = root;
  for (const part of parts) {
    selected = path.join(selected, part);
    const info = fs.lstatSync(selected, {throwIfNoEntry: false});
    if (!info?.isDirectory() || info.isSymbolicLink()) throw Error("旧卡目录不存在或包含链接，请检查所选位置。");
  }

  const wanted = new Set(rows.map(row => String(row.id).toLowerCase()));
  const found = new Map();
  const dirs = [folder];
  let visited = 0;
  while (dirs.length) {
    const dir = dirs.pop();
    const items = fs.readdirSync(path.join(root, dir), {withFileTypes: true});
    visited += items.length;
    if (visited > 20000) throw Error("所选目录过大，请选择更具体的旧卡目录。");
    for (const item of items) {
      if (item.name.startsWith(".") || item.isSymbolicLink()) continue;
      const relative = dir + "/" + item.name;
      if (item.isDirectory()) {
        dirs.push(relative);
      } else if (item.isFile()) {
        result.checked_files++;
        const match = /^xhs-([a-f\d]{24})\.md$/i.exec(item.name);
        const id = match?.[1].toLowerCase();
        if (!id || !wanted.has(id)) continue;
        if (!found.has(id)) found.set(id, []);
        found.get(id).push(relative);
      }
    }
  }
  result.matches = [...found].sort(([a], [b]) => a.localeCompare(b))
    .map(([item_id, paths]) => ({item_id, paths: paths.sort()}));
  return result;
}

module.exports = {inspectLegacyFavorites};

"""把冻结的 MensLink 开发候选装入已打开的指定 Vault；不自动导入资料。"""
from pathlib import Path
import argparse
import datetime
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import uuid
import re
import stat
from contextlib import closing

import install_gate

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = "menslink-dev"
RUNTIME = ROOT / "local/toolchains/dotnet"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def plain(path):
    if path.is_symlink() or path.exists() and getattr(path.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError("Linked path refused: " + path.name)
    return path


def read_json(path):
    return json.loads(plain(path).read_text(encoding="utf-8-sig"))


def validate_candidate(candidate, *, historical=False):
    plain(candidate)
    for entry in candidate.rglob("*"):
        plain(entry)
    manifest = json.loads((candidate / "candidate.json").read_text(encoding="utf-8"))
    if (manifest.get("channel") != "dev" or manifest.get("plugin_id") != PLUGIN
            or manifest.get("kind") != "synthetic_development_preview"):
        raise ValueError("Expected a MensLink dev candidate")
    if manifest.get("schema") != "menslink-preview-candidate/v1" or not re.fullmatch("[0-9a-f]{40}", manifest["source_sha"]):
        raise ValueError("Unrecognized candidate schema or source")
    files = manifest["files"]
    if not historical:
        expected = {"plugin/knowledge.js", "plugin/daily.js", "plugin/favorite-sync.js", "plugin/favorites.js", "plugin/favorites-legacy.js",
                    "plugin/picker.js", "plugin/picker.ps1", "plugin/assistant.css", "browser/manifest.json", "cli/menslink.dll",
                    "mcp/menslink-mcp.dll", "mcp/menslink-mcp.runtimeconfig.json", "cli/menslink.runtimeconfig.json"}
        if not expected.issubset(files):
            raise ValueError("Missing knowledge, favorites, picker or read bridge")
    if not {"plugin/organization.js", "plugin/organization-host.js"}.issubset(files):
        raise ValueError("Organization interface missing from candidate")
    required = {"plugin/main.js", "plugin/reader.js", "plugin/styles.css", "plugin/manifest.json", "plugin/collection.js", "plugin/collection-queue.js", "plugin/refinement.js", "plugin/refinement-host.js", "plugin/refinement.css", "plugin/workflow.js", "plugin/collection.css", "plugin/assistant.js", "plugin/host.js", "plugin/processing.js", "cli/menslink.exe"}
    if not required.issubset(files):
        raise ValueError("Incomplete candidate")
    if "plugin/distillation.js" not in files:
        raise ValueError("Local distillation interface missing from candidate")
    actual = {p.relative_to(candidate).as_posix() for p in candidate.rglob("*") if p.is_file()}
    if actual != set(files) | {"candidate.json"}:
        raise ValueError("Unexpected candidate files")
    for name, sha in files.items():
        path = (candidate / name).resolve()
        if not path.is_relative_to(candidate) or path.is_symlink() or digest(path) != sha:
            raise ValueError("Candidate digest mismatch: " + name)
    plugin = json.loads((candidate / "plugin/manifest.json").read_text(encoding="utf-8"))
    if plugin["id"] != PLUGIN or plugin["name"] != "MensLink 开发版":
        raise ValueError("Wrong plugin identity")
    return manifest


def previous_install(directory, vault):
    settings = read_json(plain(directory) / "data.json")
    root = plain(Path(settings["dataRoot"])).parent
    if (plain(root).resolve(strict=True).parent != (ROOT / "local/dev-installs").resolve() or
            settings.get("pluginId") != PLUGIN or settings.get("channel") != "dev" or
            Path(settings["vaultRoot"]).resolve() != vault or Path(settings["dataRoot"]) != root / "data" or
            Path(settings["candidateRoot"]) != root / "candidate"):
        raise ValueError("Wrong previous channel, Vault or root")
    plain(root / "data/catalog.sqlite")
    manifest = validate_candidate(root / "candidate", historical=True)
    if (settings["sourceSha"] != manifest["source_sha"] or
            settings["candidateManifestSha256"] != digest(root / "candidate/candidate.json")):
        raise ValueError("Previous identity mismatch")
    for file in directory.iterdir():
        if not plain(file).is_file() or file.name != "data.json" and digest(file) != manifest["files"].get("plugin/" + file.name):
            raise ValueError("Unexpected previous plugin file")
    if any(not (directory / file.name).is_file() for file in (root / "candidate/plugin").iterdir()):
        raise ValueError("Incomplete previous installation")
    return settings


def offline(settings):
    root = Path(settings["dataRoot"])
    if os.name == "nt":
        import ctypes
        api = ctypes.WinDLL("kernel32", use_last_error=True)
        pipe = r"\\.\pipe\menslink-p1-" + uuid.UUID(settings["libraryId"]).hex
        if api.WaitNamedPipeW(pipe, 1) or ctypes.get_last_error() != 2:
            raise RuntimeError("Stop the independent read service first")
    with closing(sqlite3.connect((root / "catalog.sqlite").as_uri() + "?mode=ro", uri=True)) as db:
        meta = dict(db.execute("SELECT key,value FROM meta"))
        if meta["library_id"] != settings["libraryId"] or meta["schema"] != "p1-v1":
            raise ValueError("Previous library identity mismatch")
        workspace = json.loads(meta.get("workspace_v1", "{}"))
        if workspace.get("pair_hash") or workspace.get("readers") or db.execute("SELECT 1 FROM sources WHERE agent_allowed<>0 LIMIT 1").fetchone():
            raise RuntimeError("Revoke pairing and legacy Agent access before switching installations")
        for table in ("collection_reads", "collection_jobs", "refinement_tasks"):
            if db.execute("SELECT name FROM sqlite_master WHERE name=?", (table,)).fetchone() and db.execute(
                    f"SELECT 1 FROM {table} WHERE state IN ('running','queued','reading') LIMIT 1").fetchone():
                raise RuntimeError("Pause active work before switching")


def transfer(source, destination, rollback_from=None):
    # Always migrate a separate copy. Never downgrade the live schema in place.
    with closing(sqlite3.connect((source / "catalog.sqlite").as_uri() + "?mode=ro", uri=True)) as src, \
            closing(sqlite3.connect(destination / "catalog.sqlite")) as db:
        src.backup(db)
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Snapshot integrity failed")
        w = db.execute("SELECT value FROM meta WHERE key='workspace_v1'").fetchone()
        if w:
            state = json.loads(w[0]); state.update(pair_file=None, pair_hash=None, sequence=state["sequence"]+1)
            state.pop("readers", None)
            state.pop("auto_start", None)
            for shelf in state["shelves"]:
                if rollback_from:
                    shelf.pop("follow", None)
                    shelf.pop("markdown_only", None)
                    shelf.pop("directory_id", None)
            for item in state["items"].values():
                item.pop("readers", None)
                item["grant"] = None
            if rollback_from:
                state["search_enabled"] = False
                for insight in state["insights"].values():
                    insight["state"] = "revoked"
            db.execute("UPDATE meta SET value=? WHERE key='workspace_v1'", (json.dumps(state, ensure_ascii=False),))
        if rollback_from:
            with closing(sqlite3.connect((rollback_from / "catalog.sqlite").as_uri() + "?mode=ro", uri=True)) as live:
                permitted = set(live.execute("SELECT id,revision_id FROM sources WHERE withdrawn=0"))
                current = live.execute("SELECT value FROM meta WHERE key='workspace_v1'").fetchone()
                protected = set(json.loads(current[0])["items"]) if current else set()
            for key, rev in db.execute("SELECT id,revision_id FROM sources").fetchall():
                if key in protected or (key, rev) not in permitted:
                    db.execute("UPDATE sources SET withdrawn=1 WHERE id=?", (key,))
            if db.execute("SELECT name FROM sqlite_master WHERE name='memory_entries'").fetchone():
                for key, rev, raw in db.execute("SELECT id,revision,payload FROM memory_entries WHERE state='approved'").fetchall():
                    payload = json.loads(raw); payload.update(state="revoked", revision=rev+1, validity="revoked")
                    db.execute("UPDATE memory_entries SET state='revoked',revision=?,payload=? WHERE id=?", (rev+1, json.dumps(payload), key))
        db.execute("UPDATE sources SET agent_allowed=0")
        db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key IN ('policy_epoch','generation')")
        db.commit()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--candidate", type=Path)
    mode.add_argument("--rollback", action="store_true", help="Switch to a separate copy of the preceding installation")
    mode.add_argument("--uninstall-keep-data", action="store_true")
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--vault-path", required=True, type=Path)
    parser.add_argument("--obsidian-cli", type=Path, required=True)
    parser.add_argument("--vault", required=True, help="已打开的目标库名称")
    parser.add_argument("--scenario-provider", action="store_true", help="启用仅匹配合成资料的场景响应适配器，不导入资料")
    parser.add_argument("--verification", type=Path, help="本地完整验证的 receipt.json")
    policy = parser.add_mutually_exclusive_group()
    policy.add_argument("--pr", type=int, help="获批且当前提交 CI 已通过的 PR 编号")
    policy.add_argument("--ui-experiment", help="单独获批的小型纯 CSS 试验说明")
    args = parser.parse_args()
    gate = None
    candidate = plain(args.candidate).resolve(strict=True) if args.candidate else None
    if candidate:
        reviewed = validate_candidate(candidate)
        if digest(candidate / "candidate.json") != args.manifest_sha256:
            raise ValueError("Candidate differs from the reviewed manifest")
        try:
            gate = install_gate.preflight(ROOT, candidate, reviewed, args)
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
            parser.error(f"安装前检查未通过，未访问宿主：{error}")
    elif any(value is not None for value in (args.pr, args.ui_experiment, args.verification)):
        parser.error("Rollback and removal use the installed identity, not candidate options")
    vault_expected = plain(args.vault_path).resolve(strict=True)
    if not args.obsidian_cli.is_absolute() or not args.obsidian_cli.is_file():
        raise ValueError("Obsidian CLI missing")
    work = ROOT / "local/dev-installs" / (datetime.datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6])
    work.mkdir(parents=True)
    receipt = {"schema": "menslink-dev-install/v1", "result": "preparing", "expected_digest": args.manifest_sha256, "commands": [],
               "install_gate": gate,
               "limits": ["no automatic content import", "project runtime required", "no stable release or native Codex integration"]}

    def save():
        (work / "receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def run(argv, env=None):
        result = subprocess.run(list(map(str, argv)), capture_output=True, text=True, encoding="utf-8", env=env,
                                timeout=30, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        receipt["commands"].append({"argv": list(map(str, argv)), "exit_code": result.returncode,
                                    "stdout_length": len(result.stdout), "stderr_length": len(result.stderr)})
        save()
        if result.returncode or result.stdout.lstrip().startswith("Error:"):
            raise RuntimeError("Command failed; see install receipt")
        return result.stdout.strip()

    def obsidian(command, *options):
        return run([args.obsidian_cli, command, "vault=" + args.vault, *options])

    def evaluate(code):
        output = obsidian("eval", "code=" + code)
        return json.loads(output.removeprefix("=> "))

    save()
    identity = evaluate("JSON.stringify({vault:app.vault.adapter.getBasePath(),configDir:app.vault.configDir,"
                        "restricted:!app.plugins.isEnabled(),enabled:[...app.plugins.enabledPlugins]})")
    if identity["restricted"]:
        raise RuntimeError("Community plugins are restricted; enable them in Obsidian before installation")
    vault = Path(identity["vault"]).resolve(strict=True)
    if vault != vault_expected or Path(identity["configDir"]).name != identity["configDir"]:
        raise ValueError("Wrong Vault or config directory")
    config = plain(vault / identity["configDir"]).resolve(strict=True)
    if not config.is_relative_to(vault) or config == vault or config.is_symlink():
        raise ValueError("Unexpected Vault config directory")
    plugins = config / "plugins"
    plain(plugins).mkdir(exist_ok=True)
    if plugins.is_symlink() or plugins.resolve().parent != config:
        raise ValueError("Linked plugin directory refused")
    target = plain(plugins / PLUGIN)
    if target.is_symlink():
        raise ValueError("Linked dev plugin directory refused")
    receipt.update(vault=str(vault), config_dir=identity["configDir"], plugin=str(target), installation_root=str(work))
    save()
    had_plugin = target.exists()
    was_enabled = PLUGIN in identity["enabled"]
    previous = previous_install(target, vault) if had_plugin else None
    if was_enabled and not previous:
        raise RuntimeError("Missing enabled installation")
    if gate:
        try:
            install_gate.check_previous(ROOT, gate, previous, reviewed['source_sha'], args.manifest_sha256)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            receipt.update(result='blocked_before_switch', reason=str(error))
            save()
            raise
    restore = None
    if not candidate:
        if not previous or previous["candidateManifestSha256"] != args.manifest_sha256:
            raise ValueError("Installed manifest differs from requested target")
        prior_work = Path(previous["dataRoot"]).parent
        if args.rollback:
            restore = previous_install(prior_work / "previous-plugin", vault)
            if restore["libraryId"] != previous["libraryId"]:
                raise ValueError("Rollback belongs to another library")
            offline(restore)
            candidate = Path(restore["candidateRoot"])
        else:
            candidate = Path(previous["candidateRoot"])
    manifest = validate_candidate(candidate, historical=not args.candidate)
    pin = restore["candidateManifestSha256"] if restore else args.manifest_sha256
    receipt.update(source_sha=manifest["source_sha"], candidate_manifest_sha256=pin,
                   action="rollback" if restore else "uninstall" if args.uninstall_keep_data else "install",
                   was_enabled=was_enabled)
    save()
    frozen = work / "candidate"
    shutil.copytree(candidate, frozen)
    validate_candidate(frozen, historical=not args.candidate)
    if digest(frozen / "candidate.json") != pin:
        raise RuntimeError("Frozen package changed")
    data = work / "data"
    runtime = RUNTIME
    env = os.environ.copy()
    env.update(DOTNET_ROOT=str(runtime), DOTNET_ROOT_X64=str(runtime))

    def cli(command, *options):
        return json.loads(run([frozen / "cli/menslink.exe", command, "--data-root", data, *options], env))

    library = cli("init")["library_id"]
    sources = []
    settings = {"synthetic": False, "channel": "dev", "pluginId": PLUGIN,
                "sourceSha": manifest["source_sha"], "candidateManifestSha256": receipt["candidate_manifest_sha256"],
                "vaultRoot": str(vault), "configDir": identity["configDir"], "candidateRoot": str(frozen),
                "dataRoot": str(data), "runtimeRoot": str(runtime), "libraryId": library, "sources": sources,
                "organizationProvider": "scenario" if args.scenario_provider else "none"}
    stage = plugins / (PLUGIN + ".stage-" + uuid.uuid4().hex[:6])
    backup = work / "previous-plugin"
    def check_channel(expected):
        state = evaluate("JSON.stringify({loaded:!!app.plugins.plugins['menslink-dev'],"
                         "source:app.plugins.plugins['menslink-dev']?.config?.sourceSha,"
                         "digest:app.plugins.plugins['menslink-dev']?.config?.candidateManifestSha256,"
                         "library:app.plugins.plugins['menslink-dev']?.config?.libraryId,"
                         "root:app.plugins.plugins['menslink-dev']?.config?.dataRoot,"
                         "enabled:[...app.plugins.enabledPlugins]})")
        if set(state["enabled"]) - {PLUGIN} != set(identity["enabled"]) - {PLUGIN}:
            raise RuntimeError("Other plugin states changed")
        if state["loaded"] != bool(expected) or (PLUGIN in state["enabled"]) != bool(expected):
            raise RuntimeError("Unexpected plugin activation state")
        if expected and (state.get("source"),state.get("digest"),state.get("library"),state.get("root")) != (
                expected["sourceSha"],expected["candidateManifestSha256"],expected["libraryId"],expected["dataRoot"]):
            raise RuntimeError("Runtime identity mismatch")
        return state

    check_channel(previous if was_enabled else None)
    if previous:
        offline(previous)
    if (config / "community-plugins.json").exists():
        shutil.copy2(config / "community-plugins.json", work / "community-plugins.before.json")
    moved = False
    installed = False
    disabled = False
    legacy_review = None
    try:
        # 暂存不含 manifest，避免宿主提前发现第二个同 ID 插件。
        if not args.uninstall_keep_data:
            stage.mkdir()
            for file in (frozen / "plugin").iterdir():
                if file.name != "manifest.json":
                    shutil.copy2(file, stage / file.name)
            (stage / "data.json").write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")

        if was_enabled:
            active = evaluate("(()=>{const p=app.plugins.plugins['menslink-dev'];return JSON.stringify({busy:!!p?.knowledgeState?.busy||!!p?.knowledgeState?.server||!!p?.Host?.favorites?.busy||!!p?.Host?.sync?.state.active||!!p?.prototypeState?.busy||!!p?.organizing||!!p?.collectionReview||!!p?.organizationReview?.saving||!!p?.aiBusy||!!p?.Refinement?.tasks.some(t=>t.state==='running')||!!p?.CollectionQueue?.tasks.some(t=>t.state==='running'),legacyReview:!!p?.organizationReview})})()")
            if active["busy"]:
                raise RuntimeError("Finish or cancel the active import before installing")
            if active.get("legacyReview"):
                legacy_review = evaluate("JSON.stringify(app.plugins.plugins['menslink-dev'].organizationReview)")
                (work / "legacy-review.json").write_text(json.dumps(legacy_review, ensure_ascii=False, indent=2), encoding="utf-8")
            disabled = True
            obsidian("plugin:disable", "id=" + PLUGIN)
        check_channel(None)
        if had_plugin:
            latest = previous_install(target,vault)
            if any(latest[k]!=previous[k] for k in ("dataRoot","libraryId","candidateManifestSha256")):
                raise RuntimeError("Previous identity changed")
            previous = latest
            offline(previous)
            shutil.copytree(target, backup)
            old_data = Path(previous["dataRoot"])
            if args.uninstall_keep_data:
                shutil.move(str(target), str(work / "previous-plugin-original"))
                moved = True
                evaluate("(async()=>{await app.plugins.loadManifests();return JSON.stringify({scanned:true})})()")
                receipt.update(result="uninstalled_data_retained", runtime=check_channel(None), retained=str(old_data))
                save()
                print(json.dumps({"result": receipt["result"], "receipt": str(work / "receipt.json")}))
                return
            source = restore or previous
            transfer(Path(source["dataRoot"]),data, old_data if restore else None)
            library = previous["libraryId"]
            with closing(sqlite3.connect(data / "catalog.sqlite")) as db:
                if db.execute("SELECT value FROM meta WHERE key='library_id'").fetchone()[0] != library:
                    raise ValueError("Preserved library identity mismatch")
            settings = {**source, **settings}
            settings.update(libraryId=library, sources=source.get("sources", []))
            if not args.scenario_provider:
                settings["organizationProvider"] = source.get("organizationProvider", "none")
            (stage / "data.json").write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
            receipt["data_preservation"] = {"method": "sqlite_backup", "previous_data_root": str(old_data),
                                            "library_id": library, "old_data_retained": True}
            shutil.move(str(target), str(work / "previous-plugin-original"))
            moved = True
        stage.rename(target)
        installed = True
        shutil.copy2(frozen / "plugin/manifest.json", target / "manifest.json")
        for file in (frozen / "plugin").iterdir():
            if digest(target / file.name) != digest(file):
                raise RuntimeError("Installed digest mismatch")
        evaluate("(async()=>{await app.plugins.loadManifests();return JSON.stringify({scanned:true})})()")
        obsidian("plugin:enable", "id=" + PLUGIN)
        check = check_channel(settings)
        if legacy_review is not None:
            # Obsidian 1.14.5 CLI 对长的带引号正文参数解析不可靠；仅传已保存的本机备份路径。
            legacy_path = json.dumps(str(work / "legacy-review.json"))
            value = evaluate("(async()=>{const review=JSON.parse(require('node:fs').readFileSync(" + legacy_path + ",'utf8'));const id=await app.plugins.plugins['menslink-dev'].Refinement.importLegacy(review);return JSON.stringify({id});})()")
            receipt["legacy_review_preserved"] = {"backup": "legacy-review.json", "task_id": value["id"]}
        obsidian("command", "id=menslink-dev:open-workbench")
        previous_install(target,vault)
        receipt.update(result="installed_and_opened", library_id=library, runtime=check)
        save()
        (ROOT / "local/dev-installs/latest.json").write_text(json.dumps({"receipt": str(work / "receipt.json"),
            "vault": str(vault), "plugin": str(target), "source_sha": manifest["source_sha"]}, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        receipt["result"] = "install_failed"
        save()
        if not (installed or moved or disabled):
            receipt["result"]="blocked_before_switch"
            save()
            raise
        # 只回退本渠道；不覆盖共享启用清单或其他插件。
        try:
            if installed:
                obsidian("plugin:disable", "id=" + PLUGIN)
                shutil.move(str(target), str(work / "failed-plugin"))
            if moved:
                shutil.move(str(work / "previous-plugin-original"), str(target))
            evaluate("(async()=>{await app.plugins.loadManifests();return JSON.stringify({scanned:true})})()")
            if was_enabled:
                obsidian("plugin:enable", "id=" + PLUGIN)
                if legacy_review is not None:
                    legacy_path = json.dumps(str(work / "legacy-review.json"))
                    evaluate("(()=>{const p=app.plugins.plugins['menslink-dev'];p.organizationReview=JSON.parse(require('node:fs').readFileSync(" + legacy_path + ",'utf8'));p.notifyCollection();return JSON.stringify({restored:true});})()")
            if target.exists()!=had_plugin or had_plugin and previous_install(target, vault)["dataRoot"] != previous["dataRoot"]:
                raise RuntimeError("Rollback files mismatch")
            receipt["restored_runtime"]=check_channel(previous if was_enabled else None)
            receipt["result"] = "rolled_back_after_failure"
            save()
        except Exception as rollback_error:
            receipt.update(result="rollback_failed", rollback_error=str(rollback_error))
            save()
        raise
    finally:
        if stage.exists() and plain(stage).resolve().parent == plugins:
            shutil.move(str(stage), str(work / "unused-stage"))
    print(json.dumps({"result": receipt["result"], "receipt": str(work / "receipt.json"),
                      "vault": str(vault), "plugin": str(target), "source_sha": manifest["source_sha"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()

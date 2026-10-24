"""把冻结的 MensLink 开发候选装入已打开的指定 Vault；只导入公开演示样本。"""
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

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = "menslink-dev"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_candidate(candidate):
    manifest = json.loads((candidate / "candidate.json").read_text(encoding="utf-8"))
    if (manifest.get("channel") != "dev" or manifest.get("plugin_id") != PLUGIN
            or manifest.get("kind") != "synthetic_development_preview"):
        raise ValueError("Expected a MensLink dev candidate")
    files = manifest["files"]
    required = {"plugin/main.js", "plugin/reader.js", "plugin/styles.css", "plugin/manifest.json", "plugin/collection.js", "plugin/workflow.js", "plugin/collection.css", "plugin/studio.js", "plugin/studio.css", "plugin/assistant.js", "plugin/host.js", "plugin/processing.js", "cli/menslink.exe"}
    if not required.issubset(files):
        raise ValueError("Incomplete candidate")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--obsidian-cli", type=Path, required=True)
    parser.add_argument("--vault", required=True, help="已打开的目标库名称")
    args = parser.parse_args()
    candidate = args.candidate.resolve(strict=True)
    manifest = validate_candidate(candidate)
    if not args.obsidian_cli.is_file():
        raise ValueError("Obsidian CLI missing")
    work = ROOT / "local/dev-installs" / (datetime.datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6])
    work.mkdir(parents=True)
    receipt = {"schema": "menslink-dev-install/v1", "result": "preparing", "source_sha": manifest["source_sha"],
               "candidate_manifest_sha256": digest(candidate / "candidate.json"), "commands": [],
               "limits": ["synthetic demonstration data only", "project runtime required", "no stable release or native Codex integration"]}

    def save():
        (work / "receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def run(argv, env=None):
        result = subprocess.run(list(map(str, argv)), capture_output=True, text=True, encoding="utf-8", env=env,
                                timeout=30, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        receipt["commands"].append({"argv": list(map(str, argv)), "exit_code": result.returncode,
                                    "stdout": result.stdout, "stderr": result.stderr})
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
    config = (vault / identity["configDir"]).resolve(strict=True)
    if not config.is_relative_to(vault) or config == vault or config.is_symlink():
        raise ValueError("Unexpected Vault config directory")
    plugins = config / "plugins"
    plugins.mkdir(exist_ok=True)
    if plugins.is_symlink() or plugins.resolve().parent != config:
        raise ValueError("Linked plugin directory refused")
    target = plugins / PLUGIN
    if target.is_symlink():
        raise ValueError("Linked dev plugin directory refused")
    receipt.update(vault=str(vault), config_dir=identity["configDir"], plugin=str(target), installation_root=str(work))
    save()
    frozen = work / "candidate"
    shutil.copytree(candidate, frozen)
    validate_candidate(frozen)
    data = work / "data"
    runtime = ROOT / "local/toolchains/dotnet"
    env = os.environ.copy()
    env.update(DOTNET_ROOT=str(runtime), DOTNET_ROOT_X64=str(runtime))

    def cli(command, *options):
        return json.loads(run([frozen / "cli/menslink.exe", command, "--data-root", data, *options], env))

    library = cli("init")["library_id"]
    sources = []
    for index, file in enumerate(sorted((frozen / "fixtures").iterdir())):
        preview = cli("preview", "--root", frozen / "fixtures", "--file", file)
        preview_file = work / f"import-preview-{index}.json"
        preview_file.write_text(json.dumps(preview, ensure_ascii=False), encoding="utf-8")
        imported = cli("import", "--manifest", preview_file)
        sources.append({"source_id": imported["source_id"], "title": file.stem, "agent_allowed": False})
    settings = {"synthetic": True, "channel": "dev", "pluginId": PLUGIN,
                "sourceSha": manifest["source_sha"], "candidateManifestSha256": receipt["candidate_manifest_sha256"],
                "vaultRoot": str(vault), "configDir": identity["configDir"], "candidateRoot": str(frozen),
                "dataRoot": str(data), "runtimeRoot": str(runtime), "libraryId": library, "sources": sources}
    stage = plugins / (PLUGIN + ".stage-" + uuid.uuid4().hex[:6])
    # 暂存不含 manifest，避免宿主提前发现第二个同 ID 插件。
    stage.mkdir()
    for file in (frozen / "plugin").iterdir():
        if file.name != "manifest.json":
            shutil.copy2(file, stage / file.name)
    (stage / "data.json").write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")
    backup = work / "previous-plugin"
    had_plugin = target.exists()
    was_enabled = PLUGIN in identity["enabled"]
    if had_plugin:
        shutil.copytree(target, backup)
    if (config / "community-plugins.json").exists():
        shutil.copy2(config / "community-plugins.json", work / "community-plugins.before.json")
    moved = False
    installed = False
    try:
        if was_enabled:
            active = evaluate("JSON.stringify({busy:!!app.plugins.plugins['menslink-dev']?.prototypeState?.busy||!!app.plugins.plugins['menslink-dev']?.organizing||!!app.plugins.plugins['menslink-dev']?.collectionReview||!!app.plugins.plugins['menslink-dev']?.flowState?.jobs?.some(j=>j.saving)||!!app.plugins.plugins['menslink-dev']?.studioState?.saving})")
            if active["busy"]:
                raise RuntimeError("Finish or cancel the active import before installing")
            obsidian("plugin:disable", "id=" + PLUGIN)
        if had_plugin:
            previous = json.loads((target / "data.json").read_text(encoding="utf-8"))
            old_data = Path(previous["dataRoot"]).resolve(strict=True)
            if (previous.get("pluginId") != PLUGIN or Path(previous["vaultRoot"]).resolve() != vault
                    or not old_data.is_relative_to((ROOT / "local/dev-installs").resolve())
                    or old_data.name != "data" or old_data.is_symlink()):
                raise ValueError("Unexpected previous development data location")
            # SQLite backup API obtains a consistent snapshot; the old installation remains intact for rollback.
            with sqlite3.connect((old_data / "catalog.sqlite").as_uri() + "?mode=ro", uri=True) as src:
                with sqlite3.connect(data / "catalog.sqlite") as dest:
                    src.backup(dest)
            library = previous["libraryId"]
            if cli("status").get("library_id") != library:
                raise ValueError("Preserved library identity mismatch")
            settings.update(libraryId=library, sources=previous.get("sources", []),
                            collectionPrefs=previous.get("collectionPrefs", {}),
                            prototypePreferences=previous.get("prototypePreferences", {}))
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
        check = evaluate("JSON.stringify({loaded:!!app.plugins.plugins['menslink-dev'],"
                         "source:app.plugins.plugins['menslink-dev']?.config?.sourceSha,"
                         "enabled:[...app.plugins.enabledPlugins]})")
        if not check["loaded"] or check["source"] != manifest["source_sha"]:
            raise RuntimeError("Installed runtime identity mismatch")
        if set(check["enabled"]) - {PLUGIN} != set(identity["enabled"]) - {PLUGIN}:
            raise RuntimeError("Unexpected change in other enabled plugins")
        obsidian("command", "id=menslink-dev:open-workbench")
        receipt.update(result="installed_and_opened", library_id=library, runtime=check)
        save()
        (ROOT / "local/dev-installs/latest.json").write_text(json.dumps({"receipt": str(work / "receipt.json"),
            "vault": str(vault), "plugin": str(target), "source_sha": manifest["source_sha"]}, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        receipt["result"] = "install_failed"
        save()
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
            receipt["result"] = "rolled_back_after_failure"
            save()
        except Exception as rollback_error:
            receipt.update(result="rollback_failed", rollback_error=str(rollback_error))
            save()
        raise
    print(json.dumps({"result": receipt["result"], "receipt": str(work / "receipt.json"),
                      "vault": str(vault), "plugin": str(target), "source_sha": manifest["source_sha"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()

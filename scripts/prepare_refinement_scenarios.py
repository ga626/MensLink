"""仅将已存在的合成笔记经正式任务接口准备为待审阅／已完成／暂停状态。"""
from pathlib import Path
import argparse
import datetime
import json
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--obsidian-cli", type=Path, required=True)
    parser.add_argument("--vault", required=True)
    args = parser.parse_args()
    work = ROOT / "local/refinement-preparations" / datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    work.mkdir(parents=True)
    receipt = {"result": "preparing", "content": "existing synthetic scenario notes only", "commands": []}

    def save():
        (work / "receipt.json").write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    def evaluate(code):
        r = subprocess.run([str(args.obsidian_cli), "eval", "vault=" + args.vault, "code=" + code],
                           capture_output=True, text=True, encoding="utf-8", timeout=45)
        receipt["commands"].append({"code": code, "exit_code": r.returncode, "stdout": r.stdout, "stderr": r.stderr})
        save()
        if r.returncode or not r.stdout.startswith("=> "):
            raise RuntimeError("Host task call failed; see receipt")
        return json.loads(r.stdout[3:])

    identity = evaluate("(async()=>{const p=app.plugins.plugins['menslink-dev'];await p.Refinement.init();await p.refreshCollection();return JSON.stringify({source:p.config.sourceSha,manifest:p.config.candidateManifestSha256,entries:p.collectionEntries.filter(e=>['资料归档项目复盘.md','会议纪要与改进记录.txt'].includes(e.input.name)&&e.state==='organized').map(e=>({name:e.input.name,paths:e.note_paths}))});})()")
    if len(identity["entries"]) != 2:
        raise RuntimeError("Prepare the two existing synthetic collection scenarios first")
    receipt["identity"] = identity
    paths = [p for e in identity["entries"] for p in e["paths"]]
    request = json.dumps({"kind": "selection", "paths": paths, "label": "合成项目资料"}, ensure_ascii=False)
    task_ids = []
    for action, title, mode in [("experience", "项目资料的经验报告", "completed"),
                                ("summary", "项目资料汇总", "review"),
                                ("classify", "项目资料分类", "review"),
                                ("summary", "下一轮资料整理", "paused")]:
        options = json.dumps({"action": action, "provider": "local", "output": "MensLink/报告", "title": title,
                              "rules": "项目复盘：问题,教训,复盘\n协作记录：会议,沟通,讨论", "scenario": "refinement-v1", "scenario_state": mode}, ensure_ascii=False)
        task = evaluate("(async()=>{const h=app.plugins.plugins['menslink-dev'].Refinement;const old=h.tasks.find(t=>t.payload.scenario==='refinement-v1'&&t.payload.scenario_state===" + json.dumps(mode) + "&&t.payload.action===" + json.dumps(action) + ");if(old)return JSON.stringify({id:old.id,state:old.state,reused:true});const pre=await h.preflight(" + request + ");const t=await h.create(pre," + options + ");" + ("await h.control(t.id,'pause');" if mode == "paused" else "") + "return JSON.stringify({id:t.id});})()")
        task_ids.append(task["id"])
        if task.get("reused"):
            continue
        deadline = time.monotonic() + 30
        while True:
            status = evaluate("JSON.stringify((()=>{const t=app.plugins.plugins['menslink-dev'].Refinement.tasks.find(t=>t.id===" + json.dumps(task["id"]) + ");return {state:t.state,error:t.payload.error};})())")
            if status["state"] in ("review", "paused"):
                break
            if status["state"] in ("failed", "cancelled") or time.monotonic() > deadline:
                raise RuntimeError("Scenario task did not finish: " + str(status))
            time.sleep(0.3)
        if mode == "completed":
            evaluate("(async()=>{const path=await app.plugins.plugins['menslink-dev'].Refinement.publish(" + json.dumps(task["id"]) + ");return JSON.stringify({path});})()")
    result = evaluate("(async()=>{const p=app.plugins.plugins['menslink-dev'];p.refinementUI={...p.RefinementUI.defaults(),page:'tasks',filter:'review'};await p.openRefinement();return JSON.stringify({source:p.config.sourceSha,tasks:p.Refinement.tasks.filter(t=>t.payload.scenario==='refinement-v1').map(t=>({id:t.id,state:t.state,title:t.payload.title,path:t.payload.report_path,approved:t.payload.approvals.length,processed:t.payload.index,total:t.payload.manifest.length}))});})()")
    if result["source"] != identity["source"]:
        raise RuntimeError("Runtime candidate changed during preparation")
    receipt.update(result="prepared", runtime=result, task_ids=task_ids)
    save()
    print(json.dumps({"result": "prepared", "receipt": str(work / "receipt.json"), "tasks": len(result["tasks"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()

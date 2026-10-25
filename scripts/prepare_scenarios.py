"""将已冻结候选的合成场景通过正常插件接口放入当前开发库；不增加产品演示按钮。"""
import argparse
import datetime
import hashlib
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--obsidian-cli', type=Path, required=True)
    parser.add_argument('--vault', required=True)
    args = parser.parse_args()
    work = ROOT / 'local/scenario-preparations' / datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    work.mkdir(parents=True)
    receipt = {'result': 'preparing', 'commands': [], 'content': 'synthetic', 'uses': 'normal collectItems / persistent queue APIs'}
    def save():
        (work / 'receipt.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    def evaluate(code):
        argv = [str(args.obsidian_cli), 'eval', 'vault=' + args.vault, 'code=' + code]
        r = subprocess.run(argv, capture_output=True, text=True, encoding='utf-8', timeout=45)
        receipt['commands'].append({'argv': argv, 'exit_code': r.returncode, 'stdout': r.stdout, 'stderr': r.stderr})
        save()
        if r.returncode or not r.stdout.startswith('=> '):
            raise RuntimeError('Host call failed; see receipt')
        return json.loads(r.stdout[3:])
    save()
    config = evaluate("JSON.stringify(app.plugins.plugins['menslink-dev'].config)")
    receipt.update(source_sha=config['sourceSha'], candidate_manifest_sha256=config['candidateManifestSha256'])
    if config.get('organizationProvider') != 'scenario':
        raise RuntimeError('Install the frozen dev candidate with --scenario-provider first')
    source = Path(config['candidateRoot']) / 'fixtures/scenarios'
    materials = ROOT / 'local/scenario-materials/collection-workday-v1'
    materials.mkdir(parents=True, exist_ok=True)
    for file in source.rglob('*'):
        if not file.is_file() or file.name == 'ai-responses.json':
            continue
        target = materials / file.relative_to(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists():
            shutil.copy2(file, target)
        elif target.read_bytes() != file.read_bytes():
            raise RuntimeError('Scenario source was edited; preserved without overwrite: ' + str(target))
    done = ['资料归档项目复盘.md', '会议纪要与改进记录.txt']
    selected = done + ['阅读方法摘录.md', '项目资料包']
    items = [{'name': name, 'path': str(materials / name), 'isFolder': (materials / name).is_dir()} for name in selected]
    items += [{'name': '原型设计方法', 'path': 'https://www.gov.uk/service-manual/design/making-prototypes', 'kind': 'url'},
              {'name': '每周资料整理想法', 'path': '用户粘贴/collection-workday-v1', 'kind': 'paste', 'text': '合成场景摘录：每周整理下载目录，先确认来源、正文覆盖和保存位置。分类不明确的内容先保留在收集箱。', 'category': '收集箱'}]
    before = evaluate("(async()=>{const p=app.plugins.plugins['menslink-dev'];if(p.collectionReview||p.organizationReview||p.aiBusy||p.prototypeState.busy)throw Error('Finish the active review first');await p.refreshCollection();return JSON.stringify({entries:p.collectionEntries.map(x=>({id:x.id,path:x.input.path,state:x.state,notes:x.note_paths}))});})()")
    receipt['before'] = before
    # 长正文不放进 Obsidian CLI 参数，由宿主读取本机请求文件。
    request_path = work / 'items.json'
    request_path.write_text(json.dumps(items, ensure_ascii=False), encoding='utf-8')
    location = json.dumps(str(request_path))
    evaluate("(async()=>{const p=app.plugins.plugins['menslink-dev'];const items=JSON.parse(require('node:fs').readFileSync(" + location + ",'utf8'));await p.Host.collectItems(items);return JSON.stringify({added:true});})()")
    evaluate("(async()=>{const p=app.plugins.plugins['menslink-dev'];await p.CollectionQueue.waitIdle();return JSON.stringify({settled:true});})()")
    result = evaluate("(async()=>{const p=app.plugins.plugins['menslink-dev'];await p.refreshCollection();p.collectionPrefs.filter='pending';p.collectionSelection.clear();await p.beginCollect();await p.openCollection();p.notifyCollection();return JSON.stringify({source:p.config.sourceSha,pending:p.collectionEntries.filter(x=>p.CollectionQueue.state(x)==='legacy_pending'||['queued','running','paused','stopped'].includes(p.CollectionQueue.state(x))).map(x=>({id:x.id,name:x.input.name})),organized:p.collectionEntries.filter(x=>['completed','legacy_completed'].includes(p.CollectionQueue.state(x))).map(x=>({id:x.id,name:x.input.name,notes:x.note_paths})),failed:p.CollectionQueue.tasks.filter(x=>x.state==='failed').length,error:p.collectionError});})()")
    if result['source'] != config['sourceSha'] or result['error']:
        raise RuntimeError('Runtime or collection mismatch')
    receipt.update(result='prepared', runtime=result, materials_root=str(materials), source_files=[{'path': str(f), 'sha256': hashlib.sha256(f.read_bytes()).hexdigest()} for f in materials.rglob('*') if f.is_file()])
    save()
    print(json.dumps({'result': receipt['result'], 'receipt': str(work / 'receipt.json'), 'pending': len(result['pending']), 'organized': len(result['organized'])}, ensure_ascii=True))

if __name__ == '__main__':
    main()

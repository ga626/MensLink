"""Verify a frozen package against a clean Git export; no real host or user Vault needed."""
from pathlib import Path
import argparse
import datetime
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import time
import uuid

from install_dev import ROOT, digest, read_json, validate_candidate


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--label', required=True)
    parser.add_argument('--previous', type=Path)
    parser.add_argument('--ci', action='store_true', help='Noninteractive runner: omit only the Windows picker window')
    args = parser.parse_args()
    if not re.fullmatch('[a-z0-9-]+',args.label):
        parser.error('Invalid candidate label')
    base = ROOT / 'local/obsidian-preview'
    candidate = base / 'candidates' / args.label
    build = base / 'builds' / args.label
    receipt = read_json(build / 'receipt.json')
    manifest = validate_candidate(candidate)
    pin = digest(candidate / 'candidate.json')
    sha = manifest['source_sha']
    if receipt['result']!='passed' or receipt['source_sha']!=sha or receipt['candidate_manifest_sha256']!=pin:
        raise ValueError('Candidate does not match build receipt')
    out = build / ('verify-' + uuid.uuid4().hex[:8])
    out.mkdir()
    print('Verification:',out,flush=True)
    src = out / 'source'
    archive = subprocess.check_output(['git','archive','--format=tar',sha],cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(archive)) as bundle:
        bundle.extractall(src,filter='data')
    for file in (src/'integrations/obsidian').iterdir():
        if digest(file)!=manifest['files']['plugin/'+file.name]:
            raise ValueError('Plugin differs from archived source: '+file.name)
    (src / 'local').mkdir()
    runtime = Path(os.environ['DOTNET_ROOT']) if args.ci else ROOT / 'local/toolchains/dotnet'
    env = dict(os.environ,DOTNET_ROOT=str(runtime),DOTNET_ROOT_X64=str(runtime),PYTHONIOENCODING='utf-8',
               MENSLINK_SELECTION_CLI=str(candidate/'cli/menslink.dll'),MENSLINK_MCP=str(candidate/'mcp/menslink-mcp.dll'))
    tests=sorted((src/'tests/obsidian').glob('*.test.js'))
    omitted=['picker.test.js'] if args.ci else []
    tests=[file for file in tests if file.name not in omitted]
    report=dict(source_sha=sha,manifest_sha256=pin,files=len(manifest['files']),result='in_progress',
                started=datetime.datetime.now(datetime.timezone.utc).isoformat(),omitted=omitted,commands=[],
                limits=['synthetic host boundary; not a real installation or user acceptance'])
    def save():
        (out/'receipt.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
    def run(name,command):
        started=time.monotonic()
        with (out/(name+'.out')).open('xb') as stdout,(out/(name+'.err')).open('xb') as stderr:
            result=subprocess.run(list(map(str,command)),cwd=src,env=env,stdout=stdout,stderr=stderr,timeout=720)
        report['commands'].append(dict(name=name,args=list(map(str,command)),exit_code=result.returncode,
                                        seconds=round(time.monotonic()-started,2),stdout_sha256=digest(out/(name+'.out'))))
        save()
        print(name,result.returncode,flush=True)
        if result.returncode:
            for suffix in ['.out','.err']:
                print((out/(name+suffix)).read_text(encoding='utf8',errors='replace')[-3000:])
            raise SystemExit(result.returncode)
    save()
    try:
        run('structure',[sys.executable,'-X','utf8','scripts/check_project.py','--receipt',out/'structure.json'])
        run('switch',[sys.executable,'-X','utf8','scripts/check_dev_switch.py',candidate])
        if args.previous:
            report['previous_manifest_sha256']=digest(args.previous/'candidate.json')
            run('upgrade',[sys.executable,'-X','utf8','scripts/check_dev_switch.py',candidate,'--previous',args.previous.resolve()])
        run('node',['node','--test','--test-concurrency=4',*tests])
        validate_candidate(candidate)
        if pin!=digest(candidate/'candidate.json'):
            raise ValueError('Candidate changed during verification')
        report['result']='passed'
    finally:
        if report['result']!='passed':
            report['result']='failed'
        save()


if __name__=='__main__':
    main()

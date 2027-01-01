"""Preflight for the maintenance installer. No host, Vault or product credentials."""
import hashlib
import json
from pathlib import Path
import re
import subprocess

REPO = 'ga626/MensLink'
WORKFLOW = 'quality.yml'
REQUIRED = ('repository', 'foundation')


def _api(endpoint):
    # Never upload local receipts, user paths or a candidate archive.
    output = subprocess.check_output(
        ['gh', 'api', '--hostname', 'github.com', '--method', 'GET', f'repos/{REPO}/{endpoint}'],
        timeout=25)
    return json.loads(output)


def _success(entry):
    return entry.get('status') == 'completed' and entry.get('conclusion') == 'success'


def _open_pr(number, sha):
    pr = _api(f'pulls/{number}')
    if (pr['number'] != number or pr['state'] != 'open' or pr['base']['ref'] != 'main'
            or pr['head']['sha'] != sha or any(pr[k]['repo']['full_name'] != REPO for k in ('head', 'base'))):
        raise ValueError('Expected an open MensLink PR to main at the exact candidate commit')
    return pr['head']['ref'], pr['base']['sha']


def _latest(number, sha, branch, base):
    runs = _api(f'actions/workflows/{WORKFLOW}/runs?event=pull_request&head_sha={sha}&per_page=100')
    rows = runs['workflow_runs']
    if not rows or len(rows) != runs['total_count']:
        raise ValueError('Missing or incomplete CI history for this commit')
    # Do not filter by success: a newer failed/pending run supersedes a green run.
    run = max(rows, key=lambda r: r['run_number'])
    if (run['event'] != 'pull_request' or run['path'] != '.github/workflows/' + WORKFLOW
            or run['head_sha'] != sha or run['head_branch'] != branch or not _success(run)
            or not any(p['number'] == number and p['head']['sha'] == sha and p['base']['sha'] == base
                       for p in run['pull_requests'])):
        raise ValueError('Latest quality run is not green for this PR head and base')
    return run['id'], run['run_attempt']


def check_pr(number, sha):
    if not number or number < 1:
        raise ValueError('An approved --pr is required for installation')
    branch, base = _open_pr(number, sha)
    run, attempt = _latest(number, sha, branch, base)
    response = _api(f'actions/runs/{run}/attempts/{attempt}/jobs?per_page=100')
    rows = response['jobs']
    if len(rows) != response['total_count']:
        raise ValueError('Incomplete CI jobs')
    jobs = {}
    for name in REQUIRED:
        matches = [j for j in rows if j['name'] == name]
        if (len(matches) != 1 or not _success(matches[0]) or matches[0]['run_id'] != run
                or matches[0]['head_sha'] != sha):
            raise ValueError(f'Missing, ambiguous or unsuccessful CI job: {name}')
        jobs[name] = matches[0]['id']
    if (_open_pr(number, sha) != (branch, base) or _latest(number, sha, branch, base) != (run, attempt)):
        raise ValueError('PR or CI changed during preflight')
    return dict(pr=number, base_sha=base, run=run, attempt=attempt, jobs=jobs)


def _hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_local(root, candidate, manifest, pin, verification):
    if not verification:
        raise ValueError('Missing --verification path to the local verification receipt')
    previews = root / 'local/obsidian-preview'
    build = previews / 'builds' / candidate.name
    report = verification.resolve(strict=True)
    if (candidate.parent != previews / 'candidates' or report.parent.parent != build
            or not re.fullmatch('verify-[0-9a-f]{8}', report.parent.name) or report.name != 'receipt.json'):
        raise ValueError('Verification must belong to the selected local build')
    sha = manifest['source_sha']
    package = json.loads((build / 'receipt.json').read_bytes())
    record = json.loads(report.read_bytes())
    if (package.get('result') != 'passed' or package.get('source_sha') != sha
            or package.get('candidate_manifest_sha256') != pin or package.get('files') != manifest['files']
            or record.get('result') != 'passed' or record.get('manifest_sha256') != pin
            or record.get('source_sha') != sha or record.get('omitted') != []):
        raise ValueError('Expected passing local build and complete verification for this exact package')
    commands = record.get('commands', [])
    previous = record.get('previous_manifest_sha256')
    required = ['structure', 'switch'] + (['upgrade'] if previous else []) + ['node']
    if [c['name'] for c in commands] != required:
        raise ValueError('Incomplete local verification steps')
    for step in commands:
        log = report.parent / (step['name'] + '.out')
        if step['exit_code'] != 0 or step['stdout_sha256'] != _hash(log):
            raise ValueError('Failed or changed local verification: ' + step['name'])
    return dict(verification=report.parent.name, verification_sha256=_hash(report), previous=previous)


def check_styles(root, before, after):
    changed = subprocess.check_output(['git', 'diff', '--name-only', '--no-renames', '-z', before, after, '--'], cwd=root)
    names = changed.decode('utf8').split('\0')[:-1]
    if not names or not all(re.fullmatch(r'integrations/obsidian/[a-z0-9-]+\.css', name) for name in names):
        raise ValueError('UI experiment requires only Obsidian CSS changes')
    return names


def preflight(root, candidate, manifest, args):
    result = check_local(root, candidate, manifest, args.manifest_sha256, args.verification)
    sha = manifest['source_sha']
    if args.ui_experiment is not None:
        if not args.ui_experiment.strip() or args.scenario_provider:
            raise ValueError('Expected a separately approved CSS experiment with a reason')
        result.update(experiment=args.ui_experiment, styles=check_styles(root, 'main', sha))
    else:
        result.update(check_pr(args.pr, sha))
    return result


def check_previous(root, gate, previous, sha, pin):
    if 'experiment' in gate:
        if not previous:
            raise ValueError('A CSS experiment requires an installed rollback target')
        check_styles(root, previous['sourceSha'], sha)
    if previous and previous['candidateManifestSha256'] not in (pin, gate['previous']):
        raise ValueError('Run verify_candidate.py --previous with the actual installed package before upgrading')

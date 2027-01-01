"""Offline installer policy tests. Only synthetic PRs and project-local files."""
import contextlib
import io
import json
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import install_dev
import install_gate as gate

SHA = '1' * 40
BASE = '2' * 40
PIN = '3' * 64


class PrChecks(unittest.TestCase):
    def setUp(self):
        repo = dict(full_name=gate.REPO)
        self.pr = dict(number=7, state='open', head=dict(sha=SHA, ref='codex/test', repo=repo),
                       base=dict(sha=BASE, ref='main', repo=repo))
        success = dict(status='completed', conclusion='success', head_sha=SHA)
        self.run = dict(success, event='pull_request', path='.github/workflows/quality.yml',
                        head_branch='codex/test', run_number=4, id=10, run_attempt=2,
                        pull_requests=[dict(number=7, head=dict(sha=SHA), base=dict(sha=BASE))])
        self.runs = [self.run]
        self.jobs = [dict(success, name=name, id=i, run_id=10)
                     for i, name in enumerate(['repository', 'foundation'], 20)]
        self.api = self.enterContext(patch.object(gate, '_api', side_effect=self.answer))

    def answer(self, path):
        if path == 'pulls/7':
            return self.pr
        if path == f'actions/workflows/quality.yml/runs?event=pull_request&head_sha={SHA}&per_page=100':
            return dict(total_count=len(self.runs), workflow_runs=self.runs)
        if path == 'actions/runs/10/attempts/2/jobs?per_page=100':
            return dict(total_count=len(self.jobs), jobs=self.jobs)
        self.fail(path)

    def test_open_exact_green(self):
        checked = gate.check_pr(7, SHA)
        self.assertEqual(checked['jobs'], {'repository': 20, 'foundation': 21})
        self.assertEqual(checked['attempt'], 2)

    def test_no_pr_no_network(self):
        with self.assertRaises(ValueError):
            gate.check_pr(None, SHA)
        self.api.assert_not_called()

    def test_stale_or_unrelated(self):
        for obj, key, value in [(self.pr,'state','closed'), (self.pr['head'],'sha',BASE),
                                (self.pr['base'],'sha',SHA), (self.pr['base'],'ref','other'),
                                (self.run,'event','push'), (self.run,'pull_requests',[]),
                                (self.jobs[0],'head_sha',BASE), (self.jobs[1],'conclusion','skipped'),
                                (self.jobs[1],'name','repository')]:
            with self.subTest(key=key), patch.dict(obj,{key:value}), self.assertRaises(ValueError):
                gate.check_pr(7, SHA)

    def test_latest_failure_wins(self):
        self.runs.append(dict(self.run, run_number=5, conclusion='failure'))
        with self.assertRaises(ValueError):
            gate.check_pr(7, SHA)

    def test_changed_after_jobs(self):
        def change(path):
            if 'attempts/' in path:
                self.pr['head']['sha'] = BASE
            return self.answer(path)
        self.api.side_effect = change
        with self.assertRaises(ValueError):
            gate.check_pr(7, SHA)

    def test_no_network_fallback(self):
        self.api.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            gate.check_pr(7, SHA)


class LocalChecks(unittest.TestCase):
    def setUp(self):
        local = Path(__file__).resolve().parents[1] / 'local'
        local.mkdir(exist_ok=True)
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(dir=local)))
        base = self.root / 'local/obsidian-preview'
        self.candidate = base / 'candidates/sample'
        build = base / 'builds/sample'
        self.log = build / 'verify-0123abcd/receipt.json'
        self.log.parent.mkdir(parents=True)
        self.manifest = dict(source_sha=SHA, files={'plugin/example':'123'})
        (build / 'receipt.json').write_text(json.dumps(dict(self.manifest, result='passed', candidate_manifest_sha256=PIN)), encoding='utf8')
        self.row = dict(result='passed', source_sha=SHA, manifest_sha256=PIN, omitted=[], commands=[])
        for name in ['structure','switch','node']:
            file = self.log.parent / (name+'.out')
            file.write_bytes(b'passed')
            self.row['commands'].append(dict(name=name, exit_code=0, stdout_sha256=gate._hash(file)))

    def check(self):
        self.log.write_text(json.dumps(self.row), encoding='utf8')
        return gate.check_local(self.root, self.candidate, self.manifest, PIN, self.log)

    def test_wrong_package_and_partial_runs(self):
        self.assertEqual(self.check()['verification'], self.log.parent.name)
        for key, value in [('result','failed'), ('manifest_sha256','other'), ('source_sha',BASE),
                           ('omitted',['picker.test.js']), ('previous_manifest_sha256','other'), ('commands',[])]:
            with self.subTest(key=key), patch.dict(self.row,{key:value}), self.assertRaises(ValueError):
                self.check()
        (self.log.parent/'node.out').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.check()

    def test_installer_fails_closed_before_host_or_creation(self):
        self.candidate.mkdir(parents=True)
        self.check()
        argv = ['install_dev.py', '--candidate', str(self.candidate), '--manifest-sha256', PIN,
                '--vault', 'sample', '--vault-path', str(self.root / 'absent-vault'),
                '--obsidian-cli', str(self.root / 'absent-host')]
        verified = ['--verification', str(self.log)]
        for options, message in [([], '--verification'), (verified, '--pr'),
                                 (verified + ['--pr', '7'], 'unavailable')]:
            with (self.subTest(options=options), patch.object(install_dev, 'ROOT', self.root),
                  patch.object(install_dev, 'validate_candidate', return_value=self.manifest),
                  patch.object(install_dev, 'digest', return_value=PIN),
                  patch.object(sys, 'argv', argv + options),
                  patch.object(gate, '_api', side_effect=TimeoutError('unavailable')),
                  contextlib.redirect_stderr(io.StringIO()) as errors, self.assertRaises(SystemExit)):
                install_dev.main()
            self.assertIn(message, errors.getvalue().splitlines()[-1])
            self.assertFalse((self.root / 'local/dev-installs').exists())

    def test_upgrade_requires_matching_previous(self):
        old = dict(sourceSha=BASE, candidateManifestSha256='old')
        with self.assertRaises(ValueError):
            gate.check_previous(self.root, self.check(), old, SHA, PIN)
        gate.check_previous(self.root, dict(previous='old'), old, SHA, PIN)

    def test_css_exception_cannot_include_logic_or_first_install(self):
        decision = dict(experiment='style', previous='old')
        with self.assertRaises(ValueError):
            gate.check_previous(self.root, decision, None, SHA, PIN)
        with patch.object(gate.subprocess, 'check_output', return_value=b'integrations/obsidian/styles.css\0') as diff:
            old = dict(sourceSha=BASE, candidateManifestSha256='old')
            gate.check_previous(self.root, decision, old, SHA, PIN)
            diff.return_value += b'integrations/obsidian/knowledge.js\0'
            with self.assertRaises(ValueError):
                gate.check_previous(self.root, decision, old, SHA, PIN)


if __name__ == '__main__':
    unittest.main()

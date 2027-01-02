"""Exercise the real dev installer, candidate executables and SQLite with a synthetic Obsidian CLI boundary."""
from pathlib import Path
import argparse
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from unittest.mock import patch

import install_dev as dev
import start_preview


def exercise(candidate, previous=None):
    runtime = Path(os.environ.get('DOTNET_ROOT', dev.RUNTIME))
    local = dev.ROOT / 'local'
    local.mkdir(exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix='switch-', dir=local))
    print('Synthetic switch:', root)
    vault = root / 'synthetic'
    plugins = vault / '.custom/plugins'
    stable = plugins / 'menslink'
    stable.mkdir(parents=True)
    (stable / 'marker').write_text('keep', encoding='utf8')
    target = plugins / dev.PLUGIN
    enabled = {'menslink'}
    busy = fail = False
    real_run = subprocess.run
    host = root / 'host.stub'
    host.touch()

    def command(argv, **kwargs):
        if argv[0] != str(host):
            return real_run(argv, **kwargs)
        command, option = argv[1], argv[-1]
        result = {}
        if command == 'eval':
            if 'getBasePath' in option:
                result = dict(vault=str(vault), configDir='.custom', restricted=False, enabled=list(enabled))
            elif 'busy:' in option:
                result = dict(busy=busy)
            elif 'loaded:' in option:
                result = dict(loaded=dev.PLUGIN in enabled, enabled=list(enabled))
                if result['loaded']:
                    settings = dev.read_json(target / 'data.json')
                    result.update(source=settings['sourceSha'], digest=settings['candidateManifestSha256'],
                                  library=settings['libraryId'], root=settings['dataRoot'])
            else:
                assert 'loadManifests' in option
        elif command == 'plugin:disable':
            enabled.remove(dev.PLUGIN)
        elif command == 'plugin:enable':
            assert dev.read_json(target / 'manifest.json')['id'] == dev.PLUGIN
            enabled.add(dev.PLUGIN)
        elif command == 'command':
            if fail:
                return subprocess.CompletedProcess(argv, 1, '', 'injected open failure')
        else:
            raise AssertionError(command)
        return subprocess.CompletedProcess(argv, 0, json.dumps(result), '')

    def cli(config, *args, payload=None):
        env = dict(os.environ, DOTNET_ROOT=str(runtime), DOTNET_ROOT_X64=str(runtime))
        cmd = [Path(config['candidateRoot']) / 'cli/menslink.exe', *args, '--data-root', config['dataRoot']]
        r = real_run(cmd + (['--request', '-'] if payload else []), env=env, input=json.dumps(payload),
                     capture_output=True, check=True, encoding='utf8', timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
        return json.loads(r.stdout)

    def invoke(*mode, pin=None, blocked=False):
        args = ['install_dev.py', '--obsidian-cli', str(host), '--vault-path', str(vault), '--vault', vault.name,
                '--manifest-sha256', pin or dev.digest(candidate / 'candidate.json'), *map(str, mode)]
        with patch.object(sys, 'argv', args), contextlib.redirect_stdout(io.StringIO()) as output:
            try:
                dev.main()
            except (ValueError, RuntimeError) as error:
                if not blocked or str(blocked) not in str(error):
                    raise
                return
        assert not blocked, 'unsafe switch succeeded'
        return dev.read_json(Path(json.loads(output.getvalue())['receipt']))

    if not previous:
        previews = root / 'preview'
        package = previews / 'candidates/test'
        shutil.copytree(candidate, package)
        with (patch.object(start_preview, 'PREVIEWS', previews), patch.object(start_preview, 'RUNTIME', runtime),
              patch.object(sys, 'argv', ['start_preview.py', '--candidate', str(package)]),
              contextlib.redirect_stdout(io.StringIO()) as output):
            start_preview.main()
        session = Path(json.loads(output.getvalue())['session'])
        info = dev.read_json(session / 'session.json')
        assert info['result'] == 'prepared' and 'host_pid' not in info
        assert info['candidate_manifest_sha256'] == dev.digest(candidate / 'candidate.json')
        config = dev.read_json(session / 'vault/.obsidian/plugins/menslink-dev/data.json')
        assert config['sources'] == info['sources'] and all(not row['agent_allowed'] for row in info['sources'])
        expected = {p.stem for p in (dev.ROOT / 'tests/fixtures/workbench').iterdir() if p.is_file()}
        assert len(info['sources']) == len(expected) and {row['title'] for row in info['sources']} == expected
        assert cli(config, 'search', '--query', '引用')['hits']
        print('PASS isolated preview, local-only workbench samples:', len(expected))

    # The verification receipt does not yet exist. Replace only its preflight and the host in this sandbox.
    synthetic = dict(synthetic=True, previous=dev.digest(previous/'candidate.json') if previous else None)
    with (patch.object(dev, 'ROOT', root), patch.object(dev, 'RUNTIME', runtime),
          patch.object(dev.install_gate, 'preflight', return_value=synthetic), patch.object(subprocess, 'run', command)):
        invoke('--candidate', candidate, pin='0'*64, blocked='differs')
        assert not target.exists()
        if previous:
            info = dev.validate_candidate(previous, historical=True)
            base = root / 'local/dev-installs/baseline'
            shutil.copytree(previous, base / 'candidate')
            shutil.copytree(previous / 'plugin', target)
            settings = dict(pluginId=dev.PLUGIN, channel='dev', sourceSha=info['source_sha'], vaultRoot=str(vault),
                            configDir='.custom', candidateManifestSha256=dev.digest(previous / 'candidate.json'),
                            dataRoot=str(base / 'data'), candidateRoot=str(base / 'candidate'), runtimeRoot=str(runtime))
            settings['libraryId'] = cli(settings, 'init')['library_id']
            (target / 'data.json').write_text(json.dumps(settings), encoding='utf8')
            enabled.add(dev.PLUGIN)
        else:
            assert invoke('--candidate', candidate)['result'] == 'installed_and_opened'
        old = dev.previous_install(target, vault)
        old['favoriteSyncLimit'] = 15
        (target / 'data.json').write_text(json.dumps(old), encoding='utf8')
        note = root / 'sample.md'
        note.write_text('松针保留原句', encoding='utf8')
        preview = cli(old, 'preview', '--root', root, '--file', note)
        plan = root / 'preview.json'
        plan.write_text(json.dumps(preview), encoding='utf8')
        imported = cli(old, 'import', '--manifest', plan)
        busy = True
        invoke('--candidate', candidate, blocked='active import')
        busy = False
        fail = True
        invoke('--candidate', candidate, blocked='Command failed')
        assert dev.previous_install(target, vault) == old and dev.PLUGIN in enabled
        assert any(dev.read_json(p)['result']=='rolled_back_after_failure' for p in root.glob('local/dev-installs/*/receipt.json'))
        fail = False
        result = invoke('--candidate', candidate)
        current = dev.previous_install(target, vault)
        assert current['favoriteSyncLimit']==15 and current['dataRoot']!=old['dataRoot']
        assert result['library_id']==old['libraryId']
        assert cli(current,'search','--query','松针')['hits'][0]['revision_id']==imported['revision_id']
        server = subprocess.Popen([Path(current['candidateRoot']) / 'cli/menslink.exe','serve','--data-root',current['dataRoot']],
                env=dict(os.environ,DOTNET_ROOT=str(runtime),DOTNET_ROOT_X64=str(runtime)),
                stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            assert b'MensLink read host' in server.stderr.readline()
            time.sleep(0.15)
            invoke('--rollback',blocked='independent read service')
        finally:
            server.terminate();server.wait(timeout=5);server.stderr.close()
        cli(current,'knowledge',payload=dict(action='pair'))
        invoke('--rollback',blocked='Revoke pairing')
        cli(current,'knowledge',payload=dict(action='unpair'))
        seq = cli(current,'knowledge',payload=dict(action='list'))['sequence']
        connection = cli(current,'knowledge',payload=dict(action='connect',project='isolated',expected=str(seq)))
        invoke('--rollback',blocked='Revoke pairing')
        reader = connection['readers'][0]
        assert Path(reader['pair_file']).is_file()
        cli(current,'knowledge',payload=dict(action='disconnect',id=reader['id'],expected=str(connection['sequence'])))
        assert not Path(reader['pair_file']).exists()
        cli(current,'withdraw','--source-id',imported['source_id'])
        result = invoke('--rollback')
        restored = dev.previous_install(target,vault)
        assert result['source_sha']==old['sourceSha'] and restored['dataRoot']!=old['dataRoot']
        assert not cli(restored,'search','--query','松针')['hits']
        assert invoke('--uninstall-keep-data',pin=restored['candidateManifestSha256'])['result']=='uninstalled_data_retained'
        assert not target.exists() and enabled=={'menslink'} and (stable/'marker').is_file()
        assert not list(plugins.glob('menslink-dev.stage-*'))
        assert all((Path(s['dataRoot'])/'catalog.sqlite').is_file() for s in [current,old,restored])
        print('PASS synthetic host, real candidate upgrade, forced rollback, retirement and removal',old['sourceSha'],current['sourceSha'])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate',type=Path)
    parser.add_argument('--previous', type=Path)
    args=parser.parse_args()
    exercise(args.candidate.resolve(),args.previous.resolve() if args.previous else None)

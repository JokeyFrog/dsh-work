import importlib
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

SCRIPTS=Path(__file__).resolve().parents[1]/'scripts'
sys.path.insert(0,str(SCRIPTS))
env = importlib.import_module("environment_ops")
checksums = importlib.import_module("offline_package_checksums")


class EnvironmentToolTests(unittest.TestCase):
    def test_external_profile_preserves_existing_state_and_producer(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo=Path(tmp)
            profile={'state_root':'.runtime/previous-state','managed_by':'external-producer',
                     'evidence_schema_version':'external-schema','evidence_gates':[]}
            (repo/'.environment-operations.json').write_text(json.dumps(profile))
            registry,_,_=env.ensure_registry(repo)
            self.assertEqual(registry['managed_by'],'external-producer')
            self.assertEqual(registry['schema_version'],'external-schema')
            path=repo/env.REGISTRY
            registry['retained_custom_data']={'important':42}
            env.write_json(path,registry)
            self.assertEqual(env.ensure_registry(repo)[0]['retained_custom_data'],{'important':42})
    def test_corrupt_state_fails_without_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo=Path(tmp)
            env.ensure_registry(repo)
            path=repo/env.REGISTRY
            for invalid in ['broken json','[]']:
                path.write_text(invalid)
                with self.assertRaises(ValueError):
                    env.ensure_registry(repo)
                self.assertEqual(path.read_text(),invalid)
    def test_local_failed_command_is_not_success(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            repo=Path(tmp)
            args=env.build_parser().parse_args(['local','--action','up','--execute'])
            with patch.object(env,'run_cmd',return_value={'exit_code':1}):
                result=env.cmd_local(args,repo)
            self.assertFalse(result['ok'])

    def test_local_lifecycle_uses_apple_container_entrypoints(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo=Path(tmp)
            for path in env.LOCAL_LIFECYCLE_SCRIPTS:
                target=repo/path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text('#!/bin/sh\n', encoding='utf-8')
            args=env.build_parser().parse_args(['local','--action','up'])
            result=env.cmd_local(args,repo)
            command=result['commands'][0]['command']
            self.assertEqual(command, 'make infra-up')
            self.assertNotIn('docker', command)
            self.assertNotIn('compose', command)
    def test_package_hashes_reject_unlisted_and_modified_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'payload'
            root.mkdir()
            (root/'payload.bin').write_bytes(b'payload')
            checksums.write_manifest(root)
            checksums.verify_manifest(root)
            checksums.write_archive(root,Path(tmp)/'bundle.tar.gz')
            checksums.inspect_tar(Path(tmp)/'bundle.tar.gz')
            (root/'extra.bin').write_bytes(b'extra')
            with self.assertRaises(ValueError):
                checksums.verify_manifest(root)
            (root/'extra.bin').unlink()
            (root/'payload.bin').write_bytes(b'changed')
            with self.assertRaises(ValueError):
                checksums.verify_manifest(root)
    def test_archive_paths_reject_traversal_and_host_metadata(self):
        for path in ['../escape','/root/file','C:/path','home/file','__MACOSX/file','._file','a\\b']:
            with self.subTest(path=path), self.assertRaises(ValueError):
                checksums.validate_relative(path)
    def test_cleanup_defaults_to_plan_and_preserves_current(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()/'releases'
            root.mkdir()
            for name in ['old','current','rollback','fresh']:
                path=root/name
                path.mkdir()
                (path/'file').write_bytes(b'data')
                if name!='fresh':
                    os.utime(path,(time.time()-86400*8,)*2)
            report=Path(tmp)/'report.json'
            args=[sys.executable,str(SCRIPTS/'cleanup_deployment_artifacts.py'),
                  '--artifact-root',str(root),'--current-release','current',
                  '--rollback-release','rollback','--report-path',str(report)]
            subprocess.run(args,check=True,capture_output=True)
            self.assertTrue((root/'old').exists())
            self.assertEqual(json.loads(report.read_text())['deleted_paths'],[])
            subprocess.run(args+['--execute'],check=True,capture_output=True)
            self.assertFalse((root/'old').exists())
            self.assertTrue(all((root/n).exists() for n in ['current','rollback','fresh']))

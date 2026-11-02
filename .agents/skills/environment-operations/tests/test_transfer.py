from __future__ import annotations

import errno
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import artifact_transfer as transfer


class Clock:
    def __init__(self):
        self.value = 0.0
        self.sleeps = []
    def now(self):
        return self.value
    def sleep(self, duration):
        self.sleeps.append(duration)
        self.value += duration


class File:
    def __init__(self, owner, path, mode):
        self.owner = owner
        self.handle = path.open(mode.replace('wx', 'xb'))
    def __enter__(self):
        return self
    def __exit__(self, *args):
        self.handle.close()
    def __getattr__(self, name):
        return getattr(self.handle, name)
    def write(self, data):
        if self.owner.fail_after is not None and self.owner.written >= self.owner.fail_after:
            raise OSError(errno.ECONNRESET, 'simulated transport failure SECRET-MUST-NOT-LEAK')
        self.owner.write_sizes.append(len(data))
        self.owner.written += len(data)
        if self.owner.corrupt and data:
            data = bytes([data[0] ^ 1]) + data[1:]
        return self.handle.write(data)


class FakeSFTP:
    def __init__(self, root):
        self.root = root
        self.written = 0
        self.write_sizes = []
        self.fail_after = None
        self.corrupt = False
        self.renames = []
    def path(self, remote):
        return self.root / remote.lstrip('/')
    def lstat(self, remote):
        return self.path(remote).lstat()
    def mkdir(self, remote, mode=0o700):
        self.path(remote).mkdir(mode=mode)
    def rmdir(self, remote):
        self.path(remote).rmdir()
    def chmod(self, remote, mode):
        self.path(remote).chmod(mode)
    def open(self, remote, mode):
        return File(self, self.path(remote), mode)
    def rename(self, source, dest):
        if self.path(dest).exists():
            raise FileExistsError(dest)
        self.renames.append((source, dest))
        self.path(source).rename(self.path(dest))
    def close(self):
        pass


class TransferTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name) / 'repo'
        self.repo.mkdir()
        self.remote = Path(self.temp.name) / 'remote'
        self.remote.mkdir()
        self.sftp = FakeSFTP(self.remote)
        self.clock = Clock()
        self.artifact = self.repo / '.runtime/deployments/bundle.tar.gz'
        self.artifact.parent.mkdir(parents=True)
        self.data = bytes(range(251)) * 650
        self.artifact.write_bytes(self.data)
        self.targets = self.repo / '.runtime/environment-operations/targets.json'
        self.target_data = {'targets': {'target': {
            'host': 'example.invalid', 'user': 'operator', 'known_hosts_file': '/approved/known_hosts',
            'remote_root': '/srv/releases', 'password_env': 'TEST_CREDENTIAL_REFERENCE',
        }}}
        transfer.atomic_json(self.targets, self.target_data)
        self.args = dict(target_id='target', source_path=self.artifact.relative_to(self.repo).as_posix(),
                         release_ref='release-1', chunk_bytes=65536, retries=0)
        self.connections = 0
    def connector(self, target):
        self.connections += 1
        return self.sftp, self.sftp
    def call(self, action='plan', **kwargs):
        return transfer.execute(self.repo, action=action, connector=self.connector,
            clock=self.clock.now, sleep=self.clock.sleep, **(self.args | kwargs))
    def approve(self, *, expires_at=None, max_rate=8000, plan=None):
        plan = plan or self.call()
        approval = {'approved': True, 'transfer_id': plan['transfer_id'],
                    'max_bandwidth_limit_kbps': max_rate,
                    'expires_at': expires_at or (datetime.now(timezone.utc)+timedelta(hours=1)).isoformat()}
        transfer.atomic_json(self.repo / '.runtime/environment-operations/approvals.json',
                             {'approvals': {'approved': approval}})
    def upload(self, **kwargs):
        return self.call(action='upload', approval_ref='approved', **kwargs)
    def final(self):
        return self.remote / 'srv/releases/release-1/incoming/bundle.tar.gz'
    def test_plan_has_defaults_and_no_network_or_state_mutation(self):
        plan = self.call(chunk_bytes=None)
        self.assertEqual(plan['bandwidth_limit_kbps'], 8000)
        self.assertEqual(plan['chunk_bytes'], 4*1024*1024)
        self.assertEqual(plan['source_sha256'], hashlib.sha256(self.data).hexdigest())
        self.assertEqual(self.connections, 0)
        self.assertFalse((self.repo/'.runtime/environment-operations/transfers').exists())
        self.assertEqual(list(self.remote.iterdir()), [])
    def test_complete_chunked_upload_verifies_and_publishes_once(self):
        self.approve()
        result = self.upload()
        self.assertEqual(result['status'], 'verified', result)
        self.assertEqual(self.final().read_bytes(), self.data)
        self.assertEqual(result['uploaded_chunks'], 3)
        self.assertEqual(result['source_sha256'], result['remote_sha256'])
        self.assertEqual(len(self.sftp.renames), 1)
        self.assertLessEqual(max(self.sftp.write_sizes), transfer.BLOCK_BYTES)
        self.assertGreaterEqual(self.clock.value, 3*len(self.data)/1_000_000-0.00001)
        self.assertTrue((self.repo/result['evidence_ref']).is_file())
        self.assertFalse(list(self.remote.rglob('*.transfer-lock')))
    def test_interrupted_upload_resumes_verified_chunks(self):
        self.approve()
        self.sftp.fail_after = 65536
        first = self.upload()
        self.assertEqual(first['status'], 'failed')
        self.assertFalse(self.final().exists())
        self.assertEqual(len(self.sftp.renames), 0)
        self.assertNotIn('SECRET-MUST-NOT-LEAK', json.dumps(first))
        self.sftp.fail_after = None
        second = self.upload()
        self.assertEqual(second['status'], 'verified', second)
        self.assertEqual(second['resumed_chunks'], 1)
        self.assertEqual(second['uploaded_chunks'], 2)
        self.assertEqual(self.final().read_bytes(), self.data)
    def test_corrupt_partial_is_rewritten_not_trusted(self):
        self.approve()
        self.sftp.fail_after = 65536
        self.upload()
        partial = next(self.remote.rglob('*.partial'))
        with partial.open('r+b') as f:
            f.write(b'corruption')
        self.sftp.fail_after = None
        result = self.upload()
        self.assertEqual(result['status'], 'verified')
        self.assertEqual(result['resumed_chunks'], 0)
        self.assertEqual(self.final().read_bytes(), self.data)
    def test_corrupt_network_payload_never_publishes(self):
        self.approve()
        self.sftp.corrupt = True
        result = self.upload()
        self.assertEqual(result['error_code'], 'chunk_checksum_mismatch')
        self.assertFalse(self.final().exists())
        self.assertEqual(self.sftp.renames, [])
    def test_existing_identical_file_is_idempotent(self):
        self.approve()
        self.upload()
        written = self.sftp.written
        result = self.upload()
        self.assertTrue(result['already_present'])
        self.assertEqual(self.sftp.written, written)
    def test_conflicting_destination_never_overwritten(self):
        self.approve()
        self.upload()
        self.final().write_bytes(b'other artifact')
        result = self.upload()
        self.assertEqual(result['error_code'], 'immutable_destination_conflict')
        self.assertEqual(self.final().read_bytes(), b'other artifact')
    def test_custom_rate_can_exceed_previous_default(self):
        self.approve(max_rate=16000)
        result = self.upload(bandwidth_limit_kbps=16000)
        self.assertEqual(result['status'], 'verified')
        self.assertEqual(result['bandwidth_limit_kbps'], 16000)
    def test_invalid_rates_and_sizes_fail_before_network(self):
        for field in ['bandwidth_limit_kbps','chunk_bytes']:
            for invalid in [0, -1, True, 1.5, '8000']:
                with self.subTest(field=field, value=invalid), self.assertRaises(transfer.TransferError):
                    self.call(**{field:invalid})
        with self.assertRaises(transfer.TransferError):
            self.call(chunk_bytes=64*1024*1024+1)
        self.assertEqual(self.connections, 0)
    def test_project_ceiling_and_precedence(self):
        transfer.atomic_json(self.repo/'.environment-operations.json',
            {'transfer': {'bandwidth_limit_kbps':4000, 'max_bandwidth_limit_kbps':6000}})
        self.assertEqual(self.call()['bandwidth_limit_kbps'], 4000)
        self.assertEqual(self.call(bandwidth_limit_kbps=5000)['bandwidth_limit_kbps'], 5000)
        with self.assertRaises(transfer.TransferError):
            self.call(bandwidth_limit_kbps=8000)
    def test_missing_expired_mismatched_and_over_rate_approval_block(self):
        with self.assertRaises(transfer.TransferError):
            self.upload()
        self.approve(expires_at='2000-01-01T00:00:00Z')
        with self.assertRaises(transfer.TransferError):
            self.upload()
        self.approve()
        with self.assertRaises(transfer.TransferError):
            self.upload(bandwidth_limit_kbps=16000)
        with self.assertRaises(transfer.TransferError):
            self.upload(release_ref='another-release')
        with self.assertRaises(transfer.TransferError):
            self.upload(chunk_bytes=32768)
        self.artifact.write_bytes(b'changed')
        with self.assertRaises(transfer.TransferError):
            self.upload()
        self.assertEqual(self.connections, 0)
    def test_no_approval_reference_blocks(self):
        with self.assertRaises(transfer.TransferError):
            self.call(action='upload')
    def test_remote_symlink_directory_blocks(self):
        self.approve()
        (self.remote/'srv').symlink_to(self.repo, target_is_directory=True)
        result = self.upload()
        self.assertEqual(result['error_code'], 'unsafe_remote_directory')
    def test_local_artifact_and_remote_path_guards(self):
        for name in ['../bundle','/etc/passwd','README.md']:
            with self.subTest(name=name), self.assertRaises(transfer.TransferError):
                self.call(source_path=name)
        for root in ['/','relative','/srv/../etc']:
            self.target_data['targets']['target']['remote_root'] = root
            transfer.atomic_json(self.targets,self.target_data)
            with self.subTest(root=root), self.assertRaises(transfer.TransferError):
                self.call()
    def test_remote_lock_is_not_broken(self):
        self.approve()
        lock=self.remote/'srv/releases/release-1/incoming/bundle.tar.gz.transfer-lock'
        lock.mkdir(parents=True)
        result=self.upload()
        self.assertEqual(result['error_code'], 'target_locked_inspect_before_retry')
        self.assertTrue(lock.exists())
    def test_raw_credentials_and_unknown_targets_rejected(self):
        with self.assertRaises(transfer.TransferError):
            self.call(target_id='missing')
        self.target_data['targets']['target']['password']='do-not-store'
        transfer.atomic_json(self.targets,self.target_data)
        with self.assertRaises(transfer.TransferError):
            self.call()
    def test_source_changes_during_upload_never_publish(self):
        self.approve()
        def mutate(done,total):
            self.artifact.write_bytes(b'changed')
        result=self.upload(progress=mutate)
        self.assertEqual(result['error_code'],'source_changed')
        self.assertFalse(self.final().exists())
    def test_zero_byte_artifact(self):
        self.artifact.write_bytes(b'')
        self.approve()
        result=self.upload()
        self.assertEqual(result['status'],'verified')
        self.assertEqual(self.final().read_bytes(),b'')
    def test_rate_limiter_uses_decimal_units_without_initial_burst(self):
        clock=Clock()
        limiter=transfer.Limiter(8000,clock=clock.now,sleep=clock.sleep)
        limiter.consume(1_000_000)
        self.assertEqual(clock.value,1)
        limiter.consume(500_000)
        self.assertEqual(clock.value,1.5)
        clock.value+=10
        limiter.consume(1_000_000)
        self.assertEqual(clock.value,12.5)

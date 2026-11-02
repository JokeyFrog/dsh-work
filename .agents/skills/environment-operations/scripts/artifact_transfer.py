"""Chunked SFTP transport. Only the MCP adapter exposes a user-facing entrypoint."""
from __future__ import annotations

import errno
import hashlib
import json
import os
import re
import stat
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Callable

DEFAULT_KBPS = 8000  # Decimal Kbit/s: the payload budget is 1,000,000 bytes/s.
DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024
BLOCK_BYTES = 32768
SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$")


class TransferError(ValueError):
    """A safe, structured error code; never include credentials or server output."""


def positive_int(value, name: str, maximum: int | None = None) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise TransferError(f"invalid_{name}")
    if maximum is not None and value > maximum:
        raise TransferError(f"invalid_{name}")
    return value


def identifier(value: str, name: str) -> str:
    if not isinstance(value, str) or not SAFE_ID.fullmatch(value) or value in {".", ".."}:
        raise TransferError(f"invalid_{name}")
    return value


def confined(root: Path, value: str) -> Path:
    path = (root / value).resolve()
    if not path.is_relative_to(root.resolve()):
        raise TransferError("local_path_outside_repository")
    return path


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        raise TransferError("invalid_local_state") from exc


def atomic_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        with temp.open("x", encoding="utf-8") as handle:
            os.chmod(temp, 0o600)
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


class Limiter:
    """One non-bursting budget shared by payload reads, writes, and retries."""
    def __init__(self, kbps: int, *, clock=time.monotonic, sleep=time.sleep):
        self.rate = positive_int(kbps, "bandwidth_limit_kbps") * 1000 / 8
        self.clock, self.sleep = clock, sleep
        self.started = clock()
        self.deadline = self.started
        self.bytes = 0

    def consume(self, count: int) -> None:
        self.deadline = max(self.clock(), self.deadline) + count / self.rate
        delay = self.deadline - self.clock()
        if delay > 0:
            self.sleep(delay)
        self.bytes += count


def remote_stat(sftp, path: str):
    try:
        return sftp.lstat(path)
    except OSError as exc:
        if exc.errno == errno.ENOENT:
            return None
        raise


def require_regular(sftp, path: str):
    attrs = remote_stat(sftp, path)
    if attrs is not None and not stat.S_ISREG(attrs.st_mode):
        raise TransferError("remote_file_not_regular")
    return attrs


def ensure_remote_directory(sftp, path: str) -> None:
    current = PurePosixPath("/")
    for part in PurePosixPath(path).parts[1:]:
        current /= part
        attrs = remote_stat(sftp, str(current))
        if attrs is None:
            try:
                sftp.mkdir(str(current), mode=0o700)
            except OSError:
                if remote_stat(sftp, str(current)) is None:
                    raise
            attrs = remote_stat(sftp, str(current))
        if not stat.S_ISDIR(attrs.st_mode):
            raise TransferError("unsafe_remote_directory")


def remote_digest(sftp, path: str, limiter: Limiter, offset=0, length=None) -> str:
    value = hashlib.sha256()
    require_regular(sftp, path)
    with sftp.open(path, "rb") as handle:
        handle.seek(offset)
        remaining = length
        while remaining is None or remaining > 0:
            count = BLOCK_BYTES if remaining is None else min(BLOCK_BYTES, remaining)
            limiter.consume(count)
            data = handle.read(count)
            if not data:
                if remaining:
                    raise TransferError("remote_short_read")
                break
            value.update(data)
            if remaining is not None:
                remaining -= len(data)
    return value.hexdigest()


def fingerprint(path: Path):
    attrs = path.stat()
    return (attrs.st_dev, attrs.st_ino, attrs.st_size, attrs.st_mtime_ns)


def describe_source(path: Path, chunk_bytes: int):
    initial = fingerprint(path)
    digest = hashlib.sha256()
    chunks = []
    with path.open("rb") as source:
        while data := source.read(chunk_bytes):
            digest.update(data)
            chunks.append(hashlib.sha256(data).hexdigest())
    if fingerprint(path) != initial:
        raise TransferError("source_changed")
    return initial, digest.hexdigest(), chunks


def connect(target: dict):
    # SSH and SFTP run in process: no shell, SCP executable, or command fallback.
    import paramiko
    client = paramiko.SSHClient()
    client.load_host_keys(str(Path(target["known_hosts_file"]).expanduser()))
    client.set_missing_host_key_policy(paramiko.RejectPolicy())
    kwargs = dict(hostname=target["host"], port=target.get("port", 22),
                  username=target["user"], timeout=20, banner_timeout=20,
                  auth_timeout=20, allow_agent=True, look_for_keys=False)
    if target.get("key_file"):
        kwargs["key_filename"] = str(Path(target["key_file"]).expanduser())
    for field, argument in (("password_env", "password"), ("passphrase_env", "passphrase")):
        if target.get(field):
            if not os.environ.get(target[field]):
                raise TransferError("credential_reference_unresolved")
            kwargs[argument] = os.environ[target[field]]
    try:
        client.connect(**kwargs)
        client.get_transport().set_keepalive(30)
        sftp = client.open_sftp()
        sftp.get_channel().settimeout(60)
        return client, sftp
    except Exception:
        client.close()
        raise


def execute(repo: Path, *, action: str, target_id: str, source_path: str,
            release_ref: str, approval_ref: str = "", bandwidth_limit_kbps: int | None = None,
            chunk_bytes: int | None = None, retries: int = 2,
            connector=connect, clock=time.monotonic, sleep=time.sleep,
            progress: Callable[[int, int], None] = lambda done, total: None) -> dict:
    repo = repo.resolve()
    if action not in {"plan", "upload"}:
        raise TransferError("invalid_action")
    identifier(target_id, "target_id")
    identifier(release_ref, "release_ref")
    if isinstance(retries, bool) or not isinstance(retries, int) or not 0 <= retries <= 5:
        raise TransferError("invalid_retries")
    config = read_json(repo / ".environment-operations.json", {})
    settings = config.get("transfer", {})
    kbps = positive_int(bandwidth_limit_kbps if bandwidth_limit_kbps is not None
                        else settings.get("bandwidth_limit_kbps", DEFAULT_KBPS), "bandwidth_limit_kbps")
    chunk_bytes = positive_int(chunk_bytes if chunk_bytes is not None else
                               settings.get("chunk_bytes", DEFAULT_CHUNK_BYTES), "chunk_bytes", 64 * 1024 * 1024)
    if settings.get("max_bandwidth_limit_kbps") is not None and kbps > settings["max_bandwidth_limit_kbps"]:
        raise TransferError("bandwidth_exceeds_project_ceiling")
    source = confined(repo, source_path)
    roots = [confined(repo, p) for p in settings.get("artifact_roots", [".runtime/deployments"])]
    if not source.is_file() or Path(repo / source_path).is_symlink() or not any(source.is_relative_to(p) for p in roots):
        raise TransferError("source_not_allowed_artifact")
    identifier(source.name, "artifact_name")
    target_file = confined(repo, settings.get("targets_file", ".runtime/environment-operations/targets.json"))
    targets = read_json(target_file, {})
    target = targets.get("targets", {}).get(target_id)
    if not isinstance(target, dict):
        raise TransferError("target_not_registered")
    if any(field in target for field in ("password", "token", "private_key", "passphrase")):
        raise TransferError("use_credential_references")
    for field in ("host", "user", "known_hosts_file", "remote_root"):
        if not isinstance(target.get(field), str) or not target[field].strip():
            raise TransferError("target_incomplete")
    positive_int(target.get("port", 22), "port", 65535)
    root = PurePosixPath(target["remote_root"])
    if not root.is_absolute() or len(root.parts) < 2 or ".." in root.parts or "\\" in str(root):
        raise TransferError("unsafe_remote_root")
    initial, sha256, chunk_hashes = describe_source(source, chunk_bytes)
    remote = str(root / release_ref / "incoming" / source.name)
    transfer_id = hashlib.sha256(json.dumps([target_id, target["host"], target.get("port", 22),
        target["user"], remote, sha256, chunk_bytes], separators=(",", ":")).encode()).hexdigest()
    report = dict(schema_version="deployment-transfer.v1", transfer_id=transfer_id,
                  target_id=target_id, release_ref=release_ref, artifact_name=source.name,
                  source_sha256=sha256, bytes_total=initial[2], chunk_bytes=chunk_bytes,
                  chunk_count=len(chunk_hashes), bandwidth_limit_kbps=kbps,
                  transport="sftp_chunked", status="planned", secret_values_recorded=False)
    if action == "plan":
        return report  # Planning creates no connection and no local/remote state.
    if not approval_ref.strip():
        raise TransferError("explicit_transfer_approval_required")
    identifier(approval_ref, "approval_ref")
    approvals = read_json(confined(repo, settings.get("approvals_file",
        ".runtime/environment-operations/approvals.json")), {})
    approval = approvals.get("approvals", {}).get(approval_ref, {})
    try:
        expires = datetime.fromisoformat(approval["expires_at"].replace("Z", "+00:00"))
        allowed = (approval.get("transfer_id") == transfer_id
                   and approval.get("approved") is True
                   and datetime.now(timezone.utc) < expires
                   and kbps <= positive_int(approval["max_bandwidth_limit_kbps"], "approval_rate"))
    except (KeyError, ValueError, TypeError):
        allowed = False
    if not allowed:
        raise TransferError("transfer_approval_missing_expired_or_out_of_scope")
    state_root = confined(repo, settings.get("state_root", ".runtime/environment-operations/transfers"))
    record_path = state_root / (transfer_id + ".json")
    part = remote + "." + sha256[:16] + ".partial"
    lock_path = remote + ".transfer-lock"
    limiter = Limiter(kbps, clock=clock, sleep=sleep)
    report.update(approval_ref=approval_ref, status="running", resumed_chunks=0, uploaded_chunks=0,
                  started_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                  evidence_ref=record_path.relative_to(repo).as_posix())
    atomic_json(record_path, report)
    client = sftp = None
    locked = False
    try:
        client, sftp = connector(target)
        ensure_remote_directory(sftp, str(PurePosixPath(remote).parent))
        try:
            sftp.mkdir(lock_path, mode=0o700)
            locked = True
        except OSError as exc:
            raise TransferError("target_locked_inspect_before_retry") from exc
        existing = require_regular(sftp, remote)
        if existing is not None:
            if existing.st_size != initial[2] or remote_digest(sftp, remote, limiter, length=initial[2]) != sha256:
                raise TransferError("immutable_destination_conflict")
            report.update(status="verified", already_present=True, remote_sha256=sha256, remote_path=remote)
        else:
            attrs = require_regular(sftp, part)
            if attrs is None:
                with sftp.open(part, "wx"):
                    pass
                sftp.chmod(part, 0o600)
            elif attrs.st_size > initial[2]:
                raise TransferError("partial_size_conflict")
            with source.open("rb") as local:
                for index, expected in enumerate(chunk_hashes):
                    if fingerprint(source) != initial:
                        raise TransferError("source_changed")
                    data = local.read(chunk_bytes)
                    if hashlib.sha256(data).hexdigest() != expected:
                        raise TransferError("source_changed")
                    offset = index * chunk_bytes
                    attrs = require_regular(sftp, part)
                    if attrs.st_size >= offset + len(data) and remote_digest(sftp, part, limiter, offset, len(data)) == expected:
                        report["resumed_chunks"] += 1
                    else:
                        for attempt in range(retries + 1):
                            try:
                                with sftp.open(part, "r+b") as dest:
                                    dest.seek(offset)
                                    for pos in range(0, len(data), BLOCK_BYTES):
                                        block = data[pos:pos + BLOCK_BYTES]
                                        limiter.consume(len(block))
                                        dest.write(block)
                                    dest.flush()
                                if remote_digest(sftp, part, limiter, offset, len(data)) != expected:
                                    raise TransferError("chunk_checksum_mismatch")
                                break
                            except (OSError, EOFError, TransferError):
                                if attempt == retries:
                                    raise
                                sleep(min(2 ** attempt, 8))
                        report["uploaded_chunks"] += 1
                    report.update(verified_bytes=offset + len(data), status="running")
                    atomic_json(record_path, report)
                    progress(index + 1, len(chunk_hashes) + 1)
            if fingerprint(source) != initial:
                raise TransferError("source_changed")
            if require_regular(sftp, part).st_size != initial[2]:
                raise TransferError("remote_size_mismatch")
            if remote_digest(sftp, part, limiter, length=initial[2]) != sha256:
                raise TransferError("artifact_checksum_mismatch")
            # Standard SFTP rename refuses overwrite; publish only after full read-back SHA-256.
            sftp.rename(part, remote)
            report.update(status="verified", remote_sha256=sha256, remote_path=remote)
        try:
            progress(len(chunk_hashes) + 1, len(chunk_hashes) + 1)
        except Exception:
            pass  # Losing a progress listener cannot undo a verified atomic publication.
    except Exception as exc:
        report.update(status="failed", error_code=str(exc) if isinstance(exc, TransferError)
                      else "transport_failed_resume_with_same_arguments")
    finally:
        if locked and sftp is not None:
            try:
                sftp.rmdir(lock_path)
            except Exception:
                report["lock_cleanup_required"] = True
        for resource in (sftp, client):
            if resource is not None:
                try:
                    resource.close()
                except Exception:
                    pass
        report.update(payload_io_bytes=limiter.bytes,
                      duration_seconds=round(max(0, clock() - limiter.started), 3),
                      finished_at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        atomic_json(record_path, report)
    return report

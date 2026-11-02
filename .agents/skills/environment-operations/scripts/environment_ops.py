#!/usr/bin/env python3
from __future__ import annotations

import argparse
from contextlib import contextmanager
import os
if os.name == "nt":
    import msvcrt
else:
    import fcntl
import hashlib
import json
import socket
import subprocess
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ENV_TYPES = {"local-dev", "local-test", "integration-test", "staging", "production"}
RUNTIME_ROOT = Path(".runtime/environment-operations")
REGISTRY = RUNTIME_ROOT / "environments/registry.json"
LEASES = RUNTIME_ROOT / "environments/leases.json"
ACTIVE = RUNTIME_ROOT / "environments/active-context.json"
MANIFEST = RUNTIME_ROOT / "evidence/index.json"
LOCAL_LIFECYCLE_COMMANDS = {
    "up": ["make", "infra-up"],
    "down": ["make", "infra-down"],
    "status": ["make", "infra-ps"],
}
LOCAL_LIFECYCLE_SCRIPTS = [
    ".runtime/local-isolated/container-infra-up.sh",
    ".runtime/local-isolated/container-infra-down.sh",
    ".runtime/local-isolated/container-infra-status.sh",
]


EVIDENCE_SCHEMA = "environment-evidence.v1"
MANAGED_BY = "environment-operations"
PROFILE = {}


def configure(repo: Path) -> None:
    global RUNTIME_ROOT, REGISTRY, LEASES, ACTIVE, MANIFEST, EVIDENCE_SCHEMA, MANAGED_BY, PROFILE
    path = repo / ".environment-operations.json"
    PROFILE = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    root = Path(PROFILE.get("state_root", ".runtime/environment-operations"))
    if root.is_absolute() or ".." in root.parts or not (repo / root).resolve().is_relative_to(repo.resolve()):
        raise ValueError("unsafe state_root")
    RUNTIME_ROOT = root
    REGISTRY = root / "environments/registry.json"
    LEASES = root / "environments/leases.json"
    ACTIVE = root / "environments/active-context.json"
    MANIFEST = root / "evidence/index.json"
    EVIDENCE_SCHEMA = PROFILE.get("evidence_schema_version", "environment-evidence.v1")
    MANAGED_BY = PROFILE.get("managed_by", "environment-operations")


def now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")


def evidence_token() -> str:
    """Return a collision-resistant token for immutable environment evidence."""
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
    return f"{timestamp}-{uuid.uuid4().hex[:12]}"


def payload_sha256(payload: dict[str, Any]) -> str:
    """Hash the semantic payload before its detached digest is attached."""
    source = dict(payload)
    source.pop("payload_sha256", None)
    encoded = json.dumps(
        source,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def read_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        raise ValueError("invalid environment state; restore it before continuing") from exc


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


write_json_atomic = write_json


@contextmanager
def index_write_lock(path: Path):
    """Serialize manifest updates without depending on a removed workflow bundle."""
    path.parent.mkdir(parents=True, exist_ok=True)
    lock_path = path.with_name(path.name + ".lock")
    with lock_path.open("a+", encoding="utf-8") as handle:
        if os.name == "nt":
            handle.seek(0); handle.write("0"); handle.flush(); handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
        else:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            if os.name == "nt":
                handle.seek(0); msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def rel(repo: Path, path: Path) -> str:
    try:
        return str(path.relative_to(repo))
    except ValueError:
        return str(path)


def base_registry() -> dict[str, Any]:
    return {
        "schema_version": EVIDENCE_SCHEMA,
        "updated_at": now(),
        "managed_by": MANAGED_BY,
        "environments": [
            {"env_id": "local-dev", "env_type": "local-dev", "status": "discovered", "description": "developer workstation"},
            {"env_id": "local-test", "env_type": "local-test", "status": "registered", "description": "local test environment"},
            {"env_id": "integration-test", "env_type": "integration-test", "status": "placeholder", "description": "shared integration test environment; register before use"},
            {"env_id": "staging", "env_type": "staging", "status": "placeholder", "description": "staging/pre-production; register before use"},
            {"env_id": "production", "env_type": "production", "status": "placeholder", "description": "production; preflight only until registered and approved"},
        ],
    }


def ensure_registry(repo: Path) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    configure(repo)
    registry_path = repo / REGISTRY
    leases_path = repo / LEASES
    active_path = repo / ACTIVE
    registry = read_json(registry_path, None)
    if registry is not None and not isinstance(registry, dict):
        raise ValueError("invalid registry state")
    if registry is None:
        registry = base_registry()
        write_json(registry_path, registry)
    leases = read_json(leases_path, None)
    if leases is not None and not isinstance(leases, dict):
        raise ValueError("invalid leases state")
    if leases is None:
        leases = {"schema_version": EVIDENCE_SCHEMA, "updated_at": now(), "leases": []}
        write_json(leases_path, leases)
    active = read_json(active_path, None)
    if active is not None and not isinstance(active, dict):
        raise ValueError("invalid active state")
    if active is None:
        active = {"schema_version": EVIDENCE_SCHEMA, "updated_at": now(), "global_default": {"env_id": "local-dev", "env_type": "local-dev"}, "tasks": {}}
        write_json(active_path, active)
    return registry, leases, active


def get_env(registry: dict[str, Any], env_id: str) -> dict[str, Any] | None:
    for env in registry.get("environments", []):
        if env.get("env_id") == env_id:
            return env
    return None


def upsert_env(registry: dict[str, Any], env: dict[str, Any]) -> None:
    envs = registry.setdefault("environments", [])
    for i, item in enumerate(envs):
        if item.get("env_id") == env.get("env_id"):
            merged = {**item, **env, "updated_at": now()}
            envs[i] = merged
            registry["updated_at"] = now()
            return
    envs.append({**env, "created_at": now(), "updated_at": now()})
    registry["updated_at"] = now()


def run_cmd(cmd: list[str], repo: Path, timeout: int = 60, execute: bool = False) -> dict[str, Any]:
    if not execute:
        return {"command": " ".join(cmd), "exit_code": None, "stdout": "dry-run", "stderr": ""}
    try:
        proc = subprocess.run(cmd, cwd=str(repo), capture_output=True, text=True, timeout=timeout, check=False)
        return {"command": " ".join(cmd), "exit_code": proc.returncode, "stdout": "omitted", "stderr": "omitted" if proc.returncode else ""}
    except FileNotFoundError:
        return {"command": " ".join(cmd), "exit_code": None, "stdout": "", "stderr": "command_not_found"}
    except subprocess.TimeoutExpired:
        return {"command": " ".join(cmd), "exit_code": None, "stdout": "", "stderr": "timeout"}


def write_env_evidence(
    repo: Path,
    kind: str,
    env_id: str,
    payload: dict[str, Any],
    update_manifest: bool = False,
    stage: str | None = None,
    task_id: str | None = None,
    run_id: str | None = None,
    attempt: int | None = None,
) -> Path:
    configure(repo)
    token = evidence_token()
    evidence_id = f"environment-{env_id}-{kind}-{token}"
    out = repo / RUNTIME_ROOT / "evidence" / "environments" / f"{env_id}-{kind}-{token}.json"
    environment_payload = payload.get("environment")
    env_type = payload.get("env_type") or (environment_payload.get("env_type") if isinstance(environment_payload, dict) else None) or env_id
    data = {
        "schema_version": EVIDENCE_SCHEMA,
        "id": evidence_id,
        "kind": kind,
        "created_at": now(),
        "managed_by": MANAGED_BY,
        "env_id": env_id,
        "env_type": env_type,
        "host": socket.gethostname(),
        **payload,
    }
    identity = {
        key: value
        for key, value in {
            "task_id": task_id,
            "stage": stage,
            "run_id": run_id,
            "attempt": attempt,
        }.items()
        if value is not None
    }
    data.update(identity)
    data["payload_sha256"] = payload_sha256(data)
    write_json_atomic(out, data)
    if update_manifest:
        manifest_path = repo / MANIFEST
        record = {
            "id": evidence_id,
            "type": "environment",
            "kind": kind,
            "env_id": env_id,
            "env_type": env_type,
            "path": rel(repo, out),
            "sha256": hashlib.sha256(out.read_bytes()).hexdigest(),
            "payload_sha256": data["payload_sha256"],
            "status": "available" if data.get("ok", True) else "blocked",
            "created_at": data["created_at"],
        }
        record.update(identity)
        with index_write_lock(manifest_path):
            manifest = read_json(manifest_path, {})
            manifest.setdefault("schema_version", EVIDENCE_SCHEMA)
            manifest.setdefault("records", [])
            manifest["records"].append(record)
            manifest["updated_at"] = now()
            write_json_atomic(manifest_path, manifest)
    return out


def evidence_identity(args: argparse.Namespace) -> dict[str, Any]:
    """Extract optional execution identity from any subcommand."""
    return {
        "task_id": getattr(args, "task_id", None),
        "stage": getattr(args, "stage", None),
        "run_id": getattr(args, "run_id", None),
        "attempt": getattr(args, "attempt", None),
    }


def discover_local(repo: Path) -> dict[str, Any]:
    lifecycle_scripts = [path for path in LOCAL_LIFECYCLE_SCRIPTS if (repo / path).exists()]
    env_files = [p for p in [".env.local", ".env.test", ".env", ".env.example", "backend/.env.example", "frontend/.env.example"] if (repo / p).exists()]
    return {
        "runtime": "apple-container",
        "lifecycle_scripts": lifecycle_scripts,
        "lifecycle_commands": LOCAL_LIFECYCLE_COMMANDS,
        "env_files": env_files,
        "default_env_id": "local-test",
        "safe": len(lifecycle_scripts) == len(LOCAL_LIFECYCLE_SCRIPTS),
    }


def local_lifecycle_cmd(action: str) -> list[str]:
    try:
        return list(LOCAL_LIFECYCLE_COMMANDS[action])
    except KeyError as exc:
        raise ValueError(action) from exc


def health_check(url: str, repo: Path, execute: bool) -> dict[str, Any]:
    return run_cmd(["curl", "-sf", url], repo, timeout=15, execute=execute)


def expire_leases(leases: dict[str, Any]) -> None:
    now_dt = datetime.now(timezone.utc)
    changed = False
    for lease in leases.get("leases", []):
        if lease.get("status") != "active":
            continue
        exp = lease.get("expires_at")
        try:
            exp_dt = datetime.fromisoformat(str(exp).replace("Z", "+00:00"))
        except Exception:
            continue
        if exp_dt < now_dt:
            lease["status"] = "expired"
            lease["expired_at"] = now()
            changed = True
    if changed:
        leases["updated_at"] = now()


def has_active_lease(leases: dict[str, Any], env_id: str) -> bool:
    expire_leases(leases)
    return any(l.get("env_id") == env_id and l.get("status") == "active" for l in leases.get("leases", []))


def manifest_records(repo: Path) -> list[dict[str, Any]]:
    return read_json(repo / MANIFEST, {}).get("records", []) or []


def stage_evidence_present(repo: Path, stages: set[str], kinds: set[str] | None = None) -> bool:
    for rec in manifest_records(repo):
        if rec.get("stage") in stages and rec.get("status", "available") in {"available", "collected", "passed"}:
            if not kinds or rec.get("kind") in kinds or rec.get("type") in kinds:
                return True
    return False


def checkpoint_present(repo: Path, checkpoint_ref: str | None) -> bool:
    if not checkpoint_ref:
        return False
    if checkpoint_ref.startswith("checkpoint/"):
        return True
    path = repo / checkpoint_ref
    return path.exists()


def cmd_init_registry(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    return {"ok": True, "registry": rel(repo, repo / REGISTRY), "leases": rel(repo, repo / LEASES), "active_context": rel(repo, repo / ACTIVE), "environment_count": len(registry.get("environments", []))}


def cmd_list(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    expire_leases(leases)
    write_json(repo / LEASES, leases)
    return {"ok": True, "environments": registry.get("environments", []), "leases": leases.get("leases", []), "active_context": active}


def cmd_register(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    if args.env_type not in ENV_TYPES:
        raise SystemExit(f"invalid env_type: {args.env_type}")
    registry, leases, active = ensure_registry(repo)
    env = {
        "env_id": args.env_id,
        "env_type": args.env_type,
        "status": args.status,
        "base_url": args.base_url,
        "description": args.description,
        "secret_refs": args.secret_ref,
        "owner": args.owner,
    }
    if args.env_type == "production" and args.status not in {"registered", "available", "placeholder"}:
        env["status"] = "placeholder"
    upsert_env(registry, {k: v for k, v in env.items() if v not in (None, [], "")})
    write_json(repo / REGISTRY, registry)
    out = write_env_evidence(
        repo,
        "environment-registered",
        args.env_id,
        {"ok": True, "environment": env},
        args.update_manifest,
        **evidence_identity(args),
    )
    return {"ok": True, "env_id": args.env_id, "env_type": args.env_type, "evidence_path": rel(repo, out)}


def cmd_set_active(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    env = get_env(registry, args.env_id)
    if not env:
        return {"ok": False, "blocked_by": ["environment_not_registered"], "env_id": args.env_id}
    ctx = {"env_id": args.env_id, "env_type": env.get("env_type"), "set_at": now(), "task_id": args.task_id, "stage": args.stage}
    if args.task_id and args.stage:
        active.setdefault("tasks", {}).setdefault(args.task_id, {})[args.stage] = ctx
    else:
        active["global_default"] = ctx
    active["updated_at"] = now()
    write_json(repo / ACTIVE, active)
    out = write_env_evidence(
        repo,
        "active-context",
        args.env_id,
        {"ok": True, "context": ctx},
        args.update_manifest,
        **evidence_identity(args),
    )
    return {"ok": True, "context": ctx, "evidence_path": rel(repo, out)}


def cmd_lease_acquire(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    env = get_env(registry, args.env_id)
    blocked: list[str] = []
    if not env:
        blocked.append("environment_not_registered")
    env_type = env.get("env_type") if env else None
    if env_type == "production":
        blocked.append("production_does_not_support_lease")
    if env_type == "staging" and not (args.approval_ref or args.release_ref):
        blocked.append("staging_lease_requires_approval_or_release_ref")
    if env_type == "integration-test" and not (args.task_id and args.stage and args.owner):
        blocked.append("integration_test_lease_requires_task_stage_owner")
    expire_leases(leases)
    if has_active_lease(leases, args.env_id) and not args.force:
        blocked.append("active_lease_exists")
    if blocked:
        out = write_env_evidence(
            repo,
            "lease-blocked",
            args.env_id,
            {"ok": False, "blocked_by": blocked},
            args.update_manifest,
            **evidence_identity(args),
        )
        write_json(repo / LEASES, leases)
        return {"ok": False, "blocked_by": blocked, "evidence_path": rel(repo, out)}
    if args.ttl_minutes <= 0:
        return {"ok": False, "blocked_by": ["invalid_lease_ttl"]}
    exp = datetime.now(timezone.utc) + timedelta(minutes=args.ttl_minutes)
    lease = {
        "lease_id": f"lease-{args.env_id}-{evidence_token()}",
        "env_id": args.env_id,
        "env_type": env_type,
        "task_id": args.task_id,
        "stage": args.stage,
        "owner": args.owner,
        "status": "active",
        "created_at": now(),
        "expires_at": exp.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "approval_ref": args.approval_ref,
        "release_ref": args.release_ref,
    }
    leases.setdefault("leases", []).append(lease)
    leases["updated_at"] = now()
    write_json(repo / LEASES, leases)
    out = write_env_evidence(
        repo,
        "lease-acquired",
        args.env_id,
        {"ok": True, "lease": lease},
        args.update_manifest,
        **evidence_identity(args),
    )
    return {"ok": True, "lease": lease, "evidence_path": rel(repo, out)}


def cmd_lease_release(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    matched = []
    for lease in leases.get("leases", []):
        if lease.get("status") == "active" and (args.lease_id and lease.get("lease_id") == args.lease_id or args.env_id and lease.get("env_id") == args.env_id):
            lease["status"] = "released"
            lease["released_at"] = now()
            matched.append(lease)
    leases["updated_at"] = now()
    write_json(repo / LEASES, leases)
    out = write_env_evidence(
        repo,
        "lease-released",
        args.env_id or "unknown-env",
        {"ok": bool(matched), "released": matched},
        args.update_manifest,
        **evidence_identity(args),
    )
    return {"ok": bool(matched), "released": matched, "evidence_path": rel(repo, out)}


def cmd_local(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    env = get_env(registry, "local-test")
    blocked: list[str] = []
    if not env:
        blocked.append("local_test_not_registered")
    active_env = (active.get("global_default") or {}).get("env_type")
    if args.execute and active_env in {"staging", "production"}:
        blocked.append("active_context_is_remote_environment")
    if args.execute and blocked:
        out = write_env_evidence(
            repo,
            "local-test-blocked",
            "local-test",
            {"ok": False, "blocked_by": blocked, "action": args.action},
            args.update_manifest,
            **evidence_identity(args),
        )
        return {"ok": False, "blocked_by": blocked, "evidence_path": rel(repo, out)}
    disc = discover_local(repo)
    if args.execute and not disc["safe"]:
        blocked.append("apple_container_lifecycle_missing")
    payload: dict[str, Any] = {"ok": not blocked, "blocked_by": blocked, "action": args.action, "discovery": disc, "execute": args.execute}
    if args.action in {"detect", "plan"}:
        payload["recommended_actions"] = ["register local-test if missing", "run local --action up --execute only after confirming local-test", "record local runtime status before integration assertions"]
    else:
        command_action = args.action
        if args.action == "reset":
            payload["warning"] = "reset only stops the Apple Container middleware; destructive volume deletion requires project-specific approval"
            command_action = "down"
        payload["commands"] = [run_cmd(local_lifecycle_cmd(command_action), repo, timeout=180, execute=args.execute)]
        if args.action in {"up", "status"}:
            payload["health_checks"] = [health_check(url, repo, args.execute) for url in args.health_url]
    if args.execute:
        outcomes = payload.get("commands", []) + payload.get("health_checks", [])
        payload["ok"] = payload["ok"] and all(item.get("exit_code") == 0 for item in outcomes)
    out = write_env_evidence(
        repo,
        f"local-test-{args.action}",
        "local-test",
        payload,
        args.update_manifest,
        **evidence_identity(args),
    )
    payload["evidence_path"] = rel(repo, out)
    return payload


def cmd_deploy_preflight(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    registry, leases, active = ensure_registry(repo)
    env = get_env(registry, args.environment)
    blocked: list[str] = []
    if not env:
        blocked.append("environment_not_registered")
    else:
        if env.get("status") not in {"registered", "available"}:
            blocked.append("environment_not_available")
        if env.get("env_type") != args.environment:
            blocked.append("environment_type_mismatch")
    if args.environment == "staging" and not (args.approval_ref or args.release_ref):
        blocked.append("staging_preflight_requires_approval_or_release_ref")
    if args.environment == "production":
        if not args.approval_ref:
            blocked.append("production_approval_ref_missing")
        if not args.release_ref:
            blocked.append("release_ref_missing")
        if not checkpoint_present(repo, args.checkpoint_ref):
            blocked.append("checkpoint_ref_missing_or_not_found")
        if not (args.rollback_ref or args.rollback_plan):
            blocked.append("rollback_plan_or_ref_missing")
        gates = PROFILE.get("evidence_gates", [
            {"stages": ["test"], "kinds": ["test", "gate", "environment"], "blocked_by": "test_evidence_missing"},
            {"stages": ["release"], "kinds": ["deployment", "gate", "ci", "environment"], "blocked_by": "release_evidence_missing"},
        ])
        for gate in gates:
            if not stage_evidence_present(repo, set(gate["stages"]), set(gate.get("kinds", []))):
                blocked.append(gate["blocked_by"])
    result = {
        "schema_version": EVIDENCE_SCHEMA,
        "kind": "deployment-preflight",
        "created_at": now(),
        "environment": args.environment,
        "release_ref": args.release_ref,
        "approval_ref": args.approval_ref,
        "checkpoint_ref": args.checkpoint_ref,
        "rollback_ref": args.rollback_ref,
        "rollback_plan": args.rollback_plan,
        "blocked_by": blocked,
        "ok": not blocked,
        "direct_execution_allowed": False,
        "note": "This command records preflight only; authorized execution follows the deployment reference",
    }
    base = repo / RUNTIME_ROOT / "deployments" / args.environment / (args.release_ref or "unknown-release")
    out = base / "preflight.json"
    write_json(out, result)
    ev = write_env_evidence(
        repo,
        f"{args.environment}-deployment-preflight",
        args.environment,
        {**result, "output_path": rel(repo, out)},
        args.update_manifest,
        **evidence_identity(args),
    )
    result["output_path"] = rel(repo, out)
    result["evidence_path"] = rel(repo, ev)
    return result


def cmd_deployment_record(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    pf = cmd_deploy_preflight(args, repo)
    base = repo / RUNTIME_ROOT / "deployments" / args.environment / (args.release_ref or "unknown-release")
    record = {**pf, "kind": "deployment-record", "record_status": "blocked" if pf.get("blocked_by") else "preflight_passed_record_only"}
    out = base / "deployment-record.json"
    write_json(out, record)
    record["output_path"] = rel(repo, out)
    return record


def cmd_rollback_plan(args: argparse.Namespace, repo: Path) -> dict[str, Any]:
    base = repo / RUNTIME_ROOT / "deployments" / args.environment / (args.release_ref or "unknown-release")
    md = base / "rollback-plan.md"
    md.parent.mkdir(parents=True, exist_ok=True)
    md.write_text(
        f"# Rollback Plan\n\n- Environment: `{args.environment}`\n- Release ref: `{args.release_ref or 'TBD'}`\n- Rollback ref: `{args.rollback_ref or 'TBD'}`\n- Approval ref: `{args.approval_ref or 'TBD'}`\n- Checkpoint ref: `{args.checkpoint_ref or 'TBD'}`\n\nDeployment stays blocked until approval, checkpoint and rollback target are explicit.\n",
        encoding="utf-8",
    )
    ev = write_env_evidence(
        repo,
        f"{args.environment}-rollback-plan",
        args.environment,
        {"ok": True, "rollback_plan_path": rel(repo, md), "release_ref": args.release_ref},
        args.update_manifest,
        **evidence_identity(args),
    )
    return {"ok": True, "rollback_plan_path": rel(repo, md), "evidence_path": rel(repo, ev)}


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="Independent environment manager for local and remote project environments")
    ap.add_argument("--repo-root", default=".")
    ap.add_argument("--update-manifest", action="store_true")
    ap.add_argument("--task-id")
    ap.add_argument("--stage")
    ap.add_argument("--run-id")
    ap.add_argument("--attempt", type=int)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def add_common(sp: argparse.ArgumentParser) -> argparse.ArgumentParser:
        sp.add_argument("--update-manifest", action="store_true", default=argparse.SUPPRESS)
        sp.add_argument("--task-id", default=argparse.SUPPRESS)
        sp.add_argument("--stage", default=argparse.SUPPRESS)
        sp.add_argument("--run-id", default=argparse.SUPPRESS)
        sp.add_argument("--attempt", type=int, default=argparse.SUPPRESS)
        return sp

    add_common(sub.add_parser("init-registry"))
    add_common(sub.add_parser("list"))

    p = add_common(sub.add_parser("register"))
    p.add_argument("--env-id", required=True)
    p.add_argument("--env-type", choices=sorted(ENV_TYPES), required=True)
    p.add_argument("--status", default="registered")
    p.add_argument("--base-url")
    p.add_argument("--description")
    p.add_argument("--secret-ref", action="append", default=[])
    p.add_argument("--owner")

    p = add_common(sub.add_parser("set-active"))
    p.add_argument("--env-id", required=True)

    p = add_common(sub.add_parser("lease-acquire"))
    p.add_argument("--env-id", required=True)
    p.add_argument("--owner")
    p.add_argument("--ttl-minutes", type=int, default=120)
    p.add_argument("--approval-ref")
    p.add_argument("--release-ref")
    p.add_argument("--force", action="store_true")

    p = add_common(sub.add_parser("lease-release"))
    p.add_argument("--lease-id")
    p.add_argument("--env-id")

    p = add_common(sub.add_parser("local"))
    p.add_argument("--action", choices=["detect", "plan", "up", "status", "down", "reset"], required=True)
    p.add_argument("--health-url", action="append", default=[])
    p.add_argument("--execute", action="store_true")

    for name in ("deploy-preflight", "deployment-record", "rollback-plan"):
        p = add_common(sub.add_parser(name))
        p.add_argument("--environment", choices=["staging", "production"], default="production")
        p.add_argument("--release-ref")
        p.add_argument("--approval-ref")
        p.add_argument("--checkpoint-ref")
        p.add_argument("--rollback-ref")
        p.add_argument("--rollback-plan")
    return ap


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    repo = Path(args.repo_root).resolve()
    configure(repo)
    if args.cmd == "init-registry":
        result = cmd_init_registry(args, repo)
    elif args.cmd == "list":
        result = cmd_list(args, repo)
    elif args.cmd == "register":
        result = cmd_register(args, repo)
    elif args.cmd == "set-active":
        result = cmd_set_active(args, repo)
    elif args.cmd == "lease-acquire":
        result = cmd_lease_acquire(args, repo)
    elif args.cmd == "lease-release":
        result = cmd_lease_release(args, repo)
    elif args.cmd == "local":
        result = cmd_local(args, repo)
    elif args.cmd == "deploy-preflight":
        result = cmd_deploy_preflight(args, repo)
    elif args.cmd == "deployment-record":
        result = cmd_deployment_record(args, repo)
    elif args.cmd == "rollback-plan":
        result = cmd_rollback_plan(args, repo)
    else:
        parser.error(f"unsupported command: {args.cmd}")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result.get("ok", True) else 2


if __name__ == "__main__":
    raise SystemExit(main())

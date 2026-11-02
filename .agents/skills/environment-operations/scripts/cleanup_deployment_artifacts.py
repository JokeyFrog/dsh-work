#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path


def size(path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    return sum(item.stat().st_size for item in path.rglob("*") if item.is_file() and not item.is_symlink())


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--artifact-root", action="append", required=True)
    parser.add_argument("--current-release", required=True)
    parser.add_argument("--rollback-release")
    parser.add_argument("--preserve-release-ref", action="append", default=[])
    parser.add_argument("--report-path", required=True)
    parser.add_argument("--execute", action="store_true", help="Apply an explicitly approved cleanup plan")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=7)
    preserved = {args.current_release, *args.preserve_release_ref}
    if args.rollback_release:
        preserved.add(args.rollback_release)

    candidates: list[str] = []
    deleted: list[str] = []
    skipped: list[dict[str, str]] = []
    bytes_deleted = 0
    for root_value in args.artifact_root:
        requested = Path(root_value).absolute()
        root = requested.resolve()
        if requested != root or len(root.parts) < 4 or not root.is_dir():
            skipped.append({"path": str(root), "reason": "missing_or_unsafe_root"})
            continue
        for candidate in root.iterdir():
            if candidate.is_symlink():
                skipped.append({"path": str(candidate), "reason": "symlink"})
                continue
            if any(ref and ref in candidate.name for ref in preserved):
                skipped.append({"path": str(candidate), "reason": "preserved_release"})
                continue
            modified = datetime.fromtimestamp(candidate.stat().st_mtime, timezone.utc)
            if modified >= cutoff:
                skipped.append({"path": str(candidate), "reason": "newer_than_retention"})
                continue
            candidate_size = size(candidate)
            candidates.append(str(candidate))
            if not args.execute:
                continue
            if candidate.is_dir():
                shutil.rmtree(candidate)
            else:
                candidate.unlink()
            bytes_deleted += candidate_size
            deleted.append(str(candidate))

    report = {
        "schema_version": "deployment-cleanup.v2",
        "generated_at": now.isoformat(),
        "retention_days": 7,
        "cleanup_cutoff": cutoff.isoformat(),
        "preserved_release_refs": sorted(preserved),
        "dry_run": not args.execute,
        "candidate_paths": candidates,
        "deleted_paths": deleted,
        "skipped_paths": skipped,
        "bytes_deleted": bytes_deleted,
        "secret_values_recorded": False,
    }
    target = Path(args.report_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

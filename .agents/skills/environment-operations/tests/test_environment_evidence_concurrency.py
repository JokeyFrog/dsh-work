#!/usr/bin/env python3
"""Environment evidence writes must be immutable and index transactions lossless."""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[4]
SCRIPT = (
    REPO_ROOT
    / ".agents"
    / "skills"
    / "environment-operations"
    / "scripts"
    / "environment_ops.py"
)
WRITER_COUNT = 40


WORKER = r"""
import importlib.util
import sys
import time
from pathlib import Path

script_arg, repo_arg, ready_arg, start_arg, writer_arg = sys.argv[1:]
spec = importlib.util.spec_from_file_location("environment_ops_worker", script_arg)
if spec is None or spec.loader is None:
    raise RuntimeError(f"cannot load {script_arg}")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
ready = Path(ready_arg)
start = Path(start_arg)
ready.touch()
deadline = time.monotonic() + 15
while not start.exists():
    if time.monotonic() >= deadline:
        raise TimeoutError("writer start barrier was not released")
    time.sleep(0.005)
writer = int(writer_arg)
module.write_env_evidence(
    Path(repo_arg),
    "local-test-status",
    "local-test",
    {"ok": True, "writer": writer},
    update_manifest=True,
    task_id=f"T-{writer:02d}",
    stage="test",
    run_id=f"run-{writer:02d}",
    attempt=2,
)
"""


def python_env() -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def semantic_digest(payload: dict) -> str:
    source = dict(payload)
    source.pop("payload_sha256", None)
    encoded = json.dumps(
        source,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


class EnvironmentEvidenceConcurrencyTests(unittest.TestCase):
    def test_parallel_writers_preserve_all_records_and_payloads(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ready_dir = root / "ready"
            ready_dir.mkdir()
            start = root / "start"
            processes: list[subprocess.Popen[str]] = []
            for writer in range(WRITER_COUNT):
                process = subprocess.Popen(
                    [
                        sys.executable,
                        "-c",
                        WORKER,
                        str(SCRIPT),
                        str(root),
                        str(ready_dir / str(writer)),
                        str(start),
                        str(writer),
                    ],
                    cwd=REPO_ROOT,
                    env=python_env(),
                    text=True,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                )
                processes.append(process)

            deadline = time.monotonic() + 15
            while len(list(ready_dir.iterdir())) < WRITER_COUNT:
                if time.monotonic() >= deadline:
                    self.fail("not all environment evidence writers reached the barrier")
                time.sleep(0.01)
            start.touch()

            failures: list[str] = []
            for process in processes:
                stdout, stderr = process.communicate(timeout=30)
                if process.returncode != 0:
                    failures.append(f"rc={process.returncode}\n{stdout}\n{stderr}")
            self.assertEqual(failures, [])

            index_path = root / ".runtime" / "environment-operations" / "evidence" / "index.json"
            index = json.loads(index_path.read_text(encoding="utf-8"))
            records = index["records"]
            self.assertEqual(len(records), WRITER_COUNT)
            self.assertEqual(len({record["id"] for record in records}), WRITER_COUNT)
            self.assertEqual(len({record["path"] for record in records}), WRITER_COUNT)

            seen_writers: set[int] = set()
            for record in records:
                evidence_path = root / record["path"]
                payload = json.loads(evidence_path.read_text(encoding="utf-8"))
                seen_writers.add(payload["writer"])
                self.assertEqual(record["id"], payload["id"])
                self.assertEqual(record["task_id"], payload["task_id"])
                self.assertEqual(record["stage"], payload["stage"])
                self.assertEqual(record["run_id"], payload["run_id"])
                self.assertEqual(record["attempt"], payload["attempt"])
                self.assertEqual(
                    record["sha256"],
                    hashlib.sha256(evidence_path.read_bytes()).hexdigest(),
                )
                self.assertEqual(payload["payload_sha256"], semantic_digest(payload))
            self.assertEqual(seen_writers, set(range(WRITER_COUNT)))

    def test_cli_propagates_execution_identity_when_supplied(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            process = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--repo-root",
                    str(root),
                    "local",
                    "--action",
                    "detect",
                    "--update-manifest",
                    "--task-id",
                    "T-CLI",
                    "--stage",
                    "test",
                    "--run-id",
                    "run-cli",
                    "--attempt",
                    "1",
                ],
                cwd=REPO_ROOT,
                env=python_env(),
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(process.returncode, 0, process.stdout + process.stderr)
            result = json.loads(process.stdout)
            evidence_path = root / result["evidence_path"]
            payload = json.loads(evidence_path.read_text(encoding="utf-8"))
            self.assertEqual(
                (payload["task_id"], payload["stage"], payload["run_id"], payload["attempt"]),
                ("T-CLI", "test", "run-cli", 1),
            )
            index = json.loads(
                (root / ".runtime" / "environment-operations" / "evidence" / "index.json").read_text(encoding="utf-8")
            )
            self.assertEqual(index["records"][0]["run_id"], "run-cli")
            self.assertEqual(index["records"][0]["attempt"], 1)

    def test_global_diagnostic_omits_execution_identity(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            process = subprocess.run(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--repo-root",
                    str(root),
                    "local",
                    "--action",
                    "detect",
                ],
                cwd=REPO_ROOT,
                env=python_env(),
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertEqual(process.returncode, 0, process.stdout + process.stderr)
            result = json.loads(process.stdout)
            payload = json.loads((root / result["evidence_path"]).read_text(encoding="utf-8"))
            for field in ("task_id", "stage", "run_id", "attempt"):
                self.assertNotIn(field, payload)
            self.assertIn("payload_sha256", payload)
            self.assertFalse((root / ".runtime" / "environment-operations" / "evidence" / "index.json").exists())


if __name__ == "__main__":
    unittest.main()

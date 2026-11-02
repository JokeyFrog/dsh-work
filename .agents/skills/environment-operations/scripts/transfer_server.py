#!/usr/bin/env python3
"""Expose a single transfer tool over MCP stdio; stdout belongs to the protocol."""
from __future__ import annotations

import argparse
from functools import partial
from pathlib import Path

import anyio
from anyio import from_thread, to_thread
from mcp.server.fastmcp import Context, FastMCP
from mcp.types import ToolAnnotations
from artifact_transfer import TransferError, execute

server = FastMCP("environment-transfer")
repository = Path.cwd()
transfer_lock = anyio.Lock()


@server.tool(annotations=ToolAnnotations(
    title="Plan or upload a verified deployment artifact",
    readOnlyHint=False, destructiveHint=True, idempotentHint=True, openWorldHint=True,
))
async def deployment_transfer(
    action: str, target_id: str, source_path: str, release_ref: str,
    ctx: Context, approval_ref: str = "", bandwidth_limit_kbps: int | None = None,
    chunk_bytes: int | None = None, retries: int = 2,
) -> dict:
    """Plan without network access, or upload using a matching unexpired approval.

    Rate is decimal Kbit/s. Upload, resume validation and checksum read-back share
    one budget. Only a verified result permits the deployment's next phase.
    Credentials and target addresses come from the operator-managed registry.
    """
    async with transfer_lock:
        def progress(done: int, total: int) -> None:
            from_thread.run(ctx.report_progress, float(done), float(total))
        try:
            return await to_thread.run_sync(partial(
                execute, repository, action=action, target_id=target_id,
                source_path=source_path, release_ref=release_ref,
                approval_ref=approval_ref, bandwidth_limit_kbps=bandwidth_limit_kbps,
                chunk_bytes=chunk_bytes, retries=retries, progress=progress,
            ))
        except TransferError as exc:
            return {"status": "blocked", "error_code": str(exc), "secret_values_recorded": False}
        except Exception:
            # Never surface provider exceptions: they may include credential or connection data.
            return {"status": "failed", "error_code": "local_configuration_or_io_error",
                    "secret_values_recorded": False}


def main() -> None:
    global repository
    parser = argparse.ArgumentParser(description="Start the deployment transfer MCP server")
    parser.add_argument("--repo-root", default=".")
    args = parser.parse_args()
    repository = Path(args.repo_root).resolve()
    server.run(transport="stdio")


if __name__ == "__main__":
    main()

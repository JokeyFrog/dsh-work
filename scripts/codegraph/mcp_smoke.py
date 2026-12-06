#!/usr/bin/env python3
"""Exercise both real stdio MCP servers after bootstrap; writes a bounded audit report."""
from __future__ import annotations
import asyncio
import json
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


async def check(command: list[str], tool: str, arguments: dict, expected: str) -> dict:
    env = {**os.environ, "CODEGRAPH_TELEMETRY": "0", "DO_NOT_TRACK": "1"}
    process = await asyncio.create_subprocess_exec(
        *command, cwd=ROOT, env=env, stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    assert process.stdin and process.stdout
    async def exchange(request: dict) -> dict:
        process.stdin.write((json.dumps(request) + "\n").encode())
        await process.stdin.drain()
        while True:
            line = await asyncio.wait_for(process.stdout.readline(), timeout=90)
            if not line:
                raise RuntimeError("MCP server closed before response")
            response = json.loads(line)
            if response.get("id") == request["id"]:
                assert "error" not in response, response
                return response["result"]
    try:
        init = await exchange({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2024-11-05", "capabilities": {},
            "clientInfo": {"name": "amr-test-work-smoke", "version": "1.0.0"},
        }})
        process.stdin.write(b'{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
        await process.stdin.drain()
        listing = await exchange({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        assert tool in {entry["name"] for entry in listing["tools"]}, tool
        result = await exchange({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": tool, "arguments": arguments}})
        assert not result.get("isError"), result
        assert expected in json.dumps(result, ensure_ascii=False), "Expected source/citation absent"
        return {"status": "PASS", "server": init["serverInfo"], "tool": tool, "expected_text_found": expected}
    finally:
        if process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), timeout=10)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()


async def main() -> None:
    node_bin = shutil.which("node") or "node"
    result = [
        await check([node_bin, "scripts/codegraph/start-codegraph.mjs", "serve", "--mcp", "--path", str(ROOT), "--no-watch"], "codegraph_explore", {"query": "matchingPolicy", "maxFiles": 2}, "matchingPolicy"),
        await check([node_bin, "scripts/codegraph/knowledge.mjs", "serve"], "codegraph_knowledge_search", {"query": "GitLab", "limit": 2}, "citation"),
    ]
    output = ROOT / ".runtime/codegraph/mcp-smoke.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({"status": "PASS", "checks": result}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(output.read_text(encoding="utf-8"))


if __name__ == "__main__":
    asyncio.run(main())
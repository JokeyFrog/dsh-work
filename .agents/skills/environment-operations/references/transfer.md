# Transfer

## Entry and configuration

Expose `scripts/transfer_server.py` as a project-scoped MCP stdio server. Install the
pinned `requirements.txt` into its environment. The only tool is `deployment_transfer`;
there is no upload CLI and no external transfer process. The transport is in-process
SSH/SFTP, with mandatory pre-provisioned known-host verification.

The repository profile may contain:

```json
{
  "transfer": {
    "bandwidth_limit_kbps": 8000,
    "chunk_bytes": 4194304,
    "targets_file": ".runtime/environment-operations/targets.json",
    "approvals_file": ".runtime/environment-operations/approvals.json",
    "state_root": ".runtime/environment-operations/transfers",
    "artifact_roots": [".runtime/deployments"]
  }
}
```

Rate precedence: explicit tool argument, profile, bundled default. Rate is a positive
integer in **decimal Kbit/s**; 8000 means 1,000,000 payload bytes/s, not 8000 KB/s.
The optional project `max_bandwidth_limit_kbps` imposes a ceiling; the tool itself does
not hard-code the previous default as a maximum. Chunks default to 4 MiB and may be
configured up to 64 MiB. Payload blocks are at most 32 KiB. Verification reads and
retries share the same paced budget, so wall-clock completion includes extra read-back
passes. SSH overhead is outside the payload budget. Calls in one server are serialized;
separate server processes have independent limits and must be coordinated by operators.

Operator-managed target file, outside version control:

```json
{"targets":{"test-target":{
  "host":"<approved-host>", "port":22, "user":"<approved-user>",
  "known_hosts_file":"<absolute-known-hosts-file>",
  "key_file":"<absolute-private-key-file>",
  "remote_root":"<absolute-approved-deployment-root>"
}}}
```

Use an SSH agent, a key-file reference or `password_env`/`passphrase_env` references;
raw credentials are rejected. Provision and verify the host key outside the transfer
session. Resolve any required namespace inside `remote_root` in the project contract.

## Run

1. Call `deployment_transfer(action="plan", target_id=..., source_path=...,
   release_ref=...)`. The plan hashes the source and resolves its identity without
   opening a network connection or writing state. Only allowlisted repository artifacts
   are accepted. Preserve the returned `transfer_id`.
2. Obtain explicit current-user approval through the trusted operator/controller. That
   authority provisions an ignored approval record; the agent must not self-approve:

   ```json
   {"approvals":{"approval-ref":{
     "approved":true, "transfer_id":"<planned-transfer-id>",
     "max_bandwidth_limit_kbps":8000, "expires_at":"<future-UTC-ISO8601>"
   }}}
   ```

   Approval is bound to target, host, user, port, destination, release, full source hash
   and chunk size through the transfer ID. Expired, mismatched or over-rate approvals
   block upload. This local registry trusts its operator and filesystem permissions;
   it is not a substitute for external release approval or a cryptographic identity.
3. Call the same tool with `action="upload"` and `approval_ref`, retaining plan inputs.
   The tool creates its directories, checkpoints each verified chunk, verifies the
   entire remote file, then renames the partial file into its immutable destination.
   An existing destination is reused only after its whole-file checksum matches.
4. Proceed only when `status="verified"` and source/remote hashes match. Use the returned
   `evidence_ref`. Artifact import and rollout remain separate authorized phases.

A positive custom `bandwidth_limit_kbps` can lower or raise the rate within approval and
project ceilings. Request a new approval when planned identity or permitted rate changes.

## Failure and recovery

Each chunk has a SHA-256 check and bounded retries. Repeating the same request re-hashes
remote chunks and skips only verified ones; corrupt/incomplete chunks are rewritten.
Interrupted uploads remain partial and never become deployable final files. Transport
failure returns a safe error code and preserves the checkpoint. A lost connection may
leave a remote lock: inspect active writers and remove only that stale lock through an
approved remote operation before retrying. The tool does not break locks or reconnect
silently. Keep the MCP client's call timeout appropriate for artifact size and rate;
chunk progress is reported, and final whole-file verification can be quiet for a while.

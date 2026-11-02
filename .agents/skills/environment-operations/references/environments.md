# Environments

Use `scripts/environment_ops.py --help` for the current interface. Pass `--repo-root`
before the subcommand. The script has no remote deployment executor.

1. Initialize/read the registry; register the target before selecting it. Keep secret
   reference names only. A discovered or placeholder entry is not deployment-ready.
2. Bind shared-test leases to task, stage, owner and a positive expiry. Resolve active
   lease conflicts explicitly. Staging leases require approval or release identity;
   production uses release approval rather than leases.
3. For local lifecycle, detect and plan first. Only `local-test` is executable. Confirm
   the project Apple Container lifecycle entrypoints address the local test environment,
   use test credentials, and pass `--execute` only for the approved action. Reset stops
   the middleware; destructive volume removal needs separate authorization.
4. For release preparation, resolve approval, checkpoint, rollback target and all
   profile-defined evidence gates. Preflight and deployment-record commands prepare
   evidence; their success is not permission or proof of remote deployment.
5. Write immutable evidence and its digest. Concurrent evidence index writers are
   serialized. Keep failed commands/health checks failed and dry runs distinct from
   observed results. Resolve corrupt state before proceeding; never replace it silently.

Example, without execution:

```bash
python <skill>/scripts/environment_ops.py --repo-root . init-registry
python <skill>/scripts/environment_ops.py --repo-root . local --action plan
```

Use a single operator for registry/context/lease changes; concurrent mutation of those
files is not an inter-process environment lease service. The evidence index supports
concurrent writers independently.

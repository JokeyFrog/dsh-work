---
name: environment-operations
description: Operate environment registration, leases and local lifecycle; prepare or execute component-complete upgrades, artifact transfers, rollback and bounded cleanup.
---

# Environment operations

## Resolve

1. Read `.environment-operations.json` from the target repository, then its documents
   for the requested branch. For onboarding or a missing profile, read
   [project contract](references/project-contract.md). Remote mutation stays blocked
   until the target, release, approval scope and rollback boundary are explicit.
2. Select one branch below. Read its reference before acting. Resolve facts from the
   repository and current environment; keep project-specific facts outside this skill.
3. Produce a plan with inputs, permitted effects, completion checks and evidence paths.
   For a release, account for every deployed component and hook image as update, retain
   with evidence, or disabled in observed configuration. Unresolved components block release.

## Act

| Request | Read | Completion |
|---|---|---|
| Register, select, lease or operate a local environment | [Environments](references/environments.md) | Registered identity, isolated lifecycle and redacted evidence agree. |
| Upgrade, verify, roll back or clean deployment artifacts | [Deployment](references/deployment.md) | Planned components match built artifacts and observed runtime; business checks pass. |
| Transfer a release file | [Transfer](references/transfer.md) | `deployment_transfer` returns `verified` and matching artifact hashes. |

Remote file bytes go through `deployment_transfer` only. If that MCP tool is absent,
configure the bundled server or report blocked; a shell transfer is not a fallback.
Local builds and explicitly authorized remote operational commands remain separate
from file transfer. Registration, a passed preflight and a tool annotation do not grant
remote-write authority.

## Close

Record the environment, release, source revision, approval reference, phase outcomes,
checksum/evidence references and any rollback or cleanup result under ignored runtime
storage. Report `passed`, `failed`, `blocked` or `partial`; identify unexecuted checks.
Deployment passes only after its project-defined acceptance checks pass, not merely
because upload, import or readiness succeeded. Store credential references, never values.

When this skill changes, run its tests and check that it remains usable in an unrelated
repository. Migrate project facts through the external contract, preserving provenance.

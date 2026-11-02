# Project contract

The repository owns its facts; this skill owns the process. Discover the repository
profile at `.environment-operations.json`. Document paths are relative to the repository.

```json
{
  "schema_version": 1,
  "documents": {
    "environment": "docs/environments/environment-policy.md",
    "deployment": "docs/environments/release-policy.md",
    "runbook": "docs/environments/release-runbook.md",
    "components": "docs/environments/release-components.json",
    "capability": "docs/environments/capability.json"
  },
  "state_root": ".runtime/environment-operations",
  "evidence_schema_version": "environment-evidence.v1",
  "managed_by": "environment-operations",
  "evidence_gates": [
    {"stages": ["test"], "kinds": ["test"], "blocked_by": "test_evidence_missing"},
    {"stages": ["release"], "kinds": ["deployment"], "blocked_by": "release_evidence_missing"}
  ]
}
```

For registration/local lifecycle, load `documents.environment`. For deployment, load
`documents.deployment`, `documents.runbook` and the capability authority policy. For
transfer, also load the profile's `transfer` settings described in [Transfer](transfer.md).
Missing required documents block the corresponding action, not unrelated read-only work.

`documents.components` is an optional project-owned topology, read for every release when
present. It identifies independent artifacts, shared build inputs, runtime fingerprint
locations and hook dependencies. Otherwise the deployment documents must supply that
inventory. Reconcile either source with the current rendered and observed workloads.

The deployment documents must resolve: target identity and environment type; authorization
scope; namespace/release identity where applicable; immutable artifacts and source revision;
platform/loader; preserved configuration and persistent data; prerequisite checks; external
health and business acceptance; component retention criteria and artifact-to-runtime checks;
rollback target; bounded cleanup roots and evidence storage.
Hostnames, service names, business gates, model/provider rules and implementation commands
belong there, not in the skill. Keep one authoritative home for each fact.

For migration, inventory every source file and record its source revision and hash. Move
live facts to the appropriate project document or configuration; retain exact originals
as explicitly historical, non-executable evidence outside the skill. Record every intentional
policy override. Verify coverage and hashes before deleting old skill entries. Preserve
existing runtime paths and evidence producer/schema identities through profile overrides
when consumers still depend on them; do not move untracked state without an audited plan.

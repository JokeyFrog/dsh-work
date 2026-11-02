# Deployment

Execute only the steps within the current user's explicit authorization. Read the
project's release policy and runbook before remote access.

1. **Inventory.** Load the project's component topology from its deployment documents
   and optional `documents.components`. Reconcile it with actual workloads, hook images,
   build inputs and effective configuration. Record each component's current and desired
   artifact, source provenance and update/retain/disabled decision. Retention requires
   evidence that deployed inputs match the selected source and affected compatibility
   checks pass; unknown provenance requires a rebuild or an explicit unresolved blocker.
   Complete when every observed component and every changed shared input has an owner.
2. **Preflight.** Bind that inventory to target identity, architecture, persistent paths,
   approved effects and the previous release's rollback artifacts. Preserve effective
   configuration except the approved overrides. Block incomplete inventory or prerequisites.
3. **Package.** Build every selected component for the target platform; verify built
   runtime contents against its source inputs and dependency locks. Bind immutable image
   identities and checksums to the inventory, including retained artifacts. Run the project's
   version gates, then generate the inner manifest, safe archive and outer checksum with
   `scripts/offline_package_checksums.py`. Complete only when all selected artifacts exist.
4. **Transfer.** Follow [Transfer](transfer.md) for every file, including checksums,
   charts, scripts and images. End only on `status=verified`; upload completion alone
   does not authorize deployment.
5. **Apply.** Verify outer checksum, archive entries and inner manifest remotely before
   import. Run configuration/secret prerequisites before migrations or workload changes.
   Compare rendered workload images with the complete inventory before mutation.
   Apply the approved release and record its actual revision.
6. **Accept.** Compare each live image identity and project-defined runtime fingerprint
   with the verified artifact, including retained components; collect hook and rollout
   results. Then run external health and affected business checks under their authorization.
   A healthy old component or a new release label is not source-version evidence.
   Missing checks remain partial/blocked, never passed.
7. **Recover.** If acceptance fails after mutation, collect diagnostics and execute the
   approved safe rollback. Verify the restored release. Escalate data/schema changes
   that make automatic rollback unsafe.
8. **Close.** Record inventory, artifact verification and runtime verification separately.
   For cleanup, list only direct children older
   than seven days under explicit deployment roots, preserving current/rollback releases
   and explicit preserves. Use the cleanup script's dry run before an approved `--execute`.
   Runtime-image cleanup additionally preserves every image used by current workloads.

Archive/manifests reject traversal, host paths, links, device files and metadata debris.
Evidence records secret key names and pass/fail only. Full effective values must stay in
approved ignored storage and exclude raw credentials; secret-reference configuration is
the permitted package input. Global image pruning and parent-root deletion are outside
this workflow.

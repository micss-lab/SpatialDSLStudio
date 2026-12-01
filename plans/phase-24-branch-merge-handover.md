# Phase 24 Branch Merge Handover

Phase 24 lets project owners and DSL designers save a clean three-way merge to
the target branch. The result is an immutable checkpoint with two parents.
The existing guided restore workflow loads that checkpoint into the shared
workspace.

## Using the merge workflow

1. Open **Project History → Branches → Preview merge**. Select the source and
   target branches and preview their common base. Use the suggested checkpoint
   and preview again if Studio finds a newer common ancestor.
2. Review the artifact and project setting changes. A clean report offers
   **Save merge checkpoint**. Competing edits, missing recorded dependencies,
   duplicate storage keys, and ambiguous ancestry block saving.
3. Open **View head** on the target branch to inspect the result. Owners can use
   **Review restore** to load it into the workspace. Studio refuses further saves
   to the target branch until the workspace includes the merged head.

## Implementation and operational checks

- The preview verifies immutable manifests and returns the hash of the composed
  graph. The write endpoint checks both current heads and recomputes that hash.
  The checkpoint, two parent links, and target head update commit together in a
  serializable transaction. [Checkpoint service](../backend/src/services/lifecycle/project-checkpoint.service.ts) · [Branch service](../backend/src/services/lifecycle/project-checkpoint-branch.service.ts)
- The ancestry migration records the known start-to-head links for legacy
  branches. Each later checkpoint that captures the workspace records the
  checkpoint the workspace was last restored from or saved as. A branch save
  requires the branch head among those recorded ancestors, so a save cannot
  drop a merge the workspace never loaded. Legacy intermediate
  checkpoints may have incomplete ancestry, so a merge requires enough
  recorded history to establish one common base. [Ancestry migration](../backend/prisma/migrations/20261130000000_add_checkpoint_parents/migration.sql)
- Merge checks cover the stored artifact graph, recorded dependencies,
  and storage uniqueness. Model-level validation remains part of the existing
  validation and pipeline workflow. [Lifecycle guide](../docs/user-guide/project-lifecycle.md)
- CI runs PostgreSQL integration tests for checksum confirmation, stale head
  rejection, parent history, and restore of the resulting checkpoint. The
  Project History suite covers the save action in the browser workflow.
  [PostgreSQL tests](../backend/src/__tests__/services/checkpoint-restore.postgres.test.ts) · [Project History tests](../frontend/src/__tests__/components/ProjectHistoryPage.test.tsx)
- The production workflow runs migrations. Verify the deployment and
  `/api/health` after merging. [Deployment workflow](../.github/workflows/deploy.yml)

## Phase 25 conflict resolution

Implemented in [Phase 25](phase-25-merge-conflict-resolution.md).

Extend the existing planner so users can choose the source or target version
for each conflicting artifact or project setting. Preview the resolved graph
and validate its dependencies and storage constraints. Bind the reviewed
choices to the resulting hash and both branch heads. Reuse the Phase 24
transaction and parent tracking when saving. Cover removal versus edit and
unresolved dependency cases in PostgreSQL and the browser tests.

# Phase 21 · Checkpoint forks

**Status** Implemented.

From Project History, an owner can create a project from a saved checkpoint.
The fork starts with its own baseline checkpoint and owner membership.

- [x] Verify the selected checkpoint and its hash.
- [x] Copy all nine graph artifact kinds, assign fresh artifact IDs, and update
  structured project-local references. Preserve embedded model element and
  metaclass IDs.
- [x] Commit the new project, artifacts, membership, and baseline together.
- [x] Open the baseline in Project History.

PostgreSQL tests exercise a fork of every artifact kind, including stored
files, and verify that a failed fork rolls back. Route and browser tests cover
owner access and navigation into the new project.

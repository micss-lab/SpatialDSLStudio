# Phase 22 · Named checkpoint branches

**Status** Implemented.

Project History tracks named checkpoint branches within a project. The base
records the starting point and the head tracks the latest branch save. Each
save captures the shared workspace, advances the head, and retains the prior
checkpoints in history.

- [x] Scope branch names and checkpoint references to their project.
- [x] Save the new checkpoint and branch head in one transaction. Reject
  stale saves using the branch revision.
- [x] Link each head to checkpoint history and compare it with its base.
- [x] Give project readers access to branch comparisons. Use the existing
  checkpoint creation and restore capabilities for writes.

PostgreSQL checks cover concurrent saves and attempts to link across projects.
Route and frontend tests cover permissions, navigation, and comparison.

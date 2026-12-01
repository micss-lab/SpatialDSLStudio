# Phase 25 · Merge conflict resolution

**Status** Implemented.

Users choose the source or target version of each competing edit in a branch
merge preview, preview the combined result again, and save it to the target
branch. Scope comes from the
[Phase 24 handover](phase-24-branch-merge-handover.md#phase-25-conflict-resolution).

- [x] Offer **Keep source** and **Keep target** for each conflicting artifact,
  including a removal on one branch and an edit on the other, and for each
  conflicting project name or description.
- [x] Preview the combined result with the chosen versions. Each applied choice
  is reported on its change, and a choice that repeats or does not name a
  conflict is rejected.
- [x] Check the combined result for missing recorded dependencies and duplicate
  storage keys. Dependencies are recomputed for the combined artifacts, so a
  kept version that points at an artifact from the other branch records it
  and the saved checkpoint restores exactly.
- [x] Bind the save to the reviewed choices, the previewed content hash, and
  both branch heads. Different choices or a moved head return `409`.
- [x] Save through the Phase 24 transaction with both heads as parents. The
  checkpoint message records how many conflicts kept each side.
- [x] Cover removal versus edit and a dependency left missing by a choice in
  the PostgreSQL and Project History browser tests.

Conflicts resolve per artifact. Combining edits inside one artifact, for
example two changes to the same model's elements, remains open.

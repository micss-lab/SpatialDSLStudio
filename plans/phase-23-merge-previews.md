# Phase 23 · Three-way merge previews

**Status** Implemented.

Project members can compare two branch heads against a common saved checkpoint.
The report identifies which artifacts each branch edited, identical edits,
competing edits, project setting changes, and missing recorded dependencies.
Each input links to the checkpoint used in the report.

- [x] Read and verify the hashes of the three project-scoped checkpoints.
- [x] Require a base from at or before both heads. Suggest the starting
  checkpoint when both branch bases are the same.
- [x] Classify additions, edits, and removals by artifact identity and hash.
- [x] Show dependent artifacts that would lose a dependency when combining
  independent edits.

The preview is read-only. [Phase 24](phase-24-branch-merge-handover.md) adds a
separate save action for clean previews. Verification covers independent
changes, conflicts, dependency gaps, project scope, and the browser workflow.

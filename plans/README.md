# Phase Plans

Per-phase plans derived from the master [ROADMAP.md](../ROADMAP.md). Each phase is
a shippable slice (roughly one PR or a small set). Use this page as the status
dashboard; open a phase file for its scope, tasks, and verification.

Sources of truth for detailed checkboxes:
- Modeling workbench: [sirius-desktop-parity-roadmap.md](../sirius-desktop-parity-roadmap.md)
- Spatial simulation: [smart-warehouse-codegen-future-work.md](../smart-warehouse-codegen-future-work.md)

## Status

Legend: `[ ]` not started, `[~]` in progress, `[x]` implementation and
repository-verifiable checks done. Vendor-runtime release gates remain listed
inside the phase plans until run on the required software/hardware.

### Workbench track

| Phase | Plan | Status |
| --- | --- | --- |
| 1 | [Tree representations and richer tables](phase-01-tree-and-table.md) | [x] |
| 2 | [Tool execution and operation language](phase-02-tool-execution.md) | [x] |
| 3 | [Container mappings](phase-03-container-mappings.md) | [x] |
| 4 | [Validation and property panels](phase-04-validation-and-properties.md) | [x] |
| 5 | [.odesign advanced features](phase-05-odesign-advanced.md) | [x] |
| 6 | [Full Sirius project bundle export](phase-06-sirius-project-bundle.md) | [x] |

### Spatial track (can run in parallel)

| Phase | Plan | Status |
| --- | --- | --- |
| 7 | [Production AMR asset and Isaac Sim QA](phase-07-production-asset-qa.md) | [x] |
| 8 | [PhysX physics and layered USD](phase-08-physx-and-layered-usd.md) | [x] |
| 9 | [Visual Components MAS wiring](phase-09-visual-components-mas.md) | [x] |
| 10 | [Elevation and aerial placement](phase-10-elevation-and-aerial-placement.md) | [x] |

### MDE lifecycle track

| Phase | Plan | Status |
| --- | --- | --- |
| 11 | [Versioned artifact graph](phase-11-versioned-artifact-graph.md) | [x] |
| 12 | [Metamodel evolution and co-evolution](phase-12-metamodel-coevolution.md) | [x] |
| 13 | [Reproducible headless MDE pipelines](phase-13-headless-mde-pipelines.md) | [x] |
| 19 | [Browser pipeline execution](phase-19-browser-pipeline-execution.md) | [x] |
| 20 | [Guided checkpoint restore](phase-20-guided-checkpoint-restore.md) | [x] |
| 21 | [Checkpoint forks](phase-21-checkpoint-forks.md) | [x] |
| 22 | [Named checkpoint branches](phase-22-named-checkpoint-branches.md) | [x] |
| 23 | [Three-way merge previews](phase-23-merge-previews.md) | [x] |
| 24 | [Save clean branch merges and handover](phase-24-branch-merge-handover.md) | [x] |
| 25 | [Merge conflict resolution](phase-25-merge-conflict-resolution.md) | [x] |

### AR and game-engine track

| Phase | Plan | Status |
| --- | --- | --- |
| 26 | [AR package](phase-26-ar-package.md) | [x] |
| 27 | [View on phone](phase-27-view-on-phone.md) | [x] |
| 28 | [AR replay of a recorded run](phase-28-ar-replay.md) | [x] |
| 29 | [Unity simulation](phase-29-unity-simulation.md) | [x] |

### Project scoping track

| Plan | Status |
| --- | --- |
| [Projects as the scoping unit for every artifact](project-scoping/00-master-plan.md), five phases | [~] |

## How to use

1. Pick the next phase per the sequencing in `ROADMAP.md`.
2. Work the phase's task checklist; keep its Status header current.
3. When a phase ships, set it to `[x]` here and tick the matching items in the
   detailed tracker.
4. Keep each phase to one focused branch/PR where possible.

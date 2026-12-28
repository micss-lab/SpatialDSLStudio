# SpatialDSL Studio: Roadmap, Vision, and Next Steps

This is the high-level map of where the project is going and why. It links the two
detailed trackers:

- Modeling workbench and Sirius parity: `sirius-desktop-parity-roadmap.md`
- Spatial code generation and simulation: `smart-warehouse-codegen-future-work.md`

The MDE lifecycle track (phases 11 to 13) has no separate checkbox tracker; its
phase plans under `plans/` are the source of truth, and
`docs/user-guide/project-lifecycle.md` is the hands-on guide.

The hands-on interop validation guide is `docs/reference/sirius-desktop-interop.md`.

## Why we are building this

SpatialDSL Studio is a web-based Model-Driven Engineering (MDE) platform with two
goals that reinforce each other:

1. **Bring Eclipse Sirius Desktop-style domain-specific modeling to the browser.**
   Sirius is powerful but tied to a heavy Eclipse install and desktop workflow.
   The value of MDE (define a domain language once, then model, validate, and
   generate against it) should be reachable from a browser, shareable, and
   collaborative, without losing interchange with the existing EMF/Sirius
   ecosystem.

2. **Close the loop from abstract models to executable spatial simulations.**
   Most modeling tools stop at diagrams and code stubs. SpatialDSL adds a spatial
   dimension (2D and 3D placement as first-class model data) and generates
   artifacts that actually run: an OpenUSD scene for NVIDIA Isaac Sim, plus an
   external multi-agent controller that drives robots over OPC UA. This turns a
   model into a running digital twin, not just a picture.

The end-to-end thesis: a domain expert defines a language (metamodel), builds a
model, arranges it spatially, and gets both a Sirius-interchangeable specification
and a runnable simulation, from one web tool.

## Where we are today

### Modeling workbench (Sirius-style)

- Metamodels (Ecore-like) with Ecore and XMI import/export.
- Models with XMI import/export, OCL and JavaScript constraints.
- Views (2D and 3D editors) as projections over a model.
- Viewpoints and Representation Descriptions with a full editor UI:
  visible/creatable metaclasses, node, containment-container, and edge mapping
  editors, tool definitions, concrete-syntax notation, and pins/ports.
- Sirius interoperability: `.odesign` viewpoint import/export and `.aird` view
  import/export, both round-tripping within the supported subset and preserving
  GMF layout.
- Sirius `.odesign` conditional styles, composite mapping filters, and
  additional layers are preserved through import/export and can be inspected or
  toggled in the representation editor.
- Executable representation kinds: `diagram` (2D/3D), `table` (configurable,
  sortable, and inline-editable), and `tree` (expandable containment hierarchy).
- Representation-specific create-node, create-edge, delete, and reconnect tools,
  with safe scalar attribute initialization for newly created elements.
- Containment-driven diagram containers with fixed styling, constrained child
  layout, parent/descendant dragging, and nested `.odesign`/`.aird` interchange.
- Representation-aware OCL/JavaScript validation panels with issue navigation
  and markers in both 2D and 3D, plus representation-defined property sections
  for semantic attributes and references.
- Code generation: project-based Handlebars templates with `java`, `python`,
  `json`, `xml`, and `plaintext` content types.
- Placement is part of the language. Each metaclass has a Placement setting
  (None, 2D or 3D). A placed element keeps one placement apart from the diagram
  layout, and a floor-plan view draws it at that placement.
- Behaviour for any language. A metamodel imports the built-in Behaviour
  library, extends its state machine and Petri net classes, and names its own
  guard and action words. Studio checks each behaviour for deadlocks, runs it
  step by step, and gives it to code generation. The Smart Warehouse and Smart
  Home examples use the library.
- The Behaviours page sets up behaviours for a language in one step. The user
  writes rules that say what the guard and action words mean, and adds
  behaviours from patterns. Studio makes one Petri net from all behaviours of a
  model, checks it for owners that get stuck, and runs it with time. A ready
  code generation configuration runs the behaviours in Python.

### Project workspaces and MDE lifecycle

- Studio Projects as the workspace, navigation context, and authorization
  boundary, with membership roles (`OWNER`, `DSL_DESIGNER`, `MODELER`,
  `VIEWER`), capability-based route guards, archive/restore, and project-scoped
  URLs for every resource group.
- Versioned artifact graph: immutable, dependency-closed checkpoints with
  canonical per-artifact and root hashes, diffing against another checkpoint or
  the live project, and a hash-confirmed transactional restore that never
  restores membership or sharing.
- Metamodel evolution: stable-ID change classification, breaking-change and
  impact analysis across models, viewpoints, transformations, generators, and
  tests, explicit migration rules, stale-preview rejection, and a recovery
  checkpoint recorded on every applied migration.
- Reproducible headless pipelines: server-side validation, transformation,
  model-test, and generation steps with retained per-step evidence, captured
  source checkpoints, deterministic run hashes, and a CI CLI that exits
  non-zero on failure.

### Spatial code generation and simulation

- Smart Warehouse example: metamodel, model, views, and a control layer
  (WarehouseController, Task, Product) plus placeable assets (StorageRack, Dock).
- Canonical X/Y/base-Z/yaw placement with grounded or adjustable
  representation policies, 3D bounds helpers, and an aerial-inspection sample.
- OpenUSD scene generation for NVIDIA Isaac Sim, with a versioned asset manifest,
  a fit scale mode, reviewed placeholder `warehouse-kit` USD props, and a
  normalized MIT-licensed NVIDIA F1TENTH AMR with collision and optional
  articulation layers.
- Separate generated layout, asset, physics, and composed simulation layers,
  with kinematic, dynamic rigid-body, and differential-drive bridge modes.
- An external multi-agent "brain" (A* global planning plus local collision
  avoidance) that talks to the Isaac Sim bridge over OPC UA, mirroring the Visual
  Components WarehouseMAS node layout (Location/Target/State/HasProduct/BatteryLevel),
  plus each robot's most recent behaviour steps (Steps).
- Model-driven Visual Components controller, task, and product configuration
  using the same stable OPC UA node contract as the Isaac Sim target.
- An end-to-end walkthrough for running the sample on an NVIDIA Brev cloud GPU.
- AR files of the warehouse at desk size: a `.usdz` for iPhone and iPad and a
  `.glb` for Android, generated in the browser or in a pipeline from the same
  layers and the 3D model library that ships with Studio.
- View on phone: a 3D preview and a QR code that opens the scene on an Android
  phone or iPhone through an expiring link, without signing in.
- AR replay: a recorded run plays back over the AR scene on a phone, from
  Simulation Results or the command line.
- A Unity simulation of the Smart Warehouse on a Mac: built from the layout
  file, driven by the same robot controller over OPC UA, recording runs the
  twin loop and AR replay read.
- Robots drive only on the modelled walkways. A walkway can be one-way and can
  have a speed limit, and an area can be closed to robots. The robot brain
  refuses a layout where a trip has no route, and names the trip. A spatial
  rule finds such trips in Studio before a run, and the Visual Components
  script applies the same walkway rules.
- The Omniverse download carries the robot brain and the Isaac Sim bridge, so
  a run needs no clone of this repository.
- Uploaded `.glb` models keep their materials and their PNG and JPEG textures
  in the Omniverse scene and in the iPhone and Android AR files.
- The twin loop analyses a run of any project from its Studio download, model
  and metamodel, not only the bundled sample.
- Robots follow the state machine or Petri net in the model. Studio checks
  each behaviour for deadlocks before a run, and the run log and Simulation
  Results show each fired transition. The controller's `DispatchPolicy` gives
  each robot a task, and robots give way by `Priority`, in the robot brain and
  in the Visual Components script.

## What is missing, and why it matters

### Modeling workbench

| Gap | Why it matters | Notes |
| --- | --- | --- |
| Advanced container layout | Fixed containment-driven containers now work; auto-sizing, collapse/expand, compartments, and non-containment grouping are still missing. | Build on the Phase 3 parent/child projection metadata. |
| Advanced tool operations | Native create/delete/reconnect tools and safe create-time attribute assignment now run. Custom direct-edit behavior and full Sirius action trees are still needed for richer DSL workflows. | Keep expression/service execution constrained and explicit. |
| `.odesign` advanced features | Reused mappings, style customizations, Java services, and complex Sirius expressions remain common in real specs. | Conditional styles, common filters, and additional layers now round-trip; remaining constructs are reported, never silently imported. |
| Higher-fidelity Ecore/XMI | Opposites, containment nuances, multi-resource sessions, and sidecar representation resources widen interoperability. | |
| Branching and merge | Workspace branches retain a named base and head. Three-way previews show conflicts and dependency gaps. Users choose a version for each conflict, and the reviewed merge advances the target branch. | Conflicts resolve per artifact; merging edits inside one artifact remains open. |
| Cross-project artifact reuse | Every artifact belongs to exactly one project, so a user's own library metamodel must be copied rather than referenced. | Deliberate: the one-project invariant is what makes scoping and restore predictable. Built-in libraries, such as Behaviour v1, are imported by reference (PR #107). |
| Behaviour library in older data and runtimes | Checkpoints and JSON exports from before PR #110 keep the old warehouse behaviour classes. The Smart Home behaviours have no simulator. The generated Python controller runs them. Visual Components does not run the generated JADE behaviour classes yet. | Stored Smart Warehouse projects moved onto the library in PR #110. For Visual Components, see the next table. |

### Spatial simulation

| Gap | Why it matters | Notes |
| --- | --- | --- |
| Broader production USD library | One licensed, normalized AMR is now included; conveyors, stations, racks, and docks still use reviewed placeholders. | Keep provenance and redistribution terms per asset. |
| Physics runtime fidelity | PhysicsScene, colliders, rigid bodies, mass, dynamic control, and optional articulation are generated, and all three runtime modes drive the warehouse on Isaac Sim 6.2.0; contact tuning remains. | The kinematic mode remains available for deterministic navigation. |
| Aerial runtime dynamics | Elevated placement and kinematic drone output are implemented, but autonomous flight, pitch/roll, sensors, and 3D planning are not. | Keep these in a later aerial-runtime phase rather than overloading the ground robot contract. |
| Real robot runtime validation | The production AMR drives with its wheel motors in Isaac Sim 6.2.0, at the commanded speed and turn rate. | Compare it with a real robot. |
| Isaac Sim QA loop | Verified runs on real hardware/cloud with screenshots, checksums, and version records. | Manual QA the team runs; not automatable here. |
| Visual Components runtime parity | Generated JADE configuration now consumes Controller/Task/Product entities, shares the OPC UA contract, and applies the walkway rules. Studio also generates the robot behaviours as Java with the step rule of the robot brain, and a JADE agent that steps one robot. | Load it against a supported Visual Components/WarehouseMAS installation, and start the behaviour agents from the WarehouseMAS. |
| Robot behaviour in every simulator | The brain sends each robot's most recent behaviour steps over OPC UA (`Robot{n}/Steps`), and Isaac Sim and Unity runs record them. | Checked on Isaac Sim 6.2.0 and Unity. |
| Task dispatch in Visual Components | The Visual Components script does not dispatch tasks itself. It passes the `DispatchPolicy` and the tasks to the JADE MAS in `Config.java`. | The robot brain dispatches tasks (PR #100). |
| Tasks in the behaviour models | Tasks are not Petri net tokens, so the behaviour checks before a run do not include them. The `Status` attribute of a `Task` is not used. | |

## Recent phases

14. **Simulation Results.** Import a twin-loop report into a Studio Project, compare
    designed and observed poses, and locate reported elements in 3D.
15. **Project History.** Create and compare checkpoints in the browser and review
    saved pipeline runs and step results.
16. **Validation feedback.** Filter issues by severity and revalidate after
    placement edits in 2D and 3D.
17. **Metamodel Evolution.** Stage a proposal, preview its impact, review and
    apply migration rules, and open the recovery checkpoint from migration history.
18. **Spatial validation fixes.** Preview and apply a verified placement change
    for overlap, minimum clearance, containment, maximum distance, or adjacency
    from either diagram editor.
19. **[Browser pipeline execution](plans/phase-19-browser-pipeline-execution.md).**
    Build and run an ordered pipeline in Project History, review the retained
    step evidence, and open the source checkpoint.
20. **[Guided checkpoint restore](plans/phase-20-guided-checkpoint-restore.md).**
    Review what a restore will change, confirm it, and open the recovery
    checkpoint saved from the pre-restore state.
21. **[Checkpoint forks](plans/phase-21-checkpoint-forks.md).**
    Create a separate project from a saved checkpoint and start from a new
    baseline.
22. **[Named checkpoint branches](plans/phase-22-named-checkpoint-branches.md).**
    Start a branch from a checkpoint, save advances atomically, and compare its
    head with the starting point.
23. **[Three-way merge previews](plans/phase-23-merge-previews.md).**
    Compare two branch heads with a chosen common checkpoint and review
    artifact edits, conflicts, and dependency gaps.
24. **[Save clean branch merges](plans/phase-24-branch-merge-handover.md).**
    Verify the common ancestor and reviewed heads, then save the merge as a new
    target branch checkpoint with both parents.
25. **[Merge conflict resolution](plans/phase-25-merge-conflict-resolution.md).**
    Choose the source or target version of each competing edit, preview the
    combined result, and save it with the reviewed choices.
26. **[AR package](plans/phase-26-ar-package.md).** Generate the warehouse as
    a `.usdz` for iPhone and iPad and a `.glb` for Android, at desk size, from
    the browser or a pipeline.
27. **[View on phone](plans/phase-27-view-on-phone.md).** Preview the scene on
    the laptop and scan a QR code to place it in the room on a phone, through a
    link that expires after an hour.
28. **[AR replay](plans/phase-28-ar-replay.md).** Replay a recorded run on the
    phone, with the robots driving their recorded routes on your desk.
29. **[Unity simulation](plans/phase-29-unity-simulation.md).** Run the
    warehouse in Unity on a Mac, driven by the same robot controller, and record
    runs the twin loop and AR replay read.

## Suggested sequencing

Near term (finishes partially-built features):

1. **Tree representations and richer tables, completed July 21, 2026.** Tree
   views render expandable containment hierarchies; table representations support
   configured columns, type-aware inline edits, and sorting.
2. **Tool execution, completed July 21, 2026.** Authored create-node and
   create-edge tools run from the palette; delete and target-reconnect tools run
   in the 2D editor; create-node tools support safe scalar attribute operations.
3. **Container mappings, completed July 21, 2026.** Added the data-model
   concept, editor, nested projection/rendering, and `.odesign`/`.aird`
   round-trip.

Medium term (widens interoperability and review workflows):

4. **Representation-aware validation display and property panels, completed
   July 21, 2026.** Added view-scoped issue panels and navigation, 2D/3D markers,
   representation property-section authoring, and attribute/reference editors.
5. **`.odesign` conditional styles, layers, and filters, completed July 21,
   2026.** Added typed preservation, composite-filter parsing, layer mappings,
   editor toggles, and export round-trips.
6. **Full Sirius project ZIP export, completed July 21, 2026.** Bundles
   `.project`, `.ecore`, `.xmi`, `.odesign`, and `.aird` with consistent
   references; the real Eclipse open remains an external release smoke test.

Spatial track (can run in parallel):

7. **Production AMR asset, completed July 21, 2026.** Added licensed,
   provenance-tracked visual, collision, and articulation layers plus recursive
   manifest validation; Isaac Sim render/play QA remains an external release gate.
8. **PhysX physics and layered USD, completed July 21, 2026.** Added four
   generated layers and kinematic, dynamic, and articulation runtime modes;
   Isaac Sim physical-behavior QA remains an external release gate.
9. **Visual Components MAS wiring, completed July 21, 2026.** Controller,
   task, product, and stable OPC UA data are model-driven; a live Visual
   Components/WarehouseMAS load remains an external release gate.
10. **Elevation and aerial placement, implementation and
    [automated QA](docs/qa/phase-10-elevation-and-aerial-placement-2026-07-22.md)
    completed July 22, 2026.** Added backward-compatible base-elevation Z,
    representation-controlled grounded/adjustable authoring, an
    inspection-drone sample, Sirius presentation sidecar, and matching
    OpenUSD/Isaac Sim kinematic output. Flight dynamics and 3D navigation remain
    later work; the Isaac Sim Play check is an external release gate.

MDE lifecycle track (builds on project-scoped workspaces):

11. **Versioned artifact graph, completed August 3, 2026.** A project is now a
    versionable graph rather than a bag of latest-state records. Checkpoints are
    immutable, dependency-closed, and canonically hashed, so two project states
    can be proven identical, compared, and restored.
12. **Metamodel evolution and co-evolution, completed August 3, 2026.**
    Metamodel edits are explicit language-evolution operations: preview the
    classified changes and their blast radius, clear blockers with explicit
    migration rules, then apply transactionally behind an automatic recovery
    checkpoint.
13. **Reproducible headless MDE pipelines, completed August 3, 2026.**
    Validation, transformations, model tests, and generation run server-side
    against a captured checkpoint, with retained step evidence, a deterministic
    run hash, and a CLI that fails a CI job on a failing run.

AR and game-engine track (decided December 1, 2026). Omniverse (Isaac Sim)
stays the full simulation; Unity, then Unreal, run a simpler one on a Mac; phones
only view, from a QR code, on Android and iPhone:

26. **AR package, completed December 1, 2026.** The Smart Warehouse AR
    configuration writes a `.usdz` and a `.glb` at desk size, packed with the
    3D model files Studio now serves.
27. **View on phone, completed December 1, 2026.** A 3D preview on the
    laptop and a QR code that opens an expiring link to a small phone viewer
    page, without signing in.
28. **AR replay, completed December 1, 2026.** A recorded run replayed on the
    phone as animated `.usdz` and `.glb` files, from Simulation Results or the
    command line.
29. **Unity simulation, completed December 2, 2026.** A Unity project that
    builds the scene from the layout file, is driven by the same robot
    controller over OPC UA, and writes the same run recording.
30. **Unreal simulation.** The same in Unreal Engine.

Simulation fidelity and robot behaviour track (from the first Isaac Sim run on
December 9, 2026):

31. **Isaac Sim fixes, completed December 9 and 10, 2026.** Robots are found
    by element ID, runs can be watched as a stream, the Brev walkthrough
    matches Isaac Sim 6.2, robots stay on the walkways, and the download
    carries the robot brain (PRs #72, #77, #80).
32. **Walkway rules, completed December 12, 2026.** One-way walkways and
    speed limits (PR #81), no-go areas (PR #85), a spatial rule that checks
    every goal is reachable (PR #88), and the same rules in the Visual
    Components script (PR #89). Issue #78 is closed.
33. **Textures of uploaded models, completed December 12, 2026** for the
    Omniverse scene and the iPhone AR file (PR #82) and the Android `.glb`
    (PR #87).
34. **Twin loop for any project, completed December 12, 2026** (PR #86).
35. **Robot behaviour models, completed December 16, 2026.** State machines
    and Petri nets in the warehouse language (PR #93), the brain following the
    model (PR #95), deadlock and reachability checks before a run (PR #96),
    each fired transition traced in the run log and Simulation Results
    (PR #97), and task dispatch and giving way by priority (PR #100).
    Issue #79 is closed.
36. **Placement as part of the language, completed December 16, 2026.** A
    Placement setting (None, 2D or 3D) on each metaclass (PR #94), and
    placement stored apart from the diagram layout, with floor-plan views,
    examples and guides (PR #99). The paper wording is not done yet.
37. **Isaac Sim check of the above, partly completed December 27, 2026.** A
    run without a screen on a cloud GPU checked the driving on the walkways,
    the behaviour steps in the run log, and the kinematic, dynamic and
    articulation modes. The textures need a run with a screen.
38. **Behaviour library for any language, completed December 21, 2026.** A
    step-by-step run of a state machine or Petri net in Studio (PR #105), the
    robot behaviours as Java for Visual Components and JADE (PR #106), a
    built-in Behaviour library that a metamodel imports (PRs #107 and #109),
    Visual Components settings from the model (PR #108), behaviour checks and
    code that read any language through the library, with the warehouse moved
    onto it (PRs #110 and #111), and behaviours in the Smart Home example with
    a guide for testers (PR #112).
39. **Behaviour setup and analysis for any language, completed December 26,
    2026.** The Behaviours page (setup in one step, rules, patterns), the check
    and the timed run of all behaviours of a model together, and the Python
    behaviour controller. A test builds a third language, a greenhouse, only
    with the functions of this page (PR #113).
40. **One robot size, completed December 27, 2026.** The check, the robot
    brain and the simulation use the size in the model. The simulator prints a
    warning if the robot that it loads has another size.
41. **Physics names in generated scenes, completed December 27, 2026.**
    Generation warns about a physics property that USD does not know, because
    a simulator ignores it without a message.
42. **Prediction next to simulation, completed December 27, 2026.** The Simulation Results page shows the
    timed run of Studio beside the recorded run: the same steps, the time of
    each one, and the largest differences.
43. **Compare models, completed December 27, 2026.** The Check and run tab checks and runs a number of
    models of one language, and shows them in one table.
44. **Isaac Sim without a screen, on free or rented GPUs, completed December 27,
    2026.** One notebook for Google Colab and Kaggle, with a guide: upload the
    generated ZIP, run, and download the recording for the Simulation Results
    page.

## Phase plans

Each sequencing item above has a per-phase plan under [`plans/`](plans/README.md),
with scope, a task checklist, and verification. The plans index is the status
dashboard; keep this narrative and those plans in sync.

Workbench track:

1. [x] [Tree representations and richer tables](plans/phase-01-tree-and-table.md)
   (completed July 21, 2026)
2. [x] [Tool execution and operation language](plans/phase-02-tool-execution.md)
   (completed July 21, 2026)
3. [x] [Container mappings](plans/phase-03-container-mappings.md)
   (completed July 21, 2026)
4. [x] [Validation and property panels](plans/phase-04-validation-and-properties.md)
   (completed July 21, 2026)
5. [x] [.odesign advanced features](plans/phase-05-odesign-advanced.md)
   (completed July 21, 2026)
6. [x] [Full Sirius project bundle export](plans/phase-06-sirius-project-bundle.md)
   (completed July 21, 2026)

Spatial track (parallel):

7. [x] [Production AMR asset and Isaac Sim QA](plans/phase-07-production-asset-qa.md)
   (implementation and automated QA completed July 21, 2026)
8. [x] [PhysX physics and layered USD](plans/phase-08-physx-and-layered-usd.md)
   (implementation and automated QA completed July 21, 2026)
9. [x] [Visual Components MAS wiring](plans/phase-09-visual-components-mas.md)
   (implementation and automated QA completed July 21, 2026)
10. [x] [Elevation and aerial placement](plans/phase-10-elevation-and-aerial-placement.md)
    (implementation and automated QA completed July 22, 2026)

MDE lifecycle track:

11. [x] [Versioned artifact graph](plans/phase-11-versioned-artifact-graph.md)
    (implementation and automated QA completed August 3, 2026)
12. [x] [Metamodel evolution and co-evolution](plans/phase-12-metamodel-coevolution.md)
    (implementation and automated QA completed August 3, 2026)
13. [x] [Reproducible headless MDE pipelines](plans/phase-13-headless-mde-pipelines.md)
    (implementation and automated QA completed August 3, 2026)

AR and game-engine track:

26. [x] [AR package](plans/phase-26-ar-package.md)
    (completed December 1, 2026)
27. [x] [View on phone](plans/phase-27-view-on-phone.md)
    (completed December 1, 2026)
28. [x] [AR replay of a recorded run](plans/phase-28-ar-replay.md)
    (completed December 1, 2026)
29. [x] [Unity simulation](plans/phase-29-unity-simulation.md)
    (completed December 2, 2026)

Run and replay track:

31. [x] Run generated code on Kaggle from Studio, with a notification, a report
    and a 3D player, for any language and any code
    (completed December 27, 2026)

Roadmap phases 1 to 13 and their repository-verifiable checks are complete.
Unchecked Eclipse Sirius, Isaac Sim, and Visual Components
runtime checks in completed phase plans are platform release gates, not
incomplete code.

## How to decide what is next

- Phases 1 to 13 are implemented and pass the repository verification matrix.
- External release gates still require machines with Eclipse Sirius Desktop,
  NVIDIA Isaac Sim, and Visual Components/WarehouseMAS.
- The project workspace supports checkpoint creation, comparison, and restore,
  checkpoint branches and forks, metamodel evolution, and pipeline execution.
  Merges resolve conflicts per artifact. Merging edits inside one artifact and
  cross-project artifact libraries remain open.
- The interop guide (`docs/reference/sirius-desktop-interop.md`) is the way to
  smoke-test the bundle against real Eclipse Sirius Desktop; the Brev walkthrough
  validates the spatial output against real Isaac Sim.

Keep the two detailed trackers (`sirius-desktop-parity-roadmap.md`,
`smart-warehouse-codegen-future-work.md`) as the checkbox source of truth; this
file is the narrative that explains the order and the reasons.

# Phase 28 · AR replay of a recorded run

**Status** Implemented.

A recorded simulation run plays back in AR: the robots drive their recorded
routes over the AR scene, on an iPhone (`.usdz`) or an Android phone (`.glb`).
Scope comes from Phase B of the AR and game-engine plan. The replay code is
TypeScript only, beside the Phase 26 packer, instead of the plan's Python
`replay_to_usd.py` (decided 1 December 2026), so the browser and the command
line share one implementation.

- [x] Read a run recording and write a layer over the AR scene that moves
  every element the run moved, matched by model element rather than prim
  name.
- [x] Resample to 30 frames per second and keep headings continuous across
  ±180°.
- [x] Pack it with the Phase 26 packer as `warehouse_replay.usdz`, at desk
  scale, and as `warehouse_replay.glb` with one glTF animation holding every
  moving element.
- [x] Add **Download AR replay** to Simulation Results. Imported reports keep
  only differences, so it asks for the run recording, refuses a recording of a
  different run, and maps the bundled example's elements to starter projects.
  The result downloads or opens on a phone through View on phone.
- [x] Play animations on the phone page and the laptop preview.
- [x] Test that the first frame matches the generated scene and the last
  matches the recording, the heading wrap, the glTF animation, and the dialog.
  `npm run ar-replay` checks the files with `usdchecker --arkit` and finds a
  RealityKit clip on every moving element.
- [x] Document "Replay a recorded run" in the
  [AR guide](../docs/user-guide/view-in-ar.md#replay-a-recorded-run).

Playing the replay on a phone, and whether AR Quick Look shows a timeline
slider on your iOS version, are manual checks.

# Phase 26 · AR package

**Status** Implemented.

Studio writes the Smart Warehouse as two AR files: `warehouse_ar.usdz` for
iPhone and iPad, and `warehouse_ar.glb` for Android phones and web viewers,
both at desk size. Scope comes from Phase A of the AR and game-engine plan; the
`.glb` moved in from its Phase A2 on 1 December 2026.

- [x] Add the **Smart Warehouse AR** generator configuration to
  `examples/codegen-projects/` and the Smart Warehouse starter. It reuses the
  layout and assets templates and adds one AR scene template with a `scale`
  setting, `0.01` (1:100) by default. The physics layer stays out.
- [x] Let templates carry settings, read as `{{settings.<name>}}`, and packed
  outputs (`usdz`, `glb`). Both are edited in the configuration dialog and kept
  on import.
- [x] Return packed files from code generation. Their bytes survive
  **Download**, **Download All**, and downloads from a pipeline run.
- [x] Write one TypeScript packer for the browser and the pipeline engine: a
  `.usdz` writer (uncompressed, each file on a 64-byte boundary, root layer
  first) that follows every file the layers point to, and a converter from
  simple OpenUSD shapes and colours to binary glTF.
- [x] Serve the 3D model kits from the app at `/api/model-library/` and copy
  them into the backend image.
- [x] Keep the robot model's MIT notice in both files.
- [x] Test the alignment, the packed files against the layers' references, the
  `.glb` against the Khronos glTF validator, a pipeline generation step, and
  the Project History download. The `ar-package` benchmark runs
  `usdchecker --arkit --strict` and a RealityKit load on the Mac.
- [x] Document [View the Warehouse in AR](../docs/user-guide/view-in-ar.md) and
  packed files in the [code generation guide](../docs/user-guide/code-generation.md).

Opening the files on a phone or tablet is a manual check; Apple's strict AR
check accepts the unmerged layers, so no server-side merge is needed.

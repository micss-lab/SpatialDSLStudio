# Omniverse Code Generation

This guide explains how to generate an NVIDIA Omniverse/OpenUSD scene from a
SpatialDSL Studio model by importing a code generation project JSON.

For a single continuous path that starts at metamodel import and ends with the
scene running on a cloud GPU, see
[End-to-End Walkthrough: Smart Warehouse to Isaac Sim on NVIDIA Brev](end-to-end-omniverse.md).
This guide is the deeper reference for the code generation and local-run parts of
that path.

When creating a Studio Project, enable `Include Smart Warehouse starter` to
install the metamodel, model, viewpoints, saved views, and both generator
configurations into that one project. The standalone project JSON remains
importable for existing projects and for teams that want only the Omniverse
target.

## Files

- Importable codegen project:
  `examples/codegen-projects/smart-warehouse-omniverse-project.json`
- Project-starter copy:
  `frontend/src/examples/data/smart-warehouse-omniverse-project.json`
- Schema of a configuration's 3D assets and of a bundle's asset manifest:
  `examples/omniverse-assets/asset-manifest.schema.json`
- Warehouse prop assets (authored, CC0, one per physical class):
  `examples/omniverse-assets/warehouse-kit/`
- Normalized MIT-licensed NVIDIA F1TENTH AMR, collision, and articulation layers:
  `examples/omniverse-assets/nvidia-f1tenth-amr/`
- Legacy CC0 vehicle composition demonstrator:
  `examples/omniverse-assets/cc0-mini-vehicle-kit/`
- Example source model:
  `frontend/src/examples/data/smart-warehouse-model.json`
- Example target metamodel:
  `frontend/src/examples/data/smart-warehouse-metamodel.json`

## What The Templates Generate

The importable project contains six templates:

- `Generate Omniverse USD Scene` (Python) produces `generate_warehouse_usd.py`,
  the static scene builder described below.
- `Generate Warehouse Layout` (JSON) produces `warehouse_layout.json`, the model
  data (robots, obstacles, pickups, drop-offs) read by the live navigation
  simulation. See `examples/omniverse-assets/warehouse_sim/README.md` for the
  simulation (an external OPC UA brain plus an Isaac Sim bridge, mirroring the
  Visual Components MAS architecture).
- Four plain-text OpenUSD templates produce `warehouse_layout.usda`,
  `warehouse_assets.usda`, `warehouse_physics.usda`, and
  `warehouse_simulation.usda`. The last file composes the first three in
  layout/assets/physics strength order.

Both target metamodel ID `10000000-0000-4000-8000-000000000100`. The rest of this
guide covers the scene script.

The generated Python script creates a `.usda` USD stage with:

- `/World` as the default prim
- a floor cube sized around the modeled warehouse
- grouped prims for:
  - `PathwayArea`
  - `Conveyor`
  - `OutputLocation`
  - `ChargingStation`
  - `MobileRobot`
  - `StorageRack`
  - `Dock`
  - `InspectionDrone`
- a referenced USD asset for each physical class the configuration binds:
  reviewed `warehouse-kit` props for conveyors,
  charging stations, output locations, pathway areas, storage racks, and docks,
  and the normalized NVIDIA F1TENTH AMR for each `MobileRobot`
- a placeholder box only for classes with no bound or uploaded asset
- source metadata attributes such as `spatialDsl:sourceName`,
  `spatialDsl:className`, and source coordinates in millimeters
- in the layered layout layer and `warehouse_layout.json`, the ID of the model
  element behind each prim and record (`spatialDsl:elementId`, `id`), so a
  recorded simulation run can be attributed to model elements (see the Twin
  loop section of `benchmarks/README.md`)

The legacy Python builder remains useful for its explicit missing-asset cube
fallback. The layered root adds a real physics scene, proxy colliders, robot
mass and body schemas from the model, and separated asset opinions. Robot movement, planning, and
OPC UA remain in the external brain/Isaac bridge.

## Asset References And Fallback Geometry

The Smart Warehouse model already stores useful 3D scene data:

- model class, through `modelElementId`
- element name, through `style.name`
- 3D position, through `placement.position = { x, y, z }`; Z is base
  elevation above the project datum
- Z rotation, through `placement.rotationZ`
- size in millimeters, through `placement.size`

These values are the placement of the model element (see
[Placement](metamodels.md#placement)). The 2D layout of a view does not change
the scene.

SpatialDSL coordinates are right-handed, Z-up millimetres. OpenUSD translations
are `[x/1000, y/1000, z/1000]` metres and `rotationZ` remains yaw about Z.
Placement extents map X=`extentXMm`, Y=`extentYMm`, Z=`extentZMm`. Fitted/fallback
geometry is centered at `(baseZMm + extentZMm / 2) / 1000`; a base-normalized
referenced asset is translated to `baseZMm / 1000`.

The template maps those values into OpenUSD transforms. Which 3D asset each
element is drawn with comes from the generator configuration, not from the
templates, so you can change assets without editing a template.

### 3D Assets Of A Generator Configuration

A generator configuration has a **3D assets** field (in its configuration
dialog, as JSON). It binds DSL classes, and single elements, to USD assets from
Studio's 3D model library:

```json
{
  "version": 3,
  "defaults": {
    "MobileRobot": {
      "asset": "nvidia-f1tenth-amr/f1tenth_amr_collision.usda",
      "articulationAsset": "nvidia-f1tenth-amr/f1tenth_amr_articulation.usda",
      "uniformScale": 1,
      "license": "MIT",
      "metersPerUnit": 1,
      "upAxis": "Z",
      "forwardAxis": "+X",
      "wheelRadiusM": 0.057,
      "wheelSeparationM": 0.324,
      "leftWheelJoint": "Drive/LeftWheelJoint",
      "rightWheelJoint": "Drive/RightWheelJoint"
    },
    "StorageRack": {
      "asset": "warehouse-kit/storage_rack.usda",
      "scaleMode": "fit"
    }
  },
  "overrides": {},
  "programs": [
    "warehouse_sim/warehouse_brain.py",
    "warehouse_sim/nav.py"
  ]
}
```

- `defaults` maps a class name to an asset (its path in the model library, plus
  optional scale settings).
- `overrides` maps a single element name to an asset, and wins over its class.
- `scaleMode` chooses how the asset is scaled:
  - `fit` (used by the `warehouse-kit` props) stretches a 1 m asset to each
    element's modelled length, width, and height. Author `fit` assets as a
    1 x 1 x 1 m box centred on the origin.
  - `uniform` (the default, used by the AMR) applies `uniformScale` and
    `rotateXDeg` to an asset that already has its real size.
- `zOffsetM` corrects an asset's authored pivot after the modelled base
  elevation is applied. It is not the element's elevation.
- `wheelRadiusM` and `wheelSeparationM` describe the asset as it is built. They
  are not the robot's values: those come from the model (see below).
- `programs` lists files that the download carries unchanged, by their path in
  the model library. The Smart Warehouse configuration lists the robot brain,
  its route planner, and the simulator bridge in `warehouse_sim/`. Studio also
  adds each Python module that a listed program imports from its own folder.
- `examples/omniverse-assets/asset-manifest.schema.json` is the JSON Schema of
  this field.

What the model says wins over the configuration. Each element gets its asset in
this order:

1. a 3D model uploaded as the element's appearance;
2. the configuration's binding for the element;
3. a 3D model uploaded for its class in the metamodel (or inherited from a
   superclass);
4. the configuration's binding for the class.

The configuration's class bindings are therefore a fallback for classes that
have no uploaded 3D model. An element with none of these is drawn as a box, and
**Generated Files** shows a warning naming the class. Uploaded `.glb` models are
converted to USD meshes, scaled to a 1 m box and fitted to the element's size.
Their materials and their PNG and JPEG textures are kept; the textures go in a
folder beside the converted model. **Generated Files** warns about anything
left out, such as textures in other image formats.

**Generated Files** lists the asset of every class, and of every element with
an asset of its own, with where it came from. It warns when an upload replaces
an asset with wheel joints, such as the F1TENTH robot, because
`--articulation` cannot drive that robot then.

Templates read the chosen asset from `{{sceneAsset}}` on each element
(`sceneAsset.found`, `sceneAsset.path`, `sceneAsset.fit`,
`sceneAsset.articulationPath`), loop over `placedElementsByClassName` (the
elements that have a 3D position, grouped by class), and can embed the whole
mapping with `{{json assetManifest}}`. A new class with an uploaded model
therefore appears in the scene without any template change.

### Physical Values Come From The Model

Robot mass and wheel geometry are attributes of the metamodel
(`MobileRobot.MassKg`, `WheelRadiusMm`, `WheelSeparationMm`, and
`InspectionDrone.MassKg`), set on each element. The physics layer writes
`physics:mass` from `MassKg`, and `warehouse_layout.json` carries `massKg`,
`wheelRadiusM`, and `wheelSeparationM` for the Isaac Sim bridge and the Unity
sample. When the model's wheel geometry differs from the bound asset's by more
than 1%, generation warns. The constants in `run_warehouse_sim.py` and
`RobotDrive.cs` are only fallbacks for layouts generated before these
attributes existed.

Simulator choices are template settings of `warehouse_physics.usda`:
`robotBodyMode` (`kinematic` or `dynamic`), `staticFriction`,
`dynamicFriction`, and `restitution`.

### Physics Names

**Generated Files** shows a warning if a generated `.usda` file has a physics
property that USD does not know, for example `physics:material:binding`. A
simulator ignores such a property without a message, so the scene loads but the
robots move in a wrong way. The warning gives the line, and the correct name if
Studio can find it (here `material:binding:physics`).

### Self-Contained Download

Generation adds every asset file the scene refers to under `omniverse-assets/`,
following references inside the assets too, the files under `programs`, plus
`omniverse-assets/asset-manifest.json` with the bindings the scene used. **Download
All** keeps those folders, so the ZIP opens and runs in Isaac Sim without a copy
of this repository. Files that cannot be found are listed as warnings.

The project-authored `warehouse-kit/inspection_drone.usda` is metre-scale,
Z-up, and base-normalized. Generated layout, asset, and physics layers place
both sample drones under `/World/InspectionDrone`; the airborne instance is at
4.5 m and the landed instance at 0 m. Their rigid bodies are kinematic and use
separate proxy colliders, so gravity does not drop them when Play starts.
This preserves modeled aerial placement only: it does not simulate rotors,
flight dynamics, sensors, autonomous navigation, or a drone control loop.

The generated script embeds the same mapping. When it runs, it loads
`asset-manifest.json` from the asset root if present and otherwise uses the
embedded copy. Its default asset root is the `omniverse-assets` folder beside
it, which is where the download puts it.

The F1TENTH directory records its upstream NVIDIA revision and MIT terms, uses
metre/Z-up/+X-forward normalization, and separates materials, visuals, collision,
and optional articulation. The CC0 vehicle remains a legacy composition fixture.
Run `validate_asset_manifest.py` to check that every asset the example
configuration binds, and every USDA file those refer to, resolves inside the
asset root. Pass `--manifest` to check a bundle's `asset-manifest.json` instead.

## Import The Project

1. Start the app.
2. Open `Code Generation`.
3. Open the `Projects` tab.
4. Click `Import Project`.
5. Select:

   ```text
   examples/codegen-projects/smart-warehouse-omniverse-project.json
   ```

6. The imported project appears as a normal user project named:

   ```text
   Smart Warehouse Omniverse USD
   ```

The importer accepts a single project object, an array of projects, or an object
with a `projects` array. Imported projects are stored as user projects, not
example projects. If a project or template ID collides with an existing project,
the importer regenerates IDs to avoid overwriting existing work.

## Generate The Scene Bundle

1. In Code Generation, select:

   ```text
   Smart Warehouse Omniverse USD
   ```

2. Make sure the available model is the Smart Warehouse example model:

   ```text
   WarehouseModel
   ```

3. Click `Generate`.
4. Download all generated files. The primary runtime inputs are:

   ```text
   warehouse_layout.json
   warehouse_layout.usda
   warehouse_assets.usda
   warehouse_physics.usda
   warehouse_simulation.usda
   ```

   `generate_warehouse_usd.py` is also emitted as the backwards-compatible
   single-stage builder with visible cube fallbacks for missing assets.

   The ZIP also holds `omniverse-assets/`: every asset file the scene uses and
   `asset-manifest.json`. Keep it beside the layers.

If generation returns no files, check that the Smart Warehouse model and
metamodel are loaded and that the imported project targets the Smart Warehouse
metamodel ID.

## Set Up Isaac Sim

For this first workflow, use NVIDIA Isaac Sim as the Omniverse runtime. The
generated script only needs the OpenUSD Python modules bundled with
Omniverse/Isaac Sim, so you do not need to write an Omniverse extension.

No local GPU? Run Isaac Sim on a cloud GPU through NVIDIA Brev instead of a
workstation install. The
[End-to-End Walkthrough](end-to-end-omniverse.md#step-5-start-isaac-sim-on-nvidia-brev)
covers registering on Brev, launching Isaac Sim, uploading the script and assets,
and running it. The rest of this section covers the local workstation route.

1. Check the current Isaac Sim requirements:

   ```text
   https://docs.isaacsim.omniverse.nvidia.com/latest/installation/requirements.html
   ```

2. Download Isaac Sim using NVIDIA's current download instructions:

   ```text
   https://docs.isaacsim.omniverse.nvidia.com/latest/installation/download.html
   ```

3. Follow the workstation installation guide for your operating system:

   ```text
   https://docs.isaacsim.omniverse.nvidia.com/latest/installation/install_workstation.html
   ```

4. Confirm the installation folder contains the standalone Python launcher:

   - Linux: `python.sh`
   - Windows: `python.bat`

The generated `generate_warehouse_usd.py` script imports `pxr`, so it must run
inside an Omniverse/Isaac Sim Python environment. Running it with system Python
will usually fail with:

```text
ModuleNotFoundError: No module named 'pxr'
```

That error means the script is correct, but the wrong Python interpreter was
used.

## Validate And Run The Layered Root

Unzip the download and keep its files together: the four `.usda` layers refer
to the `omniverse-assets` folder beside them. Validate the complete composition
before opening Isaac Sim:

```bash
usdchecker warehouse_layout.usda
usdchecker warehouse_assets.usda
usdchecker warehouse_physics.usda
usdchecker warehouse_simulation.usda
usdcat -l warehouse_simulation.usda
```

Open `warehouse_simulation.usda` directly for inspection. For the live OPC UA
simulation, pass it to the bridge with `--scene`; select kinematic control by
default, `--control-mode dynamic` for rigid-body velocity control, or
`--articulation` for differential wheel drives, with the joints the asset names
and the wheel geometry from the model. The bridge
authors runtime changes into a session layer, so generated layers stay reusable.

## Run With Isaac Sim Python

The simplest route for a beginner is Isaac Sim's standalone Python environment.
NVIDIA documents `python.sh` as the launcher that sets the Isaac Sim/Omniverse
Python environment before running the packaged interpreter. On Windows, use
`python.bat`.

From your Isaac Sim installation directory:

```bash
./python.sh /absolute/path/to/download/generate_warehouse_usd.py \
  /absolute/path/to/warehouse_scene.usda
```

On Windows:

```powershell
python.bat C:\path\to\download\generate_warehouse_usd.py C:\path\to\warehouse_scene.usda
```

Expected terminal output:

```text
Generated USD scene: /absolute/path/to/warehouse_scene.usda
Elements: 28
Referenced assets: 28
```

The element count excludes the root `WarehouseSystem` object because the template
generates geometry for physical warehouse assets only.

An optional third argument names another asset root. Without it, the script
uses the `omniverse-assets` folder beside it, and draws a cube when a bound
file is missing.

## Verify The Generated USD File

After the command finishes, check that the output file exists:

```bash
ls -lh /absolute/path/to/warehouse_scene.usda
```

On Windows PowerShell:

```powershell
Get-Item C:\path\to\warehouse_scene.usda
```

The file should be a text USD layer. If you open it in a text editor, you should
see `/World`, `/World/Floor`, and class groups such as `/World/MobileRobot`.

## Open The Scene

Open either the legacy `warehouse_scene.usda` or the preferred layered
`warehouse_simulation.usda` in an Omniverse USD viewer or Isaac Sim:

1. Launch Isaac Sim or an Omniverse Kit-based app.
2. Use `File > Open`.
3. Select the generated `warehouse_simulation.usda` (or legacy single stage).
4. Inspect `/World/PathwayArea`, `/World/Conveyor`,
   `/World/OutputLocation`, `/World/ChargingStation`,
   `/World/MobileRobot`, `/World/StorageRack`, and `/World/Dock`.

## Alternative: Run From Kit With `--exec`

Omniverse Kit also supports running Python scripts from the command line using
`--exec`. The exact executable depends on the Kit app you have installed, but
the command shape is:

```bash
kit.exe --exec "/absolute/path/to/generate_warehouse_usd.py /absolute/path/to/warehouse_scene.usda"
```

Use this path only after you know which Kit executable/application you are using.
For a first run, Isaac Sim's `python.sh` or `python.bat` is usually simpler.

## Common Omniverse-Side Issues

### `No module named 'pxr'`

Cause: the script was run with system Python.

Fix: run the generated script with Isaac Sim's `python.sh` or `python.bat`.

### Everything looks like plain boxes

Cause: the `omniverse-assets` folder of the download is not beside the script
(or a different asset root was passed), so no asset resolved and every element
fell back to a cube.

Fix: keep the unzipped download together. Every physical class of the example
is bound, so you should see props, not bare boxes. To change a class's
geometry, edit the configuration's 3D assets (`defaults` per class, `overrides`
per element) or upload a 3D model for the class, and generate again.

### `Asset not found; using placeholder`

Cause: the asset root does not hold the bound file: the `omniverse-assets`
folder was not kept beside the script, or another asset root was passed.

Fix: keep the download's folder structure intact, because the asset layers use
relative references.

### The scene opens far from the camera

Cause: the model uses millimeter-scale warehouse coordinates, which are converted
to meters in USD. The layout can still be larger than the default camera view.

Fix: in Isaac Sim, frame all geometry from the viewport or select `/World` and
frame the selection.

### Generated element count is lower than model element count

Cause: the template skips semantic-only controller, task, product, and root
instances and emits the 30 physical warehouse assets, including two inspection
drones.

Fix: this is expected for the current scene template.

## Template Extension Points

The current project JSON is meant to be edited or copied for other targets.
Common next changes:

- Replace remaining placeholder cubes with references to reviewed USD assets.
- Bind more classes or single elements in the configuration's 3D assets.
- Emit physics APIs and collision approximations.
- Emit a second script for robot motion or event logic.
- Generate separate USD layers, for example:
  - `warehouse_layout.usda`
  - `warehouse_assets.usda`
  - `warehouse_simulation.usda`

Do not put Omniverse-specific assumptions into the core codegen system unless
multiple templates need the same generic capability. Prefer keeping target logic
inside importable codegen projects.

## References

- Isaac Sim Python environment:
  https://docs.isaacsim.omniverse.nvidia.com/latest/python_scripting/manual_standalone_python.html
- Isaac Sim download:
  https://docs.isaacsim.omniverse.nvidia.com/latest/installation/download.html
- Isaac Sim workstation installation:
  https://docs.isaacsim.omniverse.nvidia.com/latest/installation/install_workstation.html
- Omniverse Kit scripting:
  https://docs.omniverse.nvidia.com/kit/docs/kit-manual/latest/guide/python_scripting.html
- OpenUSD `UsdStage::CreateNew`:
  https://openusd.org/release/api/class_usd_stage.html

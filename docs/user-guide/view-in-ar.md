# View the Warehouse in AR

Studio turns the Smart Warehouse model into two AR files: `warehouse_ar.usdz`
for iPhone and iPad, and `warehouse_ar.glb` for Android phones and web viewers.
Both show the warehouse at desk size, 1:100 by default (about 80 × 60 cm), with
its robots, racks, conveyors, chargers, docks and drones. The files show the
design; they do not simulate it, so nothing moves.

## Generate the AR files

1. Open a project made from the Smart Warehouse starter, which includes the
   **Smart Warehouse AR** generator configuration. In other projects, import
   `examples/codegen-projects/smart-warehouse-ar-project.json` from the
   **Configurations** tab.
2. In **Code Generation**, select **Smart Warehouse AR** and choose
   **Generate Code**. Studio fetches the robot and prop 3D models it needs, so
   this takes a moment longer than a text-only configuration.
3. The **Generated Files** tab lists five files:

| File | What it is |
| --- | --- |
| `warehouse_layout.usda` | Where every element stands, as the OpenUSD target writes it |
| `warehouse_assets.usda` | Which 3D model each element uses, as the OpenUSD target writes it |
| `warehouse_ar.usda` | The short AR scene: combines the two layers and shrinks the warehouse |
| `warehouse_ar.usdz` | The AR file for iPhone and iPad |
| `warehouse_ar.glb` | The AR file for Android phones and web viewers |

Both files keep the PNG and JPEG textures that Studio loads from uploaded
3D models.

4. Select a packed file to see the files it was built from, then choose
   **Download**. **Download All** puts all five files in one ZIP.

## View on your phone

1. After **Generate Code**, choose **View on phone** in the **Generated Files**
   tab. The dialog shows a 3D preview you can turn with the mouse, and a QR code.
2. Scan the QR code with the phone's camera and open the link. The phone shows
   only this scene; it needs no Studio account and no sign-in.
3. Tap **View in your room** and point the camera at a desk or the floor.
   - **iPhone and iPad** open the `.usdz` in AR Quick Look.
   - **Android phones** start AR in Chrome, or open Google's Scene Viewer. The
     phone needs Google Play Services for AR (listed in the Play Store as
     "Google Play Services for AR").

The link stops working one hour after it was made; make a new QR code for
another demo. Each link opens only the scene it was made for. Making a link
needs the right to generate code in the project, so viewers cannot make one.

Phones allow the camera and AR only on secure (`https://`) pages, so show scenes
from the live Studio site. A copy of Studio running on a laptop
(`http://localhost`) cannot be reached securely from a phone.

## Replay a recorded run

A recorded simulation run (from the stand-in simulator, Isaac Sim, Unity or
any simulator that writes Studio's run recording) can play back in AR: the robots
drive their recorded routes on your desk. It is a replay, not a live
simulation; you can watch it and walk around it, but nothing reacts to you.

1. In **Simulation Results**, import and save the run's report, then select it.
2. Choose **Download AR replay**, then **Choose run recording** and pick the
   `observations.jsonl` the report was made from. The report itself keeps only
   what differed from the design, so the replay needs the full recording.
   Studio refuses a recording of a different run.
3. Studio generates the project's AR configuration and plays every element
   that moved in the run over it, resampled to 30 frames per second. Download
   `warehouse_replay.usdz` and `warehouse_replay.glb`, or choose **View on
   phone** for a QR code.

The project needs a generator configuration that packs an AR scene, such as
Smart Warehouse AR. Elements are matched to the recording by their model
element, so projects made from the starter replay recordings of the bundled
example. On iPhone the replay loops in AR Quick Look; Apple shows a timeline
slider for clips of 10 seconds or more on some iOS versions. On Android, Scene
Viewer and the phone page play the one animation that holds every moving
element.

From the command line, `npm run ar-replay -- <observations.jsonl>` in
`benchmarks/` makes the same files for a recording of the bundled example.

## Open the files on a device

- **iPhone or iPad:** send `warehouse_ar.usdz` to the device (AirDrop, Files or
  Mail) and tap it. AR Quick Look opens it. Choose **AR**, point the camera at a
  desk or the floor, and the warehouse appears there.
- **Android phone:** use **View on phone** above. `warehouse_ar.glb` is also a
  standard glTF file that any glTF viewer app opens.
- **Laptop:** any glTF viewer opens `warehouse_ar.glb`. On a Mac, select
  `warehouse_ar.usdz` in Finder and press Space to see it in Quick Look.

## Change the size

The **Generate AR Scene** template has a **scale** setting. Edit the
configuration, open that template, and change the value under **Settings**:

| scale | Size of the 80 × 60 m warehouse |
| --- | --- |
| `0.01` (default) | 80 × 60 cm, fits on a desk |
| `0.02` | 1.6 × 1.2 m, fits on a meeting table |
| `1` | Full size |

## What goes into the files

- The AR scene layer combines the layout and assets layers exactly as the
  OpenUSD target writes them. The physics layer stays out, because AR viewers do
  not simulate.
- The `.usdz` holds the AR scene first, then every file it refers to, directly
  or through other layers: the two generated layers and the 3D model files from
  Studio's model library. Its files are stored uncompressed, each starting on a
  64-byte boundary, as Apple's viewers require.
- The `.glb` is the same scene converted to glTF. Each box, cylinder, sphere,
  cone and polygon mesh (such as an uploaded 3D model) becomes a glTF mesh, colours and `UsdPreviewSurface` materials become glTF
  materials, and the scene is turned from OpenUSD's Z-up to glTF's Y-up.
- The robot model is MIT-licensed. Its notice travels inside both files: in the
  robot's layer of the `.usdz` and in the `copyright` field of the `.glb`.

## Generate the files in a pipeline

Pipelines produce the same files. Add a **Generate** step with the Smart
Warehouse AR configuration in **Project History → Pipeline runs**; the run lists
every generated file with a **Download** button. See the
[Project Lifecycle Guide](project-lifecycle.md#headless-pipelines).

## When generation stops with an error

- **"Studio's 3D model library has no …":** a layer names a 3D model file that
  is not in the library. Check the configuration's 3D assets; for an uploaded
  model, Generated Files also shows why it could not be converted.
- **"… refers to …, which this generator does not write":** a layer names a file
  that neither this configuration nor the library provides.
- **"… is a Capsule; the glTF export reads Cube, Sphere, Cylinder, Cone and Mesh shapes":**
  the `.glb` export reads those shapes only. The `.usdz` alone still works:
  untick the `.glb` option under **Packed files**.

## Terms

| Term | Plain meaning |
| --- | --- |
| AR (augmented reality) | Showing a 3D object in the camera view of a real room |
| `.usdz` | One file that packs an OpenUSD scene and its 3D models; Apple devices open it directly |
| AR Quick Look | The viewer built into iPhone and iPad that places a `.usdz` in the room |
| glTF, `.glb` | An open 3D file format that Android and web browsers read; `.glb` is the single-file version |
| Layer | One OpenUSD file that adds part of a scene |
| Studio's 3D model library | The robot and prop 3D model files that ship with Studio and that generated layers refer to under `omniverse-assets/` |
| QR code | A square barcode that the phone camera turns into a link |
| Scene Viewer | Google's built-in viewer that places a 3D file in the room on Android |
| WebXR | A browser standard that lets a web page run AR itself, without a separate app |
| Run recording | The `observations.jsonl` file a simulator writes: every element's position over time during one run |
| Replay | AR files in which the recorded elements move along their recorded routes |

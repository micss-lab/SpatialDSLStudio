# Evaluation scripts

Six unattended scripts measure SpatialDSL Studio without a browser, an HTTP
server, or a database. All call the backend engines in-process and write their
results to `benchmarks/results/` (git-ignored).

## Prerequisites

```bash
cd backend && npm ci                       # the scripts reuse the backend's ts-node and engines
cd ../benchmarks
python3 -m venv .venv && .venv/bin/pip install usd-core   # fidelity and twin loop; provides pxr
```

## Scalability

```bash
cd benchmarks && npm run scalability
```

Generates seeded synthetic Smart Warehouse models with 100, 500, 1,000, 2,500,
5,000, and 10,000 placed elements on a grid with random yaw, about 5 percent of
them placed to violate one of the example spatial rules. For each size it
reports the median of 5 runs (after one warm-up run) of spatial rule
evaluation, the full backend model validation engine, and code generation of
the Smart Warehouse OpenUSD project, plus the serialized model size. The script
fails if the number of rule issues differs from the number of seeded
violations.

Outputs: `results/scalability.csv`, `results/scalability.md`,
`results/scalability.json` (including CPU, RAM, OS, and Node.js version).
Expected runtime: about 20 seconds on an Apple M2.

## Generation fidelity

```bash
cd benchmarks && npm run fidelity          # same as: .venv/bin/python fidelity.py [K] [seed]
```

Applies K = 200 seeded pose edits (move, rotate, elevate) to the bundled Smart
Warehouse model and regenerates after each edit. The model carries the
starter's uploaded 3D models (a class upload for `ChargingStation` and an
element upload for one `Conveyor`), as a new project does, so every bundle
holds library assets and converted uploads. Every generated layered USD
stage is opened with pxr; each element's `xformOp:translate`, composed world
translation, `xformOp:rotateZ`, `xformOp:scale`, and `spatialDsl:*` attributes
are compared with the model after the millimetre-to-metre conversion
(tolerance 1e-6). The Visual Components location files and the Omniverse
`warehouse_layout.json` are compared the same way; the layout JSON gives a yaw
only for drones (the other groups are axis-aligned footprints for the
simulator), so their yaw is compared in USD and Visual Components only. The
first and last composed stages are checked with the `UsdValidation` framework,
and the unedited model is generated twice to confirm byte-identical outputs.
The report lists the asset of every class and where it came from. The script
exits non-zero on any mismatch, nondeterminism, USD validation error or
warning, unresolved asset path, or starter upload missing from the scene.

Outputs: `results/fidelity.json`, `results/fidelity.md`, and the generated
bundles in `results/fidelity/`. Expected runtime: about 30 seconds.

## System Petri net

```bash
cd benchmarks && npm run system-net
```

Generates one coloured, timed Petri net from each starter model
(`shared/system-net/`). The behaviour rules of the starter metamodel say what
its guard and action words mean. The **Check and run** tab of the Behaviours
page makes the same net. See [Behaviour Models](../docs/user-guide/behaviour-models.md).

- **Net**: all owners and all behaviours are in one net. A token names its
  owner, its zone and its goal, so more robots or chargers add tokens and
  table rows, but no places or transitions. Routes and travel times come from
  the walkways, their direction and their speed limits.
- **Trace links**: each place and transition, and each zone and resource,
  names the model elements that it comes from.
- **Check**: follows every order of steps, without time. It leaves out measured
  values, such as the battery level. It reports deadlocks, and also owners that
  are stuck while others still move. It runs two times. In the first check, an
  outside event or a measured value can always help an owner. In the second
  check, an owner does not count on that help, unless it can do nothing else.
- **Run with time**: one run of 600 s, with the time that each owner is blocked
  and the most used areas and resources.
- **Comparison**: the same steps from the robot brain, with robots that follow
  it exactly. This is not an Isaac Sim run.

Two assumptions decide the results. With the capacity `footprint` in the rules, a two-way
walkway in which two robots cannot pass each other holds one robot. The size of
a robot is its 3D size in the model. In the starter it is the size of the
simulated robot, 0.58 x 0.34 m, so two robots pass each other on every
walkway. The robot brain does not reserve walkways: its robots avoid each
other. So a stop in the net is a risk of the layout, not a prediction of a
brain run. Travel times use the
middle of each border between walkways, which is longer than the route of the
brain.

Outputs: `results/system-net/report.md` and one net for each starter as JSON.
Expected runtime: about 20 seconds on an Apple M2.

## Twin loop

```bash
cd benchmarks && npm run twin-loop
```

Generation fidelity compares the model with the generated files. The twin loop
continues from there: it compares the model with what the scene does when it
runs, and brings the result back in the model's own terms.

1. The bundled Smart Warehouse model is generated into
   `results/twin-loop/bundle/`. Every generated prim and layout record carries
   the ID of its model element (`spatialDsl:elementId`, `id`).
2. `observe.py snapshot` reads the composed stage with pxr and records the
   authored pose of every stamped prim, with the layer that authors it, and a
   fingerprint of the generated bundle (the layout JSON, the root scene layer,
   and its sublayers).
3. A simulator runs the bundle and records an observation log: the world pose
   of every stamped prim over time, plus which elements the simulator drives.
   Every sample must cover every element of the snapshot; an incomplete log is
   rejected rather than read as "nothing moved".
4. Each sample is lifted onto a copy of the model: the observed model pose is
   the design pose plus the difference between the observed and the authored
   scene pose. The design-time spatial rules are then evaluated, unchanged, on
   the lifted model.

The report lists, per run:

- **realization offsets**: undriven elements that were not at their authored
  pose in any sample;
- **runtime drifts**: undriven elements that moved away from where they
  started, with the onset time and the displacement at onset and at the end
  (zero at the end when the element came back);
- **rule verdicts that differ** between the model and the run, compared sample
  by sample, with the first and last sample and the number of samples in
  which they differ;
- a **reconciliation proposal**: the model changes that accepting the observed
  state would make (`reconciled-model.json`, importable as a model), and the
  rule issues that model would gain or lose;
- the **behaviour steps** of each robot: each transition of the robot's
  behaviour that the robot brain fired, with its time and the states (or
  places) the robot left and entered. A log without transition records gives
  no behaviour steps, and the rest of the report does not change.

Each finding names the model element. The report shows its prim, generated file
and template when that information is available.

Without arguments the script runs four scenarios on the simulator stand-in
(`run_standin_sim.py`: the MAS brain drives the robots kinematically, with no
physics engine): an undisturbed run, a storage rack pushed into the aisle at
t = 20 s, the same rack pushed back at t = 40 s, and a dock resting 150 mm
above its authored pose. It exits non-zero if the findings differ from what was
injected. The undisturbed run must also give behaviour steps for each robot,
each one a transition of the model that starts in the state where the step
before it ended. The stand-in checks the loop,
not the physics: deviations exist only where a scenario injects them.

To analyse a run recorded in Isaac Sim, run the bundle from
`results/twin-loop/bundle/` with the brain and the bridge (see
`examples/omniverse-assets/warehouse_sim/README.md`) and pass the log back:

```bash
python3 warehouse_brain.py --layout <bundle>/warehouse_layout.json            # terminal 1
/isaac-sim/python.sh run_warehouse_sim.py --layout <bundle>/warehouse_layout.json \
    --scene <bundle>/warehouse_simulation.usda \
    --observe-out observations.jsonl --headless --max-seconds 60              # terminal 2
npm run twin-loop -- --observations observations.jsonl
```

A run recorded in Unity (`examples/unity-warehouse`, with `-authored` set to
`results/twin-loop/bundle/authored.jsonl`) is analysed the same way. A
60-second kinematic Unity run and the stand-in's `clean` run give the same
findings: no offsets, drifts or runtime-only rule violations. Both robots
travel 71.4 to 71.7 m and stay on the walkways in every sample. Sample by
sample, each robot's Unity position stays within about 0.3 m of its stand-in
position; Unity steps 30 times a second
against the controller's own clock, the stand-in 10 times in lockstep. This
comparison was recorded before the robots gave way by priority. Now
`Mobile Robot Resource #2` (`Priority` 2) gives way to `Mobile Robot Resource`,
and in the stand-in's `clean` run the robots travel 71.4 m and 69.2 m.
A Unity run also records the behaviour steps of each robot. In a 60-second
kinematic Unity run, each robot fires `Picked up` at about 36 s, as in the
stand-in's `clean` run.

The log records the fingerprint of the generated bundle it ran against; the
script refuses a log recorded against a different generation of the model and
names the generated files that differ. A log may be read from anywhere,
including `results/twin-loop/`, which the script cleans only after reading it.

### Check a run from your Studio project

1. Go to **Code Generation**, generate the scene, and select **Download All**.
   Unzip the download and keep its folders together.
2. In **Models**, use **Export Model** to save the model as JSON. In
   **Metamodels**, use **Export (JSON or Ecore)** and choose **JSON**.
   Keep the versions used for the generation.
3. In `benchmarks/`, run:

   ```bash
   npm run twin-loop -- --observations observations.jsonl \
     --bundle ./generated-artifacts --model model.json --metamodel metamodel.json
   ```

4. Open the same project in Studio. In **Simulation Results**, import
   `results/twin-loop/external/report.json` and save it.

If your configuration uses other scene or layout names, pass `--scene` and
`--layout` with paths relative to the unzipped folder. The defaults are
`warehouse_simulation.usda` and `warehouse_layout.json`.

If you have the generator configuration JSON used for **Import Configuration**,
pass it with `--configuration`. The script names the template for each file it
can reproduce byte for byte. The report flags deviations with no template
information.

Run `npm run test:twin-loop` to test this workflow with a changed model.

Outputs: `results/twin-loop.json`, `results/twin-loop.md`, and per-scenario
`report.json`, `report.md`, `observations.jsonl`, and `reconciled-model.json`
in `results/twin-loop/`. Expected runtime: about 5 seconds.

To review the rack-clearance violation in Studio, open a project with the Smart
Warehouse starter. In **Simulation Results**, import and save
`results/twin-loop/runtime-drift/report.json`. Open **Storage rack aisle width**
to review the violation at 20 seconds and compare designed and observed poses.
Click **Locate in 3D** on **Storage Rack #2** to select and center the rack in a
view of the project model. Under **Behaviour steps**, each robot has a timeline
of the transitions it fired. Click **Open transition** to select the transition
in a 2D view of the robot's behaviour.

## AR package

```bash
cd benchmarks && npm run ar-package
```

Generates the Smart Warehouse AR configuration
(`examples/codegen-projects/smart-warehouse-ar-project.json`) for the bundled
model, then checks `warehouse_ar.usdz` with Pixar's `usdchecker --arkit
--strict` and by loading it with Apple's RealityKit (the framework behind AR
Quick Look; `lib/realitykit-check.swift`, compiled with `swiftc`), and
`warehouse_ar.glb` with the Khronos glTF validator from the backend's
development dependencies. A missing `usdchecker` or `swiftc` is reported as
skipped; any failed check makes the script exit non-zero. RealityKit should
report 154 model parts and a scene of about 0.80 × 0.06 × 0.60 m at the default
1:100 scale.

Outputs: `results/ar-package.json`, `results/ar-package.md`, and the generated
files in `results/ar-package/`. Expected runtime: about 5 seconds on an M2 Mac,
most of it compiling the RealityKit check.

## AR replay

```bash
cd benchmarks && npm run ar-replay                       # results/twin-loop/clean/observations.jsonl
cd benchmarks && npm run ar-replay -- <observations.jsonl>
```

Plays a run recording of the bundled Smart Warehouse model over the Smart
Warehouse AR scene and writes `warehouse_replay.usdz` and
`warehouse_replay.glb`. Every element that moved is resampled to 30 frames per
second. The script checks the `.usdz` with `usdchecker --arkit --strict` and in
RealityKit, where every moving element must carry its own clip as long as the
run, and the `.glb` with the Khronos glTF validator, which must find one
animation. Run `npm run twin-loop` first for the default recording.

Outputs: `results/ar-replay.json`, `results/ar-replay.md`, and the files in
`results/ar-replay/`. Expected runtime: about 5 seconds.


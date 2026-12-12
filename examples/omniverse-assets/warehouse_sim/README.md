# Warehouse Simulation (Isaac Sim + external MAS brain)

A decoupled, MAS-style warehouse navigation demo, mirroring the Visual Components
architecture where the WarehouseMAS runs as a separate process and talks to the
simulator over OPC UA.

- **Simulator** (`run_warehouse_sim.py`, runs inside Isaac Sim): opens the
  generated layered USD scene (or builds an equivalent scene), applies runtime
  physics opinions in a non-destructive session layer, and drives the robots.
  Contains **no planning logic**. Each
  frame it writes each robot's `Location` and reads its `Target` over OPC UA.
- **Brain** (`warehouse_brain.py`, standalone process): the multi-agent
  controller. Hosts the OPC UA server, reads `Location`, plans with `nav.py`
  (A* global paths + local reciprocal collision avoidance), coordinates tasks
  (ferrying between pickups and drop-offs), and writes `Target`.
- **Planner** (`nav.py`): engine-independent A* + dynamic-window avoidance.
- **Layout** (`warehouse_layout.json`): the model data, produced by the
  "Generate Warehouse Layout" code generation template from a Smart Warehouse
  model. Both processes read the same file. Every spatial record carries
  `[x, y, z]` in the declared units, with `z` the base elevation, and a `yaw`
  in degrees. The `walkways` group lists the pathway areas. If the layout has
  walkways, the brain plans and avoids on them only. It refuses to start if a
  robot, pickup, drop-off or charger is not on a walkway. Without walkways, the
  brain can use the floor outside no-go areas.

Inspection drones are rendered at their modeled X/Y/Z/yaw pose and receive a
kinematic rigid body so gravity does not move them. They are intentionally absent
from the ground navigation grid and OPC UA robot loop: this phase demonstrates
aerial placement, not flight dynamics or 3D path planning.

## OPC UA node contract

Namespace `urn:warehouse:mas`. Robots are `Robot1..RobotN` (the WarehouseMAS
1-indexed scheme). Node string identifiers:

| Node | Type | Writer | Meaning |
| --- | --- | --- | --- |
| `Robot{n}/Location` | Double[3] | simulator | `[x, y, headingDeg]`, metres |
| `Robot{n}/Target` | Double[3] | brain | `[x, y, speed]`, the next point to drive toward |
| `Robot{n}/State` | String | brain | `to_pickup` / `to_dropoff` / `to_charge` / `charging` |
| `Robot{n}/HasProduct` | Boolean | brain | true while carrying a product to the drop-off |
| `Robot{n}/BatteryLevel` | Double | brain | battery percent; drains while moving |

This is the same state-out / command-in split the Visual Components connectivity
config uses (SimulationToServer / ServerToSimulation variable groups), and the
same `Robot{n}/Location`, `/Target`, `/State`, `/HasProduct`, and
`/BatteryLevel` node names.

## Layered scene and robot control modes

The Omniverse code generation project now emits four directly composable files:

- `warehouse_layout.usda`: model transforms and render-neutral floor;
- `warehouse_assets.usda`: portable relative asset references;
- `warehouse_physics.usda`: `PhysicsScene`, material, static proxy colliders,
  robot bodies with the model's mass, and separate kinematic drone proxy colliders;
- `warehouse_simulation.usda`: root layer composing the other three.

The download from Studio holds an `omniverse-assets` folder beside those layers,
with every asset they refer to and `asset-manifest.json`. The bridge uses that
folder by default (the one beside `--layout`, else this repository's
`examples/omniverse-assets`). The default robot is the normalized MIT-licensed
NVIDIA F1TENTH asset; its manifest entry names the articulation root and the
left/right joint paths. Robot mass and wheel radius and separation come from the
model, through `massKg`, `wheelRadiusM`, and `wheelSeparationM` in
`warehouse_layout.json`; the constants in `run_warehouse_sim.py` are fallbacks
for older layouts.

The bridge exposes three runtime modes:

| Arguments | Behavior |
| --- | --- |
| default / `--control-mode kinematic` | PhysX kinematic body; target commands update the transform |
| `--control-mode dynamic` | dynamic rigid body; target commands set linear/angular velocity |
| `--articulation` | dynamic differential-drive articulation; target commands set wheel drives |

Runtime changes are authored into the stage session layer. Add
`--save-runtime-layer warehouse_runtime.usda` to export those overrides without
modifying any generated source layer.

The brain drains `BatteryLevel` as a robot moves and, when it drops below the
robot's `lowBattery` threshold (from the model), routes the robot to the nearest
charging station and recharges at its `chargeRate` before resuming tasks.
The Smart Warehouse starter shows this cycle as the state machine
`Default robot cycle`, with the same state names. The brain does not read
behaviour models yet: it always runs this cycle.

Each robot's speed limit and the least distance between robot centres also come
from the model: `maxSpeedMps` from `MaxSpeed` (mm/s) and `safeDistanceM` from
`SafeDistance` (mm). The brain keeps robot centres at least `safeDistanceM`
apart, and never closer than two robot radii.

Each walkway can carry two traffic rules from the model:

- `direction` from `Direction`: `Both` (the default), `Forward` or `Backward`.
  `Forward` points along the walkway's `Length`, in the direction of its
  rotation; at rotation 0 it is the +X direction. On a one-way walkway a robot
  may cross or drive with the direction, never against it.
- `speedLimitMps` from `SpeedLimitMmPerS` (mm/s). A robot slows down before it
  enters the walkway and keeps the limit inside it. Where walkways overlap, the
  lowest limit and every one-way rule apply.

A `NoGoArea` marks a part of the floor that robots must avoid. The layout lists
these areas in `noGoAreas`. New layouts give all positions and sizes in metres.
The brain still reads earlier layouts with positions and sizes in millimetres.
It blocks each grid cell that touches a closed area and keeps the robot's radius
clear of it. The red marking has no collider or rigid body.

If a trip cannot keep the walkway directions and avoid closed areas, the brain
refuses to start and names the trip.

## Run it

Both programs need `asyncua`. Install it with the Python that runs each
program. On the Brev Kit Launchable, use `/isaac-sim/python.sh` for both:

```bash
/isaac-sim/python.sh -m pip install asyncua
```

The [Brev walkthrough](https://github.com/micss-lab/SpatialDSLStudio/blob/main/docs/user-guide/end-to-end-omniverse.md#step-5-start-isaac-sim-on-nvidia-brev)
covers the Kit Launchable, the streaming ports, and the `/workspace` upload
folder. On Brev, accept the license with `export ACCEPT_EULA=Y` in the bridge
terminal. Set `PRIVACY_CONSENT=Y` only if you choose to share usage data with
NVIDIA. Stop the static viewer's Isaac Sim process before you start the bridge.

Use the default kinematic mode for the warehouse example on Isaac Sim 6.2.0.
The articulation run on 6.2.0 left the robots in place. Dynamic mode still
needs a run on that version.

1. Generate the code from your model with the Smart Warehouse Omniverse
   configuration and download it. The download carries this folder as
   `omniverse-assets/warehouse_sim/`, so run the commands below from there with
   `--layout ../../warehouse_layout.json` and `--scene
   ../../warehouse_simulation.usda`. In the repository, this folder also holds a
   sample `warehouse_layout.json`.
2. Start the brain. On Brev, use `/isaac-sim/python.sh` in place of `python3`:
   ```bash
   python3 warehouse_brain.py --layout warehouse_layout.json
   ```
3. Start the simulator inside Isaac Sim:
   ```bash
   /isaac-sim/python.sh run_warehouse_sim.py \
       --layout warehouse_layout.json \
       --scene /path/to/warehouse_simulation.usda \
       --endpoint opc.tcp://127.0.0.1:4840/warehouse/mas
   ```
   Add `--headless --max-seconds 60` for a headless run. On a machine with no
   screen, such as a cloud GPU, add `--livestream --realtime` to watch the run in
   a WebRTC streaming client at the speed it is simulated. Add either
   `--control-mode dynamic` or `--articulation` to exercise PhysX control.

The robots keep to the walkways, plan paths around the racks and dock, and
yield to each other at crossings; the brain reassigns pickup/drop-off goals as
they arrive.

## Recording a run

Every prim of a generated layered scene carries the ID of the model element it
was generated from (`spatialDsl:elementId`), and so does every record of a
generated `warehouse_layout.json` (`id`). Add `--observe-out observations.jsonl`
(and optionally `--observe-hz`, default 2) to the simulator command to record
the world pose of every stamped prim while the scene runs. It needs `--scene`,
because only generated prims carry the stamp.

The log is JSON Lines: a header naming the source, a fingerprint of the
generated files the run used (`--layout`, the `--scene` root layer, and its
sublayers), and the elements the simulator drives, then one record per element
per sample (`t`, `elementId`, `prim`, `x`, `y`, `z` in metres, `yaw` in
degrees). `observe.py` documents the format.

`run_standin_sim.py` writes the same log without Isaac Sim, a GPU, or OPC UA:
the brain drives the robots kinematically, everything else stays at its
authored pose, and `--disturb "NAME:DX,DY[,DZ[,DYAW]]@T"` displaces an element
at a chosen time (for a robot, the brain sees the displaced pose too). Its
`--authored` input is `observe.py snapshot --scene ... --layout ...` taken from
the same bundle as `--layout`. `benchmarks/README.md` (Twin loop) describes how a log is
lifted back onto the model and checked against its spatial rules.

## Tests

Pure-Python, no Isaac Sim or OPC UA needed:

```bash
python3 -m unittest test_nav test_brain test_runtime_modes test_layout test_observe
```

- `test_nav.py`: A* routes around obstacles / returns None when walled off;
  paths keep to drivable areas, rotated ones included; robots (head-on and a
  4-way crossing) avoid each other, keep their safe distance, and still reach
  goals; a robot goes the long way round instead of against a one-way lane,
  and keeps a lane's speed limit.
- `test_brain.py`: the brain's state-out / command-in control loop makes robots
  ferry tasks and keep clearance, exercising the exact contract OPC UA carries;
  robots stay on the walkways and keep their directions and speed limits, a
  goal off every walkway, an unknown direction and a trip with no route are
  named, and each robot uses the speed and safe distance of the model.
- `test_runtime_modes.py`: rigid/articulation control math, manifest-provided
  joint paths, mass and wheel geometry from the model, and the bundle's asset
  folder.
- `test_layout.py`: millimetre-to-metre XYZ scaling, exact 4.5 m/0 m drone base
  elevations, and separation from the ground obstacle set.
- `test_observe.py`: the observation log format, the stand-in (only robots
  move; a disturbance displaces its element from its time on), and reading the
  stamp, pose, and authoring layer from a USD stage (skipped without pxr).

## Other simulators

[`examples/unity-warehouse`](https://github.com/micss-lab/SpatialDSLStudio/tree/main/examples/unity-warehouse) runs the same
brain and node contract in Unity, builds the scene from
`warehouse_layout.json`, and writes the same observation log.

## Swapping the transport

`nav.py` and the `WarehouseMAS` class have no transport dependency. To use ROS 2
or a raw socket instead of OPC UA, replace the `serve()` function in
`warehouse_brain.py` and the OPC UA client block in `run_warehouse_sim.py`; the
`Location` / `Target` contract stays the same.

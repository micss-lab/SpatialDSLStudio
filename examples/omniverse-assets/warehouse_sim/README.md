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
  (A* global paths + local reciprocal collision avoidance), runs each robot's
  behaviour (by default, ferrying between pickups and drop-offs), and writes
  `Target`.
- **Link** (`brain_link.py`): the simulator's side of the OPC UA link. A brain in
  another program or language can replace `warehouse_brain.py`, see
  [Your own brain](#your-own-brain).
- **Quick simulator** (`run_standin_sim.py`): moves the robots without Isaac Sim
  and without physics.
- **Planner** (`nav.py`): engine-independent A* + dynamic-window avoidance.
- **Behaviour** (`behaviour.py`): the robot behaviour nets that the brain runs.
- **Dispatch** (`dispatch.py`): gives each robot a task from the model.
- **Layout** (`warehouse_layout.json`): the model data, produced by the
  "Generate Warehouse Layout" code generation template from a Smart Warehouse
  model. Both processes read the same file. Every spatial record carries
  `[x, y, z]` in the declared units, with `z` the base elevation, and a `yaw`
  in degrees. The `walkways` group lists the pathway areas. If the layout has
  walkways, the brain plans and avoids on them only. It refuses to start if a
  robot, pickup, drop-off or charger is not on a walkway. Without walkways, the
  brain can use the floor outside no-go areas.

Racks, docks, conveyors, output locations and charging stations are solid: the
generated physics layer gives each one a collider, and the Unity sample does
the same. The brain blocks the floor area of each one, from its `length`,
`width` and `yaw`, and adds the robot radius. The radius comes from the `length`
and `width` of the largest robot, or is 0.7 m if the layout has no robot size.
A robot that the brain
sends to a station stops beside it, at the nearest point with free floor all
round it, so the robot has room to turn and leave. That point must join the
free floor next to the station. If no such point has that room, the robot
stops at the nearest free point. `Arrived` fires when the robot is within 1 m
of the point. A station without `length` and `width` is a point that robots
drive onto. When a robot is on blocked floor, for example when it starts next
to a station or a physics engine pushes it, it moves only back to free floor.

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
| `Robot{n}/State` | String | brain | the behaviour place or state that holds the robot; by default `to_pickup` / `to_dropoff` / `to_charge` / `charging` |
| `Robot{n}/HasProduct` | Boolean | brain | true from a `Pick` action to the next `Drop` action |
| `Robot{n}/BatteryLevel` | Double | brain | battery percent; drains while moving |
| `Robot{n}/Steps` | String[] | brain | the robot's most recent behaviour steps, oldest first, at most 32 |

This is the same state-out / command-in split the Visual Components connectivity
config uses (SimulationToServer / ServerToSimulation variable groups), and the
same `Robot{n}/Location`, `/Target`, `/State`, `/HasProduct`, and
`/BatteryLevel` node names. `Robot{n}/Steps` is not in the Visual Components
configuration.

The simulator needs `Location` and `Target`. It uses the other nodes when the
brain has them.

### Your own brain

A brain is a program in any language that hosts these nodes. The program that
starts it gives it two environment variables:

- `STUDIO_LAYOUT`: the path of `warehouse_layout.json`;
- `STUDIO_OPCUA_ENDPOINT`: the address at which the brain hosts its server.

Test it from the folder of the download with
`python3 omniverse-assets/warehouse_sim/run_standin_sim.py --brain "python3 my_brain.py"`.
In Python, a class with `robots` and `update` can use the server of
`warehouse_brain.py` through `main(YourBrain)`. The Unity sample works with the
same brain.

### Behaviour steps

Each entry of `Robot{n}/Steps` is a JSON object string, for example
`{"behaviourId":"default","from":"default/to_pickup","seq":1,"to":"default/to_dropoff","transitionId":"default/picked-up"}`.
`seq` counts the robot's steps from 1 since the brain started. The other
fields are the model element IDs of the step (see [Robot behaviour](#robot-behaviour)).
The brain updates the node at each control step in which the robot fires a
transition. A simulator that reads the node less often than the brain updates
it still gets every step, unless the robot fires more than 32 steps between two
reads.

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
for older layouts. The bridge prints a warning if the robot asset is more than
20% longer, shorter, wider or narrower than the robot in the model.

The bridge exposes three runtime modes:

| Arguments | Behavior |
| --- | --- |
| default / `--control-mode kinematic` | PhysX kinematic body; target commands update the transform |
| `--control-mode dynamic` | dynamic rigid body; target commands set linear/angular velocity |
| `--articulation` | dynamic differential-drive articulation; target commands set wheel drives |

Runtime changes are authored into the stage session layer. Add
`--save-runtime-layer warehouse_runtime.usda` to export those overrides without
modifying any generated source layer.

The brain drains `BatteryLevel` as a robot moves, and does not drain it while
the robot charges.

## Robot behaviour

Each robot follows a behaviour from the model. The layout template translates
the robot's own `behaviour` (a state machine or a Petri net), or else the
behaviour with `Default`, into a Petri net. It writes the nets in `behaviours`,
and each robot names its net in `behaviour`. All IDs in a net are model element
IDs. If a robot has no `behaviour`, the brain runs its built-in default net,
which is the cycle of the starter's `Default robot cycle`:

1. `to_pickup`: drive to the pickup. When the robot arrives, it picks a
   product and goes `to_dropoff`.
2. `to_dropoff`: drive to the drop-off. When the robot arrives, it drops the
   product and goes `to_pickup` for the next task or pickup.
3. From `to_pickup` or `to_dropoff`, when `BatteryLevel` is at or below the
   robot's `lowBattery` threshold, the robot goes `to_charge`, to the nearest
   charging station.
4. `charging` starts when the robot arrives, at the robot's `chargeRate`. At
   95% of the capacity, the robot goes `to_pickup` again.

The brain runs the nets as follows:

- Each robot is one token. The robot tokens start in the place with
  `robotStart`. At the start, each robot drives to the pickup of its first
  task, or else to its first pickup.
- A place with `initialTokens` above 0 holds shared tokens, such as a free
  charger. Robots that use the same net share them. In the starter's `Shared
  charger` net, the place `Charger free` holds one token, so only one robot at a
  time can go to the charger and charge.
- A transition fires when its guard is true, its input places hold enough
  tokens, and its output places stay at or below their `capacity`. Each
  transition moves one robot token, from one robot place to one robot place.
- The brain checks the nets two times in each control step: after it reads
  the poses and the battery, and after it plans the motion, when it knows which
  robots arrived. At each check, a robot fires at most one transition, the
  first one in model order that can fire.
- The brain records each fired transition in `WarehouseMAS.fired`: the time,
  and the model element IDs of the robot, the behaviour, the transition, and
  the places (or states) the robot leaves and enters. It also sends each
  robot's most recent steps in `Robot{n}/Steps`. The stand-in, the Isaac Sim
  bridge and the Unity sample write each step to the observation log as a
  transition record (see [Recording a run](#recording-a-run)).

| Guard | True when |
| --- | --- |
| empty | always |
| `Arrived` | the robot is at its target |
| `BatteryLow` | `BatteryLevel` is at or below `lowBattery` |
| `BatteryFull` | `BatteryLevel` is at or above 95% of the capacity |
| `HasProduct`, `NoProduct` | the robot carries a product, or not |

| Action | What the robot does |
| --- | --- |
| `GoToPickup` | drives to the transition's `params.pickup`, else to the pickup of the robot's task, else (with no tasks in the layout) to its next pickup in turn |
| `GoToDropoff` | drives to the transition's `params.dropoff`, else to the drop-off of the robot's task, else to the drop-off of its current pickup |
| `GoToCharger` | drives to the transition's `params.charger`, else to the nearest charger; with no charger in the layout, the transition cannot fire |
| `Pick`, `Drop` | takes a product, or delivers it; `Drop` also ends the robot's task, or moves the robot to its next pickup |
| `Charge` | stops and charges |
| `Wait` | stops until the next `GoTo` action |
| `GiveWay` | gives way now if a robot with a lower `priority` is nearer than `collisionThresholdM` (see [Tasks and giving way](#tasks-and-giving-way)) |

The brain refuses to start, with a message that names the element, if a
transition has a guard or action outside these tables, if it goes to a pickup,
drop-off or charger that is not in the layout, or if it does not move exactly
one robot token. It also refuses a net without exactly one start place, and a
robot whose `behaviour` is not in `behaviours`.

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

### Tasks and giving way

The layout carries the model's `Task` elements in `tasks`, in generation order,
which is also the order of `TASKS` in the Visual Components `Config.java`.
Each task has a `pickup`, a `dropoff`, a `priority` and an optional `robot`
(from `assignedTo`), all as model element IDs. The `WarehouseController` is in
`controllers`, with its `dispatchPolicy` and the `robots` it controls. The
dispatcher in `dispatch.py` gives a robot a task when its `GoToPickup` action
runs and it has no task:

| `dispatchPolicy` | What happens first |
| --- | --- |
| `nearest-first` (the default) | the free robot and the waiting task with the shortest way between them |
| `priority-first` | the waiting task with the lowest `priority` number, for the nearest free robot |
| `fifo` | the task that has waited longest, for the nearest free robot |

Ties go to the task that has waited longest. A task with a `robot` goes only to
that robot; a task without one goes to a robot that the controller controls,
or to any robot if it lists none. A robot keeps its task until a `Drop`
action. Then the task waits at the end of the queue, and robots that already
wait for a task ask first. A robot without a task stops, and its `Arrived`
guard stays false, until a task is free. `WarehouseMAS.dispatch.dispatched`
records each task a robot takes. The brain refuses to start, with a message
that names the element, if the layout has more than one controller, an unknown
`dispatchPolicy`, or a task whose pickup, drop-off or robot is not in the
layout. A layout without tasks runs as before: each robot takes the pickups in
turn.

Robots give way by priority, as the Visual Components robot script does. Each
robot has `priority` (from `Priority`), `collisionThresholdM` and
`avoidanceOffsetM` (from `CollisionThreshold` and `AvoidanceOffset` in mm).
Without them, the brain uses the script's values: 999, 2.8 m and 1.5 m. At
each control step, before it plans the motion, the brain checks each moving
robot. If a robot with a lower `priority` number is nearer than the robot's
`collisionThresholdM`, the robot drives `avoidanceOffsetM` to the side, square
to the line towards that robot and against its heading (`nav.side_step`). It
waits there until no robot with a lower number is nearer than
`collisionThresholdM`, and then continues to its target. While it gives way,
its `Arrived` guard is false, and a `GoTo` action changes only the target it
continues to. Robots with the same `priority` do not give way; the avoidance in
`nav.py` keeps them apart. The Visual Components script uses the same values
from `RobotLocation.json` and the same rule to continue.

## Run it

Both programs need `asyncua` (tested with 1.1.8, 2.2.0 and 3.0.1). Install it
with the Python that runs each program. On the Brev Kit Launchable, use `/isaac-sim/python.sh` for both:

```bash
/isaac-sim/python.sh -m pip install asyncua
```

The [Brev walkthrough](https://github.com/micss-lab/SpatialDSLStudio/blob/main/docs/user-guide/end-to-end-omniverse.md#step-5-start-isaac-sim-on-nvidia-brev)
covers the Kit Launchable, the streaming ports, and the `/workspace` upload
folder. On Brev, accept the license with `export ACCEPT_EULA=Y` in the bridge
terminal. Set `PRIVACY_CONSENT=Y` only if you choose to share usage data with
NVIDIA. Stop the static viewer's Isaac Sim process before you start the bridge.

All three runtime modes run the warehouse example on Isaac Sim 6.2.0. The
kinematic mode is the default and the simplest. In the articulation mode the
robots turn on the spot before they drive off, so they arrive a little later.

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

A record with a `kind` is not a pose, and readers skip each kind they do not
use. The log has a record of kind `transition` for each behaviour step that the
brain fires: `t`, `robotId`, `behaviourId`, `transitionId`, and the places
`from` and `to`, all model element IDs. Logs without these records load as
before. The stand-in takes the steps from the brain directly. The Isaac Sim
bridge and the Unity sample read each robot's `Robot{n}/Steps` after each
exchange with the brain, and write each step with a `seq` that they have not
written yet. The time `t` of such a step is the simulator's own simulated time
at that read, on the same clock as the poses. If steps left the window before
the simulator read them, because the simulator fell behind the brain, the
simulator prints one warning with the number of lost steps.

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
python3 -m unittest test_nav test_brain test_dispatch test_runtime_modes test_layout test_observe test_opcua
```

`test_opcua` needs `asyncua` and is skipped without it. With the benchmark
tools set up, run it with `../../../benchmarks/.venv/bin/python -m unittest test_opcua`.

- `test_nav.py`: A* routes around obstacles / returns None when walled off;
  rotated obstacles block the cells they touch; paths keep to drivable areas,
  rotated ones included; the stop point for a solid station has room and joins
  the floor next to it; robots (head-on and a 4-way crossing) avoid each other,
  keep their safe distance, and still reach goals; a robot on blocked floor
  goes back to free floor; a robot goes the long way round instead of against
  a one-way lane, and keeps a lane's speed limit.
- `test_brain.py`: the brain's state-out / command-in control loop makes robots
  ferry tasks and keep clearance, exercising the exact contract OPC UA carries;
  robots stay on the walkways and keep their directions and speed limits, a
  goal off every walkway, an unknown direction and a trip with no route are
  named, and each robot uses the speed and safe distance of the model; racks,
  docks and stations block the floor, and robots pick up and drop off beside
  solid stations, in a stand-in where a station stops a robot as a collider
  does (the starter too, with the Unity sample layout); the
  `Robot{n}/Steps` window counts each robot's steps and keeps the last 32,
  oldest first.
- `test_dispatch.py`: each dispatch policy, tasks assigned to one robot or
  limited to the controlled robots, a robot that waits for a free task, the
  messages for a controller or task the brain cannot use, and a robot with a
  higher `priority` number that steps aside, does not arrive while it gives
  way, and then continues.
- `test_runtime_modes.py`: rigid/articulation control math, heading from the
  simulated pose, manifest-provided joint paths, mass and wheel geometry from
  the model, and the bundle's asset folder.
- `test_layout.py`: millimetre-to-metre XYZ scaling, exact 4.5 m/0 m drone base
  elevations, and separation from the ground obstacle set.
- `test_observe.py`: the observation log format, the stand-in (only robots
  move; a disturbance displaces its element from its time on; each behaviour
  step becomes a transition record that pose readers skip), the steps a
  simulator reads from `Robot{n}/Steps` (each new step written once, one
  warning for lost steps), and reading the stamp, pose, and authoring layer
  from a USD stage (skipped without pxr).
- `test_opcua.py`: the brain's OPC UA server on a free local port, with a
  client that exchanges with it as the Isaac Sim bridge does; the client moves
  the robots and records the steps the brain fires.

## Other simulators

[`examples/unity-warehouse`](https://github.com/micss-lab/SpatialDSLStudio/tree/main/examples/unity-warehouse) runs the same
brain and node contract in Unity, builds the scene from
`warehouse_layout.json`, and writes the same observation log.

## Swapping the transport

`nav.py` and the `WarehouseMAS` class have no transport dependency. To use ROS 2
or a raw socket instead of OPC UA, replace the `serve()` function in
`warehouse_brain.py` and the OPC UA client block in `run_warehouse_sim.py`; the
`Location` / `Target` contract stays the same.

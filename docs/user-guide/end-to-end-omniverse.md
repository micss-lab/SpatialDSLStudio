# End-to-End Walkthrough: Smart Warehouse to Isaac Sim on NVIDIA Brev

This walkthrough takes the Smart Warehouse sample from a model in SpatialDSL
Studio to robots driving in NVIDIA Isaac Sim on a cloud GPU.

You get a warehouse scene with pathway areas, conveyors, output locations,
charging stations, storage racks, a dock, two mobile robots, and two inspection
drones (one landed, one in the air). Studio generates it as OpenUSD files and
downloads it as one ZIP that holds every 3D model the scene uses, so it opens
without a copy of this repository. Robot mass and wheel sizes come from the
model. A separate program, the robot brain, plans the robots' routes and drives
them over OPC UA.

## Before You Start

- SpatialDSL Studio, hosted or running locally (see
  [Local Setup](../getting-started/local-setup.md) or
  [Docker Setup](../getting-started/docker-setup.md)).
- An NVIDIA account for [NVIDIA Brev](https://developer.nvidia.com/brev). NVIDIA
  bills the GPU time, so check the current price before you start an instance.
- A Chromium-based browser, for the Isaac Sim live stream.

If you do not need to watch the robots, you can run the scene without a screen
and free of charge. See [Isaac Sim on Kaggle or Google Colab](isaac-sim-notebook.md).

## Step 1: Load the Smart Warehouse Sample

**Why:** the sample gives you a ready warehouse language (the metamodel) and a
warehouse built in it (the model). Every element already has a 3D position,
rotation, and size, and the example generator configurations target this
metamodel.

**Steps:**

1. On the project list, create a project and tick `Include Smart Warehouse
   starter`. This adds the metamodel, the model `WarehouseModel`, its views, and
   the example generator configurations. Go to Step 2.
2. To add the sample to an existing project instead:
   1. `Metamodels > Import`: `frontend/src/examples/data/smart-warehouse-metamodel.json`.
   2. `Models > Import`: `frontend/src/examples/data/smart-warehouse-model.json`.
   3. `Code Generation > Configurations > Import Configuration`:
      `examples/codegen-projects/smart-warehouse-omniverse-project.json`.

See [Metamodels](metamodels.md) and [Models](models.md) for details.

## Step 2: Check the Placement in a 3D View

**Why:** the scene is generated from the placement of each element: its
position, size and rotation in the warehouse. The placement belongs to the
model element, so every view shows the element at the same place, and moving
it in one view changes the model.

**Steps:**

1. Open `Metamodels`, open the Smart Warehouse metamodel, and select the class
   `MobileRobot`. In the **Properties** tab, the **Placement** setting is 3D,
   and the built-in fields are listed below it with the mark "built in". The
   behaviour classes, such as `StateMachine`, have placement None.
2. Open `Models`, open `WarehouseModel`, and select a robot. The read-only
   **Placement** section shows its position, base elevation, rotation and size
   in millimetres and degrees.
3. Open `Views`. With the starter, open its view; otherwise click `Create View`,
   select `WarehouseModel`, and click `Add all`.
4. Click `3D Mode` and check that elements sit where you expect.
5. Drag an element to move it. Its new placement is saved to the model. The
   starter's `Warehouse View` is a floor plan: in 2D mode it draws placed
   elements from the same placement, seen from above, so it shows the move too.

This step is optional: you can generate straight from the model. See
[Placement](metamodels.md#placement) and [Views (2D and 3D)](diagrams.md).

## Step 3: Check the 3D Models and Robot Values

**Why:** two things decide what you see and how the robots move in Isaac Sim.
The generator configuration says which 3D model draws each class. The model
holds each robot's mass and wheel sizes, which the physics and the simulator
use. Check both before you generate.

**Steps:**

1. Robot values: in the model, select a mobile robot and check `MassKg`,
   `WheelRadiusMm`, and `WheelSeparationMm` (the sample uses 3.1 kg, 57 mm, and
   324 mm). Inspection drones have `MassKg`.
2. 3D models: the example configuration `Smart Warehouse Omniverse USD` already
   gives every class in the sample a 3D model. To change them, import your own
   copy of the configuration (Step 1, item 2.3), click its edit button, and
   change `3D assets (JSON)`:
   - `defaults` sets the model for a class, `overrides` for one element.
   - Paths are files of Studio's 3D model library, such as
     `warehouse-kit/storage_rack.usda`.
3. To use your own model, set the element or class appearance to
   `Custom 3D Model` and click `Upload 3D Model`. The upload takes precedence
   over the configuration. If neither supplies a model, Studio draws a box.

See [Omniverse Code Generation](omniverse-code-generation.md#3d-assets-of-a-generator-configuration)
for every field.

### Robot behaviour

The starter models what each robot does in two ways. Open the `Robot
Behaviour` viewpoint to see them. The behaviour classes come from the built-in
Behaviour library (see [Library metamodels](metamodels.md#library-metamodels)
and [Behaviour Models](behaviour-models.md)), and `MobileRobot` extends its
`BehaviourOwner`.

- **State machine.** One robot is in one state at a time. `Default robot cycle`
  is the cycle that the robot brain runs: `to_pickup`, `to_dropoff`,
  `to_charge` and `charging`. The classes are `StateMachine`, `State` (one is
  `Initial`) and `RobotTransition` (from a `source` state to a `target` state).
- **Petri net.** Places hold tokens, and each robot is a token. A transition
  fires when its input places hold enough tokens. In `Shared charger`, two
  robots share one charger: the place `Charger free` has a capacity of 1, so
  only one robot can take the charger. The classes are `PetriNet`,
  `WarehousePlace` (`Initial`, `InitialTokens`, `Capacity`, and an optional
  `charger` or `walkway`), `RobotNetTransition` and `Arc` (from a place to a
  transition or back, with a `Weight`).

`RobotTransition` and `RobotNetTransition` extend the library's `Transition`
and `NetTransition` with the links `pickup`, `dropoff` and `charger`.
`WarehousePlace` extends the library's `Place` with `charger` and `walkway`.

Each transition has a `Guard` and an `Action`. The words are the literals of
the enumerations `WarehouseGuards` and `WarehouseActions`, which the import
settings **Guard words** and **Action words** name:

| Attribute | Values |
| --- | --- |
| `Guard` | Empty (always), `Arrived` (at the target), `BatteryLow` (`BatteryLevel` at or below `LowBatteryThreshold`), `BatteryFull`, `HasProduct`, `NoProduct` |
| `Action` | A list, separated by commas, of `GoToPickup`, `GoToDropoff`, `GoToCharger`, `Pick`, `Drop`, `Charge`, `Wait`, `GiveWay` |

`GoToPickup` goes to the pickup of the robot's task, `GoToDropoff` to the
drop-off of that task, and `GoToCharger` to the nearest charger. Set the
transition's `pickup`, `dropoff` or `charger` to choose one. If the model has
no `Task` elements, `GoToPickup` goes to the robot's next pickup in turn, and
`GoToDropoff` to the drop-off of that pickup.

### Tasks and giving way

A `Task` names a `pickup` (a conveyor), a `dropoff` (an output location), a
`Priority`, and optionally the robot that does it (`assignedTo`). The
`DispatchPolicy` of the `WarehouseController` chooses the task for each robot
that needs one:

| `DispatchPolicy` | What happens first |
| --- | --- |
| `nearest-first` (the default) | the free robot and the waiting task with the shortest way between them |
| `priority-first` | the waiting task with the lowest `Priority` number, for the nearest free robot |
| `fifo` | the task that has waited longest, for the nearest free robot |

The way is the length of the route on the walkways, not a straight line.

Validation in Studio reports an error for any other `DispatchPolicy` value,
because the brain does not start with it.

A task with `assignedTo` goes only to that robot. A task without it goes to a
robot that the controller `controls`. A robot keeps its task until it drops
the product. Then the task waits for a robot again, because the conveyors keep
producing. A robot without a task stops until a task is free. The brain runs
one controller and stops before the run if the model has more.

The starter has one controller with `nearest-first` and two tasks that name no
robot, so the brain sends each robot to its nearest conveyor. The timed run on
the **Behaviours** page follows the same policy. To keep a task for one robot,
set `assignedTo`. The Visual Components `Config.java` has an empty robot name for
a task without `assignedTo`.

Robots also give way by priority, as in the Visual Components robot script.
If a robot with a lower `Priority` number comes nearer than the robot's
`CollisionThreshold` (mm), the robot drives `AvoidanceOffset` (mm) to the side
and waits there. It continues to its target when no such robot is that near.
Robots with the same `Priority` do not give way. The `GiveWay` action does the
same check at once. In the starter, `Mobile Robot Resource #2` (`Priority` 2)
gives way to `Mobile Robot Resource` (`Priority` 1) within 2.8 m.

The behaviour with `Default` set applies to every mobile robot. To give one
robot a different behaviour, set its `behaviour`. Validation checks the
structure: one initial state, a source and a target for each state
transition, arcs that join a place and a transition, and only words from the
table above.

Validation also checks what each behaviour can do before a run. It counts
the mobile robots that use the behaviour (at least 1) and follows every
situation that the robots can reach, up to 10,000 situations. The check
treats every guard as possibly true. It shows these issues on the behaviour
elements:

| Issue | Shown on | Severity |
| --- | --- | --- |
| Deadlock: no transition can fire, so the robots stop for good. The message names where the robots are and the transitions that lead there. | The state machine or Petri net | Error |
| A transition that can never fire | The transition | Error |
| A state that no robot can reach (state machines) | The state | Warning |
| A place whose tokens can grow without end | The place | Warning |
| The check stopped at 10,000 situations, so it can miss problems | The state machine or Petri net | Warning |
| A net that the robot brain cannot run, for example a transition without one arc of weight 1 from a place that holds robots and one to such a place | The place or the transition | Error |

The two starter behaviours show no issues. For example, if two robots each
take one of two chargers and then wait for the other charger, validation
reports a deadlock.

To follow a behaviour yourself, open its view and click **Run behaviour**. You
fire one transition at a time and see the tokens on each state or place. See
[Run a behaviour step by step](diagrams.md#run-a-behaviour-step-by-step).

Behaviours have no 3D position. The 3D view and the generated scene leave
them out. The generated `warehouse_layout.json` holds each robot's behaviour,
translated into a Petri net with the model element IDs, and the robot brain
follows it. In a Petri net, a place with `InitialTokens` holds shared tokens,
such as a free charger; the other places hold robots. If the layout has no
behaviour for a robot, the brain runs the default cycle above. The brain stops
before the run if a guard or action is not in the table, and names the
transition. See the
[warehouse simulation README](../../examples/omniverse-assets/warehouse_sim/README.md#robot-behaviour)
for how the brain runs the nets.

## Step 4: Generate and Download the Bundle

**Why:** generation turns the model into the files Isaac Sim opens and the
robot brain reads. `Download All` puts them, with every 3D model they use, in
one ZIP.

**Steps:**

1. Open `Code Generation`.
2. Under `Generator Configuration`, select `Smart Warehouse Omniverse USD` (or
   your copy) and click `Generate Code`.
3. In `Generated Files`, read any warnings at the top. The sample shows one:
   `The uploaded 3D model charging_station.glb of class ChargingStation: surface bump textures (normal maps) with a strength other than 1 were left out`.
   The charging station keeps its colours and its other textures. Other
   warnings name a class drawn as a box, a 3D model file that could not be
   found, or robot wheel sizes that differ from the robot's 3D model.
4. Click `Download All`. The ZIP holds:

   | File | What it is |
   | --- | --- |
   | `warehouse_simulation.usda` | The scene to open; it stacks the three layers below |
   | `warehouse_layout.usda` | Where each element is |
   | `warehouse_assets.usda` | Which 3D model draws each element |
   | `warehouse_physics.usda` | Physics: colliders, masses, friction |
   | `warehouse_layout.json` | The layout and robot values, read by the robot brain and the simulator bridge |
   | `generate_warehouse_usd.py` | Older one-file scene builder, kept for compatibility |
   | `omniverse-assets/` | Every 3D model the scene uses, and `asset-manifest.json` listing which model draws which class |
   | `omniverse-assets/warehouse_sim/` | The robot brain and the simulator bridge, the programs that run the robots |

Keep the files together: the scene finds its 3D models in the
`omniverse-assets/` folder beside it. See [Code Generation](code-generation.md).

The starter's **Closed Inspection Area** is a `NoGoArea`. It appears as a
transparent red marking. It has no collider, so it does not change the physics
scene. The brain uses the area's position, size and rotation to keep the robots
out. To add another, select **No-go Area** in the **Warehouse Floor Plan**.

In the floor plan, open **Validation** and select **Validate view**. The **Warehouse
routes** rule checks trips between robots, pickups, drop-offs and chargers.
Open a finding to locate the elements involved. Racks, docks, conveyors, output
locations and charging stations are its obstacle classes, because the physics
scene gives each one a collider. A trip to a solid station ends beside it,
where the brain stops the robot. To set up this rule in a different metamodel,
choose **Reachable on walkways** in **Spatial Rules** and select the classes
that take part in each trip. Put each class that has a collider in the
simulator in **Obstacle classes**.

### Optional: Check the Files Before Using a GPU

**Why:** catching a broken file now is cheaper than finding it on a paid GPU
instance.

**Steps:** with OpenUSD's tools installed, in the unzipped folder run:

```bash
usdchecker warehouse_simulation.usda
python3 -m py_compile generate_warehouse_usd.py
```

No output from the second command means the script is well formed. The scene
builder needs the OpenUSD Python modules (`pxr`) to run.

## Step 5: Start Isaac Sim on NVIDIA Brev

1. Go to [NVIDIA Brev](https://developer.nvidia.com/brev), click `Get Started`,
   and sign in with your NVIDIA account.
2. Deploy the [Isaac Launchable](https://github.com/isaac-sim/isaac-launchable).
   Select **Kit**. The default **Kitless** image omits Isaac Sim.
3. Choose a machine with at least 32 GiB of system RAM. The sample ran on an
   AWS L4 with 32 GiB of system RAM in the Isaac Lab 3.0.0 Kit image.
   NVIDIA tested this Launchable on AWS. [Isaac Sim requirements](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/installation/requirements.html)
4. For a custom Launchable, add a Secure Link named `isaac` on port `80`.
   In the **TCP/UDP ports** tab, add the streaming ports `1024`, `47998`,
   and `49100`.
5. When setup finishes, open the Secure Link and start a terminal in VS Code.
   Check that `/isaac-sim/python.sh` and `/isaac-sim/runheadless.sh` exist.

If your custom Launchable fails to set up, check the Brev **Logs** tab. If the
setup did not clone the repository, run these commands in a terminal on the
Brev host, such as the Jupyter terminal if you enabled it:

```bash
git clone https://github.com/isaac-sim/isaac-launchable
cd isaac-launchable/isaac-lab
./setup.sh kit
```

If the clone already exists, start with `cd`. Wait for the setup and its
streaming test to exit. Then open the Secure Link. For a manual deployment, follow the
[separate NVIDIA Brev guide](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/installation/install_advanced_cloud_setup_brev.html).

## Step 6: Put the Bundle on the Instance

**Why:** the bundle holds everything the run needs: the scene, its 3D models,
and the robot brain and simulator bridge in `omniverse-assets/warehouse_sim/`.

**Steps:**

1. Drag the ZIP into the VS Code Explorer at `/workspace`. In the VS Code
   terminal, unzip it to `/workspace/warehouse-bundle`. Keep its folders intact.
2. In the same terminal, install `asyncua`, the OPC UA library that both
   programs use:

   ```bash
   /isaac-sim/python.sh -m pip install asyncua
   ```

## Step 7: Open the Scene

**Why:** before you run robots, check that the scene opens complete: every 3D
model found, and every element where the model puts it.

**Steps:**

1. After you accept the NVIDIA license, start Isaac Sim in the VS Code terminal.

   ```bash
   export ACCEPT_EULA=Y
   /isaac-sim/runheadless.sh
   ```

   Set `PRIVACY_CONSENT=Y` only if you choose to share usage data with NVIDIA.
   [Isaac Sim container settings](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/installation/install_container.html#environment-variables)

2. Wait for `app ready`. The first start can take several minutes.
3. Open the VS Code Secure Link address with `/viewer` in place of its path.
4. In the viewer, choose **File > Open**. Open
   `/workspace/warehouse-bundle/warehouse_simulation.usda`.
5. Select `/World` and press **F** in the viewport. Check the racks, conveyors,
   and robots.
6. Press **Ctrl+C** in the terminal that runs `runheadless.sh`. On the 32 GiB
   machine, run one Isaac Sim process at a time.

The Launchable does not put `usdchecker` on the terminal's command path.
Use the local check in Step 4 if you have the OpenUSD tools. In Isaac Sim,
standalone Python scripts must start `SimulationApp` before they import `pxr`.

## Step 8: Run the Live Simulation

**Why:** this makes the robots work. The robot brain runs as its own program
and talks to the simulator over OPC UA, the same split the Visual Components
setup uses: the brain plans routes and assigns tasks, the simulator bridge only
moves the robots. Both read `warehouse_layout.json` from your bundle, so they
use the model's layout and robot values.

**Steps:**

1. In one VS Code terminal, start the brain:

   ```bash
   cd /workspace/warehouse-bundle/omniverse-assets/warehouse_sim
   /isaac-sim/python.sh warehouse_brain.py \
       --layout /workspace/warehouse-bundle/warehouse_layout.json
   ```

2. In a second VS Code terminal, start the simulator bridge:

   ```bash
   cd /workspace/warehouse-bundle/omniverse-assets/warehouse_sim
   export ACCEPT_EULA=Y
   /isaac-sim/python.sh run_warehouse_sim.py \
       --layout /workspace/warehouse-bundle/warehouse_layout.json \
       --scene /workspace/warehouse-bundle/warehouse_simulation.usda \
       --livestream --realtime \
       --endpoint opc.tcp://127.0.0.1:4840/warehouse/mas
   ```

   This uses kinematic control. The bridge sets each robot's position
   directly. Add `--control-mode dynamic` or `--articulation` to let the physics
   engine move the robots. All three modes run on Isaac Sim 6.2.0.
   For a timed run without a viewer, replace `--livestream --realtime` with
   `--headless --max-seconds 60`.

3. When the bridge connects to the brain, refresh `/viewer` and frame `/World`.
   Watch the robots drive on the walkways between the conveyors and the output.
   The walkway beside the output has `SpeedLimitMmPerS` 600 in the starter
   model, so the robots slow down to 0.6 m/s there. A walkway's `Direction`
   (`Both`, `Forward` or `Backward`) makes it one-way; see the
   [brain README](../../examples/omniverse-assets/warehouse_sim/README.md).
4. When you finish, press **Ctrl+C** in both terminals. Stop or delete the
   Brev instance to end the GPU charges.

To test the route planner and the brain without a GPU or OPC UA, run the tests
in a clone of this repository:

```bash
cd examples/omniverse-assets/warehouse_sim
python3 -m unittest test_nav test_brain test_runtime_modes test_layout test_observe
```

## Check a Run in Studio

Add `--observe-out observations.jsonl` when you start the bridge, and download the
recording. In Studio, open **Simulation Results**, click **Import report or
recording** and choose the file. Studio plays the run in 3D and shows which
elements moved and which spatial rules the run broke.

The benchmark tools make the same report outside Studio, with the names of the
generated files and templates in it. For that, keep the unzipped bundle that Isaac Sim ran. In Studio, export the
model and metamodel used for that generation as JSON.

Set up the [benchmark tools](../../benchmarks/README.md#prerequisites). From
`benchmarks/`, run:

```bash
npm run twin-loop -- --observations observations.jsonl \
  --bundle ./warehouse-bundle --model model.json --metamodel metamodel.json
```

If your generator uses different file names, use `--scene` and `--layout` to
give their paths within the bundle. Pass the original generator configuration
JSON file with `--configuration` to include the names of matching templates.

Import `results/twin-loop/external/report.json` in **Simulation Results**.

If the log has behaviour steps, **Behaviour steps** shows a timeline for each
robot with each transition that the robot brain fired, and the states the robot
left and entered. Click **Open transition** to open a 2D view of the behaviour
with the transition selected. The stand-in, the Isaac Sim bridge and the Unity
simulation write behaviour steps to their logs.

### Compare a run with the estimate

Studio can calculate the behaviour of the robots without a simulator. To see how
near that estimate is to the simulation:

1. Open the report in **Simulation Results**.
2. In **Estimate and simulation**, click **Compare with the estimate**.

For each robot, the table shows how often each transition fired and the time
since the transition before it, in the simulation and in the estimate. The text
above the table tells how many steps are in the same order.

The estimate uses the model as it is now. If you changed the model after the
simulation, that is also a cause of differences. The estimate uses straight
routes through the middle of each border between areas and constant speeds, so
its times are not the same as the times of a simulator.

## Troubleshooting

| What you see | Why | Fix |
| --- | --- | --- |
| Generated Files warns that a class `is drawn as a box` | The class has no 3D model in the configuration and none uploaded | Add it to `3D assets (JSON)` or upload a `.glb` for the class (Step 3), then generate again |
| Generated Files warns about a robot's `wheel radius` or `wheel separation` | The model's wheel sizes differ from the robot's 3D model | Fix the values in the model, or pick a 3D model built for them |
| The brain stops with `Not on any walkway in the model` | Robots drive only on walkways, and the named robot or goal is off every walkway | Move it onto a walkway in the model, or extend a walkway to reach it, then generate again |
| The brain stops with `No route keeps the walkway directions` | A walkway's `Direction` makes the named trip impossible | Change that walkway's `Direction` to `Both`, or add a walkway for the way back, then generate again |
| The brain stops with `No route keeps the walkway directions and avoids no-go areas` | The named trip has no route that follows the floor markings | Move a no-go area, change a walkway's direction, or add a walkway |
| Boxes instead of props in Isaac Sim, or `Asset not found` | The `omniverse-assets/` folder is not beside the scene | Unzip the download again and keep its folders together |
| `No module named 'pxr'` | The OpenUSD modules are unavailable | Run the bridge with `/isaac-sim/python.sh`. The bridge starts `SimulationApp` before loading `pxr`. |
| `No module named 'asyncua'` | OPC UA library missing | Install it with `/isaac-sim/python.sh` (Step 6). |
| The viewer waits for a stream | Kit is still starting or another Isaac Sim process is using the stream | Stop the other process, wait for startup, and refresh `/viewer` in one tab. |
| The scene has no robot or drone prim for a layout element ID | The scene and layout files differ, or the bundle lacks model element IDs | Generate the bundle again and use the scene and layout from the same ZIP. |
| The bridge cannot connect to the brain | The brain is not running, or the addresses differ | Start the brain first and use the same `--endpoint` on both |
| The scene is far from the camera | The warehouse is tens of metres wide | Select `/World` and frame it |
| Fewer scene elements than model elements | Only elements with a 3D position are drawn; the controller, tasks, products, and robot behaviours are not | Expected |

## Glossary

| Term | Plain meaning |
| --- | --- |
| Metamodel | The warehouse language: the kinds of things (classes) a warehouse model can hold |
| Model | One warehouse built in that language |
| Placement | The position, size and rotation of an element in the warehouse; it belongs to the model element, not to a view |
| Floor plan | A 2D view that draws placed elements at their placement, seen from above |
| Generator configuration | A set of templates in Code Generation that together write one output, here the Isaac Sim scene |
| OpenUSD, `.usda` | The 3D scene format Isaac Sim opens; `.usda` is its text form |
| Layer | One OpenUSD file that adds part of a scene; the scene stacks the layers |
| Bundle | The generated files plus the 3D models they use, downloaded as one ZIP |
| Robot brain | `warehouse_brain.py`: plans routes and assigns tasks; it does not draw anything |
| Simulator bridge | `run_warehouse_sim.py`: runs inside Isaac Sim and moves the robots the brain commands |
| OPC UA | An industrial protocol the brain and the bridge use to exchange robot positions and targets |
| NVIDIA Brev | NVIDIA's service for renting a cloud GPU instance |
| Launchable | A saved Brev setup that installs software on a new instance |
| Kit, Kitless | The Launchable options with and without Isaac Sim |
| Secure Link | The Brev address that opens VS Code and the browser viewer |
| Prim | An object in an OpenUSD scene |
| No-go area | A marked part of the floor that robots must avoid |
| State machine | A set of states and the transitions between them; one robot is in one state at a time |
| Petri net | Places that hold tokens, and transitions that move tokens when they fire; it can show robots that share a charger |
| Guard, action | The condition that allows a transition, and what the robot does when it fires |
| Deadlock | A situation where no transition can fire, so the robots stop for good |
| Situation (marking) | Where each robot is and how many shared tokens each place holds, at one time |
| Task dispatch | The choice of which robot does which task |
| Give way | A robot drives to the side and waits, so that a robot with a higher priority can pass |

## References

- NVIDIA Brev: https://developer.nvidia.com/brev
- Isaac Sim on Brev deployment: https://docs.isaacsim.omniverse.nvidia.com/latest/installation/install_advanced_cloud_setup_brev.html
- Isaac Sim Launchable: https://github.com/isaac-sim/isaac-launchable
- Isaac Sim standalone Python: https://docs.isaacsim.omniverse.nvidia.com/latest/python_scripting/manual_standalone_python.html

## Related Docs

- [Metamodels](metamodels.md)
- [Models](models.md)
- [Views (2D and 3D)](diagrams.md)
- [Code Generation](code-generation.md)
- [Omniverse Code Generation](omniverse-code-generation.md)

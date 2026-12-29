# Run the Simulation in Unity

Unity runs a simpler simulation of the Smart Warehouse on your Mac, with no
NVIDIA graphics card. Omniverse (Isaac Sim) remains the full simulation. Both
take their layout from the same model and their commands from the same robot
controller, so a model change shows up in both.

## What you need

- Unity Hub and the Unity 6.6 editor (6000.6.11f1), signed in with a Unity ID
  and a free Unity Personal licence.
- Python 3 with the `asyncua` package (`pip install asyncua`) for the robot
  controller.
- The repository's `examples/unity-warehouse` and `examples/omniverse-assets`
  folders.

## Run the starter warehouse

1. Start the robot controller on the sample layout:
   ```bash
   cd examples/omniverse-assets/warehouse_sim
   python3 warehouse_brain.py --layout ../../unity-warehouse/Assets/StreamingAssets/warehouse_layout.json
   ```
2. In Unity Hub, choose **Add project from disk**, pick
   `examples/unity-warehouse`, and open it.
3. Open `Assets/Scenes/Warehouse.unity` and press **Play**.

The robots drive between the conveyors and the output location, carry a box
while they hold a product, and go to a charger when their battery bar runs
low; the bar turns blue while they charge. Press **C** to follow a robot,
again for the next one, and once more to see the whole warehouse.

## Run your own model

1. In **Code Generation**, generate your model with the Smart Warehouse
   Omniverse configuration and download `warehouse_layout.json`.
2. Start the robot controller with `--layout` pointing to that file.
3. In Unity, select the **Warehouse** object and set **Layout Path** to the
   same file, then press **Play**.

To use [your own robot brain](own-robot-brain.md), start it in step 2 with the
environment variables `STUDIO_LAYOUT` (the path of the layout) and
`STUDIO_OPCUA_ENDPOINT` (`opc.tcp://127.0.0.1:4840/warehouse/mas`).

## Robot physics

The **Control Mode** setting on the **Warehouse** object chooses how robots
follow the controller:
- **Kinematic** places each robot where it should be, as the simulator stand-in
  does. This is the default.
- **Dynamic** pushes a physics body.
- **Articulation** turns two driven wheels.

The last two match Isaac Sim's physics modes. Conveyors, output locations,
charging stations, racks and docks are solid in the scene. The controller
treats them as solid too: it stops each robot beside a station, where the robot
has room to turn, so the robots pick up and drop off in all three modes.

## Check a Unity run and replay it on your phone

A Unity recording has the same format as an Isaac Sim recording, so the same
checks and the AR replay work on it. It also holds each behaviour step that the
robot controller fired, so **Simulation Results** shows the **Behaviour steps**
of a Unity run.

1. On the **Warehouse** object, set **Recording Path** to a new file. For the
   starter warehouse, also set **Authored Snapshot Path** to
   `authored.jsonl`, the sample in `Assets/StreamingAssets`. Run the simulation
   and stop it.
2. In `benchmarks/`, run `npm run twin-loop -- --observations <recording>`.
   If you ran your own layout, use the bundle and exports listed below.
3. In **Simulation Results**, import `results/twin-loop/external/report.json`.
   Then follow
   [Replay a recorded run](view-in-ar.md#replay-a-recorded-run) with the
   recording.

### Check a run of your own layout

Unzip **Download All** from **Code Generation**. Export the model and metamodel
as JSON. Use the same versions that you used to generate the scene.

In `benchmarks/`, use `observe.py` to record the starting poses before the run:

```bash
.venv/bin/python ../examples/omniverse-assets/warehouse_sim/observe.py snapshot \
  --scene ./bundle/warehouse_simulation.usda --layout ./bundle/warehouse_layout.json \
  --out ./bundle/authored.jsonl
```

In Unity, use that layout and set **Authored Snapshot Path** to the new
`authored.jsonl`. Record the run, then check it with:

```bash
npm run twin-loop -- --observations observations.jsonl \
  --bundle ./bundle --model model.json --metamodel metamodel.json
```

If your files have different names, use `--scene` and `--layout` to specify
their paths within the bundle. If you have the original generator configuration
JSON file, pass it with `--configuration` to recover template information.

Running Unity without a window, and how the project is built, are in
`examples/unity-warehouse/README.md`.

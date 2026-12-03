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

## Robot physics

The **Control Mode** setting on the **Warehouse** object chooses how robots
follow the controller:
- **Kinematic** places each robot where it should be, as the simulator stand-in
  does. This is the default.
- **Dynamic** pushes a physics body.
- **Articulation** turns two driven wheels.

The last two match Isaac Sim's physics modes. In both, the robots stop at the
conveyors: the controller aims at the middle of the station, and the physics
layer makes the station solid.

## Check a Unity run and replay it on your phone

A Unity recording has the same format as an Isaac Sim recording, so the same
checks and the AR replay work on it.

1. On the **Warehouse** object, set **Recording Path** to a new file. For the
   starter warehouse, also set **Authored Snapshot Path** to
   `authored.jsonl`, the sample in `Assets/StreamingAssets`. Run the simulation
   and stop it.
2. In `benchmarks/`, run `npm run twin-loop -- --observations <recording>`.
   This checks the run against the model's spatial rules and writes a
   `report.json`.
3. Import that report in **Simulation Results**, then follow
   [Replay a recorded run](view-in-ar.md#replay-a-recorded-run) with the
   recording.

Running Unity without a window, and how the project is built, are in
`examples/unity-warehouse/README.md`.

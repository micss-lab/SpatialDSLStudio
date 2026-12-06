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

## Step 2: Check the Layout in a 3D View

**Why:** the scene is generated from the positions in the model. A view shows
you that layout before you generate, and moving an element there changes the
model, so you can fix placement in one place.

**Steps:**

1. Open `Views`. With the starter, open its view; otherwise click `Create View`,
   select `WarehouseModel`, and click `Add all`.
2. Click `3D Mode` and check that elements sit where you expect.
3. Drag an element to move it. Its new position is saved to the model.

This step is optional: you can generate straight from the model. See
[Views (2D and 3D)](diagrams.md).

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
3. For a class with no entry there, Studio uses a `.glb` model you uploaded:
   set the element's (or its class's) appearance to `Custom 3D Model` and click
   `Upload 3D Model`. A class with neither is drawn as a box.

See [Omniverse Code Generation](omniverse-code-generation.md#3d-assets-of-a-generator-configuration)
for every field.

## Step 4: Generate and Download the Bundle

**Why:** generation turns the model into the files Isaac Sim opens and the
robot brain reads. `Download All` puts them, with every 3D model they use, in
one ZIP.

**Steps:**

1. Open `Code Generation`.
2. Under `Generator Configuration`, select `Smart Warehouse Omniverse USD` (or
   your copy) and click `Generate Code`.
3. In `Generated Files`, read any warnings at the top. The sample shows none. A
   warning names a class drawn as a box, a 3D model file that could not be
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

Keep the files together: the scene finds its 3D models in the
`omniverse-assets/` folder beside it. See [Code Generation](code-generation.md).

### Optional: Check the Files Before Using a GPU

**Why:** catching a broken file now is cheaper than finding it on a paid GPU
instance.

**Steps:** with OpenUSD's tools installed, in the unzipped folder run:

```bash
usdchecker warehouse_simulation.usda
python3 -m py_compile generate_warehouse_usd.py
```

No output from the second command means the script is well formed. Running the
script with your own Python reports `No module named 'pxr'`; that is expected,
because it runs inside Isaac Sim.

## Step 5: Start Isaac Sim on NVIDIA Brev

**Why:** Isaac Sim needs an NVIDIA RTX GPU. Brev rents one in the cloud and
streams Isaac Sim to your browser.

**Steps:**

1. Go to [NVIDIA Brev](https://developer.nvidia.com/brev), click `Get Started`,
   and sign in with your NVIDIA account.
2. Deploy the [Isaac Sim Launchable](https://github.com/isaac-sim/isaac-launchable).
   It comes with Isaac Sim, a VSCode editor, and the streaming client. (To set up
   an instance by hand instead, follow NVIDIA's
   [Isaac Sim on Brev guide](https://docs.isaacsim.omniverse.nvidia.com/latest/installation/install_advanced_cloud_setup_brev.html);
   it suggests a `1x NVIDIA L40S` GPU.)
3. When asked, open ports `49100`, `47998`, and `8210` to your own IP address
   only. They carry the live stream; do not open them to everyone.
4. When the instance is ready, open its terminal.

## Step 6: Put the Bundle and the Robot Brain on the Instance

**Why:** Isaac Sim opens the bundle you downloaded. The robot brain and the
simulator bridge are programs in this repository, in
`examples/omniverse-assets/warehouse_sim/`.

**Steps:**

1. Upload the ZIP (for example, drag it into the VSCode file explorer) and
   unzip it into `~/warehouse-bundle`. Keep its folders as they are.
2. Get the repository and install the OPC UA library the two programs use:

   ```bash
   git clone <your-repo-url> SpatialDSLStudio
   pip install asyncua
   /isaac-sim/python.sh -m pip install asyncua
   ```

## Step 7: Open the Scene

**Why:** before you run robots, check that the scene opens complete: every 3D
model found, and every element where the model puts it.

**Steps:**

1. Check the scene; no errors means every file it needs is there:

   ```bash
   cd ~/warehouse-bundle
   usdchecker warehouse_simulation.usda
   ```

2. Open the stream (the Launchable's streaming client, or
   `http://<PUBLIC_IP>:8210` in Chromium for a manual instance).
3. `File > Open` and select `~/warehouse-bundle/warehouse_simulation.usda`.
4. Select `/World` and frame it in the viewport. You should see props for every
   class, not boxes, under `/World/PathwayArea`, `/World/Conveyor`,
   `/World/MobileRobot`, `/World/StorageRack`, and the other classes.

## Step 8: Run the Live Simulation

**Why:** this makes the robots work. The robot brain runs as its own program
and talks to the simulator over OPC UA, the same split the Visual Components
setup uses: the brain plans routes and assigns tasks, the simulator bridge only
moves the robots. Both read `warehouse_layout.json` from your bundle, so they
use the model's layout and robot values.

**Steps:**

1. In one terminal, start the brain:

   ```bash
   cd ~/SpatialDSLStudio/examples/omniverse-assets/warehouse_sim
   python3 warehouse_brain.py --layout ~/warehouse-bundle/warehouse_layout.json
   ```

2. In a second terminal, start the simulator bridge:

   ```bash
   cd ~/SpatialDSLStudio/examples/omniverse-assets/warehouse_sim
   /isaac-sim/python.sh run_warehouse_sim.py \
       --layout ~/warehouse-bundle/warehouse_layout.json \
       --scene ~/warehouse-bundle/warehouse_simulation.usda \
       --articulation \
       --endpoint opc.tcp://127.0.0.1:4840/warehouse/mas
   ```

   The bridge finds the 3D models in `omniverse-assets/` beside the layout.
   Choose how robots move:

   | Option | Robots move by |
   | --- | --- |
   | (none) | Setting their position each frame; simplest |
   | `--control-mode dynamic` | Physics velocity, using the model's mass |
   | `--articulation` | Turning two wheels, using the model's wheel sizes |

   Add `--headless --max-seconds 60` to run without the viewport for a minute.

3. Watch the stream: robots drive between the conveyors and the output, go
   around racks and the dock, give way at crossings, and go to a charger when
   their battery runs low. Any OPC UA client can read each robot's state from
   the nodes `Robot{n}/Location`, `/Target`, `/State`, `/HasProduct`, and
   `/BatteryLevel`. The node list is in
   `examples/omniverse-assets/warehouse_sim/README.md`.
4. When you finish, stop or delete the Brev instance so it stops costing money.

To test the route planner and the brain without a GPU or OPC UA:

```bash
cd ~/SpatialDSLStudio/examples/omniverse-assets/warehouse_sim
python3 -m unittest test_nav test_brain test_runtime_modes
```

## Troubleshooting

| What you see | Why | Fix |
| --- | --- | --- |
| Generated Files warns that a class `is drawn as a box` | The class has no 3D model in the configuration and none uploaded | Add it to `3D assets (JSON)` or upload a `.glb` for the class (Step 3), then generate again |
| Generated Files warns about a robot's `wheel radius` or `wheel separation` | The model's wheel sizes differ from the robot's 3D model | Fix the values in the model, or pick a 3D model built for them |
| Boxes instead of props in Isaac Sim, or `Asset not found` | The `omniverse-assets/` folder is not beside the scene | Unzip the download again and keep its folders together |
| `No module named 'pxr'` | The script ran with your own Python | Run it with Isaac Sim's `/isaac-sim/python.sh` |
| `No module named 'asyncua'` | OPC UA library missing | Install it on both sides (Step 6) |
| The bridge cannot connect to the brain | The brain is not running, or the addresses differ | Start the brain first and use the same `--endpoint` on both |
| The scene is far from the camera | The warehouse is tens of metres wide | Select `/World` and frame it |
| Fewer scene elements than model elements | Only elements with a 3D position are drawn; the controller, tasks, and products are not | Expected |

## Terms

| Term | Plain meaning |
| --- | --- |
| Metamodel | The warehouse language: the kinds of things (classes) a warehouse model can hold |
| Model | One warehouse built in that language |
| Generator configuration | A set of templates in Code Generation that together write one output, here the Isaac Sim scene |
| OpenUSD, `.usda` | The 3D scene format Isaac Sim opens; `.usda` is its text form |
| Layer | One OpenUSD file that adds part of a scene; the scene stacks the layers |
| Bundle | The generated files plus the 3D models they use, downloaded as one ZIP |
| Robot brain | `warehouse_brain.py`: plans routes and assigns tasks; it does not draw anything |
| Simulator bridge | `run_warehouse_sim.py`: runs inside Isaac Sim and moves the robots the brain commands |
| OPC UA | An industrial protocol the brain and the bridge use to exchange robot positions and targets |
| NVIDIA Brev | NVIDIA's service for renting a cloud GPU instance |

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

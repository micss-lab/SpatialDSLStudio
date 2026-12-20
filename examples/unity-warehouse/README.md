# Unity warehouse simulation

A third simulator for the Smart Warehouse, beside Isaac Sim and the stand-in.
Unity builds the warehouse from the `warehouse_layout.json` that Studio's
"Generate Warehouse Layout" template writes. The same robot controller
(`../omniverse-assets/warehouse_sim/warehouse_brain.py`) drives the robots over
the same OPC UA messages as Isaac Sim, and the run is written in the same run
recording format, so the twin loop and Studio's AR replay read Unity runs too.
The recording also holds each behaviour step that the controller fired, so the
twin loop report and Simulation Results show the behaviour steps of a Unity run.

Unity 6.6 (6000.6.11f1) on macOS. Unity Personal is enough.

## Run it

1. Start the robot controller on the same layout (any Python 3 with
   `pip install asyncua`):
   ```bash
   cd ../omniverse-assets/warehouse_sim
   python3 warehouse_brain.py --layout ../../unity-warehouse/Assets/StreamingAssets/warehouse_layout.json
   ```
2. Open this folder in Unity Hub, open `Assets/Scenes/Warehouse.unity`, and
   press Play. The robots drive between the conveyors and the output location
   and divert to a charger when their battery runs low.
3. Press **C** to follow a robot, again for the next one, and once more for
   the whole warehouse.

Each robot shows a box while it carries a product and a battery bar that turns
blue while it charges.

The **Warehouse** object holds the settings:

| Setting | Meaning |
| --- | --- |
| Layout Path | `warehouse_layout.json` from Code Generation; a relative path is read from `Assets/StreamingAssets` |
| Endpoint | The controller's OPC UA address, `opc.tcp://127.0.0.1:4840/warehouse/mas` by default |
| Control Mode | **Kinematic** sets each robot's pose, as the stand-in does; **Dynamic** sets a rigid body's velocity; **Articulation** drives two wheels. The last two match the Isaac Sim bridge's physics modes |
| Authored Snapshot Path | Optional: the `observe.py snapshot` of the same generated bundle, which the twin loop needs |
| Recording Path | Where to write the run recording; empty for none |
| Recording Hz, Max Seconds | Samples per second (2 by default), and when to stop (0 runs until stopped) |

To use your own model, generate it with the Smart Warehouse Omniverse
configuration in Code Generation, and give the same `warehouse_layout.json` to
the controller and to Layout Path.

No-go areas show as transparent red floor markings. The controller keeps the
robots out of them. The markings have no colliders.

The robots stop for good at the conveyors in the Dynamic and Articulation
modes. The controller sends each robot to the centre of the station. The
generated physics layer makes the station solid, so the robot never gets
within the 1 m the controller counts as arrived.

## Record a run and check it

`SpatialDSL > Build macOS player` builds `Builds/WarehouseSimulation.app`, which
takes the Isaac Sim bridge's arguments and runs without a window:

```bash
Builds/WarehouseSimulation.app/Contents/MacOS/Warehouse\ Simulation -batchmode -nographics \
    -layout <bundle>/warehouse_layout.json -authored <bundle>/authored.jsonl \
    -control-mode kinematic -observe-out unity-run.jsonl -max-seconds 60
```

`<bundle>` is `benchmarks/results/twin-loop/bundle` after `npm run twin-loop`
in `benchmarks/`. After each exchange with the controller, the simulation reads
each robot's `Robot{n}/Steps` and writes each new behaviour step as a
`transition` record, at its own simulated time (see
`../omniverse-assets/warehouse_sim/README.md`, "Recording a run"). Then:

- `npm run twin-loop -- --observations unity-run.jsonl` lifts the run back
  onto the model and checks it against the spatial rules;
- `npm run ar-replay -- unity-run.jsonl` turns it into the AR replay files;
- in Studio, **Download AR replay** on Simulation Results takes the same file.

Without `-authored` the recording names only the layout file in its bundle
fingerprint: Studio's AR replay still reads it, the twin loop does not.

## Tests

Play-mode tests (`Assets/Tests`) check that every element lands where the
generated USD layer puts it, the run recording format and bundle fingerprint,
the `transition` record against the one `observe.py` writes, which steps of a
`Robot{n}/Steps` window are new, the three control modes, and a run with a
stand-in controller that also sends behaviour steps:

```bash
/Applications/Unity/Hub/Editor/6000.6.11f1/Unity.app/Contents/MacOS/Unity -batchmode -nographics \
    -projectPath . -runTests -testPlatform PlayMode -testResults playmode.xml
```

They need a Unity licence, so they run on a developer's machine, not in CI.
The backend test `unity-warehouse-sample.test.ts` checks in CI that the sample
layout and snapshot in `Assets/StreamingAssets` match the current generator.

## How the project is put together

| Part | Made by |
| --- | --- |
| `Assets/Models/*.glb` | `Tools/export_models.ts`, from `../omniverse-assets` with Studio's USD to glTF converter; Unity imports them with glTFast |
| `Assets/Prefabs`, `Assets/Resources/WarehouseKit.asset`, `Assets/Scenes/Warehouse.unity` | `SpatialDSL > Rebuild kit and scene` (`Assets/Editor/WarehouseProjectBuilder.cs`) |
| `Assets/Plugins/OpcUa` | `dotnet publish OpcUaClient -c Release -o Assets/Plugins/OpcUa` (then delete the `.deps.json` it writes) |
| `Assets/StreamingAssets` | Copied from `benchmarks/results/twin-loop/bundle` after `npm run twin-loop` |

`Tools/export_models.ts` runs from this folder with
`../../backend/node_modules/.bin/ts-node --transpile-only --project ../../backend/tsconfig.json Tools/export_models.ts`.
With `../../frontend/public/models/library` added, it writes the same files for
the 3D view of Studio's Smart Warehouse starter.

The OPC UA client lives in its own small library, `OpcUaClient`, for two
reasons:
- **Library versions.** Unity 6 always loads its own .NET 8 builds of
  `Microsoft.Extensions.Logging.Abstractions`, `System.Text.Json` and a few
  others. The OPC Foundation's library asks for newer ones, so Unity's
  compiler refuses scripts that use it directly. The library is built against
  the versions Unity loads, and Unity scripts call it only through plain
  arrays and strings. For example, it gives each robot's `Steps` as the JSON
  strings of the node, and `BrainLink.cs` reads them.
- **Connecting by address.** Unity's Mono runtime does not implement
  connecting a socket to a host name, which is how the OPC UA library connects.
  `AddressTcpChannel.cs` looks up the host's addresses and connects to them
  instead.

Third-party licences are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

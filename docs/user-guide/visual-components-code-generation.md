# Visual Components Code Generation

This guide explains how to generate a Visual Components warehouse simulation
bundle from the Smart Warehouse model by importing a code generation project
JSON.

## Files

- Importable codegen project:
  `examples/codegen-projects/smart-warehouse-visual-components-project.json`
- Frontend example copy:
  `frontend/src/examples/data/smart-warehouse-project.json`
- Example source model:
  `frontend/src/examples/data/smart-warehouse-model.json`
- Example target metamodel:
  `frontend/src/examples/data/smart-warehouse-metamodel.json`

## Compatibility Notes

The older `frontend/src/examples/data/warehouse-project.json` targets the old
warehouse metamodel ID and is not directly compatible with the Smart Warehouse
model.

The Visual Components project in this guide has been ported to the Smart
Warehouse metamodel ID:

```text
10000000-0000-4000-8000-000000000100
```

It uses the current model-based code generation context:

- `elementsByClassName.WarehouseSystem`
- `elementsByClassName.MobileRobot`
- `elementsByClassName.Conveyor`
- `elementsByClassName.OutputLocation`
- `elementsByClassName.ChargingStation`
- `elementsByClassName.PathwayArea`
- `elementsByClassName.WarehouseController`
- `elementsByClassName.Task`
- `elementsByClassName.Product`
- `countByClassName.*`
- 3D placement fields: `X`, `Y`, `Z`, `BaseElevationMm`, `RZ`, `Length`,
  `Width`, `Height`, for classes with placement 3D (see
  [Placement fields](code-generation.md#placement-fields))
- stable generated identifiers such as `opcNodeId`, `controlId`, `taskId`, and
  `productId`
- `resolvedReferences.<referenceName>` target summaries (ID, name, class, and
  stable OPC/control identifier), while the original raw reference IDs remain
  available for backwards compatibility

## What The Project Generates

The importable project contains eleven templates:

- `SimulationScript.py`: Visual Components setup script.
- `Config.java`: JADE/MAS configuration, including model-driven controller,
  task, and product records.
- `RobotBehaviours.java`: the robot behaviours of the model as Java 8 code,
  with no JADE dependency. See [Robot behaviours in Java](#robot-behaviours-in-java).
- `BehaviourActions.java`: the `Guards` and `Actions` interfaces that a robot
  implements for these behaviours.
- `RobotBehaviourAgent.java`: a JADE agent that runs the behaviour of one
  robot.
- `PathwayAreaLocation.json`: pathway area placement, dimensions, directions
  and speed limits in millimetres per second.
- `RobotLocation.json`: mobile robot placement, `Priority`,
  `CollisionThreshold` and `AvoidanceOffset` (mm).
- `ConveyorLocation.json`: conveyor placement.
- `OutputLocation.json`: output location placement.
- `ChargingStationLocation.json`: charging station placement.
- `OPCUAConfig.xml`: OPC UA connectivity configuration.

Use the new `PathwayAreaLocation.json` with `SimulationScript.py` from the same
download. The script keeps one-way directions and sets the vehicle speed limit
for each leg of the route. It leaves closed areas out of the routes. If no route
reaches a target, the script stops the robot and names that target in the log.
See the [Visual Components vehicle API](https://help.visualcomponents.com/4.10/Premium/en/Python_API/vcSimVehicle.htm).

Use the new `RobotLocation.json` with the same script. A robot gives way to a
robot with a lower `Priority` number that is nearer than its own
`CollisionThreshold`. It drives its own `AvoidanceOffset` to the side and waits
there. It continues to its target when no such robot is that near. This is the
same rule as the robot brain uses. Without a value, the script uses priority
999, 2800 mm and 1500 mm.

The Smart Warehouse model now also contains `InspectionDrone` elements. The
Visual Components templates intentionally do not iterate that class, so their
output does not change; aerial control is outside this target.

The code generation UI supports `java`, `python`, `json`, `xml`, and `plaintext`
template content types. The five location templates are tagged `json` and the
connectivity template is tagged `xml`, so each template's content type now
matches the file it produces. `MASConfig` and the three behaviour templates
are `java`, and `SimulationScript` stays `python`.

The OPC UA template reads `OpcuaServerPort`, `NamespaceURI`, and `ApplicationURI`
from the `WarehouseSystem` element of the model (`WarehouseMAS` in the starter
model). The application URI is a model attribute
(`ApplicationURI`, defaulting to `urn:localhost:4840/WarehouseMAS`) rather than a
hard-coded string. If your OPC UA server advertises a different application URI,
edit `ApplicationURI` on the `WarehouseMAS` element in the model before
generating, instead of editing the template.

`Config.java` no longer hard-codes only a coordinator. It generates
`ControllerSpec`, `TaskSpec`, and `ProductSpec` records from the model. A task's
assigned robot, pickup, and dropoff are resolved by semantic reference, so the
generated source contains stable names such as `Robot1`, `Conveyor`, and
`Output Location` instead of opaque element UUIDs. Controller policy,
update interval, controlled robots, and monitored conveyors are emitted the same
way.

`Config.java` reads `SERVER_NAME`, `SERVER_PORT`, `NAMESPACE_URI` and
`UPDATE_INTERVAL` from the `WarehouseSystem` element too. It reads
`INITIAL_BATTERY`, `LOW_BATTERY_THRESHOLD` and `CHARGE_RATE` from the first
robot, `Robot1`. Studio finds these elements by their class, not by their name,
so you can rename the model and its elements.

If the model leaves a value unset, `Config.java` and `OPCUAConfig.xml` get the
default of the attribute in the metamodel, and `Config.java` still compiles. A
value is unset when its element is missing, or when the element has no value or
an empty text. A port or an update interval of 0 also counts as unset, because
0 is not a usable value for them. A battery value of 0 also counts as unset, as
in the Omniverse configuration.

| Attribute | Default |
| --- | --- |
| `WarehouseSystem.OpcuaServerPort` | `4840` |
| `WarehouseSystem.NamespaceURI` | `urn:warehouse:mas` |
| `WarehouseSystem.ApplicationURI` | `urn:localhost:4840/WarehouseMAS` |
| `WarehouseSystem.UpdateInterval` | `1000` |
| `MobileRobot.BatteryLevel` | `100` |
| `MobileRobot.LowBatteryThreshold` | `20` |
| `MobileRobot.ChargeRate` | `10` |
| `WarehouseController.DispatchPolicy` | `nearest-first` |
| `WarehouseController.UpdateInterval` | `500` |
| `Task.Status` | `Pending` |
| `Task.Priority` | `1` |
| `Product.WeightKg` | `1` |

The connectivity XML and Java constants share the Isaac Sim bridge contract:

```text
Robot{n}/Location
Robot{n}/Target
Robot{n}/State
Robot{n}/HasProduct
Robot{n}/BatteryLevel
```

`SimulationScript.py` creates the corresponding `State` property, and
`OPCUAConfig.xml` maps it in the server-to-simulation group. Stable robot numbering
comes from deterministic generation ordering, so controller/task references and
OPC XML address the same agents.

## Robot behaviours in Java

The three behaviour files translate the state machines and Petri nets of the
model into Java. They use the package `warehouse.mas`, like `Config.java`.

- `RobotBehaviours.java` has one class for each behaviour that a robot uses,
  named from the behaviour name, such as `DefaultRobotCycle`. The class holds
  the net as data: the places (or states) with their start tokens and
  capacity, the transitions with their guard, actions and links, and the arcs
  with their weight. The model element IDs are string constants, such as
  `DefaultRobotCycle.PICKED_UP`.
- `new RobotBehaviours()` creates the nets and puts each robot in the start
  place of its net. `robot(key)` finds a robot by its model element ID, its
  name, or its OPC UA name such as `Robot1`.
- `robot.step(guards, actions)` fires the first transition of the robot's
  place, in model order, whose guard holds and whose places have the tokens and
  the room. Then it calls the actions of the transition in order, and returns
  the transition, or `null` when no transition can fire. This is the step rule
  of the robot brain, so a step names the same IDs as the brain's run log.
- All nets share the shared tokens (places with `Shared` or with
  `InitialTokens` above 0), such as a free charger. Places of different nets
  that link to the same element hold the same tokens. Thus two robots on the
  `Shared charger` net of the starter model never hold the charger at the same
  time.
- `BehaviourActions.java` has one `Guards` method for each guard word and one
  `Actions` method for each action word that the model uses. A GoTo action
  gets the ID and name of the element that the transition links, for example
  `goToPickup(String conveyorId, String conveyorName)`, or two `null` values
  when the transition has no link. The action word `Wait` becomes `doWait()`,
  because Java objects already have a `wait()` method.
- `RobotBehaviourAgent.java` is the only file that imports JADE. Give the
  agent the robot's ID, name or OPC UA name as its local name, and the robot's
  `Actions` and `Guards` as its two arguments. The agent fires at most one
  transition every `UpdateInterval` of the `WarehouseController` that controls
  the robot (500 ms if no controller controls it). The agents in one JVM share
  the nets.

The WarehouseMAS is not part of this repository. To run the modelled
behaviours there, implement `Guards` and `Actions` over its robot state, and
start one `RobotBehaviourAgent` for each robot.

## Import The Project

1. Start the app.
2. Open `Code Generation`.
3. Open the `Projects` tab.
4. Click `Import Project`.
5. Select:

   ```text
   examples/codegen-projects/smart-warehouse-visual-components-project.json
   ```

6. The imported project appears as a normal user project named:

   ```text
   Smart Warehouse Visual Components
   ```

## Generate The Files

1. In Code Generation, select:

   ```text
   Smart Warehouse Visual Components
   ```

2. Make sure the available model is the Smart Warehouse example model:

   ```text
   WarehouseModel
   ```

3. Click `Generate`.
4. Download all generated files as a ZIP.

If generation returns no files, check that the Smart Warehouse model and
metamodel are loaded and that the imported project targets the Smart Warehouse
metamodel ID.

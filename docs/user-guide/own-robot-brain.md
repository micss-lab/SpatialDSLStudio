# Your Own Robot Brain

The robot brain is the program that decides where each robot drives. Studio
generates one from the model. You can use your own in its place, in any
programming language, in the quick simulator and in NVIDIA Isaac Sim.

The simulator and the brain are two programs. The simulator tells the brain
where each robot is. The brain tells the simulator where each robot must drive
next. They talk through OPC UA, a standard for messages between machines.

## Start with the example

The **Smart Warehouse Omniverse USD** configuration has a small brain in **My
Files**: `my_brain.py`. It gives each robot the nearest pickup that no other
robot drives to, and then the nearest drop-off.

1. Open **Code Generation**, select the configuration, and open **My Files**.
2. Change `my_brain.py`. The function `go` makes the decision.
3. Generate the code, and test the brain in the quick simulator.
4. Run it in Isaac Sim.

The generated brain stays the default. Studio uses `my_brain.py` only when you
give its command.

A configuration that you imported before 30 December 2026 does not have the
file and the setting. Import the configuration again.

## Test it in the quick simulator

The quick simulator moves each robot to its next point, without physics and
without a GPU. It runs on your computer, in real time.

1. Click **Download All**, unpack the ZIP file, and open a terminal in its folder.
2. Install the OPC UA package for Python, and start the simulator with the
   command of your brain:

   ```bash
   pip install asyncua
   python3 omniverse-assets/warehouse_sim/run_standin_sim.py --brain "python3 my_brain.py" --seconds 120
   ```

   The simulator starts your brain and stops it at the end. It shows each
   product that a robot picks or delivers, and the distance of each robot.
3. In **Simulation Results**, import `observations.jsonl` to see the run in 3D.

Leave `--brain` out to run the generated brain, and compare the two.

| Option | Meaning |
| --- | --- |
| `--seconds 120` | The simulated seconds |
| `--speed 3` | Three simulated seconds for each second. The brain then has less time for each decision |
| `--endpoint opc.tcp://127.0.0.1:4840/warehouse/mas` | The address of the brain. Without `--brain`, the simulator uses a brain that runs already |
| `--observe-out run.jsonl` | The file of the recording |

Robots go through racks and through each other in the quick simulator. The
report in **Simulation Results** shows the rules that such a run breaks.

## Run it in Isaac Sim

1. Generate the code, and click **Run on Kaggle**.
2. In **Robot brain**, type the command that starts your brain, for example
   `python3 my_brain.py`.
3. Start the run.

The notebook first tests your brain for 20 seconds in the quick simulator. A
brain with a mistake stops the run there, before the long installation of Isaac
Sim. The file `brain.log` in the results has the text that your brain prints.

The command starts in the folder of the generated files, and `python3` has the
package `asyncua`. For more Python packages, use this form:

```bash
uv run --no-project --with asyncua --with numpy python3 my_brain.py
```

In a notebook that you start yourself, set `ROBOT_BRAIN` in the first cell.

## Write a brain in Python

`my_brain.py` uses the parts of the generated brain, so it needs only a class:

| Part | Meaning |
| --- | --- |
| `robots` | The robots in the order of the layout, each with `name`, `x`, `y` and `heading` |
| `update(reported)` | Studio's server calls it 10 times each second with the position of each robot. It returns the next point and the speed of each robot |
| `main(MyBrain)` | Reads the layout, starts the OPC UA server and calls `update` |

`nav.NavController` finds the routes on the walkways and keeps the robots apart.
Use your own route search if you want to.

## Write a brain in another language

A brain needs three things:

1. Read the environment variable `STUDIO_LAYOUT`, the path of
   `warehouse_layout.json`. The file has the robots, stations, walkways and
   closed areas of the model.
2. Read the environment variable `STUDIO_OPCUA_ENDPOINT`, and start an OPC UA
   server without security at that address.
3. Give the server the namespace `urn:warehouse:mas` and these nodes. Robot
   numbers start at 1 and follow the order of `robots` in the layout.

| Node | Type | Who writes | Meaning |
| --- | --- | --- | --- |
| `Robot1/Location` | Double[3] | Simulator | Required. `[x, y, heading]` in metres and degrees |
| `Robot1/Target` | Double[3] | Brain | Required. `[x, y, speed]`, the next point in metres and the speed in metres per second |
| `Robot1/HasProduct` | Boolean | Brain | Optional. `true` while the robot carries a product |
| `Robot1/State` | String | Brain | Optional. A short text, such as `to pickup` |
| `Robot1/BatteryLevel` | Double | Brain | Optional. Percent |
| `Robot1/Steps` | String[] | Brain | Optional. The behaviour steps, see the [README](../../examples/omniverse-assets/warehouse_sim/README.md#opc-ua-node-contract) |

The robot drives in a straight line to `Target`. Give points that are near, for
example one metre ahead on the route, and change them while the robot drives.

The [Java example](../../examples/own-brain/README.md) does all of this in two
files, with its own route search. The same brain also works with the
[Unity sample](unity-simulation.md).

## Problems

| What you see | What to do |
| --- | --- |
| `The brain stopped before the simulation started` | The program of the brain ended. Read the text above this line |
| `No brain answers at ...` | The brain must host its server at the address in `STUDIO_OPCUA_ENDPOINT` |
| `The brain has no node Robot1/Target` | Compare the names of the nodes and the namespace with the table |
| `needs the Python package asyncua` | Run `pip install asyncua` |
| A robot does not move | Look at `Target`: the speed must be more than 0, and the point must not be the position of the robot |

## Glossary

- **Robot brain**: the program that plans the routes and gives tasks to the robots.
- **OPC UA**: a standard way for machines and programs to share values.
- **Node**: one named value in an OPC UA server.
- **Namespace**: a name that keeps the nodes of one server apart from others.
- **Layout**: the file with the positions and sizes from the model.
- **Environment variable**: a named value that a program gets when it starts.
- **Isaac Sim**: the robot simulator of NVIDIA, with physics.

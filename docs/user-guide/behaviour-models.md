# Behaviour Models

A behaviour tells what an element of your language does over time. It is a
state machine or a Petri net. Any language can have behaviours: a greenhouse, a
home, a factory, or another system of devices.

On the **Behaviours** page you do three steps, one in each tab:

1. **Language**: say which classes have a behaviour, and what the words of the
   behaviours mean.
2. **Behaviours**: add behaviours to a model, and say which element follows
   which behaviour.
3. **Check and run**: check all behaviours of the model together, and run them
   with time.

Then you can generate a program that runs the behaviours. See
[Behaviours in generated code](#behaviours-in-generated-code).

## First example: a greenhouse

This example uses a language with three classes. Three pumps share one water
tank. Two vents open and close.

| Class | Attributes |
| --- | --- |
| `Pump` | `name`, `WateringSeconds` (number) |
| `Vent` | `name` |
| `SoilSensor` | `name`, `DryBelow` (number) |

### Set up the language

1. Make a metamodel `Greenhouse` with these classes. Make a model with three
   pumps, two vents and one soil sensor. Set `WateringSeconds` to 60, 120 and
   180, and `DryBelow` to 30.
2. Open **Behaviours** and select the metamodel `Greenhouse`.
3. In the **Language** tab, select `Pump` and `Vent` below **Which classes have
   a behaviour?**. Type `SoilDry` in **Guard words**.
4. Click **Set up behaviours**.
5. Below **Links from a transition**, type `sensor` in **Link name**, select
   `SoilSensor` in **Link to class**, and click **Add link**.

### Add the behaviours

1. Select the **Behaviours** tab and click **Add from a pattern**.
2. Select the pattern **Shared resource**. Name it `Watering`, select the three
   pumps, and keep **Units** at 1. Click **Add behaviour**.
3. Add the pattern **Switch on an event** in the same way. Name it `Air` and
   select the two vents.

### Write the rules

1. Go back to the **Language** tab. In the variable `useTime`, set **Start value
   from attribute** to `WateringSeconds`. Each pump now has its own time.
2. Click **Add variable**. Name it `moisture`, set **Start value** to 50, and
   set **Where the value comes from** to **A sensor measures it**.
3. Open the guard word `SoilDry`. Set **Condition** to
   `moisture < sensor.DryBelow`, and **Expected after, in seconds** to 30.
4. Click **Save rules**.
5. In the **Behaviours** tab, click **Open diagram** for `Watering`. Select the
   transition `Start to use`. Set its `Guard` to `SoilDry` and its `sensor` to
   the soil sensor.

### Check and run

1. Select the **Check and run** tab and click **Check all behaviours together**.
   Both checks say "No owner can get stuck. Studio looked at all 16 situations."
   At most 1 of 3 pumps is in `Using`.
2. Click **Run** with 3600 seconds. The pumps finish 29 waterings. `Pump 1` is
   blocked for about 2,700 seconds, and the tank is in use 99% of the time.
3. In the diagram, set `InitialTokens` and `Capacity` of `Free units` to 2. Do
   the run again. Now the pumps finish about 64 waterings, and `Pump 1` is
   blocked for about 1,200 seconds.

So a second outlet on the tank more than doubles the waterings. This is an
estimate from the times in the rules.

## Set up a language

The **Language** tab does the setup in one step. The setup removes nothing. It
adds these parts:

- the import of the **Behaviour** library
- the supertype `BehaviourOwner` for each class that you select
- two enumerations: one for the guard words and one for the action words
- a **State Machine** diagram and a **Petri Net** diagram in a viewpoint, for
  the kinds that you select

After the setup you can add another class, a diagram, or a link in this tab.

A **link** lets one transition name one element, for example the sensor that it
listens to. The first link gives the language its own transition classes. Only
transitions that you add after that have the link. A rule can read the
attributes of the linked element, such as `sensor.DryBelow`.

To change the metamodel, you need the right to edit it. Without this right, you
can read the tab. See [Roles and Sharing](roles-and-sharing.md).

You can also do the setup by hand in the metamodel and viewpoint editors. See
[Import a library](metamodels.md#import-a-library).

## The Behaviour library

The library is **Behaviour** version 1 (`spatialdsl.behaviour`). Its classes
are read-only.

| Class | Attributes | References |
| --- | --- | --- |
| `BehaviourOwner` (abstract) | | `behaviour`: the `Behaviour` that this owner follows |
| `Behaviour` (abstract) | `name`, `Default` | |
| `StateMachine` (a `Behaviour`) | | `states`, `transitions` |
| `State` | `name`, `Initial` | |
| `Transition` | `name`, `Guard`, `Action` | `source` and `target`: a `State` each |
| `PetriNet` (a `Behaviour`) | | `places`, `transitions`, `arcs` |
| `Place` | `name`, `Initial`, `InitialTokens`, `Capacity`, `Shared` | |
| `NetTransition` | `name`, `Guard`, `Action` | |
| `Arc` | `name`, `Weight` | `fromPlace` and `toTransition`, or `fromTransition` and `toPlace` |

In a state machine, an owner is in one state at a time. A transition moves it
from its `source` state to its `target` state. In a Petri net, places hold
tokens. An arc joins a place and a transition. A transition fires when each
place before it holds the `Weight` of its arc in tokens. Then it moves the
tokens to the places after it.

The `Guard` of a transition is one guard word, or empty for "always". The
`Action` is a list of action words, separated by commas. Validation reports an
error for a word that is not in the word list of the language.

Use a state machine when an element works alone. Use a Petri net when elements
share something.

## Owners and tokens

An owner is an element of a class that extends `BehaviourOwner`. An owner
follows the behaviour in its `behaviour` reference. An owner without its own
behaviour follows the behaviour that has `Default` set. Only one behaviour can
be the default. In the **Behaviours** tab, **Who follows what** shows and
changes the behaviour of each element.

Each owner is one token. In a state machine, all owners start in the state
with `Initial` set. In a Petri net, all owners start in the place with
`Initial` set. `Capacity` is the most tokens that a place can hold. Leave it
empty for no limit.

### Shared places and queues

A shared place holds tokens that are not owners. There are two kinds:

- **Free units**: set `InitialTokens` to the number of units, for example 1 for
  one water tank. An owner takes a token when it starts, and gives it back when
  it stops.
- **A queue**: set `Shared` and leave `InitialTokens` at 0. One owner puts
  tokens in the place, and another owner takes them out. Set `Capacity` to the
  room in the queue.

All owners of a Petri net use the same shared tokens. Owners of different Petri
nets can share too. There are two ways:

- An arc of one Petri net starts or ends at a shared place of the other. The
  pattern **Message queue** does this.
- Each net has its own shared place, and both places link to the same element.
  For this, add a class that extends `Place` and give it a reference to the
  element. The two places need the same `InitialTokens` and `Capacity`.

## Patterns

A pattern is a ready behaviour. It adds its words and rules to the language, and
its states, places and transitions to the model. It never changes a rule that
the language already has. In a pattern you select the elements that follow it.
Then you can change the behaviour in its diagram.

| Pattern | What it does | Kind |
| --- | --- | --- |
| **Switch on an event** | An element is off until an event turns it on. | State machine |
| **Shared resource** | Elements share a number of units. An element waits when all units are in use. | Petri net |
| **Timed job** | An element gets a job, works for a fixed time, and reports that it is done. | State machine |
| **Level and refill** | An element uses up a level, and refills when the level is low. | State machine |
| **Connection with retry** | An element that loses its connection waits and tries again. | State machine |
| **Message queue** | Some elements put messages in a queue, and other elements handle them. | Two Petri nets |

## Rules

A rule says what a word means. Without a rule, a guard word is an event from
outside, and an action word takes no time and changes nothing. Write the rules
in **Words and rules** on the **Language** tab. Studio shows a problem next to
its field. You can save the rules when they have no problems.

The rules use names of classes, attributes and words. If you change such a name
in the metamodel, change it in the rules too.

### Variables

A variable is a value that each owner has, such as a level.

| Field | Meaning |
| --- | --- |
| **Name** | Letters, digits and `_`. It starts with a letter or `_`. |
| **Start value from attribute** | The attribute of the owner that gives the start value. |
| **Type** | Number, text, or yes or no. |
| **Start value** or **If it is empty** | The start value, or the value for an owner without the attribute. |
| **Where the value comes from** | See the next table. |

| Where the value comes from | Use it for | Effect |
| --- | --- | --- |
| **Only the rules change it** | A counter, a setting, a fixed time | The check and the run calculate it. |
| **The rules estimate it** | A battery level, a tank level | The check expects any value. The run calculates it. |
| **A sensor measures it** | A temperature, a moisture | Rules cannot set it. The check expects any value. The run waits for the expected time. |

### Guard words

| Field | Meaning |
| --- | --- |
| **Condition** | An expression that must be true. |
| **Waiting time in seconds** | The owner must be in the state for this time before, such as a time-out. |
| **Expected after, in seconds** | When the run expects an event from outside or a value from a sensor. Generated code uses it only in a simulation. |

A guard word with no condition and no waiting time is an event from outside,
such as a button press. The check assumes that it can happen at any time.

### Action words

| Field | Meaning |
| --- | --- |
| **Time in seconds** | How long the action takes. The owner cannot do the next step before that. |
| **Change a variable** | The new value of the variable, as an expression. |
| **Movement** | Only with movement rules: the element stays, goes to an element, or leaves the space. |

All new values of one action read the old values. If a transition has more than
one action, Studio does them in order. The second action reads the new values of
the first one. Other owners can use a token that the transition gives back when
all actions have ended.

### Movement and jobs

Movement is optional. Use it when owners move through a space, for example
vehicles on paths. The classes of the space need a 2D or 3D placement.

- **Areas** are elements that owners go through. Areas that touch make a route.
- **Sites** are elements where a route can end.
- **Room** is the most owners in one element at the same time. **As many as fit
  by size** calculates it from the sizes. If two owners cannot pass each other
  in an area for both directions, the area has room for one.
- **Direction attribute** and **Speed limit attribute** name attributes of the
  area. A direction is `Forward`, `Backward`, or another word for both ways. A
  speed is in mm per second.
- **Start action** is the action that gives each owner its first goal. **Speed
  variable** is the variable with the speed of the owner.
- **Changes in a move** says what a move changes, for example
  `max(0, battery - metres * 0.06)`.

Only owners whose behaviour moves them are in the space and get jobs. An owner
that stands still, such as a pump next to a path, takes no room.

An owner starts in the area that holds its position. If you select **Elements
start outside the space, and can enter each site from there**, it starts outside.

Jobs are optional too. A job is an element that gives work to an owner. Set
**Class of the jobs**, **Reference to who does the job**, and **Action that ends
a job**. A job that is done waits to be done again.

- Leave the reference empty in a job that any owner can do. An owner that is free
  then takes one of the waiting jobs.
- Set the reference in a job that only one owner can do.

**A free element takes** says which job it is:

| Choice | Word in the model | The owner takes |
| --- | --- | --- |
| The job with the shortest way | `nearest-first` | The job whose first goal is nearest by route. If more than one owner is free, the nearest pair goes first. |
| The job with the lowest priority number | `priority-first` | The lowest number in the **Priority attribute of a job** |
| The job that waits for the longest time | `fifo` | The job that waits for the longest time |

The model can make this choice too. Set **Class with the choice** and **Attribute
with the choice**, for example a controller and its policy. The attribute has one
of the words of the table. Studio reads the first element of that class.

With the first two choices, a job can wait forever: an owner can take the same
near or urgent job again and again. If all jobs must be done in turn, use `fifo`.

If two jobs are equal, the one that waits longer goes first. An owner without a
job waits. If the model has jobs, each owner needs at least one that it can do.
If owners choose their jobs, each job names its own goals, such as a pickup.

### Expressions

| Part | How to write it | Example |
| --- | --- | --- |
| Number | Digits, with a point for decimals | `20`, `0.5` |
| Text | In single or double quotes | `'open'` |
| Yes or no | `true`, `false` | `ready = true` |
| Variable | Its name | `level` |
| Attribute of a linked element | Link, point, attribute | `sensor.DryBelow` |
| Calculate | `+`, `-`, `*`, `/` | `(level - 5) / 2` |
| Smallest and largest | `min(a, b)`, `max(a, b)`, with two values or more | `max(0, level - 10)` |
| Compare | `<`, `<=`, `>`, `>=`, `=`, `!=` | `level <= 20` |
| Join conditions | `and`, `or`, `not` | `level < 20 and not busy` |

- Upper case and lower case are different in names and in text.
- Studio first does `*` and `/`, then `+` and `-`, then the comparison, then
  `not`, then `and`, then `or`. Use parentheses for another order.
- One comparison has two sides. Write `10 < level and level < 20`, not
  `10 < level < 20`.
- `<` and `>` compare numbers. `=` and `!=` compare two values of the same type.
- A link is first read from the transition. If the transition does not have
  the link, Studio reads it from the owner.
- With movement rules, a guard can also read `arrived` (the owner is at its
  goal). `at` and `goal` give the IDs of the elements.
- **Changes in a move** can also read `metres`, the length of the move.

## Check one behaviour

Model validation checks each behaviour that has at least one owner. It counts
the owners that use the behaviour (at least 1) and follows every situation
that the owners can reach, up to 10,000 situations. The check treats every
guard as possibly true. It does not read the rules.

| Issue | Shown on | Severity |
| --- | --- | --- |
| The behaviour has no initial state or place, or more than one | The behaviour | Error |
| More than one behaviour has `Default` set | The behaviour | Error |
| A place has a wrong `InitialTokens` or `Capacity`, or an arc has a wrong `Weight` | The place or the arc | Error |
| An arc does not join one place and one transition, or a net transition has no arc in or out | The arc or the transition | Error |
| A guard or action word is not in its enumeration | The transition | Error |
| Transitions use words, but the import setting for that kind of word is empty | The model | Warning |
| Deadlock: no transition can fire, so the owners stop for good. The message names where the owners are and the transitions that lead there. | The behaviour | Error |
| A transition that can never fire | The transition | Error |
| A state that no owner can reach (state machines) | The state | Warning |
| A place whose tokens can grow without end | The place | Warning |
| The check stopped at 10,000 situations, so it can miss problems | The behaviour | Warning |
| A Petri net that a runtime cannot run, for example a transition without one arc of weight 1 from a place that holds owners and one arc of weight 1 to such a place | The place or the transition | Error |

This check leaves out a shared place that another Petri net uses too. Only the
check of all behaviours together can judge such a place. The behaviours of both
starters show no issues.

### Run one behaviour step by step

Open a view that shows a state machine or a Petri net, and click **Run
behaviour** in the toolbar. You fire one transition at a time, with no
simulator, and you see the tokens on each state or place. The run does not
change the model. See [Run a behaviour step by step](diagrams.md#run-a-behaviour-step-by-step).

## Check all behaviours together

Two behaviours can be correct alone and still stop each other. For example, one
owner holds the tank and waits for the power, and another owner holds the power
and waits for the tank. The **Check and run** tab makes one Petri net from all
owners, all behaviours, the shared places and the space. Click **Check all
behaviours together** to follow every order of steps in this net.

An owner is **stuck** when it can never move again, also when other owners still
move. An owner in a state without a way out has finished. It does not count as
stuck.

Studio does the check two times:

- **Outside events can always happen**: each event and each sensor value comes
  at some time. A problem here is a fault in the model.
- **Nobody counts on an outside event**: an owner does not count on an event to
  get out of a wait, unless it can do nothing else. A problem here means that
  only an event can end the wait. For example, two vehicles block each other, and
  one gets away only when its battery is low.

| Result | Meaning |
| --- | --- |
| **OK** | Studio looked at every situation. No owner can get stuck. |
| **Problem** | An owner can get stuck. Studio shows who is stuck, what it waits for, and the shortest list of steps that leads there. |
| **Incomplete** | The check stopped at 100,000 situations in one part of the net. No owner is stuck in them, but Studio did not look at the others. This is not an OK. |

Owners that share nothing cannot stop each other. Studio checks such parts of the
net one by one, and then multiplies their numbers of situations. So a check of
two separate groups can be complete with more than 100,000 situations.

Both checks expect that a variable which a sensor measures, or which a rule
estimates, can have any value. So an OK is true only if these variables can get
every value that the conditions need. The result names them. For example, a level
that only falls can stop an owner for good, although the check says OK. The timed
run shows such a stop.

If a check is incomplete, use fewer owners in a copy of the model, or remove a
variable that has many different values.

The check has no time. It also finds a stop that needs an unlikely order of
steps. Below the results, **What the owners can do** shows the most owners in
each state at the same time, and the transitions that never fire.

You can save the result with **Download check (CSV)**. A click on a name opens a
view that shows the element, if there is one.

## Run with time

The run in **Timed run** calculates one run of the whole system from the times
in the rules.

1. Set **Run for (seconds)**.
2. Set **Seconds until an outside event, when its rule does not say it**.
3. Click **Run**.

The result shows:

- **Timeline**: the state of each owner over time, and when it was blocked. A
  blocked owner is ready, but something that it needs is not free.
- **Use of shared resources** and **Use of areas**: how much of the time each
  one was taken.
- **How often each transition fired**.

An owner takes the first transition that can fire, in the order of the
transitions in its behaviour. The owner that could go on for the longest time
goes first. **Download timeline (CSV)** and **Download totals (CSV)** save the numbers.

The run is one estimate. It does not tell:

- that a problem cannot happen: use the check for that
- what happens when times are different in each run: all times are fixed
- when a sensor value comes: the run uses the expected time of the guard
- how a device moves or reacts: there is no physics

**Download net (JSON)** saves the Petri net, so that you can use it in your own
tool. It also says which model elements each part comes from.

## Behaviours in generated code

### Add the ready controller

1. Open **Code Generation** and click **Add behaviour controller**. If the
   project has more than one metamodel, select the metamodel.
2. Studio adds the configuration **Behaviour controller (Python)**. Select a
   model and generate the code.
3. Click **Download All** in **Generated Files**, and unzip the file.
4. Run `python3 main.py --simulate 600`. The program shows the steps of 600
   seconds at once. It uses no devices.
5. Run `python3 main.py --simulate 600 --devices` to do the same with your code.
6. Run `python3 main.py` to run in real time with your code.

| File | Contents |
| --- | --- |
| `my_devices.py` | Your code for the devices |
| `device_hooks.py` | One method, called a hook, for each event, variable and action that your code can replace |
| `behaviour_model.py` | The behaviours, the rules and the owners |
| `model_elements.py` | The elements of the model for your code: attributes, links, position and size |
| `behaviour_runtime.py` | The program part that takes the steps |
| `main.py` | The start of the program |
| `README.md` | How to use the program, with the methods of this model |

The program needs Python 3.9 or later and no other packages. For a language
without movement rules, the simulation takes the same steps as the run in
Studio, if each event has an expected time in its rule.

### Write your code

`device_hooks.py` has one hook for each outside event, each sensor or
estimated variable, and each action.

1. On the **Code Generation** page, select the configuration and open **My Files**.
2. Open `my_devices.py` and write your methods in the class `MyDevices`. You can
   also upload the file, and other files that it imports.
3. Generate the code. Studio does not change your files.

A configuration from before 29 December 2026 has a template `My devices (your
code)` instead. It still works: write your code there, between its first line
and its last line. For a run with `--devices`, add the controller again.

```python
class MyDevices(DeviceHooks):
    def read_moisture(self, owner):
        return read_probe(owner.name)

    def do_take_unit(self, owner, links):
        open_valve(owner.id)
```

- `check_...` belongs to an event. Return `True` when the event happened. You can
  also call `self.send_event(owner, word)` from another thread.
- `read_...` belongs to a variable. Return the value, or `None` to keep the last
  value.
- `do_...` belongs to an action. Start what the device must do.

`self.now` is the time in seconds since the start. With `--simulate` it is the
time of the simulated clock, so use it and not the `time` module. For example,
this pretend sensor becomes warm after 100 seconds:

```python
    def read_temperature(self, owner):
        return 15 if self.now < 100 else 25
```

The simulated clock does not run while a method works. Do not sleep or wait in a
method, and do not use threads in a test with `--simulate`.

`update()` runs before each look at the devices, ten times in a second of the
run. Use it to move a pretend world on.

`model_elements.py` has the elements of your model, so that your code does not
repeat them. `ELEMENTS` has each element by its ID, and `of_class("Field")` gives
all elements of a class and of the classes that extend it:

```python
from model_elements import ELEMENTS, of_class

for field in of_class("Field"):
    print(field["name"], field["attributes"]["Crop"], field["position"], field["size"])
```

Positions and sizes are in metres. `links` has the ID of the other element, or a
list of IDs.

If your code moves elements, tell the recording where they are. Then Studio plays
the run in 3D. Call `record_positions` in `update()` with all elements that can
move, for example one time in each second:

```python
        self.record_positions({"id of the robot": (x, y, z, yaw)})
```

`x`, `y` and `z` are in metres, and `yaw` is in degrees. The method does nothing
in a run without `--record`.

Two starters have a complete example in **My Files**:

| Starter | Configuration | What `my_devices.py` does |
| --- | --- | --- |
| Smart Home | **Smart Home brain (Python)** | A person walks through the rooms, and the rooms get warmer and colder. See [the walkthrough](#walkthrough-smart-home-behaviours), steps 18 to 21. |
| Smart Farm | **Smart Farm brain (Python)** | The soil dries, it rains, and a brain gives two robots their jobs and their way. See [the walkthrough](#walkthrough-smart-farm-behaviours). |

At Kaggle, **Run on Kaggle** asks for **Devices**. Select **My code in
my_devices.py** to test your code. The report then shows the steps that your
code caused.

A hook has the name of its word, in the alphabet of the word. If a word has no
letters, or if two words give the same name, the name ends with a short code.
If you rename a word, rename your method too. The log names each method that no
word uses.

In real time:

- The program changes a sensor value to the type of its variable: `"26.5"`
  becomes 26.5, and 1 becomes True for a yes/no variable. A value that it cannot
  change goes to the log and is ignored.
- A step that needs a sensor waits for the first value of that sensor.
- If one of your methods fails, the log shows it and the other owners go on. If
  a rule fails, for example because it divides by zero, only its owner waits.
- After a step that takes no time, an owner waits 0.1 seconds.
- `send_event` accepts the ID of an owner, or a name that only one owner has.

If a language has movement rules, you write how an owner moves and when it
arrives, because the program has no map. The Smart Farm brain shows one way: it
reads the paths from `model_elements.py` and finds the route itself.

### Write your own templates

Each template of a language that imports the library gets these values:

| Value | Contents |
| --- | --- |
| `behaviourNets` | Each behaviour that an owner follows, as a net |
| `behaviourCode.nets` | The same nets, with names for code |
| `behaviourCode.guards` | Each guard word with `method`, `hook`, `condition`, `python`, `javascript`, `after`, `expected`. `event` is true for an event from outside. `manual` is true when code cannot calculate the rule. `sensor` is true when the condition needs a sensor, and `sensors` names the sensor variables that the condition or the time needs. For a run without devices, `possiblePython` and `possibleJavascript` say when some sensor value can make the condition true. `certainPython` and `certainJavascript` say when each sensor value does. |
| `behaviourCode.actions` | Each action word with `method`, `hook`, `set`, `seconds` and `goTo` |
| `behaviourCode.variables` | Each variable with its `type`, `source`, `hook` and `start` values |
| `behaviourCode.owners` | Each owner with its net, links and start values |
| `behaviourCode.resources` | The shared tokens, with their number and capacity |
| `behaviourCode.problems` | What the code cannot do, in words |
| `systemNet` | `net`: the Petri net of all behaviours together. `problems`: why there is no net |

For example, `{{#each behaviourCode.guards}}{{word}}: {{python}}{{/each}}` writes
each guard word with its Python condition. See
[Template syntax and helpers](code-generation.md#template-syntax-and-helpers).

The Smart Warehouse Visual Components configuration writes the robot
behaviours as Java, with a JADE agent that steps one robot. These templates are
made for mobile robots. See [Robot behaviours in Java](visual-components-code-generation.md#robot-behaviours-in-java).

## Compare models

Compare two or more versions of a model before you simulate one of them, for
example two warehouse layouts.

1. Open **Models**. Click **Copy Model** next to the model. Studio copies the
   model and its views.
2. Rename the copy and change it, for example move a rack or add a robot.
3. Open **Behaviours**, select one of the models, and select the **Check and
   run** tab.
4. Set the times in **Timed run**. The comparison uses the same times.
5. In **Compare models**, select up to 3 other models and click **Compare**.

The table has one column for each model. It shows the result of the check, how
the timed run ended, how long owners were blocked, the busiest area or
resource, and how often each transition fired. Rows with a difference have a
darker background. **Download comparison (CSV)** saves the table.

The transitions of two models are the same row when the behaviour and the
transition have the same names.

## Behaviours in simulation runs

Only the Smart Warehouse has a simulator now. The robot brain follows the
behaviour of each mobile robot in Isaac Sim and Unity runs. Each fired
transition goes into the run log. In **Simulation Results**, **Behaviour
steps** shows a timeline for each robot, and **Open transition** opens the
transition in a 2D view. See [Robot behaviour](end-to-end-omniverse.md#robot-behaviour)
and [Check a Run in Studio](end-to-end-omniverse.md#check-a-run-in-studio).

**Estimate and simulation** calculates a timed run of the same length and shows
it next to the recorded steps. See [Compare a run with the estimate](end-to-end-omniverse.md#compare-a-run-with-the-estimate).

The robot brain knows a fixed list of words. It does not read the rules of the
language.

## Limits

- Each owner is one token. An owner cannot be in two states at the same time.
- An owner cannot read the variables of another owner. Owners work together
  only through shared places, areas and sites.
- All times are fixed. There are no random times.
- A variable changes only when a transition fires or an owner moves. It does not
  change while time passes.
- The run is one estimate, not a simulation with physics.
- A run stops with a message after 200,000 steps, or when steps repeat without
  time. Give one of these steps a time.

## Walkthrough: Smart Home behaviours

Use these steps to test the behaviours in the Smart Home starter. The starter
has three smart plugs and two thermostats. The plugs follow the state machine
`Plug logic`. The two thermostats share one heating power token in the Petri
net `Heating budget`, so only one thermostat can heat at a time.

1. On the **Projects** page, click **New project**. Type a name, select
   **Include Smart Home starter**, and click **Create and open**.
2. Open **Metamodels** and select **Smart Home**. Select the **Imports** tab.
   Expected result: the tab shows **Behaviour v1** with 9 library classes,
   **Guard words** set to `HomeGuards` and **Action words** set to
   `HomeActions`. **Behaviour rules** holds a text.
3. On the metamodel diagram, find `DeviceTransition` and `DeviceNetTransition`.
   Expected result: each has the reference `sensor` to `MotionSensor`.
   `SmartPlug` and `Thermostat` extend `Device` and `BehaviourOwner`.
4. Open **Views** and click **Edit** on **Plug Logic**. Expected result: the
   validation panel says "No validation issues in this view". The diagram shows
   the states `Off` and `On`, and the transitions `[MotionDetected] TurnOn` and
   `[NoMotion] TurnOff`.
5. Click **Run behaviour**. Expected result: the panel shows "Plug logic (state
   machine)", **Tokens per owner start** is 3, and `Off` has 3 tokens.
6. Click **Motion seen** in the panel. Expected result: `Off` has 2 tokens and
   `On` has 1. The step list shows "Motion seen: Off → On". Click **Back one
   step**, then **Reset**.
7. Open **Views** and click **Edit** on **Heating Budget**. Click **Run
   behaviour**. Expected result: **Tokens per owner start** is 2, with `Idle: 2`,
   `Heating: 0` and `Power free: 1`. Only **Start heating** can fire.
8. Click **Start heating**. Expected result: `Idle: 1`, `Heating: 1` and
   `Power free: 0`. Only **Stop heating** can fire, so the second thermostat
   cannot heat now.
9. Click **Stop heating**. Expected result: the tokens are back at `Idle: 2`
   and `Power free: 1`.
10. Select the place `Power free`. Set `Capacity` to 2, then `InitialTokens` to
    2. Click **Reset** in the run panel. Expected result: no validation issues,
    and both thermostats can heat at the same time. Set the two values back
    to 1.
11. Select the transition `Start heating`, and set its `Guard` to `TooHot`.
    Expected result: validation reports an error on the transition, because
    `TooHot` is not a word of `HomeGuards`. Set the guard back to `TooCold`.
12. Select the arc dot between `Stop heating` and `Power free`, and set its
    `Weight` to 2. Expected result: validation reports a deadlock in "Heating
    budget" with 1 owner in `Idle` and 1 in `Heating`, and the transition
    "Stop heating" can never fire. Set the weight back to 1.
13. Open **Behaviours** and select the metamodel **Smart Home**. Expected
    result: the **Language** tab shows the classes `Thermostat` and `SmartPlug`
    under **Classes with a behaviour**. Under **Guard words**, `TooCold` has the
    rule `temperature < setpoint - 0.5`.
14. Select the **Behaviours** tab. Expected result: 3 elements follow `Plug
    logic`, which is the default, and 2 elements follow `Heating budget`.
15. Select the **Check and run** tab and click **Check all behaviours
    together**. Expected result: both checks say "No owner can get stuck. Studio
    looked at all 24 situations." At most 1 of 2 owners is in `Heating`.
16. Click **Run** with 3600 seconds. Expected result: `Start heating` fires 2
    times. `TH-BED` is blocked for 900 seconds, because `TH-LIV` heats first.
    **Use of shared resources** shows 50% for `Power free`.
17. Set the `Weight` of the arc between `Stop heating` and `Power free` to 2
    again, as in step 12. Do the check of step 15 again. Expected result: both
    checks show **Problem**. `TH-LIV` cannot put its token in `Power free`, and
    `TH-BED` waits for it. Set the weight back to 1.
18. Open **Code Generation** and select **Smart Home brain (Python)**. Open **My
    Files** and click `my_devices.py`. Expected result: a class `PretendHome`
    with the walk of a person, and a class `MyDevices` with your decisions.
19. Select the model, generate the code, and click **Download All**. Unpack the
    file and run `python3 main.py --simulate 3600 --devices` in its folder.
    Expected result: `TH-LIV` heats first, and `TH-BED` starts at 342.10 s, when
    `TH-LIV` stops. The two thermostats never heat at the same time. The plugs
    turn on at 240 s, when the person walks through the hallway, and off 120
    seconds after the person left it.
20. In **My Files**, set `QUIET_SECONDS` to 600. Do step 19 again. Expected
    result: the plugs turn off for the first time at 854.90 s, and not at 375 s.
21. Click **Run on Kaggle**. In **Devices**, select **My code in
    my_devices.py**, set 3600 simulated seconds, and start the run. Expected
    result: a report with the behaviour steps of each device. The run needs no
    GPU.
22. Open **Metamodels**, open the menu of **Smart Home**, and select **Export
    (JSON or Ecore)**, then **Ecore**. Expected result: a ZIP file with
    `Smart_Home.ecore` and `behaviour-v1.ecore`. In `Smart_Home.ecore`,
    `SmartPlug` has `eSuperTypes="#//Device behaviour-v1.ecore#//BehaviourOwner"`.

## Walkthrough: Smart Farm behaviours

Use these steps to test the behaviours in the Smart Farm starter. The farm has
four fields. Three valves share one pump in the Petri net `Shared pump`, so only
one of them can water at a time. The valve of the vegetable garden has its own
connection to the tank and follows the state machine `Garden watering`. Two robots
drive over the paths and inspect the fields. They follow the state machine `Field
inspection`.

1. On the **Projects** page, click **New project**. Type a name, select
   **Include Smart Farm starter**, and click **Create and open**.
2. Open **Views** and click **Edit** on **Farm Map**. Expected result: four
   fields, five paths, a tank, a pump, four valves, two robots and two stations,
   and no validation issues.
3. Open the view **Shared Pump** and click **Run behaviour**. Click **Soil is
   dry** two times, and then **Start watering**. Expected result: `Pump free` is
   0, and **Start watering** cannot fire for the second valve.
4. Open **Behaviours** and select the **Behaviours** tab. Expected result: 3
   elements follow `Shared pump`, 1 follows `Garden watering`, and 2 follow
   `Field inspection`.
5. Select the **Check and run** tab and click **Check all behaviours together**.
   Expected result: both checks say "No owner can get stuck. Studio looked at all
   497,000 situations." At most 1 of 3 owners is in `Watering` of `Shared pump`.
6. Click **Run** with 3600 seconds. Expected result: the timeline shows that a
   valve is blocked while another valve uses the pump. `At the field` fires 74
   times.
7. Open **Code Generation** and select **Smart Farm brain (Python)**. Select the
   model, generate the code, and click **Download All**. Unpack the file and run
   `python3 main.py --simulate 3600 --devices --record observations.jsonl` in its
   folder. Expected result: the soil of the three fields is dry at 333.40 s. Then
   the three valves water one after the other. At the end, the log shows 14024
   litres left in the tank.
8. Open **Simulation Results**, click **Import report or recording**, and select
   `observations.jsonl`. Select the model and click **Save report**. Expected
   result: the robots drive over the paths in the 3D recording, and one robot
   waits when the other one is in a crossing.
9. Click **Compare with the estimate**. Expected result: the times of the robots
   are almost equal. The times of `Soil is dry` are different, because the estimate
   does not know how fast the soil dries.
10. In **My Files**, open `my_devices.py` and set `RAIN` to `[]`. Generate the code
    and run it again. Expected result: the valves water more often, and 11402
    litres are left.
11. Click **Run on Kaggle**. In **Devices**, select **My code in
    my_devices.py**, set 3600 simulated seconds, and start the run. Expected
    result: a report with a 3D recording of the robots. The run needs no GPU.

To change how the robots choose their jobs, change the method `give_job`. To
change who waits at a crossing, change the method `drive`.

## Glossary

- **Behaviour**: a state machine or a Petri net that tells what an element does over time.
- **State machine**: a behaviour in which an element is in one state at a time and transitions move it to another state.
- **Petri net**: a behaviour of places that hold tokens, and transitions that move tokens between places along arcs.
- **Transition**: a step of a behaviour. It fires when the owner takes the step.
- **Owner**: an element that follows a behaviour, for example a pump or a smart plug.
- **Token**: a marker in a state or a place. Each owner is one token. A shared token is not an owner, for example a free unit of a resource.
- **Shared place**: a place that holds shared tokens, for example free units or waiting messages.
- **Guard**: a word that must be true before a transition can fire, for example `TooCold`.
- **Action**: a word for what the owner does when a transition fires, for example `StartHeating`.
- **Rule**: what a guard word or an action word means.
- **Variable**: a value that each owner has and that rules read or change.
- **Expression**: a text that gives a value, for example `level <= 20`.
- **Link**: a reference from a transition or an owner to one element, for example to a sensor.
- **Event from outside**: something that the model does not control, for example a button press.
- **Pattern**: a ready behaviour with its words and rules.
- **Capacity**: the most tokens that a place can hold.
- **Situation**: where all owners and shared tokens are at one moment.
- **Deadlock**: a situation in which no transition can fire, so the owners stop for good.
- **Stuck**: an owner is stuck when it can never move again, also when other owners still move.
- **Blocked**: an owner is blocked when it is ready, but something that it needs is not free.
- **Area and site**: elements that owners move through, and elements where a route ends.
- **Hook**: a method in the generated program in which you write the code for your device.
- **Library**: a read-only, built-in metamodel that other metamodels import.
- **Import setting**: a value that a metamodel gives to an imported library, for example the enumeration of guard words.
- **Enumeration**: a list of fixed words that an attribute can have.
- **Runtime**: a program that runs the model, for example the robot brain in an Isaac Sim run.
- **CSV and JSON**: two text formats for data that other programs can read.
- **Ecore**: the file format of Eclipse modeling tools for metamodels.
- **JADE**: a Java framework for programs made of agents.

# Behaviour Models

A behaviour tells what an element of your language does over time. Studio has
a built-in **Behaviour** library with state machines and Petri nets. Any
metamodel can import it. The Smart Warehouse starter uses it for its mobile
robots. The Smart Home starter uses it for its smart plugs and thermostats.

This page tells how to give a language behaviours, which checks Studio does,
and how to run a behaviour step by step. It ends with a walkthrough of the
Smart Home starter for testers.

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
| `Place` | `name`, `Initial`, `InitialTokens`, `Capacity` | |
| `NetTransition` | `name`, `Guard`, `Action` | |
| `Arc` | `name`, `Weight` | `fromPlace` and `toTransition`, or `fromTransition` and `toPlace` |

In a state machine, an owner is in one state at a time. A transition moves it
from its `source` state to its `target` state. In a Petri net, places hold
tokens. An arc joins a place and a transition. A transition fires when each
place before it holds the `Weight` of its arc in tokens. Then it moves the
tokens to the places after it.

## Give a language behaviours

1. Open the metamodel, select the **Imports** tab, click **Add import**, and
   select **Behaviour v1**. See [Import a library](metamodels.md#import-a-library).
2. Add `BehaviourOwner` to the **Supertypes** of each class that has a
   behaviour. The class then has the reference `behaviour`.
3. If a transition needs a link to an element of your language, add a class
   that extends `Transition` or `NetTransition`, and give it the reference.
   For example, the Smart Home `DeviceTransition` extends `Transition` with the
   reference `sensor` to a `MotionSensor`. Each reference that the library does
   not declare is a parameter of the transition. Generated code and the robot
   brain get it in `params`, for example `params.sensor`.
4. Add two enumerations: one for the guard words and one for the action words.
   In the **Imports** tab, select them as **Guard words** and **Action words**.
   See [Import settings](metamodels.md#import-settings).
5. Add a representation for each kind of behaviour to a viewpoint. Make the
   states and your transition class visible and creatable in a state machine
   diagram, with edges for `source` and `target`. Make places, your net
   transition class and arcs visible and creatable in a Petri net diagram,
   with edges for the four arc references. The Smart Home `Home Layout`
   viewpoint has both diagrams. See [Viewpoints](viewpoints.md).

The `Guard` of a transition is one guard word, or empty for "always". The
`Action` is a list of action words, separated by commas. Validation reports an
error for a word that is not a literal of its enumeration.

## Owners and tokens

An owner is an element of a class that extends `BehaviourOwner`. An owner
follows the behaviour in its `behaviour` reference. An owner without its own
behaviour follows the behaviour that has `Default` set. Only one behaviour can
be the default.

Each owner is one token. In a state machine, all owners start in the state
with `Initial` set. In a Petri net, all owners start in the place with
`Initial` set. A place with `InitialTokens` above 0 holds shared tokens, not
owners, for example a free charger. `Capacity` is the most tokens that a place
can hold. Leave it empty for no limit.

## Checks before a run

Model validation checks each behaviour that has at least one owner. It counts
the owners that use the behaviour (at least 1) and follows every situation
that the owners can reach, up to 10,000 situations. The check treats every
guard as possibly true.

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

The behaviours of both starters show no issues.

## Run a behaviour step by step

Open a view that shows a state machine or a Petri net, and click **Run
behaviour** in the toolbar. You fire one transition at a time, with no
simulator, and you see the tokens on each state or place. The run does not
change the model. See [Run a behaviour step by step](diagrams.md#run-a-behaviour-step-by-step).

## Behaviours in simulation runs

Only the Smart Warehouse has a runtime now. The robot brain follows the
behaviour of each mobile robot in Isaac Sim and Unity runs. Each fired
transition goes into the run log. In **Simulation Results**, **Behaviour
steps** shows a timeline for each robot, and **Open transition** opens the
transition in a 2D view. See [Robot behaviour](end-to-end-omniverse.md#robot-behaviour)
and [Check a Run in Studio](end-to-end-omniverse.md#check-a-run-in-studio).

The Smart Home has no runtime. Studio checks its behaviours and runs them step
by step, but no simulator runs them.

## Behaviours in generated code

Every code generation template of a language that imports the library gets
the behaviours as `behaviourNets` and `behaviourCode`. See
[Template syntax and helpers](code-generation.md#template-syntax-and-helpers).

The Smart Warehouse Visual Components configuration writes the robot
behaviours as Java, with a JADE agent that steps one robot. These templates are
made for mobile robots. See [Robot behaviours in Java](visual-components-code-generation.md#robot-behaviours-in-java).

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
   `HomeActions`.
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
13. Open **Metamodels**, open the menu of **Smart Home**, and select **Export
    (JSON or Ecore)**, then **Ecore**. Expected result: a ZIP file with
    `Smart_Home.ecore` and `behaviour-v1.ecore`. In `Smart_Home.ecore`,
    `SmartPlug` has `eSuperTypes="#//Device behaviour-v1.ecore#//BehaviourOwner"`.

## Glossary

- **Behaviour**: a state machine or a Petri net that tells what an element does over time.
- **State machine**: a behaviour in which an element is in one state at a time and transitions move it to another state.
- **Petri net**: a behaviour of places that hold tokens, and transitions that move tokens between places along arcs.
- **Owner**: an element that follows a behaviour, for example a smart plug or a mobile robot.
- **Token**: a marker in a state or a place. Each owner is one token. A shared token is not an owner, for example a free charger.
- **Guard**: a word that must be true before a transition can fire, for example `TooCold`.
- **Action**: a word for what the owner does when a transition fires, for example `StartHeating`.
- **Capacity**: the most tokens that a place can hold.
- **Deadlock**: a situation in which no transition can fire, so the owners stop for good.
- **Library**: a read-only, built-in metamodel that other metamodels import.
- **Import setting**: a value that a metamodel gives to an imported library, for example the enumeration of guard words.
- **Enumeration**: a list of fixed words that an attribute can have.
- **Runtime**: a program that runs the model, for example the robot brain in an Isaac Sim run.
- **Ecore**: the file format of Eclipse modeling tools for metamodels.
- **JADE**: a Java framework for programs made of agents.

"""Robot behaviour as a Petri net, read from the generated layout.

The "Generate Warehouse Layout" template translates each robot's behaviour
from the model (a state machine or a Petri net) into a net in `behaviours`,
and each robot names its net in `behaviour`. A robot without a behaviour runs
DEFAULT_NET, the cycle the brain always ran.

Each robot is one token. The robot tokens start in the place with
`robotStart`. A place that is `shared` or has `initialTokens` above 0 holds
shared tokens, such as a free charger, and robots that use the same net share them. A transition
moves one robot token from one robot place to one robot place, and takes and
gives shared tokens on its other arcs.

The links of a transition or place that are not part of the Behaviour
library are its parameters, in `params` by link name. A GoTo action goes to
the element that the transition's `pickup`, `dropoff` or `charger` names.
"""

GUARDS = ("", "Arrived", "BatteryLow", "BatteryFull", "HasProduct", "NoProduct")
ACTIONS = ("GoToPickup", "GoToDropoff", "GoToCharger", "Pick", "Drop", "Charge", "Wait", "GiveWay")


def _default_net():
    states = ("to_pickup", "to_dropoff", "to_charge", "charging")
    rules = (
        ("picked-up", "Picked up", "to_pickup", "to_dropoff", "Arrived", ["Pick", "GoToDropoff"]),
        ("dropped-off", "Dropped off", "to_dropoff", "to_pickup", "Arrived", ["Drop", "GoToPickup"]),
        ("low-to-pickup", "Low battery on the way to a pickup", "to_pickup", "to_charge", "BatteryLow", ["GoToCharger"]),
        ("low-to-dropoff", "Low battery on the way to a drop-off", "to_dropoff", "to_charge", "BatteryLow",
         ["GoToCharger"]),
        ("at-charger", "At the charger", "to_charge", "charging", "Arrived", ["Charge"]),
        ("charged", "Charged", "charging", "to_pickup", "BatteryFull", ["GoToPickup"]),
    )
    return {
        "id": "default",
        "name": "Default robot cycle",
        "source": "StateMachine",
        "places": [{"id": "default/" + state, "name": state, "robotStart": state == "to_pickup",
                    "initialTokens": 0, "capacity": None} for state in states],
        "transitions": [{"id": "default/" + key, "name": name, "guard": guard, "actions": actions}
                        for key, name, _, _, guard, actions in rules],
        "arcs": [arc for key, _, source, target, _, _ in rules
                 for arc in ({"from": "default/" + source, "to": "default/" + key, "weight": 1},
                             {"from": "default/" + key, "to": "default/" + target, "weight": 1})],
    }


DEFAULT_NET = _default_net()


def param(record, name):
    """The element ID that a transition or place links to by this name, or None."""
    return (record.get("params") or {}).get(name)


def _label(kind, record):
    label = "%s %r" % (kind, record.get("name"))
    return label + " (%s)" % record["id"] if record.get("id") else label


class BehaviourNet:
    """One net and its marking. Robots that use the same net share its shared tokens."""

    def __init__(self, spec, destinations):
        self.id = spec.get("id")
        self.name = spec.get("name")
        owner = " of behaviour %r" % self.name
        self.places = {place["id"]: place for place in spec.get("places", [])}
        self.transitions = list(spec.get("transitions", []))
        self.tokens = {pid: int(place.get("initialTokens") or 0) for pid, place in self.places.items()}
        starts = [place for place in self.places.values() if place.get("robotStart")]
        if len(starts) != 1:
            raise ValueError("Behaviour %r (%s) needs one place or state where robots start; it has %d."
                             % (self.name, self.id, len(starts)))
        self.start = starts[0]["id"]
        shared = {pid for pid, place in self.places.items() if place.get("shared") or self.tokens[pid]}
        if self.start in shared:
            raise ValueError("%s%s is where robots start, so it cannot hold shared tokens (InitialTokens or Shared)."
                             % (_label("Place", starts[0]), owner))
        self.robot_places = set(self.places) - shared

        self.inputs = {t["id"]: [] for t in self.transitions}
        self.outputs = {t["id"]: [] for t in self.transitions}
        for arc in spec.get("arcs", []):
            if arc["to"] in self.inputs:
                self.inputs[arc["to"]].append((arc["from"], int(arc.get("weight", 1))))
            elif arc["from"] in self.outputs:
                self.outputs[arc["from"]].append((arc["to"], int(arc.get("weight", 1))))

        self.robot_input = {}
        for transition in self.transitions:
            label = _label("Transition", transition) + owner
            if transition.get("guard", "") not in GUARDS:
                raise ValueError("%s has the guard %r. Use %s, or leave it empty."
                                 % (label, transition["guard"], ", ".join(GUARDS[1:])))
            unknown = [action for action in transition.get("actions", []) if action not in ACTIONS]
            if unknown:
                raise ValueError("%s has the action %r. Use %s." % (label, unknown[0], ", ".join(ACTIONS)))
            for kind, known in destinations.items():
                target = param(transition, kind)
                if target and target not in known:
                    raise ValueError("%s goes to the %s %s, which is not in the layout." % (label, kind, target))
            robot_in = [(pid, w) for pid, w in self.inputs[transition["id"]] if pid in self.robot_places]
            robot_out = [(pid, w) for pid, w in self.outputs[transition["id"]] if pid in self.robot_places]
            if len(robot_in) != 1 or len(robot_out) != 1 or robot_in[0][1] != 1 or robot_out[0][1] != 1:
                raise ValueError("%s needs one arc of weight 1 from a place that holds robots and one to such a "
                                 "place. A place with InitialTokens or Shared holds shared tokens, not robots." % label)
            self.robot_input[transition["id"]] = robot_in[0][0]
        self.robots = {}

    def add_robot(self, name):
        start = self.places[self.start]
        if start.get("capacity") is not None and self.occupancy(self.start) + 1 > start["capacity"]:
            raise ValueError("%s of behaviour %r has Capacity %s, which is less than the robots that start there."
                             % (_label("Place", start), self.name, start["capacity"]))
        self.robots[name] = self.start

    def place_of(self, robot):
        return self.places[self.robots[robot]]

    def occupancy(self, place_id):
        return self.tokens[place_id] + sum(1 for at in self.robots.values() if at == place_id)

    def candidates(self, robot):
        """The transitions that can move this robot's token, in model order."""
        return [t for t in self.transitions if self.robot_input[t["id"]] == self.robots[robot]]

    def can_fire(self, robot, transition):
        """Enough tokens in the input places, and room in the output places after the step."""
        change = {}
        for pid, weight in self.inputs[transition["id"]]:
            change[pid] = change.get(pid, 0) - weight
            if pid not in self.robot_places and self.tokens[pid] < weight:
                return False
        for pid, weight in self.outputs[transition["id"]]:
            change[pid] = change.get(pid, 0) + weight
        for pid, delta in change.items():
            capacity = self.places[pid].get("capacity")
            if delta > 0 and capacity is not None and self.occupancy(pid) + delta > capacity:
                return False
        return True

    def fire(self, robot, transition):
        for pid, weight in self.inputs[transition["id"]]:
            if pid not in self.robot_places:
                self.tokens[pid] -= weight
        for pid, weight in self.outputs[transition["id"]]:
            if pid in self.robot_places:
                self.robots[robot] = pid
            else:
                self.tokens[pid] += weight


def robot_behaviours(layout):
    """{robot name: BehaviourNet}. Robots that name the same net share one BehaviourNet."""
    destinations = {
        "pickup": {rec["id"] for rec in layout.get("pickups", []) if "id" in rec},
        "dropoff": {rec["id"] for rec in layout.get("dropoffs", []) if "id" in rec},
        "charger": {rec["id"] for rec in layout.get("chargers", []) if "id" in rec},
    }
    specs = {spec["id"]: spec for spec in layout.get("behaviours", [])}
    nets = {}
    result = {}
    for robot in layout["robots"]:
        net_id = robot.get("behaviour")
        if net_id and net_id not in specs:
            raise ValueError("%s has the behaviour %s, which is not in the layout's behaviours."
                             % (_label("Robot", robot), net_id))
        spec = specs[net_id] if net_id else DEFAULT_NET
        if spec["id"] not in nets:
            nets[spec["id"]] = BehaviourNet(spec, destinations)
        nets[spec["id"]].add_robot(robot["name"])
        result[robot["name"]] = nets[spec["id"]]
    return result

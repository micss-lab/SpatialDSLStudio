"""Tests for the behaviour nets that the brain runs.

The nets in testdata/ are the starter's `Default robot cycle` and `Shared
charger` as the layout template translates them; a backend test keeps them
equal to the translation.
"""

import copy
import json
import os
import unittest

from behaviour import DEFAULT_NET
from test_brain import bridge_step, make_layout
from warehouse_brain import WarehouseMAS

HERE = os.path.dirname(os.path.abspath(__file__))
LOW_BATTERY = {"batteryLevel": 30.0, "lowBattery": 20.0, "chargeRate": 10.0}


def load_net(name):
    with open(os.path.join(HERE, "testdata", name), "r", encoding="utf-8") as handle:
        return json.load(handle)


def with_behaviour(layout, net):
    layout = copy.deepcopy(layout)
    layout["behaviours"] = [net]
    for robot in layout["robots"]:
        robot["behaviour"] = net["id"]
    return layout


def run(layout, steps, drain_per_m=1.2):
    mas = WarehouseMAS(layout, control_dt=0.1, drain_per_m=drain_per_m)
    poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
    trace = []
    for _ in range(steps):
        outputs = mas.update(poses)
        trace.append(outputs)
        poses = bridge_step(mas, poses, outputs, 0.1)
    return mas, trace


def shared_charger_layout():
    """Two robots that run low early, and one charger: the one the net's charger place stands for."""
    net = load_net("shared_charger.json")
    charger_id = next(place["params"]["charger"] for place in net["places"] if "charger" in place.get("params", {}))
    layout = make_layout(battery=LOW_BATTERY, chargers=True)
    layout["chargers"][0]["id"] = charger_id
    return layout, net


class DefaultBehaviourTests(unittest.TestCase):
    def test_the_model_state_machine_runs_like_the_built_in_cycle(self):
        layout = make_layout(battery=LOW_BATTERY, chargers=True)
        _, built_in = run(layout, 600)
        _, modelled = run(with_behaviour(layout, load_net("default_robot_cycle.json")), 600)
        self.assertEqual(modelled, built_in)
        self.assertIn("charging", {out["state"] for step in built_in for out in step.values()})

    def test_the_built_in_cycle_has_the_structure_of_the_starter_state_machine(self):
        def shape(net):
            names = {item["id"]: item["name"] for item in net["places"] + net["transitions"]}
            return ([(p["name"], p["robotStart"]) for p in net["places"]],
                    [(t["name"], t["guard"], t["actions"]) for t in net["transitions"]],
                    [(names[a["from"]], names[a["to"]], a["weight"]) for a in net["arcs"]])
        self.assertEqual(shape(DEFAULT_NET), shape(load_net("default_robot_cycle.json")))

    def test_the_brain_records_each_fired_transition(self):
        net = load_net("default_robot_cycle.json")
        layout = with_behaviour(make_layout(chargers=False), net)
        for index, robot in enumerate(layout["robots"]):
            robot["id"] = "robot-%d" % index
        mas, trace = run(layout, 400)
        place = {p["name"]: p["id"] for p in net["places"]}
        picked_up = next(t["id"] for t in net["transitions"] if t["name"] == "Picked up")
        first = mas.fired[0]
        self.assertEqual(sorted(first), ["behaviour", "from", "robot", "robotId", "t", "to", "transition"])
        self.assertEqual(first["transition"], picked_up)
        self.assertEqual(first["behaviour"], net["id"])
        self.assertEqual((first["from"], first["to"]), (place["to_pickup"], place["to_dropoff"]))
        self.assertEqual(first["robotId"], next(r["id"] for r in layout["robots"] if r["name"] == first["robot"]))
        step = int(round(first["t"] / 0.1))
        self.assertEqual(trace[step][first["robot"]]["state"], "to_pickup")
        self.assertEqual(trace[step + 1][first["robot"]]["state"], "to_dropoff")
        self.assertTrue(trace[step + 1][first["robot"]]["has_product"])


class SharedChargerTests(unittest.TestCase):
    def test_two_robots_never_charge_at_the_charger_at_once(self):
        layout, net = shared_charger_layout()
        mas, trace = run(with_behaviour(layout, net), 800)
        charged = set()
        for step in trace:
            at_charger = [name for name, out in step.items() if out["state"] in ("To charger", "Charging")]
            self.assertLessEqual(len(at_charger), 1, "two robots hold the charger: %s" % at_charger)
            charged.update(name for name, out in step.items() if out["state"] == "Charging")
        self.assertEqual(charged, {r.name for r in mas.robots}, "both robots should charge in turn")

    def test_without_the_charger_place_both_robots_hold_the_charger_at_once(self):
        layout, _ = shared_charger_layout()
        _, trace = run(with_behaviour(layout, load_net("default_robot_cycle.json")), 800)
        self.assertTrue(any(all(out["state"] in ("to_charge", "charging") for out in step.values()) for step in trace))

    def test_a_shared_place_can_start_empty(self):
        """Each drop puts a permit in an empty shared place, and each claim of the charger takes one."""
        layout, net = shared_charger_layout()
        net["places"].append({"id": "permits", "name": "Permits", "robotStart": False, "shared": True,
                              "initialTokens": 0, "capacity": None})
        ids = {name: [t["id"] for t in net["transitions"] if t["name"].startswith(name)] for name in ("Drop", "Claim")}
        net["arcs"] += [{"from": drop, "to": "permits", "weight": 1} for drop in ids["Drop"]]
        net["arcs"] += [{"from": "permits", "to": claim, "weight": 1} for claim in ids["Claim"]]

        mas, _ = run(with_behaviour(layout, net), 800)

        permits = 0
        for step in mas.fired:
            permits += (step["transition"] in ids["Drop"]) - (step["transition"] in ids["Claim"])
            self.assertGreaterEqual(permits, 0, "a robot claimed the charger without a permit")
        self.assertTrue(any(step["transition"] in ids["Claim"] for step in mas.fired))
        self.assertEqual(next(iter(mas.behaviour.values())).tokens["permits"], permits)


class BehaviourCheckTests(unittest.TestCase):
    def _error(self, layout):
        with self.assertRaises(ValueError) as caught:
            WarehouseMAS(layout)
        return str(caught.exception)

    def _changed(self, name, change):
        layout, net = shared_charger_layout()
        net = copy.deepcopy(net)
        change(next(item for item in net["places"] + net["transitions"] if item["name"] == name))
        return with_behaviour(layout, net)

    def test_an_unknown_guard_names_the_transition(self):
        layout = self._changed("Pick", lambda t: t.update(guard="Sometimes"))
        self.assertRegex(self._error(layout), r"^Transition 'Pick' \(20000000-0000-4000-8000-000000000231\) "
                                              r"of behaviour 'Shared charger' has the guard 'Sometimes'")

    def test_an_unknown_action_names_the_transition(self):
        layout = self._changed("Drop", lambda t: t.update(actions=["Drop", "Fly"]))
        self.assertRegex(self._error(layout), r"^Transition 'Drop' \(.*\) of behaviour 'Shared charger' "
                                              r"has the action 'Fly'")

    def test_a_charger_that_is_not_in_the_layout_is_named(self):
        layout = self._changed("Release the charger", lambda t: t.update(params={"charger": "missing-charger"}))
        self.assertIn("goes to the charger missing-charger, which is not in the layout", self._error(layout))

    def test_a_transition_must_move_one_robot(self):
        layout = self._changed("Charger free", lambda place: place.update(initialTokens=0))
        self.assertRegex(self._error(layout), r"^Transition 'Claim the charger on the way to a pickup' .* needs one "
                                              r"arc of weight 1 from a place that holds robots")

    def test_a_robot_with_a_missing_behaviour_is_named(self):
        layout = make_layout()
        layout["robots"][1]["behaviour"] = "missing-net"
        self.assertIn("Robot 'Robot B' has the behaviour missing-net", self._error(layout))


if __name__ == "__main__":
    unittest.main()

"""Tests for the WarehouseMAS control logic and the decoupled brain/bridge loop.

No OPC UA needed: we call WarehouseMAS.update() (the brain) and integrate the
returned targets ourselves (playing the role of the Isaac Sim bridge), then feed
the new poses back. This exercises the exact state-out / command-in contract the
OPC UA transport carries, minus the wire.
"""

import json
import math
import unittest

from nav import in_area
from warehouse_brain import WarehouseMAS, step_window


def make_layout(battery=None, chargers=True):
    robots = [
        {"name": "Robot A", "x": -18.0, "y": -8.0},
        {"name": "Robot B", "x": 12.0, "y": -8.0},
    ]
    if battery is not None:
        for r in robots:
            r.update(battery)
    layout = {
        "robots": robots,
        "obstacles": [{"name": "Rack", "x": 0.0, "y": 0.0, "length": 3.0, "width": 6.0, "height": 2.5}],
        "pickups": [
            {"name": "Conv A", "x": -18.0, "y": -9.0, "length": 6.0, "width": 2.0, "height": 3.0},
            {"name": "Conv B", "x": 12.0, "y": -8.0, "length": 6.0, "width": 2.0, "height": 3.0},
        ],
        "dropoffs": [{"name": "Output", "x": 0.0, "y": 8.0, "length": 3.0, "width": 3.0, "height": 0.5}],
        "chargers": [],
    }
    if chargers:
        layout["chargers"] = [{"name": "Charger", "x": -18.0, "y": -6.0, "length": 2.0, "width": 2.0, "height": 2.0}]
    return layout


def bridge_step(mas, poses, outputs, dt):
    """Move each robot toward the brain's target at the commanded speed."""
    max_step = mas.robots[0].max_speed * dt
    new_poses = {}
    for r in mas.robots:
        tx, ty, speed = outputs[r.name]["target"]
        x, y, heading = poses[r.name]
        dx, dy = tx - x, ty - y
        d = math.hypot(dx, dy)
        if d > 1e-6 and speed > 1e-6:
            move = min(d, min(speed, r.max_speed) * dt, max_step)
            x += dx / d * move
            y += dy / d * move
            heading = math.degrees(math.atan2(dy, dx))
        new_poses[r.name] = (x, y, heading)
    return new_poses


class MASControlTests(unittest.TestCase):
    def test_the_brain_routes_around_a_no_go_area(self):
        layout = {
            "robots": [{"name": "Robot A", "x": -6.0, "y": 0.0}],
            "pickups": [{"name": "Conveyor", "x": 6.0, "y": 0.0}],
            "dropoffs": [{"name": "Output", "x": -5.0, "y": 0.0}],
            "obstacles": [],
            "walkways": [{"name": "Main walkway", "x": 0.0, "y": 0.0, "length": 16.0, "width": 10.0}],
            "noGoAreas": [{"name": "Closed Area", "x": 0.0, "y": 0.0, "length": 2.0, "width": 2.0, "yaw": 25}],
        }
        mas = WarehouseMAS(layout)
        poses = {"Robot A": (-6.0, 0.0, 0.0)}
        for _ in range(300):
            outputs = mas.update(poses)
            poses = bridge_step(mas, poses, outputs, 0.1)
            self.assertFalse(in_area((0.0, 0.0, 1.0, 1.0, 25), *poses["Robot A"][:2]))
            if outputs["Robot A"]["has_product"]:
                break
        self.assertTrue(outputs["Robot A"]["has_product"])

        layout["noGoAreas"][0].update(width=12.0, yaw=0)
        with self.assertRaisesRegex(ValueError, "Robot A to Conveyor"):
            WarehouseMAS(layout)

    def test_robots_ferry_and_avoid(self):
        mas = WarehouseMAS(make_layout(chargers=False), control_dt=0.1)
        poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
        prev_phase = {r.name: mas.state[r.name]["phase"] for r in mas.robots}
        min_sep, handoffs = 1e9, 0
        for _ in range(1500):
            outputs = mas.update(poses)
            for r in mas.robots:
                if outputs[r.name]["state"] != prev_phase[r.name]:
                    handoffs += 1
                    prev_phase[r.name] = outputs[r.name]["state"]
            poses = bridge_step(mas, poses, outputs, 0.1)
            names = list(poses)
            for i in range(len(names)):
                for j in range(i + 1, len(names)):
                    a, b = poses[names[i]], poses[names[j]]
                    min_sep = min(min_sep, math.hypot(a[0] - b[0], a[1] - b[1]))
                    self.assertTrue(mas.grid.is_free(*mas.grid.world_to_cell(a[0], a[1])))
        self.assertGreater(min_sep, 2 * mas.robots[0].radius * 0.6)
        self.assertGreaterEqual(handoffs, 2)

    def test_has_product_tracks_phase(self):
        mas = WarehouseMAS(make_layout(chargers=False), control_dt=0.1)
        poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
        # Initially heading to a pickup: not carrying anything.
        first = mas.update(poses)
        self.assertFalse(any(o["has_product"] for o in first.values()))
        carried = False
        for _ in range(1500):
            outputs = mas.update(poses)
            if any(o["has_product"] and o["state"] == "to_dropoff" for o in outputs.values()):
                carried = True
                break
            poses = bridge_step(mas, poses, outputs, 0.1)
        self.assertTrue(carried, "a robot should pick up a product and carry it to drop-off")

    def test_battery_drains_then_recharges_at_a_station(self):
        layout = make_layout(battery={"batteryLevel": 30.0, "lowBattery": 20.0, "chargeRate": 10.0}, chargers=True)
        mas = WarehouseMAS(layout, control_dt=0.1, drain_per_m=1.2)
        poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
        target_robot = mas.robots[0].name
        saw_charging = False
        battery_min = 1e9
        battery_after_min = 0.0
        for _ in range(1500):
            outputs = mas.update(poses)
            b = outputs[target_robot]["battery"]
            if outputs[target_robot]["state"] == "charging":
                saw_charging = True
            if b < battery_min:
                battery_min = b
            elif saw_charging:
                battery_after_min = max(battery_after_min, b)
            poses = bridge_step(mas, poses, outputs, 0.1)
        self.assertTrue(saw_charging, "low battery should send a robot to a charging station")
        self.assertLessEqual(battery_min, 20.0)                 # it did run low
        self.assertGreater(battery_after_min, battery_min + 5)  # and recovered while charging

    def test_opc_names_are_one_indexed(self):
        mas = WarehouseMAS(make_layout())
        self.assertEqual(set(mas.opc_names().values()), {"Robot1", "Robot2"})

    def test_update_reports_full_status(self):
        mas = WarehouseMAS(make_layout())
        poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
        outputs = mas.update(poses)
        self.assertEqual(set(outputs), {r.name for r in mas.robots})
        for out in outputs.values():
            self.assertEqual(len(out["target"]), 3)
            self.assertIn(out["state"], ("to_pickup", "to_dropoff", "to_charge", "charging"))
            self.assertIsInstance(out["has_product"], bool)
            self.assertGreaterEqual(out["battery"], 0.0)



def ring_walkways():
    """Four lanes around the rack, joining the pickups, the drop-off and the charger."""
    return [
        {"name": "South lane", "x": -3.0, "y": -8.0, "length": 38.0, "width": 5.0},
        {"name": "North lane", "x": -3.0, "y": 8.0, "length": 38.0, "width": 5.0},
        {"name": "West lane", "x": -18.0, "y": 0.0, "length": 5.0, "width": 21.0},
        {"name": "East lane", "x": 12.0, "y": 0.0, "length": 5.0, "width": 21.0},
    ]


def on_walkway(layout, x, y):
    return any(abs(x - w["x"]) <= w["length"] / 2 and abs(y - w["y"]) <= w["width"] / 2 for w in layout["walkways"])


class WalkwayTests(unittest.TestCase):
    def test_robots_drive_on_the_walkways_only(self):
        layout = make_layout(chargers=False)
        layout["walkways"] = ring_walkways()
        mas = WarehouseMAS(layout, control_dt=0.1)
        poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
        prev_phase = {r.name: mas.state[r.name]["phase"] for r in mas.robots}
        handoffs = 0
        for _ in range(1500):
            outputs = mas.update(poses)
            for r in mas.robots:
                if outputs[r.name]["state"] != prev_phase[r.name]:
                    handoffs += 1
                    prev_phase[r.name] = outputs[r.name]["state"]
            poses = bridge_step(mas, poses, outputs, 0.1)
            for name, (x, y, _) in poses.items():
                self.assertTrue(on_walkway(layout, x, y), "%s left the walkways at (%.1f, %.1f)" % (name, x, y))
        self.assertGreaterEqual(handoffs, 2, "robots should still deliver")

    def test_a_goal_off_every_walkway_is_named(self):
        layout = make_layout(chargers=True)
        layout["walkways"] = ring_walkways()
        layout["chargers"][0]["x"] = -30.0
        with self.assertRaisesRegex(ValueError, "charger 'Charger'"):
            WarehouseMAS(layout)

    def test_without_walkways_the_whole_floor_is_drivable(self):
        mas = WarehouseMAS(make_layout())
        self.assertTrue(mas.grid.is_free(*mas.grid.world_to_cell(-5.0, -2.0)))


class LaneRuleTests(unittest.TestCase):
    def _layout(self):
        layout = make_layout(chargers=False)
        layout["walkways"] = ring_walkways()
        return layout

    def test_robots_keep_one_way_lanes_and_speed_limits(self):
        layout = self._layout()
        lanes = {w["name"]: w for w in layout["walkways"]}
        lanes["South lane"]["direction"] = "Forward"
        lanes["North lane"]["direction"] = "Backward"
        lanes["East lane"]["speedLimitMps"] = 0.5
        mas = WarehouseMAS(layout, control_dt=0.1)
        poses = {r.name: (r.x, r.y, r.heading) for r in mas.robots}
        prev_phase = {r.name: mas.state[r.name]["phase"] for r in mas.robots}
        handoffs = 0
        inside = lambda w, x, y: abs(x - w["x"]) <= w["length"] / 2 and abs(y - w["y"]) <= w["width"] / 2
        for _ in range(2500):
            outputs = mas.update(poses)
            for r in mas.robots:
                if outputs[r.name]["state"] != prev_phase[r.name]:
                    handoffs += 1
                    prev_phase[r.name] = outputs[r.name]["state"]
                x, y, _ = poses[r.name]
                if inside(lanes["East lane"], x, y):
                    self.assertLessEqual(outputs[r.name]["target"][2], 0.5 + 1e-9)
            new_poses = bridge_step(mas, poses, outputs, 0.1)
            for name, (x, y, _) in poses.items():
                dx = new_poses[name][0] - x
                if inside(lanes["South lane"], x, y) and not inside(lanes["West lane"], x, y) \
                        and not inside(lanes["East lane"], x, y):
                    self.assertGreaterEqual(dx, -1e-9, "%s drove west on the south lane at x=%.1f" % (name, x))
                if inside(lanes["North lane"], x, y) and not inside(lanes["West lane"], x, y) \
                        and not inside(lanes["East lane"], x, y):
                    self.assertLessEqual(dx, 1e-9, "%s drove east on the north lane at x=%.1f" % (name, x))
            poses = new_poses
        self.assertGreaterEqual(handoffs, 2, "robots should still deliver")

    def test_an_unknown_direction_is_named(self):
        layout = self._layout()
        layout["walkways"][0]["direction"] = "North"
        with self.assertRaisesRegex(ValueError, "Walkway 'South lane' has Direction 'North'"):
            WarehouseMAS(layout)

    def test_a_trip_that_breaks_the_one_way_rules_is_named(self):
        layout = self._layout()
        for w in layout["walkways"]:
            w["direction"] = "Forward"  # south and north both point east: no way back west
        with self.assertRaisesRegex(ValueError, "No route keeps the walkway directions: .*Output to Conv A"):
            WarehouseMAS(layout)


class ModelSettingsTests(unittest.TestCase):
    def test_robots_use_the_speed_and_safe_distance_of_the_model(self):
        layout = make_layout()
        layout["robots"][0].update({"maxSpeedMps": 0.8, "safeDistanceM": 2.5})
        mas = WarehouseMAS(layout)
        self.assertEqual((mas.robots[0].max_speed, mas.robots[0].safe_distance), (0.8, 2.5))
        self.assertEqual((mas.robots[1].max_speed, mas.robots[1].safe_distance), (1.4, 0.0))


def fired_steps(first, count):
    """Records as WarehouseMAS.fired holds them, for one robot."""
    return [{"t": 0.1 * index, "robot": "Robot A", "robotId": "robot-a", "behaviour": "net",
             "transition": "net/t%d" % index, "from": "net/p%d" % index, "to": "net/p%d" % (index + 1)}
            for index in range(first, first + count)]


class StepWindowTests(unittest.TestCase):
    def test_entries_count_the_robot_steps_from_one(self):
        window = step_window([], fired_steps(0, 2))
        window = step_window(window, fired_steps(2, 1))
        self.assertEqual([json.loads(entry) for entry in window], [
            {"seq": 1, "behaviourId": "net", "transitionId": "net/t0", "from": "net/p0", "to": "net/p1"},
            {"seq": 2, "behaviourId": "net", "transitionId": "net/t1", "from": "net/p1", "to": "net/p2"},
            {"seq": 3, "behaviourId": "net", "transitionId": "net/t2", "from": "net/p2", "to": "net/p3"},
        ])
        self.assertNotIn(" ", window[0])

    def test_the_window_keeps_the_last_32_steps_oldest_first(self):
        window = []
        for first in range(0, 40, 5):
            window = step_window(window, fired_steps(first, 5))
        entries = [json.loads(entry) for entry in window]
        self.assertEqual([entry["seq"] for entry in entries], list(range(9, 41)))
        self.assertEqual((entries[0]["transitionId"], entries[-1]["transitionId"]), ("net/t8", "net/t39"))

    def test_no_steps_leave_the_window_as_it_was(self):
        window = step_window([], fired_steps(0, 1))
        self.assertEqual(step_window(window, []), window)


if __name__ == "__main__":
    unittest.main()

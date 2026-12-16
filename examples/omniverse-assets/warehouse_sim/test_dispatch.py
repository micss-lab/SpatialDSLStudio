"""Tests for task dispatch and for giving way by priority."""

import math
import unittest

from dispatch import Dispatcher
from test_brain import bridge_step
from warehouse_brain import WarehouseMAS


def dispatch_layout(policy=None, robots=None):
    layout = {
        "robots": [{"id": "r1", "name": "Robot 1", "x": 0.0, "y": 0.0},
                   {"id": "r2", "name": "Robot 2", "x": 10.0, "y": 2.0}],
        "obstacles": [],
        "pickups": [{"id": "p1", "name": "Far", "x": 9.0, "y": 0.0},
                    {"id": "p2", "name": "Near", "x": 1.0, "y": 0.0},
                    {"id": "p3", "name": "Middle", "x": 5.0, "y": 0.0}],
        "dropoffs": [{"id": "d1", "name": "Output", "x": 5.0, "y": 5.0}],
        "controllers": [{"id": "c1", "name": "Main Controller", "dispatchPolicy": policy,
                         "robots": robots if robots is not None else ["r1", "r2"]}],
        "tasks": [{"id": "t1", "name": "Task 1", "priority": 3, "robot": None, "pickup": "p1", "dropoff": "d1"},
                  {"id": "t2", "name": "Task 2", "priority": 2, "robot": None, "pickup": "p2", "dropoff": "d1"},
                  {"id": "t3", "name": "Task 3", "priority": 1, "robot": None, "pickup": "p3", "dropoff": "d1"}],
    }
    return layout


class DispatchPolicyTests(unittest.TestCase):
    def test_nearest_first_gives_the_task_with_the_nearest_pickup(self):
        dispatcher = Dispatcher(dispatch_layout("nearest-first"))
        self.assertEqual(dispatcher.take("Robot 1", 0.0, 0.0)["id"], "t2")
        self.assertEqual(dispatcher.take("Robot 2", 10.0, 0.0)["id"], "t1")

    def test_priority_first_gives_the_task_with_the_lowest_priority_number(self):
        dispatcher = Dispatcher(dispatch_layout("priority-first"))
        self.assertEqual([dispatcher.take(name, 0.0, 0.0)["id"] for name in ("Robot 1", "Robot 2")], ["t3", "t2"])

    def test_fifo_gives_the_task_that_waited_longest(self):
        dispatcher = Dispatcher(dispatch_layout("fifo"))
        self.assertEqual(dispatcher.take("Robot 1", 0.0, 0.0)["id"], "t1")
        dispatcher.finish("Robot 1")
        self.assertEqual([task["id"] for task in dispatcher.queue], ["t2", "t3", "t1"])
        self.assertEqual(dispatcher.take("Robot 1", 0.0, 0.0)["id"], "t2")

    def test_the_default_policy_is_nearest_first(self):
        self.assertEqual(Dispatcher(dispatch_layout(None)).policy, "nearest-first")

    def test_a_robot_keeps_its_task_until_it_drops_the_product(self):
        dispatcher = Dispatcher(dispatch_layout("fifo"))
        task = dispatcher.take("Robot 1", 0.0, 0.0)
        self.assertIs(dispatcher.take("Robot 1", 9.0, 0.0), task)
        self.assertEqual(dispatcher.dispatched, [{"t": 0.0, "robot": "Robot 1", "task": "t1"}])

    def test_an_assigned_task_goes_only_to_its_robot(self):
        layout = dispatch_layout("fifo")
        layout["tasks"][0]["robot"] = "r2"
        dispatcher = Dispatcher(layout)
        self.assertEqual(dispatcher.take("Robot 1", 0.0, 0.0)["id"], "t2")
        self.assertEqual(dispatcher.take("Robot 2", 0.0, 0.0)["id"], "t1")

    def test_unassigned_tasks_go_only_to_the_robots_the_controller_controls(self):
        dispatcher = Dispatcher(dispatch_layout("fifo", robots=["r2"]))
        self.assertIsNone(dispatcher.take("Robot 1", 0.0, 0.0))
        self.assertEqual(dispatcher.take("Robot 2", 0.0, 0.0)["id"], "t1")

    def test_the_dispatcher_names_the_element_it_cannot_use(self):
        with self.assertRaisesRegex(ValueError, "Main Controller.*'cheapest'.*nearest-first, priority-first, fifo"):
            Dispatcher(dispatch_layout("cheapest"))
        layout = dispatch_layout()
        layout["tasks"][1]["pickup"] = None
        with self.assertRaisesRegex(ValueError, r"Task 'Task 2' \(t2\) needs a pickup"):
            Dispatcher(layout)
        layout = dispatch_layout()
        layout["controllers"].append({"id": "c2", "name": "Second Controller"})
        with self.assertRaisesRegex(ValueError, "one WarehouseController.*Second Controller"):
            Dispatcher(layout)


class BrainDispatchTests(unittest.TestCase):
    def test_a_robot_without_a_task_waits_until_a_task_is_free(self):
        layout = dispatch_layout("nearest-first")
        layout["tasks"] = layout["tasks"][:1]
        mas = WarehouseMAS(layout)
        self.assertEqual(mas.dispatch.dispatched, [{"t": 0.0, "robot": "Robot 1", "task": "t1"}])
        robot2 = mas.robots[1]
        self.assertIsNone(robot2.goal)
        poses = {r.name: (r.x, r.y, 0.0) for r in mas.robots}
        for _ in range(600):
            outputs = mas.update(poses)
            if len(mas.dispatch.dispatched) == 1:
                self.assertEqual(outputs["Robot 2"]["target"][2], 0.0)
            poses = bridge_step(mas, poses, outputs, 0.1)
            if len(mas.dispatch.dispatched) == 2:
                break
        self.assertEqual([record["robot"] for record in mas.dispatch.dispatched], ["Robot 1", "Robot 2"])
        self.assertFalse(mas.state["Robot 1"]["has_product"])
        self.assertEqual(robot2.goal, (9.0, 0.0))


class GiveWayTests(unittest.TestCase):
    def layout(self, low_priority=2):
        return {
            "robots": [{"id": "h", "name": "High", "x": 2.0, "y": 0.0, "priority": 1,
                        "collisionThresholdM": 2.8, "avoidanceOffsetM": 1.5},
                       {"id": "l", "name": "Low", "x": 0.0, "y": 0.0, "priority": low_priority,
                        "collisionThresholdM": 2.8, "avoidanceOffsetM": 1.5}],
            "obstacles": [],
            "pickups": [{"id": "west", "name": "West", "x": -6.0, "y": 0.0},
                        {"id": "east", "name": "East", "x": 8.0, "y": 0.0}],
            "dropoffs": [{"id": "out", "name": "Output", "x": 0.0, "y": -6.0}],
        }

    def test_the_robot_with_the_higher_priority_number_steps_aside_and_then_resumes(self):
        mas = WarehouseMAS(self.layout())
        high, low = mas.robots
        low_goal, high_goal = low.goal, high.goal
        mas.update({"High": (2.0, 0.0, -90.0), "Low": (0.0, 0.0, 0.0)})
        self.assertIsNone(mas.yielding["High"])
        self.assertEqual(high.goal, high_goal)
        # Square to the line towards High, on the side against High's heading (-90 deg).
        self.assertEqual(low.goal, (0.0, 1.5))

        mas.update({"High": (1.5, -0.5, -90.0), "Low": (0.0, 1.0, 90.0)})
        self.assertEqual(low.goal, (0.0, 1.5))
        mas.update({"High": (2.0, -3.0, -90.0), "Low": (0.0, 1.5, 90.0)})
        self.assertIsNone(mas.yielding["Low"])
        self.assertEqual(low.goal, low_goal)

    def test_robots_with_the_same_priority_do_not_step_aside(self):
        mas = WarehouseMAS(self.layout(low_priority=1))
        goals = [robot.goal for robot in mas.robots]
        mas.update({"High": (2.0, 0.0, -90.0), "Low": (0.0, 0.0, 0.0)})
        self.assertEqual([robot.goal for robot in mas.robots], goals)

    def test_a_robot_that_gives_way_does_not_arrive_at_its_target(self):
        layout = self.layout()
        layout["pickups"] = [{"id": "near", "name": "Near", "x": 0.0, "y": 0.5}]
        mas = WarehouseMAS(layout)
        low = mas.robots[1]
        mas.update({"High": (2.0, 0.0, -90.0), "Low": (0.0, 0.5, 0.0)})
        aside = low.goal
        self.assertGreater(math.hypot(aside[0], aside[1] - 0.5), 1.4)
        mas.update({"High": (2.0, 0.0, -90.0), "Low": (aside[0], aside[1], 90.0)})
        self.assertTrue(low.arrived)
        self.assertFalse(mas.state["Low"]["has_product"])


if __name__ == "__main__":
    unittest.main()

"""Your robot brain: it decides where each robot drives. Change it as you like.

Test it on your computer, in the folder of the download. This needs no GPU:
    pip install asyncua
    python3 omniverse-assets/warehouse_sim/run_standin_sim.py --brain "python3 my_brain.py"

In Isaac Sim, write  python3 my_brain.py  in "Robot brain" of Run on Kaggle.
"""
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "omniverse-assets", "warehouse_sim"))

import nav
from warehouse_brain import floor_grid, main, robot_radius

PLAN_SECONDS = 0.1  # the brain runs 10 times each second
LOOK_AHEAD_SECONDS = 0.7


class MyBrain:
    """Each free robot takes the nearest pickup that no other robot drives to, then the nearest drop-off."""

    def __init__(self, layout):
        self.robots = [nav.Robot(robot["name"], robot["x"], robot["y"], robot_radius(robot),
                                 robot.get("maxSpeedMps") or 1.4, robot.get("safeDistanceM") or 0.0)
                       for robot in layout["robots"]]
        self.drive = nav.NavController(floor_grid(layout), self.robots, goal_tol=1.0)
        self.pickups = [(station["x"], station["y"]) for station in layout["pickups"]]
        self.dropoffs = [(station["x"], station["y"]) for station in layout["dropoffs"]]
        self.goal = {}
        self.carries = {robot.name: False for robot in self.robots}
        for robot in self.robots:
            self.go(robot, self.pickups)

    def go(self, robot, stations):
        """This is the decision to change, for example to use the priority of a task."""
        others = [goal for name, goal in self.goal.items() if name != robot.name]
        free = [station for station in stations if station not in others] or stations
        self.goal[robot.name] = min(free, key=lambda station: math.dist(station, (robot.x, robot.y)))
        self.drive.set_goal(robot, self.goal[robot.name])

    def update(self, reported):
        """reported: {name: (x, y, heading)} in metres and degrees. Returns the next point and speed of each robot."""
        for robot in self.robots:
            robot.x, robot.y, robot.heading = reported[robot.name]
            if robot.arrived:
                self.carries[robot.name] = not self.carries[robot.name]
                self.go(robot, self.dropoffs if self.carries[robot.name] else self.pickups)
        speeds = self.drive.plan_velocities(PLAN_SECONDS)
        return {robot.name: {
            "target": (robot.x + speeds[robot.name][0] * LOOK_AHEAD_SECONDS,
                       robot.y + speeds[robot.name][1] * LOOK_AHEAD_SECONDS,
                       math.hypot(*speeds[robot.name])),
            "state": "to drop-off" if self.carries[robot.name] else "to pickup",
            "has_product": self.carries[robot.name],
        } for robot in self.robots}


if __name__ == "__main__":
    main(MyBrain)

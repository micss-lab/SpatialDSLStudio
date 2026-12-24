"""Runs the robot brain on a layout, with robots that follow it exactly, and prints the behaviour steps as JSON."""

import json
import math
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../examples/omniverse-assets/warehouse_sim"))
from layout import load_layout  # noqa: E402
from warehouse_brain import WarehouseMAS  # noqa: E402

DT = 0.1


def main(layout_path, seconds):
    layout = load_layout(layout_path)
    brain = WarehouseMAS(layout, control_dt=DT)
    poses = {robot.name: (robot.x, robot.y, 0.0) for robot in brain.robots}
    for _ in range(int(round(seconds / DT))):
        outputs = brain.update(poses)
        for robot in brain.robots:
            x, y, heading = poses[robot.name]
            tx, ty, speed = outputs[robot.name]["target"]
            distance = math.hypot(tx - x, ty - y)
            if distance > 1e-6 and speed > 1e-6:
                move = min(distance, min(speed, robot.max_speed) * DT)
                x += (tx - x) / distance * move
                y += (ty - y) / distance * move
            poses[robot.name] = (x, y, heading)
    json.dump(brain.fired, sys.stdout)


main(sys.argv[1], float(sys.argv[2]))

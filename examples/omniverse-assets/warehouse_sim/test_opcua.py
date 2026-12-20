"""The brain's OPC UA server with a client that talks to it as the Isaac Sim bridge does.

Needs asyncua; skipped without it.
"""

import contextlib
import io
import math
import os
import socket
import tempfile
import threading
import time
import unittest

import observe
from warehouse_brain import WarehouseMAS, serve

try:
    from asyncua import ua
    from asyncua.sync import Client
    HAVE_ASYNCUA = True
except ImportError:
    HAVE_ASYNCUA = False

NAMESPACE = "urn:warehouse:mas"
LAYOUT = {
    "robots": [
        {"id": "robot-a", "name": "Robot A", "x": -3.0, "y": 0.0},
        {"id": "robot-b", "name": "Robot B", "x": 3.0, "y": 0.0},
    ],
    "obstacles": [],
    "pickups": [
        {"id": "pickup-a", "name": "Pickup A", "x": -3.0, "y": 0.5, "length": 1.0, "width": 1.0, "height": 1.0},
        {"id": "pickup-b", "name": "Pickup B", "x": 3.0, "y": 0.5, "length": 1.0, "width": 1.0, "height": 1.0},
    ],
    "dropoffs": [
        {"id": "dropoff-a", "name": "Drop-off A", "x": -3.0, "y": 3.5, "length": 1.0, "width": 1.0, "height": 0.5},
        {"id": "dropoff-b", "name": "Drop-off B", "x": 3.0, "y": 3.5, "length": 1.0, "width": 1.0, "height": 0.5},
    ],
    "chargers": [],
}


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait_for_port(port, seconds=10.0):
    """Wait until the server listens. A client that fails to connect leaves its asyncua thread running."""
    deadline = time.monotonic() + seconds
    while True:
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            return
        except OSError:
            if time.monotonic() > deadline:
                raise
            time.sleep(0.1)


@unittest.skipUnless(HAVE_ASYNCUA, "asyncua is not installed")
class BrainServerTests(unittest.TestCase):
    def setUp(self):
        port = free_port()
        self.endpoint = "opc.tcp://127.0.0.1:%d/warehouse/mas" % port
        self.stop = threading.Event()
        server = threading.Thread(target=serve, args=(WarehouseMAS(LAYOUT), self.endpoint, 20.0, self.stop))
        server.start()
        self.addCleanup(server.join, 10)
        self.addCleanup(self.stop.set)
        wait_for_port(port)
        self.client = Client(self.endpoint)
        self.client.connect()
        self.addCleanup(self.client.disconnect)

    def test_the_simulator_records_the_steps_the_brain_fires(self):
        idx = self.client.get_namespace_index(NAMESPACE)
        robots = [{"id": record["id"], "x": record["x"], "y": record["y"], "heading": 0.0,
                   "location": self.client.get_node(ua.NodeId("Robot%d/Location" % index, idx)),
                   "target": self.client.get_node(ua.NodeId("Robot%d/Target" % index, idx)),
                   "steps": self.client.get_node(ua.NodeId("Robot%d/Steps" % index, idx))}
                  for index, record in enumerate(LAYOUT["robots"], 1)]
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = os.path.join(directory.name, "observations.jsonl")
        recorder = observe.ObservationRecorder(path, source="test")

        dt, sim_time = 0.05, 0.0
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            while sim_time < 15.0 and recorder.transitions < 4:
                for robot in robots:
                    tx, ty, speed = robot["target"].get_value()
                    dx, dy = tx - robot["x"], ty - robot["y"]
                    distance = math.hypot(dx, dy)
                    if distance > 1e-6:
                        move = min(distance, min(speed, 1.4) * dt)
                        robot["x"] += dx / distance * move
                        robot["y"] += dy / distance * move
                        robot["heading"] = math.degrees(math.atan2(dy, dx))
                    robot["location"].set_value(ua.DataValue(ua.Variant(
                        [robot["x"], robot["y"], robot["heading"]], ua.VariantType.Double)))
                    recorder.brain_steps(sim_time, robot["id"], robot["steps"].get_value())
                sim_time += dt
                time.sleep(dt)
        recorder.close()

        self.assertNotIn("warning", output.getvalue())
        steps = observe.read_transitions(path)
        for robot_id in ("robot-a", "robot-b"):
            own = [(step["transitionId"], step["from"], step["to"]) for step in steps if step["robotId"] == robot_id]
            self.assertEqual(own[:2], [
                ("default/picked-up", "default/to_pickup", "default/to_dropoff"),
                ("default/dropped-off", "default/to_dropoff", "default/to_pickup"),
            ])
        self.assertEqual({step["behaviourId"] for step in steps}, {"default"})
        self.assertEqual([step["t"] for step in steps], sorted(step["t"] for step in steps))
        self.assertGreater(steps[-1]["t"], 1.0, "the drop-offs are 3.5 m from the pickups")


if __name__ == "__main__":
    unittest.main()

"""Tests for the observation log and the simulator stand-in (no Isaac Sim needed).

The snapshot test reads a USD stage and is skipped when pxr is not installed.
"""

import contextlib
import io
import json
import os
import tempfile
import unittest

import observe
import run_standin_sim
from test_brain import fired_steps
from warehouse_brain import step_window

try:
    from pxr import Usd  # noqa: F401
    HAVE_PXR = True
except ImportError:
    HAVE_PXR = False

LAYOUT = {
    "units": "m",
    "robots": [
        {"id": "robot-a", "name": "Robot A", "x": -18.0, "y": -8.0, "z": 0.0},
        {"id": "robot-b", "name": "Robot B", "x": 12.0, "y": -8.0, "z": 0.0},
    ],
    "obstacles": [{"id": "rack", "name": "Rack", "x": 0.0, "y": 0.0, "z": 0.0, "length": 3.0, "width": 6.0, "height": 2.5}],
    "pickups": [
        {"id": "conv-a", "name": "Conv A", "x": -18.0, "y": -9.0, "z": 0.0, "length": 6.0, "width": 2.0, "height": 3.0},
        {"id": "conv-b", "name": "Conv B", "x": 12.0, "y": -8.0, "z": 0.0, "length": 6.0, "width": 2.0, "height": 3.0},
    ],
    "dropoffs": [{"id": "output", "name": "Output", "x": 0.0, "y": 8.0, "z": 0.0, "length": 3.0, "width": 3.0, "height": 0.5}],
    "chargers": [],
    "drones": [],
}

ROOT_SCENE = """#usda 1.0
(
    defaultPrim = "World"
    metersPerUnit = 1
    upAxis = "Z"
    subLayers = [
        @./stamped.usda@
    ]
)
"""

STAMPED_LAYER = """#usda 1.0
(
    defaultPrim = "World"
    metersPerUnit = 1
    upAxis = "Z"
)

def Xform "World"
{
    def Xform "Rack_0"
    {
        custom string spatialDsl:elementId = "rack"
        double3 xformOp:translate = (10, 12, 1.25)
        float xformOp:rotateZ = 30
        double3 xformOp:scale = (2, 1, 2.5)
        uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:rotateZ", "xformOp:scale"]
    }

    def Xform "Unstamped"
    {
    }
}
"""


class ObservationTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.layout_path = self.path("warehouse_layout.json")
        with open(self.layout_path, "w", encoding="utf-8") as handle:
            json.dump(LAYOUT, handle)
        self.authored_path = self.path("authored.jsonl")
        self.bundle = observe.bundle_record({"warehouse_layout.json": observe.file_sha256(self.layout_path)})
        recorder = observe.ObservationRecorder(self.authored_path, source="usd-authored", bundle=self.bundle)
        recorder.sample(0.0, [
            {"elementId": record["id"], "prim": "/World/" + record["id"], "layer": "warehouse_layout.usda",
             "x": record["x"], "y": record["y"], "z": record["z"] + record.get("height", 0.0) / 2.0, "yaw": 0.0}
            for group in ("robots", "obstacles", "pickups", "dropoffs") for record in LAYOUT[group]
        ])
        recorder.close()

    def path(self, name):
        return os.path.join(self.directory.name, name)

    def run_standin(self, **options):
        out = self.path("observations.jsonl")
        run_standin_sim.run(self.layout_path, self.authored_path, out, seconds=10.0, **options)
        return observe.read_log(out)

    def test_log_starts_with_a_header_and_groups_samples_by_time(self):
        header, samples = observe.read_log(self.authored_path)
        self.assertEqual(header["schema"], observe.SCHEMA)
        self.assertEqual(header["units"], {"length": "m", "angle": "deg"})
        self.assertEqual(len(samples), 1)
        self.assertEqual(samples[0][1]["rack"]["z"], 1.25)

    def test_standin_moves_only_the_robots_and_binds_the_log_to_the_bundle(self):
        header, samples = self.run_standin()
        self.assertEqual(header["controlledElementIds"], ["robot-a", "robot-b"])
        self.assertEqual(header["bundleFingerprint"], self.bundle["bundleFingerprint"])
        self.assertEqual(header["bundleFiles"], self.bundle["bundleFiles"])
        self.assertEqual(len(samples), 21)  # 2 Hz over 10 s, both ends included
        first, last = samples[0][1], samples[-1][1]
        self.assertEqual((first["rack"]["x"], first["rack"]["y"]), (last["rack"]["x"], last["rack"]["y"]))
        self.assertNotEqual((first["robot-a"]["x"], first["robot-a"]["y"]),
                            (last["robot-a"]["x"], last["robot-a"]["y"]))

    def test_standin_writes_each_behaviour_step_that_pose_readers_skip(self):
        header, samples = self.run_standin()
        steps = observe.read_transitions(self.path("observations.jsonl"))
        self.assertEqual(len(samples), 21)
        self.assertTrue(steps)
        self.assertEqual({step["robotId"] for step in steps}, {"robot-a", "robot-b"})
        first = steps[0]
        self.assertEqual(sorted(first), ["behaviourId", "from", "kind", "robotId", "t", "to", "transitionId"])
        self.assertEqual((first["behaviourId"], first["transitionId"]), ("default", "default/picked-up"))
        self.assertEqual((first["from"], first["to"]), ("default/to_pickup", "default/to_dropoff"))
        for robot in ("robot-a", "robot-b"):
            own = [step for step in steps if step["robotId"] == robot]
            self.assertEqual([step["from"] for step in own[1:]], [step["to"] for step in own[:-1]])
        self.assertEqual([step["t"] for step in steps], sorted(step["t"] for step in steps))

    def test_disturbance_displaces_the_element_from_its_time_on(self):
        disturbance = run_standin_sim.parse_disturbance("Rack:-1.2,0.5,0,15@4")
        _, samples = self.run_standin(disturbances=[disturbance])
        by_time = dict(samples)
        self.assertEqual(by_time[3.5]["rack"]["x"], 0.0)
        self.assertAlmostEqual(by_time[4.0]["rack"]["x"], -1.2)
        self.assertAlmostEqual(by_time[10.0]["rack"]["y"], 0.5)
        self.assertAlmostEqual(by_time[10.0]["rack"]["yaw"], 15.0)

    def test_disturbing_a_robot_moves_the_pose_the_brain_sees(self):
        disturbance = run_standin_sim.parse_disturbance("Robot A:2,3,0,15@0")
        _, samples = self.run_standin(disturbances=[disturbance])
        first, second = samples[0][1]["robot-a"], samples[1][1]["robot-a"]
        self.assertEqual((first["x"], first["y"], first["yaw"]), (-16.0, -5.0, 15.0))
        # The brain continues from the displaced pose instead of snapping back to (-18, -8).
        self.assertLess(((second["x"] + 16.0) ** 2 + (second["y"] + 5.0) ** 2) ** 0.5, 1.0)

    def test_standin_refuses_a_layout_from_another_generation(self):
        with open(self.layout_path, "w", encoding="utf-8") as handle:
            json.dump({**LAYOUT, "obstacles": []}, handle)
        with self.assertRaises(SystemExit):
            self.run_standin()

    @unittest.skipUnless(HAVE_PXR, "pxr (usd-core) is not installed")
    def test_snapshot_reads_the_stamp_pose_authoring_layer_and_bundle(self):
        scene = self.path("scene.usda")
        with open(scene, "w", encoding="utf-8") as handle:
            handle.write(ROOT_SCENE)
        with open(self.path("stamped.usda"), "w", encoding="utf-8") as handle:
            handle.write(STAMPED_LAYER)
        out = self.path("snapshot.jsonl")
        self.assertEqual(observe.snapshot(scene, out, self.layout_path), 1)
        header, samples = observe.read_log(out)
        record = samples[0][1]["rack"]
        self.assertEqual(header["source"], "usd-authored")
        self.assertEqual(sorted(header["bundleFiles"]), ["scene.usda", "stamped.usda", "warehouse_layout.json"])
        self.assertEqual((record["prim"], record["layer"]), ("/World/Rack_0", "stamped.usda"))
        self.assertEqual((record["x"], record["y"], record["z"]), (10.0, 12.0, 1.25))
        self.assertAlmostEqual(record["yaw"], 30.0, places=4)


class BrainStepTests(unittest.TestCase):
    """The steps a simulator reads from the brain's Robot{n}/Steps windows over OPC UA."""

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = os.path.join(directory.name, "observations.jsonl")
        self.recorder = observe.ObservationRecorder(self.path, source="test")

    def record(self, reads):
        """reads: (t, robot ID, window) for each read of a window. Returns the transition records and the output."""
        with contextlib.redirect_stdout(io.StringIO()) as output:
            for t, robot_id, window in reads:
                self.recorder.brain_steps(t, robot_id, window)
        self.recorder.close()
        return observe.read_transitions(self.path), output.getvalue()

    def test_each_new_step_is_written_once_at_the_simulator_time(self):
        first = step_window([], fired_steps(0, 1))
        later = step_window(first, fired_steps(1, 2))
        steps, output = self.record([(0.5, "robot-a", first), (0.6, "robot-a", first), (1.0, "robot-a", later),
                                     (1.0, "robot-b", first), (1.1, "robot-b", None)])
        self.assertEqual(output, "")
        self.assertEqual([(step["t"], step["robotId"], step["transitionId"]) for step in steps], [
            (0.5, "robot-a", "net/t0"), (1.0, "robot-a", "net/t1"), (1.0, "robot-a", "net/t2"), (1.0, "robot-b", "net/t0"),
        ])
        self.assertEqual(steps[0], {"kind": "transition", "t": 0.5, "robotId": "robot-a", "behaviourId": "net",
                                    "transitionId": "net/t0", "from": "net/p0", "to": "net/p1"})
        self.assertEqual(self.recorder.transitions, 4)

    def test_one_warning_names_the_steps_that_left_the_window_unread(self):
        first = step_window([], fired_steps(0, 1))
        behind = step_window(first, fired_steps(1, 40))
        steps, output = self.record([(0.5, "robot-a", first), (9.0, "robot-a", behind)])
        self.assertEqual(output.splitlines(), [
            "[observe] warning: 8 behaviour steps of robot robot-a are not in the log, because the simulator fell "
            "behind the brain"])
        self.assertEqual([step["transitionId"] for step in steps], ["net/t0"] + ["net/t%d" % i for i in range(9, 41)])


if __name__ == "__main__":
    unittest.main()

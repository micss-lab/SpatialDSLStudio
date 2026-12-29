"""The simulator's side of the link to a brain, and the quick simulator with a brain in another process.

Needs asyncua; skipped without it.
"""

import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import time
import unittest

import observe
import run_standin_sim
from brain_link import NAMESPACE, BrainError, BrainLink, Deliveries, free_endpoint, started_brain
from test_opcua import LAYOUT

HERE = os.path.dirname(os.path.abspath(__file__))
OWN_BRAIN = os.path.join(HERE, "..", "..", "own-brain", "my_brain.py")
PYTHON = 'PYTHONPATH="%s" "%s"' % (HERE, sys.executable)

# A brain with only the nodes that its first argument names.
SMALL_BRAIN = """
import os, sys, time
from asyncua import ua
from asyncua.sync import Server
server = Server()
server.set_endpoint(os.environ["STUDIO_OPCUA_ENDPOINT"])
space = server.register_namespace(sys.argv[2])
# asyncua 3 takes a node ID only in add_variable_with_id, which asyncua 1 does not have.
add = getattr(server.nodes.objects, "add_variable_with_id", server.nodes.objects.add_variable)
for name in sys.argv[1].split(","):
    for robot in (1, 2):
        node = "Robot%d/%s" % (robot, name)
        value = ua.Variant([9.0, 0.0, 1.0], ua.VariantType.Double)
        add(ua.NodeId(node, space), ua.QualifiedName(node, space), value).set_writable()
server.start()
time.sleep(60)
"""


class DeliveryTests(unittest.TestCase):
    def test_counts_a_delivery_when_a_robot_no_longer_carries_a_product(self):
        deliveries = Deliveries("test")
        with contextlib.redirect_stdout(io.StringIO()) as output:
            for t, carries in enumerate([False, True, True, False, False, True]):
                deliveries.note(t, "Robot A", carries)
        self.assertEqual(deliveries.count, {"Robot A": 1})
        self.assertEqual([line.split("s  ")[1] for line in output.getvalue().splitlines()],
                         ["Robot A picks a product", "Robot A delivers a product", "Robot A picks a product"])


@unittest.skipUnless(importlib.util.find_spec("asyncua"), "asyncua is not installed")
class BrainLinkTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = directory.name
        self.layout = self.write("warehouse_layout.json", json.dumps(dict(LAYOUT, units="m")))
        self.small_brain = self.write("small_brain.py", SMALL_BRAIN)

    def write(self, name, text):
        path = os.path.join(self.folder, name)
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(text)
        return path

    def simulate(self, brain, *options):
        out = os.path.join(self.folder, "observations.jsonl")
        arguments = sys.argv
        sys.argv = ["run_standin_sim.py", "--layout", self.layout, "--observe-out", out, "--brain", brain, "--brain-wait", "20", *options]
        try:
            with contextlib.redirect_stdout(io.StringIO()) as output:
                run_standin_sim.main()
        finally:
            sys.argv = arguments
        return out, output.getvalue()

    def test_the_example_brain_delivers(self):
        out, output = self.simulate('%s "%s"' % (PYTHON, OWN_BRAIN), "--seconds", "24", "--speed", "3")
        self.assertRegex(output, r"Robot A drove [1-9][\d.]* m and delivered [1-9]")
        self.assertRegex(output, r"Robot B drove [1-9][\d.]* m and delivered [1-9]")
        header, _ = observe.read_log(out)
        self.assertEqual(header["bundleFiles"], {"warehouse_layout.json": observe.file_sha256(self.layout)})

    def test_the_generated_brain_reads_the_variables_and_sends_its_steps(self):
        out, _ = self.simulate('"%s" "%s"' % (sys.executable, os.path.join(HERE, "warehouse_brain.py")), "--seconds", "9", "--speed", "3")
        self.assertIn("default/picked-up", [step["transitionId"] for step in observe.read_transitions(out)])

    def test_a_brain_needs_only_location_and_target(self):
        out, output = self.simulate('%s "%s" Location,Target %s' % (PYTHON, self.small_brain, NAMESPACE), "--seconds", "2", "--speed", "4")
        self.assertRegex(output, r"Robot A drove 2\.[01] m and delivered 0")
        self.assertEqual(observe.read_transitions(out), [])

    def test_says_what_is_wrong_with_a_brain(self):
        endpoint = free_endpoint()
        for nodes, namespace, message in (("Location", NAMESPACE, "no node Robot1/Target"), ("Location,Target", "urn:other", "no namespace")):
            with self.subTest(message), started_brain('%s "%s" %s %s' % (PYTHON, self.small_brain, nodes, namespace), self.layout, endpoint):
                with self.assertRaisesRegex(BrainError, message):
                    BrainLink(endpoint, 2, wait_s=4.0)
        with self.subTest("the address is free again, and nobody answers"), self.assertRaisesRegex(BrainError, "No brain answers"):
            BrainLink(endpoint, 2, wait_s=0.5)

    def test_a_brain_that_stops_ends_the_run_at_once(self):
        begun = time.monotonic()
        with self.assertRaisesRegex(SystemExit, "The brain stopped before the simulation started"):
            self.simulate("exit 3")
        self.assertLess(time.monotonic() - begun, 5.0)


if __name__ == "__main__":
    unittest.main()

"""The simulator's side of the link to a robot brain.

A brain is any program, in any language, that hosts the OPC UA server of the
README ("OPC UA node contract"). The quick simulator (run_standin_sim.py) and
the Isaac Sim bridge (run_warehouse_sim.py) both talk to it through BrainLink.

A program that starts a brain gives it two environment variables:

  STUDIO_LAYOUT          the path of warehouse_layout.json
  STUDIO_OPCUA_ENDPOINT  the address at which the brain hosts its server
"""

import contextlib
import logging
import os
import signal
import socket
import subprocess
import time
from urllib.parse import urlparse

NAMESPACE = "urn:warehouse:mas"
LAYOUT_VARIABLE = "STUDIO_LAYOUT"
ENDPOINT_VARIABLE = "STUDIO_OPCUA_ENDPOINT"


class BrainError(Exception):
    """The brain does not answer, or it does not keep the node contract."""


def free_endpoint():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return "opc.tcp://127.0.0.1:%d/warehouse/mas" % probe.getsockname()[1]


@contextlib.contextmanager
def started_brain(command, layout_path, endpoint):
    """Run the command of a brain, and stop it with every program that it started."""
    environment = dict(os.environ, **{LAYOUT_VARIABLE: os.path.abspath(layout_path), ENDPOINT_VARIABLE: endpoint})
    process = subprocess.Popen(command, shell=True, env=environment, stdin=subprocess.DEVNULL, start_new_session=True)
    try:
        yield process
    finally:
        _stop(process)


def _stop(process):
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True)
        process.wait()
        return
    for number in (signal.SIGTERM, signal.SIGKILL):
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, number)
        with contextlib.suppress(subprocess.TimeoutExpired):
            process.wait(5)


class BrainLink:
    """An OPC UA client of a brain. Robots have the numbers 1..count, in the order of the layout."""

    def __init__(self, endpoint, count, wait_s=120.0, running=lambda: True):
        """Wait for the server and its nodes. `running` tells if the program of the brain still runs."""
        try:
            from asyncua import ua
            from asyncua.sync import Client
        except ImportError:
            raise BrainError("The link to the brain needs the Python package asyncua: pip install asyncua")
        # Its warnings are about session times and encryption, which a local link does not need.
        logging.getLogger("asyncua").setLevel(logging.ERROR)
        self._double = ua.VariantType.Double
        self._endpoint = endpoint
        deadline = time.monotonic() + wait_s

        def pause(problem):
            if not running():
                raise BrainError("The brain stopped before the simulation started. Read its text above.")
            if time.monotonic() > deadline:
                raise BrainError(problem)
            time.sleep(0.2)

        # A client that cannot connect leaves its thread running, so wait for the port first.
        address = urlparse(endpoint)
        while True:
            try:
                socket.create_connection((address.hostname, address.port or 4840), 1.0).close()
                break
            except OSError:
                pause("No brain answers at %s. The brain must host its OPC UA server at the address in %s."
                      % (endpoint, ENDPOINT_VARIABLE))
        self._client = Client(endpoint)
        try:
            self._client.connect()
            while True:
                try:
                    index = self._client.get_namespace_index(NAMESPACE)
                    break
                except ValueError:
                    pause("The server at %s has no namespace %s." % (endpoint, NAMESPACE))
            node = lambda number, name: self._client.get_node(ua.NodeId("Robot%d/%s" % (number, name), index))
            self._nodes = {}
            for number in range(1, count + 1):
                for name in ("Location", "Target", "HasProduct", "Steps"):
                    while name not in self._nodes.setdefault(number, {}):
                        try:
                            node(number, name).read_value()
                            self._nodes[number][name] = node(number, name)
                        except ua.UaStatusCodeError:
                            if name in ("HasProduct", "Steps"):
                                self._nodes[number][name] = None
                            else:
                                pause("The brain has no node Robot%d/%s in the namespace %s." % (number, name, NAMESPACE))
        except BrainError:
            self.close()
            raise
        except Exception as error:
            self.close()
            raise BrainError("The simulator could not connect to the brain at %s: %r" % (endpoint, error))

    def _read(self, number, name):
        node = self._nodes[number][name]
        if node is None:
            return None
        try:
            return node.read_value()
        except Exception as error:
            raise BrainError("The brain at %s does not answer any more: %r" % (self._endpoint, error))

    def report(self, number, x, y, heading):
        """Tell the brain where a robot is, in metres and degrees."""
        try:
            self._nodes[number]["Location"].write_value([float(x), float(y), float(heading)], self._double)
        except Exception as error:
            raise BrainError("The brain does not take Robot%d/Location. It must be a writable Double[3]: %r" % (number, error))

    def target(self, number):
        """(x, y, speed) of the next point to drive to, or None while the brain has given none."""
        value = self._read(number, "Target")
        if not value:
            return None
        if not isinstance(value, (list, tuple)) or len(value) != 3:
            raise BrainError("Robot%d/Target is %r. It must be [x, y, speed]." % (number, value))
        return tuple(float(part) for part in value)

    def steps(self, number):
        return self._read(number, "Steps") or []

    def has_product(self, number):
        return bool(self._read(number, "HasProduct"))

    def close(self):
        with contextlib.suppress(Exception):
            self._client.disconnect()


class Deliveries:
    """Prints and counts the products that the robots pick and deliver, from their HasProduct values."""

    def __init__(self, label):
        self.count = {}
        self._label = label
        self._carries = {}

    def note(self, t, robot, carries):
        if carries == self._carries.get(robot, False):
            return
        self._carries[robot] = carries
        if not carries:
            self.count[robot] = self.count.get(robot, 0) + 1
        print("[%s] %7.1f s  %s %s a product" % (self._label, t, robot, "picks" if carries else "delivers"), flush=True)

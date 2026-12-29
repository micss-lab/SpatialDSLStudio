"""Quick simulator, a stand-in for Isaac Sim that needs no GPU.

A robot brain drives the robots kinematically, exactly as the Isaac Sim bridge
does in its default control mode, and the run is recorded in the same
observation log (see observe.py), with a transition record for each behaviour
step the brain fires. Everything the brain does not drive stays at
its authored pose unless a disturbance moves it, which is what a physics engine
does when something pushes an object or an asset does not rest where it was
placed. The robots drive through solid elements: nothing here stops them.

The brain of the model, as fast as the computer can:
  python3 run_standin_sim.py

Your own brain, in any language, over OPC UA (needs asyncua) and in real time:
  python3 run_standin_sim.py --brain "python3 my_brain.py"

`--brain` starts the command and stops it at the end (see brain_link.py).
`--endpoint` alone connects to a brain that runs already.
`--authored` is the output of `observe.py snapshot --layout` for the same
generated bundle as `--layout`. Without it, the poses come from the layout.
`--disturb NAME:DX,DY[,DZ[,DYAW]]@T` displaces the named element by metres and
degrees at simulation time T (repeatable). T = 0 means the element never sits
at its authored pose.
"""

import argparse
import contextlib
import math
import os
import time

from brain_link import BrainError, BrainLink, Deliveries, free_endpoint, started_brain
from layout import default_layout_path, load_layout
from observe import ObservationRecorder, bundle_record, file_sha256, read_log
from warehouse_brain import WarehouseMAS

CONTROL_DT = 0.1
DEFAULT_MAX_SPEED = 1.4


class GeneratedBrain:
    """The brain of the model, in this process: no OPC UA, and no waiting for the clock."""

    def __init__(self, layout):
        self.mas = WarehouseMAS(layout, control_dt=CONTROL_DT)
        self.written = 0

    def exchange(self, t, reported, recorder):
        """Give the brain the poses {name: (x, y, heading)}. Returns {name: (target, carries a product)}."""
        outputs = self.mas.update(reported)
        for step in self.mas.fired[self.written:]:
            recorder.transition(step["t"], robot_id=step["robotId"], behaviour_id=step["behaviour"],
                                transition_id=step["transition"], source=step["from"], target=step["to"])
        self.written = len(self.mas.fired)
        return {name: (out["target"], out["has_product"]) for name, out in outputs.items()}


class LinkedBrain:
    """A brain in another process. It has its own clock, so the simulation keeps to real time."""

    def __init__(self, layout, link, speed=1.0):
        self.robots = [(number, robot["name"], robot["id"]) for number, robot in enumerate(layout["robots"], 1)]
        self.link = link
        self.period = CONTROL_DT / speed
        self.due = None

    def exchange(self, t, reported, recorder):
        for number, name, _ in self.robots:
            self.link.report(number, *reported[name])
        self.due = (self.due or time.monotonic()) + self.period
        time.sleep(max(0.0, self.due - time.monotonic()))
        result = {}
        for number, name, element_id in self.robots:
            recorder.brain_steps(t, element_id, self.link.steps(number))
            result[name] = (self.link.target(number), self.link.has_product(number))
        return result


def parse_disturbance(text):
    try:
        target, at = text.rsplit("@", 1)
        name, deltas = target.rsplit(":", 1)
        values = [float(value) for value in deltas.split(",")]
        if not 2 <= len(values) <= 4:
            raise ValueError
        values += [0.0] * (4 - len(values))
        return {"name": name, "dx": values[0], "dy": values[1], "dz": values[2], "dyaw": values[3], "t": float(at)}
    except ValueError:
        raise argparse.ArgumentTypeError("expected NAME:DX,DY[,DZ[,DYAW]]@T, got %r" % text)


def parse_args():
    parser = argparse.ArgumentParser(description="Quick simulator: a kinematic stand-in for the Isaac Sim bridge.")
    parser.add_argument("--layout", default=default_layout_path())
    parser.add_argument("--authored", help="authored poses from `observe.py snapshot` (default: the poses of the layout)")
    parser.add_argument("--observe-out", default="observations.jsonl", help="the recording (default: %(default)s)")
    parser.add_argument("--brain", metavar="COMMAND", help="the command that starts your own robot brain")
    parser.add_argument("--endpoint", help="the OPC UA address of the brain (default with --brain: a free local port)")
    parser.add_argument("--brain-wait", type=float, metavar="SECONDS",
                        help="how long to wait for the brain (default: 300 with --brain, as the command can build it first, else 30)")
    parser.add_argument("--speed", type=float, default=1.0,
                        help="simulated seconds for each second of your own brain (default: %(default)s)")
    parser.add_argument("--observe-hz", type=float, default=2.0)
    parser.add_argument("--seconds", type=float, default=60.0)
    parser.add_argument("--disturb", type=parse_disturbance, action="append", default=[])
    args = parser.parse_args()
    if args.speed <= 0:
        parser.error("--speed must be more than 0")
    return args


def authored_poses(authored_path, layout_path):
    """The poses before the run, by element ID, and the header fields of the bundle."""
    header, samples = read_log(authored_path)
    bundle = {"bundleFingerprint": header.get("bundleFingerprint"), "bundleFiles": header.get("bundleFiles") or {}}
    if file_sha256(layout_path) not in bundle["bundleFiles"].values():
        raise SystemExit(
            "The layout and the authored snapshot come from different generations; take the snapshot "
            "with `observe.py snapshot --layout` from the same bundle."
        )
    poses = {element_id: dict(record) for element_id, record in samples[0][1].items()}
    for pose in poses.values():
        pose.pop("t", None)
    return poses, bundle


def run(layout_path, authored_path, out_path, *, seconds=60.0, observe_hz=2.0, disturbances=(), brain=None):
    """`brain` is a GeneratedBrain or a LinkedBrain. By default, it is the brain of the model."""
    layout = load_layout(layout_path)
    names, placed = {}, {}
    for group in ("robots", "obstacles", "pickups", "dropoffs", "chargers", "drones"):
        for record in layout[group]:
            if "id" not in record:
                raise SystemExit("Layout records carry no element id; regenerate warehouse_layout.json.")
            names[record["name"]] = record["id"]
            placed[record["id"]] = {"elementId": record["id"], "x": record["x"], "y": record["y"],
                                    "z": record.get("z") or 0.0, "yaw": record.get("yaw") or 0.0}
    if authored_path:
        poses, bundle = authored_poses(authored_path, layout_path)
    else:
        poses, bundle = placed, bundle_record({os.path.basename(layout_path): file_sha256(layout_path)})
    missing = sorted(name for name, element_id in names.items() if element_id not in poses)
    if missing:
        raise SystemExit("Authored poses are missing layout elements: " + ", ".join(missing))
    for disturbance in disturbances:
        if disturbance["name"] not in names:
            raise SystemExit("Cannot disturb unknown element " + disturbance["name"])

    brain = brain or GeneratedBrain(layout)
    robot_ids = {robot["name"]: robot["id"] for robot in layout["robots"]}
    max_speed = {robot["name"]: robot.get("maxSpeedMps") or DEFAULT_MAX_SPEED for robot in layout["robots"]}
    reported = {name: tuple(poses[element_id][key] for key in ("x", "y", "yaw")) for name, element_id in robot_ids.items()}
    driven = dict.fromkeys(robot_ids, 0.0)
    deliveries = Deliveries("standin")

    recorder = ObservationRecorder(
        out_path, source="standin", bundle=bundle,
        scene=os.path.basename(authored_path or layout_path), controlled=robot_ids.values(),
    )
    pending = sorted(disturbances, key=lambda item: item["t"])
    steps = int(round(seconds / CONTROL_DT))
    sample_every = max(1, int(round(1.0 / (observe_hz * CONTROL_DT))))
    try:
        for step in range(steps + 1):
            t = step * CONTROL_DT
            while pending and pending[0]["t"] <= t + 1e-9:
                disturbance = pending.pop(0)
                pose = poses[names[disturbance["name"]]]
                pose["x"] += disturbance["dx"]
                pose["y"] += disturbance["dy"]
                pose["z"] += disturbance["dz"]
                pose["yaw"] += disturbance["dyaw"]
                if disturbance["name"] in reported:
                    # A driven robot: move the pose the brain sees too, or the next step undoes the disturbance.
                    x, y, heading = reported[disturbance["name"]]
                    reported[disturbance["name"]] = (x + disturbance["dx"], y + disturbance["dy"], heading + disturbance["dyaw"])
            for name, (x, y, heading) in reported.items():
                poses[robot_ids[name]].update({"x": x, "y": y, "yaw": heading})
            if step % sample_every == 0:
                recorder.sample(t, [poses[element_id] for element_id in sorted(poses)])
            for name, (target, carries) in brain.exchange(t, reported, recorder).items():
                deliveries.note(t, name, carries)
                if target is None:
                    continue
                tx, ty, speed = target
                x, y, heading = reported[name]
                dx, dy = tx - x, ty - y
                distance = math.hypot(dx, dy)
                if distance > 1e-6 and speed > 1e-6:
                    move = min(distance, min(speed, max_speed[name]) * CONTROL_DT)
                    x += dx / distance * move
                    y += dy / distance * move
                    heading = math.degrees(math.atan2(dy, dx))
                    driven[name] += move
                reported[name] = (x, y, heading)
    finally:
        recorder.close()
    for name in robot_ids:
        print("[standin] %s drove %.1f m and delivered %d" % (name, driven[name], deliveries.count.get(name, 0)))
    return recorder.samples


def main():
    args = parse_args()
    simulate = lambda brain=None: run(args.layout, args.authored, args.observe_out, seconds=args.seconds,
                                      observe_hz=args.observe_hz, disturbances=args.disturb, brain=brain)
    if not args.brain and not args.endpoint:
        samples = simulate()
    else:
        layout = load_layout(args.layout)
        endpoint = args.endpoint or free_endpoint()
        print("[standin] waits for the brain at %s" % endpoint, flush=True)
        with started_brain(args.brain, args.layout, endpoint) if args.brain else contextlib.nullcontext() as process:
            try:
                link = BrainLink(endpoint, len(layout["robots"]), wait_s=args.brain_wait or (300.0 if process else 30.0),
                                 running=lambda: process is None or process.poll() is None)
                try:
                    samples = simulate(LinkedBrain(layout, link, args.speed))
                finally:
                    link.close()
            except BrainError as error:
                raise SystemExit("[standin] %s" % error)
    print("[standin] %d samples over %.1f s written to %s" % (samples, args.seconds, args.observe_out))


if __name__ == "__main__":
    main()

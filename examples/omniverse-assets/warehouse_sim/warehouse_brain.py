"""Warehouse brain: an external multi-agent controller for the robots.

This is the Isaac Sim counterpart of the Visual Components WarehouseMAS. It runs
as a separate process from the simulator and talks to it over OPC UA, mirroring
the WarehouseMAS node layout:

  ns=<idx>;s=Robot{n}/Location      Double[3] [x, y, headingDeg]  (simulator writes)
  ns=<idx>;s=Robot{n}/Target        Double[3] [x, y, speed]       (brain writes)
  ns=<idx>;s=Robot{n}/State         String     the behaviour place (state) that holds the robot
  ns=<idx>;s=Robot{n}/HasProduct    Boolean    carrying a product (brain writes)
  ns=<idx>;s=Robot{n}/BatteryLevel  Double     percent 0..capacity (brain writes)
  ns=<idx>;s=Robot{n}/Steps         String[]   the robot's last fired behaviour steps (brain writes)

Steps holds at most 32 entries, oldest first. Each entry is a compact JSON
object string: `seq` counts the robot's steps from 1 since the brain started,
and `behaviourId`, `transitionId`, `from` and `to` are the model element IDs of
WarehouseMAS.fired. A simulator writes each entry with a `seq` that it has not
written yet as a transition record (see observe.py).

The brain hosts the OPC UA server (as WarehouseMAS does); the simulator is the
client. Global planning and collision avoidance live in nav.py, and the robot
behaviour nets in behaviour.py; this module runs the nets, manages the battery
(drain while moving, recharge at charging stations), and hosts the transport.

Run:
  python3 warehouse_brain.py --layout warehouse_layout.json
Your own brain can use the server of this module: write a class with `robots`
and `update` (see serve), and start it with main(YourBrain).
Requires: asyncua  (pip install asyncua) for the OPC UA server only. The MAS
logic (WarehouseMAS) has no OPC UA dependency and is unit-tested standalone.
"""

import argparse
import json
import math
import os
import threading
import time

import nav
from behaviour import param, robot_behaviours
from brain_link import ENDPOINT_VARIABLE, LAYOUT_VARIABLE, NAMESPACE
from dispatch import Dispatcher
from layout import default_layout_path, load_layout, scene_bounds

DRAIN_PER_M = 0.06          # battery percent consumed per metre travelled
DEFAULT_RADIUS = 0.7  # m, for a robot without a modelled size
DEFAULT_CAPACITY = 100.0
DEFAULT_LOW = 20.0
DEFAULT_CHARGE_RATE = 10.0  # percent per second while charging
RESUME_FRACTION = 0.95      # leave the charger once battery reaches this fraction
# The Visual Components robot script uses these when the model gives no value.
DEFAULT_PRIORITY = 999.0
DEFAULT_COLLISION_THRESHOLD = 2.8
DEFAULT_AVOIDANCE_OFFSET = 1.5
STEP_WINDOW = 32
# The generated scene gives every rack, dock, conveyor, output location and charger a collider.
SOLID_GROUPS = ("obstacles", "pickups", "dropoffs", "chargers")


def check_on_walkways(layout, walkways):
    """Robots drive only on the walkways, so every robot and goal must start on one."""
    off = ["%s %r" % (kind, rec["name"])
           for group, kind in (("robots", "robot"), ("pickups", "pickup"), ("dropoffs", "drop-off"),
                               ("chargers", "charger"))
           for rec in layout.get(group, [])
           if not any(nav.in_area(w, rec["x"], rec["y"]) for w in walkways)]
    if off:
        raise ValueError("Not on any walkway in the model: %s. Move them onto a walkway, or extend a "
                         "walkway to reach them." % ", ".join(off))


def solid_areas(layout):
    """The floor area of each solid element. A station without a size is only a point to drive to."""
    return [(rec["x"], rec["y"], rec["length"] / 2.0, rec["width"] / 2.0, rec.get("yaw") or 0.0)
            for group in SOLID_GROUPS for rec in layout.get(group, [])
            if rec.get("length") and rec.get("width")]


def walkway_lanes(layout):
    """Lane rules from the walkways' direction and speed limit settings."""
    lanes = []
    for w in layout.get("walkways", []):
        direction = str(w.get("direction") or "").strip().lower()
        try:
            lanes.append(nav.Lane((w["x"], w["y"], w["length"] / 2.0, w["width"] / 2.0, w.get("yaw", 0.0)),
                                  direction, w.get("speedLimitMps") or None))
        except ValueError:
            raise ValueError("Walkway %r has Direction %r. Use Both, Forward or Backward."
                             % (w["name"], w.get("direction")))
    return lanes


def check_reachable(grid, layout):
    """Every trip, from the robots' start and between the points where robots stop at the stations, must keep
    the lane directions and avoid closed areas."""
    stops = lambda group: [(rec["name"], grid.approach_point((rec["x"], rec["y"]))) for rec in layout.get(group, [])]
    pickups, dropoffs, chargers = stops("pickups"), stops("dropoffs"), stops("chargers")
    robots = [(rec["name"], (rec["x"], rec["y"])) for rec in layout.get("robots", [])]
    trips = [(a, b) for a in robots for b in pickups]
    trips += [(a, b) for a in pickups for b in dropoffs] + [(a, b) for a in dropoffs for b in pickups]
    trips += [(a, b) for a in pickups + dropoffs for b in chargers] + [(a, b) for a in chargers for b in pickups]
    blocked = ["%s to %s" % (a[0], b[0]) for a, b in trips if nav.astar(grid, a[1], b[1]) is None]
    if blocked:
        if layout.get("noGoAreas"):
            raise ValueError("No route keeps the walkway directions and avoids no-go areas: %s. "
                             "Move a no-go area, change a walkway's Direction, or add a walkway." % ", ".join(blocked))
        raise ValueError("No route keeps the walkway directions: %s. Change a walkway's Direction, "
                         "or add a walkway." % ", ".join(blocked))


def floor_grid(layout, *, bounds=None, cell=0.5, radius=None):
    """Where robots can drive: on the walkways, round solid elements, and not in closed areas."""
    if bounds is None:
        bounds = scene_bounds(layout, include_drones=False)
    if radius is None:
        radius = largest_radius(layout)
    area = lambda rec: (rec["x"], rec["y"], rec["length"] / 2.0, rec["width"] / 2.0, rec.get("yaw", 0.0))
    walkways = [area(w) for w in layout.get("walkways", [])]
    if walkways:
        check_on_walkways(layout, walkways)
    lanes = walkway_lanes(layout)
    no_go = [area(closed) for closed in layout.get("noGoAreas", [])]
    grid = nav.OccupancyGrid(bounds[0], bounds[1], bounds[2], bounds[3], cell, solid_areas(layout),
                             inflate=radius, drivable=walkways, lanes=lanes, no_go=no_go)
    if no_go or any(lane.heading for lane in lanes):
        check_reachable(grid, layout)
    return grid


def opc_names(robots):
    """Robot{n} identifiers, matching the WarehouseMAS 1-indexed scheme."""
    return {robot.name: "Robot%d" % number for number, robot in enumerate(robots, 1)}


def robot_radius(record):
    """The circle around the robot's modelled size, so it has room to turn at any point."""
    length, width = record.get("length"), record.get("width")
    return math.hypot(length, width) / 2.0 if length and width else DEFAULT_RADIUS


def largest_radius(layout):
    return max((robot_radius(robot) for robot in layout["robots"]), default=DEFAULT_RADIUS)


class WarehouseMAS:
    """Task- and battery-coordinating controller. No transport concerns.

    update(reported) takes the simulator's ground-truth poses and returns, per
    robot, the next target plus status (state, HasProduct, BatteryLevel). Each
    robot follows its behaviour net (see behaviour.py). The default net ferries
    between pickups and drop-offs, and diverts to a charging station when the
    battery falls to the robot's low-battery threshold. The brain checks the
    nets twice in each step: after it reads the poses and the battery, and after
    it plans the motion, when it knows which robots arrived. Each robot fires at
    most one transition at each check. `fired` records every fired transition
    with the model element IDs of the robot, the behaviour, the transition, and
    the places the robot token leaves and enters.
    If the layout has tasks, the dispatcher (see dispatch.py) gives each robot
    its pickup and drop-off, and `dispatch.dispatched` records each task a robot
    takes. A robot without a task stops until a task is free.
    A moving robot gives way to a robot with a lower Priority number that is
    nearer than its CollisionThreshold: it drives AvoidanceOffset to the side
    and waits there until no such robot is that near.
    At the start, each robot drives to its first pickup. When the layout
    has walkways, robots plan and avoid on the walkways only, and keep each
    walkway's direction and speed limit; a layout without walkways leaves the
    whole floor drivable. No-go areas block the floor in both cases.
    Racks, docks and stations block the floor as their colliders do in the
    simulator. A robot sent to a station stops beside it, at the nearest point
    with room to turn (see nav.OccupancyGrid.approach_point), and Arrived
    fires there.
    """

    def __init__(self, layout, *, bounds=None, cell=0.5, radius=None, max_speed=1.4,
                 control_dt=0.1, lookahead=0.7, goal_tol=1.0, drain_per_m=DRAIN_PER_M):
        if bounds is None:
            bounds = scene_bounds(layout, include_drones=False)
        if radius is None:
            radius = largest_radius(layout)
        self.grid = floor_grid(layout, bounds=bounds, cell=cell, radius=radius)
        self.robots = [nav.Robot(r["name"], r["x"], r["y"], radius=radius,
                                 max_speed=r.get("maxSpeedMps") or max_speed,
                                 safe_distance=r.get("safeDistanceM") or 0.0)
                       for r in layout["robots"]]
        self.controller = nav.NavController(self.grid, self.robots, goal_tol=goal_tol)
        self.pickups = [(p["x"], p["y"]) for p in layout["pickups"]] or [(bounds[0] + 1, bounds[1] + 1)]
        self.dropoffs = [(d["x"], d["y"]) for d in layout["dropoffs"]] or [(bounds[2] - 1, bounds[3] - 1)]
        self.chargers = [(c["x"], c["y"]) for c in layout.get("chargers", [])]
        self.pickup_by_id = {p["id"]: (p["x"], p["y"]) for p in layout["pickups"] if "id" in p}
        self.dropoff_by_id = {d["id"]: (d["x"], d["y"]) for d in layout["dropoffs"] if "id" in d}
        self.charger_by_id = {c["id"]: (c["x"], c["y"]) for c in layout.get("chargers", []) if "id" in c}
        self.control_dt = control_dt
        self.lookahead = lookahead
        self.drain_per_m = drain_per_m
        self.behaviour = robot_behaviours(layout)
        self.dispatch = Dispatcher(layout)
        self.robot_ids = {r["name"]: r.get("id") for r in layout["robots"]}
        self.steps = 0
        self.fired = []

        self.state = {}
        self.batt = {}
        self.cap = {}
        self.low = {}
        self.crate = {}
        self.prev = {}
        self.priority = {}
        self.threshold = {}
        self.offset = {}
        self.yielding = {}
        for index, (robot, spec) in enumerate(zip(self.robots, layout["robots"])):
            self.state[robot.name] = {"phase": self.behaviour[robot.name].place_of(robot.name)["name"],
                                      "pickup": index % len(self.pickups), "has_product": False,
                                      "activity": "moving"}
            self.cap[robot.name] = float(spec.get("batteryLevel", DEFAULT_CAPACITY) or DEFAULT_CAPACITY)
            self.batt[robot.name] = self.cap[robot.name]
            self.low[robot.name] = float(spec.get("lowBattery", DEFAULT_LOW) or DEFAULT_LOW)
            self.crate[robot.name] = float(spec.get("chargeRate", DEFAULT_CHARGE_RATE) or DEFAULT_CHARGE_RATE)
            self.prev[robot.name] = (robot.x, robot.y)
            self.priority[robot.name] = float(spec.get("priority") if spec.get("priority") not in (None, "")
                                              else DEFAULT_PRIORITY)
            self.threshold[robot.name] = spec.get("collisionThresholdM") or DEFAULT_COLLISION_THRESHOLD
            self.offset[robot.name] = spec.get("avoidanceOffsetM") or DEFAULT_AVOIDANCE_OFFSET
            self.yielding[robot.name] = None
            if not self.dispatch.tasks:
                self.controller.set_goal(robot, self.pickups[index % len(self.pickups)])
        if self.dispatch.tasks:
            self._go_to_tasks(self.robots)

    def opc_names(self):
        return opc_names(self.robots)

    def _nearest_charger(self, robot):
        return min(self.chargers, key=lambda c: math.hypot(robot.x - c[0], robot.y - c[1]))

    def _guard(self, robot, guard):
        st = self.state[robot.name]
        if guard == "Arrived":
            return robot.arrived and not self.yielding[robot.name]
        if guard == "BatteryLow":
            return self.batt[robot.name] <= self.low[robot.name]
        if guard == "BatteryFull":
            return self.batt[robot.name] >= self.cap[robot.name] * RESUME_FRACTION
        if guard == "HasProduct":
            return st["has_product"]
        if guard == "NoProduct":
            return not st["has_product"]
        return True

    def _go(self, robot, goal):
        self.state[robot.name].update(activity="moving", awaiting_task=False)
        if self.yielding[robot.name]:
            self.yielding[robot.name]["goal"] = goal
        else:
            self.controller.set_goal(robot, goal)

    def _go_to_tasks(self, robots):
        """Send the robots to their tasks. The ones without a task get one together, so that each task finds its best robot."""
        by_name = {robot.name: robot for robot in robots}
        lengths = {}

        def metres(name, point):
            if name not in lengths:
                lengths[name] = nav.way_lengths(self.grid, (by_name[name].x, by_name[name].y))
            return lengths[name].get(self.grid.world_to_cell(*self.grid.approach_point(point)), float("inf"))

        self.dispatch.assign(list(by_name), metres, round(self.steps * self.control_dt, 6))
        for robot in robots:
            task = self.dispatch.task_of(robot.name)
            if task is None:
                self._go(robot, None)
                self.state[robot.name].update(activity="waiting", awaiting_task=True)
            else:
                self._go(robot, task["pickup"])

    def _waiting_robots(self):
        return [robot for robot in self.robots if self.state[robot.name].get("awaiting_task")]

    def _finish_task(self, robot):
        """Release the robot's task. Robots that already wait for a task get one before this robot asks again."""
        if self.dispatch.task_of(robot.name) is None:
            return
        self.dispatch.finish(robot.name)
        self._go_to_tasks(self._waiting_robots())

    def _nearer_ranked(self, robot):
        """The robots with a lower Priority number than this robot that are nearer than its CollisionThreshold."""
        return [other for other in self.robots
                if self.priority[other.name] < self.priority[robot.name]
                and math.hypot(other.x - robot.x, other.y - robot.y) < self.threshold[robot.name]]

    def _give_way(self, robot):
        if self.yielding[robot.name] or self.state[robot.name]["activity"] != "moving":
            return
        ranked = self._nearer_ranked(robot)
        if not ranked:
            return
        aside = nav.side_step(self.grid, robot, ranked[0], self.offset[robot.name])
        if aside is not None:
            self.yielding[robot.name] = {"goal": robot.goal}
            self.controller.set_goal(robot, aside)

    def _resume(self, robot):
        if self.yielding[robot.name] and not self._nearer_ranked(robot):
            goal = self.yielding[robot.name]["goal"]
            self.yielding[robot.name] = None
            self.controller.set_goal(robot, goal)

    def _act(self, robot, transition):
        st = self.state[robot.name]
        for action in transition.get("actions", []):
            if action == "Pick":
                st["has_product"] = True
            elif action == "Drop":
                st["has_product"] = False
                st["pickup"] = (st["pickup"] + 1) % len(self.pickups)
                self._finish_task(robot)
            elif action == "GoToPickup":
                if param(transition, "pickup"):
                    self._go(robot, self.pickup_by_id[param(transition, "pickup")])
                elif self.dispatch.tasks:
                    self._go_to_tasks([robot])
                else:
                    self._go(robot, self.pickups[st["pickup"]])
            elif action == "GoToDropoff":
                if param(transition, "dropoff"):
                    self._go(robot, self.dropoff_by_id[param(transition, "dropoff")])
                elif self.dispatch.task_of(robot.name):
                    self._go(robot, self.dispatch.task_of(robot.name)["dropoff"])
                else:
                    self._go(robot, self.dropoffs[st["pickup"] % len(self.dropoffs)])
            elif action == "GoToCharger":
                self._go(robot, self.charger_by_id.get(param(transition, "charger")) or self._nearest_charger(robot))
            elif action == "Charge":
                st["activity"] = "charging"
            elif action == "Wait":
                st["activity"] = "waiting"
            elif action == "GiveWay":
                self._give_way(robot)

    def _step(self, robot):
        """Fire the first transition of the robot's place that its guard and the net allow."""
        net = self.behaviour[robot.name]
        for transition in net.candidates(robot.name):
            if "GoToCharger" in transition.get("actions", []) and not self.chargers:
                continue
            if self._guard(robot, transition.get("guard", "")) and net.can_fire(robot.name, transition):
                source = net.place_of(robot.name)["id"]
                net.fire(robot.name, transition)
                self._act(robot, transition)
                self.state[robot.name]["phase"] = net.place_of(robot.name)["name"]
                self.fired.append({"t": round(self.steps * self.control_dt, 6), "robot": robot.name,
                                   "robotId": self.robot_ids[robot.name], "behaviour": net.id,
                                   "transition": transition["id"], "from": source,
                                   "to": net.place_of(robot.name)["id"]})
                return

    def update(self, reported):
        """reported: {name: (x, y, headingDeg)}. Returns {name: {target,state,has_product,battery}}."""
        for robot in self.robots:
            moved = 0.0
            if robot.name in reported:
                nx, ny, nh = reported[robot.name]
                moved = math.hypot(nx - self.prev[robot.name][0], ny - self.prev[robot.name][1])
                robot.x, robot.y, robot.heading = nx, ny, nh
            self.prev[robot.name] = (robot.x, robot.y)
            if self.state[robot.name]["activity"] != "charging":
                self.batt[robot.name] = max(0.0, self.batt[robot.name] - moved * self.drain_per_m)

        self._go_to_tasks(self._waiting_robots())
        for robot in self.robots:
            if self.state[robot.name]["activity"] == "charging":
                self.batt[robot.name] = min(self.cap[robot.name],
                                            self.batt[robot.name] + self.crate[robot.name] * self.control_dt)
            self._step(robot)

        for robot in self.robots:
            self._resume(robot)
            self._give_way(robot)
        velocities = self.controller.plan_velocities(self.control_dt)
        result = {}
        for robot in self.robots:
            st = self.state[robot.name]
            vx, vy = (0.0, 0.0) if st["activity"] in ("charging", "waiting") else velocities[robot.name]
            speed = math.hypot(vx, vy)
            target = (robot.x + vx * self.lookahead, robot.y + vy * self.lookahead, speed)
            result[robot.name] = {
                "target": target,
                "state": st["phase"],
                "has_product": st["has_product"],
                "battery": self.batt[robot.name],
            }
        for robot in self.robots:
            self._step(robot)
        self.steps += 1
        return result


def step_window(window, steps, size=STEP_WINDOW):
    """The Robot{n}/Steps value after the robot fires `steps` (records of WarehouseMAS.fired), oldest first.

    `window` is the value before them. It keeps the last `size` entries: a simulator that reads it less
    often than the brain ticks still gets the steps in between.
    """
    last = json.loads(window[-1])["seq"] if window else 0
    added = [json.dumps({"seq": last + index, "behaviourId": step["behaviour"], "transitionId": step["transition"],
                         "from": step["from"], "to": step["to"]}, sort_keys=True, separators=(",", ":"))
             for index, step in enumerate(steps, 1)]
    return (window + added)[-size:]


def serve(brain, endpoint, hz, stop=None):
    """Host the OPC UA server and run the control loop until `stop` is set or Ctrl+C. Requires asyncua.

    `brain` is a WarehouseMAS, or an object of your own class with:
      robots            the robots in the order of the layout, each with name, x, y and heading
      update(reported)  takes {name: (x, y, headingDeg)} and returns {name: {"target": (x, y, speed)}}.
                        A robot's result can also have "state", "has_product" and "battery".
      fired             optional: the behaviour steps, as WarehouseMAS records them
    """
    from asyncua.sync import Server
    from asyncua import ua

    server = Server()
    server.set_endpoint(endpoint)
    server.set_server_name("WarehouseMAS")
    server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
    idx = server.register_namespace(NAMESPACE)
    objects = server.nodes.objects
    # asyncua 3 takes a node ID only in add_variable_with_id, which asyncua 1 does not have.
    add = getattr(objects, "add_variable_with_id", objects.add_variable)

    opc = opc_names(brain.robots)
    capacity = getattr(brain, "cap", {})
    loc, tgt, state, product, battery, steps = {}, {}, {}, {}, {}, {}
    for robot in brain.robots:
        def variable(name, value, kind):
            node = "%s/%s" % (opc[robot.name], name)
            return add(ua.NodeId(node, idx), ua.QualifiedName(node, 0), ua.Variant(value, kind))

        loc[robot.name] = variable("Location", [robot.x, robot.y, robot.heading], ua.VariantType.Double)
        loc[robot.name].set_writable()  # the simulator writes Location
        tgt[robot.name] = variable("Target", [robot.x, robot.y, 0.0], ua.VariantType.Double)
        tgt[robot.name].set_writable()
        state[robot.name] = variable("State", "idle", ua.VariantType.String)
        product[robot.name] = variable("HasProduct", False, ua.VariantType.Boolean)
        battery[robot.name] = variable("BatteryLevel", capacity.get(robot.name, DEFAULT_CAPACITY), ua.VariantType.Double)
        steps[robot.name] = variable("Steps", [], ua.VariantType.String)

    server.start()
    print("[brain] OPC UA server on %s (ns=%d, %s)" % (endpoint, idx, NAMESPACE), flush=True)
    period = 1.0 / hz
    stop = stop or threading.Event()
    windows = {robot.name: [] for robot in brain.robots}
    written = 0
    try:
        while not stop.is_set():
            reported = {}
            for robot in brain.robots:
                value = loc[robot.name].read_value()
                if value and len(value) >= 3:
                    reported[robot.name] = (float(value[0]), float(value[1]), float(value[2]))
            outputs = brain.update(reported)
            history = getattr(brain, "fired", [])
            fired, written = history[written:], len(history)
            for robot in brain.robots:
                out = outputs[robot.name]
                tx, ty, speed = out["target"]
                tgt[robot.name].write_value([tx, ty, speed], ua.VariantType.Double)
                state[robot.name].write_value(str(out.get("state", "")))
                product[robot.name].write_value(bool(out.get("has_product", False)))
                battery[robot.name].write_value(float(out.get("battery", DEFAULT_CAPACITY)), ua.VariantType.Double)
                own = [step for step in fired if step["robot"] == robot.name]
                if own:
                    windows[robot.name] = step_window(windows[robot.name], own)
                    steps[robot.name].write_value(windows[robot.name], ua.VariantType.String)
            time.sleep(period)
    except KeyboardInterrupt:
        pass
    finally:
        server.stop()
        print("[brain] server stopped")


def parse_args():
    parser = argparse.ArgumentParser(description="Robot brain (OPC UA server).")
    parser.add_argument("--layout", default=os.environ.get(LAYOUT_VARIABLE) or default_layout_path())
    parser.add_argument("--endpoint", default=os.environ.get(ENDPOINT_VARIABLE) or "opc.tcp://0.0.0.0:4840/warehouse/mas")
    parser.add_argument("--hz", type=float, default=10.0)
    return parser.parse_args()


def main(brain_class=WarehouseMAS):
    args = parse_args()
    layout = load_layout(args.layout)
    try:
        brain = brain_class(layout)
    except ValueError as error:
        raise SystemExit("[brain] %s" % error)
    print("[brain] %d robots, %d obstacles, %d pickups, %d dropoffs, %d chargers, %d walkways"
          % tuple(len(layout[group]) for group in ("robots", "obstacles", "pickups", "dropoffs", "chargers", "walkways")))
    serve(brain, args.endpoint, args.hz)


if __name__ == "__main__":
    main()

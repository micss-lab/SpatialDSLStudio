"""Task dispatch: which robot takes which task from the model.

The "Generate Warehouse Layout" template writes the model's Task elements in
`tasks`, in generation order (the order of `TASKS` in the Visual Components
`Config.java`), and the WarehouseController elements in `controllers`. The
controller's `dispatchPolicy` chooses the next pair of a free robot and a
waiting task:

- `nearest-first`: the pair with the shortest way from the robot to the pickup.
- `priority-first`: the waiting task with the lowest `priority` number.
- `fifo`: the waiting task that has waited longest.

Ties go to the task that has waited longest, then to the nearest robot. A task
with a `robot` goes only to that robot. A task without one goes to a robot that
the controller controls, or to any robot if the controller lists none. A robot
keeps its task until it drops the product. Then the task waits again at the end
of the queue, because the pickups keep producing.
"""

POLICIES = ("nearest-first", "priority-first", "fifo")
DEFAULT_POLICY = "nearest-first"
DEFAULT_TASK_PRIORITY = 1.0


def _label(kind, record):
    label = "%s %r" % (kind, record.get("name"))
    return label + " (%s)" % record["id"] if record.get("id") else label


def _number(value, default):
    return default if value in (None, "") else float(value)


class Dispatcher:
    def __init__(self, layout):
        robot_names = {r["id"]: r["name"] for r in layout["robots"] if r.get("id")}
        controllers = layout.get("controllers", [])
        if len(controllers) > 1:
            raise ValueError("The brain runs one WarehouseController, and the layout has %d: %s. Keep one controller."
                             % (len(controllers), ", ".join(_label("WarehouseController", c) for c in controllers)))
        controller = controllers[0] if controllers else {}
        self.policy = str(controller.get("dispatchPolicy") or DEFAULT_POLICY).strip().lower()
        if self.policy not in POLICIES:
            raise ValueError("%s has the DispatchPolicy %r. Use %s."
                             % (_label("WarehouseController", controller), controller["dispatchPolicy"],
                                ", ".join(POLICIES)))
        unknown = [rid for rid in controller.get("robots", []) if rid not in robot_names]
        if unknown:
            raise ValueError("%s controls the robot %s, which is not in the layout."
                             % (_label("WarehouseController", controller), unknown[0]))
        self.controlled = ({robot_names[rid] for rid in controller.get("robots", [])}
                           or {r["name"] for r in layout["robots"]})

        places = {group: {rec["id"]: (rec["x"], rec["y"]) for rec in layout.get(group, []) if "id" in rec}
                  for group in ("pickups", "dropoffs")}
        self.tasks = []
        for task in layout.get("tasks", []):
            label = _label("Task", task)
            for key, group, kind in (("pickup", "pickups", "pickup (a Conveyor)"),
                                     ("dropoff", "dropoffs", "drop-off (an OutputLocation)")):
                if task.get(key) not in places[group]:
                    raise ValueError("%s needs a %s with a 3D position. Set its %s reference." % (label, kind, key))
            if task.get("robot") and task["robot"] not in robot_names:
                raise ValueError("%s is assigned to the robot %s, which is not in the layout." % (label, task["robot"]))
            self.tasks.append({
                "id": task.get("id"), "name": task.get("name"),
                "priority": _number(task.get("priority"), DEFAULT_TASK_PRIORITY),
                "robot": robot_names.get(task.get("robot")),
                "pickup": places["pickups"][task["pickup"]], "dropoff": places["dropoffs"][task["dropoff"]],
            })
        self.queue = list(self.tasks)
        self.held = {}
        self.dispatched = []

    def task_of(self, robot):
        return self.held.get(robot)

    def assign(self, robots, metres, t=0.0):
        """Give waiting tasks to the robots that hold none, until no pair is left.

        `metres(robot, point)` is the length of the way from the robot to a pickup.
        """
        def order(robot_index, robot, task_index, task):
            way = metres(robot, task["pickup"])
            if self.policy == "nearest-first":
                return (way, task_index, robot_index)
            return (task["priority"] if self.policy == "priority-first" else 0, task_index, way, robot_index)

        pairs = sorted((order(i, robot, j, task), robot, j)
                       for i, robot in enumerate(robots) if robot not in self.held
                       for j, task in enumerate(self.queue)
                       if task["robot"] == robot or (task["robot"] is None and robot in self.controlled))
        taken = set()
        for _, robot, index in pairs:
            if robot in self.held or index in taken:
                continue
            taken.add(index)
            self.held[robot] = self.queue[index]
            self.dispatched.append({"t": t, "robot": robot, "task": self.queue[index]["id"]})
        self.queue = [task for index, task in enumerate(self.queue) if index not in taken]

    def finish(self, robot):
        task = self.held.pop(robot, None)
        if task is not None:
            self.queue.append(task)

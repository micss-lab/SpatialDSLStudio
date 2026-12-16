"""Task dispatch: which robot takes which task from the model.

The "Generate Warehouse Layout" template writes the model's Task elements in
`tasks`, in generation order (the order of `TASKS` in the Visual Components
`Config.java`), and the WarehouseController elements in `controllers`. The
controller's `dispatchPolicy` chooses the task for a robot that asks for one:

- `nearest-first`: the waiting task with the pickup nearest to the robot.
- `priority-first`: the waiting task with the lowest `priority` number.
- `fifo`: the waiting task that has waited longest.

Ties go to the task that has waited longest. A task with a `robot` goes only to
that robot. A task without one goes to a robot that the controller controls,
or to any robot if the controller lists none. A robot keeps its task until it
drops the product. Then the task waits again at the end of the queue, because
the pickups keep producing.
"""

import math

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

    def take(self, robot, x, y, t=0.0):
        """The robot's task: the one it holds, else a waiting task chosen by the policy, else None."""
        if robot in self.held:
            return self.held[robot]
        waiting = [(index, task) for index, task in enumerate(self.queue)
                   if task["robot"] == robot or (task["robot"] is None and robot in self.controlled)]
        if not waiting:
            return None
        if self.policy == "priority-first":
            key = lambda entry: (entry[1]["priority"], entry[0])
        elif self.policy == "nearest-first":
            key = lambda entry: (math.hypot(x - entry[1]["pickup"][0], y - entry[1]["pickup"][1]), entry[0])
        else:
            key = lambda entry: entry[0]
        index, task = min(waiting, key=key)
        del self.queue[index]
        self.held[robot] = task
        self.dispatched.append({"t": t, "robot": robot, "task": task["id"]})
        return task

    def finish(self, robot):
        task = self.held.pop(robot, None)
        if task is not None:
            self.queue.append(task)

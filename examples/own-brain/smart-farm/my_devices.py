"""A pretend farm, and a brain for its robots: the soil dries, it rains, and the robots choose their jobs.

Test it on your computer, in the folder of the download:
    python3 main.py --simulate 3600 --devices
    python3 main.py --simulate 3600 --devices --record observations.jsonl

PretendFarm takes the place of the real soil, water and weather. RoadMap finds
the way over the paths of your model. MyDevices has the decisions: which robot
takes which job, and which robot waits at a crossing. To control a real farm,
keep MyDevices and let its methods call your devices.
"""
import logging
import math

from device_hooks import DeviceHooks
from model_elements import ELEMENTS, of_class

log = logging.getLogger("farm")

# The pretend soil and weather. Water is in percent, and the changes are for each second.
WATER_AT_START = 30.0
DRYING = {"Tomatoes": 0.022}
DRYING_OF_OTHER_CROPS = 0.015
WATERING = 0.09
RAIN = [(1500, 1800)]  # from and to, in seconds
RAINING = 0.03
LITRES_WITHOUT_PUMP = 1.0  # in each second, for a valve that is connected to the tank

# The pretend robots. The battery is in percent.
BATTERY_FOR_A_METRE = 0.3
CHARGING = 0.25  # in each second

# Your decision: how far a robot drives to the right of the middle of a path, in metres.
LANE = 0.75


class PretendFarm:
    def __init__(self):
        self.now = 0.0
        self.water = {field["id"]: WATER_AT_START for field in of_class("Field")}
        self.litres = {tank["id"]: tank["attributes"]["CapacityLitres"] for tank in of_class("WaterTank")}
        self.open_valves = set()

    def move_to(self, now):
        """Brings the farm to this time."""
        seconds, self.now = now - self.now, now
        raining = any(start <= now < end for start, end in RAIN)
        for field in self.water:
            crop = ELEMENTS[field]["attributes"].get("Crop")
            change = RAINING if raining else -DRYING.get(crop, DRYING_OF_OTHER_CROPS)
            self.water[field] = min(100.0, max(0.0, self.water[field] + change * seconds))
        for valve in self.open_valves:
            links = ELEMENTS[valve]["links"]
            pump = ELEMENTS[links["pump"]] if "pump" in links else None
            litres = seconds * (pump["attributes"]["LitresPerSecond"] if pump else LITRES_WITHOUT_PUMP)
            tank = pump["links"]["tank"] if pump else next(iter(self.litres))
            if self.litres[tank] >= litres:
                self.litres[tank] -= litres
                self.water[links["field"]] += WATERING * seconds


class RoadMap:
    """The paths of the model. Each path is a rectangle along x or y, and two paths that overlap have a crossing."""

    def __init__(self):
        self.paths = [self.rectangle(path) for path in of_class("Path")]
        self.next_to = {path: [other for other in self.paths if other != path and self.overlap(path, other)] for path in self.paths}
        self.crossings = {self.overlap(path, other) for path in self.paths for other in self.next_to[path]}

    @staticmethod
    def rectangle(element):
        (x, y, _), (length, width, _) = element["position"], element["size"]
        return x - length / 2, y - width / 2, x + length / 2, y + width / 2

    @staticmethod
    def overlap(a, b):
        left, low, right, high = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
        return (left, low, right, high) if left < right and low < high else None

    @staticmethod
    def contains(area, point, margin=0.0):
        return area[0] - margin <= point[0] <= area[2] + margin and area[1] - margin <= point[1] <= area[3] + margin

    def route(self, start, goal):
        """The points to drive to, on the right side of each path."""
        way = self.way(start, goal)
        middles = []
        for path, following in zip(way, way[1:]):
            left, low, right, high = self.overlap(path, following)
            middles.append(((left + right) / 2, (low + high) / 2))
        stops = [start, *middles, goal]
        sides = [self.right_side(path, a, b) for path, a, b in zip(way, stops, stops[1:])]
        points = []
        for (x, y), before, after in zip(middles, sides, sides[1:]):
            side = {before, after}
            points.append((x + LANE * sum(dx for dx, _ in side), y + LANE * sum(dy for _, dy in side)))
        return [*points, goal]

    def way(self, start, goal):
        """The paths from the start to the goal, with the fewest crossings."""
        ways = [[path] for path in self.paths if self.contains(path, start)]
        seen = {way[0] for way in ways}
        for way in ways:
            if self.contains(way[-1], goal):
                return way
            for path in self.next_to[way[-1]]:
                if path not in seen:
                    seen.add(path)
                    ways.append([*way, path])
        raise ValueError("No path leads from %s to %s." % (start, goal))

    @staticmethod
    def right_side(path, a, b):
        """The direction to the right of a robot that drives along the path from a to b."""
        if path[2] - path[0] >= path[3] - path[1]:
            return (0, -1) if b[0] >= a[0] else (0, 1)
        return (1, 0) if b[1] >= a[1] else (-1, 0)


class Robot:
    def __init__(self, element):
        self.id, self.name = element["id"], element["name"]
        self.x, self.y, self.z = element["position"]
        self.yaw = element["yaw"]
        self.half_length = math.hypot(*element["size"][:2]) / 2
        self.speed = element["attributes"]["MaxSpeed"] / 1000
        self.battery = element["attributes"]["BatteryLevel"]
        self.station = element["links"]["station"]
        self.charging = False
        self.job = None
        self.wants_job = True
        self.route = []
        self.arrived = False
        self.metres = 0.0

    @property
    def place(self):
        return self.x, self.y

    def step(self, seconds):
        """Where the robot is after this time if nothing stops it, and the points that are left."""
        left, place, route = self.speed * seconds, self.place, list(self.route)
        while route and left > 0:
            metres = math.dist(place, route[0])
            if metres > left:
                part = left / metres
                return (place[0] + (route[0][0] - place[0]) * part, place[1] + (route[0][1] - place[1]) * part), route
            left -= metres
            place = route.pop(0)
        return place, route


class MyDevices(DeviceHooks):
    def start(self):
        self.farm = PretendFarm()
        self.road_map = RoadMap()
        self.robots = {robot["id"]: Robot(robot) for robot in of_class("FieldRobot")}
        self.inspected = {}  # job -> when it was done the last time
        self.at_crossing = None  # the robot that may be in a crossing
        self.next_record = 0

    def update(self):
        seconds = self.now - self.farm.now
        self.farm.move_to(self.now)
        for robot in self.robots.values():
            if robot.wants_job:
                self.give_job(robot)
            if robot.charging:
                robot.battery = min(100.0, robot.battery + CHARGING * seconds)
            self.drive(robot, seconds)
        if self.now >= self.next_record:
            self.next_record = self.now + 1
            self.record_positions({robot.id: (round(robot.x, 3), round(robot.y, 3), robot.z, round(robot.yaw, 1)) for robot in self.robots.values()})

    # The decisions.

    def give_job(self, robot):
        """The robot takes the job that waits for the longest time. If two wait for the same time, it takes the nearest one."""
        taken = {other.job for other in self.robots.values()}
        free = [job for job in of_class("InspectionJob") if job["id"] not in taken]
        if not free:
            return
        routes = {job["id"]: self.route_to(robot, job["links"]["field"]) for job in free}
        job = min(free, key=lambda job: (self.inspected.get(job["id"], -1), self.metres_of(robot, routes[job["id"]])))
        robot.job, robot.wants_job = job["id"], False
        self.send(robot, routes[robot.job])
        log.info("%7.1f s  %s takes the job: %s", self.now, robot.name, job["name"])

    def drive(self, robot, seconds):
        """Moves the robot on. Only one robot at a time can be in a crossing, and the others wait before it."""
        if not robot.route:
            return
        place, route = robot.step(seconds)
        crossing = any(self.road_map.contains(area, place, robot.half_length) for area in self.road_map.crossings)
        if crossing and self.at_crossing not in (None, robot.id):
            return
        if crossing:
            self.at_crossing = robot.id
        elif self.at_crossing == robot.id:
            self.at_crossing = None
        metres = math.dist(robot.place, place)
        if metres > 0:
            robot.yaw = math.degrees(math.atan2(place[1] - robot.y, place[0] - robot.x))
        robot.metres += metres
        robot.battery -= BATTERY_FOR_A_METRE * metres
        (robot.x, robot.y), robot.route = place, route
        robot.arrived = not route

    def route_to(self, robot, element):
        return self.road_map.route(robot.place, tuple(ELEMENTS[element]["position"][:2]))

    @staticmethod
    def metres_of(robot, route):
        return sum(math.dist(a, b) for a, b in zip([robot.place, *route], route))

    @staticmethod
    def send(robot, route):
        robot.route, robot.arrived, robot.charging = route, False, False

    # The robots.

    def check_arrived(self, owner):
        return self.robots[owner.id].arrived

    def read_battery(self, owner):
        robot = self.robots.get(owner.id)
        return robot.battery if robot else None

    def do_go_to_field(self, owner, links):
        robot = self.robots[owner.id]
        robot.job, robot.wants_job, robot.arrived = None, True, False

    def do_inspect(self, owner, links):
        self.inspected[self.robots[owner.id].job] = self.now

    def do_go_to_station(self, owner, links):
        robot = self.robots[owner.id]
        robot.job = None
        self.send(robot, self.route_to(robot, robot.station))
        log.info("%7.1f s  %s goes to its station with %.0f %% in the battery", self.now, robot.name, robot.battery)

    def do_charge(self, owner, links):
        self.robots[owner.id].charging = True

    # The valves.

    def read_moisture(self, owner):
        sensor = owner.links.get("sensor")
        return self.farm.water[ELEMENTS[sensor["id"]]["links"]["field"]] if sensor else None

    def do_open_valve(self, owner, links):
        self.farm.open_valves.add(owner.id)

    def do_close_valve(self, owner, links):
        self.farm.open_valves.discard(owner.id)

    def stop(self):
        for field, water in self.farm.water.items():
            log.info("%s: %.0f %% water in the soil at the end", ELEMENTS[field]["name"], water)
        for tank, litres in self.farm.litres.items():
            log.info("%s: %.0f litres left", ELEMENTS[tank]["name"], litres)
        for robot in self.robots.values():
            log.info("%s: drove %.0f m, %.0f %% in the battery at the end", robot.name, robot.metres, robot.battery)

"""A pretend home for the behaviours: a person walks around, and the rooms get warmer and colder.

Test it on your computer, in the folder of the download:
    python3 main.py --simulate 3600 --devices

The class PretendHome takes the place of the real devices. To control a real
home, keep MyDevices and let its methods call your devices.
"""
import logging

from device_hooks import DeviceHooks

log = logging.getLogger("home")

# Your decision: how long the hallway must be quiet before a plug turns off, in seconds.
QUIET_SECONDS = 120

# The walk of the person: the room from each second on. It starts again at the end.
WALK = [(0, "Living room"), (240, "Hallway"), (255, "Kitchen"), (900, "Hallway"), (915, "Bedroom"), (1500, "Bathroom")]
WALK_SECONDS = 1800

OUTSIDE = 5.0  # degrees
START = 20.0
COOLING_SECONDS = 14400.0  # a longer time is a better insulated home
HEATER = 0.004  # degrees in each second


class PretendHome:
    def __init__(self):
        self.now = 0.0
        self.last_motion = {}
        self.temperature = {}
        self.heated = {}  # room -> seconds
        self.heating = set()

    def move_to(self, now):
        """Brings the home to this time."""
        seconds, self.now = now - self.now, now
        self.last_motion[self.person_in()] = now
        for room, degrees in self.temperature.items():
            change = (OUTSIDE - degrees) / COOLING_SECONDS
            if room in self.heating:
                change += HEATER
                self.heated[room] = self.heated.get(room, 0) + seconds
            self.temperature[room] = degrees + change * seconds

    def person_in(self):
        second = self.now % WALK_SECONDS
        return [room for start, room in WALK if start <= second][-1]


class MyDevices(DeviceHooks):
    def start(self):
        self.home = PretendHome()

    def update(self):
        self.home.move_to(self.now)

    def check_motion_detected(self, owner):
        return self.home.person_in() == "Hallway"

    def check_no_motion(self, owner):
        return self.now - self.home.last_motion.get("Hallway", 0) >= QUIET_SECONDS

    def read_temperature(self, owner):
        return self.home.temperature.setdefault(owner.links["room"]["name"], START)

    def do_start_heating(self, owner, links):
        self.home.heating.add(links["room"]["name"])

    def do_stop_heating(self, owner, links):
        self.home.heating.discard(links["room"]["name"])

    def do_turn_on(self, owner, links):
        log.info("%s turns on: %s saw the person", owner.name, links["sensor"]["name"])

    def do_turn_off(self, owner, links):
        log.info("%s turns off", owner.name)

    def stop(self):
        for room, degrees in self.home.temperature.items():
            log.info("%s: %.1f degrees at the end, heated for %.0f s", room, degrees, self.home.heated.get(room, 0))

"""Pure-Python warehouse navigation.

Two layers, both independent of Isaac Sim / USD so they can be unit-tested
standalone and reused by the generated simulation script:

- Global planning: A* over an inflated occupancy grid (routes around static
  obstacles such as racks and docks, and keeps to the drivable areas, such as
  walkways, when the layout has any). Lane rules on the grid make some moves
  one-way and cap the speed in some cells.
- Local planning: a dynamic-window / velocity-obstacle style planner that keeps
  robots clear of each other and of static geometry, with a right-hand bias so
  symmetric head-on encounters resolve instead of deadlocking.

All coordinates and sizes are in metres.
"""

import math
import heapq

NEIGHBORS = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]


def _dist(ax, ay, bx, by):
    return math.hypot(ax - bx, ay - by)


def in_area(area, x, y):
    """Whether (x, y) lies in an area given as (center_x, center_y, half_x, half_y, yaw_deg)."""
    cx, cy, hx, hy, yaw = area
    a = math.radians(yaw)
    dx, dy = x - cx, y - cy
    return (abs(dx * math.cos(a) + dy * math.sin(a)) <= hx
            and abs(-dx * math.sin(a) + dy * math.cos(a)) <= hy)


def lane_heading(area, direction):
    """Unit vector a one-way area allows, or None for two-way traffic.

    "forward" is the area's own length axis after its rotation; "backward" is
    the opposite way.
    """
    if direction in (None, "", "both"):
        return None
    if direction not in ("forward", "backward"):
        raise ValueError("unknown lane direction %r" % direction)
    a = math.radians(area[4])
    sign = 1.0 if direction == "forward" else -1.0
    return (sign * math.cos(a), sign * math.sin(a))


class Lane:
    """Traffic rules for one area: an optional one-way heading and an optional speed limit."""

    def __init__(self, area, direction=None, speed_limit=None):
        self.area = area
        self.heading = lane_heading(area, direction)
        self.speed_limit = speed_limit


class OccupancyGrid:
    """Uniform grid marking the cells a robot centre must not enter.

    obstacles: list of solid areas, each (center_x, center_y, half_x, half_y,
    yaw_deg); robots go round them. drivable: optional list of areas in the
    same format; when given, robots stay inside their union. `inflate` is the
    robot radius: obstacles grow by it and the drivable union shrinks by it, so
    the whole robot keeps clear of obstacles and stays on the drivable areas.
    lanes: optional Lane rules. In a cell inside a one-way lane, no move may
    point against its heading; in a cell inside a speed-limited lane, the
    lowest limit applies.
    no_go: optional rotated areas in the same format as drivable areas.
    """

    def __init__(self, min_x, min_y, max_x, max_y, cell, obstacles, inflate=0.0, drivable=None, lanes=None, no_go=None):
        self.min_x = min_x
        self.min_y = min_y
        self.cell = cell
        self.nx = max(1, int(math.ceil((max_x - min_x) / cell)))
        self.ny = max(1, int(math.ceil((max_y - min_y) / cell)))
        self.blocked = [[False] * self.ny for _ in range(self.nx)]
        self.headings = {}
        self.speed_limits = {}
        self.no_go_cells = set()
        self._approach_cells = {}
        for lane in lanes or []:
            self._add_lane(lane)
        if drivable:
            self._block_outside(drivable, inflate)
        for area in obstacles:
            for cell in self._cells_touched(area, inflate):
                self.blocked[cell[0]][cell[1]] = True
        for area in no_go or []:
            for cell in self._cells_touched(area, inflate):
                self.no_go_cells.add(cell)
                self.blocked[cell[0]][cell[1]] = True

    def _block_outside(self, areas, inset):
        # Shrink the union, not each area, so touching walkways stay joined.
        edge = [(inset * math.cos(k * math.pi / 8), inset * math.sin(k * math.pi / 8)) for k in range(16)]
        cores = [(cx, cy, hx - inset, hy - inset, yaw) for cx, cy, hx, hy, yaw in areas]
        for i in range(self.nx):
            for j in range(self.ny):
                x, y = self.cell_to_world(i, j)
                self.blocked[i][j] = not (any(in_area(core, x, y) for core in cores) or (
                    any(in_area(area, x, y) for area in areas)
                    and all(any(in_area(area, x + dx, y + dy) for area in areas) for dx, dy in edge)))

    def _add_lane(self, lane):
        # Grow the area by half a cell so every cell it touches, not only those centred in it, takes the rule.
        cx, cy, hx, hy, yaw = lane.area
        touched = (cx, cy, hx + self.cell / 2.0, hy + self.cell / 2.0, yaw)
        for i in range(self.nx):
            for j in range(self.ny):
                if not in_area(touched, *self.cell_to_world(i, j)):
                    continue
                if lane.heading is not None:
                    self.headings.setdefault((i, j), []).append(lane.heading)
                if lane.speed_limit:
                    self.speed_limits[(i, j)] = min(lane.speed_limit, self.speed_limits.get((i, j), lane.speed_limit))

    def move_allowed(self, i, j, dx, dy):
        """Whether a move in direction (dx, dy) out of or into cell (i, j) keeps every one-way rule there."""
        return all(dx * hx + dy * hy > -1e-9 for hx, hy in self.headings.get((i, j), ()))

    def _cells_touched(self, area, inflate):
        """The cells that a rotated area, grown by `inflate`, touches."""
        cx, cy, hx, hy, yaw = area
        hx += inflate
        hy += inflate
        angle = math.radians(yaw)
        cosine, sine = math.cos(angle), math.sin(angle)
        abs_cosine, abs_sine = abs(cosine), abs(sine)
        half_cell = self.cell / 2.0
        x_limit = hx * abs_cosine + hy * abs_sine + half_cell
        y_limit = hx * abs_sine + hy * abs_cosine + half_cell
        projected_half_cell = half_cell * (abs_cosine + abs_sine)
        i0, j0 = self.world_to_cell(cx - x_limit, cy - y_limit)
        i1, j1 = self.world_to_cell(cx + x_limit, cy + y_limit)
        for i in range(max(0, i0), min(self.nx, i1 + 1)):
            for j in range(max(0, j0), min(self.ny, j1 + 1)):
                x, y = self.cell_to_world(i, j)
                dx, dy = x - cx, y - cy
                if (abs(dx) <= x_limit and abs(dy) <= y_limit
                        and abs(dx * cosine + dy * sine) <= hx + projected_half_cell
                        and abs(-dx * sine + dy * cosine) <= hy + projected_half_cell):
                    yield (i, j)

    def speed_limit_at(self, x, y):
        return self.speed_limits.get(self.world_to_cell(x, y))

    def world_to_cell(self, x, y):
        return int((x - self.min_x) / self.cell), int((y - self.min_y) / self.cell)

    def cell_to_world(self, i, j):
        return self.min_x + (i + 0.5) * self.cell, self.min_y + (j + 0.5) * self.cell

    def in_bounds(self, i, j):
        return 0 <= i < self.nx and 0 <= j < self.ny

    def is_free(self, i, j):
        return self.in_bounds(i, j) and not self.blocked[i][j]

    def has_room(self, i, j):
        """Whether the cell and the eight cells round it are free."""
        return all(self.is_free(i + di, j + dj) for di in (-1, 0, 1) for dj in (-1, 0, 1))

    def nearest_free_point(self, xy):
        """xy when a robot centre may be there, else the centre of the nearest cell where it may be."""
        cell = self.world_to_cell(*xy)
        if self.is_free(*cell):
            return xy
        found = _nearest_free(self, cell)
        return self.cell_to_world(*found) if found else xy

    def _region(self, start):
        """The free cells that a robot can reach from the free cell `start`, as A* moves, whatever the lanes."""
        reached = {start}
        queue = [start]
        for ci, cj in queue:
            for di, dj in NEIGHBORS:
                nxt = (ci + di, cj + dj)
                if nxt in reached or not self.is_free(*nxt):
                    continue
                if di != 0 and dj != 0 and not (self.is_free(ci + di, cj) and self.is_free(ci, cj + dj)):
                    continue
                reached.add(nxt)
                queue.append(nxt)
        return reached

    def approach_point(self, xy):
        """Where a robot stops for a goal at xy, for example the centre of a station.

        xy itself when a robot centre may be there or when xy is in a no-go
        area. Otherwise the centre of the nearest cell with free cells all round
        it that joins the nearest free cell, because a robot that stops at a
        solid station needs room to turn and leave; the nearest free cell when
        no such cell has that room.
        """
        cell = self.world_to_cell(*xy)
        if self.is_free(*cell) or cell in self.no_go_cells:
            return xy
        if cell not in self._approach_cells:
            near = _nearest_free(self, cell)
            region = self._region(near) if near else set()
            self._approach_cells[cell] = _nearest_free(
                self, cell, lambda i, j: (i, j) in region and self.has_room(i, j)) or near
        found = self._approach_cells[cell]
        return self.cell_to_world(*found) if found else xy


def _nearest_free(grid, cell, accept=None):
    """The cell nearest to `cell` in a straight line that `accept` takes (by default, a free cell).

    Of equally near cells, the first found.
    """
    accept = accept or grid.is_free
    i, j = cell
    i = min(max(i, 0), grid.nx - 1)
    j = min(max(j, 0), grid.ny - 1)
    if accept(i, j):
        return (i, j)
    best, best_distance = None, float("inf")
    for r in range(1, max(grid.nx, grid.ny) + 1):
        if r > best_distance:
            break
        for di in range(-r, r + 1):
            for dj in range(-r, r + 1):
                if max(abs(di), abs(dj)) == r and accept(i + di, j + dj):
                    distance = math.hypot(di, dj)
                    if distance < best_distance:
                        best, best_distance = (i + di, j + dj), distance
    return best


def _moves(grid, cell):
    """The free cells next to a cell that a robot may drive to, each with the length of the step in cells."""
    ci, cj = cell
    for di, dj in NEIGHBORS:
        ni, nj = ci + di, cj + dj
        if not grid.is_free(ni, nj):
            continue
        if di != 0 and dj != 0 and not (grid.is_free(ci + di, cj) and grid.is_free(ci, cj + dj)):
            continue  # do not cut through a blocked diagonal corner
        if grid.move_allowed(ci, cj, di, dj) and grid.move_allowed(ni, nj, di, dj):
            yield (ni, nj), math.hypot(di, dj)


def astar(grid, start_xy, goal_xy):
    """8-connected A*. Returns a simplified list of (x, y) waypoints, or None."""
    start_cell = grid.world_to_cell(*start_xy)
    goal_cell = grid.world_to_cell(*goal_xy)
    if start_cell in grid.no_go_cells or goal_cell in grid.no_go_cells:
        return None
    start = _nearest_free(grid, start_cell)
    goal = _nearest_free(grid, goal_cell)
    if start is None or goal is None:
        return None

    open_heap = [(0.0, start)]
    came = {}
    g = {start: 0.0}
    while open_heap:
        _, cur = heapq.heappop(open_heap)
        if cur == goal:
            return _reconstruct(grid, came, cur, goal_xy)
        for nxt, step in _moves(grid, cur):
            ng = g[cur] + step
            if ng < g.get(nxt, float("inf")):
                g[nxt] = ng
                came[nxt] = cur
                h = math.hypot(nxt[0] - goal[0], nxt[1] - goal[1])
                heapq.heappush(open_heap, (ng + h, nxt))
    return None


def way_lengths(grid, start_xy):
    """The length in metres of the shortest way from a point to each cell that it can reach, by the rules of astar()."""
    start = _nearest_free(grid, grid.world_to_cell(*start_xy))
    if start is None:
        return {}
    length = {start: 0.0}
    open_heap = [(0.0, start)]
    while open_heap:
        so_far, cur = heapq.heappop(open_heap)
        if so_far > length[cur]:
            continue
        for nxt, step in _moves(grid, cur):
            if so_far + step < length.get(nxt, float("inf")):
                length[nxt] = so_far + step
                heapq.heappush(open_heap, (length[nxt], nxt))
    return {cell: cells * grid.cell for cell, cells in length.items()}


def _reconstruct(grid, came, cur, goal_xy):
    cells = [cur]
    while cur in came:
        cur = came[cur]
        cells.append(cur)
    cells.reverse()
    pts = [grid.cell_to_world(i, j) for (i, j) in cells]
    pts.append((goal_xy[0], goal_xy[1]))
    return _simplify(grid, pts)


def _line_clear(grid, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    steps = int(_dist(a[0], a[1], b[0], b[1]) / (grid.cell * 0.5)) + 1
    for k in range(steps + 1):
        t = k / steps
        cell = grid.world_to_cell(a[0] + dx * t, a[1] + dy * t)
        if not grid.is_free(*cell) or not grid.move_allowed(*cell, dx, dy):
            return False
    return True


def _simplify(grid, pts):
    """Drop waypoints that are line-of-sight reachable, giving smoother paths."""
    if len(pts) <= 2:
        return pts
    out = [pts[0]]
    i = 0
    while i < len(pts) - 1:
        j = len(pts) - 1
        while j > i + 1 and not _line_clear(grid, pts[i], pts[j]):
            j -= 1
        out.append(pts[j])
        i = j
    return out


def side_step(grid, robot, other, offset):
    """The point `offset` metres beside the robot, square to the line towards `other`.

    Of the two sides, it takes the one against the other robot's heading, as the
    Visual Components robot script does, and moves the point to the nearest
    cell a robot centre may use. None if the two robots are at the same point.
    """
    dx, dy = other.x - robot.x, other.y - robot.y
    length = math.hypot(dx, dy)
    if length < 1e-3:
        return None
    side_x, side_y = -dy / length, dx / length
    heading = math.radians(other.heading)
    if side_x * math.cos(heading) + side_y * math.sin(heading) >= 0:
        side_x, side_y = -side_x, -side_y
    return grid.nearest_free_point((robot.x + side_x * offset, robot.y + side_y * offset))


class Robot:
    """safe_distance: the least distance kept between this robot's centre and another's."""

    def __init__(self, name, x, y, radius=0.6, max_speed=1.2, safe_distance=0.0):
        self.name = name
        self.x = x
        self.y = y
        self.radius = radius
        self.max_speed = max_speed
        self.safe_distance = safe_distance
        self.vx = 0.0
        self.vy = 0.0
        self.heading = 0.0
        self.path = []
        self.wp = 0
        self.goal = None
        self.arrived = False


class NavController:
    """Advances a set of robots toward their goals while avoiding collisions."""

    def __init__(self, grid, robots, goal_tol=0.6, horizon=2.5, brake_time=0.5):
        self.grid = grid
        self.robots = robots
        self.goal_tol = goal_tol
        self.horizon = horizon
        self.brake_time = brake_time

    def set_goal(self, robot, goal_xy):
        """Plan a path to goal_xy. A goal of None stops the robot until it gets a new goal."""
        robot.arrived = False
        if goal_xy is None:
            robot.goal, robot.path, robot.wp = None, [], 0
            return
        goal_xy = self.grid.approach_point(goal_xy)
        robot.goal = goal_xy
        robot.path = astar(self.grid, (robot.x, robot.y), goal_xy) or [goal_xy]
        robot.wp = 0

    def _preferred(self, r):
        if not r.path:
            return (0.0, 0.0)
        while r.wp < len(r.path) - 1 and _dist(r.x, r.y, *r.path[r.wp]) < max(r.radius, self.grid.cell):
            r.wp += 1
        tx, ty = r.path[min(r.wp, len(r.path) - 1)]
        dx, dy = tx - r.x, ty - r.y
        d = math.hypot(dx, dy)
        if d < 1e-6:
            return (0.0, 0.0)
        speed = min(r.max_speed, d / 0.3)  # ease in near the target
        ux, uy = dx / d, dy / d
        # Slow down before a speed-limited cell, not after entering it.
        for t in (0.0, self.brake_time):
            limit = self.grid.speed_limit_at(r.x + ux * speed * t, r.y + uy * speed * t)
            if limit is not None:
                speed = min(speed, limit)
        return (ux * speed, uy * speed)

    def _min_clearance(self, r, vx, vy, others, dt, reach):
        """Least clearance to other robots over the horizon, or None if the floor ahead is blocked.

        The floor is checked only up to `reach`, the distance to the robot's
        current target point, because the robot stops or turns there. A robot
        that stands on a blocked cell, for example beside a station at the
        start, may cross blocked cells only on a move that reaches a free cell
        in that distance.
        """
        steps = max(1, int(self.horizon / dt))
        speed = math.hypot(vx, vy)
        min_clear = 1e9
        on_free = self.grid.is_free(*self.grid.world_to_cell(r.x, r.y))
        for k in range(1, steps + 1):
            t = k * dt
            rx, ry = r.x + vx * t, r.y + vy * t
            if speed * t <= reach + self.grid.cell:
                if self.grid.is_free(*self.grid.world_to_cell(rx, ry)):
                    on_free = True
                elif on_free:
                    return None
            elif not on_free:
                return None
            for o in others:
                ox, oy = o.x + o.vx * t, o.y + o.vy * t
                clear = _dist(rx, ry, ox, oy) - max(r.radius + o.radius, r.safe_distance, o.safe_distance)
                if clear < min_clear:
                    min_clear = clear
        return min_clear if on_free else None

    def _avoid(self, r, pref, dt):
        pvx, pvy = pref
        pspeed = math.hypot(pvx, pvy)
        if pspeed < 1e-6:
            return (0.0, 0.0)
        pref_ang = math.atan2(pvy, pvx)
        others = [o for o in self.robots if o is not r]
        reach = _dist(r.x, r.y, *r.path[min(r.wp, len(r.path) - 1)])
        here = self.grid.world_to_cell(r.x, r.y)
        best = None
        best_score = -1e18
        best_clear = -1e18
        safest = (0.0, 0.0)
        for dang in (0, -12, 12, -25, 25, -40, 40, -60, 60, -85, 85, -110, 110):
            for sfrac in (1.0, 0.7, 0.4):
                ang = pref_ang + math.radians(dang)
                spd = pspeed * sfrac
                vx, vy = math.cos(ang) * spd, math.sin(ang) * spd
                if not self.grid.move_allowed(*here, vx, vy):
                    continue
                clear = self._min_clearance(r, vx, vy, others, dt, reach)
                if clear is None:
                    continue
                if clear > best_clear:
                    best_clear = clear
                    safest = (vx, vy)
                if clear < 0.05:
                    continue
                progress = vx * math.cos(pref_ang) + vy * math.sin(pref_ang)
                score = progress + 0.4 * min(clear, 1.0) - 0.01 * abs(dang)
                score += 0.25 if dang < 0 else 0.0  # right-hand rule breaks symmetry
                if score > best_score:
                    best_score = score
                    best = (vx, vy)
        return best if best is not None else safest

    def plan_velocities(self, dt):
        """Compute a collision-free velocity per robot from current state.

        Does not move the robots. The caller integrates (standalone use) or ships
        the velocities to a simulator that owns ground-truth pose (decoupled MAS).
        Sets each robot's `arrived` flag and caches the velocity on the robot so
        the next cycle's avoidance can predict neighbours.
        """
        prefs = {r.name: self._preferred(r) for r in self.robots}
        result = {}
        for r in self.robots:
            if r.goal is None:
                r.arrived = False
                result[r.name] = (0.0, 0.0)
            elif _dist(r.x, r.y, *r.goal) < self.goal_tol:
                r.arrived = True
                result[r.name] = (0.0, 0.0)
            else:
                r.arrived = False
                result[r.name] = self._avoid(r, prefs[r.name], dt)
        for r in self.robots:
            r.vx, r.vy = result[r.name]
        return result

    def step(self, dt):
        """Plan and integrate in-process (standalone / testing use)."""
        velocities = self.plan_velocities(dt)
        for r in self.robots:
            r.vx, r.vy = velocities[r.name]
            r.x += r.vx * dt
            r.y += r.vy * dt
            if abs(r.vx) + abs(r.vy) > 1e-4:
                r.heading = math.degrees(math.atan2(r.vy, r.vx))
        return all(r.arrived or r.goal is None for r in self.robots)

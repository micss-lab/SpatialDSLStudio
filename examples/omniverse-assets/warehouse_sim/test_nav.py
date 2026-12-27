"""Standalone unit tests for nav.py (run: python3 -m unittest, no Isaac Sim needed)."""

import math
import unittest

import nav


class AStarTests(unittest.TestCase):
    def test_blocks_cells_touched_by_a_rotated_no_go_area(self):
        grid = nav.OccupancyGrid(0, 0, 6, 6, 1, [], no_go=[(2, 2, 0.65, 0.08, 45)])
        self.assertFalse(grid.is_free(2, 1))
        self.assertFalse(grid.is_free(1, 2))
        self.assertTrue(grid.is_free(0, 0))
        self.assertIsNone(nav.astar(grid, (0.5, 0.5), (2.5, 1.5)))

    def test_blocks_cells_touched_by_a_rotated_obstacle_grown_by_the_robot_radius(self):
        grid = nav.OccupancyGrid(0, 0, 10, 10, 0.5, [(5, 5, 3.0, 1.0, 90)], inflate=0.5)
        self.assertFalse(grid.is_free(*grid.world_to_cell(5, 8.3)))
        self.assertTrue(grid.is_free(*grid.world_to_cell(7.3, 5)))
        self.assertEqual(grid.no_go_cells, set())

    def test_the_nearest_free_point_is_the_nearest_in_a_straight_line(self):
        grid = nav.OccupancyGrid(-10, -10, 10, 10, 0.5, [(0, 0, 3.0, 1.0, 0)], inflate=0.7)
        x, y = grid.nearest_free_point((0.1, 0.1))
        self.assertAlmostEqual(x, 0.25)
        self.assertLess(abs(y), 2.5)

    def test_a_robot_stops_for_a_solid_station_where_it_has_room_to_turn(self):
        # The station leaves a strip two cells wide beside it and open floor at its east end.
        grid = nav.OccupancyGrid(-10, -4, 10, 4, 0.5, [(-5, -1.2, 2.5, 0.8, 0)], inflate=0.7,
                                 drivable=[(0, 0, 8, 2, 0)])
        x, y = grid.approach_point((-5, -1.2))
        self.assertTrue(grid.has_room(*grid.world_to_cell(x, y)))
        self.assertGreater(x, -2.5)
        self.assertEqual(grid.approach_point((-1.0, 1.0)), (-1.0, 1.0))

    def test_a_robot_stops_at_the_nearest_free_cell_when_no_joined_cell_has_room(self):
        grid = nav.OccupancyGrid(-10, -4, 10, 4, 0.5, [(-5, -1.2, 2.5, 0.8, 0)], inflate=0.7,
                                 drivable=[(-4.5, 0, 4, 2, 0), (6, 0, 3, 2, 0)])
        self.assertEqual(grid.approach_point((-5, -1.2)), grid.nearest_free_point((-5, -1.2)))

    def test_routes_around_a_wall(self):
        # Vertical wall at x=5 spanning y in [1, 9], with a gap only at the top/bottom.
        grid = nav.OccupancyGrid(0, 0, 10, 10, 0.5, [(5, 5, 0.6, 4.0, 0)], inflate=0.3)
        path = nav.astar(grid, (1, 5), (9, 5))
        self.assertIsNotNone(path)
        # Straight line would cross x=5 at y=5 (blocked), so the route must detour.
        self.assertGreater(len(path), 2)
        for (x, y) in path[:-1]:
            self.assertTrue(grid.is_free(*grid.world_to_cell(x, y)))
        # Path is longer than the straight-line distance because it goes around.
        length = sum(nav._dist(*path[i], *path[i + 1]) for i in range(len(path) - 1))
        self.assertGreater(length, nav._dist(1, 5, 9, 5))

    def test_returns_none_when_fully_walled_off(self):
        grid = nav.OccupancyGrid(0, 0, 10, 10, 0.5, [(5, 5, 0.6, 6.0, 0)], inflate=0.3)
        self.assertIsNone(nav.astar(grid, (1, 5), (9, 5)))


class AvoidanceTests(unittest.TestCase):
    def _run(self, robots, controller, steps=800, dt=0.1):
        min_sep = 1e9
        for _ in range(steps):
            controller.step(dt)
            for i in range(len(robots)):
                for j in range(i + 1, len(robots)):
                    a, b = robots[i], robots[j]
                    sep = nav._dist(a.x, a.y, b.x, b.y) - (a.radius + b.radius)
                    min_sep = min(min_sep, sep)
            if all(r.arrived for r in robots):
                break
        return min_sep

    def test_two_robots_head_on_do_not_collide(self):
        grid = nav.OccupancyGrid(-2, -8, 22, 8, 0.5, [], 0.0)
        a = nav.Robot("A", 0, 0)
        b = nav.Robot("B", 20, 0)
        ctrl = nav.NavController(grid, [a, b])
        ctrl.set_goal(a, (20, 0))
        ctrl.set_goal(b, (0, 0))
        min_sep = self._run([a, b], ctrl)
        self.assertGreater(min_sep, 0.0)          # never overlap
        self.assertTrue(a.arrived and b.arrived)  # both still reach their goals

    def test_four_robots_crossing_do_not_collide(self):
        grid = nav.OccupancyGrid(-12, -12, 12, 12, 0.5, [], 0.0)
        robots = [
            nav.Robot("N", 0, 10), nav.Robot("S", 0, -10),
            nav.Robot("E", 10, 0), nav.Robot("W", -10, 0),
        ]
        ctrl = nav.NavController(grid, robots)
        ctrl.set_goal(robots[0], (0, -10))
        ctrl.set_goal(robots[1], (0, 10))
        ctrl.set_goal(robots[2], (-10, 0))
        ctrl.set_goal(robots[3], (10, 0))
        min_sep = self._run(robots, ctrl, steps=1200)
        self.assertGreater(min_sep, 0.0)
        self.assertTrue(all(r.arrived for r in robots))

    def test_robot_reaches_goal_around_obstacle(self):
        grid = nav.OccupancyGrid(-2, -6, 22, 6, 0.5, [(10, 0, 1.0, 3.0, 0)], inflate=0.6)
        r = nav.Robot("R", 0, 0)
        ctrl = nav.NavController(grid, [r])
        ctrl.set_goal(r, (20, 0))
        for _ in range(800):
            if ctrl.step(0.1):
                break
            # never drive into the static obstacle
            self.assertTrue(grid.is_free(*grid.world_to_cell(r.x, r.y)))
        self.assertTrue(r.arrived)

    def test_a_robot_that_stands_beside_an_obstacle_leaves_it_without_going_nearer(self):
        grid = nav.OccupancyGrid(-2, -6, 22, 6, 0.5, [(10, 0, 1.0, 3.0, 0)], inflate=0.7)
        r = nav.Robot("R", 8.6, 0, radius=0.7)
        in_the_way = nav.Robot("O", 7.4, 0, radius=0.7)
        self.assertFalse(grid.is_free(*grid.world_to_cell(r.x, r.y)))
        ctrl = nav.NavController(grid, [r, in_the_way])
        ctrl.set_goal(r, (0, 0))
        ctrl.set_goal(in_the_way, None)
        for _ in range(400):
            ctrl.step(0.1)
            self.assertLessEqual(r.x, 8.6 + 1e-9)
            if r.arrived:
                break
        self.assertTrue(r.arrived)


class DrivableAreaTests(unittest.TestCase):
    # An L of two touching walkways: x in [0, 10] along y = 0, then y in [0, 10] along x = 10.
    L_SHAPE = [(5, 0, 5, 1.5, 0), (10, 5, 1.5, 5, 0)]

    def _on_l(self, x, y):
        return any(nav.in_area(area, x, y) for area in self.L_SHAPE)

    def test_a_path_keeps_to_the_walkways_instead_of_cutting_the_corner(self):
        grid = nav.OccupancyGrid(-2, -4, 14, 12, 0.25, [], inflate=0.5, drivable=self.L_SHAPE)
        r = nav.Robot("R", 1, 0, radius=0.5)
        ctrl = nav.NavController(grid, [r])
        ctrl.set_goal(r, (10, 9))
        for _ in range(600):
            if ctrl.step(0.1):
                break
            self.assertTrue(self._on_l(r.x, r.y), (r.x, r.y))
        self.assertTrue(r.arrived)

    def test_the_robot_radius_keeps_the_whole_robot_on_the_walkways(self):
        grid = nav.OccupancyGrid(-2, -4, 14, 12, 0.25, [], inflate=0.5, drivable=self.L_SHAPE)
        self.assertTrue(grid.is_free(*grid.world_to_cell(5, 0)))
        self.assertFalse(grid.is_free(*grid.world_to_cell(5, 1.3)))
        # Where the walkways meet, shrinking their union keeps them joined.
        self.assertTrue(grid.is_free(*grid.world_to_cell(9.5, 0.5)))

    def test_a_robot_smaller_than_a_cell_keeps_its_radius_from_the_edge(self):
        grid = nav.OccupancyGrid(-2, -4, 14, 12, 0.5, [], inflate=0.34, drivable=[(5, 0, 7, 1.5, 0)])
        self.assertTrue(grid.is_free(*grid.world_to_cell(5, 0.75)))
        self.assertFalse(grid.is_free(*grid.world_to_cell(5, 1.25)))

    def test_rotated_walkways_are_honoured(self):
        diagonal = [(0, 0, 10, 1, 45)]
        grid = nav.OccupancyGrid(-10, -10, 10, 10, 0.25, [], inflate=0.25, drivable=diagonal)
        self.assertTrue(grid.is_free(*grid.world_to_cell(5, 5)))
        self.assertFalse(grid.is_free(*grid.world_to_cell(5, -5)))

    def test_a_goal_the_robot_cannot_reach_moves_to_the_nearest_reachable_point(self):
        grid = nav.OccupancyGrid(-2, -4, 14, 12, 0.25, [], inflate=0.5, drivable=self.L_SHAPE)
        r = nav.Robot("R", 1, 0, radius=0.5)
        ctrl = nav.NavController(grid, [r], goal_tol=0.6)
        ctrl.set_goal(r, (0, 1.4))  # on the walkway, but too near its edge for the robot centre
        self.assertTrue(grid.is_free(*grid.world_to_cell(*r.goal)))
        for _ in range(300):
            if ctrl.step(0.1):
                break
        self.assertTrue(r.arrived)


class LaneTests(unittest.TestCase):
    # A ring of four walkways around a 10 m square; the south lane is one-way toward +x.
    RING = [(5, 0, 7, 1.5, 0), (5, 10, 7, 1.5, 0), (0, 5, 1.5, 7, 0), (10, 5, 1.5, 7, 0)]

    def _grid(self, lanes):
        return nav.OccupancyGrid(-4, -4, 14, 14, 0.25, [], inflate=0.5, drivable=self.RING, lanes=lanes)

    def test_forward_follows_the_area_rotation(self):
        hx, hy = nav.lane_heading((0, 0, 5, 1, 90), "forward")
        self.assertAlmostEqual(hx, 0.0)
        self.assertAlmostEqual(hy, 1.0)
        self.assertIsNone(nav.lane_heading((0, 0, 5, 1, 0), "both"))
        with self.assertRaises(ValueError):
            nav.lane_heading((0, 0, 5, 1, 0), "north")

    def test_a_one_way_lane_allows_crossing_but_not_driving_against_it(self):
        grid = self._grid([nav.Lane(self.RING[0], "forward")])
        cell = grid.world_to_cell(5, 0)
        self.assertTrue(grid.move_allowed(*cell, 1, 0))
        self.assertTrue(grid.move_allowed(*cell, 0, 1))
        self.assertFalse(grid.move_allowed(*cell, -1, 0))
        self.assertFalse(grid.move_allowed(*cell, -1, 1))

    def test_a_robot_goes_round_the_ring_instead_of_against_the_one_way_lane(self):
        south = self.RING[0]
        grid = self._grid([nav.Lane(south, "forward")])
        r = nav.Robot("R", 9, 0, radius=0.5)
        ctrl = nav.NavController(grid, [r])
        ctrl.set_goal(r, (1, 0))
        for _ in range(1200):
            x = r.x
            if ctrl.step(0.1):
                break
            if nav.in_area(south, x, 0) and abs(r.y) < 1.5:
                self.assertGreaterEqual(r.x - x, -1e-9, "drove against the one-way lane at (%.2f, %.2f)" % (r.x, r.y))
        self.assertTrue(r.arrived)
        self.assertGreater(max(p[1] for p in r.path), 5, "the route should use the north lane")

    def test_no_route_when_the_only_lane_points_away(self):
        lane = (5, 0, 7, 1.5, 0)
        grid = nav.OccupancyGrid(-4, -4, 14, 4, 0.25, [], inflate=0.5, drivable=[lane],
                                 lanes=[nav.Lane(lane, "forward")])
        self.assertIsNotNone(nav.astar(grid, (1, 0), (9, 0)))
        self.assertIsNone(nav.astar(grid, (9, 0), (1, 0)))

    def test_a_robot_keeps_the_speed_limit_of_a_lane(self):
        east = self.RING[3]
        grid = self._grid([nav.Lane(east, None, 0.5)])
        r = nav.Robot("R", 2, 0, radius=0.5, max_speed=1.5)
        ctrl = nav.NavController(grid, [r])
        ctrl.set_goal(r, (10, 9))
        fastest = 0.0
        for _ in range(1200):
            inside = nav.in_area(east, r.x, r.y)
            if ctrl.step(0.1):
                break
            speed = math.hypot(r.vx, r.vy)
            fastest = max(fastest, speed)
            if inside:
                self.assertLessEqual(speed, 0.5 + 1e-9)
        self.assertTrue(r.arrived)
        self.assertGreater(fastest, 1.0, "outside the lane the robot drives at its own speed")


class SafeDistanceTests(unittest.TestCase):
    def test_robots_keep_the_larger_safe_distance_between_centres(self):
        grid = nav.OccupancyGrid(-2, -8, 22, 8, 0.5, [], 0.0)
        a = nav.Robot("A", 0, 0, safe_distance=3.0)
        b = nav.Robot("B", 20, 0)
        ctrl = nav.NavController(grid, [a, b])
        ctrl.set_goal(a, (20, 0))
        ctrl.set_goal(b, (0, 0))
        closest = 1e9
        for _ in range(1200):
            done = ctrl.step(0.1)
            closest = min(closest, nav._dist(a.x, a.y, b.x, b.y))
            if done:
                break
        self.assertGreater(closest, 2.9)
        self.assertTrue(a.arrived and b.arrived)


if __name__ == "__main__":
    unittest.main()

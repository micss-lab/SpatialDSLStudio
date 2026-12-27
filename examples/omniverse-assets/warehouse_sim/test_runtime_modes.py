import json
import math
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from run_warehouse_sim import (
    DRONE_MASS_KG,
    ROBOT_MASS_KG,
    WHEEL_SEPARATION_M,
    default_asset_root,
    differential_wheel_speeds,
    drone_mass_kg,
    forward_speed,
    heading_of,
    load_drone_asset_config,
    load_robot_asset_config,
    modeled_prim_path,
    robot_physics,
    size_mismatch,
    simulation_launch_config,
    wrap_degrees,
)


class RuntimeControlModeTests(unittest.TestCase):
    def test_straight_drive_commands_equal_wheel_rates(self):
        left, right = differential_wheel_speeds(1.14, 0, 0.057, 0.324)

        self.assertAlmostEqual(left, 20.0)
        self.assertAlmostEqual(right, 20.0)

    def test_in_place_rotation_commands_opposite_wheels(self):
        left, right = differential_wheel_speeds(0, 90, 0.057, 0.324)

        self.assertLess(left, 0)
        self.assertAlmostEqual(left, -right)

    def test_invalid_drive_geometry_is_rejected(self):
        with self.assertRaises(ValueError):
            differential_wheel_speeds(1, 0, 0, 0.324)

    def test_heading_comes_from_the_world_matrix(self):
        for heading in (0, 40, -170):
            c, s = math.cos(math.radians(heading)), math.sin(math.radians(heading))
            self.assertAlmostEqual(heading_of(((c, s, 0, 0), (-s, c, 0, 0))), heading)

    def test_a_wheeled_robot_drives_only_where_it_points(self):
        self.assertAlmostEqual(forward_speed(1.2, 0), 1.2)
        self.assertAlmostEqual(forward_speed(1.2, 60), 0.6)
        self.assertEqual(forward_speed(1.2, 135), 0.0)

    def test_a_body_with_another_size_than_the_model_is_reported(self):
        record = {"name": "R1", "length": 3.0, "width": 3.0}
        self.assertIn("R1 is 3.00 x 3.00 m in the model, but its simulated body is 0.58 x 0.34 m",
                      size_mismatch(record, (0.58, 0.34)))
        self.assertIsNone(size_mismatch({"name": "R1", "length": 0.58, "width": 0.34}, (0.6, 0.35)))
        self.assertIsNone(size_mismatch({"name": "R1"}, (0.58, 0.34)))

    def test_heading_error_wraps_at_180_degrees(self):
        self.assertEqual(wrap_degrees(190), -170)
        self.assertEqual(wrap_degrees(-190), 170)

    def test_manifest_supplies_articulation_contract(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "asset-manifest.json").write_text(
                json.dumps(
                    {
                        "defaults": {
                            "MobileRobot": {
                                "asset": "robot.usda",
                                "articulationAsset": "robot_articulation.usda",
                                "wheelRadiusM": 0.08,
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )

            config = load_robot_asset_config(str(root))

            self.assertEqual(config["articulationAsset"], "robot_articulation.usda")
            self.assertEqual(config["wheelRadiusM"], 0.08)
            self.assertEqual(config["leftWheelJoint"], "Drive/LeftWheelJoint")

    def test_manifest_supplies_drone_asset(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "asset-manifest.json").write_text(
                json.dumps({"defaults": {"InspectionDrone": {"asset": "inspection_drone.usda"}}}),
                encoding="utf-8",
            )

            config = load_drone_asset_config(str(root))
            self.assertEqual(config["asset"], "inspection_drone.usda")

    def test_asset_root_is_the_bundle_folder_beside_the_layout(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp).resolve()
            layout = bundle / "warehouse_layout.json"
            self.assertEqual(default_asset_root(str(layout)), str(Path(__file__).resolve().parent.parent))
            (bundle / "omniverse-assets").mkdir()
            self.assertEqual(default_asset_root(str(layout)), str(bundle / "omniverse-assets"))

    def test_robot_physics_comes_from_the_model(self):
        physics = robot_physics(
            {"massKg": 4.2, "wheelRadiusM": 0.06, "wheelSeparationM": 0.3},
            {"wheelRadiusM": 0.08, "wheelSeparationM": 0.5},
        )

        self.assertEqual(physics, {"massKg": 4.2, "wheelRadiusM": 0.06, "wheelSeparationM": 0.3})

    def test_robot_physics_falls_back_to_the_asset_then_the_defaults(self):
        physics = robot_physics({"massKg": 0}, {"wheelRadiusM": 0.08})

        self.assertEqual(physics["massKg"], ROBOT_MASS_KG)
        self.assertEqual(physics["wheelRadiusM"], 0.08)
        self.assertEqual(physics["wheelSeparationM"], WHEEL_SEPARATION_M)
        self.assertTrue(math.isfinite(physics["wheelRadiusM"]))

    def test_drone_mass_comes_from_the_model(self):
        self.assertEqual(drone_mass_kg({"massKg": 2.0}), 2.0)
        self.assertEqual(drone_mass_kg({}), DRONE_MASS_KG)

    def test_modeled_prims_are_found_by_element_id_not_by_name(self):
        prims = {"e659": "/World/MobileRobot/Mobile_Robot_Resource_2_1"}
        record = {"id": "e659", "name": "Mobile Robot Resource #2"}

        self.assertEqual(modeled_prim_path(prims, record, "robot"), "/World/MobileRobot/Mobile_Robot_Resource_2_1")

    def test_a_record_without_a_scene_prim_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "no robot prim for model element e659"):
            modeled_prim_path({}, {"id": "e659", "name": "Robot"}, "robot")
        with self.assertRaisesRegex(RuntimeError, "has no model element ID"):
            modeled_prim_path({"e659": "/World/A"}, {"name": "Robot"}, "robot")

    def test_a_livestream_runs_headless_with_the_interface_kept(self):
        def config(**flags):
            return simulation_launch_config(SimpleNamespace(**{"headless": False, "livestream": False, **flags}))

        self.assertEqual(config(), {"headless": False})
        self.assertEqual(config(headless=True), {"headless": True})
        streamed = config(livestream=True)
        self.assertTrue(streamed["headless"])
        self.assertFalse(streamed["hide_ui"])


if __name__ == "__main__":
    unittest.main()

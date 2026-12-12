using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools.Utils;

namespace SpatialDsl.Warehouse.Tests
{
    public sealed class PlacementTests
    {
        private GameObject root;

        [TearDown]
        public void RemoveScene() => Object.Destroy(root);

        [Test]
        public void ReadsEveryElementOfTheLayoutInMetres()
        {
            var layout = Sample.Layout;

            Assert.That(layout.Elements, Has.Count.EqualTo(31));
            Assert.That(layout.Elements.Select(element => element.Id), Is.All.Not.Empty);
            Assert.That(layout.Robots.Select(robot => robot.Name), Is.EqualTo(new[] { "Mobile Robot Resource", "Mobile Robot Resource #2" }));
            Assert.That(layout.Elements.Count(element => element.Group == "walkways"), Is.EqualTo(18));
            var drone = layout.Elements.Single(element => element.Name == "Inspection Drone Alpha");
            Assert.That(drone.Z, Is.EqualTo(4.5).Within(1e-9));
            Assert.That(drone.ReferenceZ, Is.EqualTo(4.5).Within(1e-9));
            var rack = layout.Elements.First(element => element.Asset == "warehouse-kit/storage_rack.usda");
            Assert.That(rack.ReferenceZ, Is.EqualTo(rack.Z + rack.Height / 2).Within(1e-9));
        }

        [Test]
        public void DrawsTheNoGoAreaWithoutACollider()
        {
            root = new GameObject("Warehouse");
            var layout = Sample.Layout;
            var area = layout.Elements.Single(element => element.Group == "noGoAreas");
            var placed = WarehouseBuilder.Build(layout, Sample.Kit, root.transform);
            var marking = placed.Single(element => element.ElementId == area.Id);

            Assert.That(marking.GetComponentsInChildren<Renderer>(), Has.Length.EqualTo(1));
            Assert.That(marking.GetComponentInChildren<Renderer>().sharedMaterial.renderQueue, Is.GreaterThan(2500));
            Assert.That(marking.GetComponentsInChildren<Collider>(), Is.Empty);
            Assert.That(marking.GetComponentsInChildren<Rigidbody>(), Is.Empty);
        }

        [Test]
        public void TurnsModelHeadingsIntoUnityRotationsAndBack()
        {
            var probe = new GameObject("Probe");
            foreach (var heading in new[] { 0.0, 30.0, 90.0, -135.0, 179.0 })
            {
                probe.transform.rotation = ModelAxes.HeadingToUnity(heading);
                Assert.That(ModelAxes.HeadingOf(probe.transform), Is.EqualTo(heading).Within(1e-4));
            }
            Assert.That(ModelAxes.ToUnity(1, 2, 3), Is.EqualTo(new Vector3(1, 3, 2)));
            Object.Destroy(probe);
        }

        [Test]
        public void PlacesEveryElementWhereTheGeneratedUsdLayerDoes()
        {
            root = new GameObject("Warehouse");
            var placed = WarehouseBuilder.Build(Sample.Layout, Sample.Kit, root.transform);
            var authored = File.ReadLines(Sample.AuthoredFile).Skip(1).Select(JObject.Parse)
                .ToDictionary(record => (string)record["elementId"]);

            Assert.That(placed.Select(element => element.ElementId), Is.EquivalentTo(authored.Keys));
            foreach (var pose in placed.Select(element => element.Observe()))
            {
                var expected = authored[pose.ElementId];
                Assert.That(pose.X, Is.EqualTo((double)expected["x"]).Within(1e-4), pose.ElementId + " x");
                Assert.That(pose.Y, Is.EqualTo((double)expected["y"]).Within(1e-4), pose.ElementId + " y");
                Assert.That(pose.Z, Is.EqualTo((double)expected["z"]).Within(1e-4), pose.ElementId + " z");
                Assert.That(RobotDrive.WrapDegrees(pose.YawDeg - (double)expected["yaw"]), Is.EqualTo(0).Within(0.01), pose.ElementId + " yaw");
            }
        }

        [Test]
        public void StretchesBoxesToTheirModelledSize()
        {
            root = new GameObject("Warehouse");
            var layout = Sample.Layout;
            var placed = WarehouseBuilder.Build(layout, Sample.Kit, root.transform);
            var rack = layout.Elements.First(element => element.Asset == "warehouse-kit/storage_rack.usda");
            var rackObject = placed.Single(element => element.ElementId == rack.Id).gameObject;

            Assert.That(rackObject.transform.localScale, Is.EqualTo(new Vector3((float)rack.Length, (float)rack.Height, (float)rack.Width)));
            // The rack model fills its one-metre box but for a small inset of its shelves.
            var bounds = rackObject.GetComponentsInChildren<Renderer>().Select(renderer => renderer.bounds)
                .Aggregate((all, next) => { all.Encapsulate(next); return all; });
            Assert.That(bounds.size.x, Is.InRange(0.97 * rack.Length, rack.Length + 1e-3));
            Assert.That(bounds.size.y, Is.InRange(0.97 * rack.Height, rack.Height + 1e-3));
            Assert.That(bounds.size.z, Is.InRange(0.95 * rack.Width, rack.Width + 1e-3));
            Assert.That(bounds.min.y, Is.EqualTo(rack.Z).Within(1e-3), "standing on its base");
        }

        [Test]
        public void FacesTheRobotModelAlongTheModelsXAxis()
        {
            var robot = Object.Instantiate(Sample.Kit.Robot);
            robot.transform.rotation = ModelAxes.HeadingToUnity(0);
            var front = robot.GetComponentsInChildren<Transform>().Single(part => part.name == "FrontBumper");
            var left = robot.GetComponentsInChildren<Transform>().Single(part => part.name == "FrontLeft");

            Assert.That(front.position, Is.EqualTo(ModelAxes.ToUnity(0.255, 0, 0.082)).Using(Vector3EqualityComparer.Instance), "front bumper");
            Assert.That(left.position, Is.EqualTo(ModelAxes.ToUnity(0.174, 0.162, 0.058)).Using(Vector3EqualityComparer.Instance), "front left wheel");
            Object.Destroy(robot);
        }
    }
}

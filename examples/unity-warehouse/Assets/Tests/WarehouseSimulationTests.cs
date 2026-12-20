using System.Collections;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

namespace SpatialDsl.Warehouse.Tests
{
    public sealed class WarehouseSimulationTests
    {
        private string recording;
        private WarehouseSimulation simulation;

        [SetUp]
        public void ChooseFile() => recording = Path.Combine(Path.GetTempPath(), "unity-run-" + System.Guid.NewGuid() + ".jsonl");

        [TearDown]
        public void Clear()
        {
            if (simulation != null) Object.Destroy(simulation.gameObject);
            File.Delete(recording);
        }

        [UnityTest]
        public IEnumerator RecordsEveryElementWhileTheControllerDrivesTheRobots()
        {
            var brain = FixedTargetBrain.Ahead(5, 1);
            simulation = new GameObject("Warehouse").AddComponent<WarehouseSimulation>();
            simulation.RecordingPath = recording;
            simulation.AuthoredSnapshotPath = Sample.AuthoredFile;
            simulation.Run(Sample.Layout, brain, Sample.LayoutFile);

            while (simulation.SimulatedSeconds < 1.0) yield return new WaitForFixedUpdate();
            Object.Destroy(simulation.gameObject);
            yield return null;

            Assert.That(brain.Exchanges, Is.GreaterThanOrEqualTo(30));
            Assert.That(brain.Disposed, Is.True);
            var lines = File.ReadAllLines(recording).Select(JObject.Parse).ToList();
            var authored = AuthoredSnapshot.Load(Sample.AuthoredFile, Sample.LayoutFile);
            Assert.That((string)lines[0]["bundleFingerprint"], Is.EqualTo(authored.BundleFingerprint));
            Assert.That(lines[0]["controlledElementIds"].ToObject<string[]>(), Is.EquivalentTo(Sample.Layout.Robots.Select(robot => robot.Id)));
            var samples = lines.Skip(1).GroupBy(line => (double)line["t"]).ToList();
            Assert.That(samples.Select(sample => sample.Key).Take(3), Is.EqualTo(new[] { 0.0, 0.5, 1.0 }));
            foreach (var sample in samples)
            {
                Assert.That(sample.Select(line => (string)line["elementId"]), Is.EquivalentTo(authored.Prims.Keys));
            }

            var robotId = Sample.Layout.Robots.First().Id;
            var start = samples[0].Single(line => (string)line["elementId"] == robotId);
            var later = samples[2].Single(line => (string)line["elementId"] == robotId);
            var travelled = Mathf.Sqrt(Mathf.Pow((float)((double)later["x"] - (double)start["x"]), 2) + Mathf.Pow((float)((double)later["y"] - (double)start["y"]), 2));
            Assert.That(travelled, Is.EqualTo(1).Within(0.05), "one second at 1 m/s");
            var rackId = Sample.Layout.Elements.First(element => element.Group == "obstacles").Id;
            Assert.That(samples.Select(sample => (double)sample.Single(line => (string)line["elementId"] == rackId)["x"]).Distinct().Count(), Is.EqualTo(1),
                "elements the controller does not drive stay put");
        }

        [UnityTest]
        public IEnumerator RecordsTheStepsTheControllerFiredAtTheSimulatedTime()
        {
            BehaviourStep Step(long seq) => new BehaviourStep
            {
                Seq = seq, BehaviourId = "net", TransitionId = "net/t" + seq, From = "net/p" + seq, To = "net/p" + (seq + 1),
            };
            var brain = FixedTargetBrain.Ahead(5, 1);
            brain.Steps = (exchange, robot) => robot == 0
                ? (exchange >= 10 ? new[] { Step(1) } : new BehaviourStep[0])
                : (exchange >= 20 ? new[] { Step(1), Step(2) } : null);
            simulation = new GameObject("Warehouse").AddComponent<WarehouseSimulation>();
            simulation.RecordingPath = recording;
            simulation.AuthoredSnapshotPath = Sample.AuthoredFile;
            simulation.Run(Sample.Layout, brain, Sample.LayoutFile);

            while (simulation.SimulatedSeconds < 1.0) yield return new WaitForFixedUpdate();
            Object.Destroy(simulation.gameObject);
            yield return null;

            var robotIds = Sample.Layout.Robots.Select(robot => robot.Id).ToArray();
            var lines = File.ReadAllLines(recording).Skip(1).Select(JObject.Parse).ToList();
            var steps = lines.Where(line => (string)line["kind"] == "transition")
                .Select(line => ((double)line["t"], (string)line["robotId"], (string)line["transitionId"]));
            // The tenth exchange happens at step 9 of 1/30 s.
            Assert.That(steps, Is.EqualTo(new[]
            {
                (0.3, robotIds[0], "net/t1"), (0.633333, robotIds[1], "net/t1"), (0.633333, robotIds[1], "net/t2"),
            }));
            Assert.That(lines.Where(line => line["kind"] == null).Select(line => (double)line["t"]).Distinct().Take(3), Is.EqualTo(new[] { 0.0, 0.5, 1.0 }));
        }

        [UnityTest]
        public IEnumerator ShowsWhatTheControllerDecided()
        {
            var brain = new FixedTargetBrain(pose => new RobotCommand
            {
                TargetX = pose.X, TargetY = pose.Y, State = "charging", HasProduct = true, BatteryLevel = 42,
            });
            simulation = new GameObject("Warehouse").AddComponent<WarehouseSimulation>();
            simulation.Run(Sample.Layout, brain, Sample.LayoutFile);
            yield return new WaitForFixedUpdate();
            yield return new WaitForFixedUpdate();

            var status = simulation.Elements.Select(element => element.GetComponent<RobotStatusView>()).First(view => view != null);
            Assert.That(status.State, Is.EqualTo("charging"));
            Assert.That(status.HasProduct, Is.True);
            Assert.That(status.BatteryLevel, Is.EqualTo(42));
            Assert.That(status.transform.Find("Product").gameObject.activeSelf, Is.True);
        }
    }
}

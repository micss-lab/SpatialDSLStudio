using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

namespace SpatialDsl.Warehouse.Tests
{
    public sealed class RunRecorderTests
    {
        private string recording;

        [SetUp]
        public void ChooseFile() => recording = Path.Combine(Path.GetTempPath(), "unity-recorder-" + System.Guid.NewGuid() + ".jsonl");

        [TearDown]
        public void RemoveFile() => File.Delete(recording);

        [Test]
        public void FingerprintsABundleTheWayObservePyDoes()
        {
            var authored = AuthoredSnapshot.Load(Sample.AuthoredFile, Sample.LayoutFile);

            Assert.That(authored.BundleFiles.Properties().Count(), Is.EqualTo(5));
            Assert.That(RunRecorder.BundleFingerprint(authored.BundleFiles), Is.EqualTo(authored.BundleFingerprint));
        }

        [Test]
        public void RefusesASnapshotOfAnotherGeneration()
        {
            var otherLayout = Path.Combine(Path.GetTempPath(), "other-layout-" + System.Guid.NewGuid() + ".json");
            File.WriteAllText(otherLayout, File.ReadAllText(Sample.LayoutFile) + "\n");
            try
            {
                Assert.That(() => AuthoredSnapshot.Load(Sample.AuthoredFile, otherLayout),
                    Throws.TypeOf<InvalidDataException>().With.Message.Contains("different generations"));
            }
            finally
            {
                File.Delete(otherLayout);
            }
        }

        [Test]
        public void WritesTheObservationLogFormat()
        {
            var authored = AuthoredSnapshot.Load(Sample.AuthoredFile, Sample.LayoutFile);
            var robot = Sample.Layout.Robots.First();
            using (var recorder = new RunRecorder(recording, "unity", "warehouse_layout.json", new[] { robot.Id }, authored))
            {
                recorder.Sample(0, new[] { new ObservedPose { ElementId = robot.Id, X = 1.5, Y = -2, Z = 0, YawDeg = 90 } });
                recorder.Sample(0.1 + 0.2, new[] { new ObservedPose { ElementId = robot.Id, X = 1.6, Y = -2, Z = 0, YawDeg = 90 } });
            }

            var lines = File.ReadAllLines(recording).Select(JObject.Parse).ToList();
            Assert.That(lines, Has.Count.EqualTo(3));
            Assert.That((string)lines[0]["schema"], Is.EqualTo("spatialdsl.observations/1"));
            Assert.That((string)lines[0]["source"], Is.EqualTo("unity"));
            Assert.That((string)lines[0]["bundleFingerprint"], Is.EqualTo(authored.BundleFingerprint));
            Assert.That(lines[0]["controlledElementIds"].ToObject<string[]>(), Is.EqualTo(new[] { robot.Id }));
            Assert.That(lines[0]["units"].ToString(Newtonsoft.Json.Formatting.None), Is.EqualTo("{\"angle\":\"deg\",\"length\":\"m\"}"));
            Assert.That((string)lines[1]["prim"], Is.EqualTo(authored.Prims[robot.Id].prim));
            Assert.That((string)lines[1]["layer"], Is.EqualTo("warehouse_layout.usda"));
            Assert.That((double)lines[2]["t"], Is.EqualTo(0.3));
            Assert.That((double)lines[2]["x"], Is.EqualTo(1.6));
        }

        [Test]
        public void WritesATransitionRecordTheWayObservePyDoes()
        {
            using (var recorder = new RunRecorder(recording, "unity", "warehouse_layout.json", new[] { "robot-a" }))
            {
                recorder.Transition(0.1 + 0.2, "robot-a", "net", "net/t1", "net/p1", "net/p2");
            }

            // observe.py's ObservationRecorder.transition(0.1 + 0.2, ...) writes this line for the same step.
            var python = JObject.Parse("{\"behaviourId\": \"net\", \"from\": \"net/p1\", \"kind\": \"transition\", "
                + "\"robotId\": \"robot-a\", \"t\": 0.3, \"to\": \"net/p2\", \"transitionId\": \"net/t1\"}");
            Assert.That(File.ReadLines(recording).Skip(1).Single(), Is.EqualTo(python.ToString(Formatting.None)));
        }

        [Test]
        public void ReadsAStepsEntryOfTheController()
        {
            // warehouse_brain.py's step_window writes this entry for the robot's first step.
            var step = BehaviourStep.Parse("{\"behaviourId\":\"net\",\"from\":\"net/p1\",\"seq\":1,\"to\":\"net/p2\",\"transitionId\":\"net/t1\"}");

            Assert.That((step.Seq, step.BehaviourId, step.TransitionId, step.From, step.To), Is.EqualTo((1L, "net", "net/t1", "net/p1", "net/p2")));
        }

        [Test]
        public void WritesEachNewBrainStepOnceAndWarnsWhenTheWindowDroppedSome()
        {
            using (var recorder = new RunRecorder(recording, "unity", "warehouse_layout.json", new[] { "robot-a", "robot-b" }))
            {
                recorder.BrainSteps(0.5, "robot-a", new[] { Step(1) });
                recorder.BrainSteps(0.6, "robot-a", new[] { Step(1) });
                recorder.BrainSteps(1.0, "robot-a", new[] { Step(1), Step(2), Step(3) });
                recorder.BrainSteps(1.0, "robot-b", new[] { Step(1) });
                recorder.BrainSteps(1.1, "robot-b", null);
                LogAssert.NoUnexpectedReceived();
                LogAssert.Expect(LogType.Warning, new Regex(@"^\[unity\] 2 behaviour steps of robot robot-a are not in the recording"));
                recorder.BrainSteps(2.0, "robot-a", Enumerable.Range(6, 32).Select(seq => Step(seq)));
                Assert.That(recorder.Transitions, Is.EqualTo(4 + 32));
            }

            var steps = File.ReadLines(recording).Skip(1).Select(JObject.Parse).ToList();
            Assert.That(steps.Take(4).Select(step => ((double)step["t"], (string)step["robotId"], (string)step["transitionId"])), Is.EqualTo(new[]
            {
                (0.5, "robot-a", "net/t1"), (1.0, "robot-a", "net/t2"), (1.0, "robot-a", "net/t3"), (1.0, "robot-b", "net/t1"),
            }));
            Assert.That(steps.Skip(4).Select(step => (string)step["transitionId"]), Is.EqualTo(Enumerable.Range(6, 32).Select(seq => "net/t" + seq)));
        }

        [Test]
        public void FingerprintsTheLayoutAloneWithoutASnapshot()
        {
            var files = new Dictionary<string, string> { ["warehouse_layout.json"] = RunRecorder.FileSha256(Sample.LayoutFile) };
            using (new RunRecorder(recording, "unity", "warehouse_layout.json", new string[0], bundleFiles: files)) { }

            var header = JObject.Parse(File.ReadLines(recording).First());
            Assert.That((string)header["bundleFiles"]["warehouse_layout.json"], Is.EqualTo(files["warehouse_layout.json"]));
            Assert.That((string)header["bundleFingerprint"], Is.EqualTo(RunRecorder.BundleFingerprint((JObject)header["bundleFiles"])));
        }

        private static BehaviourStep Step(long seq) => new BehaviourStep
        {
            Seq = seq, BehaviourId = "net", TransitionId = "net/t" + seq, From = "net/p" + seq, To = "net/p" + (seq + 1),
        };
    }
}

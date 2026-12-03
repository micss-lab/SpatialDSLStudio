using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using NUnit.Framework;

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
            File.WriteAllText(otherLayout, File.ReadAllText(Sample.LayoutFile).Replace("\"units\": \"mm\"", "\"units\":\"mm\""));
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
        public void FingerprintsTheLayoutAloneWithoutASnapshot()
        {
            var files = new Dictionary<string, string> { ["warehouse_layout.json"] = RunRecorder.FileSha256(Sample.LayoutFile) };
            using (new RunRecorder(recording, "unity", "warehouse_layout.json", new string[0], bundleFiles: files)) { }

            var header = JObject.Parse(File.ReadLines(recording).First());
            Assert.That((string)header["bundleFiles"]["warehouse_layout.json"], Is.EqualTo(files["warehouse_layout.json"]));
            Assert.That((string)header["bundleFingerprint"], Is.EqualTo(RunRecorder.BundleFingerprint((JObject)header["bundleFiles"])));
        }
    }
}

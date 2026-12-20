using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>Where a model element is, as one run recording sample: metres and degrees in the model's Z-up frame.</summary>
    public struct ObservedPose
    {
        public string ElementId;
        public double X;
        public double Y;
        public double Z;
        public double YawDeg;
    }

    /// <summary>
    /// The generated bundle the layout came from, read from the authored snapshot
    /// that `observe.py snapshot` takes of it. It gives the recording the bundle
    /// fingerprint the twin loop checks, and the prim and layer of every element.
    /// </summary>
    public sealed class AuthoredSnapshot
    {
        public string BundleFingerprint;
        public JObject BundleFiles;
        public string FileName;
        public readonly Dictionary<string, (string prim, string layer)> Prims = new Dictionary<string, (string, string)>();

        public static AuthoredSnapshot Load(string snapshotPath, string layoutPath)
        {
            var lines = File.ReadLines(snapshotPath).Where(line => line.Trim().Length > 0).Select(JObject.Parse).ToList();
            var header = lines.FirstOrDefault();
            if ((string)header?["schema"] != RunRecorder.Schema)
            {
                throw new InvalidDataException(snapshotPath + " is not a " + RunRecorder.Schema + " snapshot");
            }
            var snapshot = new AuthoredSnapshot
            {
                BundleFingerprint = (string)header["bundleFingerprint"],
                BundleFiles = header["bundleFiles"] as JObject ?? new JObject(),
                FileName = Path.GetFileName(snapshotPath),
            };
            if (snapshot.BundleFiles.Properties().All(file => (string)file.Value != RunRecorder.FileSha256(layoutPath)))
            {
                throw new InvalidDataException("The layout and the authored snapshot come from different generations; take the snapshot "
                    + "with `observe.py snapshot --layout` from the same bundle.");
            }
            foreach (var record in lines.Skip(1))
            {
                snapshot.Prims[(string)record["elementId"]] = ((string)record["prim"], (string)record["layer"]);
            }
            return snapshot;
        }
    }

    /// <summary>
    /// Writes a run recording in the format of warehouse_sim/observe.py, so the
    /// twin loop and Studio's AR replay read Unity runs like stand-in and Isaac Sim runs.
    /// </summary>
    public sealed class RunRecorder : IDisposable
    {
        public const string Schema = "spatialdsl.observations/1";

        private readonly StreamWriter writer;
        private readonly AuthoredSnapshot authored;
        private readonly Dictionary<string, long> lastSeq = new Dictionary<string, long>();

        public int Samples { get; private set; }
        public int Transitions { get; private set; }
        public string Path { get; }

        public RunRecorder(string path, string source, string scene, IEnumerable<string> controlledElementIds,
            AuthoredSnapshot authored = null, IDictionary<string, string> bundleFiles = null)
        {
            Path = path;
            this.authored = authored;
            writer = new StreamWriter(path, false, new System.Text.UTF8Encoding(false)) { NewLine = "\n" };
            var files = authored?.BundleFiles ?? JObject.FromObject(bundleFiles ?? new Dictionary<string, string>());
            Write(new JObject
            {
                ["bundleFiles"] = files,
                ["bundleFingerprint"] = authored?.BundleFingerprint ?? BundleFingerprint(files),
                ["controlledElementIds"] = new JArray(controlledElementIds.OrderBy(id => id, StringComparer.Ordinal)),
                ["frame"] = "world, right-handed, Z up",
                ["scene"] = authored?.FileName ?? scene,
                ["schema"] = Schema,
                ["source"] = source,
                ["units"] = new JObject { ["angle"] = "deg", ["length"] = "m" },
            });
        }

        public void Sample(double t, IEnumerable<ObservedPose> poses)
        {
            foreach (var pose in poses.OrderBy(pose => pose.ElementId, StringComparer.Ordinal))
            {
                var record = new JObject { ["elementId"] = pose.ElementId };
                if (authored != null && authored.Prims.TryGetValue(pose.ElementId, out var prim))
                {
                    record["layer"] = prim.layer;
                    record["prim"] = prim.prim;
                }
                record["t"] = Math.Round(t, 6);
                record["x"] = pose.X;
                record["y"] = pose.Y;
                record["yaw"] = pose.YawDeg;
                record["z"] = pose.Z;
                Write(record);
            }
            Samples += 1;
        }

        /// <summary>One behaviour step: the robot's token moves from the place <paramref name="source"/> to <paramref name="target"/>.</summary>
        public void Transition(double t, string robotId, string behaviourId, string transitionId, string source, string target)
        {
            Write(new JObject
            {
                ["behaviourId"] = behaviourId,
                ["from"] = source,
                ["kind"] = "transition",
                ["robotId"] = robotId,
                ["t"] = Math.Round(t, 6),
                ["to"] = target,
                ["transitionId"] = transitionId,
            });
            Transitions += 1;
        }

        /// <summary>
        /// Writes each step of a robot's Steps window that the recording does not have yet: a step is new
        /// if its Seq is above the last one written for the robot. If the first new step does not follow
        /// that one, the window dropped steps before the simulator read it, and one warning says so.
        /// </summary>
        public void BrainSteps(double t, string robotId, IEnumerable<BehaviourStep> window)
        {
            lastSeq.TryGetValue(robotId, out var last);
            var steps = (window ?? Enumerable.Empty<BehaviourStep>()).Where(step => step.Seq > last).ToList();
            if (steps.Count > 0 && steps[0].Seq > last + 1)
            {
                Debug.LogWarning($"[unity] {steps[0].Seq - last - 1} behaviour steps of robot {robotId} are not in the recording, "
                    + "because the simulator fell behind the controller");
            }
            foreach (var step in steps)
            {
                Transition(t, robotId, step.BehaviourId, step.TransitionId, step.From, step.To);
                lastSeq[robotId] = step.Seq;
            }
        }

        public void Dispose() => writer.Dispose();

        private void Write(JObject record) => writer.WriteLine(record.ToString(Formatting.None));

        public static string FileSha256(string path)
        {
            using var sha = SHA256.Create();
            using var stream = File.OpenRead(path);
            return Hex(sha.ComputeHash(stream));
        }

        /// <summary>The fingerprint observe.py's bundle_record gives the same files: SHA-256 of their sorted JSON map.</summary>
        public static string BundleFingerprint(JObject files)
        {
            var sorted = files.Properties().OrderBy(file => file.Name, StringComparer.Ordinal)
                .Select(file => JsonConvert.ToString(file.Name) + ": " + JsonConvert.ToString((string)file.Value));
            var json = "{" + string.Join(", ", sorted) + "}";
            using var sha = SHA256.Create();
            return Hex(sha.ComputeHash(new System.Text.UTF8Encoding(false).GetBytes(json)));
        }

        private static string Hex(byte[] bytes) => string.Concat(bytes.Select(b => b.ToString("x2", CultureInfo.InvariantCulture)));
    }
}

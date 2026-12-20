using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>
    /// Runs the warehouse: builds it from warehouse_layout.json, lets
    /// warehouse_brain.py drive the robots over OPC UA, and records the run in
    /// the run recording format the twin loop and Studio's AR replay read, with
    /// the behaviour steps the controller fired.
    ///
    /// Settings come from the Inspector, or, in a built player, from the same
    /// arguments the Isaac Sim bridge takes: -layout, -endpoint, -control-mode,
    /// -authored, -observe-out, -observe-hz and -max-seconds.
    /// </summary>
    public sealed class WarehouseSimulation : MonoBehaviour
    {
        public const double StepSeconds = 1.0 / 30.0;

        public WarehouseKit Kit;
        public FollowCamera Viewer;
        [Tooltip("warehouse_layout.json from Code Generation; a relative path is read from StreamingAssets")]
        public string LayoutPath = "warehouse_layout.json";
        public string Endpoint = "opc.tcp://127.0.0.1:4840/warehouse/mas";
        public ControlMode ControlMode = ControlMode.Kinematic;
        [Tooltip("Optional: the `observe.py snapshot` of the same generated bundle, which the twin loop needs to check the recording")]
        public string AuthoredSnapshotPath = "";
        [Tooltip("Where to write the run recording; leave empty for none")]
        public string RecordingPath = "";
        public double RecordingHz = 2.0;
        [Tooltip("Stop after this many simulated seconds; 0 runs until stopped")]
        public double MaxSeconds;

        private readonly List<(RobotBody body, RobotStatusView status, string id)> robots = new List<(RobotBody, RobotStatusView, string)>();
        private List<SceneElement> elements;
        private IBrainLink brain;
        private RunRecorder recorder;
        private int samplingSteps;
        private int step;

        public IReadOnlyList<SceneElement> Elements => elements;
        public double SimulatedSeconds => step * StepSeconds;

        private void Awake()
        {
            ApplyCommandLine(Environment.GetCommandLineArgs());
            Time.fixedDeltaTime = (float)StepSeconds;
        }

        private void Start()
        {
            if (elements != null) return;
            try
            {
                var layoutFile = Resolve(LayoutPath);
                var layout = WarehouseLayout.Load(layoutFile);
                Run(layout, OpcUaBrainLink.Connect(Endpoint, layout.Robots.Count()), layoutFile);
            }
            catch (Exception error)
            {
                Debug.LogError("[unity] could not start the simulation: " + error.Message);
                Debug.LogException(error);
                Stop(1);
            }
        }

        /// <summary>Builds the warehouse and starts exchanging with the controller; tests call it with a stand-in controller.</summary>
        public void Run(WarehouseLayout layout, IBrainLink link, string layoutFile)
        {
            if (Kit == null) Kit = Resources.Load<WarehouseKit>("WarehouseKit");
            elements = WarehouseBuilder.Build(layout, Kit, transform);
            foreach (var (element, placed) in layout.Elements.Zip(elements, (element, placed) => (element, placed)).Where(pair => pair.element.IsRobot))
            {
                var body = placed.GetComponent<RobotBody>();
                body.Configure(ControlMode, element);
                var status = placed.GetComponent<RobotStatusView>();
                status.Initialise(element.Name, element.BatteryCapacity);
                robots.Add((body, status, element.Id));
            }
            if (Viewer != null)
            {
                var bounds = new Bounds(transform.position, Vector3.zero);
                elements.ForEach(element => bounds.Encapsulate(element.transform.position));
                Viewer.Frame(robots.Select(robot => robot.body.transform), bounds);
            }
            brain = link;
            if (!string.IsNullOrEmpty(RecordingPath))
            {
                if (layout.Elements.Any(element => string.IsNullOrEmpty(element.Id)))
                {
                    throw new InvalidDataException("Layout records carry no element id; regenerate warehouse_layout.json.");
                }
                var authored = string.IsNullOrEmpty(AuthoredSnapshotPath) ? null : AuthoredSnapshot.Load(Resolve(AuthoredSnapshotPath), layoutFile);
                recorder = new RunRecorder(RecordingPath, "unity", Path.GetFileName(layoutFile),
                    layout.Robots.Select(robot => robot.Id), authored,
                    new Dictionary<string, string> { [Path.GetFileName(layoutFile)] = RunRecorder.FileSha256(layoutFile) });
                samplingSteps = Math.Max(1, (int)Math.Round(1.0 / (RecordingHz * StepSeconds)));
                recorder.Sample(0, elements.Select(element => element.Observe()));
            }
            Debug.Log($"[unity] {elements.Count} elements, {robots.Count} robots, control mode {ControlMode}");
        }

        private void FixedUpdate()
        {
            if (brain == null) return;
            RobotCommand[] commands;
            try
            {
                commands = brain.Exchange(robots.Select(robot => robot.body.Pose).ToArray());
            }
            catch (Exception error)
            {
                Debug.LogError("[unity] lost the warehouse controller: " + error.Message);
                Stop(1);
                return;
            }
            for (var index = 0; index < robots.Count; index++)
            {
                robots[index].body.Drive(commands[index], (float)StepSeconds);
                robots[index].status.Show(commands[index]);
                recorder?.BrainSteps(SimulatedSeconds, robots[index].id, commands[index].Steps);
            }
            step += 1;
            if (recorder != null && step % samplingSteps == 0)
            {
                recorder.Sample(SimulatedSeconds, elements.Select(element => element.Observe()));
            }
            if (MaxSeconds > 0 && SimulatedSeconds >= MaxSeconds - 1e-9) Stop();
        }

        private void OnDestroy() => Close();

        private void Stop(int exitCode = 0)
        {
            Close();
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit(exitCode);
#endif
        }

        private void Close()
        {
            if (recorder != null)
            {
                Debug.Log($"[unity] wrote {recorder.Samples} samples and {recorder.Transitions} behaviour steps to {recorder.Path}");
                recorder.Dispose();
                recorder = null;
            }
            brain?.Dispose();
            brain = null;
        }

        private static string Resolve(string path) =>
            Path.IsPathRooted(path) || File.Exists(path) ? Path.GetFullPath(path) : Path.Combine(Application.streamingAssetsPath, path);

        private void ApplyCommandLine(string[] args)
        {
            for (var index = 0; index < args.Length - 1; index++)
            {
                var value = args[index + 1];
                switch (args[index])
                {
                    case "-layout": LayoutPath = value; break;
                    case "-endpoint": Endpoint = value; break;
                    case "-control-mode": ControlMode = (ControlMode)Enum.Parse(typeof(ControlMode), value, true); break;
                    case "-authored": AuthoredSnapshotPath = value; break;
                    case "-observe-out": RecordingPath = value; break;
                    case "-observe-hz": RecordingHz = double.Parse(value, System.Globalization.CultureInfo.InvariantCulture); break;
                    case "-max-seconds": MaxSeconds = double.Parse(value, System.Globalization.CultureInfo.InvariantCulture); break;
                }
            }
        }
    }
}

using System;
using System.IO;
using System.Linq;
using UnityEngine;

namespace SpatialDsl.Warehouse.Tests
{
    /// <summary>The Smart Warehouse starter model's layout and the authored snapshot of the same generated bundle.</summary>
    public static class Sample
    {
        public static string LayoutFile => Path.Combine(Application.streamingAssetsPath, "warehouse_layout.json");
        public static string AuthoredFile => Path.Combine(Application.streamingAssetsPath, "authored.jsonl");
        public static WarehouseLayout Layout => WarehouseLayout.Load(LayoutFile);
        public static WarehouseKit Kit => Resources.Load<WarehouseKit>("WarehouseKit");
    }

    /// <summary>A controller that sends every robot to a fixed point, at a fixed speed.</summary>
    public sealed class FixedTargetBrain : IBrainLink
    {
        private readonly Func<RobotPose, RobotCommand> decide;
        public int Exchanges;
        public bool Disposed;
        /// <summary>Optional: each robot's Steps window, from the exchange number (1 for the first) and the robot's index.</summary>
        public Func<int, int, BehaviourStep[]> Steps;

        public FixedTargetBrain(Func<RobotPose, RobotCommand> decide)
        {
            this.decide = decide;
        }

        public static FixedTargetBrain Ahead(double metres, double speed) => new FixedTargetBrain(pose => new RobotCommand
        {
            TargetX = pose.X + metres * Math.Cos(pose.HeadingDeg * Math.PI / 180),
            TargetY = pose.Y + metres * Math.Sin(pose.HeadingDeg * Math.PI / 180),
            Speed = speed,
            State = "to_pickup",
            BatteryLevel = 50,
        });

        public RobotCommand[] Exchange(RobotPose[] poses)
        {
            Exchanges += 1;
            return poses.Select((pose, robot) =>
            {
                var command = decide(pose);
                command.Steps = Steps?.Invoke(Exchanges, robot);
                return command;
            }).ToArray();
        }

        public void Dispose() => Disposed = true;
    }
}

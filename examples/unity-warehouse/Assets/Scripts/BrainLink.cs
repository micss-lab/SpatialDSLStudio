using System;
using System.Linq;
using SpatialDsl.OpcUaClient;

namespace SpatialDsl.Warehouse
{
    /// <summary>A robot's pose as the simulator reports it: metres and degrees in the model's Z-up frame.</summary>
    public struct RobotPose
    {
        public double X;
        public double Y;
        public double HeadingDeg;

        public RobotPose(double x, double y, double headingDeg)
        {
            X = x;
            Y = y;
            HeadingDeg = headingDeg;
        }
    }

    /// <summary>What the controller decided for one robot.</summary>
    public struct RobotCommand
    {
        public double TargetX;
        public double TargetY;
        public double Speed;
        public string State;
        public bool HasProduct;
        public double BatteryLevel;
    }

    /// <summary>The state-out / command-in exchange with the warehouse controller.</summary>
    public interface IBrainLink : IDisposable
    {
        /// <summary>Reports every robot's pose and returns the controller's latest command for each, in layout order.</summary>
        RobotCommand[] Exchange(RobotPose[] poses);
    }

    /// <summary>The exchange with warehouse_brain.py over OPC UA, through the OPC Foundation's .NET client (OpcUaClient/).</summary>
    public sealed class OpcUaBrainLink : IBrainLink
    {
        private readonly WarehouseBrainClient client;
        private readonly double[] locations;
        private readonly double[] targets;
        private readonly string[] states;
        private readonly bool[] products;
        private readonly double[] batteries;

        private OpcUaBrainLink(WarehouseBrainClient client)
        {
            this.client = client;
            locations = new double[client.RobotCount * 3];
            targets = new double[client.RobotCount * 3];
            states = new string[client.RobotCount];
            products = new bool[client.RobotCount];
            batteries = new double[client.RobotCount];
        }

        public static OpcUaBrainLink Connect(string endpointUrl, int robotCount, int timeoutMs = 10000) =>
            new OpcUaBrainLink(WarehouseBrainClient.Connect(endpointUrl, robotCount, timeoutMs));

        public RobotCommand[] Exchange(RobotPose[] poses)
        {
            for (var robot = 0; robot < poses.Length; robot++)
            {
                locations[robot * 3] = poses[robot].X;
                locations[robot * 3 + 1] = poses[robot].Y;
                locations[robot * 3 + 2] = poses[robot].HeadingDeg;
            }
            client.Exchange(locations, targets, states, products, batteries);
            return poses.Select((_, robot) => new RobotCommand
            {
                TargetX = targets[robot * 3],
                TargetY = targets[robot * 3 + 1],
                Speed = targets[robot * 3 + 2],
                State = states[robot],
                HasProduct = products[robot],
                BatteryLevel = batteries[robot],
            }).ToArray();
        }

        public void Dispose() => client.Dispose();
    }
}

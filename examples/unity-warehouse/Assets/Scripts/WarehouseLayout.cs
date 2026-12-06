using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace SpatialDsl.Warehouse
{
    /// <summary>One element of warehouse_layout.json, in metres and degrees in the model's Z-up frame.</summary>
    public sealed class LayoutElement
    {
        public string Id;
        public string Name;
        /// <summary>The layout group: robots, obstacles, pickups, dropoffs, chargers, walkways or drones.</summary>
        public string Group;
        /// <summary>The 3D model file the element is drawn with, relative to examples/omniverse-assets; empty for robots.</summary>
        public string Asset;
        public double X;
        public double Y;
        /// <summary>Base elevation: the bottom of the element.</summary>
        public double Z;
        public double YawDeg;
        public double Length;
        public double Width;
        public double Height;
        public double BatteryCapacity;
        /// <summary>The robot's mass from the model, in kilograms.</summary>
        public double MassKg = RobotDrive.MassKg;
        /// <summary>The robot's wheel radius from the model, in metres.</summary>
        public double WheelRadius = RobotDrive.WheelRadius;
        /// <summary>The distance between the robot's wheel centres from the model, in metres.</summary>
        public double WheelSeparation = RobotDrive.WheelSeparation;

        public bool IsRobot => Group == WarehouseLayout.RobotGroup;

        /// <summary>Whether the element's 3D model is a one-metre box stretched to its size; robots and drones keep their own size.</summary>
        public bool Stretched => !IsRobot && Group != "drones";

        /// <summary>
        /// Height of the element's reference point, where the generated USD layer puts its prim:
        /// the centre of a stretched box, the base of a robot or drone.
        /// </summary>
        public double ReferenceZ => Stretched ? Z + Height / 2 : Z;
    }

    /// <summary>
    /// The "Generate Warehouse Layout" code generation output, read the way
    /// warehouse_sim/layout.py reads it: millimetres become metres.
    /// </summary>
    public sealed class WarehouseLayout
    {
        public const string RobotGroup = "robots";
        public static readonly string[] Groups = { RobotGroup, "obstacles", "pickups", "dropoffs", "chargers", "walkways", "drones" };

        public readonly List<LayoutElement> Elements;

        private WarehouseLayout(List<LayoutElement> elements)
        {
            Elements = elements;
        }

        /// <summary>The robots, in the order the controller numbers them Robot1..RobotN.</summary>
        public IEnumerable<LayoutElement> Robots => Elements.Where(element => element.IsRobot);

        public static WarehouseLayout Load(string path) => Parse(File.ReadAllText(path));

        public static WarehouseLayout Parse(string json)
        {
            var root = JObject.Parse(json);
            var scale = (string)root["units"] == "m" ? 1.0 : 0.001;
            var elements = new List<LayoutElement>();
            foreach (var group in Groups)
            {
                foreach (var record in root[group] as JArray ?? new JArray())
                {
                    double Number(string key) => record[key]?.Type is JTokenType.Float or JTokenType.Integer ? (double)record[key] : 0.0;
                    double Positive(string key, double fallback) => Number(key) > 0 ? Number(key) : fallback;
                    elements.Add(new LayoutElement
                    {
                        Id = (string)record["id"],
                        Name = (string)record["name"],
                        Group = group,
                        Asset = (string)record["asset"] ?? "",
                        X = Number("x") * scale,
                        Y = Number("y") * scale,
                        Z = Number("z") * scale,
                        YawDeg = Number("yaw"),
                        Length = Number("length") * scale,
                        Width = Number("width") * scale,
                        Height = Number("height") * scale,
                        BatteryCapacity = Number("batteryLevel") > 0 ? Number("batteryLevel") : 100.0,
                        MassKg = Positive("massKg", RobotDrive.MassKg),
                        WheelRadius = Positive("wheelRadiusM", RobotDrive.WheelRadius),
                        WheelSeparation = Positive("wheelSeparationM", RobotDrive.WheelSeparation),
                    });
                }
            }
            if (!elements.Any())
            {
                throw new InvalidDataException("The layout holds no elements; generate it with the \"Generate Warehouse Layout\" template");
            }
            return new WarehouseLayout(elements);
        }
    }
}

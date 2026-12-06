using System;

namespace SpatialDsl.Warehouse
{
    /// <summary>How a robot follows the controller's target: kinematically, as a rigid body, or on driven wheels.</summary>
    public enum ControlMode
    {
        Kinematic,
        Dynamic,
        Articulation,
    }

    /// <summary>A body velocity in the model's frame: metres per second along X and Y, degrees per second about Z.</summary>
    public struct DriveVelocity
    {
        public double Vx;
        public double Vy;
        public double Linear;
        public double AngularDegPerS;
    }

    /// <summary>
    /// The control law of the Isaac Sim bridge (run_warehouse_sim.py), so every
    /// simulator turns the controller's Target into motion the same way.
    /// </summary>
    public static class RobotDrive
    {
        public const double MaxSpeed = 1.4;
        public const double TurnGain = 3.0;
        public const double MaxTurnDegPerS = 120.0;
        // Fallbacks for layouts generated before the model carried a robot's
        // MassKg, WheelRadiusMm and WheelSeparationMm (see LayoutElement).
        public const double WheelRadius = 0.057;
        public const double WheelSeparation = 0.324;
        public const double MassKg = 3.1;

        public static double WrapDegrees(double degrees) => ((degrees + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;

        public static DriveVelocity Velocity(RobotPose pose, RobotCommand command)
        {
            var dx = command.TargetX - pose.X;
            var dy = command.TargetY - pose.Y;
            var distance = Math.Sqrt(dx * dx + dy * dy);
            var speed = Math.Min(Math.Max(command.Speed, 0.0), MaxSpeed);
            var targetHeading = distance > 1e-6 ? Math.Atan2(dy, dx) * 180.0 / Math.PI : pose.HeadingDeg;
            var turn = WrapDegrees(targetHeading - pose.HeadingDeg) * TurnGain;
            return new DriveVelocity
            {
                Vx = distance > 1e-6 ? dx / distance * speed : 0.0,
                Vy = distance > 1e-6 ? dy / distance * speed : 0.0,
                Linear = speed,
                AngularDegPerS = Math.Max(-MaxTurnDegPerS, Math.Min(MaxTurnDegPerS, turn)),
            };
        }

        /// <summary>The kinematic mode: move straight toward the target, at most speed × dt, facing the direction of travel.</summary>
        public static RobotPose KinematicStep(RobotPose pose, RobotCommand command, double dt)
        {
            var dx = command.TargetX - pose.X;
            var dy = command.TargetY - pose.Y;
            var distance = Math.Sqrt(dx * dx + dy * dy);
            if (distance <= 1e-6) return pose;
            var step = Math.Min(distance, Math.Min(Math.Max(command.Speed, 0.0), MaxSpeed) * dt);
            return new RobotPose(pose.X + dx / distance * step, pose.Y + dy / distance * step, Math.Atan2(dy, dx) * 180.0 / Math.PI);
        }

        /// <summary>Left and right wheel rates in radians per second for a differential drive.</summary>
        public static (double left, double right) WheelSpeeds(
            double linear, double angularDegPerS, double wheelRadius = WheelRadius, double wheelSeparation = WheelSeparation)
        {
            var angular = angularDegPerS * Math.PI / 180.0;
            return ((linear - angular * wheelSeparation / 2.0) / wheelRadius, (linear + angular * wheelSeparation / 2.0) / wheelRadius);
        }
    }
}

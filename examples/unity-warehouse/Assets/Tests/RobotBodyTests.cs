using System.Collections;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;

namespace SpatialDsl.Warehouse.Tests
{
    public sealed class RobotBodyTests
    {
        private GameObject floor;
        private GameObject robot;

        [SetUp]
        public void PlaceFloor()
        {
            floor = GameObject.CreatePrimitive(PrimitiveType.Cube);
            floor.transform.position = new Vector3(0f, -0.05f, 0f);
            floor.transform.localScale = new Vector3(40f, 0.1f, 40f);
            Time.fixedDeltaTime = (float)WarehouseSimulation.StepSeconds;
        }

        [TearDown]
        public void Clear()
        {
            Object.Destroy(robot);
            Object.Destroy(floor);
        }

        private RobotBody Spawn(ControlMode mode, double headingDeg)
        {
            robot = Object.Instantiate(Sample.Kit.Robot, Vector3.zero, ModelAxes.HeadingToUnity(headingDeg));
            var body = robot.GetComponent<RobotBody>();
            body.Configure(mode);
            return body;
        }

        private static IEnumerator DriveFor(RobotBody body, RobotCommand command, double seconds)
        {
            for (var step = 0; step < seconds / WarehouseSimulation.StepSeconds; step++)
            {
                body.Drive(command, (float)WarehouseSimulation.StepSeconds);
                yield return new WaitForFixedUpdate();
            }
        }

        [Test]
        public void StepsKinematicallyLikeTheStandIn()
        {
            var pose = RobotDrive.KinematicStep(new RobotPose(0, 0, 0), new RobotCommand { TargetX = 0, TargetY = 3, Speed = 9 }, 0.1);

            Assert.That(pose.X, Is.EqualTo(0).Within(1e-12));
            Assert.That(pose.Y, Is.EqualTo(0.14).Within(1e-12), "capped at 1.4 m/s");
            Assert.That(pose.HeadingDeg, Is.EqualTo(90).Within(1e-9));
            var (left, right) = RobotDrive.WheelSpeeds(1.0, 90);
            Assert.That(right, Is.GreaterThan(left), "a left turn spins the right wheel faster");
        }

        [UnityTest]
        public IEnumerator KinematicRobotGoesStraightToItsTarget()
        {
            var body = Spawn(ControlMode.Kinematic, 0);
            yield return DriveFor(body, new RobotCommand { TargetX = 0, TargetY = 10, Speed = 1 }, 2);

            Assert.That(body.Pose.Y, Is.EqualTo(2).Within(0.05));
            Assert.That(body.Pose.X, Is.EqualTo(0).Within(1e-4));
            Assert.That(body.Pose.HeadingDeg, Is.EqualTo(90).Within(1e-3));
            Assert.That(robot.transform.position.z, Is.EqualTo((float)body.Pose.Y).Within(1e-4), "the model's Y is Unity's Z");
        }

        [UnityTest]
        public IEnumerator RigidBodyRobotTurnsAndDrivesTowardItsTarget()
        {
            var body = Spawn(ControlMode.Dynamic, 0);
            yield return DriveFor(body, new RobotCommand { TargetX = 0, TargetY = 10, Speed = 1 }, 2);

            Assert.That(body.Pose.Y, Is.EqualTo(2).Within(0.2));
            Assert.That(body.Pose.HeadingDeg, Is.EqualTo(90).Within(5), "turned left toward the target");
            Assert.That(robot.transform.position.y, Is.EqualTo(0).Within(0.005), "resting on its wheels, not its chassis");
        }

        [UnityTest]
        public IEnumerator WheeledRobotRollsForwardAndTurnsLeft()
        {
            var body = Spawn(ControlMode.Articulation, 0);
            yield return DriveFor(body, new RobotCommand { TargetX = 10, TargetY = 0, Speed = 0.5 }, 2);
            Assert.That(body.Pose.X, Is.EqualTo(1).Within(0.3), "rolled forward along the model's X");
            Assert.That(robot.transform.position.y, Is.EqualTo(0).Within(0.005), "resting on its wheels");
            Assert.That(System.Math.Abs(body.Pose.Y), Is.LessThan(0.2));

            var start = body.Pose;
            yield return DriveFor(body, new RobotCommand { TargetX = start.X, TargetY = start.Y + 10, Speed = 0.3 }, 2);
            Assert.That(RobotDrive.WrapDegrees(body.Pose.HeadingDeg - start.HeadingDeg), Is.GreaterThan(30), "turned left");
        }
    }
}

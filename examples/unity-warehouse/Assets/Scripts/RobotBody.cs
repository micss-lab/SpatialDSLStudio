using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>
    /// Moves one robot on the controller's commands in one of the Isaac Sim
    /// bridge's three ways: setting its pose, setting a rigid body's velocity,
    /// or driving two wheels of an articulated body.
    /// </summary>
    public sealed class RobotBody : MonoBehaviour
    {
        // The collision geometry of examples/omniverse-assets/nvidia-f1tenth-amr (layers/collision.usda).
        private static readonly Vector3 ChassisCentre = ModelAxes.ToUnity(0, 0, 0.12);
        private static readonly Vector3 ChassisSize = ModelAxes.ToUnity(0.49, 0.25, 0.15);
        private const float WheelHeight = 0.058f;
        private const float CasterOffset = 0.174f;

        private ControlMode mode;
        private Rigidbody body;
        private ArticulationBody leftWheel;
        private ArticulationBody rightWheel;
        private RobotPose pose;
        private double massKg = RobotDrive.MassKg;
        private double wheelRadius = RobotDrive.WheelRadius;
        private double wheelSeparation = RobotDrive.WheelSeparation;

        public ControlMode Mode => mode;

        /// <summary>Sets the control mode, and the mass and wheel geometry the model gives the robot.</summary>
        public void Configure(ControlMode controlMode, LayoutElement element = null)
        {
            mode = controlMode;
            if (element != null)
            {
                massKg = element.MassKg;
                wheelRadius = element.WheelRadius;
                wheelSeparation = element.WheelSeparation;
            }
            pose = new RobotPose(transform.position.x, transform.position.z, ModelAxes.HeadingOf(transform));
            var chassisCollider = gameObject.AddComponent<BoxCollider>();
            chassisCollider.center = ChassisCentre;
            chassisCollider.size = ChassisSize;
            if (mode != ControlMode.Kinematic) AddCasters();
            if (mode == ControlMode.Articulation)
            {
                BuildArticulation();
                return;
            }
            body = gameObject.AddComponent<Rigidbody>();
            body.mass = (float)massKg;
            body.isKinematic = mode == ControlMode.Kinematic;
            body.constraints = RigidbodyConstraints.FreezeRotationX | RigidbodyConstraints.FreezeRotationZ;
            // The commanded velocity stands for rolling wheels, so the body glides rather than drags on the floor.
            chassisCollider.sharedMaterial = Frictionless();
        }

        /// <summary>Where the robot is now, as the controller sees it.</summary>
        public RobotPose Pose
        {
            get
            {
                if (mode == ControlMode.Kinematic) return pose;
                return new RobotPose(transform.position.x, transform.position.z, ModelAxes.HeadingOf(transform));
            }
        }

        public void Drive(RobotCommand command, float dt)
        {
            switch (mode)
            {
                case ControlMode.Kinematic:
                    pose = RobotDrive.KinematicStep(pose, command, dt);
                    transform.SetPositionAndRotation(
                        ModelAxes.ToUnity(pose.X, pose.Y, transform.position.y), ModelAxes.HeadingToUnity(pose.HeadingDeg));
                    break;
                case ControlMode.Dynamic:
                    var velocity = RobotDrive.Velocity(Pose, command);
                    body.linearVelocity = new Vector3((float)velocity.Vx, body.linearVelocity.y, (float)velocity.Vy);
                    body.angularVelocity = new Vector3(0f, (float)(-velocity.AngularDegPerS * Mathf.Deg2Rad), 0f);
                    break;
                case ControlMode.Articulation:
                    var drive = RobotDrive.Velocity(Pose, command);
                    var (left, right) = RobotDrive.WheelSpeeds(drive.Linear, drive.AngularDegPerS, wheelRadius, wheelSeparation);
                    leftWheel.SetDriveTargetVelocity(ArticulationDriveAxis.X, (float)(left * Mathf.Rad2Deg));
                    rightWheel.SetDriveTargetVelocity(ArticulationDriveAxis.X, (float)(right * Mathf.Rad2Deg));
                    break;
            }
        }

        private void BuildArticulation()
        {
            var chassis = gameObject.AddComponent<ArticulationBody>();
            chassis.mass = (float)massKg;
            leftWheel = AddWheel("LeftWheel", wheelSeparation / 2);
            rightWheel = AddWheel("RightWheel", -wheelSeparation / 2);
        }

        /// <summary>The front and rear wheel proxies of the robot's collision model, as frictionless supports.</summary>
        private void AddCasters()
        {
            var slippery = Frictionless();
            foreach (var offset in new[] { CasterOffset, -CasterOffset })
            {
                var caster = gameObject.AddComponent<SphereCollider>();
                caster.center = ModelAxes.ToUnity(offset, 0, WheelHeight);
                caster.radius = (float)wheelRadius;
                caster.sharedMaterial = slippery;
            }
        }

        private static PhysicsMaterial Frictionless() => new PhysicsMaterial("Frictionless")
        {
            dynamicFriction = 0f,
            staticFriction = 0f,
            frictionCombine = PhysicsMaterialCombine.Minimum,
        };

        private ArticulationBody AddWheel(string wheelName, double lateral)
        {
            var wheel = new GameObject(wheelName);
            wheel.transform.SetParent(transform, false);
            wheel.transform.localPosition = ModelAxes.ToUnity(0, lateral, WheelHeight);
            var collider = wheel.AddComponent<SphereCollider>();
            collider.radius = (float)wheelRadius;
            var joint = wheel.AddComponent<ArticulationBody>();
            joint.jointType = ArticulationJointType.RevoluteJoint;
            joint.mass = 0.2f;
            // The joint turns about its anchor's X axis; pointing it along Unity's -Z (the model's
            // +Y, the axle) makes a positive wheel rate roll the robot forward, as in the USD asset.
            joint.anchorRotation = Quaternion.Euler(0f, 90f, 0f);
            joint.twistLock = ArticulationDofLock.FreeMotion;
            var drive = joint.xDrive;
            drive.stiffness = 0f;
            drive.damping = 50f;
            drive.forceLimit = 20f;
            joint.xDrive = drive;
            return joint;
        }
    }
}

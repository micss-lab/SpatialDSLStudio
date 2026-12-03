using System.Collections.Generic;
using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>Shows the whole warehouse, or follows one robot; the C key steps through the robots and back to the overview.</summary>
    [RequireComponent(typeof(Camera))]
    public sealed class FollowCamera : MonoBehaviour
    {
        public Vector3 FollowOffset = new Vector3(-3f, 2.5f, 0f);
        public float Smoothing = 4f;

        private readonly List<Transform> robots = new List<Transform>();
        private Vector3 overviewPosition;
        private Quaternion overviewRotation;
        private int following = -1;

        public void Frame(IEnumerable<Transform> robotTransforms, Bounds warehouse)
        {
            robots.Clear();
            robots.AddRange(robotTransforms);
            var span = Mathf.Max(warehouse.size.x, warehouse.size.z);
            overviewPosition = warehouse.center + new Vector3(-0.15f * span, 0.75f * span, -0.55f * span);
            overviewRotation = Quaternion.LookRotation(warehouse.center - overviewPosition);
            transform.SetPositionAndRotation(overviewPosition, overviewRotation);
        }

        public void Follow(int robot) => following = robot >= 0 && robot < robots.Count ? robot : -1;

        private void Update()
        {
            if (Input.GetKeyDown(KeyCode.C)) Follow(following + 1);
        }

        private void LateUpdate()
        {
            var blend = 1f - Mathf.Exp(-Smoothing * Time.deltaTime);
            if (following < 0)
            {
                transform.SetPositionAndRotation(
                    Vector3.Lerp(transform.position, overviewPosition, blend), Quaternion.Slerp(transform.rotation, overviewRotation, blend));
                return;
            }
            var robot = robots[following];
            var position = robot.position + robot.rotation * FollowOffset;
            transform.position = Vector3.Lerp(transform.position, position, blend);
            transform.rotation = Quaternion.Slerp(transform.rotation, Quaternion.LookRotation(robot.position + Vector3.up * 0.3f - transform.position), blend);
        }
    }
}

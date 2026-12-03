using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>
    /// The model is right-handed with Z up; Unity is left-handed with Y up.
    /// Swapping Y and Z converts between them, and a heading counter-clockwise
    /// about the model's Z axis is clockwise about Unity's Y axis.
    /// </summary>
    public static class ModelAxes
    {
        public static Vector3 ToUnity(double x, double y, double z) => new Vector3((float)x, (float)z, (float)y);

        public static Quaternion HeadingToUnity(double headingDeg) => Quaternion.Euler(0f, (float)-headingDeg, 0f);

        public static (double x, double y, double z) ToModel(Vector3 position) => (position.x, position.z, position.y);

        /// <summary>The model heading of a transform: the direction of its local X axis, the model's forward axis.</summary>
        public static double HeadingOf(Transform transform)
        {
            var forward = transform.right;
            return System.Math.Atan2(forward.z, forward.x) * 180.0 / System.Math.PI;
        }
    }
}

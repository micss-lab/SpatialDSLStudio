using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>Ties a placed object to the model element it was built from.</summary>
    public sealed class SceneElement : MonoBehaviour
    {
        public string ElementId;
        public string ElementName;

        /// <summary>The element's pose as the run recording gives it: its reference point and heading in the model's frame.</summary>
        public ObservedPose Observe()
        {
            var (x, y, z) = ModelAxes.ToModel(transform.position);
            return new ObservedPose { ElementId = ElementId, X = x, Y = y, Z = z, YawDeg = ModelAxes.HeadingOf(transform) };
        }
    }
}

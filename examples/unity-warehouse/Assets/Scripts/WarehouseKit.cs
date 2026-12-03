using System;
using System.Linq;
using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>The ready-made objects the layout is built from: one per 3D model file of examples/omniverse-assets.</summary>
    [CreateAssetMenu(menuName = "SpatialDSL/Warehouse kit")]
    public sealed class WarehouseKit : ScriptableObject
    {
        [Serializable]
        public struct Entry
        {
            [Tooltip("The layout's asset path, such as warehouse-kit/storage_rack.usda")]
            public string Asset;
            [Tooltip("A one-metre object, stretched to the element's length, width and height; drones keep their own size")]
            public GameObject Prefab;
        }

        public GameObject Robot;
        public Entry[] Props = Array.Empty<Entry>();

        public GameObject PrefabFor(LayoutElement element)
        {
            if (element.IsRobot) return Robot;
            var entry = Props.FirstOrDefault(prop => prop.Asset == element.Asset);
            if (entry.Prefab == null)
            {
                throw new InvalidOperationException("The warehouse kit has no object for " + element.Name + " (" + element.Asset + ")");
            }
            return entry.Prefab;
        }
    }
}

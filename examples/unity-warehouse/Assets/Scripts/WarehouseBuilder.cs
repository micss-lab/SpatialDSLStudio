using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>Places every layout element with its ready-made object, and a floor under them.</summary>
    public static class WarehouseBuilder
    {
        private const float FloorMargin = 3f;
        private const float FloorThickness = 0.1f;

        public static List<SceneElement> Build(WarehouseLayout layout, WarehouseKit kit, Transform parent)
        {
            var placed = layout.Elements.Select(element =>
            {
                var instance = Object.Instantiate(kit.PrefabFor(element), parent);
                instance.name = element.Name;
                instance.transform.SetPositionAndRotation(
                    ModelAxes.ToUnity(element.X, element.Y, element.ReferenceZ), ModelAxes.HeadingToUnity(element.YawDeg));
                if (element.Stretched)
                {
                    instance.transform.localScale = new Vector3((float)element.Length, (float)element.Height, (float)element.Width);
                }
                var sceneElement = instance.GetComponent<SceneElement>() ?? instance.AddComponent<SceneElement>();
                sceneElement.ElementId = element.Id;
                sceneElement.ElementName = element.Name;
                return sceneElement;
            }).ToList();
            AddFloor(layout, parent);
            return placed;
        }

        private static void AddFloor(WarehouseLayout layout, Transform parent)
        {
            var minX = layout.Elements.Min(element => element.X - element.Length / 2) - FloorMargin;
            var maxX = layout.Elements.Max(element => element.X + element.Length / 2) + FloorMargin;
            var minY = layout.Elements.Min(element => element.Y - element.Width / 2) - FloorMargin;
            var maxY = layout.Elements.Max(element => element.Y + element.Width / 2) + FloorMargin;
            var floor = GameObject.CreatePrimitive(PrimitiveType.Cube);
            floor.name = "Floor";
            floor.transform.SetParent(parent, false);
            floor.transform.position = ModelAxes.ToUnity((minX + maxX) / 2, (minY + maxY) / 2, -FloorThickness / 2);
            floor.transform.localScale = new Vector3((float)(maxX - minX), FloorThickness, (float)(maxY - minY));
            floor.GetComponent<Renderer>().material.color = new Color(0.20f, 0.22f, 0.24f);
        }
    }
}

using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace SpatialDsl.Warehouse.Editor
{
    /// <summary>
    /// Builds the ready-made objects, the warehouse kit and the scene from the
    /// .glb models in Assets/Models, and builds the macOS player. Run from the
    /// SpatialDSL menu, or in batch mode with -executeMethod.
    /// </summary>
    public static class WarehouseProjectBuilder
    {
        private const string PrefabFolder = "Assets/Prefabs";
        private const string ScenePath = "Assets/Scenes/Warehouse.unity";
        private const string KitPath = "Assets/Resources/WarehouseKit.asset";
        private const string MaterialPath = "Assets/Settings/Status.mat";
        public const string PlayerPath = "Builds/WarehouseSimulation.app";

        private static readonly (string asset, string model)[] Props =
        {
            ("warehouse-kit/charging_station.usda", "charging_station"),
            ("warehouse-kit/conveyor.usda", "conveyor"),
            ("warehouse-kit/dock.usda", "dock"),
            ("warehouse-kit/inspection_drone.usda", "inspection_drone"),
            ("warehouse-kit/output_location.usda", "output_location"),
            ("warehouse-kit/pathway_area.usda", "pathway_area"),
            ("warehouse-kit/storage_rack.usda", "storage_rack"),
        };

        [MenuItem("SpatialDSL/Rebuild kit and scene")]
        public static void Rebuild()
        {
            Directory.CreateDirectory(PrefabFolder);
            Directory.CreateDirectory(Path.GetDirectoryName(KitPath));
            Directory.CreateDirectory(Path.GetDirectoryName(ScenePath));
            var material = AssetDatabase.LoadAssetAtPath<Material>(MaterialPath);
            if (material == null)
            {
                material = new Material(Shader.Find("Standard"));
                AssetDatabase.CreateAsset(material, MaterialPath);
            }

            var kit = AssetDatabase.LoadAssetAtPath<WarehouseKit>(KitPath);
            if (kit == null)
            {
                kit = ScriptableObject.CreateInstance<WarehouseKit>();
                AssetDatabase.CreateAsset(kit, KitPath);
            }
            kit.Robot = SavePrefab("Robot", "f1tenth_amr", root =>
            {
                root.AddComponent<RobotBody>();
                root.AddComponent<RobotStatusView>().Material = material;
            });
            kit.Props = Props.Select(prop => new WarehouseKit.Entry
            {
                Asset = prop.asset,
                Prefab = SavePrefab(string.Concat(prop.model.Split('_').Select(word => char.ToUpperInvariant(word[0]) + word.Substring(1))), prop.model, root =>
                {
                    // As in the generated physics layer: walkways are floor markings, everything else collides.
                    if (prop.model == "pathway_area") return;
                    var collider = root.AddComponent<BoxCollider>();
                    if (prop.model != "inspection_drone") return;
                    var bounds = root.GetComponentsInChildren<Renderer>().Select(renderer => renderer.bounds)
                        .Aggregate((all, next) => { all.Encapsulate(next); return all; });
                    collider.center = bounds.center;
                    collider.size = bounds.size;
                }),
            }).ToArray();
            EditorUtility.SetDirty(kit);
            AssetDatabase.SaveAssets();

            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var sun = new GameObject("Sun").AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.shadows = LightShadows.Soft;
            sun.transform.rotation = Quaternion.Euler(55f, -35f, 0f);
            var camera = new GameObject("Main Camera", typeof(Camera), typeof(FollowCamera)) { tag = "MainCamera" };
            camera.GetComponent<Camera>().farClipPlane = 500f;
            var simulation = new GameObject("Warehouse").AddComponent<WarehouseSimulation>();
            simulation.Kit = kit;
            simulation.Viewer = camera.GetComponent<FollowCamera>();
            EditorSceneManager.SaveScene(scene, ScenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
            AssetDatabase.SaveAssets();
        }

        [MenuItem("SpatialDSL/Build macOS player")]
        public static void BuildPlayer()
        {
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = PlayerPath,
                target = BuildTarget.StandaloneOSX,
                options = BuildOptions.None,
            });
            if (report.summary.result != UnityEditor.Build.Reporting.BuildResult.Succeeded)
            {
                throw new System.Exception("The player build failed: " + report.summary.result);
            }
        }

        /// <summary>A prefab whose root carries the element, with the .glb model as a child.</summary>
        private static GameObject SavePrefab(string prefabName, string model, System.Action<GameObject> configure)
        {
            var root = new GameObject(prefabName);
            root.AddComponent<SceneElement>();
            var source = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Models/" + model + ".glb");
            var look = (GameObject)PrefabUtility.InstantiatePrefab(source, root.transform);
            // glTFast mirrors glTF's X axis into Unity; half a turn about Y puts the model's +X forward on Unity's +X.
            look.transform.localRotation = Quaternion.Euler(0f, 180f, 0f) * look.transform.localRotation;
            configure(root);
            var prefab = PrefabUtility.SaveAsPrefabAsset(root, PrefabFolder + "/" + prefabName + ".prefab");
            Object.DestroyImmediate(root);
            return prefab;
        }
    }
}

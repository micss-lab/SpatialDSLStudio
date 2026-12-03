using UnityEngine;

namespace SpatialDsl.Warehouse
{
    /// <summary>Shows what the controller decided for a robot: a product box while it carries one, and a battery bar that turns blue while charging.</summary>
    public sealed class RobotStatusView : MonoBehaviour
    {
        private const float BarWidth = 0.6f;
        private static readonly Color ProductColour = new Color(0.85f, 0.62f, 0.35f);
        private static readonly Color ChargingColour = new Color(0.25f, 0.55f, 0.95f);

        [Tooltip("An opaque material the product box and battery bar are tinted from")]
        public Material Material;

        private double capacity = 100;
        private GameObject product;
        private Transform barPivot;
        private Renderer barFill;
        private TextMesh label;

        public string State { get; private set; } = "idle";
        public bool HasProduct { get; private set; }
        public double BatteryLevel { get; private set; }

        public void Initialise(string robotName, double batteryCapacity)
        {
            capacity = batteryCapacity;
            BatteryLevel = batteryCapacity;
            product = Block("Product", new Vector3(0f, 0.36f, 0f), new Vector3(0.22f, 0.18f, 0.22f), ProductColour);
            product.SetActive(false);

            var bar = new GameObject("Battery").transform;
            bar.SetParent(transform, false);
            bar.localPosition = new Vector3(0f, 0.75f, 0f);
            Block("Background", Vector3.zero, new Vector3(BarWidth, 0.08f, 0.02f), new Color(0.1f, 0.1f, 0.1f)).transform.SetParent(bar, false);
            barPivot = new GameObject("Level").transform;
            barPivot.SetParent(bar, false);
            barPivot.localPosition = new Vector3(-BarWidth / 2, 0f, -0.012f);
            var fill = Block("Fill", new Vector3(0.5f, 0f, 0f), new Vector3(1f, 0.06f, 0.02f), Color.green);
            fill.transform.SetParent(barPivot, false);
            barFill = fill.GetComponent<Renderer>();

            label = new GameObject("Label").AddComponent<TextMesh>();
            label.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            label.GetComponent<MeshRenderer>().sharedMaterial = label.font.material;
            label.transform.SetParent(bar, false);
            label.transform.localPosition = new Vector3(0f, 0.18f, 0f);
            label.anchor = TextAnchor.MiddleCenter;
            label.characterSize = 0.008f;
            label.fontSize = 48;
            label.text = robotName;
            Show(new RobotCommand { State = State, BatteryLevel = BatteryLevel });
        }

        public void Show(RobotCommand command)
        {
            State = command.State ?? State;
            HasProduct = command.HasProduct;
            BatteryLevel = command.BatteryLevel;
            product.SetActive(HasProduct);
            var level = Mathf.Clamp01((float)(BatteryLevel / capacity));
            barPivot.localScale = new Vector3(level * BarWidth, 1f, 1f);
            barFill.material.color = State == "charging" ? ChargingColour : Color.Lerp(Color.red, Color.green, level);
        }

        private void LateUpdate()
        {
            var camera = Camera.main;
            if (camera != null && barPivot != null)
            {
                barPivot.parent.rotation = Quaternion.LookRotation(barPivot.parent.position - camera.transform.position);
            }
        }

        private GameObject Block(string blockName, Vector3 position, Vector3 size, Color colour)
        {
            var block = new GameObject(blockName, typeof(MeshFilter), typeof(MeshRenderer));
            block.GetComponent<MeshFilter>().sharedMesh = Resources.GetBuiltinResource<Mesh>("Cube.fbx");
            block.GetComponent<Renderer>().sharedMaterial = Material;
            block.transform.SetParent(transform, false);
            block.transform.localPosition = position;
            block.transform.localScale = size;
            block.GetComponent<Renderer>().material.color = colour;
            return block;
        }
    }
}

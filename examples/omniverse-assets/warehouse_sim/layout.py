"""Load a code-generated warehouse layout and normalise it to metres.

The layout JSON is produced by the "Generate Warehouse Layout" code generation
template from a Smart Warehouse model. Both the brain service and the Isaac Sim
bridge read the same file so they share one source of truth.
"""

import json
import math
import os


def default_layout_path():
    """The layout of the download that holds this folder, or else the sample beside this file."""
    here = os.path.dirname(os.path.abspath(__file__))
    generated = os.path.join(os.path.dirname(os.path.dirname(here)), "warehouse_layout.json")
    return generated if os.path.exists(generated) else os.path.join(here, "warehouse_layout.json")


def load_layout(path):
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)

    scale = 0.001 if data.get("units", "mm") == "mm" else 1.0
    size_keys = ("x", "y", "z", "length", "width", "height")

    def conv(rec):
        out = dict(rec)
        for key in size_keys:
            if key in out and isinstance(out[key], (int, float)):
                out[key] = out[key] * scale
        return out

    return {
        "robots": [conv(r) for r in data.get("robots", [])],
        "obstacles": [conv(o) for o in data.get("obstacles", [])],
        "pickups": [conv(p) for p in data.get("pickups", [])],
        "dropoffs": [conv(d) for d in data.get("dropoffs", [])],
        "chargers": [conv(c) for c in data.get("chargers", [])],
        "walkways": [conv(w) for w in data.get("walkways", [])],
        "noGoAreas": [conv(area) for area in data.get("noGoAreas", [])],
        "drones": [conv(d) for d in data.get("drones", [])],
        "behaviours": data.get("behaviours", []),
        "controllers": data.get("controllers", []),
        "tasks": data.get("tasks", []),
    }


def scene_bounds(layout, margin=5.0, include_drones=True):
    pts = []
    groups = ("robots", "obstacles", "pickups", "dropoffs", "chargers")
    if include_drones:
        groups += ("drones",)
    for group in groups:
        pts += [(rec["x"], rec["y"]) for rec in layout.get(group, [])]
    for walkway in layout.get("walkways", []):
        reach = math.hypot(walkway["length"], walkway["width"]) / 2.0
        pts += [(walkway["x"] - reach, walkway["y"] - reach), (walkway["x"] + reach, walkway["y"] + reach)]
    if not pts:
        return (-10.0, -10.0, 10.0, 10.0)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (min(xs) - margin, min(ys) - margin, max(xs) + margin, max(ys) + margin)

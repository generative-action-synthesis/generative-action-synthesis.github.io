"""Export a self-contained MuJoCo scene and the rollout controls for the live, in-browser mug demo.

Reads GAS_sim_assets (scenes/scene_physics.xml, data/rollouts3.pkl) and writes, into the target directory:
  scene.xml      scene_physics.xml with explicit inertials, visual-only geoms removed, and every colliding mesh
                 inlined as its convex-hull vertices (MuJoCo collides meshes as convex hulls, so contacts and
                 dynamics are unchanged); no external files
  controls.bin   float32 arrays: right-arm targets, glove pose and smoothed residual, one row per 2 ms step
  controls.json  how to drive it (the gen_data2.roll procedure): addresses, open hand, left-arm hold, weld window

Usage:
  uv run --no-project --with mujoco --with numpy --with scipy --with trimesh \
    python tools/build-mug-sim.py GAS_sim_assets assets/mug-sim
"""
import argparse
import json
import pickle
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco
import numpy as np
import trimesh
from scipy.spatial import ConvexHull

WELD = {"on": 0.9, "off": 2.75}           # gen_data2.roll: the hold weld steadies the approach only
CTRL = {"armR": [0, 7], "armL": [7, 14], "hand": [14, 34]}


class NumpyOnlyUnpickler(pickle.Unpickler):
    """rollouts3.pkl holds only numpy arrays, dicts, lists and tuples; refuse anything else."""
    ALLOWED = {("numpy._core.multiarray", "_reconstruct"), ("numpy.core.multiarray", "_reconstruct"),
               ("numpy", "ndarray"), ("numpy", "dtype")}

    def find_class(self, module, name):
        if (module, name) not in self.ALLOWED:
            raise pickle.UnpicklingError(f"refusing to load {module}.{name}")
        return super().find_class(module, name)


def fmt(values):
    return " ".join(f"{v:.7g}" for v in values)


def colliding(geom):
    return geom.get("contype", "1") != "0" or geom.get("conaffinity", "1") != "0"


def build_scene(source):
    original = mujoco.MjModel.from_xml_path(str(source))
    tree = ET.parse(source)
    root = tree.getroot()

    # Explicit inertials everywhere, so dropping or replacing geometry cannot change the dynamics.
    for body in root.iter("body"):
        b = original.body(body.get("name")).id
        if body.find("inertial") is None and original.body_mass[b] > 0:
            inertial = ET.Element("inertial", pos=fmt(original.body_ipos[b]), quat=fmt(original.body_iquat[b]),
                                  mass=f"{original.body_mass[b]:.7g}", diaginertia=fmt(original.body_inertia[b]))
            body.insert(0, inertial)

    # Visual-only geoms (no contact) are drawn by the page from its own meshes; the physics does not need them.
    for parent in root.iter():
        for geom in list(parent.findall("geom")):
            if not colliding(geom):
                parent.remove(geom)

    used = {geom.get("mesh") for geom in root.iter("geom") if geom.get("mesh")}
    asset = root.find("asset")
    for mesh in list(asset.findall("mesh")):
        if mesh.get("name") not in used:
            asset.remove(mesh)
            continue
        vertices = np.asarray(trimesh.load(source.parent / mesh.get("file"), force="mesh", process=False).vertices)
        hull = vertices[ConvexHull(vertices).vertices]
        for key in ("file", "content_type"):
            mesh.attrib.pop(key, None)
        mesh.set("vertex", fmt(hull.reshape(-1)))
    for texture in list(asset.findall("texture")):
        if texture.get("file"):
            asset.remove(texture)
    return ET.tostring(root, encoding="unicode")


def build(assets, target, rollouts_path=None):
    target.mkdir(parents=True, exist_ok=True)
    xml = build_scene(assets / "scenes/scene_physics.xml")
    (target / "scene.xml").write_text(xml)
    model = mujoco.MjModel.from_xml_string(xml)   # must compile on its own, exactly as the browser loads it

    with open(rollouts_path or assets / "data/rollouts3.pkl", "rb") as handle:
        rollouts = NumpyOnlyUnpickler(handle).load()
    ts, plan, arm_left = rollouts["plan"]
    dt, duration = float(rollouts["DT"]), float(rollouts["T"])
    steps = int(round(duration / dt))
    arm = np.stack([np.interp(np.arange(steps) * dt, ts, plan[:, k]) for k in range(7)], 1)
    glove, residual = rollouts["Lg"], rollouts["res_s"]   # gas = glove + residual (residual already x 0.9)

    blob, arrays = bytearray(), {}
    for key, value in (("armR", arm), ("glove", glove), ("residual", residual)):
        arrays[key] = {"offset": len(blob), "shape": list(value.shape)}
        blob.extend(np.ascontiguousarray(value, "<f4").tobytes())
    joints = lambda first, last: [int(model.jnt_qposadr[model.actuator_trnid[a, 0]]) for a in range(first, last)]
    meta = {
        "mujoco": mujoco.__version__, "dt": dt, "steps": steps, "duration": duration,
        "weld": {"id": int(model.equality("hold").id), **WELD},
        "ctrl": CTRL, "qpos": {key: joints(*span) for key, span in CTRL.items()},
        "openHand": [float(v) for v in rollouts["teleop"]["C"][0]],
        "armLHold": [float(v) for v in arm_left],
        "arrays": arrays,
        "note": "hand command = glove + scale * residual; scale 0 = glove state as action, 1 = synthesized (GAS) rollout",
    }
    (target / "controls.bin").write_bytes(blob)
    (target / "controls.json").write_text(json.dumps(meta, separators=(",", ":")))
    print(f"scene.xml {len(xml) / 1e3:.0f} KB ({model.ngeom} geoms, {model.nmesh} meshes), controls {len(blob) / 1e3:.0f} KB")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("assets", type=Path, help="GAS_sim_assets folder")
    parser.add_argument("target", type=Path, help="output folder, e.g. assets/mug-sim")
    parser.add_argument("--rollouts", type=Path, help="rollout pickle (default <assets>/data/rollouts3.pkl)")
    arguments = parser.parse_args()
    build(arguments.assets, arguments.target, arguments.rollouts)

"""Export the GAS mug-grasp rollouts (MuJoCo) into the website's interactive demo data.

Reads GAS_sim_assets (scene_physics.xml + data/rollouts3.pkl) and writes, into the target directory:
  mug-demo.json  metadata, timeline, per-frame mug lift / contact counts / overlay strength
  mug-demo.bin   decimated meshes, per-frame body poses, command-overlay poses, contact points

Usage:
  uv run --no-project --with mujoco --with numpy --with fast-simplification \
    python tools/build-mug-demo.py GAS_sim_assets assets
"""
import argparse
import json
import pickle
import re
from pathlib import Path

import fast_simplification
import mujoco
import numpy as np

FPS = 30                     # rollouts are stored at 60 Hz; the page interpolates between 30 Hz frames
MAX_CONTACTS = 8
OVERLAY_FULL = 0.10          # rad of command-minus-state at which the overlay reaches full strength
HAND_CTRL = slice(14, 34)    # right-hand position actuators (README: arm R 0-6, arm L 7-13, hand R 14-33)
ARM_BODIES = ["Base_Mount", "Base_R"] + [f"Link{i}_R" for i in range(1, 8)] + ["right_wrist_connector"]
# Robot meshes ship at full official detail; only the 86k-triangle mug scan is thinned. Positions are int16.
FACE_BUDGET = {"mug": 30000}
SCENE_MATERIAL = {"armwhite": "arm", "metal": "metal", "dark": "dark", "hand": "hand"}
# The release video's two-panel camera (azimuth 293, elevation -12), moved closer for the page's 4:3 views.
CAMERA = {"target": [0.40, -0.20, 0.14], "distance": 0.6, "azimuth": 293.0, "elevation": -12.0, "fovy": 45.0}


class NumpyOnlyUnpickler(pickle.Unpickler):
    """rollouts3.pkl holds only numpy arrays, dicts and lists; refuse anything else."""
    ALLOWED = {("numpy._core.multiarray", "_reconstruct"), ("numpy.core.multiarray", "_reconstruct"),
               ("numpy", "ndarray"), ("numpy", "dtype")}

    def find_class(self, module, name):
        if (module, name) not in self.ALLOWED:
            raise pickle.UnpicklingError(f"refusing to load {module}.{name}")
        return super().find_class(module, name)


def weld(verts, faces, decimals=7):
    """Merge vertices that share a position. The mug scan is split along its texture seams into 133 patches;
    decimating those patches separately pulls their borders apart into visible cracks."""
    unique, inverse = np.unique(np.round(verts, decimals), axis=0, return_inverse=True)
    faces = inverse.reshape(-1)[faces]
    keep = (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 2] != faces[:, 0])
    return unique, faces[keep]


def body_name(m, b):
    return mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_BODY, b)


def xyzw(wxyz):
    w, x, y, z = wxyz
    return [float(x), float(y), float(z), float(w)]


class Bin:
    """Little-endian binary blob with 4-byte aligned chunks; offsets go into the JSON."""

    def __init__(self):
        self.data = bytearray()

    def add(self, array, dtype):
        offset = len(self.data)
        self.data.extend(np.ascontiguousarray(array, dtype=dtype).tobytes())
        self.data.extend(b"\0" * (-len(self.data) % 4))
        return offset


def load_model(scene, arm_meshes=None):
    """Compile the scene, optionally swapping the right arm's meshes for the official full-detail STLs."""
    spec = mujoco.MjSpec.from_file(str(scene))
    if arm_meshes:
        official = {p.name.lower(): p.resolve() for p in Path(arm_meshes).iterdir() if p.suffix.lower() == ".stl"}
        swapped = 0
        for mesh in spec.meshes:
            name = Path(mesh.file).name.lower()
            if "/arms/marvin/right/" in mesh.file.replace("\\", "/") and name in official:
                mesh.file = str(official[name])
                swapped += 1
        assert swapped == 8, f"expected the 8 right-arm meshes, swapped {swapped}"
    return spec.compile()


def build(assets, target, arm_meshes=None, rollouts_path=None):
    m = load_model(assets / "scenes/scene_physics.xml", arm_meshes)
    rollouts_path = rollouts_path or assets / "data/rollouts3.pkl"
    with open(rollouts_path, "rb") as handle:
        rollouts = NumpyOnlyUnpickler(handle).load()
    mug = m.body("mug").id
    hand_bodies = [b for b in range(m.nbody) if body_name(m, b).startswith("right_hand_")]
    export = [m.body(n).id for n in ARM_BODIES] + hand_bodies + [mug]
    scene_material = {}
    for g in range(m.ngeom):
        if m.geom_matid[g] >= 0:
            name = mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_MATERIAL, m.geom_matid[g])
            scene_material.setdefault(int(m.geom_bodyid[g]), SCENE_MATERIAL.get(name, "arm"))
    material = lambda b: ("mug" if b == mug else "pad" if body_name(m, b).endswith("_link4")
                          else "hand" if b in hand_bodies else scene_material.get(b, "arm"))

    blob, meshes, geoms, mesh_index = Bin(), [], [], {}
    for g in range(m.ngeom):
        b = m.geom_bodyid[g]
        visual = m.geom_type[g] == mujoco.mjtGeom.mjGEOM_MESH and m.geom_group[g] in (0, 2)
        if b not in export or not visual:
            continue
        mid = int(m.geom_dataid[g])
        if mid not in mesh_index:
            va, vn, fa, fn = m.mesh_vertadr[mid], m.mesh_vertnum[mid], m.mesh_faceadr[mid], m.mesh_facenum[mid]
            verts, faces = weld(m.mesh_vert[va:va + vn].astype(np.float64), m.mesh_face[fa:fa + fn])
            budget = FACE_BUDGET.get(material(b))
            if budget and len(faces) > budget:
                verts, faces = fast_simplification.simplify(verts, faces, target_count=budget)
            assert len(verts) < 65536
            # Quantize to int16 over the mesh's bounding box: v = min + (q + 32768) * scale (sub-micron error here).
            low, extent = verts.min(0), np.maximum(verts.max(0) - verts.min(0), 1e-9)
            quantized = np.round((verts - low) / extent * 65535) - 32768
            mesh_index[mid] = len(meshes)
            meshes.append({"offset": blob.add(quantized, "<i2"), "vertices": len(verts), "indices": int(faces.size),
                           "min": [float(v) for v in low], "scale": [float(v) for v in extent / 65535],
                           "sourceFaces": int(fn)})
            blob.add(faces.reshape(-1), "<u2")
        geoms.append({"body": export.index(b), "mesh": mesh_index[mid],
                      "pos": [float(v) for v in m.geom_pos[g]], "quat": xyzw(m.geom_quat[g])})

    # Command overlay: hand joints driven by actuators 14-33, grouped per finger.
    hand_joints = [int(m.actuator_trnid[a, 0]) for a in range(m.nu)[HAND_CTRL]]
    hand_qadr = np.array([m.jnt_qposadr[j] for j in hand_joints])
    finger_of_joint = [int(re.match(r"right_hand_finger(\d)_joint", mujoco.mj_id2name(m, mujoco.mjtObj.mjOBJ_JOINT, j)).group(1)) - 1
                       for j in hand_joints]
    ghost_bodies = [b for b in hand_bodies if re.match(r"right_hand_finger\d_link", body_name(m, b))]
    ghost_finger = [int(re.match(r"right_hand_finger(\d)", body_name(m, b)).group(1)) - 1 for b in ghost_bodies]

    d, ghost_d, force = mujoco.MjData(m), mujoco.MjData(m), np.zeros(6)
    frame_ids = range(0, len(rollouts["gas"]["frames"]), 60 // FPS)
    out = {"rollouts": {}, "contacts": {"max": MAX_CONTACTS}, "contactCount": {}, "mugLift": {}}
    for name in ("copy", "gas"):
        frames = rollouts[name]["frames"]
        poses, ghosts, points, counts, lift, overlay = [], [], [], [], [], []
        base_z = None
        for i in frame_ids:
            fr = frames[i]
            d.qpos[:], d.qvel[:], d.ctrl[:] = fr["qpos"], fr["qvel"], fr["ctrl"]
            mujoco.mj_forward(m, d)
            poses.append([np.r_[d.xpos[b], xyzw(d.xquat[b])] for b in export])
            base_z = d.xpos[mug][2] if base_z is None else base_z
            lift.append(round(float(d.xpos[mug][2] - base_z), 4))
            found = []
            for c in range(d.ncon):
                con = d.contact[c]
                b1, b2 = m.geom_bodyid[con.geom1], m.geom_bodyid[con.geom2]
                other = b2 if b1 == mug else b1 if b2 == mug else None
                if other is None or other not in hand_bodies:
                    continue
                mujoco.mj_contactForce(m, d, c, force)
                found.append((abs(force[0]), np.array(con.pos)))
            kept = []
            for f, p in sorted(found, key=lambda item: -item[0]):   # merge points within 5 mm
                if all(np.linalg.norm(p - q) > 0.005 for q in kept) and len(kept) < MAX_CONTACTS:
                    kept.append(p)
            counts.append(len(kept))
            points.append(kept + [np.full(3, np.nan)] * (MAX_CONTACTS - len(kept)))
            if name == "gas":
                command = fr["ctrl"][HAND_CTRL]
                ghost_d.qpos[:] = fr["qpos"]
                ghost_d.qpos[hand_qadr] = command
                mujoco.mj_kinematics(m, ghost_d)
                ghosts.append([np.r_[ghost_d.xpos[b], xyzw(ghost_d.xquat[b])] for b in ghost_bodies])
                lead = np.abs(command - fr["qpos"][hand_qadr])
                overlay.append([round(float(min(1.0, max((lead[k] for k in range(20) if finger_of_joint[k] == f),
                                                           default=0) / OVERLAY_FULL)), 3) for f in range(5)])
        out["rollouts"][name] = {"poses": blob.add(np.array(poses), "<f4")}
        if name == "gas":
            out["rollouts"][name]["ghost"] = blob.add(np.array(ghosts), "<f4")
            out["ghostAlpha"] = overlay
        out["contacts"][name] = blob.add(np.array(points), "<f4")
        out["contactCount"][name] = counts
        out["mugLift"][name] = lift

    meta = {
        "source": f"GAS_sim_assets {Path(rollouts_path).name} (copy = glove state as action, gas = glove state + smoothed "
                  "teleop residual x 0.9; illustrative, not the learned model's output)",
        "duration": float(rollouts["T"]), "fps": FPS, "frameCount": len(frame_ids),
        "phases": {"close": [float(v) for v in rollouts["T_CLOSE"]], "lift": [float(v) for v in rollouts["T_LIFT"]]},
        "camera": CAMERA,
        "bodies": [{"name": body_name(m, b), "material": material(b)} for b in export],
        "meshes": meshes, "geoms": geoms,
        "ghostBodies": [{"body": export.index(b), "finger": f} for b, f in zip(ghost_bodies, ghost_finger)],
        "mugBody": export.index(mug),
        **out,
    }
    target.mkdir(parents=True, exist_ok=True)
    (target / "mug-demo.json").write_text(json.dumps(meta, separators=(",", ":")))
    (target / "mug-demo.bin").write_bytes(blob.data)
    print(f"Exported {len(export)} bodies, {len(meshes)} meshes, {meta['frameCount']} frames, {len(blob.data) / 1e6:.2f} MB.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("assets", type=Path, help="GAS_sim_assets folder")
    parser.add_argument("target", type=Path, help="output folder, e.g. assets")
    parser.add_argument("--rollouts", type=Path, help="rollout pickle (default <assets>/data/rollouts3.pkl); "
                        "the site uses rollouts_touch.pkl from tools/build-glove-rollouts.py")
    parser.add_argument("--arm-meshes", type=Path, help="official Tianji right-arm STL folder (replaces the decimated copies)")
    arguments = parser.parse_args()
    build(arguments.assets, arguments.target, arguments.arm_meshes, arguments.rollouts)

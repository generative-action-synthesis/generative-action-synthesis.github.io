"""Regenerate the GAS mug rollouts with the glove pose touching the mug instead of hovering 3 mm off it.

GAS_sim_assets/code/gen_data2.py builds the glove pose by backing each finger of the teleoperation state off the
mug until it clears it by `clearance` (3 mm in the released rollouts3.pkl). A glove recording keeps the fingers on
the surface, so this re-runs gen_data2.run unchanged except for that clearance (default 0: touching, not
penetrating). The copy rollout then commands exactly the touching pose (no squeeze) and the gas rollout adds the
same smoothed teleoperation residual. Writes a new pickle; rollouts3.pkl is left untouched. gen_data2 also writes
its scratch scene to GAS_sim_assets/scenes/_built_scene.xml.

Usage:
  uv run --no-project --with mujoco --with numpy --with scipy python tools/build-glove-rollouts.py GAS_sim_assets \
    [--clearance 0.0] [--out GAS_sim_assets/data/rollouts_touch.pkl]
"""
import argparse
import os
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("assets", type=Path, help="GAS_sim_assets folder")
    parser.add_argument("--clearance", type=float, default=0.0, help="finger-to-mug clearance of the glove pose, metres")
    parser.add_argument("--out", type=Path, help="output pickle (default: <assets>/data/rollouts_touch.pkl)")
    arguments = parser.parse_args()
    out = arguments.out or arguments.assets / "data/rollouts_touch.pkl"
    assert out.name != "rollouts3.pkl", "refusing to overwrite the released rollouts"
    sys.path.insert(0, str((arguments.assets / "code").resolve()))
    # gen_data2 defaults MUJOCO_GL to Linux's egl; nothing is rendered here, so pick the platform's backend first.
    if sys.platform == "darwin":
        os.environ.setdefault("MUJOCO_GL", "cgl")
    import gen_data2  # the package's own rollout code, used as is

    gen_data2.project_glove.__defaults__ = (arguments.clearance,)
    gen_data2.run(save=True, verbose=True, out=str(out))
    print(f"glove clearance {arguments.clearance * 1000:.1f} mm -> {out}")


if __name__ == "__main__":
    main()

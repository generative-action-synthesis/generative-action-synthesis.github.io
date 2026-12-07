# Generative Action Synthesis

Static project website with an autoplaying demo, a URDF-derived contact illustration, and full-width video comparisons. The Method section plays the supplied GAS pipeline animation. Serve the repository root to preview it locally.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

For GitHub Pages, use `generative-action-synthesis/generative-action-synthesis.github.io` and set the publishing source to the root of the `main` branch. The site needs no build step. All shown clips and models are bundled locally.

The contact illustration uses the Tianji Marvin right wrist and Wuji Hand v1 visual geometry from `robot_capsule_soft_docking.urdf`. The interaction uses forward kinematics to show an illustrative pinch on a fixed test tube and the additional closure requested by the command. The two dots mark the thumb and index contact points from the original URDF collision meshes.

To re-export the model from the original URDF and its adjacent meshes, run:

```sh
uv run --no-project --with numpy --with trimesh --with fast-simplification python tools/build-contact-model.py /path/to/robot_capsule_soft_docking.urdf assets
```

Check the pinch and sample the approach in MuJoCo using the source URDF:

```sh
uv run --no-project --with mujoco --with scipy python tools/check-contact.py /path/to/robot_capsule_soft_docking.urdf assets/contact-pose.json
```

The site vendors Three.js 0.187.0, with its MIT license in `vendor/three/LICENSE`. Inter is bundled under the SIL Open Font License in `assets/fonts/inter-OFL.txt`.

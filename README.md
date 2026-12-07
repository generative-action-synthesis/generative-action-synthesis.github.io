# Generative Action Synthesis

Static project website with an autoplaying demo, a URDF-derived contact illustration, and human-to-robot task galleries. Serve the repository root to preview it locally.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

For GitHub Pages, use `generative-action-synthesis/generative-action-synthesis.github.io` and set the publishing source to the root of the `main` branch. The site needs no build step. All shown clips and models are bundled locally.

The contact illustration uses the Tianji Marvin right wrist and Wuji Hand v1 visual geometry from `robot_capsule_soft_docking.urdf`. The poses and command residuals are illustrative joint targets, with a fixed test tube. The interaction runs forward kinematics and illustrates the difference between pose and command during contact.

To re-export the model from the original URDF and its adjacent meshes, run:

```sh
uv run --no-project --with numpy --with trimesh --with fast-simplification python tools/build-contact-model.py /path/to/robot_capsule_soft_docking.urdf assets
```

The site vendors Three.js 0.187.0, with its MIT license in `vendor/three/LICENSE`.

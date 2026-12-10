# Generative Action Synthesis

Static project website with an autoplaying demo, an interactive MuJoCo replay of the mug grasp, and task carousels. The Method section plays the supplied GAS pipeline animation. Serve the repository root to preview it locally.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

The Method and Human Data and Robot Data animations are GIFs built from their MP4s with `tools/build-gif.py`, which keeps the full resolution and frame rate and sets the background to the page's exact white (the videos are off-white). Camera footage in the data comparison is left untouched, and a whitened still is written for visitors who prefer reduced motion:

```sh
uv run --no-project --with numpy --with pillow python3 tools/build-gif.py media/gas-fig2.mp4 media/gas-fig2.gif
uv run --no-project --with numpy --with pillow python3 tools/build-gif.py media/teleop-glove.mp4 media/teleop-glove.gif --white-from 240 --neutral 5 \
  --content 40,27,945,1035 --content 976,27,1881,1035 \
  --keep 76,160,480,556 --keep 506,160,910,556 --keep 1220,160,1624,556 --still assets/teleop-glove.jpg --still-time 6.9
```

Giving an output name ending in `.mp4` writes the same whitened frames as H.264 instead (tagged BT.709, so browsers draw its background as the page's white). `media/teleop-glove.mp4` is now that white version of the data comparison (0.8 MB, against the GIF's 22 MB); the original off-white recording is in git history, and the white MP4 was built from it with:

```sh
git show 9759e4f:media/teleop-glove.mp4 > teleop-glove-original.mp4
uv run --no-project --with numpy --with pillow python3 tools/build-gif.py teleop-glove-original.mp4 media/teleop-glove.mp4 --white-from 240 --neutral 5 \
  --content 40,27,945,1035 --content 976,27,1881,1035 --keep 76,160,480,556 --keep 506,160,910,556 --keep 1220,160,1624,556
```

For GitHub Pages, use `generative-action-synthesis/generative-action-synthesis.github.io` and set the publishing source to the root of the `main` branch. The site needs no build step. All shown clips and models are bundled locally.

"What changes at contact?" replays two MuJoCo rollouts of the Tianji Marvin + Wuji Hand mug grasp side by side: the glove state used as the action (the mug stays) and the synthesized action (the mug lifts). The blue overlay is the commanded hand pose and the dots are finger–mug contacts. These rollouts are illustrative: the synthesized action is the glove state plus a smoothed teleoperation residual, not the learned model's output. `simulation.js` plays `assets/mug-demo.json` and `assets/mug-demo.bin`, which `tools/build-mug-demo.py` exports from the simulation assets. That folder (`GAS_sim_assets/`, 45 MB) stays local and is git-ignored, so it is never published. To re-export:

```sh
uv run --no-project --with mujoco --with numpy --with scipy python tools/build-glove-rollouts.py GAS_sim_assets
uv run --no-project --with mujoco --with numpy --with fast-simplification python tools/build-mug-demo.py GAS_sim_assets assets --arm-meshes GAS_sim_assets/robot/official/marvin_m6_s_r_ccs_696_v4.0/meshes --rollouts GAS_sim_assets/data/rollouts_touch.pkl
```

The site uses `rollouts_touch.pkl`, not the released `rollouts3.pkl`. In the released runs the glove pose was the teleoperation state backed off to 3 mm of clearance, so in the glove-state run the fingers hovered 3–5 mm above the mug. A glove recording keeps the fingers on the surface, so `tools/build-glove-rollouts.py` re-runs the package's own `gen_data2.run` with zero clearance. The glove-state run now touches the mug without squeezing it, and the mug stays (−0.001 m). The synthesized-action run lifts it (+0.157 m). The exporter welds the mug scan's 133 texture-seam patches before thinning it, so its surface has no cracks.

The arm is drawn with Tianji's official full-detail meshes for the Marvin M6-S-R-CCS-696 V4.0, the variant whose joint geometry matches the simulation's arm. They come from [tianjizn/robot-assets](https://github.com/tianjizn/robot-assets/releases/tag/Marvin_Dual-arm_URDF) under CC BY 4.0; the README is where they are credited. The copy in `GAS_sim_assets/robot/` had a decimated base, link 1 and link 7. `--arm-meshes` swaps those official STLs in before export; robot meshes are not decimated. The Wuji Hand meshes are Wuji Technology's official ones ([wuji-hand-description](https://github.com/wuji-technology/wuji-hand-description), MIT). Without `--arm-meshes`, the export falls back to the meshes in the scene.

A live mode is built but hidden: the `.live-tools` block in `index.html` carries `hidden`. When shown, "Run live in MuJoCo" runs the same grasp live in the visitor's browser with the official MuJoCo WebAssembly build (`@mujoco/mujoco` 4.1.0, Apache-2.0, vendored with its licence in `vendor/mujoco/`). It runs in a web worker (`mujoco-worker.js`) and downloads about 6.3 MB only when the button is pressed. Two simulations run side by side: the glove state as the action, and the glove state plus a chosen share of the synthesized residual (the slider; 100 % is the GAS rollout). With the glove pose touching the mug (below), the mug stays down up to about 40 % and lifts from about 50 %. `tools/build-mug-sim.py` writes the self-contained scene and the rollout controls to `assets/mug-sim/`:

```sh
uv run --no-project --with mujoco --with numpy --with scipy --with trimesh python tools/build-mug-sim.py GAS_sim_assets assets/mug-sim --rollouts GAS_sim_assets/data/rollouts_touch.pkl
```

The earlier test-tube illustration (`assets/contact-model.json`, `contact-mesh.bin`, `contact-pose.json`, built from `robot_capsule_soft_docking.urdf`) is no longer shown on the page. Its tools remain below. To re-export that model from the original URDF and its adjacent meshes, run:

```sh
uv run --no-project --with numpy --with trimesh --with fast-simplification python tools/build-contact-model.py /path/to/robot_capsule_soft_docking.urdf assets
```

Check the pinch and sample the approach in MuJoCo using the source URDF:

```sh
uv run --no-project --with mujoco --with scipy python tools/check-contact.py /path/to/robot_capsule_soft_docking.urdf assets/contact-pose.json
```

The site vendors Three.js 0.187.0, with its MIT license in `vendor/three/LICENSE`, plus two of its add-ons (`RoomEnvironment.js` for the studio lighting and `BufferGeometryUtils.js` for normals) in `vendor/three/addons/`, with their `three` import pointed at the local module. Inter is bundled under the SIL Open Font License in `assets/fonts/inter-OFL.txt`.

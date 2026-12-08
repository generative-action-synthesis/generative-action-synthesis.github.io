import {
  BufferAttribute, BufferGeometry, CanvasTexture, DirectionalLight, Group, Mesh, MeshPhysicalMaterial,
  MeshStandardMaterial, NeutralToneMapping, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  Quaternion, Scene, ShadowMaterial, Sprite, SpriteMaterial, Vector3, WebGLRenderer,
} from "./vendor/three/three.module.js";
import { RoomEnvironment } from "./vendor/three/addons/RoomEnvironment.js";
import { mergeVertices, toCreasedNormals } from "./vendor/three/addons/BufferGeometryUtils.js";

// MuJoCo replay of the GAS mug grasp, exported by tools/build-mug-demo.py:
// "copy" = the glove state used as the action, "gas" = the synthesized action (blue overlay = command).
const section = document.querySelector("#contact");
const canvases = [...section.querySelectorAll("[data-contact-view]")];
const slider = section.querySelector("#contact-phase");
const play = section.querySelector("[data-contact-play]");
const reset = section.querySelector("[data-contact-reset]");
const status = section.querySelector("[data-contact-status]");
const clock = section.querySelector("[data-contact-time]");
const outcomes = [...section.querySelectorAll("[data-outcome]")];
const gasChip = section.querySelector(".sim-chip[data-tone='gas']");
const liveStart = section.querySelector("[data-live-start]");
const liveNote = section.querySelector("[data-live-note]");
const livePanel = section.querySelector("[data-live-panel]");
const liveResidual = section.querySelector("#live-residual");
const liveResidualValue = section.querySelector("[data-live-residual-value]");
const liveExit = section.querySelector("[data-live-exit]");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const OVERLAY_OPACITY = .45;   // the reference renders draw the command ghost at 45% opacity
const END_HOLD = 1.4;          // seconds the last frame holds before the replay loops
const LIFT_LABEL = .03;        // outcome labels appear once the synthesized-action mug is 3 cm up
const COLORS = { copy: "#e5484d", gas: "#1f9d55" };

const CREASE_ANGLE = 40 * Math.PI / 180;  // smooth curved CAD surfaces, keep machined edges crisp

// Lit by a studio environment map with Neutral tone mapping, as in the SuperMimic and Pixel viewers.
const materials = {
  arm: new MeshStandardMaterial({ color: 0xe2e2e0, roughness: .38, metalness: 0 }),
  hand: new MeshStandardMaterial({ color: 0x1c1c1f, roughness: .5, metalness: .1 }),
  pad: new MeshStandardMaterial({ color: 0x252528, roughness: .78 }),
  // From the MuJoCo scene's materials: the torso mount is metal, the Wuji wrist connector is dark.
  metal: new MeshStandardMaterial({ color: 0xc8cbd0, roughness: .3, metalness: .85 }),
  dark: new MeshStandardMaterial({ color: 0x2a2b2e, roughness: .55, metalness: .15 }),
  mug: new MeshPhysicalMaterial({ color: 0xe6e6e3, roughness: .22, clearcoat: .6, clearcoatRoughness: .1 }),
};

function dotTexture(color, hollow) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d");
  g.beginPath();
  g.arc(32, 32, 24, 0, Math.PI * 2);
  if (hollow) {
    g.lineWidth = 9;
    g.strokeStyle = color;
    g.stroke();
  } else {
    g.fillStyle = color;
    g.fill();
    g.lineWidth = 7;
    g.strokeStyle = "#fff";
    g.stroke();
  }
  return new CanvasTexture(canvas);
}

function placeMesh(geometry, material, geom) {
  const mesh = new Mesh(geometry, material);
  mesh.position.fromArray(geom.pos);
  mesh.quaternion.fromArray(geom.quat);
  return mesh;
}

function makeView(canvas, data, target) {
  const { meta } = data;
  const name = canvas.dataset.contactView;
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = NeutralToneMapping;
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  pmrem.dispose();
  const camera = new PerspectiveCamera(meta.camera.fovy, 1, .02, 10);

  const bodies = meta.bodies.map(() => new Group());
  for (const geom of meta.geoms) {
    const mesh = placeMesh(data.geometries[geom.mesh], materials[meta.bodies[geom.body].material], geom);
    mesh.castShadow = true;
    bodies[geom.body].add(mesh);
  }
  scene.add(...bodies);

  let ghosts = null;
  let overlays = null;
  if (meta.rollouts[name].ghost !== undefined) {
    // Keep the reference video's vivid command blue: skip tone mapping, which would wash it out to periwinkle.
    overlays = Array.from({ length: 5 }, () => new MeshStandardMaterial({
      color: 0x2f6bff, emissive: 0x1d46c8, emissiveIntensity: .7, roughness: .45,
      transparent: true, opacity: 0, depthWrite: false, toneMapped: false,
    }));
    ghosts = meta.ghostBodies.map(({ body, finger }) => {
      const group = new Group();
      for (const geom of meta.geoms.filter((item) => item.body === body)) {
        const mesh = placeMesh(data.geometries[geom.mesh], overlays[finger], geom);
        mesh.renderOrder = 2;
        group.add(mesh);
      }
      scene.add(group);
      return group;
    });
  }

  const dotMaterial = new SpriteMaterial({ map: dotTexture(COLORS[name], name === "copy"), depthTest: false, depthWrite: false });
  const dots = Array.from({ length: meta.contacts.max }, () => {
    const dot = new Sprite(dotMaterial);
    dot.scale.setScalar(.0095);
    dot.renderOrder = 4;
    dot.visible = false;
    scene.add(dot);
    return dot;
  });

  const ground = new Mesh(new PlaneGeometry(3, 3), new ShadowMaterial({ opacity: .16 }));
  ground.position.set(target.x, target.y, 0);
  ground.receiveShadow = true;
  const key = new DirectionalLight(0xffffff, 1.6);  // the environment lights the scene; this key casts the shadow
  key.position.set(target.x + .35, target.y - .55, 1.6);
  key.target.position.copy(target);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -.6, right: .6, top: .6, bottom: -.6, near: .1, far: 4 });
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -.0005;
  scene.add(ground, key, key.target);
  return { name, canvas, renderer, scene, camera, bodies, ghosts, overlays, dots, width: 0, height: 0 };
}

const fromQuat = new Quaternion();
const toQuat = new Quaternion();
function setPoses(groups, poses, count, i0, i1, a) {
  for (let k = 0; k < groups.length; k++) {
    const p = (i0 * count + k) * 7;
    const q = (i1 * count + k) * 7;
    groups[k].position.set(
      poses[p] + (poses[q] - poses[p]) * a,
      poses[p + 1] + (poses[q + 1] - poses[p + 1]) * a,
      poses[p + 2] + (poses[q + 2] - poses[p + 2]) * a,
    );
    fromQuat.fromArray(poses, p + 3);
    toQuat.fromArray(poses, q + 3);
    groups[k].quaternion.slerpQuaternions(fromQuat, toQuat, a);
  }
}

async function load() {
  const responses = await Promise.all([fetch("assets/mug-demo.json?v=4"), fetch("assets/mug-demo.bin?v=4")]);
  if (responses.some((response) => !response.ok)) throw new Error("Replay data could not be loaded");
  const [meta, bin] = await Promise.all([responses[0].json(), responses[1].arrayBuffer()]);
  const frames = meta.frameCount;
  const floats = (offset, length) => new Float32Array(bin, offset, length);
  // The mug is a noisy scan: crease splitting would speckle it, so it gets fully smooth normals instead.
  const scanned = new Set(meta.geoms.filter((g) => meta.bodies[g.body].material === "mug").map((g) => g.mesh));
  const data = {
    meta,
    geometries: meta.meshes.map((mesh, index) => {
      const geometry = new BufferGeometry();
      // Positions are int16 over the mesh's bounding box (see tools/build-mug-demo.py); indices follow, 4-byte aligned.
      const quantized = new Int16Array(bin, mesh.offset, mesh.vertices * 3);
      const positions = new Float32Array(quantized.length);
      for (let i = 0; i < quantized.length; i++) {
        positions[i] = mesh.min[i % 3] + (quantized[i] + 32768) * mesh.scale[i % 3];
      }
      const positionBytes = mesh.vertices * 6;
      const indexOffset = mesh.offset + positionBytes + (4 - positionBytes % 4) % 4;
      geometry.setAttribute("position", new BufferAttribute(positions, 3));
      geometry.setIndex(new BufferAttribute(new Uint16Array(bin, indexOffset, mesh.indices), 1));
      if (!scanned.has(index)) return toCreasedNormals(geometry, CREASE_ANGLE);
      const smooth = mergeVertices(geometry, 1e-5);
      smooth.computeVertexNormals();
      return smooth;
    }),
    poses: Object.fromEntries(Object.entries(meta.rollouts).map(([name, r]) => [name, floats(r.poses, frames * meta.bodies.length * 7)])),
    ghost: floats(meta.rollouts.gas.ghost, frames * meta.ghostBodies.length * 7),
    contacts: Object.fromEntries(["copy", "gas"].map((name) => [name, floats(meta.contacts[name], frames * meta.contacts.max * 3)])),
  };

  const target = new Vector3().fromArray(meta.camera.target);
  const initialOrbit = { azimuth: meta.camera.azimuth, elevation: meta.camera.elevation };
  const orbit = { ...initialOrbit };
  const views = canvases.map((canvas) => makeView(canvas, data, target));
  const duration = meta.duration;
  let time = 0;

  // Live MuJoCo (mujoco-worker.js) replaces the recorded frames while data-mode = "live".
  const live = { worker: null, frame: null, autoPaused: false, userPaused: false };
  const sim = { copy: 0, gas: 1 };      // worker simulation index per view
  const liftShown = meta.phases.lift[0] + .8;

  function setOutcome(label, lift, t) {
    label.hidden = t < liftShown;
    const lifted = lift > LIFT_LABEL;
    label.dataset.tone = lifted ? "gas" : "copy";
    label.querySelector("strong").textContent = lifted ? "mug lifted" : "mug stays";
    label.querySelector("span").textContent = lifted ? "contacts hold" : "no squeeze";
  }

  function draw() {
    const liveFrame = section.dataset.mode === "live" ? live.frame : null;
    const f = Math.min(time * meta.fps, frames - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(i0 + 1, frames - 1);
    const a = f - i0;
    const nearest = Math.round(f);
    const az = orbit.azimuth * Math.PI / 180;
    const el = orbit.elevation * Math.PI / 180;
    for (const view of views) {
      const { canvas, renderer, camera } = view;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) continue;
      if (width !== view.width || height !== view.height) {
        view.width = width;
        view.height = height;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
      camera.up.set(0, 0, 1);
      camera.position.set(
        target.x - meta.camera.distance * Math.cos(el) * Math.cos(az),
        target.y - meta.camera.distance * Math.cos(el) * Math.sin(az),
        target.z - meta.camera.distance * Math.sin(el),
      );
      camera.lookAt(target);
      const s = sim[view.name];
      // Live frames hold one pose set per simulation; reuse setPoses with the simulation index as the "frame".
      if (liveFrame) setPoses(view.bodies, liveFrame.poses, meta.bodies.length, s, s, 0);
      else setPoses(view.bodies, data.poses[view.name], meta.bodies.length, i0, i1, a);
      if (view.ghosts) {
        if (liveFrame) setPoses(view.ghosts, liveFrame.ghostPoses, meta.ghostBodies.length, 0, 0, 0);
        else setPoses(view.ghosts, data.ghost, meta.ghostBodies.length, i0, i1, a);
        const strengths = liveFrame ? liveFrame.strength : meta.ghostAlpha[nearest];
        strengths.forEach((strength, finger) => {
          view.overlays[finger].opacity = OVERLAY_OPACITY * strength;
          view.overlays[finger].visible = strength > .02;
        });
      }
      const points = liveFrame ? liveFrame.contacts : data.contacts[view.name];
      const first = liveFrame ? s * meta.contacts.max : nearest * meta.contacts.max;
      view.dots.forEach((dot, j) => {
        const p = (first + j) * 3;
        dot.visible = !Number.isNaN(points[p]);
        if (dot.visible) dot.position.set(points[p], points[p + 1], points[p + 2]);
      });
      renderer.render(view.scene, camera);
    }
    const t = liveFrame ? liveFrame.t : time;
    outcomes.forEach((label) => {
      const name = label.dataset.outcome;
      setOutcome(label, liveFrame ? liveFrame.lift[sim[name]] : meta.mugLift[name][nearest], t);
    });
    clock.textContent = `${t.toFixed(1)} s / ${duration.toFixed(1)} s`;
    if (liveFrame) slider.value = t.toFixed(2);
  }

  let playing = false;
  let userPaused = false;
  let frame = null;
  let last = 0;
  let holdUntil = 0;
  function tick(now) {
    const dt = Math.min((now - last) / 1000, .1);
    last = now;
    if (time >= duration) {
      holdUntil ||= now + END_HOLD * 1000;
      if (now >= holdUntil) {
        holdUntil = 0;
        time = 0;
      }
    } else {
      time = Math.min(duration, time + dt);
    }
    slider.value = time.toFixed(2);
    draw();
    frame = requestAnimationFrame(tick);
  }
  function start() {
    if (playing || section.dataset.mode === "live") return;
    playing = true;
    play.textContent = "Pause";
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  function stop() {
    playing = false;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    play.textContent = "Play";
  }

  for (const canvas of canvases) {
    let point = null;
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      point = [event.clientX, event.clientY];
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!point) return;
      orbit.azimuth -= (event.clientX - point[0]) * .4;
      orbit.elevation = Math.max(-80, Math.min(-2, orbit.elevation - (event.clientY - point[1]) * .3));
      point = [event.clientX, event.clientY];
      draw();
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(type, () => { point = null; });
    }
    canvas.addEventListener("keydown", (event) => {
      const delta = { ArrowLeft: [6, 0], ArrowRight: [-6, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] }[event.key];
      if (!delta) return;
      event.preventDefault();
      orbit.azimuth += delta[0];
      orbit.elevation = Math.max(-80, Math.min(-2, orbit.elevation + delta[1]));
      draw();
    });
  }
  new ResizeObserver(draw).observe(canvases[0]);
  slider.addEventListener("input", () => {
    stop();
    userPaused = true;
    time = Number(slider.value);
    draw();
  });
  play.addEventListener("click", () => {
    if (section.dataset.mode === "live") {
      toggleLive();
      return;
    }
    if (playing) {
      stop();
      userPaused = true;
      return;
    }
    userPaused = false;
    if (time >= duration) time = 0;
    start();
  });
  reset.addEventListener("click", () => {
    Object.assign(orbit, initialOrbit);
    draw();
  });
  // ---- Live mode: MuJoCo WASM in a worker, downloaded only when the visitor asks for it ----
  const residualPercent = () => Number(liveResidual.value);
  function setLiveStatus(state) {
    section.dataset.liveStatus = state;
    play.textContent = state === "running" ? "Pause" : state === "done" ? "Run again" : "Play";
  }
  function runLive() {
    live.userPaused = false;
    gasChip.textContent = `GAS · ${residualPercent()}%`;
    live.worker.postMessage({ type: "run", scales: [0, residualPercent() / 100] });
    setLiveStatus("running");
  }
  function toggleLive() {
    const state = section.dataset.liveStatus;
    if (state === "running") {
      live.userPaused = true;
      live.worker.postMessage({ type: "pause" });
      setLiveStatus("paused");
    } else if (state === "paused") {
      live.userPaused = false;
      live.worker.postMessage({ type: "resume" });
      setLiveStatus("running");
    } else if (state === "done") {
      runLive();
    }
  }
  function enterLive() {
    stop();
    section.dataset.mode = "live";
    live.frame = null;
    livePanel.hidden = false;
    liveStart.hidden = true;
    slider.disabled = true;
    runLive();
  }
  function exitLive() {
    live.worker?.postMessage({ type: "pause" });
    section.dataset.mode = "replay";
    delete section.dataset.liveStatus;
    livePanel.hidden = true;
    liveStart.hidden = false;
    liveStart.disabled = false;
    slider.disabled = false;
    gasChip.textContent = "GAS";
    play.textContent = "Play";
    draw();
    if (!reducedMotion.matches && !userPaused) start();
  }
  liveStart.addEventListener("click", () => {
    if (live.worker) {
      enterLive();
      return;
    }
    liveStart.disabled = true;
    liveStart.textContent = "Loading MuJoCo…";
    section.dataset.liveStatus = "loading";
    live.worker = new Worker(new URL("./mujoco-worker.js?v=1", import.meta.url), { type: "module" });
    live.worker.onmessage = ({ data: message }) => {
      if (message.type === "ready") {
        liveStart.textContent = "Run live in MuJoCo";
        liveNote.textContent = `MuJoCo ${message.mujoco} is simulating both grasps in your browser.`;
        enterLive();
      } else if (message.type === "frame" && section.dataset.mode === "live") {
        live.frame = message;
        if (message.done) setLiveStatus("done");
        draw();
      } else if (message.type === "error") {
        live.worker.terminate();
        live.worker = null;
        exitLive();
        section.dataset.liveStatus = "error";
        liveStart.textContent = "Run live in MuJoCo";
        liveNote.textContent = `The live simulation could not start (${message.message}). The replay above shows the same runs.`;
      }
    };
    live.worker.postMessage({
      type: "init",
      base: new URL("assets/mug-sim/", document.baseURI).href,
      bodyNames: meta.bodies.map((body) => body.name),
      ghostNames: meta.ghostBodies.map((ghost) => meta.bodies[ghost.body].name),
    });
  });
  liveExit.addEventListener("click", exitLive);
  liveResidual.addEventListener("input", () => {
    liveResidualValue.textContent = `${residualPercent()}%`;
    if (section.dataset.mode === "live") runLive();
  });

  // Play while on screen, unless the visitor paused or prefers reduced motion. Live runs pause off screen too.
  new IntersectionObserver(([entry]) => {
    if (section.dataset.mode === "live") {
      if (!entry.isIntersecting && section.dataset.liveStatus === "running") {
        live.autoPaused = true;
        live.worker.postMessage({ type: "pause" });
        setLiveStatus("paused");
      } else if (entry.isIntersecting && live.autoPaused && !live.userPaused) {
        live.autoPaused = false;
        live.worker.postMessage({ type: "resume" });
        setLiveStatus("running");
      }
      return;
    }
    if (entry.isIntersecting && !reducedMotion.matches && !userPaused) start();
    else if (!entry.isIntersecting) stop();
  }, { threshold: .35 }).observe(section);

  section.dataset.mode = "replay";
  draw();
  section.dataset.modelStatus = "ready";
  for (const control of [slider, play, reset]) control.disabled = false;
}

const loader = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return;
  loader.disconnect();
  load().catch(() => {
    section.dataset.modelStatus = "unavailable";
    status.textContent = "The 3D replay needs WebGL. The video above shows the same teleoperation and glove comparison.";
  });
}, { rootMargin: "300px" });
loader.observe(section);

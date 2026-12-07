import {
  BufferAttribute, BufferGeometry, CylinderGeometry, DirectionalLight,
  Group, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene,
  Vector3, WebGLRenderer,
} from "./vendor/three/three.module.js";

const section = document.querySelector("#contact");
const canvases = [...section.querySelectorAll("[data-contact-view]")];
const slider = section.querySelector("#contact-phase");
const play = section.querySelector("[data-contact-play]");
const reset = section.querySelector("[data-contact-reset]");
const status = section.querySelector("[data-contact-status]");
const palm = "right_hand_palm_link";
const cameraTarget = new Vector3(.023, .002, .079);
const initialOrbit = { yaw: 1.23, pitch: .23 };
const orbit = { ...initialOrbit };
const openPose = [[.16, .04, .19, .07], ...Array(4).fill([.05, 0, .08, .04])];
const contactPose = [[.68, .32, .58, .37], ...Array(4).fill([.65, 0, .65, .40])];
const residual = [[.03, .08, .14, .06], ...Array(4).fill([.30, 0, .16, .13])];
const materials = {
  arm: new MeshStandardMaterial({ color: 0xe0e7eb, roughness: .62, metalness: .15 }),
  hand: new MeshStandardMaterial({ color: 0x52636d, roughness: .57, metalness: .17 }),
  soft: new MeshStandardMaterial({ color: 0x81929b, roughness: .86 }),
  command: new MeshStandardMaterial({
    color: 0x2fd6bc, emissive: 0x167362, transparent: true, opacity: .60,
    roughness: .50, depthWrite: false,
  }),
};

function place(node, origin) {
  node.position.fromArray(origin.xyz);
  node.rotation.set(...origin.rpy, "ZYX");
}

function makeRobot(model, ghost = false) {
  const links = new Map(Object.keys(model.links).map((name) => [name, new Group()]));
  const fingers = [];
  for (const [name, parts] of Object.entries(model.links)) {
    if (ghost && !name.startsWith("right_hand_finger")) continue;
    const material = ghost ? materials.command :
      name.endsWith("softbody") ? materials.soft :
      name.startsWith("right_hand") ? materials.hand : materials.arm;
    for (const part of parts) {
      const mesh = new Mesh(part.geometry, material);
      place(mesh, part);
      if (ghost) mesh.renderOrder = 3;
      links.get(name).add(mesh);
    }
  }

  for (const joint of model.joints) {
    const mount = new Group();
    const rotation = new Group();
    place(mount, joint);
    mount.add(rotation);
    rotation.add(links.get(joint.child));
    links.get(joint.parent).add(mount);
    const finger = joint.name.match(/^right_hand_finger([1-5])_joint([1-4])$/);
    if (finger) {
      fingers.push({
        rotation,
        finger: Number(finger[1]) - 1,
        component: Number(finger[2]) - 1,
        limits: joint.limits,
        axis: new Vector3().fromArray(joint.axis).normalize(),
      });
    }
  }

  const root = links.get(model.root);
  root.updateMatrixWorld(true);
  root.matrix.copy(links.get(palm).matrixWorld).invert();
  root.matrixAutoUpdate = false;
  return { root, fingers };
}

function makeTube() {
  const tube = new Group();
  const body = new Mesh(
    new CylinderGeometry(.008, .008, .090, 28),
    new MeshStandardMaterial({ color: 0x65aeef, roughness: .35, transparent: true, opacity: .87 })
  );
  body.position.y = -.027;
  tube.add(body);
  const cap = new Mesh(
    new CylinderGeometry(.0095, .0095, .009, 28),
    new MeshStandardMaterial({ color: 0x2867a8, roughness: .43 })
  );
  cap.position.y = .0205;
  tube.add(cap);
  tube.position.set(.065, .011, .134);
  return tube;
}

function makeView(canvas, model) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
  const scene = new Scene();
  const camera = new PerspectiveCamera(39, 1, .015, 5);
  const state = makeRobot(model);
  const command = canvas.dataset.contactView === "action" ? makeRobot(model, true) : null;
  const sky = new HemisphereLight(0xf2fbff, 0xb6c0ca, 2.05);
  const key = new DirectionalLight(0xfffaf0, 2.4);
  key.position.set(.45, .65, .55);
  const fill = new DirectionalLight(0xb7dfff, .85);
  fill.position.set(-.42, -.2, .22);
  scene.add(sky, key, fill, state.root, makeTube());
  if (command) scene.add(command.root);
  return { canvas, renderer, scene, camera, state, command, width: 0, height: 0 };
}

function smooth(value) {
  const fraction = Math.max(0, Math.min(1, value));
  return fraction * fraction * (3 - 2 * fraction);
}

function applyPose(model, fraction, offset) {
  for (const part of model.fingers) {
    const { rotation, finger, component, limits, axis } = part;
    const start = openPose[finger][component];
    const contact = contactPose[finger][component];
    const angle = start + (contact - start) * fraction + residual[finger][component] * offset;
    rotation.quaternion.setFromAxisAngle(axis, Math.max(limits[0], Math.min(limits[1], angle)));
  }
}

function draw(views) {
  const phase = Number(slider.value) / 100;
  const closure = smooth(phase / .68);
  const addedClosure = smooth((phase - .58) / .42);
  const range = .354;
  for (const view of views) {
    const { canvas, renderer, scene, camera, state, command } = view;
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
    camera.position.set(
      cameraTarget.x + range * Math.cos(orbit.pitch) * Math.sin(orbit.yaw),
      cameraTarget.y + range * Math.sin(orbit.pitch),
      cameraTarget.z + range * Math.cos(orbit.pitch) * Math.cos(orbit.yaw)
    );
    camera.lookAt(cameraTarget);
    applyPose(state, closure, 0);
    if (command) {
      command.root.visible = addedClosure > .005;
      applyPose(command, closure, addedClosure);
    }
    renderer.render(scene, camera);
  }
}

async function load() {
  const reports = await Promise.all([fetch("assets/contact-model.json?v=2"), fetch("assets/contact-mesh.bin?v=2")]);
  if (reports.some((response) => !response.ok)) throw new Error("Model assets could not be loaded");
  const [model, vertices] = await Promise.all([reports[0].json(), reports[1].arrayBuffer()]);
  for (const parts of Object.values(model.links)) {
    for (const part of parts) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices, part.offset, part.vertices * 3), 3));
      geometry.setIndex(new BufferAttribute(new Uint16Array(vertices, part.offset + part.vertices * 12, part.indices), 1));
      geometry.computeVertexNormals();
      part.geometry = geometry;
    }
  }
  const views = canvases.map((canvas) => makeView(canvas, model));
  const render = () => draw(views);
  const resize = new ResizeObserver(render);
  let frame = null;

  function pause() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    play.textContent = "Play grasp";
  }

  for (const canvas of canvases) {
    resize.observe(canvas);
    let point = null;
    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      point = [event.clientX, event.clientY];
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!point) return;
      orbit.yaw -= (event.clientX - point[0]) * .012;
      orbit.pitch = Math.max(-1.15, Math.min(1.15, orbit.pitch + (event.clientY - point[1]) * .010));
      point = [event.clientX, event.clientY];
      render();
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
      canvas.addEventListener(name, () => { point = null; });
    }
    canvas.addEventListener("keydown", (event) => {
      const delta = { ArrowLeft: [-.13, 0], ArrowRight: [.13, 0], ArrowUp: [0, .10], ArrowDown: [0, -.10] }[event.key];
      if (!delta) return;
      event.preventDefault();
      orbit.yaw += delta[0];
      orbit.pitch = Math.max(-1.15, Math.min(1.15, orbit.pitch + delta[1]));
      render();
    });
  }

  slider.addEventListener("input", () => {
    pause();
    render();
  });
  reset.addEventListener("click", () => {
    Object.assign(orbit, initialOrbit);
    render();
  });
  play.addEventListener("click", () => {
    if (frame !== null) {
      pause();
      return;
    }
    const start = performance.now();
    const offset = Number(slider.value) >= 100 ? 0 : Number(slider.value);
    play.textContent = "Pause grasp";
    function tick(time) {
      slider.value = Math.min(100, offset + (time - start) / 34);
      render();
      if (Number(slider.value) < 100) {
        frame = requestAnimationFrame(tick);
      } else {
        pause();
      }
    }
    frame = requestAnimationFrame(tick);
  });

  render();
  section.dataset.modelStatus = "ready";
  for (const control of [slider, play, reset]) control.disabled = false;
}

const observer = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return;
  observer.disconnect();
  load().catch(() => {
    section.dataset.modelStatus = "unavailable";
    status.textContent = "The 3D view requires WebGL. See the video below for the recorded comparison.";
  });
}, { rootMargin: "300px" });
observer.observe(section);

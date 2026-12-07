import {
  BufferAttribute, BufferGeometry, CylinderGeometry, DirectionalLight,
  Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera,
  Scene, SphereGeometry, Vector3, WebGLRenderer,
} from "./vendor/three/three.module.js";

const section = document.querySelector("#contact");
const canvases = [...section.querySelectorAll("[data-contact-view]")];
const slider = section.querySelector("#contact-phase");
const play = section.querySelector("[data-contact-play]");
const reset = section.querySelector("[data-contact-reset]");
const status = section.querySelector("[data-contact-status]");
const palm = "right_hand_palm_link";
const cameraTarget = new Vector3(.020, .025, .073);
const initialOrbit = { yaw: 1.11, pitch: .16 };
const orbit = { ...initialOrbit };
const materials = {
  arm: new MeshStandardMaterial({ color: 0xdce6ef, roughness: .38, metalness: .22 }),
  wrist: new MeshStandardMaterial({ color: 0x778c9d, roughness: .39, metalness: .28 }),
  hand: new MeshStandardMaterial({ color: 0x425665, roughness: .53, metalness: .13 }),
  pad: new MeshStandardMaterial({ color: 0x354958, roughness: .74 }),
  soft: new MeshStandardMaterial({ color: 0x6f8394, roughness: .78 }),
  command: new MeshStandardMaterial({
    color: 0x45e7ca, emissive: 0x146b72, transparent: true, opacity: .52,
    roughness: .43, depthWrite: false,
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
    if (ghost && !/^right_hand_finger[12]_/.test(name)) continue;
    const material = ghost ? materials.command :
      name.endsWith("softbody") ? materials.soft :
      name.endsWith("_link4") ? materials.pad :
      name.endsWith("_docking_link") ? materials.wrist :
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

  const wrist = links.get(model.root);
  wrist.updateMatrixWorld(true);
  wrist.matrix.copy(links.get(palm).matrixWorld).invert();
  wrist.matrixAutoUpdate = false;
  const root = new Group();
  root.add(wrist);
  return { root, fingers };
}

function makeTube({ center, radius, length }) {
  const tube = new Group();
  const capHeight = .010;
  const body = new Mesh(
    new CylinderGeometry(radius, radius, length - capHeight, 48),
    new MeshStandardMaterial({ color: 0x85bfdc, roughness: .23, metalness: .10, transparent: true, opacity: .88 })
  );
  body.position.y = -capHeight / 2;
  tube.add(body);
  const cap = new Mesh(
    new CylinderGeometry(radius, radius, capHeight, 48),
    new MeshStandardMaterial({ color: 0x285d97, roughness: .36 })
  );
  cap.position.y = (length - capHeight) / 2;
  tube.add(cap);
  tube.position.fromArray(center);
  return tube;
}

function makeContactMarkers(calibration) {
  const markers = new Group();
  const geometry = new SphereGeometry(.00215, 18, 14);
  const material = new MeshBasicMaterial({ color: 0xe5fcff, depthTest: false, depthWrite: false });
  for (const point of calibration.contacts) {
    const marker = new Mesh(geometry, material);
    marker.position.fromArray(point);
    marker.renderOrder = 4;
    markers.add(marker);
  }
  return markers;
}

function makeView(canvas, model, calibration) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new Scene();
  const camera = new PerspectiveCamera(39, 1, .015, 5);
  const state = makeRobot(model);
  const command = canvas.dataset.contactView === "action" ? makeRobot(model, true) : null;
  const markers = makeContactMarkers(calibration);
  const sky = new HemisphereLight(0xf0f7ff, 0x738b9e, 1.72);
  const key = new DirectionalLight(0xf8fbff, 2.65);
  key.position.set(.42, .72, .48);
  const fill = new DirectionalLight(0xe1f2ff, 1.15);
  fill.position.set(-.45, -.10, .28);
  scene.add(sky, key, fill, state.root, makeTube(calibration.tube), markers);
  if (command) scene.add(command.root);
  return { canvas, renderer, scene, camera, state, command, markers, width: 0, height: 0 };
}

function smooth(value) {
  const fraction = Math.max(0, Math.min(1, value));
  return fraction * fraction * (3 - 2 * fraction);
}

function applyPose(model, calibration, fraction, offset) {
  model.root.position.fromArray(calibration.approach).multiplyScalar(1 - fraction);
  for (const part of model.fingers) {
    const { rotation, finger, component, limits, axis } = part;
    const start = calibration.openPose[finger][component];
    const contact = calibration.pose[finger][component];
    const extra = calibration.commandPose[finger][component] - contact;
    const angle = start + (contact - start) * fraction + extra * offset;
    rotation.quaternion.setFromAxisAngle(axis, Math.max(limits[0], Math.min(limits[1], angle)));
  }
}

function draw(views, calibration) {
  const phase = Number(slider.value) / 100;
  const closure = smooth(phase / .68);
  const addedClosure = smooth((phase - .68) / .32);
  const range = .370;
  for (const view of views) {
    const { canvas, renderer, scene, camera, state, command, markers } = view;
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
    markers.visible = phase >= .68;
    applyPose(state, calibration, closure, 0);
    if (command) {
      command.root.visible = addedClosure > .005;
      applyPose(command, calibration, closure, addedClosure);
    }
    renderer.render(scene, camera);
  }
}

async function load() {
  const reports = await Promise.all([fetch("assets/contact-model.json?v=3"), fetch("assets/contact-mesh.bin?v=3"), fetch("assets/contact-pose.json?v=2")]);
  if (reports.some((response) => !response.ok)) throw new Error("Model assets could not be loaded");
  const [model, vertices, calibration] = await Promise.all([reports[0].json(), reports[1].arrayBuffer(), reports[2].json()]);
  for (const parts of Object.values(model.links)) {
    for (const part of parts) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices, part.offset, part.vertices * 3), 3));
      geometry.setIndex(new BufferAttribute(new Uint16Array(vertices, part.offset + part.vertices * 12, part.indices), 1));
      geometry.computeVertexNormals();
      part.geometry = geometry;
    }
  }
  const views = canvases.map((canvas) => makeView(canvas, model, calibration));
  const render = () => draw(views, calibration);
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

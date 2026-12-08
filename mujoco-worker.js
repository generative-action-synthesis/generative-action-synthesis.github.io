// Live MuJoCo for the mug demo: runs in a module worker so physics never blocks the page.
// Two simulations share one model: scale 0 (glove state as the action) and scale s (glove + s x residual).
// The driving procedure mirrors gen_data2.roll in GAS_sim_assets and tools/build-mug-sim.py.
import loadMujoco from "./vendor/mujoco/mujoco.js";

const MAX_CONTACTS = 8;
const OVERLAY_FULL = .10;          // rad of command-minus-state for full overlay strength (as in the replay)
const MAX_STEPS_PER_TICK = 120;    // never fall into a catch-up spiral on a slow device

let mujoco;
let model;
let controls;
let arrays;
let sims = [];                     // [{ data, scale, z0 }]
let ghost;                         // MjData for the commanded hand pose of the synthesized view
let bodies;                        // body ids to stream, in the page's order
let ghostBodies;
let fingerOfHandJoint;
let mug;
let handBodies;
let step = 0;
let startedAt = 0;
let pausedAt = 0;
let timer = null;

const slice = (array, row, width) => array.subarray(row * width, row * width + width);

async function init({ base, bodyNames, ghostNames }) {
  mujoco = await loadMujoco();
  const [xml, meta, blob] = await Promise.all([
    fetch(`${base}scene.xml`).then((r) => r.text()),
    fetch(`${base}controls.json`).then((r) => r.json()),
    fetch(`${base}controls.bin`).then((r) => r.arrayBuffer()),
  ]);
  controls = meta;
  arrays = Object.fromEntries(Object.entries(meta.arrays).map(([key, { offset, shape }]) =>
    [key, new Float32Array(blob, offset, shape[0] * shape[1])]));
  model = mujoco.MjModel.from_xml_string(xml);
  const body = mujoco.mjtObj.mjOBJ_BODY.value;
  const id = (name) => mujoco.mj_name2id(model, body, name);
  bodies = bodyNames.map(id);
  ghostBodies = ghostNames.map(id);
  mug = id("mug");
  handBodies = new Set();
  for (let b = 0; b < model.nbody; b++) {
    if (mujoco.mj_id2name(model, body, b)?.startsWith("right_hand_")) handBodies.add(b);
  }
  const jointName = (a) => mujoco.mj_id2name(model, mujoco.mjtObj.mjOBJ_ACTUATOR.value, a) ?? "";
  fingerOfHandJoint = [];
  for (let a = meta.ctrl.hand[0]; a < meta.ctrl.hand[1]; a++) {
    fingerOfHandJoint.push(Number((jointName(a).match(/finger(\d)/) ?? [0, 1])[1]) - 1);
  }
  ghost = new mujoco.MjData(model);
  postMessage({ type: "ready", mujoco: mujoco.mj_versionString?.() ?? meta.mujoco, duration: meta.duration });
}

function reset(sim) {
  const { data } = sim;
  const { qpos, ctrl } = controls;
  mujoco.mj_resetData(model, data);
  const arm0 = slice(arrays.armR, 0, 7);
  qpos.armR.forEach((adr, k) => { data.qpos[adr] = arm0[k]; });
  qpos.armL.forEach((adr, k) => { data.qpos[adr] = controls.armLHold[k]; });
  qpos.hand.forEach((adr, k) => { data.qpos[adr] = controls.openHand[k]; });
  data.ctrl.set(arm0, ctrl.armR[0]);
  data.ctrl.set(controls.armLHold, ctrl.armL[0]);
  data.ctrl.set(controls.openHand, ctrl.hand[0]);
  mujoco.mj_forward(model, data);
  sim.z0 = data.xpos[3 * mug + 2];
}

function command(sim, i, out) {
  const glove = slice(arrays.glove, i, 20);
  const residual = slice(arrays.residual, i, 20);
  for (let k = 0; k < 20; k++) out[k] = glove[k] + sim.scale * residual[k];
  return out;
}

const hand = new Float64Array(20);
function advance(i) {
  const { ctrl, weld, dt } = controls;
  const t = i * dt;
  for (const sim of sims) {
    const { data } = sim;
    data.eq_active[weld.id] = weld.on < t && t < weld.off ? 1 : 0;
    data.ctrl.set(slice(arrays.armR, i, 7), ctrl.armR[0]);
    data.ctrl.set(controls.armLHold, ctrl.armL[0]);
    data.ctrl.set(command(sim, i, hand), ctrl.hand[0]);
    mujoco.mj_step(model, data);
  }
}

function writePoses(data, ids, out, offset) {
  for (let k = 0; k < ids.length; k++) {
    const b = ids[k];
    const o = offset + k * 7;
    out[o] = data.xpos[3 * b]; out[o + 1] = data.xpos[3 * b + 1]; out[o + 2] = data.xpos[3 * b + 2];
    // MuJoCo quaternions are (w, x, y, z); three.js wants (x, y, z, w).
    out[o + 3] = data.xquat[4 * b + 1]; out[o + 4] = data.xquat[4 * b + 2];
    out[o + 5] = data.xquat[4 * b + 3]; out[o + 6] = data.xquat[4 * b];
  }
}

function contactsOf(data, out, offset) {
  const list = data.contact;
  const kept = [];
  try {
    for (let c = 0; c < data.ncon && kept.length < MAX_CONTACTS; c++) {
      const contact = list.get(c);
      const b1 = model.geom_bodyid[contact.geom1];
      const b2 = model.geom_bodyid[contact.geom2];
      const other = b1 === mug ? b2 : b2 === mug ? b1 : -1;
      if (other >= 0 && handBodies.has(other)) {
        const p = [contact.pos[0], contact.pos[1], contact.pos[2]];
        if (kept.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > .005)) kept.push(p);
      }
      contact.delete?.();
    }
  } finally {
    list.delete();
  }
  out.fill(NaN, offset, offset + MAX_CONTACTS * 3);
  kept.forEach((p, j) => out.set(p, offset + j * 3));
}

function frame(i, done) {
  const n = bodies.length;
  const poses = new Float32Array(sims.length * n * 7);
  const contacts = new Float32Array(sims.length * MAX_CONTACTS * 3);
  sims.forEach((sim, s) => {
    writePoses(sim.data, bodies, poses, s * n * 7);
    contactsOf(sim.data, contacts, s * MAX_CONTACTS * 3);
  });
  // Command overlay for the synthesized view: the same state, hand joints moved to the command.
  const synth = sims[sims.length - 1];
  ghost.qpos.set(synth.data.qpos);
  const cmd = command(synth, Math.min(i, controls.steps - 1), hand);
  const strength = new Float32Array(5);
  controls.qpos.hand.forEach((adr, k) => {
    const lead = Math.abs(cmd[k] - synth.data.qpos[adr]);
    const f = fingerOfHandJoint[k];
    strength[f] = Math.max(strength[f], Math.min(1, lead / OVERLAY_FULL));
    ghost.qpos[adr] = cmd[k];
  });
  mujoco.mj_kinematics(model, ghost);
  const ghostPoses = new Float32Array(ghostBodies.length * 7);
  writePoses(ghost, ghostBodies, ghostPoses, 0);
  const lift = Float32Array.from(sims, (sim) => sim.data.xpos[3 * mug + 2] - sim.z0);
  postMessage({ type: "frame", t: i * controls.dt, poses, ghostPoses, strength, contacts, lift, done },
    [poses.buffer, ghostPoses.buffer, strength.buffer, contacts.buffer, lift.buffer]);
}

function tick() {
  const target = Math.min(controls.steps, Math.floor((performance.now() - startedAt) / 1000 / controls.dt));
  const until = Math.min(target, step + MAX_STEPS_PER_TICK);
  while (step < until) advance(step++);
  // A slow device falls behind: shift the clock rather than skipping physics.
  if (until < target) startedAt += (target - until) * controls.dt * 1000;
  const done = step >= controls.steps;
  frame(step, done);
  timer = done ? null : setTimeout(tick, 16);
}

function stop() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function run({ scales }) {
  stop();
  for (const sim of sims) sim.data.delete();
  sims = scales.map((scale) => ({ data: new mujoco.MjData(model), scale, z0: 0 }));
  sims.forEach(reset);
  step = 0;
  startedAt = performance.now();
  frame(0, false);
  timer = setTimeout(tick, 16);
}

self.onmessage = async ({ data: message }) => {
  try {
    if (message.type === "init") await init(message);
    else if (message.type === "run") run(message);
    else if (message.type === "pause") { stop(); pausedAt = performance.now(); }
    else if (message.type === "resume" && step < controls.steps && timer === null) {
      startedAt += performance.now() - pausedAt;
      timer = setTimeout(tick, 16);
    }
  } catch (error) {
    postMessage({ type: "error", message: String(error?.message ?? error) });
  }
};

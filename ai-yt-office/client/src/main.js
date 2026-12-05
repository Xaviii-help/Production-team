// AI YouTube Office – scene, render loop and event → animation choreography.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildOffice, AGENT_ORDER } from './officeMap.js';
import { AgentAvatar, STATES } from './AgentAvatar.js';
import { SocketClient } from './socketClient.js';
import { UIOverlay } from './uiOverlay.js';

// ───────────────────────────── renderer / scene ─────────────────────────────
const container = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio, 2);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
container.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(innerWidth, innerHeight);
labelRenderer.domElement.className = 'labels';
container.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14161c);
scene.fog = new THREE.Fog(0x14161c, 40, 75);

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 200);
const controls = new OrbitControls(camera, renderer.domElement);
let wasNarrow = null;
const fitCamera = () => {
  const narrow = innerWidth / innerHeight < 1;
  if (narrow === wasNarrow) return; // keep the user's orbit unless the layout flips
  wasNarrow = narrow;
  camera.position.set(narrow ? -1 : 3, narrow ? 40 : 21, narrow ? 36 : 24);
  controls.target.set(narrow ? -1 : -2.5, 0, narrow ? 0 : 1.2); // desktop: offset so HUD panels don't hide the breakroom
};
fitCamera();
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.46;
controls.minDistance = 5;
controls.maxDistance = 60;

scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a3020, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(12, 22, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 16, bottom: -16, near: 1, far: 70 });
sun.shadow.bias = -0.0005;
scene.add(sun);
for (const [x, z, c, i] of [[0, -6, 0xfff3bf, 10], [-10.8, 7, 0xffc078, 10], [9, 4.5, 0xd3f9d8, 7]]) {
  const l = new THREE.PointLight(c, i, 12, 1.6); l.position.set(x, 3.2, z); scene.add(l);
}

// ───────────────────────────── office + agents ─────────────────────────────
const office = buildOffice(scene);
const agents = {};
for (const key of AGENT_ORDER) {
  const a = new AgentAvatar(key, office);
  a.onChange = scheduleUI;
  scene.add(a.group);
  agents[key] = a;
}
const pickables = Object.values(agents).flatMap((a) => a.pickables);

const socket = new SocketClient({ onEvent: handle, onStatus: (s) => ui.setConnection(s) });
let selected = null;
let follow = false;

const ui = new UIOverlay(document.getElementById('hud'), {
  onRun: async (topic) => {
    if (socket.simulating) socket.stopSimulation();
    try { await socket.startPipeline(topic); ui.setRunning(true, topic); ui.toast(`Live pipeline started: ${topic}`); }
    catch (e) { ui.toast(`Could not start live run: ${e.message}. Is the server running? Try 🎬 Simulate Pipeline.`, 7000); }
  },
  onSimulate: (topic) => { resetOffice(); socket.simulate(topic); },
  onStop: () => { if (socket.simulating) socket.stopSimulation(); else socket.stopPipeline(); resetOffice(); },
  onSelect: (key) => select(key),
});
ui.renderRoster(agents);

function select(key) {
  selected?.setSelected(false);
  selected = key ? agents[key] : null;
  selected?.setSelected(true);
  follow = !!selected;
  ui.renderInspector(selected);
  ui.renderRoster(agents);
}

let uiQueued = false;
function scheduleUI() {
  if (uiQueued) return; uiQueued = true;
  requestAnimationFrame(() => { uiQueued = false; ui.renderRoster(agents); if (selected) ui.renderInspector(selected); });
}

// click an avatar → inspector
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return; // drag, not click
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  let o = raycaster.intersectObjects(pickables, false)[0]?.object;
  while (o && !o.userData.agentKey) o = o.parent;
  select(o ? o.userData.agentKey : null);
});
controls.addEventListener('start', () => { follow = false; });

// ───────────────────────────── choreography ─────────────────────────────
// Handoff: the finishing agent carries its artifact to the War Room; the next agent meets them there,
// they exchange bubbles, then the giver goes to the breakroom and the receiver goes to work.
let handoff = null; // { from, artifact, fromHere, to, toHere, timer }
let tokensSeen = { input: 0, output: 0 };
const later = (ms, fn) => setTimeout(fn, ms);

function resetOffice() {
  if (handoff) clearTimeout(handoff.timer);
  handoff = null;
  for (const a of Object.values(agents)) { a.inMeeting = false; a.carry(null); a.currentTask = 'Hanging out in the breakroom'; a.goHome(); }
  ui.setRunning(false);
}

function tryExchange() {
  const h = handoff;
  if (!h || !h.to || !h.fromHere || !h.toHere) return;
  handoff = null;
  clearTimeout(h.timer);
  const { from, to, artifact } = h;
  from.faceToward(to.group.position); to.faceToward(from.group.position);
  from.say(`Here's ${artifact} 👉`, 2600);
  office.whiteboard.say(`${from.def.name} → ${to.def.name}: ${artifact}`, 3500);
  later(1100, () => { from.carry(null); to.carry(artifact); to.say('Got it! On it 👍', 2400); });
  later(2800, () => {
    from.inMeeting = false; from.currentTask = 'Break time ☕'; from.goHome();
    to.inMeeting = false; to.carry(null); to.goToWork();
  });
}

/** Bring `a` into the pipeline: meet the previous agent (or the Director's brief) at the War Room, then go to work. */
function assign(a, task) {
  if (a.inMeeting || a.isWorking) return;
  a.inMeeting = true;
  a.currentTask = task || 'Assigned';
  if (handoff && !handoff.to && handoff.from !== a) {
    handoff.to = a;
    a.say('📥 Coming to the War Room', 2200);
    a.goTo('whiteboard', STATES.MEETING, { onArrive: () => { if (handoff?.to === a) { handoff.toHere = true; tryExchange(); } } });
  } else {
    a.goTo('whiteboard', STATES.MEETING, {
      onArrive: () => {
        office.whiteboard.say(`Brief for ${a.def.name}: ${a.currentTask}`, 3500);
        a.faceToward(new THREE.Vector3(0, 0, -9.5));
        later(900, () => a.say('📥 Got the brief!', 2000));
        later(2600, () => { a.inMeeting = false; a.goToWork(); });
      },
    });
  }
}

/** `a` finished: carry the artifact to the War Room and wait for the next desk (15 s max). */
function finish(a) {
  if (handoff && !handoff.to) { clearTimeout(handoff.timer); handoff.from.inMeeting = false; handoff.from.carry(null); handoff.from.goHome(); }
  a.inMeeting = true;
  a.currentTask = `Handing off ${a.def.artifact}`;
  a.carry(a.def.artifact);
  a.say(`Done! Taking ${a.def.artifact} to the War Room`, 2600);
  const h = { from: a, artifact: a.def.artifact, fromHere: false, to: null, toHere: false };
  h.timer = later(15000, () => {
    if (handoff === h && !h.to) { handoff = null; a.inMeeting = false; a.carry(null); a.goHome(); }
  });
  handoff = h;
  a.goTo('whiteboard', STATES.MEETING, { onArrive: () => { if (handoff === h) { h.fromHere = true; tryExchange(); } } });
}

function handle(e) {
  if (e.kind === 'hello') {
    (e.history || []).forEach((h) => { ui.logEvent(h); agents[h.agent]?.log(h); });
    if (e.board) applyBoard(e.board);
    if (e.pipeline?.running) ui.setRunning(true, e.pipeline.topic);
    return;
  }
  if (e.kind === 'board') return applyBoard(e.board);
  ui.logEvent(e);

  const a = agents[e.agent]; // undefined → the Director (main session) speaking from the whiteboard
  if (a && e.kind !== 'usage') a.log(e);

  switch (e.kind) {
    case 'pipeline':
      if (e.status === 'started') {
        ui.setRunning(true, e.topic);
        office.whiteboard.say(`Kickoff: ${e.topic}`, 6000);
        for (const ag of Object.values(agents)) if (!ag.isWorking) ag.goTo('whiteboard', STATES.MEETING);
        later(7000, () => Object.values(agents).forEach((ag) => { if (!ag.inMeeting && !ag.isWorking && ag.zone === 'whiteboard') ag.goHome(); }));
      } else if (e.status === 'done') {
        ui.setRunning(false);
        if (handoff) { clearTimeout(handoff.timer); handoff = null; }
        office.whiteboard.say('🎉 Video staged! Great work, team.', 7000);
        for (const ag of Object.values(agents)) {
          ag.inMeeting = false; ag.carry(null);
          ag.goTo('whiteboard', STATES.MEETING, { onArrive: () => later(300 + Math.random() * 400, () => ag.cheer()) });
        }
        later(11000, () => Object.values(agents).forEach((ag) => { ag.currentTask = 'Hanging out in the breakroom'; ag.goHome(); }));
        if (e.tokens) ui.setTokens(e.tokens, e.cost);
        ui.toast(e.summary, 8000);
      } else if (e.status === 'error' || e.status === 'stopped') {
        ui.setRunning(false); ui.toast(e.summary, 8000); office.whiteboard.say(`⚠ ${e.summary}`, 6000);
      } else if (e.status === 'init') ui.toast(e.summary);
      break;

    case 'prompt':
      office.whiteboard.say(`📝 ${e.summary}`, 5000);
      break;

    case 'agent_start':
      if (a) assign(a, a.currentTask.startsWith('Assigned') ? a.currentTask : 'Starting work');
      break;

    case 'agent_stop':
      if (a) finish(a);
      break;

    case 'tool_start':
      if (!a) { // Director
        if (e.target && agents[e.target]) {
          const task = e.summary.replace(/^Assigning [^:]+: /, '');
          office.whiteboard.say(`Assigning ${agents[e.target].def.name}: ${task}`, 4000);
          assign(agents[e.target], `Assigned: ${task}`);
        } else office.whiteboard.say(e.summary, 3000);
        break;
      }
      a.say(e.summary, 3000);
      a.currentTask = e.summary;
      if (!a.inMeeting && !a.isWorking && a.state !== STATES.WALKING) a.goToWork();
      break;

    case 'tool_end':
      if (a && e.error) a.say(e.summary, 3000);
      break;

    case 'narration':
      if (a) { a.say(e.summary, Math.min(9000, 2500 + e.summary.length * 40)); a.currentTask = e.summary; }
      else office.whiteboard.say(e.summary, Math.min(9000, 2500 + e.summary.length * 40));
      break;

    case 'notification':
      office.whiteboard.say(`🔔 ${e.summary}`, 5000);
      break;

    case 'usage': {
      const delta = (e.tokens.input - tokensSeen.input) + (e.tokens.output - tokensSeen.output);
      if (a && delta > 0) a.tokens += delta;
      tokensSeen = e.tokens;
      ui.setTokens(e.tokens);
      break;
    }
  }
}

function applyBoard(board) {
  const firstOpen = board.stages.findIndex((s) => !s.done);
  office.whiteboard.redraw({ ...board, current: board.active === 'none' ? -1 : firstOpen });
  ui.renderStages(board);
}

socket.connect();
if (new URLSearchParams(location.search).has('demo')) later(500, () => socket.simulate());
window.office = { agents, handle, socket, office };

// ───────────────────────────── loop (with adaptive resolution to hold ~60 FPS) ─────────────────────────────
const timer = new THREE.Timer();
const tmp = new THREE.Vector3();
let fpsAcc = 0, fpsFrames = 0;
renderer.setAnimationLoop((now) => {
  timer.update(now);
  const rawDt = timer.getDelta();
  const dt = Math.min(rawDt, 0.1);
  const t = timer.getElapsed();
  for (const a of Object.values(agents)) a.update(dt);
  office.tick(t, dt);
  if (follow && selected) { tmp.copy(selected.group.position).setY(1); controls.target.lerp(tmp, Math.min(1, dt * 3)); }
  controls.update();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);

  fpsAcc += rawDt; fpsFrames++;
  if (fpsAcc >= 1) {
    const fps = fpsFrames / fpsAcc;
    ui.setFps(fps);
    // drop resolution when struggling, restore when there's headroom
    if (fps < 45 && pixelRatio > 1) { pixelRatio = Math.max(1, pixelRatio - 0.25); renderer.setPixelRatio(pixelRatio); }
    else if (fps > 58 && pixelRatio < Math.min(devicePixelRatio, 2)) { pixelRatio = Math.min(devicePixelRatio, 2, pixelRatio + 0.25); renderer.setPixelRatio(pixelRatio); }
    fpsAcc = 0; fpsFrames = 0;
  }
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  fitCamera();
  renderer.setSize(innerWidth, innerHeight);
  labelRenderer.setSize(innerWidth, innerHeight);
});

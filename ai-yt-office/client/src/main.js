// AI YouTube Office – scene setup, render loop and event → animation choreography.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildOffice } from './officeMap.js';
import { AgentAvatar, AGENT_DEFS, STATES } from './AgentAvatar.js';
import { SocketClient } from './socketClient.js';
import { UIOverlay } from './uiOverlay.js';

// ───────────────────────────── renderer / scene ─────────────────────────────
const container = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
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
scene.fog = new THREE.Fog(0x14161c, 38, 70);

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 200);
camera.position.set(7, 17, 19);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-1, 0, -1);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.46;
controls.minDistance = 6;
controls.maxDistance = 55;

scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a3020, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(12, 22, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 16, bottom: -16, near: 1, far: 70 });
sun.shadow.bias = -0.0005;
scene.add(sun);
for (const [x, z, c] of [[-7.75, -1.2, 0xffe8c2], [-2, -6, 0xfff3bf], [-11.5, 7, 0xffc078], [11, -5.5, 0x91a7ff]]) {
  const l = new THREE.PointLight(c, 12, 12, 1.6); l.position.set(x, 3.2, z); scene.add(l);
}

// ───────────────────────────── office + agents ─────────────────────────────
const office = buildOffice(scene);
const agents = {};
for (const key of Object.keys(AGENT_DEFS)) {
  const a = new AgentAvatar(key, office);
  a.onChange = () => scheduleUI(a);
  scene.add(a.group);
  agents[key] = a;
}
const pickables = Object.values(agents).flatMap((a) => a.pickables);

let selected = null;
let follow = false;
const ui = new UIOverlay(document.getElementById('hud'), {
  onRun: async (topic) => {
    if (socket.demo) { socket.setDemo(false); }
    try { await socket.startPipeline(topic); ui.setRunning(true, topic); ui.toast(`Pipeline started: ${topic}`); }
    catch (e) { ui.toast(`Could not start: ${e.message}. Is the server running? (Try Demo mode)`, 6000); }
  },
  onStop: () => { if (socket.demo) socket.setDemo(false); else socket.stopPipeline(); resetOffice(); },
  onDemo: (on, topic) => { resetOffice(); socket.setDemo(on, topic || undefined); },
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

// click-to-inspect
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return; // was a drag
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(pickables, false)[0];
  let o = hit?.object;
  while (o && !o.userData.agentKey) o = o.parent;
  select(o ? o.userData.agentKey : null);
});
controls.addEventListener('start', () => { follow = false; });

// ───────────────────────────── choreography ─────────────────────────────
let tokens = { input: 0, output: 0 };
let lastUsageAgent = {};
let screeningUsers = 0;

function resetOffice() {
  for (const a of Object.values(agents)) { a.currentTask = 'Waiting for work'; a.goTo('desk', STATES.IDLE); }
  office.screening.setActive(false); screeningUsers = 0;
  ui.setRunning(false);
}

function enterScreening(a) {
  if (a.zone === 'screening') return;
  a.goTo('screening', STATES.QA);
  office.screening.setActive(true); screeningUsers = 1;
  a.say('🎞 Screening the draft…');
}
function leaveScreening() { if (screeningUsers) { screeningUsers = 0; office.screening.setActive(false); } }

function handle(e) {
  if (e.kind === 'hello') {
    (e.history || []).forEach((h) => { ui.logEvent(h); agents[h.agent]?.log(h); });
    if (e.board) applyBoard(e.board);
    if (e.pipeline?.running) ui.setRunning(true, e.pipeline.topic);
    return;
  }
  if (e.kind === 'board') return applyBoard(e.board);

  const a = agents[e.agent] || agents.director;
  ui.logEvent(e);
  if (e.kind !== 'usage') a.log(e);

  switch (e.kind) {
    case 'pipeline':
      if (e.status === 'started') {
        ui.setRunning(true, e.topic);
        for (const ag of Object.values(agents)) ag.goTo('whiteboard', STATES.MEETING);
        agents.director.say(`📣 Kickoff: ${e.topic}`, 6000);
        // after the kickoff huddle, anyone not yet assigned drifts back to their desk
        setTimeout(() => Object.values(agents).forEach((ag) => {
          const huddling = ag.state === STATES.MEETING || (ag.state === STATES.WALKING && ag.pending?.state === STATES.MEETING);
          if (ag.key !== 'director' && huddling && ag.zone === 'whiteboard') ag.goTo('desk', STATES.IDLE);
        }), 9000);
      } else if (e.status === 'done') {
        ui.setRunning(false);
        leaveScreening();
        for (const ag of Object.values(agents)) { ag.goTo('whiteboard', STATES.MEETING); setTimeout(() => ag.cheer(), 2500 + Math.random() * 500); }
        agents.director.say('🎉 Video staged! Great work, team.', 7000);
        setTimeout(() => Object.values(agents).forEach((ag) => ag.goTo('desk', STATES.IDLE)), 12000);
        if (e.tokens) { tokens = e.tokens; ui.setTokens(tokens, e.cost); }
        ui.toast(e.summary, 8000);
      } else if (e.status === 'error' || e.status === 'stopped') {
        ui.setRunning(false); ui.toast(e.summary, 8000); agents.director.say(`⚠ ${e.summary}`, 6000);
      } else if (e.status === 'init') ui.toast(e.summary);
      break;

    case 'prompt':
      agents.director.goTo('whiteboard', STATES.MEETING);
      agents.director.say('📝 New request!');
      break;

    case 'agent_start':
      a.currentTask = 'Starting…';
      if (a.key !== 'director') a.goTo('desk', STATES.WORKING);
      a.say('On it! 💪');
      break;

    case 'agent_stop':
      a.currentTask = 'Handed off';
      if (a.key === 'qa-reviewer') leaveScreening();
      a.say('Handoff ✅', 3000);
      a.goTo('coffee', STATES.IDLE);
      setTimeout(() => { if (a.state === STATES.IDLE) a.goTo('desk', STATES.IDLE); }, 9000);
      break;

    case 'tool_start': {
      a.currentTask = e.summary;
      a.say(e.summary, 3200);
      if (e.target && agents[e.target]) {
        // Director delegates: brief at the whiteboard, target heads to their desk.
        agents.director.goTo('whiteboard', STATES.MEETING);
        agents[e.target].say('📥 Got the brief', 2500);
        agents[e.target].currentTask = 'Assigned: ' + e.summary.replace(/^Assigning [^:]+: /, '');
        if (agents[e.target].state !== STATES.WORKING) agents[e.target].goTo('desk', STATES.WORKING);
      } else if (e.zone === 'screening') {
        enterScreening(a);
      } else if (a.key === 'director') {
        if (e.zone === 'whiteboard') a.goTo('whiteboard', STATES.MEETING);
        else if (a.zone !== 'desk' || a.state !== STATES.WORKING) a.goTo('desk', STATES.WORKING);
      } else if (a.zone === 'screening' && a.state === STATES.QA) {
        // stay in screening room while QA keeps inspecting
      } else if (a.state !== STATES.WORKING && a.state !== STATES.WALKING) {
        a.goTo('desk', STATES.WORKING);
      }
      break;
    }
    case 'tool_end':
      if (e.error) a.say(e.summary, 3000);
      break;

    case 'narration':
      a.say(e.summary, Math.min(9000, 2500 + e.summary.length * 40));
      a.currentTask = e.summary;
      break;

    case 'notification':
      agents.director.say(`🔔 ${e.summary}`, 5000);
      break;

    case 'stop':
      if (agents.director.state !== STATES.MEETING) agents.director.goTo('desk', STATES.IDLE);
      break;

    case 'usage': {
      const prev = lastUsageAgent.total || { input: 0, output: 0 };
      const delta = (e.tokens.input - prev.input) + (e.tokens.output - prev.output);
      if (delta > 0) a.tokens += delta;
      lastUsageAgent.total = e.tokens;
      tokens = e.tokens; ui.setTokens(tokens);
      break;
    }
  }
}

function applyBoard(board) {
  const firstOpen = board.stages.findIndex((s) => !s.done);
  office.whiteboard.redraw({ ...board, current: board.active === 'none' ? -1 : firstOpen });
  ui.renderStages(board);
}

const socket = new SocketClient({ onEvent: handle, onStatus: (s) => ui.setConnection(s) });
socket.connect();
if (new URLSearchParams(location.search).has('demo')) { ui.setConnection('demo'); socket.setDemo(true); }
window.office = { agents, handle, socket, office }; // handy for console debugging

// ───────────────────────────── loop ─────────────────────────────
const timer = new THREE.Timer();
const tmp = new THREE.Vector3();
renderer.setAnimationLoop((now) => {
  timer.update(now);
  const dt = Math.min(timer.getDelta(), 0.1);
  const t = timer.getElapsed();
  for (const a of Object.values(agents)) a.update(dt);
  office.screening.tick(t, dt);
  if (follow && selected) {
    tmp.copy(selected.group.position).setY(1);
    controls.target.lerp(tmp, Math.min(1, dt * 3));
  }
  controls.update();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  labelRenderer.setSize(innerWidth, innerHeight);
});

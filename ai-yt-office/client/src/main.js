// AI YouTube Office – scene, render loop and event → animation choreography.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildOffice, ALL_AGENTS, AGENT_ORDER } from './officeMap.js';
import { AgentAvatar, STATES } from './AgentAvatar.js';
import { SocketClient } from './socketClient.js';
import { UIOverlay } from './uiOverlay.js';
import { VideoLibrary } from './videoLibrary.js';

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
for (const key of ALL_AGENTS) {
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
  onLibrary: () => { ui.flagNewVideo(false); library.open(lastProject); },
});
const library = new VideoLibrary(document.getElementById('hud'), { toast: (m, ms) => ui.toast(m, ms) });
let lastProject = null; // active project slug from the board (task_plan.md)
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
// Everything below is driven passively by hook events mapped to `action`s (shared/hookMapper.js):
//   to_desk (SubagentStart) · research (Read/Grep/Glob/Web*) · work (Write/Edit/Bash) · render (ffmpeg/Remotion)
//   review (QA media) · handoff (SubagentStop) · next_stage · dispatch / director / turn_end (main session)
// Handoff: the finishing agent carries its artifact to the War Room with a one-sentence bubble; the next desk walks
// over to receive it, then waits at its desk until its own SubagentStart / first tool call.
let handoff = null; // { from, artifact, fromHere, to, toHere, timer }
let tokensSeen = { input: 0, output: 0 };
const later = (ms, fn) => setTimeout(fn, ms);
const homeTask = (a) => (a.def.home ? 'At the Executive Desk' : 'Hanging out in the breakroom');

// ── The Director (main session) is embodied: Executive Desk ⇄ War Room whiteboard ──
const director = () => agents.director;
let briefingUntil = 0;   // while > now, the Director stays at the whiteboard briefing the team
let dirReturnTimer = null;
let running = false;
/** Director speaks (and the whiteboard flashes when they're standing at it). */
function dirSay(text, ms = 4500) {
  const d = director();
  d.say(text, ms);
  d.currentTask = text;
  if (d.zone === 'whiteboard') office.whiteboard.flash();
}
/** Walk the Director to the whiteboard and keep them there for `ms`, then back to the Executive Desk. */
function dirToBoard(ms = 6000, onArrive) {
  const d = director();
  clearTimeout(dirReturnTimer);
  const atBoard = d.zone === 'whiteboard';
  if (!atBoard) { d.setActivity(null); d.goTo('whiteboard', STATES.MEETING, { onArrive }); } else onArrive?.();
  dirReturnTimer = later(ms, dirBackToDesk);
}
function dirBackToDesk() {
  const d = director();
  // stay while briefing, receiving, or while a handoff is still being exchanged at the whiteboard
  if (d.inMeeting || handoff || Date.now() < briefingUntil) { dirReturnTimer = later(2500, dirBackToDesk); return; }
  d.goTo('desk', running ? STATES.WORKING : STATES.IDLE);
}
/** Kickoff: the Director walks to the whiteboard and briefs the whole team, who then return to the breakroom. */
function briefTeam(topic) {
  briefingUntil = Date.now() + 12000; // covers the first dispatch, so the Director assigns the Producer from the board
  dirSay(`📋 Briefing the team: ${topic}`, 3000);
  dirToBoard(12500, () => {
    dirSay(`Kickoff: ${topic}. Pia scripts, Eddie renders, Quinn screens, Chen packages.`, 6500);
  });
  for (const key of AGENT_ORDER) {
    const a = agents[key];
    if (a.started || a.inMeeting) continue;
    a.goTo('whiteboard', STATES.MEETING, { onArrive: () => a.faceToward(director().group.position) });
    later(8500, () => { if (!a.started && !a.inMeeting && a.zone === 'whiteboard') { a.currentTask = 'Briefed — waiting for an assignment'; a.goHome(); } });
  }
}

function resetOffice() {
  if (handoff) clearTimeout(handoff.timer);
  handoff = null;
  for (const a of Object.values(agents)) {
    a.inMeeting = false; a.started = false; clearTimeout(a.readyTimer); a.carry(null); a.setActivity(null);
    a.currentTask = homeTask(a); a.goHome();
  }
  clearTimeout(dirReturnTimer); briefingUntil = 0; running = false;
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
  if (to.key !== 'director') dirSay(`✔ ${from.def.name} → ${to.def.name}: ${artifact}`, 3500);
  later(1100, () => { from.carry(null); to.carry(artifact); to.say(to.key === 'director' ? 'Reviewing… 🧐' : 'Got it 👍', 2200); });
  later(2800, () => {
    from.inMeeting = false; from.currentTask = 'Break time ☕'; from.goHome();
    to.inMeeting = false; to.carry(null);
    if (to.key === 'director') { // final handoff: the Director reviews and signs off
      dirSay(`Signed off ✅ ${artifact} looks good.`, 4000);
      dirToBoard(5000);
    } else if (to.started) to.goToWork();
    else { // on deck: wait at the desk for the Director to actually start this subagent
      to.currentTask = 'Ready for the next stage';
      to.goTo('desk', STATES.IDLE, { onArrive: () => to.say('Ready when you are ✋', 2500) });
      clearTimeout(to.readyTimer);
      to.readyTimer = later(60000, () => { if (!to.started && to.state === STATES.IDLE) to.goHome(); });
    }
  });
}

/** Walk `a` to the War Room to receive the pending handoff. Returns false if there is nothing to receive. */
function receive(a) {
  if (!handoff || handoff.to || handoff.from === a || a.inMeeting || (a.isWorking && a.key !== 'director')) return false;
  const h = handoff;
  h.to = a;
  a.inMeeting = true;
  a.say('📥 Coming to the War Room', 2200);
  a.goTo('whiteboard', STATES.MEETING, { onArrive: () => { if (handoff === h) { h.toHere = true; tryExchange(); } } });
  return true;
}

/** SubagentStart: breakroom → desk (via the War Room if a handoff is waiting for this agent). */
function startDesk(a) {
  a.started = true;
  clearTimeout(a.readyTimer);
  if (a.inMeeting) return;          // already walking to a handoff; tryExchange sends it to work
  if (receive(a)) return;
  if (a.isWorking) return;
  a.say('Heading to my desk 💼', 2000);
  a.goToWork();
}

/** SubagentStop: carry the artifact to the War Room with a one-sentence handoff bubble; wait ≤15 s for the next desk. */
function finish(a, sentence, artifact = a.def.artifact) {
  if (handoff && !handoff.to) { clearTimeout(handoff.timer); handoff.from.inMeeting = false; handoff.from.carry(null); handoff.from.goHome(); }
  a.started = false;
  a.inMeeting = true;
  a.setActivity(null);
  a.currentTask = sentence || `Handing off ${artifact}`;
  a.carry(artifact);
  a.say(sentence || `Done! Taking ${artifact} to the War Room`, 4500);
  const h = { from: a, artifact, fromHere: false, to: null, toHere: false };
  h.timer = later(15000, () => {
    if (handoff === h && !h.to) { handoff = null; a.inMeeting = false; a.carry(null); a.goHome(); }
  });
  handoff = h;
  a.goTo('whiteboard', STATES.MEETING, { onArrive: () => { if (handoff === h) { h.fromHere = true; tryExchange(); } } });
}

/** What the finishing desk carries to the War Room (QA loop aware). */
function artifactFor(a, e) {
  if (a.key === 'qa-reviewer' && e.qaScore != null) {
    if (e.next === 'editor') return `qa_report.md · ${e.qaScore}/10 FIX`;
    return e.belowBar ? `⚠ below-bar ${e.qaScore}/10` : `approved ✅ ${e.qaScore}/10`;
  }
  if (a.key === 'editor' && a.fixPass) { a.fixPass = false; return 'draft.mp4 (fix pass)'; }
  return a.def.artifact;
}

const ACTIVITY_ACTIONS = new Set(['research', 'work', 'render', 'review', 'skill']);

function handle(e) {
  if (e.kind === 'hello') {
    (e.history || []).forEach((h) => { ui.logEvent(h); agents[h.agent]?.log(h); });
    if (e.board) applyBoard(e.board);
    if (e.pipeline?.running) ui.setRunning(true, e.pipeline.topic);
    return;
  }
  if (e.kind === 'board') return applyBoard(e.board);
  ui.logEvent(e);

  const a = agents[e.agent]; // undefined → the Director (main session), who speaks from the whiteboard
  if (a && e.kind !== 'usage') a.log(e);

  // ── pipeline lifecycle + stream-json extras (not hooks) ──
  if (e.kind === 'pipeline') {
    if (e.status === 'started') {
      ui.setRunning(true, e.topic);
      running = true;
      briefTeam(e.topic);
    } else if (e.status === 'done') {
      ui.setRunning(false);
      running = false;
      if (handoff) { clearTimeout(handoff.timer); handoff = null; }
      clearTimeout(dirReturnTimer);
      later(600, () => dirSay('🎉 Video staged and signed off. Great work, team!', 7000));
      for (const ag of Object.values(agents)) {
        ag.inMeeting = false; ag.started = false; ag.carry(null); ag.setActivity(null);
        ag.goTo('whiteboard', STATES.MEETING, { onArrive: () => later(300 + Math.random() * 400, () => ag.cheer()) });
      }
      later(11000, () => Object.values(agents).forEach((ag) => { ag.currentTask = homeTask(ag); ag.goHome(); }));
      if (e.tokens) ui.setTokens(e.tokens, e.cost);
      ui.toast(e.summary, 8000);
      // Live run finished: open the finished video once the celebration has started.
      if (e.source !== 'demo') {
        const slug = e.project && e.project !== 'none' ? e.project : lastProject;
        ui.flagNewVideo(true);
        later(5000, () => { ui.flagNewVideo(false); library.open(slug); });
      } else later(4000, () => ui.toast('Simulation only — no real video was made. Click 🎞️ Videos to watch real renders.', 6000));
    } else if (e.status === 'error' || e.status === 'stopped') {
      ui.setRunning(false); running = false; ui.toast(e.summary, 8000); dirSay(`⚠ ${e.summary}`, 6000);
    } else if (e.status === 'init') ui.toast(e.summary);
    return;
  }
  if (e.kind === 'narration') {
    const ms = Math.min(9000, 2500 + e.summary.length * 40);
    if (a) { a.say(e.summary, ms); a.currentTask = e.summary; } else dirSay(e.summary, ms);
    return;
  }
  if (e.kind === 'usage') {
    const delta = (e.tokens.input - tokensSeen.input) + (e.tokens.output - tokensSeen.output);
    if (a && delta > 0) a.tokens += delta;
    tokensSeen = e.tokens;
    ui.setTokens(e.tokens);
    return;
  }
  if (e.kind === 'notification') { dirSay(`🔔 ${e.summary}`, 5000); return; }

  // ── hook actions ──
  switch (e.action) {
    case 'to_desk':
      if (a) startDesk(a);
      break;

    case 'handoff':
      if (a) finish(a, e.summary, artifactFor(a, e));
      break;

    case 'next_stage':
      // The Director reviews every handoff at the whiteboard; the last one (no next desk) is handed to the Director.
      dirToBoard(9000);
      dirSay(e.summary, 4500);
      if (e.loop && agents.editor) agents.editor.fixPass = true;
      later(700, () => receive(agents[e.next] || director()));
      break;

    case 'dispatch': {
      const t = agents[e.target];
      const task = e.summary.replace(/^Assigning [^:]+: /, '');
      dirToBoard(6000);
      dirSay(t ? `Assigning ${t.def.name}: ${task}` : e.summary, 4000);
      if (t) {
        t.currentTask = `Assigned: ${task}`;
        // Movement waits for SubagentStart; fall back if a CLI build doesn't emit it.
        later(4000, () => { if (!t.started) startDesk(t); });
      }
      break;
    }

    case 'director': {
      // The Director's own tool calls (plan edits, reading reports): work at the Executive Desk unless briefing/reviewing.
      const d = director();
      d.say(e.summary, 3000); d.currentTask = e.summary;
      if (e.activity && e.activity !== 'skill') d.setActivity(e.activity);
      const busy = d.inMeeting || Date.now() < briefingUntil || d.zone === 'whiteboard';
      if (!busy && !d.isWorking && d.state !== STATES.WALKING) d.goTo('desk', STATES.WORKING);
      break;
    }

    case 'turn_end':
      dirSay(e.summary.replace(/^Director: /, ''), 3500);
      break;

    case 'tool_done':
      if (a && e.error) a.say(e.summary, 3000);
      break;

    default:
      if (a && ACTIVITY_ACTIONS.has(e.action)) {
        if (e.action !== 'skill') a.setActivity(e.action);
        a.say(e.summary, 3000);
        a.currentTask = e.summary;
        if (!a.inMeeting && !a.isWorking && a.state !== STATES.WALKING) { a.started = true; a.goToWork(); }
      }
  }
}

function applyBoard(board) {
  if (board.active && board.active !== 'none') lastProject = board.active;
  if (library.isOpen && board.status === 'staged') library.refresh(library.current);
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

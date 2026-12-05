// Stylized office worker: body + role badge, state machine, A* path following, speech bubbles, carried artifacts.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

const ACTIVITY_LABEL = { research: '🔎 researching', work: '⌨️ typing', render: '🎞️ rendering', review: '👀 reviewing' };

export const STATES = Object.freeze({ IDLE: 'IDLE', WALKING: 'WALKING', WORKING: 'WORKING', MEETING: 'MEETING', REVIEWING: 'REVIEWING' });
const STATE_COLORS = { IDLE: 0x868e96, WALKING: 0x74c0fc, WORKING: 0x51cf66, MEETING: 0xfcc419, REVIEWING: 0xb197fc };
const WALK_SPEED = 3.4; // units / s
const TURN_SPEED = 8;

export const AGENT_DEFS = {
  director: {
    name: 'Dana', role: 'Director', zone: "Zone 5 · Director's Corner", badge: 'D', color: 0xfcc419, hair: 0x2b2b2b, accessory: 'beret',
    workState: 'WORKING', skill: 'yt-pipeline-orchestrator', artifact: 'brief.md', home: 'desk',
  },
  producer: {
    name: 'Pia', role: 'Producer', zone: 'Zone 1 · Strategy & Script', badge: 'P', color: 0xff8a5b, hair: 0x7a3e1d, accessory: 'glasses',
    workState: 'WORKING', skill: 'yt-script-and-package', artifact: 'script.md',
  },
  editor: {
    name: 'Eddie', role: 'Editor', zone: 'Zone 2 · Production & Render', badge: 'E', color: 0x4dabf7, hair: 0x111111, accessory: 'headphones',
    workState: 'WORKING', skill: 'yt-video-production', artifact: 'draft.mp4',
  },
  'qa-reviewer': {
    name: 'Quinn', role: 'QA Reviewer', zone: 'Zone 3 · Screening Room', badge: 'QA', color: 0xb197fc, hair: 0xd9a441, accessory: 'glasses',
    workState: 'REVIEWING', skill: 'yt-qa-screening', artifact: 'approved ✅',
  },
  'channel-manager': {
    name: 'Chen', role: 'Channel Manager', zone: 'Zone 4 · Publishing & Analytics', badge: 'CM', color: 0x51cf66, hair: 0x3b2a20, accessory: 'cap',
    workState: 'WORKING', skill: 'office-status-narration', artifact: 'upload_package/',
  },
};

const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const lerpAngle = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };

function badgeTexture(text, color) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(64, 64, 62, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = hex(color); ctx.beginPath(); ctx.arc(64, 64, 52, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `bold ${text.length > 1 ? 50 : 68}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 68);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class AgentAvatar {
  /** @param {string} key  @param {{spot:Function, findPath:Function, setWorking:Function}} office */
  constructor(key, office) {
    this.key = key;
    this.def = AGENT_DEFS[key];
    this.office = office;
    this.state = STATES.IDLE;
    this.zone = 'breakroom';
    this.path = [];
    this.pending = null; // {state, face, sit, onArrive}
    this.inMeeting = false;
    this.started = false;   // true between SubagentStart and SubagentStop
    this.activity = null;   // research | work | render | review (sub-pose while WORKING/REVIEWING)
    // inspector data
    this.currentTask = 'Hanging out in the breakroom';
    this.currentTool = null;
    this.activeSkill = this.def.skill;
    this.toolCounts = {};
    this.recent = [];
    this.speech = [];
    this.files = new Set();
    this.tokens = 0;

    this.t = Math.random() * 10;
    this.idleTimer = Math.random() * 10;
    this.breakVariant = 0;
    this.sitAmount = 0;
    this.sitTarget = 0;
    this.celebrate = 0;

    this.group = new THREE.Group();
    this.group.userData.agentKey = key;
    this.buildBody();
    this.buildLabels();

    const home = office.spot(this.def.home || 'breakroom', key);
    this.group.position.copy(home.pos);
    this.group.rotation.y = this.targetFace = home.face;
    this.zone = this.def.home || 'breakroom';
    this.sitAmount = this.sitTarget = home.sit ? 1 : 0;
    if (this.def.home) this.currentTask = 'At the Executive Desk';
  }

  // ───────────────── geometry ─────────────────
  buildBody() {
    const { color, hair, accessory } = this.def;
    const skin = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.7 });
    const shirt = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2f3542, roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4 });
    const hairMat = new THREE.MeshStandardMaterial({ color: hair, roughness: 0.9 });
    this.pickables = [];
    const add = (mesh, parent = this.body) => { mesh.castShadow = true; parent.add(mesh); this.pickables.push(mesh); return mesh; };

    this.body = new THREE.Group();
    this.group.add(this.body);
    this.legs = [-0.12, 0.12].map((x) => {
      const pivot = new THREE.Group(); pivot.position.set(x, 0.62, 0); this.body.add(pivot);
      add(new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 4, 8), pants), pivot).position.y = -0.3;
      add(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.24), dark), pivot).position.set(0, -0.58, 0.04);
      return pivot;
    });
    this.torso = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 6, 12), shirt));
    this.torso.position.y = 0.98;
    // role badge on the chest (front) and back
    const badgeMat = new THREE.MeshBasicMaterial({ map: badgeTexture(this.def.badge, color), transparent: true });
    for (const [z, ry] of [[0.245, 0], [-0.245, Math.PI]]) {
      const b = add(new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), badgeMat));
      b.position.set(0, 1.05, z); b.rotation.y = ry;
    }
    this.arms = [-0.32, 0.32].map((x) => {
      const pivot = new THREE.Group(); pivot.position.set(x, 1.22, 0); this.body.add(pivot);
      add(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.38, 4, 8), shirt), pivot).position.y = -0.24;
      add(new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), skin), pivot).position.y = -0.48;
      return pivot;
    });
    this.head = new THREE.Group(); this.head.position.y = 1.55; this.body.add(this.head);
    add(new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 16), skin), this.head);
    const hairCap = add(new THREE.Mesh(new THREE.SphereGeometry(0.255, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat), this.head);
    hairCap.rotation.x = -0.25; hairCap.position.set(0, 0.02, -0.02);
    for (const x of [-0.085, 0.085]) add(new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), dark), this.head).position.set(x, 0.02, 0.215);
    const smile = add(new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.012, 6, 12, Math.PI), dark), this.head);
    smile.position.set(0, -0.07, 0.215); smile.rotation.z = Math.PI;

    if (accessory === 'glasses') {
      for (const x of [-0.085, 0.085]) add(new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 16), dark), this.head).position.set(x, 0.02, 0.235);
    } else if (accessory === 'headphones') {
      add(new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.025, 6, 20, Math.PI), dark), this.head).position.y = 0.02;
      for (const x of [-0.26, 0.26]) { const cup = add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 12), dark), this.head); cup.rotation.z = Math.PI / 2; cup.position.set(x, 0, 0); }
    } else if (accessory === 'beret') {
      const beret = add(new THREE.Mesh(new THREE.SphereGeometry(0.25, 20, 10), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 })), this.head);
      beret.scale.set(1.12, 0.38, 1.12); beret.position.set(0.04, 0.2, -0.02); beret.rotation.z = -0.22;
      const stalk = add(new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.05, 6), dark), this.head); stalk.position.set(0.03, 0.3, -0.02);
    } else if (accessory === 'cap') {
      const brim = add(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.025, 16, 1, false, 0, Math.PI), shirt), this.head);
      brim.position.set(0, 0.13, 0.12); brim.rotation.y = -Math.PI / 2;
    }

    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 32), new THREE.MeshBasicMaterial({ color: STATE_COLORS.IDLE, transparent: true, opacity: 0.85 }));
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.02;
    this.group.add(this.ring);
    this.selectRing = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.62, 32), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.selectRing.rotation.x = -Math.PI / 2; this.selectRing.position.y = 0.02; this.selectRing.visible = false;
    this.group.add(this.selectRing);
  }

  buildLabels() {
    const tag = document.createElement('div');
    tag.className = 'agent-tag';
    tag.innerHTML = `<span class="badge" style="background:${hex(this.def.color)}">${this.def.badge}</span><b>${this.def.name}</b><span class="st">IDLE</span>`;
    this.tagEl = tag;
    const tagObj = new CSS2DObject(tag); tagObj.position.set(0, 2.1, 0); this.group.add(tagObj);

    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = `bubble ${this.key === 'director' ? 'director ' : ''}hidden`;
    const b = new CSS2DObject(this.bubbleEl); b.position.set(0, 2.5, 0); this.group.add(b);

    this.carryEl = document.createElement('div');
    this.carryEl.className = 'carry hidden';
    const c = new CSS2DObject(this.carryEl); c.position.set(0.45, 1.25, 0); this.group.add(c);
  }

  // ───────────────── behaviour API ─────────────────
  say(text, ms = 3500) {
    if (!text) return;
    this.bubbleEl.textContent = text;
    this.bubbleEl.classList.remove('hidden');
    this.bubbleEl.style.animation = 'none'; void this.bubbleEl.offsetWidth; this.bubbleEl.style.animation = '';
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => this.bubbleEl.classList.add('hidden'), ms);
    this.speech.unshift({ ts: new Date().toISOString(), text });
    if (this.speech.length > 40) this.speech.pop();
    this.onChange?.(this);
  }

  /** Show (or clear) the artifact this agent is carrying to a handoff. */
  carry(artifact) {
    this.carrying = artifact || null;
    this.carryEl.textContent = artifact ? `📄 ${artifact}` : '';
    this.carryEl.classList.toggle('hidden', !artifact);
  }

  /** Sub-pose while working, set by hook actions: research (Read/Grep/Glob), work (Write/Edit/Bash), render (ffmpeg/Remotion). */
  setActivity(activity) {
    this.activity = activity;
    this.office.setActivity?.(this.key, activity);
    this.updateTag();
  }

  updateTag() {
    const working = this.state === STATES.WORKING || this.state === STATES.REVIEWING;
    this.tagEl.querySelector('.st').textContent = working && this.activity ? `${this.state} · ${ACTIVITY_LABEL[this.activity]}` : this.state;
  }

  setState(s) {
    const wasWorking = this.state === STATES.WORKING || this.state === STATES.REVIEWING;
    this.state = s;
    this.ring.material.color.setHex(STATE_COLORS[s]);
    this.tagEl.dataset.state = s;
    this.updateTag();
    const working = s === STATES.WORKING || s === STATES.REVIEWING;
    if (working !== wasWorking) this.office.setWorking(this.key, working);
    this.onChange?.(this);
  }

  /** Walk to a zone ('desk' | 'whiteboard' | 'screening' | 'breakroom') and enter `arriveState`; onArrive fires on arrival. */
  goTo(zone, arriveState, { onArrive, variant = 0 } = {}) {
    const s = this.office.spot(zone, this.key, variant);
    this.zone = zone;
    this.idleTimer = 0;
    if (this.group.position.distanceTo(s.pos) < 0.15) {
      this.targetFace = s.face; this.sitTarget = s.sit ? 1 : 0;
      this.setState(arriveState);
      onArrive?.();
      return;
    }
    this.path = this.office.findPath(this.group.position.clone(), s.pos);
    this.pending = { state: arriveState, face: s.face, sit: !!s.sit, onArrive };
    this.sitTarget = 0;
    this.setState(STATES.WALKING);
  }

  goToWork(opts) { this.goTo('desk', STATES[this.def.workState], opts); }
  goHome(opts) { this.goTo(this.def.home || 'breakroom', STATES.IDLE, opts); }
  get isWorking() { return this.state === STATES.WORKING || this.state === STATES.REVIEWING; }

  faceToward(v) { this.targetFace = Math.atan2(v.x - this.group.position.x, v.z - this.group.position.z); }

  log(evt) {
    this.recent.unshift(evt);
    if (this.recent.length > 30) this.recent.pop();
    if (evt.kind === 'tool_start') {
      if (evt.tool) this.toolCounts[evt.tool] = (this.toolCounts[evt.tool] || 0) + 1;
      this.currentTool = { tool: evt.tool, summary: evt.summary, ts: evt.ts };
      if (evt.skill) this.activeSkill = evt.skill;
      if (evt.file && /^(Write|Edit|MultiEdit)$/.test(evt.tool)) this.files.add(evt.file);
    }
    if (evt.kind === 'tool_end' && this.currentTool?.tool === evt.tool) this.currentTool = { ...this.currentTool, done: true };
    this.onChange?.(this);
  }

  setSelected(v) { this.selectRing.visible = v; this.tagEl.classList.toggle('selected', v); }
  cheer() { this.celebrate = 2.2; }

  // ───────────────── per-frame ─────────────────
  update(dt) {
    this.t += dt;
    const g = this.group;
    if (this.state === STATES.WALKING && this.path.length) {
      const next = this.path[0];
      const to = new THREE.Vector3(next.x - g.position.x, 0, next.z - g.position.z);
      const dist = to.length(), step = WALK_SPEED * dt;
      if (dist <= step) { g.position.set(next.x, 0, next.z); this.path.shift(); }
      else { to.normalize(); g.position.addScaledVector(to, step); this.targetFace = Math.atan2(to.x, to.z); }
      if (!this.path.length && this.pending) {
        const p = this.pending; this.pending = null;
        this.targetFace = p.face; this.sitTarget = p.sit ? 1 : 0;
        this.setState(p.state);
        p.onArrive?.();
      }
    }
    g.rotation.y = lerpAngle(g.rotation.y, this.targetFace, Math.min(1, dt * TURN_SPEED));
    this.sitAmount += (this.sitTarget - this.sitAmount) * Math.min(1, dt * 6);
    this.animatePose(dt);

    // Ambient life in the breakroom: shuffle between spots, sip coffee.
    if (this.state === STATES.IDLE && this.zone === 'breakroom') {
      this.idleTimer += dt;
      if (this.idleTimer > 18 + Math.random() * 30) {
        this.breakVariant = 1 - this.breakVariant;
        this.goHome({ variant: this.breakVariant });
        if (Math.random() < 0.5) this.say(['☕ refill', 'stretching…', 'any new topics?', '🍩'][Math.floor(Math.random() * 4)], 2200);
      }
    }
  }

  animatePose(dt) {
    const t = this.t, sit = this.sitAmount;
    const [lL, lR] = this.legs, [aL, aR] = this.arms;
    let bodyY = 0, legSwing = 0, armL = 0, armR = 0, headYaw = 0, armRz = 0, headPitch = 0;
    switch (this.state) {
      case STATES.WALKING:
        legSwing = Math.sin(t * 10) * 0.6; armL = -legSwing * 0.8; armR = legSwing * 0.8;
        bodyY = Math.abs(Math.sin(t * 10)) * 0.05;
        break;
      case STATES.WORKING:
        if (this.activity === 'research') { // reading the reference screen: hand on chin, slow scroll, head scanning
          armL = -1.0 + Math.sin(t * 2) * 0.05; armR = -2.0; armRz = 0.45;
          headYaw = Math.sin(t * 0.9) * 0.25; headPitch = 0.18;
        } else if (this.activity === 'render') { // kicked off a render: quick bursts, then watching the progress bar
          const burst = Math.sin(t * 0.8) > 0.3;
          armL = -1.1 + (burst ? Math.sin(t * 26) * 0.14 : 0); armR = burst ? -1.1 + Math.sin(t * 26 + 1.7) * 0.14 : -0.5;
          headYaw = Math.sin(t * 0.5) * 0.06; bodyY = burst ? 0 : Math.sin(t * 3) * 0.01;
        } else { // typing
          armL = -1.1 + Math.sin(t * 22) * 0.12; armR = -1.1 + Math.sin(t * 22 + 1.7) * 0.12;
          headYaw = Math.sin(t * 1.3) * 0.08;
        }
        break;
      case STATES.MEETING: // gesturing
        armL = Math.sin(t * 2.2) * 0.25 - 0.2; armR = -0.6 + Math.sin(t * 3.1) * 0.5;
        headYaw = Math.sin(t * 1.7) * 0.15;
        break;
      case STATES.REVIEWING: // chin on hand
        armR = -2.1; armRz = 0.5; armL = -0.4; headYaw = 0.12 + Math.sin(t * 0.8) * 0.05;
        break;
      default: // idle: coffee in hand, breathing
        bodyY = Math.sin(t * 2) * 0.01;
        armL = Math.sin(t * 1.5) * 0.05; armR = -0.9 + Math.max(0, Math.sin(t * 0.7)) * -0.6;
        headYaw = Math.sin(t * 0.6) * 0.15;
    }
    if (this.carrying && this.state !== STATES.WORKING) armR = -1.3; // holding the artifact forward
    if (this.celebrate > 0) { this.celebrate -= dt; bodyY += Math.abs(Math.sin(this.celebrate * 9)) * 0.35; armL = armR = -2.8; }
    this.body.position.y = bodyY - sit * 0.17;
    lL.rotation.x = legSwing - sit * 1.45; lR.rotation.x = -legSwing - sit * 1.45;
    aL.rotation.x = armL; aR.rotation.x = armR; aR.rotation.z = armRz;
    this.head.rotation.y = headYaw;
    this.head.rotation.x = headPitch;
    this.ring.scale.setScalar(this.isWorking ? 1 + Math.sin(t * 4) * 0.06 : 1);
  }
}

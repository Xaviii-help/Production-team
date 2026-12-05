// Stylized office worker with a small state machine, path following and speech bubbles.
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

export const STATES = Object.freeze({ IDLE: 'IDLE', WALKING: 'WALKING', WORKING: 'WORKING', MEETING: 'MEETING', QA: 'QA' });
const STATE_COLORS = { IDLE: 0x868e96, WALKING: 0x74c0fc, WORKING: 0x51cf66, MEETING: 0xfcc419, QA: 0xb197fc };
const WALK_SPEED = 3.4; // units / s
const TURN_SPEED = 8;

export const AGENT_DEFS = {
  director: { name: 'Dana', role: 'Director (Orchestrator)', color: 0xf5b942, hair: 0x2b2118, accessory: 'headset' },
  producer: { name: 'Pia', role: 'Producer · Desk 1', color: 0xff6b6b, hair: 0x7a3e1d, accessory: 'glasses' },
  editor: { name: 'Eddie', role: 'Editor · Desk 2', color: 0x4dabf7, hair: 0x111111, accessory: 'headphones' },
  'qa-reviewer': { name: 'Quinn', role: 'QA Reviewer · Desk 3', color: 0xb197fc, hair: 0xd9a441, accessory: 'glasses' },
  'channel-manager': { name: 'Chen', role: 'Channel Manager · Desk 4', color: 0x51cf66, hair: 0x3b2a20, accessory: 'cap' },
};

const lerpAngle = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };

export class AgentAvatar {
  /** @param {string} key  @param {{spot:Function, findPath:Function, desks:object}} office */
  constructor(key, office) {
    this.key = key;
    this.def = AGENT_DEFS[key];
    this.office = office;
    this.state = STATES.IDLE;
    this.zone = 'desk';
    this.path = [];
    this.pending = null; // {state, face, sit}
    this.currentTask = 'Waiting for work';
    this.toolCounts = {};
    this.recent = [];
    this.tokens = 0;
    this.t = Math.random() * 10;
    this.idleTimer = 0;
    this.sitAmount = 0;
    this.celebrate = 0;

    this.group = new THREE.Group();
    this.group.userData.agentKey = key;
    this.buildBody();
    this.buildLabels();

    const home = office.spot('desk', key);
    this.group.position.copy(home.pos);
    this.group.rotation.y = home.face;
    this.targetFace = home.face;
    this.sitTarget = 1;
  }

  // ───────────────── geometry ─────────────────
  buildBody() {
    const { color, hair, accessory } = this.def;
    const skin = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.7 });
    const shirt = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2f3542, roughness: 0.8 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4 });
    const hairMat = new THREE.MeshStandardMaterial({ color: hair, roughness: 0.9 });
    const add = (mesh, parent = this.body) => { mesh.castShadow = true; parent.add(mesh); this.pickables.push(mesh); return mesh; };
    this.pickables = [];

    this.body = new THREE.Group();
    this.group.add(this.body);

    // legs pivot at hips
    this.legs = [-0.12, 0.12].map((x) => {
      const pivot = new THREE.Group(); pivot.position.set(x, 0.62, 0); this.body.add(pivot);
      const leg = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.42, 4, 8), pants), pivot);
      leg.position.y = -0.3;
      const shoe = add(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.24), dark), pivot);
      shoe.position.set(0, -0.58, 0.04);
      return pivot;
    });
    this.torso = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.42, 6, 12), shirt));
    this.torso.position.y = 0.98;
    // arms pivot at shoulders
    this.arms = [-0.32, 0.32].map((x) => {
      const pivot = new THREE.Group(); pivot.position.set(x, 1.22, 0); this.body.add(pivot);
      const arm = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.38, 4, 8), shirt), pivot);
      arm.position.y = -0.24;
      const hand = add(new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), skin), pivot);
      hand.position.y = -0.48;
      return pivot;
    });
    this.head = new THREE.Group(); this.head.position.y = 1.55; this.body.add(this.head);
    add(new THREE.Mesh(new THREE.SphereGeometry(0.24, 20, 16), skin), this.head);
    const hairCap = add(new THREE.Mesh(new THREE.SphereGeometry(0.255, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat), this.head);
    hairCap.rotation.x = -0.25; hairCap.position.set(0, 0.02, -0.02);
    for (const x of [-0.085, 0.085]) {
      const eye = add(new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), dark), this.head);
      eye.position.set(x, 0.02, 0.215);
    }
    const smile = add(new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.012, 6, 12, Math.PI), dark), this.head);
    smile.position.set(0, -0.07, 0.215); smile.rotation.z = Math.PI;

    if (accessory === 'glasses') {
      for (const x of [-0.085, 0.085]) {
        const lens = add(new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 6, 16), dark), this.head);
        lens.position.set(x, 0.02, 0.235);
      }
    } else if (accessory === 'headphones' || accessory === 'headset') {
      const band = add(new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.025, 6, 20, Math.PI), dark), this.head);
      band.position.y = 0.02;
      for (const x of [-0.26, 0.26]) {
        const cup = add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 12), dark), this.head);
        cup.rotation.z = Math.PI / 2; cup.position.set(x, 0, 0);
      }
      if (accessory === 'headset') {
        const mic = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.18, 2, 6), dark), this.head);
        mic.position.set(-0.2, -0.1, 0.12); mic.rotation.set(0.3, 0.9, 1.3);
      }
    } else if (accessory === 'cap') {
      const brim = add(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.025, 16, 1, false, 0, Math.PI), new THREE.MeshStandardMaterial({ color: this.def.color })), this.head);
      brim.position.set(0, 0.13, 0.12); brim.rotation.y = -Math.PI / 2;
    }

    // state ring + selection ring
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
    tag.innerHTML = `<span class="dot" style="background:#${this.def.color.toString(16).padStart(6, '0')}"></span><b>${this.def.name}</b> <span class="st">IDLE</span>`;
    this.tagEl = tag;
    this.tag = new CSS2DObject(tag);
    this.tag.position.set(0, 2.15, 0);
    this.group.add(this.tag);

    const bubble = document.createElement('div');
    bubble.className = 'bubble hidden';
    this.bubbleEl = bubble;
    this.bubble = new CSS2DObject(bubble);
    this.bubble.position.set(0, 2.55, 0);
    this.group.add(this.bubble);
  }

  // ───────────────── behaviour API ─────────────────
  say(text, ms = 3500) {
    if (!text) return;
    this.bubbleEl.textContent = text;
    this.bubbleEl.classList.remove('hidden');
    clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => this.bubbleEl.classList.add('hidden'), ms);
  }

  setState(s) {
    this.state = s;
    this.ring.material.color.setHex(STATE_COLORS[s]);
    this.tagEl.querySelector('.st').textContent = s;
    this.tagEl.dataset.state = s;
    const desk = this.office.desks[this.key];
    if (desk) desk.screenMat.emissiveIntensity = s === STATES.WORKING && this.zone === 'desk' ? 0.9 : 0.15;
    this.onChange?.(this);
  }

  /** Walk to a named zone ('desk' | 'whiteboard' | 'screening' | 'coffee' | 'visit') then enter `arriveState`. */
  goTo(zone, arriveState, { target } = {}) {
    const s = this.office.spot(zone, target || this.key);
    this.zone = zone;
    const here = this.group.position;
    if (here.distanceTo(s.pos) < 0.15) {
      this.targetFace = s.face; this.sitTarget = s.sit ? 1 : 0;
      this.setState(arriveState);
      return;
    }
    this.path = this.office.findPath(here.clone(), s.pos);
    this.pending = { state: arriveState, face: s.face, sit: !!s.sit };
    this.sitTarget = 0;
    this.idleTimer = 0;
    this.setState(STATES.WALKING);
  }

  log(evt) {
    this.recent.unshift(evt);
    if (this.recent.length > 25) this.recent.pop();
    if (evt.tool && evt.kind === 'tool_start') this.toolCounts[evt.tool] = (this.toolCounts[evt.tool] || 0) + 1;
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
      const dist = to.length();
      const step = WALK_SPEED * dt;
      if (dist <= step) {
        g.position.set(next.x, 0, next.z);
        this.path.shift();
      } else {
        to.normalize();
        g.position.addScaledVector(to, step);
        this.targetFace = Math.atan2(to.x, to.z);
      }
      if (!this.path.length && this.pending) {
        const p = this.pending; this.pending = null;
        this.targetFace = p.face; this.sitTarget = p.sit ? 1 : 0;
        this.setState(p.state);
      }
    }
    g.rotation.y = lerpAngle(g.rotation.y, this.targetFace, Math.min(1, dt * TURN_SPEED));
    this.sitAmount += (this.sitTarget - this.sitAmount) * Math.min(1, dt * 6);
    this.animatePose(dt);

    // Ambient life: idle agents occasionally grab coffee and come back.
    if (this.state === STATES.IDLE) {
      this.idleTimer += dt;
      if (this.idleTimer > 25 + Math.random() * 40) {
        this.idleTimer = 0;
        if (this.zone === 'coffee') this.goTo('desk', STATES.IDLE);
        else { this.goTo('coffee', STATES.IDLE); this.say(['☕ coffee run', 'stretching…', 'brb'][Math.floor(Math.random() * 3)], 2500); }
      }
    }
  }

  animatePose(dt) {
    const t = this.t;
    const sit = this.sitAmount;
    const [lL, lR] = this.legs, [aL, aR] = this.arms;
    let bodyY = 0, legSwing = 0, armL = 0, armR = 0, headTilt = 0;

    switch (this.state) {
      case STATES.WALKING:
        legSwing = Math.sin(t * 10) * 0.6;
        armL = -legSwing * 0.8; armR = legSwing * 0.8;
        bodyY = Math.abs(Math.sin(t * 10)) * 0.05;
        break;
      case STATES.WORKING: // typing
        armL = -1.1 + Math.sin(t * 22) * 0.12; armR = -1.1 + Math.sin(t * 22 + 1.7) * 0.12;
        headTilt = Math.sin(t * 1.3) * 0.08;
        break;
      case STATES.MEETING: // gesturing
        armL = Math.sin(t * 2.2) * 0.25 - 0.2; armR = -0.6 + Math.sin(t * 3.1) * 0.5;
        headTilt = Math.sin(t * 1.7) * 0.15;
        break;
      case STATES.QA: // chin on hand, watching
        armR = -2.1; armL = -0.4; headTilt = 0.12 + Math.sin(t * 0.8) * 0.05;
        break;
      default: // idle breathing
        bodyY = Math.sin(t * 2) * 0.01;
        armL = Math.sin(t * 1.5) * 0.05; armR = -armL;
        headTilt = Math.sin(t * 0.6) * 0.1;
    }
    if (this.celebrate > 0) {
      this.celebrate -= dt;
      bodyY += Math.abs(Math.sin(this.celebrate * 9)) * 0.35;
      armL = armR = -2.8;
    }
    // sitting: lower hips, bend legs forward
    this.body.position.y = bodyY - sit * 0.17;
    lL.rotation.x = legSwing - sit * 1.45; lR.rotation.x = -legSwing - sit * 1.45;
    aL.rotation.x = armL; aR.rotation.x = armR;
    if (this.state === STATES.QA) aR.rotation.z = 0.5; else aR.rotation.z = 0;
    this.head.rotation.y = headTilt;
    this.ring.scale.setScalar(this.state === STATES.WORKING || this.state === STATES.QA ? 1 + Math.sin(t * 4) * 0.06 : 1);
  }
}

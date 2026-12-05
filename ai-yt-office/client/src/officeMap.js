// Office floor plan: themed zones, props, floating zone labels and an A* nav grid.
//
//   back wall (z=-10):  corkboard (Zone 1)        whiteboard (War Room)        │ Screening Room (Zone 3)
//                       Producer desk                meeting table             │  couch → wall screen
//                                                                              └──────────────
//   Breakroom ☕          Editor desk + render tower (Zone 2)           Channel desk + analytics wall (Zone 4)
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { DEFAULT_STAGES } from '../../shared/hookMapper.js';

const ROOM = { x0: -15, z0: -10, w: 30, d: 20 };
const CELL = 0.5;
const GW = ROOM.w / CELL;
const GH = ROOM.d / CELL;

/** The four production desks (meeting fan order). The Director is the 5th role with its own Executive Desk. */
export const AGENT_ORDER = ['producer', 'editor', 'qa-reviewer', 'channel-manager'];
export const ALL_AGENTS = ['director', ...AGENT_ORDER];
const AGENT_COLORS = { director: 0xfcc419, producer: 0xff8a5b, editor: 0x4dabf7, 'qa-reviewer': 0xb197fc, 'channel-manager': 0x51cf66 };

const DESKS = {
  producer: { x: -10, z: -5.5, label: 'STRATEGY & SCRIPT' },
  editor: { x: -3, z: 2.5, label: 'PRODUCTION & RENDER' },
  'channel-manager': { x: 9, z: 4.5, label: 'PUBLISHING & ANALYTICS' },
  // Zone 5: front of the room, seat facing -z with a straight sightline up the aisle to the War Room whiteboard.
  director: { x: 3.4, z: 6.7, label: 'EXECUTIVE DESK' },
};
const WAR_ROOM = { x: 0, z: -6.3 };
const BREAKROOM_SPOTS = [[-12.6, 6.1], [-12.6, 8.1], [-10.5, 5.7], [-9.0, 7.2], [-11.4, 8.7], [-8.6, 5.6], [-9.6, 8.6], [-11.9, 5.0]];

// ───────────────────────────── helpers ─────────────────────────────
const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts });
const M = {
  floor: mat(0x353a47, { roughness: 0.9 }),
  wall: mat(0x3a4050),
  desk: mat(0xc8a27a, { roughness: 0.55 }),
  metal: mat(0x222630, { metalness: 0.6, roughness: 0.4 }),
  chair: mat(0x1f2430),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x9fd3ff, transparent: true, opacity: 0.16, roughness: 0.05, side: THREE.DoubleSide }),
  frame: mat(0x111318, { metalness: 0.7, roughness: 0.3 }),
  plant: mat(0x3fa34d),
  pot: mat(0xd9d4cc),
  counter: mat(0x6b4f3a),
  sofa: mat(0x5b3f8f),
  cork: mat(0xb08455, { roughness: 1 }),
  rug: mat(0x394867, { roughness: 1 }),
};

function box(w, h, d, material, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Canvas-backed texture with a redraw(…args) helper. */
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const redraw = (...a) => { draw(ctx, w, h, ...a); tex.needsUpdate = true; };
  redraw();
  return { tex, redraw };
}

function screenMesh(w, h, tex, parent, x, y, z, rotY = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  m.position.set(x, y, z); m.rotation.y = rotY;
  parent.add(m);
  return m;
}

function zoneLabel(text, sub, x, y, z, parent, color) {
  const el = document.createElement('div');
  el.className = 'zone-label';
  el.style.setProperty('--c', `#${color.toString(16).padStart(6, '0')}`);
  el.innerHTML = `<b>${text}</b>${sub ? `<small>${sub}</small>` : ''}`;
  const o = new CSS2DObject(el);
  o.position.set(x, y, z);
  parent.add(o);
  return el;
}

/** Rising glow particles over an active workstation. */
function workParticles(color, parent, x, y, z) {
  const N = 36;
  const pos = new Float32Array(N * 3);
  const speed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = x + (Math.random() - 0.5) * 1.6;
    pos[i * 3 + 1] = y + Math.random() * 1.6;
    pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.6;
    speed[i] = 0.3 + Math.random() * 0.5;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.09, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  pts.visible = false;
  parent.add(pts);
  return {
    set visible(v) { pts.visible = v; },
    tick(dt) {
      if (!pts.visible) return;
      for (let i = 0; i < N; i++) {
        pos[i * 3 + 1] += speed[i] * dt;
        if (pos[i * 3 + 1] > y + 1.6) pos[i * 3 + 1] = y;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

// ───────────────────────────── nav grid + A* ─────────────────────────────
class NavGrid {
  constructor() { this.blocked = new Uint8Array(GW * GH); }
  idx(i, j) { return j * GW + i; }
  inside(i, j) { return i >= 0 && j >= 0 && i < GW && j < GH; }
  toCell(x, z) { return [Math.floor((x - ROOM.x0) / CELL), Math.floor((z - ROOM.z0) / CELL)]; }
  toWorld(i, j) { return new THREE.Vector3(ROOM.x0 + (i + 0.5) * CELL, 0, ROOM.z0 + (j + 0.5) * CELL); }
  isFree(i, j) { return this.inside(i, j) && !this.blocked[this.idx(i, j)]; }

  /** Block every cell whose centre lies inside the rect grown by `pad` (≈ avatar radius). */
  blockRect(xmin, zmin, xmax, zmax, pad = 0.35) {
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const p = this.toWorld(i, j);
      if (p.x > xmin - pad && p.x < xmax + pad && p.z > zmin - pad && p.z < zmax + pad) this.blocked[this.idx(i, j)] = 1;
    }
  }
  blockCircle(cx, cz, r, pad = 0.35) {
    for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
      const p = this.toWorld(i, j);
      if (Math.hypot(p.x - cx, p.z - cz) < r + pad) this.blocked[this.idx(i, j)] = 1;
    }
  }
  nearestFree(i, j) {
    if (this.isFree(i, j)) return [i, j];
    for (let r = 1; r < 12; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) === r && this.isFree(i + di, j + dj)) return [i + di, j + dj];
    }
    return [i, j];
  }

  /** 8-way A* (octile heuristic, no corner cutting) + line-of-sight smoothing. Returns world points ending at `to`. */
  findPath(from, to) {
    const [si, sj] = this.nearestFree(...this.toCell(from.x, from.z));
    const [ti, tj] = this.nearestFree(...this.toCell(to.x, to.z));
    const start = this.idx(si, sj), goal = this.idx(ti, tj);
    const g = new Float32Array(GW * GH).fill(Infinity);
    const f = new Float32Array(GW * GH).fill(Infinity);
    const came = new Int32Array(GW * GH).fill(-1);
    const closed = new Uint8Array(GW * GH);
    const h = (k) => { const dx = Math.abs((k % GW) - ti), dy = Math.abs(((k / GW) | 0) - tj); return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy); };
    const open = [start]; g[start] = 0; f[start] = h(start);
    while (open.length) {
      let bi = 0; for (let k = 1; k < open.length; k++) if (f[open[k]] < f[open[bi]]) bi = k;
      const cur = open[bi]; open[bi] = open[open.length - 1]; open.pop();
      if (cur === goal) break;
      closed[cur] = 1;
      const ci = cur % GW, cj = (cur / GW) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (!this.isFree(ni, nj)) continue;
        if (di && dj && (!this.isFree(ci + di, cj) || !this.isFree(ci, cj + dj))) continue;
        const n = this.idx(ni, nj);
        if (closed[n]) continue;
        const ng = g[cur] + (di && dj ? Math.SQRT2 : 1);
        if (ng < g[n]) { if (g[n] === Infinity) open.push(n); g[n] = ng; f[n] = ng + h(n); came[n] = cur; }
      }
    }
    if (came[goal] === -1 && goal !== start) return [to.clone()];
    const cells = [];
    for (let k = goal; k !== -1; k = came[k]) cells.push(k);
    cells.reverse();
    const pts = cells.map((k) => this.toWorld(k % GW, (k / GW) | 0));
    pts[0] = from.clone().setY(0);
    pts.push(to.clone().setY(0));
    return this.smooth(pts).slice(1);
  }
  lineFree(a, b) {
    const steps = Math.ceil(a.distanceTo(b) / (CELL * 0.5));
    for (let s = 1; s < steps; s++) {
      const p = a.clone().lerp(b, s / steps);
      if (!this.isFree(...this.toCell(p.x, p.z))) return false;
    }
    return true;
  }
  smooth(pts) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    let anchor = 0;
    for (let k = 2; k < pts.length; k++) if (!this.lineFree(pts[anchor], pts[k])) { out.push(pts[k - 1]); anchor = k - 1; }
    out.push(pts[pts.length - 1]);
    return out;
  }
}

// ───────────────────────────── shared desk base ─────────────────────────────
function deskBase(key, cfg, root, nav) {
  const g = new THREE.Group();
  g.position.set(cfg.x, 0, cfg.z);
  root.add(g);
  const W = 2.4, D = 1.2;
  box(W, 0.08, D, M.desk, 0, 0.76, 0, g);
  for (const [lx, lz] of [[-1.1, -0.5], [1.1, -0.5], [-1.1, 0.5], [1.1, 0.5]]) box(0.06, 0.74, 0.06, M.metal, lx, 0.37, lz, g);
  box(0.8, 0.03, 0.28, M.frame, 0, 0.815, 0.18, g); // keyboard
  const chair = new THREE.Group(); chair.position.set(0, 0, 1.05); g.add(chair);
  box(0.6, 0.08, 0.6, M.chair, 0, 0.48, 0, chair);
  box(0.6, 0.7, 0.08, M.chair, 0, 0.85, 0.3, chair);
  box(0.06, 0.45, 0.06, M.metal, 0, 0.23, 0, chair);
  const { tex } = canvasTexture(512, 64, (ctx, w, h) => {
    ctx.fillStyle = '#111318'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e9ecef'; ctx.font = 'bold 30px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(cfg.label, w / 2, h / 2);
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.22), new THREE.MeshBasicMaterial({ map: tex }));
  plate.position.set(0, 0.62, D / 2 + 0.01); g.add(plate);
  nav.blockRect(cfg.x - W / 2, cfg.z - D / 2, cfg.x + W / 2, cfg.z + D / 2, 0.3);
  return { g, seat: { pos: new THREE.Vector3(cfg.x, 0, cfg.z + 1.05), face: Math.PI, sit: true } };
}

function monitor(g, x, z, w, h, tex, rotY = 0) {
  const m = new THREE.Group(); m.position.set(x, 0, z); m.rotation.y = rotY; g.add(m);
  box(0.08, 0.3, 0.08, M.frame, 0, 0.95, 0, m);
  box(w + 0.08, h + 0.08, 0.05, M.frame, 0, 1.1 + h / 2, -0.03, m);
  screenMesh(w, h, tex, m, 0, 1.1 + h / 2, 0.0);
  return m;
}

// ── Zone 1: Producer — dual monitors, corkboard idea wall, warm lamp ──
function buildProducer(root, nav) {
  const cfg = DESKS.producer;
  const { g, seat } = deskBase('producer', cfg, root, nav);
  const scr = canvasTexture(256, 160, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = on ? '#fff8ec' : '#1b1f27'; ctx.fillRect(0, 0, w, h);
    if (!on) return;
    ctx.fillStyle = '#c2410c'; ctx.font = 'bold 16px system-ui'; ctx.fillText('script.md', 10, 22);
    const lines = 9, typed = Math.floor((t * 3) % (lines + 3));
    for (let i = 0; i < Math.min(lines, typed); i++) { ctx.fillStyle = i % 3 === 0 ? '#9a3412' : '#495057'; ctx.fillRect(10, 34 + i * 13, 60 + ((i * 53) % 170), 6); }
  });
  const scr2 = canvasTexture(256, 160, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = on ? '#0f172a' : '#1b1f27'; ctx.fillRect(0, 0, w, h);
    if (!on) return;
    ctx.fillStyle = '#fbbf24'; ctx.font = 'bold 15px system-ui'; ctx.fillText('🔎 research', 10, 22);
    for (let i = 0; i < 4; i++) { ctx.fillStyle = '#60a5fa'; ctx.fillRect(10, 36 + i * 30, 150, 7); ctx.fillStyle = '#64748b'; ctx.fillRect(10, 47 + i * 30, 200 - ((i + Math.floor(t)) % 4) * 25, 5); }
  });
  monitor(g, -0.55, -0.35, 1.0, 0.6, scr.tex, 0.18);
  monitor(g, 0.55, -0.35, 1.0, 0.6, scr2.tex, -0.18);
  // desk lamp
  box(0.05, 0.5, 0.05, M.metal, 1.0, 1.05, 0.25, g);
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.2, 16, 1, true), mat(0xffa94d, { emissive: 0xffa94d, emissiveIntensity: 0.6, side: THREE.DoubleSide }));
  shade.position.set(1.0, 1.32, 0.25); g.add(shade);
  const warm = new THREE.PointLight(0xffb46b, 4, 6, 1.6); warm.position.set(cfg.x, 2.4, cfg.z + 0.3); root.add(warm);

  // corkboard idea wall on the back wall
  const cork = new THREE.Group(); cork.position.set(cfg.x, 0, -9.95); root.add(cork);
  box(4.2, 2.4, 0.08, M.frame, 0, 2.1, 0, cork);
  box(4.0, 2.2, 0.06, M.cork, 0, 2.1, 0.03, cork);
  const noteColors = [0xffec99, 0xffc9c9, 0xa5d8ff, 0xb2f2bb, 0xffd8a8];
  const notes = [];
  for (let i = 0; i < 14; i++) {
    const n = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.36), mat(noteColors[i % 5], { roughness: 1 }));
    n.position.set(-1.7 + (i % 7) * 0.56, 2.65 - Math.floor(i / 7) * 0.9 - (i % 2) * 0.12, 0.07);
    n.rotation.z = (Math.random() - 0.5) * 0.25;
    cork.add(n); notes.push(n);
  }
  // red string connecting ideas
  const pts = notes.filter((_, i) => i % 3 === 0).map((n) => new THREE.Vector3(n.position.x, n.position.y + 0.1, 0.08));
  cork.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xe03131 })));

  const particles = workParticles(AGENT_COLORS.producer, root, cfg.x, 1.8, cfg.z - 0.3);
  let acc = 0, on = false;
  return {
    seat,
    setActive(v) { on = v; particles.visible = v; warm.intensity = v ? 9 : 4; scr.redraw(0, v); scr2.redraw(0, v); },
    tick(t, dt) {
      particles.tick(dt);
      if (!on) return;
      acc += dt; if (acc > 0.2) { acc = 0; scr.redraw(t, true); scr2.redraw(t, true); }
      notes.forEach((n, i) => { n.rotation.z = Math.sin(t * 1.5 + i) * 0.06; });
    },
  };
}

// ── Zone 2: Editor — ultrawide timeline monitors, render tower, studio lights ──
function buildEditor(root, nav) {
  const cfg = DESKS.editor;
  const { g, seat } = deskBase('editor', cfg, root, nav);
  let mode = 'edit'; // 'edit' | 'render' (declared first: the canvases below draw immediately)
  const timeline = canvasTexture(512, 128, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = '#0b0f19'; ctx.fillRect(0, 0, w, h);
    const tracks = [['#4dabf7', 0], ['#845ef7', 1], ['#20c997', 2], ['#fab005', 3]];
    tracks.forEach(([c, r]) => {
      for (let x = 6 + r * 17; x < w; x += 70 + ((r * 31) % 40)) { ctx.fillStyle = c; ctx.globalAlpha = on ? 0.9 : 0.35; ctx.fillRect(x, 10 + r * 28, 50 + ((x * 7) % 30), 20); }
    });
    ctx.globalAlpha = 1;
    if (on) { const px = ((t * 60) % w); ctx.fillStyle = '#ff6b6b'; ctx.fillRect(px, 0, 3, h); }
  });
  const preview = canvasTexture(512, 160, (ctx, w, h, t = 0, on = false) => {
    const grd = ctx.createLinearGradient(0, 0, w, 0);
    grd.addColorStop(0, on ? `hsl(${(t * 30) % 360},60%,30%)` : '#141820'); grd.addColorStop(1, on ? `hsl(${(t * 30 + 90) % 360},60%,18%)` : '#141820');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = on ? '#fff' : '#495057'; ctx.font = 'bold 30px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(on ? (mode === 'render' ? '● RENDERING draft.mp4' : '✂ EDITING timeline') : 'PREVIEW', w / 2, h / 2 + 10);
    if (on && mode === 'render') { ctx.fillStyle = '#495057'; ctx.fillRect(40, h - 30, w - 80, 8); ctx.fillStyle = '#51cf66'; ctx.fillRect(40, h - 30, ((t * 0.15) % 1) * (w - 80), 8); }
  });
  // two stacked curved ultrawides
  const curved = (y, tex) => {
    const geo = new THREE.CylinderGeometry(2.2, 2.2, 0.48, 32, 1, true, Math.PI - 0.47, 0.94);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, toneMapped: false }));
    m.position.set(0, y, 1.82); g.add(m);
    const back = new THREE.Mesh(new THREE.CylinderGeometry(2.24, 2.24, 0.54, 32, 1, true, Math.PI - 0.49, 0.98), new THREE.MeshStandardMaterial({ color: 0x111318 }));
    back.position.copy(m.position); g.add(back);
  };
  timeline.tex.wrapS = preview.tex.wrapS = THREE.RepeatWrapping;
  timeline.tex.repeat.x = preview.tex.repeat.x = -1; // inside of cylinder is mirrored
  curved(1.2, timeline.tex);
  curved(1.75, preview.tex);
  box(0.1, 0.5, 0.1, M.frame, 0, 1.0, -0.35, g);

  // render tower
  const tower = new THREE.Group(); tower.position.set(cfg.x + 1.75, 0, cfg.z - 0.1); root.add(tower);
  box(0.55, 1.4, 0.9, M.frame, 0, 0.7, 0, tower);
  const ledMat = new THREE.MeshBasicMaterial({ color: 0x22b8cf, toneMapped: false });
  const leds = [0, 1, 2, 3, 4].map((i) => { const l = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.06, 0.6), ledMat.clone()); l.position.set(0.28, 0.25 + i * 0.22, 0); tower.add(l); return l; });
  nav.blockRect(cfg.x + 1.45, cfg.z - 0.55, cfg.x + 2.05, cfg.z + 0.35, 0.25);

  // studio light stands with softboxes
  const studioLights = [];
  for (const [sx, sz, ry] of [[cfg.x - 2.2, cfg.z - 0.9, 0.7], [cfg.x + 2.6, cfg.z + 1.4, -2.2]]) {
    const s = new THREE.Group(); s.position.set(sx, 0, sz); s.rotation.y = ry; root.add(s);
    box(0.05, 2.2, 0.05, M.metal, 0, 1.1, 0, s);
    for (const a of [0, 2.1, 4.2]) { const leg = box(0.03, 0.03, 0.55, M.metal, Math.sin(a) * 0.2, 0.05, Math.cos(a) * 0.2, s); leg.rotation.y = a; }
    const soft = box(0.7, 0.5, 0.25, M.frame, 0, 2.3, 0, s);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.42), new THREE.MeshBasicMaterial({ color: 0xfff4e6, toneMapped: false }));
    face.position.set(0, 2.3, 0.13); s.add(face);
    const spot = new THREE.SpotLight(0xfff4e6, 0, 7, 0.7, 0.6, 1.4);
    spot.position.set(sx, 2.3, sz); spot.target.position.set(cfg.x, 0.8, cfg.z + 0.8);
    root.add(spot, spot.target);
    studioLights.push({ face, spot });
    nav.blockCircle(sx, sz, 0.25, 0.25);
    void soft;
  }

  const particles = workParticles(AGENT_COLORS.editor, root, cfg.x, 1.9, cfg.z - 0.2);
  let acc = 0, on = false;
  return {
    seat,
    setActive(v) {
      on = v; particles.visible = v;
      studioLights.forEach(({ face, spot }) => { spot.intensity = v ? 14 : 0; face.material.color.setHex(v ? 0xfffbf0 : 0x5c5f66); });
      timeline.redraw(0, v); preview.redraw(0, v);
    },
    setMode(m) { mode = m === 'render' ? 'render' : 'edit'; },
    tick(t, dt) {
      particles.tick(dt);
      const k = on && mode === 'render' ? 18 : 6; // render tower goes into overdrive while rendering
      leds.forEach((l, i) => l.material.color.setHSL(on ? (0.5 + 0.1 * Math.sin(t * 3 + i)) : 0.55, 0.8, on ? 0.4 + 0.25 * Math.abs(Math.sin(t * k + i * 0.7)) : 0.15));
      if (!on) return;
      acc += dt; if (acc > 0.12) { acc = 0; timeline.redraw(t, true); preview.redraw(t, true); }
    },
  };
}

// ── Zone 4: Channel Manager — upload terminal + analytics dashboard wall ──
// ── Zone 5: Director's Corner — wide glass-and-walnut executive desk, dual screens, view of the whiteboard ──
function buildDirector(root, nav) {
  const cfg = DESKS.director;
  const g = new THREE.Group(); g.position.set(cfg.x, 0, cfg.z); root.add(g);
  const W = 3.4, D = 1.4;
  const walnut = mat(0x5a3a22, { roughness: 0.5 });
  const glassTop = new THREE.MeshPhysicalMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.45, roughness: 0.05, metalness: 0.1, clearcoat: 1 });
  // walnut pedestals + modesty panel, glass top with a brass edge
  box(0.7, 0.74, D - 0.1, walnut, -W / 2 + 0.4, 0.37, 0, g);
  box(0.7, 0.74, D - 0.1, walnut, W / 2 - 0.4, 0.37, 0, g);
  box(W - 1.5, 0.5, 0.06, walnut, 0, 0.45, -D / 2 + 0.1, g);
  const top = box(W, 0.05, D, glassTop, 0, 0.78, 0, g); top.castShadow = false;
  box(W + 0.04, 0.02, 0.04, mat(0xd4a017, { metalness: 0.8, roughness: 0.3 }), 0, 0.8, D / 2, g);
  box(0.9, 0.03, 0.3, M.frame, 0, 0.82, 0.25, g); // keyboard
  // executive chair (tall back, gold trim)
  const chair = new THREE.Group(); chair.position.set(0, 0, 1.15); g.add(chair);
  box(0.7, 0.1, 0.65, M.chair, 0, 0.5, 0, chair);
  box(0.7, 1.05, 0.1, M.chair, 0, 1.05, 0.33, chair);
  box(0.72, 0.05, 0.12, mat(0xd4a017, { metalness: 0.8, roughness: 0.3 }), 0, 1.6, 0.33, chair);
  box(0.06, 0.45, 0.06, M.metal, 0, 0.23, 0, chair);
  // dual screens: pipeline overview + the brief
  const overview = canvasTexture(320, 180, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fcc419'; ctx.font = 'bold 18px system-ui'; ctx.fillText('🎬 PIPELINE', 12, 26);
    const desks = [['P', '#ff8a5b'], ['E', '#4dabf7'], ['QA', '#b197fc'], ['CM', '#51cf66']];
    desks.forEach(([b, c], i) => {
      const x = 30 + i * 72, y = 95, lit = on && Math.floor(t * 0.5) % 4 === i;
      ctx.fillStyle = lit ? c : '#2b3245'; ctx.beginPath(); ctx.arc(x, y, lit ? 22 : 18, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center'; ctx.fillText(b, x, y + 5); ctx.textAlign = 'left';
      if (i < 3) { ctx.fillStyle = '#495057'; ctx.fillRect(x + 22, y - 1, 28, 3); }
    });
    ctx.fillStyle = on ? '#51cf66' : '#495057'; ctx.font = '14px ui-monospace, monospace';
    ctx.fillText(on ? 'task_plan.md · live' : 'standing by', 12, h - 16);
  });
  const brief = canvasTexture(320, 180, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = on ? '#fffdf5' : '#1b1f27'; ctx.fillRect(0, 0, w, h);
    if (!on) return;
    ctx.fillStyle = '#b8860b'; ctx.font = 'bold 17px system-ui'; ctx.fillText('brief.md', 12, 24);
    const typed = Math.floor((t * 2) % 10);
    for (let i = 0; i < Math.min(8, typed); i++) { ctx.fillStyle = i === 0 ? '#7c5800' : '#6c757d'; ctx.fillRect(12, 38 + i * 16, 80 + ((i * 47) % 190), 7); }
  });
  monitor(g, -0.62, -0.38, 1.05, 0.6, overview.tex, 0.15);
  monitor(g, 0.62, -0.38, 1.05, 0.6, brief.tex, -0.15);
  // nameplate facing the room + gold accent lamp
  const { tex } = canvasTexture(512, 64, (ctx, w, h) => {
    ctx.fillStyle = '#1a1206'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fcc419'; ctx.font = 'bold 30px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(cfg.label, w / 2, h / 2);
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.2), new THREE.MeshBasicMaterial({ map: tex }));
  plate.position.set(0, 0.6, D / 2 + 0.012); g.add(plate);
  const lampLight = new THREE.PointLight(0xffd43b, 3, 6, 1.6); lampLight.position.set(cfg.x, 2.6, cfg.z + 0.4); root.add(lampLight);
  // corner rug
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 3.6), mat(0x4a3b1f, { roughness: 1 }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(cfg.x, 0.011, cfg.z + 0.5); rug.receiveShadow = true; root.add(rug);
  nav.blockRect(cfg.x - W / 2, cfg.z - D / 2, cfg.x + W / 2, cfg.z + D / 2, 0.3);

  const particles = workParticles(AGENT_COLORS.director, root, cfg.x, 1.8, cfg.z - 0.3);
  let acc = 0, on = false;
  overview.redraw(0, false); brief.redraw(0, false);
  return {
    seat: { pos: new THREE.Vector3(cfg.x, 0, cfg.z + 1.15), face: Math.PI, sit: true },
    setActive(v) { on = v; particles.visible = v; lampLight.intensity = v ? 8 : 3; overview.redraw(0, v); brief.redraw(0, v); },
    tick(t, dt) {
      particles.tick(dt);
      if (!on) return;
      acc += dt; if (acc > 0.25) { acc = 0; overview.redraw(t, true); brief.redraw(t, true); }
    },
  };
}

function buildChannel(root, nav) {
  const cfg = DESKS['channel-manager'];
  const { g, seat } = deskBase('channel-manager', cfg, root, nav);
  const upload = canvasTexture(256, 160, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = '#0d1117'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#51cf66'; ctx.font = '14px ui-monospace, monospace';
    ctx.fillText('$ yt-stage --private', 8, 20);
    if (!on) { ctx.fillStyle = '#495057'; ctx.fillText('idle', 8, 42); return; }
    ['metadata.json ✓', 'chapters ✓', 'tags ✓', 'thumbnail …'].forEach((l, i) => { if ((t * 2) % 6 > i) ctx.fillText(l, 8, 42 + i * 18); });
    ctx.fillStyle = '#30363d'; ctx.fillRect(8, h - 26, w - 16, 12);
    ctx.fillStyle = '#ff4d4d'; ctx.fillRect(8, h - 26, ((t * 0.2) % 1) * (w - 16), 12);
    ctx.fillStyle = '#fff'; ctx.fillText('UPLOAD STAGING', 8, h - 32);
  });
  monitor(g, 0, -0.35, 1.05, 0.62, upload.tex, 0);

  // standing analytics dashboard behind the desk
  const dash = canvasTexture(640, 360, (ctx, w, h, t = 0, on = false) => {
    ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e9ecef'; ctx.font = 'bold 26px system-ui'; ctx.fillText('📈 Channel Analytics', 20, 40);
    const kpis = [['CTR', on ? (6.1 + Math.sin(t) * 0.4).toFixed(1) + '%' : '—'], ['AVD', on ? '3:4' + (Math.floor(t) % 10) : '—'], ['Subs', on ? '+' + (120 + Math.floor(t * 3) % 90) : '—']];
    kpis.forEach(([k, v], i) => {
      ctx.fillStyle = '#1c2541'; ctx.fillRect(20 + i * 205, 60, 190, 80);
      ctx.fillStyle = '#8b93a1'; ctx.font = '18px system-ui'; ctx.fillText(k, 34 + i * 205, 88);
      ctx.fillStyle = '#51cf66'; ctx.font = 'bold 30px system-ui'; ctx.fillText(v, 34 + i * 205, 126);
    });
    // retention curve
    ctx.strokeStyle = on ? '#4dabf7' : '#343a40'; ctx.lineWidth = 4; ctx.beginPath();
    for (let x = 0; x <= 600; x += 10) { const y = 180 + (1 - Math.exp(-x / 500)) * 120 + Math.sin(x / 40 + (on ? t : 0)) * 8; x ? ctx.lineTo(20 + x, y) : ctx.moveTo(20, y); }
    ctx.stroke();
    ctx.fillStyle = '#8b93a1'; ctx.font = '16px system-ui'; ctx.fillText('audience retention', 24, 344);
  });
  const stand = new THREE.Group(); stand.position.set(cfg.x, 0, cfg.z - 1.55); root.add(stand);
  box(0.08, 1.5, 0.08, M.metal, -1.6, 0.75, 0, stand); box(0.08, 1.5, 0.08, M.metal, 1.6, 0.75, 0, stand);
  box(3.6, 2.1, 0.1, M.frame, 0, 2.45, 0, stand);
  screenMesh(3.45, 1.95, dash.tex, stand, 0, 2.45, 0.06);
  nav.blockRect(cfg.x - 1.7, cfg.z - 1.65, cfg.x + 1.7, cfg.z - 1.45, 0.25);

  const particles = workParticles(AGENT_COLORS['channel-manager'], root, cfg.x, 1.8, cfg.z - 0.3);
  let acc = 0, on = false;
  return {
    seat,
    setActive(v) { on = v; particles.visible = v; upload.redraw(0, v); dash.redraw(0, v); },
    tick(t, dt) {
      particles.tick(dt);
      if (!on) return;
      acc += dt; if (acc > 0.25) { acc = 0; upload.redraw(t, true); dash.redraw(t, true); }
    },
  };
}

// ── Zone 3: Screening Room — couch facing a glowing wall screen ──
function buildScreeningRoom(root, nav) {
  const wallH = 2.6;
  const parts = [[7, -10, 7, -6], [7, -3.8, 7, -1], [7, -1, 15, -1]];
  for (const [x1, z1, x2, z2] of parts) {
    const len = Math.hypot(x2 - x1, z2 - z1), vertical = x1 === x2;
    const pane = new THREE.Mesh(new THREE.BoxGeometry(vertical ? 0.06 : len, wallH, vertical ? len : 0.06), M.glass);
    pane.position.set((x1 + x2) / 2, wallH / 2, (z1 + z2) / 2); root.add(pane);
    box(vertical ? 0.1 : len, 0.08, vertical ? len : 0.1, M.frame, (x1 + x2) / 2, wallH, (z1 + z2) / 2, root);
    nav.blockRect(Math.min(x1, x2) - 0.05, Math.min(z1, z2) - 0.05, Math.max(x1, x2) + 0.05, Math.max(z1, z2) + 0.05, 0.3);
  }
  const frame = box(0.1, 3.6, 6.4, mat(0x111318, { emissive: 0x4c6ef5, emissiveIntensity: 0 }), 14.9, 2.2, -5.5, root);
  const screen = canvasTexture(1024, 576, (ctx, w, h, t = 0, active = false) => {
    ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);
    if (!active) { ctx.fillStyle = '#343a40'; ctx.font = 'bold 64px system-ui'; ctx.textAlign = 'center'; ctx.fillText('SCREENING ROOM', w / 2, h / 2); return; }
    const grd = ctx.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, `hsl(${(t * 40) % 360},70%,35%)`); grd.addColorStop(1, `hsl(${(t * 40 + 120) % 360},70%,20%)`);
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h - 90);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 54px system-ui'; ctx.textAlign = 'center'; ctx.fillText('▶ draft.mp4', w / 2, h / 2 - 50);
    ctx.font = '30px system-ui'; ctx.fillText(`QA · frame ${String(Math.floor(t * 3) % 48 + 1).padStart(3, '0')} · hook ✓ pacing …`, w / 2, h / 2 + 4);
    ctx.fillStyle = '#ff6b6b';
    for (let i = 0; i < 120; i++) { const a = Math.abs(Math.sin(i * 0.4 + t * 6)) * 30 + 4; ctx.fillRect(12 + i * 8.4, h - 60 - a / 2, 5, a); }
    ctx.fillStyle = '#495057'; ctx.fillRect(12, h - 18, w - 24, 6);
    ctx.fillStyle = '#ff6b6b'; ctx.fillRect(12, h - 18, ((t * 0.08) % 1) * (w - 24), 6);
  });
  screenMesh(6.2, 3.4, screen.tex, root, 14.84, 2.2, -5.5, -Math.PI / 2);
  const glow = new THREE.PointLight(0x748ffc, 0, 11);
  glow.position.set(12.5, 2.2, -5.5); root.add(glow);
  // couch facing the screen + two armchairs
  const couch = new THREE.Group(); couch.position.set(10.6, 0, -5.5); root.add(couch);
  box(0.95, 0.45, 2.6, M.sofa, 0, 0.25, 0, couch);
  box(0.25, 0.65, 2.6, M.sofa, -0.42, 0.62, 0, couch);
  box(0.95, 0.6, 0.22, M.sofa, 0, 0.45, -1.3, couch); box(0.95, 0.6, 0.22, M.sofa, 0, 0.45, 1.3, couch);
  for (const z of [-8.4, -2.6]) { const c = new THREE.Group(); c.position.set(10.4, 0, z); root.add(c); box(0.9, 0.45, 0.9, M.sofa, 0, 0.25, 0, c); box(0.22, 0.6, 0.9, M.sofa, -0.35, 0.6, 0, c); nav.blockRect(9.95, z - 0.45, 10.85, z + 0.45, 0.2); }
  const seats = [new THREE.Vector3(10.95, 0, -5.5), new THREE.Vector3(10.95, 0, -4.6), new THREE.Vector3(10.95, 0, -6.4)];
  let active = false, acc = 0;
  return {
    seats,
    setActive(v) { active = v; screen.redraw(0, v); if (!v) { glow.intensity = 0; frame.material.emissiveIntensity = 0; } },
    tick(t, dt) {
      if (!active) return;
      const pulse = 0.5 + 0.5 * Math.sin(t * 3);
      glow.intensity = 6 + pulse * 6;
      frame.material.emissiveIntensity = 0.4 + pulse * 0.8;
      acc += dt; if (acc > 1 / 15) { acc = 0; screen.redraw(t, true); }
    },
  };
}

// ── War Room whiteboard + Director voice ──
function buildWarRoom(root, nav) {
  const g = new THREE.Group(); g.position.set(WAR_ROOM.x, 0, -9.8); root.add(g);
  box(6.4, 3.4, 0.1, M.frame, 0, 2.2, 0, g);
  const board = canvasTexture(1280, 640, (ctx, w, h, data) => {
    data = data || { active: 'none', status: 'idle', stages: [], log: [] };
    ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1c7ed6'; ctx.font = 'bold 50px system-ui'; ctx.textAlign = 'left';
    ctx.fillText('🧭 WAR ROOM · PIPELINE', 40, 66);
    ctx.fillStyle = '#495057'; ctx.font = '30px system-ui';
    ctx.fillText(`project: ${data.active}   ·   status: ${data.status}${data.qaLoops ? `   ·   fix loops: ${data.qaLoops}` : ''}`, 40, 112);
    const stages = data.stages.length ? data.stages : DEFAULT_STAGES.map((n) => ({ name: n, done: false }));
    const sw = (w - 80) / stages.length;
    stages.forEach((s, k) => {
      const x = 40 + k * sw;
      ctx.fillStyle = s.done ? '#51cf66' : data.current === k ? '#fcc419' : '#dee2e6';
      ctx.beginPath(); ctx.roundRect(x + 6, 140, sw - 12, 90, 18); ctx.fill();
      ctx.fillStyle = '#212529'; ctx.font = 'bold 28px system-ui'; ctx.textAlign = 'center';
      ctx.fillText((s.done ? '✔ ' : '') + s.name, x + sw / 2, 195, sw - 24);
    });
    // artifact handoff chain
    const done = (n) => stages.find((s) => s.name.startsWith(n))?.done;
    const chain = [['edl.json', done('Script')], ['draft.mp4', done('Render')], [data.qaScore != null ? `QA ${data.qaScore}/10` : 'QA', done('QA')], ['upload_package', done('Upload')]];
    ctx.textAlign = 'left'; ctx.font = 'bold 32px ui-monospace, monospace';
    let x = 40;
    chain.forEach(([name, ok], i) => {
      ctx.fillStyle = ok ? '#2b8a3e' : '#adb5bd'; ctx.fillText((ok ? '■ ' : '□ ') + name, x, 290);
      x += ctx.measureText((ok ? '■ ' : '□ ') + name).width + 16;
      if (i < chain.length - 1) { ctx.fillStyle = '#868e96'; ctx.fillText('→', x, 290); x += 50; }
    });
    ctx.fillStyle = '#343a40'; ctx.font = '25px ui-monospace, monospace';
    (data.log.length ? data.log : ['- waiting for the first handoff…']).slice(-7).forEach((l, k) => ctx.fillText(l.slice(0, 92), 40, 350 + k * 38));
  });
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 3.2), new THREE.MeshStandardMaterial({ map: board.tex, roughness: 0.4, emissive: 0xffffff, emissiveMap: board.tex, emissiveIntensity: 0.25 }));
  surface.position.set(0, 2.2, 0.06); g.add(surface);
  const table = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.08, 40), M.desk);
  table.position.set(WAR_ROOM.x, 0.75, WAR_ROOM.z); table.castShadow = table.receiveShadow = true; root.add(table);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 0.74, 16), M.metal);
  leg.position.set(WAR_ROOM.x, 0.37, WAR_ROOM.z); root.add(leg);
  nav.blockCircle(WAR_ROOM.x, WAR_ROOM.z, 1.4, 0.3);

  // Fallback voice at the whiteboard (the Director normally speaks through their own avatar).
  const bubble = document.createElement('div');
  bubble.className = 'bubble director hidden';
  const anchor = new CSS2DObject(bubble); anchor.position.set(0, 4.15, 0.2); g.add(anchor);
  let timer, flash = 0;
  return {
    redraw: (data) => board.redraw(data),
    say(text, ms = 4500) {
      bubble.innerHTML = `<b>🎬 Director</b> ${String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}`;
      bubble.classList.remove('hidden');
      clearTimeout(timer); timer = setTimeout(() => bubble.classList.add('hidden'), ms);
      flash = 1;
    },
    flash() { flash = 1; },
    tick(dt) { if (flash > 0) { flash = Math.max(0, flash - dt * 1.5); surface.material.emissiveIntensity = 0.25 + flash * 0.4; } },
  };
}

// ── Breakroom ──
function buildBreakroom(root, nav) {
  box(1.2, 1.0, 4.4, M.counter, -14.3, 0.5, 7, root);
  nav.blockRect(-14.9, 4.8, -13.7, 9.2, 0.3);
  box(0.5, 0.6, 0.45, M.frame, -14.3, 1.3, 6, root);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshBasicMaterial({ color: 0x51cf66 }));
  led.position.set(-14.05, 1.45, 6); root.add(led);
  for (let k = 0; k < 4; k++) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 12), M.pot); cup.position.set(-14.1, 1.06, 7 + k * 0.25); root.add(cup); }
  const table = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.06, 32), M.desk);
  table.position.set(-10.7, 1.05, 7.2); table.castShadow = true; root.add(table);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.25, 1.05, 12), M.metal);
  stem.position.set(-10.7, 0.52, 7.2); root.add(stem);
  nav.blockCircle(-10.7, 7.2, 0.75, 0.3);
  // vending fridge
  box(0.9, 1.9, 0.7, mat(0x1c7ed6, { emissive: 0x1c7ed6, emissiveIntensity: 0.25 }), -8, 0.95, 9.5, root);
  nav.blockRect(-8.45, 9.15, -7.55, 9.85, 0.25);
  const rug = new THREE.Mesh(new THREE.CircleGeometry(3.2, 40), mat(0x5c4033, { roughness: 1 }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(-10.8, 0.012, 7.2); rug.receiveShadow = true; root.add(rug);
  return BREAKROOM_SPOTS.map(([x, z]) => new THREE.Vector3(x, 0, z));
}

function plant(x, z, root, nav, s = 1) {
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.3 * s, 0.22 * s, 0.5 * s, 16), M.pot);
  pot.position.set(x, 0.25 * s, z); pot.castShadow = true; root.add(pot);
  for (let k = 0; k < 3; k++) {
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4 * s - k * 0.08, 0), M.plant);
    leaf.position.set(x + (k - 1) * 0.08, (0.75 + k * 0.35) * s, z); leaf.castShadow = true; root.add(leaf);
  }
  nav.blockCircle(x, z, 0.3 * s, 0.25);
}

// ───────────────────────────── public API ─────────────────────────────
export function buildOffice(scene) {
  const root = new THREE.Group();
  scene.add(root);
  const nav = new NavGrid();

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), M.floor);
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; root.add(floor);
  const grid = new THREE.GridHelper(30, 30, 0x3b4252, 0x343a46);
  grid.position.y = 0.005; grid.scale.z = ROOM.d / ROOM.w; root.add(grid);
  box(30, 3.2, 0.2, M.wall, 0, 1.6, -10.1, root);
  box(0.2, 3.2, 20, M.wall, -15.1, 1.6, 0, root);
  nav.blockRect(-15, -10, 15, -9.8, 0.3); nav.blockRect(-15, -10, -14.8, 10, 0.3);
  nav.blockRect(14.8, -10, 15, 10, 0.3); nav.blockRect(-15, 9.8, 15, 10, 0.3);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(7, 5.5), M.rug);
  rug.rotation.x = -Math.PI / 2; rug.position.set(WAR_ROOM.x, 0.01, WAR_ROOM.z + 0.3); rug.receiveShadow = true; root.add(rug);

  const stations = {
    producer: buildProducer(root, nav),
    editor: buildEditor(root, nav),
    'channel-manager': buildChannel(root, nav),
    director: buildDirector(root, nav),
  };
  const screening = buildScreeningRoom(root, nav);
  const whiteboard = buildWarRoom(root, nav);
  const breakSpots = buildBreakroom(root, nav);
  [[-14, -9], [5.8, -9.2], [14, 9], [-14, 3.2], [6.4, 9.0], [14, 0.2], [-6.5, -9.2]].forEach(([x, z]) => plant(x, z, root, nav));

  zoneLabel('✍️ Zone 1 · Strategy & Script', 'Producer', DESKS.producer.x, 3.7, DESKS.producer.z - 1.5, root, AGENT_COLORS.producer);
  zoneLabel('🎞️ Zone 2 · Production & Render', 'Editor', DESKS.editor.x, 3.4, DESKS.editor.z - 0.6, root, AGENT_COLORS.editor);
  zoneLabel('🍿 Zone 3 · Screening Room', 'QA Reviewer', 11, 3.4, -5.5, root, AGENT_COLORS['qa-reviewer']);
  zoneLabel('📈 Zone 4 · Publishing & Analytics', 'Channel Manager', DESKS['channel-manager'].x, 4.1, DESKS['channel-manager'].z - 1.6, root, AGENT_COLORS['channel-manager']);
  zoneLabel("🎬 Zone 5 · Director's Corner", 'Executive Desk', DESKS.director.x, 3.3, DESKS.director.z - 0.4, root, AGENT_COLORS.director);
  zoneLabel('🧭 War Room', 'handoff meetings', WAR_ROOM.x + 4.4, 3.6, -9.4, root, 0xfcc419);
  zoneLabel('☕ Breakroom', 'idle agents hang out', -10.8, 2.6, 7.2, root, 0xadb5bd);

  // Meeting spots: a fan on the front side of the war-room table.
  const meetingSpots = AGENT_ORDER.map((_, k) => {
    const a = Math.PI * (0.18 + 0.64 * (k / (AGENT_ORDER.length - 1)));
    return new THREE.Vector3(WAR_ROOM.x + Math.cos(a) * 2.25, 0, WAR_ROOM.z + Math.sin(a) * 2.25);
  });
  const lookAt = (from, target) => Math.atan2(target.x - from.x, target.z - from.z);
  const boardPoint = new THREE.Vector3(WAR_ROOM.x, 0, -9.5);
  // Director briefs from beside the whiteboard, facing the team around the table.
  const presenterSpot = new THREE.Vector3(WAR_ROOM.x + 2.2, 0, -8.6);

  /** Resolve a zone to {pos, face, sit} for an agent. `variant` picks an alternate breakroom spot. */
  function spot(zone, agentKey, variant = 0) {
    const k = Math.max(0, AGENT_ORDER.indexOf(agentKey));
    if (agentKey === 'director') {
      if (zone === 'whiteboard') return { pos: presenterSpot.clone(), face: lookAt(presenterSpot, new THREE.Vector3(WAR_ROOM.x, 0, WAR_ROOM.z + 1)) };
      return { ...stations.director.seat, pos: stations.director.seat.pos.clone() }; // desk is the Director's home
    }
    switch (zone) {
      case 'desk':
        if (agentKey === 'qa-reviewer') return spot('screening', agentKey);
        return { ...stations[agentKey].seat, pos: stations[agentKey].seat.pos.clone() };
      case 'whiteboard': return { pos: meetingSpots[k].clone(), face: lookAt(meetingSpots[k], boardPoint) };
      case 'screening': return { pos: screening.seats[agentKey === 'qa-reviewer' ? 0 : 1 + (k % 2)].clone(), face: Math.PI / 2, sit: true };
      case 'breakroom': default: {
        const p = breakSpots[(k + variant * AGENT_ORDER.length) % breakSpots.length].clone();
        return { pos: p, face: lookAt(p, new THREE.Vector3(-10.7, 0, 7.2)) };
      }
    }
  }

  /** Turn an agent's workstation effects on/off. */
  function setWorking(agentKey, on) {
    if (agentKey === 'qa-reviewer') screening.setActive(on);
    else stations[agentKey]?.setActive(on);
  }

  /** Activity-specific station effects (e.g. editor's render tower + "RENDERING" preview). */
  function setActivity(agentKey, activity) { stations[agentKey]?.setMode?.(activity); }

  return {
    root, nav, whiteboard, screening, spot, setWorking, setActivity,
    findPath: (a, b) => nav.findPath(a, b),
    tick(t, dt) {
      for (const s of Object.values(stations)) s.tick(t, dt);
      screening.tick(t, dt);
      whiteboard.tick(dt);
    },
  };
}

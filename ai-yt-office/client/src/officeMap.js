// Office floor plan: geometry, named zones/spots, interactive props and an A* nav grid.
import * as THREE from 'three';

// Room spans x ∈ [-15, 15], z ∈ [-10, 10]; one nav cell per world unit… ×2 for smoother paths.
const ROOM = { x0: -15, z0: -10, w: 30, d: 20 };
const CELL = 0.5;
const GW = ROOM.w / CELL;
const GH = ROOM.d / CELL;

export const DESK_LAYOUT = {
  producer: { x: -10, z: -4, label: 'DESK 1 · PRODUCER' },
  editor: { x: -5.5, z: -4, label: 'DESK 2 · EDITOR' },
  'qa-reviewer': { x: -10, z: 1.5, label: 'DESK 3 · QA' },
  'channel-manager': { x: -5.5, z: 1.5, label: 'DESK 4 · CHANNEL' },
  director: { x: 1.5, z: 2.5, label: 'DIRECTOR' },
};

const AGENT_ORDER = ['director', 'producer', 'editor', 'qa-reviewer', 'channel-manager'];

// ───────────────────────────── materials ─────────────────────────────
const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts });
const M = {
  floor: mat(0x353a47, { roughness: 0.9 }),
  wall: mat(0x3a4050),
  desk: mat(0xc8a27a, { roughness: 0.55 }),
  deskLeg: mat(0x222630, { metalness: 0.6, roughness: 0.4 }),
  chair: mat(0x1f2430),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x9fd3ff, transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0, side: THREE.DoubleSide }),
  frame: mat(0x111318, { metalness: 0.7, roughness: 0.3 }),
  plant: mat(0x3fa34d),
  pot: mat(0xd9d4cc),
  counter: mat(0x6b4f3a),
  sofa: mat(0x5b3f8f),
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

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const redraw = (...a) => { draw(ctx, w, h, ...a); tex.needsUpdate = true; };
  redraw();
  return { tex, redraw, ctx };
}

function floorLabel(text, x, z, parent, rot = 0) {
  const { tex } = canvasTexture(512, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.95), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.rotation.z = rot;
  m.position.set(x, 0.02, z);
  parent.add(m);
}

// ───────────────────────────── nav grid + A* ─────────────────────────────
class NavGrid {
  constructor() { this.blocked = new Uint8Array(GW * GH); }
  idx(i, j) { return j * GW + i; }
  inside(i, j) { return i >= 0 && j >= 0 && i < GW && j < GH; }
  toCell(x, z) { return [Math.floor((x - ROOM.x0) / CELL), Math.floor((z - ROOM.z0) / CELL)]; }
  toWorld(i, j) { return new THREE.Vector3(ROOM.x0 + (i + 0.5) * CELL, 0, ROOM.z0 + (j + 0.5) * CELL); }
  isFree(i, j) { return this.inside(i, j) && !this.blocked[this.idx(i, j)]; }

  /** Block every cell whose centre is inside the rect grown by `pad` (agent radius). */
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

  /** 8-way A* with no corner cutting, then line-of-sight smoothing. Returns world Vector3[] ending at `to`. */
  findPath(from, to) {
    const [si, sj] = this.nearestFree(...this.toCell(from.x, from.z));
    const [ti, tj] = this.nearestFree(...this.toCell(to.x, to.z));
    const start = this.idx(si, sj), goal = this.idx(ti, tj);
    const g = new Float32Array(GW * GH).fill(Infinity);
    const came = new Int32Array(GW * GH).fill(-1);
    const closed = new Uint8Array(GW * GH);
    const h = (k) => { const i = k % GW, j = (k / GW) | 0; const dx = Math.abs(i - ti), dy = Math.abs(j - tj); return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy); };
    const open = [start]; g[start] = 0;
    const f = new Float32Array(GW * GH).fill(Infinity); f[start] = h(start);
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
        if (ng < g[n]) {
          if (g[n] === Infinity) open.push(n);
          g[n] = ng; f[n] = ng + h(n); came[n] = cur;
        }
      }
    }
    if (came[goal] === -1 && goal !== start) return [to.clone()]; // unreachable: walk straight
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
      const [i, j] = this.toCell(p.x, p.z);
      if (!this.isFree(i, j)) return false;
    }
    return true;
  }
  smooth(pts) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    let anchor = 0;
    for (let k = 2; k < pts.length; k++) {
      if (!this.lineFree(pts[anchor], pts[k])) { out.push(pts[k - 1]); anchor = k - 1; }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
}

// ───────────────────────────── builders ─────────────────────────────
function buildDesk(key, cfg, root, nav) {
  const g = new THREE.Group();
  g.position.set(cfg.x, 0, cfg.z);
  root.add(g);
  const W = 2.4, D = 1.2;
  box(W, 0.08, D, M.desk, 0, 0.76, 0, g);
  for (const [lx, lz] of [[-1.1, -0.5], [1.1, -0.5], [-1.1, 0.5], [1.1, 0.5]]) box(0.06, 0.74, 0.06, M.deskLeg, lx, 0.37, lz, g);
  // monitor
  box(0.08, 0.35, 0.08, M.frame, 0, 0.97, -0.3, g);
  box(1.15, 0.68, 0.06, M.frame, 0, 1.45, -0.35, g);
  const screenMat = new THREE.MeshStandardMaterial({ color: 0x0b0f19, emissive: 0x1c7ed6, emissiveIntensity: 0.15 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.58), screenMat);
  screen.position.set(0, 1.45, -0.315);
  g.add(screen);
  box(0.8, 0.03, 0.28, M.frame, 0, 0.815, 0.15, g); // keyboard
  // chair
  const chair = new THREE.Group();
  chair.position.set(0, 0, 1.05);
  g.add(chair);
  box(0.6, 0.08, 0.6, M.chair, 0, 0.48, 0, chair);
  box(0.6, 0.7, 0.08, M.chair, 0, 0.85, 0.3, chair);
  box(0.06, 0.45, 0.06, M.deskLeg, 0, 0.23, 0, chair);
  // desk name plate
  const { tex } = canvasTexture(512, 64, (ctx, w, h) => {
    ctx.fillStyle = '#111318'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e9ecef'; ctx.font = 'bold 34px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(cfg.label, w / 2, h / 2);
  });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.2), new THREE.MeshBasicMaterial({ map: tex }));
  plate.position.set(0, 0.62, D / 2 + 0.01);
  g.add(plate);

  nav.blockRect(cfg.x - W / 2, cfg.z - D / 2, cfg.x + W / 2, cfg.z + D / 2, 0.3);
  return {
    key, group: g, screenMat,
    seat: { pos: new THREE.Vector3(cfg.x, 0, cfg.z + 1.05), face: Math.PI },
  };
}

function buildWhiteboard(root) {
  const g = new THREE.Group();
  g.position.set(-2, 0, -9.8);
  root.add(g);
  box(6.4, 3.4, 0.1, M.frame, 0, 2.2, 0, g);
  const board = canvasTexture(1280, 640, (ctx, w, h, data) => {
    data = data || { active: 'none', status: 'idle', stages: [], log: [] };
    ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1c7ed6'; ctx.font = 'bold 52px "Comic Sans MS", system-ui'; ctx.textAlign = 'left';
    ctx.fillText('📋 PIPELINE BOARD', 40, 70);
    ctx.fillStyle = '#495057'; ctx.font = '32px system-ui';
    ctx.fillText(`project: ${data.active}   ·   status: ${data.status}`, 40, 120);
    const stages = data.stages.length ? data.stages : ['Research', 'Script & Package', 'Production', 'QA', 'Publish Staging'].map((n) => ({ name: n, done: false }));
    const sw = (w - 80) / stages.length;
    stages.forEach((s, k) => {
      const x = 40 + k * sw;
      ctx.fillStyle = s.done ? '#51cf66' : data.current === k ? '#fcc419' : '#dee2e6';
      ctx.beginPath(); ctx.roundRect(x + 6, 150, sw - 12, 110, 18); ctx.fill();
      ctx.fillStyle = '#212529'; ctx.font = 'bold 30px system-ui'; ctx.textAlign = 'center';
      ctx.fillText((s.done ? '✔ ' : '') + s.name, x + sw / 2, 215, sw - 24);
      if (k < stages.length - 1) { ctx.fillStyle = '#868e96'; ctx.fillText('→', x + sw, 215); }
    });
    ctx.textAlign = 'left'; ctx.fillStyle = '#343a40'; ctx.font = '26px ui-monospace, monospace';
    (data.log.length ? data.log : ['- waiting for the first handoff…']).slice(-8).forEach((l, k) => ctx.fillText(l.slice(0, 90), 40, 320 + k * 38));
  });
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 3.2), new THREE.MeshStandardMaterial({ map: board.tex, roughness: 0.4, emissive: 0xffffff, emissiveMap: board.tex, emissiveIntensity: 0.25 }));
  surface.position.set(0, 2.2, 0.06);
  g.add(surface);
  // meeting table in front
  const table = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.08, 40), M.desk);
  table.position.set(-2, 0.75, -6.2); table.castShadow = table.receiveShadow = true;
  root.add(table);
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 0.74, 16), M.deskLeg);
  leg.position.set(-2, 0.37, -6.2); root.add(leg);
  return { redraw: (data) => board.redraw(data), surface };
}

function buildScreeningRoom(root, nav) {
  // glass partitions: x = 7 (door gap z ∈ [-6, -3.8]) and z = -1
  const wallH = 2.6;
  const parts = [[7, -10, 7, -6], [7, -3.8, 7, -1], [7, -1, 15, -1]];
  for (const [x1, z1, x2, z2] of parts) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(x1 === x2 ? 0.06 : len, wallH, x1 === x2 ? len : 0.06), M.glass);
    pane.position.set((x1 + x2) / 2, wallH / 2, (z1 + z2) / 2);
    root.add(pane);
    box(x1 === x2 ? 0.1 : len, 0.08, x1 === x2 ? len : 0.1, M.frame, (x1 + x2) / 2, wallH, (z1 + z2) / 2, root);
    nav.blockRect(Math.min(x1, x2) - 0.05, Math.min(z1, z2) - 0.05, Math.max(x1, x2) + 0.05, Math.max(z1, z2) + 0.05, 0.3);
  }
  // big screen on east wall
  box(0.1, 3.6, 6.4, M.frame, 14.9, 2.2, -5.5, root);
  const screen = canvasTexture(1024, 576, (ctx, w, h, t = 0, active = false) => {
    ctx.fillStyle = active ? '#0b1020' : '#05070c'; ctx.fillRect(0, 0, w, h);
    if (!active) {
      ctx.fillStyle = '#343a40'; ctx.font = 'bold 60px system-ui'; ctx.textAlign = 'center'; ctx.fillText('SCREENING ROOM', w / 2, h / 2);
      return;
    }
    // fake playback: gradient frame + waveform + scrubber
    const grd = ctx.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, `hsl(${(t * 40) % 360},70%,35%)`); grd.addColorStop(1, `hsl(${(t * 40 + 120) % 360},70%,20%)`);
    ctx.fillStyle = grd; ctx.fillRect(0, 0, w, h - 90);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 54px system-ui'; ctx.textAlign = 'center'; ctx.fillText('▶ draft.mp4 — QA PASS?', w / 2, h / 2 - 40);
    ctx.fillStyle = '#ff6b6b';
    for (let i = 0; i < 120; i++) { const a = Math.abs(Math.sin(i * 0.4 + t * 6)) * 30 + 4; ctx.fillRect(12 + i * 8.4, h - 60 - a / 2, 5, a); }
    ctx.fillStyle = '#495057'; ctx.fillRect(12, h - 18, w - 24, 6);
    ctx.fillStyle = '#ff6b6b'; ctx.fillRect(12, h - 18, ((t * 0.08) % 1) * (w - 24), 6);
  });
  const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 3.4), new THREE.MeshBasicMaterial({ map: screen.tex }));
  screenMesh.position.set(14.84, 2.2, -5.5); screenMesh.rotation.y = -Math.PI / 2;
  root.add(screenMesh);
  const screenLight = new THREE.PointLight(0x74c0fc, 0, 10);
  screenLight.position.set(13, 2, -5.5);
  root.add(screenLight);
  // seats (decor; agents sit on them)
  const seats = [-7.3, -5.5, -3.7].map((z) => {
    const s = new THREE.Group(); s.position.set(10.8, 0, z); root.add(s);
    box(0.9, 0.45, 0.9, M.sofa, 0, 0.25, 0, s);
    box(0.2, 0.6, 0.9, M.sofa, -0.4, 0.6, 0, s);
    return new THREE.Vector3(11.1, 0, z);
  });
  let active = false, acc = 0;
  return {
    seats,
    setActive(v) { active = v; screenLight.intensity = v ? 6 : 0; screen.redraw(0, v); },
    tick(t, dt) { if (!active) return; acc += dt; if (acc > 1 / 15) { acc = 0; screen.redraw(t, true); } },
  };
}

function buildCoffee(root, nav) {
  box(1.2, 1.0, 4.4, M.counter, -14.3, 0.5, 7, root);
  nav.blockRect(-14.9, 4.8, -13.7, 9.2, 0.3);
  box(0.5, 0.6, 0.45, M.frame, -14.3, 1.3, 6, root); // coffee machine
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshBasicMaterial({ color: 0x51cf66 }));
  glow.position.set(-14.05, 1.45, 6); root.add(glow);
  for (let k = 0; k < 4; k++) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.12, 12), M.pot);
    cup.position.set(-14.1, 1.06, 7 + k * 0.25); root.add(cup);
  }
  const table = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.06, 32), M.desk);
  table.position.set(-10.5, 1.05, 7); table.castShadow = true; root.add(table);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.25, 1.05, 12), M.deskLeg);
  stem.position.set(-10.5, 0.52, 7); root.add(stem);
  nav.blockCircle(-10.5, 7, 0.75, 0.3);
  return [new THREE.Vector3(-12.7, 0, 6.1), new THREE.Vector3(-12.7, 0, 7.9), new THREE.Vector3(-10.5, 0, 5.6), new THREE.Vector3(-9.1, 0, 7), new THREE.Vector3(-10.5, 0, 8.4)];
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
  // walls (back + left), plus nav borders on all sides
  box(30, 3.2, 0.2, M.wall, 0, 1.6, -10.1, root);
  box(0.2, 3.2, 20, M.wall, -15.1, 1.6, 0, root);
  nav.blockRect(-15, -10, 15, -9.8, 0.3); nav.blockRect(-15, -10, -14.8, 10, 0.3);
  nav.blockRect(14.8, -10, 15, 10, 0.3); nav.blockRect(-15, 9.8, 15, 10, 0.3);
  // rugs
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 9.5), M.rug);
  rug.rotation.x = -Math.PI / 2; rug.position.set(-7.75, 0.01, -1.2); rug.receiveShadow = true; root.add(rug);

  const desks = {};
  for (const [key, cfg] of Object.entries(DESK_LAYOUT)) desks[key] = buildDesk(key, cfg, root, nav);
  const whiteboard = buildWhiteboard(root);
  nav.blockCircle(-2, -6.2, 1.4, 0.3);
  const screening = buildScreeningRoom(root, nav);
  const coffeeSpots = buildCoffee(root, nav);

  // lounge sofa
  box(3, 0.5, 1, M.sofa, 10.5, 0.25, 7.5, root); box(3, 0.7, 0.25, M.sofa, 10.5, 0.7, 8.0, root);
  nav.blockRect(9, 7, 12, 8.2, 0.3);
  [[-14, -9], [6.2, -9.2], [14, 9], [-14, 3.2], [5.5, 8.5], [14, 1]].forEach(([x, z]) => plant(x, z, root, nav));

  floorLabel('PRODUCTION FLOOR', -7.75, 4.6, root);
  floorLabel('WAR ROOM', -2, -4.2, root);
  floorLabel('SCREENING ROOM', 11, -1.8, root);
  floorLabel('COFFEE', -11.5, 9.2, root);
  floorLabel('LOUNGE', 10.5, 5.8, root);

  // Meeting spots fan around the table facing the whiteboard
  const meetingSpots = AGENT_ORDER.map((_, k) => {
    const a = Math.PI * (0.15 + 0.7 * (k / (AGENT_ORDER.length - 1)));
    return new THREE.Vector3(-2 + Math.cos(a) * 2.3, 0, -6.2 + Math.sin(a) * 2.3);
  });
  const presenterSpot = new THREE.Vector3(-2, 0, -8.6);

  /** Resolve a named zone to a {pos, face, sit} target for an agent. */
  function spot(zone, agentKey) {
    const k = Math.max(0, AGENT_ORDER.indexOf(agentKey));
    const lookAt = (from, target) => Math.atan2(target.x - from.x, target.z - from.z);
    switch (zone) {
      case 'desk': return { pos: desks[agentKey].seat.pos.clone(), face: desks[agentKey].seat.face, sit: true };
      case 'whiteboard':
        if (agentKey === 'director') return { pos: presenterSpot.clone(), face: lookAt(presenterSpot, new THREE.Vector3(-2, 0, -6.2)) };
        return { pos: meetingSpots[k].clone(), face: lookAt(meetingSpots[k], new THREE.Vector3(-2, 0, -9.5)) };
      case 'screening': {
        const p = screening.seats[agentKey === 'qa-reviewer' ? 1 : k % 3].clone();
        return { pos: p, face: Math.PI / 2, sit: true };
      }
      case 'coffee': {
        const p = coffeeSpots[k % coffeeSpots.length].clone();
        return { pos: p, face: lookAt(p, new THREE.Vector3(-10.5, 0, 7)) };
      }
      case 'visit': { // stand beside another desk (director checking in)
        const d = desks[agentKey].seat.pos.clone().add(new THREE.Vector3(1.0, 0, 0.3));
        return { pos: d, face: -Math.PI / 2 };
      }
      default: return { pos: desks[agentKey].seat.pos.clone(), face: Math.PI, sit: true };
    }
  }

  return { root, nav, desks, whiteboard, screening, spot, findPath: (a, b) => nav.findPath(a, b) };
}

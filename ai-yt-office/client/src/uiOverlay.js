// HUD: pipeline trigger, connection/demo controls, stage tracker, agent roster + inspector drawer, event/token log.
import { AGENT_DEFS } from './AgentAvatar.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const KIND_ICON = { tool_start: '▶', tool_end: '■', agent_start: '🪑', agent_stop: '🤝', narration: '💬', pipeline: '🎬', prompt: '⌨', notification: '🔔', stop: '⏹', session_start: '⚡', usage: 'Σ' };

export class UIOverlay {
  constructor(root, { onRun, onStop, onDemo, onSelect }) {
    this.root = root;
    this.handlers = { onRun, onStop, onDemo, onSelect };
    this.filter = 'all';
    this.selected = null;
    this.agents = {};
    root.innerHTML = `
      <header class="topbar panel">
        <div class="brand">🎬 <b>AI YouTube Office</b></div>
        <span class="pill" id="conn">offline</span>
        <form id="runForm">
          <input id="topic" placeholder="Video topic, e.g. Why the Moon is drifting away" autocomplete="off" />
          <button type="submit" id="runBtn">▶ Run Pipeline</button>
          <button type="button" id="stopBtn" class="ghost">⏹ Stop</button>
        </form>
        <label class="toggle"><input type="checkbox" id="demo" /> Demo mode</label>
      </header>

      <div class="leftcol">
        <aside class="stages panel" id="stages"></aside>
        <aside class="roster panel" id="roster"></aside>
      </div>

      <section class="inspector panel hidden" id="inspector"></section>

      <section class="log panel">
        <div class="log-head">
          <b>Event feed</b>
          <select id="filter">
            <option value="all">all agents</option>
            ${Object.keys(AGENT_DEFS).map((k) => `<option value="${k}">${AGENT_DEFS[k].name} · ${k}</option>`).join('')}
          </select>
          <span class="tokens" id="tokens">tokens in 0 · out 0</span>
        </div>
        <ol id="events"></ol>
      </section>
      <div class="toast hidden" id="toast"></div>`;

    this.$ = (id) => root.querySelector('#' + id);
    this.$('runForm').addEventListener('submit', (e) => { e.preventDefault(); const t = this.$('topic').value.trim(); if (t) onRun(t); });
    this.$('stopBtn').addEventListener('click', () => onStop());
    this.$('demo').addEventListener('change', (e) => onDemo(e.target.checked, this.$('topic').value.trim()));
    this.$('filter').addEventListener('change', (e) => { this.filter = e.target.value; this.renderFilter(); });
    this.renderStages({ active: 'none', status: 'idle', stages: [] });
  }

  setConnection(status) {
    const el = this.$('conn');
    el.textContent = { live: '● live', demo: '● demo', offline: '○ offline', connecting: '◌ connecting' }[status] || status;
    el.dataset.status = status;
    this.$('demo').checked = status === 'demo';
  }

  setRunning(running, topic) {
    this.$('runBtn').disabled = running;
    this.$('runBtn').textContent = running ? '⏳ Running…' : '▶ Run Pipeline';
    if (topic) this.$('topic').value = topic;
  }

  toast(msg, ms = 4000) {
    const t = this.$('toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
  }

  renderStages(board) {
    const names = board.stages?.length ? board.stages : ['Research', 'Script & Package', 'Production', 'QA', 'Publish Staging'].map((name) => ({ name, done: false }));
    const firstOpen = names.findIndex((s) => !s.done);
    this.$('stages').innerHTML = `
      <div class="muted">project</div><div class="proj">${esc(board.active)}</div>
      <div class="muted">status: <b>${esc(board.status)}</b></div>
      <ul>${names.map((s, k) => `<li class="${s.done ? 'done' : k === firstOpen && board.active !== 'none' ? 'current' : ''}">${s.done ? '✔' : k === firstOpen && board.active !== 'none' ? '◉' : '○'} ${esc(s.name)}</li>`).join('')}</ul>`;
  }

  renderRoster(agents) {
    this.agents = agents;
    this.$('roster').innerHTML = Object.values(agents).map((a) => `
      <button class="chip ${this.selected === a.key ? 'sel' : ''}" data-key="${a.key}">
        <span class="dot" style="background:${hex(a.def.color)}"></span>
        <span><b>${a.def.name}</b><small>${esc(a.def.role)}</small></span>
        <em data-state="${a.state}">${a.state}</em>
      </button>`).join('');
    this.$('roster').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => this.handlers.onSelect(b.dataset.key)));
  }

  renderInspector(agent) {
    const el = this.$('inspector');
    if (!agent) { el.classList.add('hidden'); this.selected = null; return; }
    this.selected = agent.key;
    el.classList.remove('hidden');
    const tools = Object.entries(agent.toolCounts).sort((a, b) => b[1] - a[1]);
    el.innerHTML = `
      <div class="insp-head" style="border-color:${hex(agent.def.color)}">
        <div><b>${agent.def.name}</b> <small>${esc(agent.key)}</small><div class="muted">${esc(agent.def.role)}</div></div>
        <button class="ghost" id="closeInsp">✕</button>
      </div>
      <div class="kv"><span>State</span><b data-state="${agent.state}">${agent.state}</b></div>
      <div class="kv"><span>Zone</span><b>${esc(agent.zone)}</b></div>
      <div class="kv"><span>Current task</span><b>${esc(agent.currentTask)}</b></div>
      <div class="kv"><span>Tokens (approx)</span><b>${fmt(agent.tokens)}</b></div>
      <div class="muted sec">Tool usage</div>
      <div class="tools">${tools.length ? tools.map(([t, n]) => `<span class="tool">${esc(t)} <b>${n}</b></span>`).join('') : '<span class="muted">none yet</span>'}</div>
      <div class="muted sec">Recent activity</div>
      <ol class="recent">${agent.recent.slice(0, 12).map((e) => `<li><time>${new Date(e.ts).toLocaleTimeString()}</time> ${KIND_ICON[e.kind] || '·'} ${esc(e.summary)}</li>`).join('') || '<li class="muted">quiet so far</li>'}</ol>`;
    el.querySelector('#closeInsp').addEventListener('click', () => this.handlers.onSelect(null));
  }

  setTokens(tokens, cost) {
    this.$('tokens').textContent = `tokens in ${fmt(tokens.input || 0)} · out ${fmt(tokens.output || 0)}${cost ? ` · $${cost.toFixed(3)}` : ''}`;
  }

  logEvent(e) {
    if (e.kind === 'usage' || e.kind === 'board' || e.kind === 'hello') return;
    const li = document.createElement('li');
    const def = AGENT_DEFS[e.agent] || AGENT_DEFS.director;
    li.dataset.agent = e.agent || 'director';
    li.className = `k-${e.kind}${e.error ? ' err' : ''}`;
    li.innerHTML = `<time>${new Date(e.ts || Date.now()).toLocaleTimeString()}</time>
      <span class="dot" style="background:${hex(def.color)}"></span>
      <b>${def.name}</b> <span class="icon">${KIND_ICON[e.kind] || '·'}</span> ${esc(e.summary)}
      ${e.source && e.source !== 'hook' ? `<small class="src">${e.source}</small>` : ''}`;
    if (this.filter !== 'all' && li.dataset.agent !== this.filter) li.style.display = 'none';
    const list = this.$('events');
    list.prepend(li);
    while (list.children.length > 200) list.lastChild.remove();
  }

  renderFilter() {
    for (const li of this.$('events').children) li.style.display = this.filter === 'all' || li.dataset.agent === this.filter ? '' : 'none';
  }
}

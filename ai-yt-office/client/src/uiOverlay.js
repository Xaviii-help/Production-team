// HUD: topic launcher (live + simulate), stage tracker, roster, slide-out Agent Inspector, event/token feed, FPS.
import { AGENT_DEFS } from './AgentAvatar.js';
import { DEFAULT_STAGES } from '../../shared/hookMapper.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const time = (ts) => new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const KIND_ICON = { tool_start: '▶', tool_end: '■', agent_start: '🪑', agent_stop: '🤝', narration: '💬', pipeline: '🎬', prompt: '⌨', notification: '🔔', stop: '⏹', session_start: '⚡' };
const DEFAULT_TOPIC = 'Create a 60-second YouTube Short on how WebGPU works';
const DIRECTOR = { name: 'Director', color: 0xfcc419 };

export class UIOverlay {
  constructor(root, { onRun, onSimulate, onStop, onSelect, onLibrary }) {
    this.root = root;
    this.onSelect = onSelect;
    this.filter = 'all';
    this.selected = null;
    root.innerHTML = `
      <header class="topbar panel">
        <div class="brand">🎬 <b>AI YouTube Office</b></div>
        <span class="pill" id="conn">offline</span>
        <form id="runForm">
          <input id="topic" value="${esc(DEFAULT_TOPIC)}" placeholder="${esc(DEFAULT_TOPIC)}" autocomplete="off" aria-label="Video topic" />
          <button type="submit" id="runBtn" title="Run the real Claude Code pipeline on the server">▶ Run Pipeline</button>
          <button type="button" id="simBtn" class="sim" title="Play the full 5-role choreography locally, no API calls">🎬 Simulate Pipeline</button>
          <button type="button" id="stopBtn" class="ghost">⏹</button>
        </form>
        <button type="button" id="libBtn" class="ghost" title="Watch the finished video and all previous ones">🎞️ Videos</button>
        <span class="fps" id="fps">-- fps</span>
      </header>

      <div class="leftcol">
        <aside class="stages panel" id="stages"></aside>
        <aside class="roster panel" id="roster"></aside>
      </div>

      <section class="inspector panel" id="inspector" aria-hidden="true"></section>

      <section class="log panel">
        <div class="log-head">
          <b>Event feed</b>
          <select id="filter">
            <option value="all">all</option>
            ${Object.keys(AGENT_DEFS).map((k) => `<option value="${k}">${AGENT_DEFS[k].name} · ${AGENT_DEFS[k].role}</option>`).join('')}
          </select>
          <span class="tokens" id="tokens">tokens in 0 · out 0</span>
        </div>
        <ol id="events"></ol>
      </section>
      <div class="toast hidden" id="toast"></div>`;

    this.$ = (id) => root.querySelector('#' + id);
    const topic = () => this.$('topic').value.trim() || DEFAULT_TOPIC;
    this.$('runForm').addEventListener('submit', (e) => { e.preventDefault(); onRun(topic()); });
    this.$('simBtn').addEventListener('click', () => onSimulate(topic()));
    this.$('stopBtn').addEventListener('click', () => onStop());
    this.$('libBtn').addEventListener('click', () => onLibrary?.());
    this.$('filter').addEventListener('change', (e) => { this.filter = e.target.value; this.renderFilter(); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') onSelect(null); });
    this.renderStages({ active: 'none', status: 'idle', stages: [] });
  }

  setConnection(status) {
    const el = this.$('conn');
    el.textContent = { live: '● live', demo: '● simulating', offline: '○ server offline', connecting: '◌ connecting' }[status] || status;
    el.dataset.status = status;
  }

  setRunning(running, topic) {
    this.$('runBtn').disabled = running;
    this.$('simBtn').disabled = running;
    this.$('runBtn').textContent = running ? '⏳ Running…' : '▶ Run Pipeline';
    if (topic) this.$('topic').value = topic;
  }

  /** Highlight the Videos button when a new video is ready. */
  flagNewVideo(on = true) { this.$('libBtn').classList.toggle('new', on); }

  setFps(fps) {
    const el = this.$('fps');
    el.textContent = `${Math.round(fps)} fps`;
    el.dataset.level = fps >= 55 ? 'good' : fps >= 35 ? 'ok' : 'bad';
  }

  toast(msg, ms = 4000) {
    const t = this.$('toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
  }

  renderStages(board) {
    const names = board.stages?.length ? board.stages : DEFAULT_STAGES.map((name) => ({ name, done: false }));
    const cur = board.active !== 'none' ? names.findIndex((s) => !s.done) : -1;
    this.$('stages').innerHTML = `
      <div class="muted">project</div><div class="proj">${esc(board.active)}</div>
      <div class="muted">status: <b>${esc(board.status)}</b>${board.qaScore != null ? ` · QA <b>${esc(board.qaScore)}/10</b>` : ''}${board.qaLoops ? ` · loops ${esc(board.qaLoops)}` : ''}</div>
      <ul>${names.map((s, k) => `<li class="${s.done ? 'done' : k === cur ? 'current' : ''}">${s.done ? '✔' : k === cur ? '◉' : '○'} ${esc(s.name)}</li>`).join('')}</ul>`;
  }

  renderRoster(agents) {
    this.$('roster').innerHTML = Object.values(agents).map((a) => `
      <button class="chip ${this.selected === a.key ? 'sel' : ''}" data-key="${a.key}">
        <span class="badge" style="background:${hex(a.def.color)}">${a.def.badge}</span>
        <span><b>${a.def.name}</b><small>${esc(a.def.role)}</small></span>
        <em data-state="${a.state}">${a.state}</em>
      </button>`).join('');
    this.$('roster').querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => this.onSelect(b.dataset.key === this.selected ? null : b.dataset.key)));
  }

  renderInspector(agent) {
    const el = this.$('inspector');
    if (!agent) { el.classList.remove('open'); el.setAttribute('aria-hidden', 'true'); this.selected = null; return; }
    this.selected = agent.key;
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
    const tools = Object.entries(agent.toolCounts).sort((a, b) => b[1] - a[1]);
    const ct = agent.currentTool;
    const files = [...agent.files];
    el.innerHTML = `
      <div class="insp-head" style="--c:${hex(agent.def.color)}">
        <span class="badge big" style="background:${hex(agent.def.color)}">${agent.def.badge}</span>
        <div><b>${agent.def.name}</b> · ${esc(agent.def.role)}<div class="muted">${esc(agent.def.zone)}</div></div>
        <button class="ghost close" id="closeInsp" aria-label="Close">✕</button>
      </div>
      <div class="kv"><span>State</span><b data-state="${agent.state}">${agent.state}</b></div>
      <div class="kv"><span>Active skill</span><b class="mono">${esc(agent.activeSkill)}</b></div>
      <div class="kv"><span>Doing</span><b>${esc(agent.currentTask)}</b></div>
      <div class="kv"><span>Tokens (approx)</span><b>${fmt(agent.tokens)}</b></div>

      <div class="sec">Current tool call</div>
      ${ct ? `<div class="toolcall ${ct.done ? 'done' : 'live'}"><span class="mono">${esc(ct.tool)}</span> ${esc(ct.summary)}<small>${ct.done ? 'finished' : 'running'} · ${time(ct.ts)}</small></div>`
        : '<div class="muted">No tool calls yet</div>'}
      <div class="tools">${tools.map(([t, n]) => `<span class="tool">${esc(t)} <b>${n}</b></span>`).join('')}</div>

      <div class="sec">Output files</div>
      <ul class="files">${files.length ? files.map((f) => `<li class="mono" title="${esc(f)}">📄 ${esc(f.replace(/^.*workspace\/projects\//, ''))}</li>`).join('') : '<li class="muted">Nothing written yet</li>'}</ul>

      <div class="sec">Speech history</div>
      <ol class="speech">${agent.speech.slice(0, 14).map((s) => `<li><time>${time(s.ts)}</time> ${esc(s.text)}</li>`).join('') || '<li class="muted">Quiet so far</li>'}</ol>`;
    el.querySelector('#closeInsp').addEventListener('click', () => this.onSelect(null));
  }

  setTokens(tokens, cost) {
    this.$('tokens').textContent = `tokens in ${fmt(tokens.input || 0)} · out ${fmt(tokens.output || 0)}${cost ? ` · $${cost.toFixed(3)}` : ''}`;
  }

  logEvent(e) {
    if (e.kind === 'usage' || e.kind === 'board' || e.kind === 'hello') return;
    const def = AGENT_DEFS[e.agent] || DIRECTOR;
    const who = AGENT_DEFS[e.agent] ? e.agent : 'director';
    const li = document.createElement('li');
    li.dataset.agent = who;
    li.className = `k-${e.kind}${e.error ? ' err' : ''}`;
    li.innerHTML = `<time>${time(e.ts)}</time><span class="dot" style="background:${hex(def.color)}"></span><b>${def.name}</b> <span class="icon">${KIND_ICON[e.kind] || '·'}</span> ${esc(e.summary)}${e.source && e.source !== 'hook' ? ` <small class="src">${e.source}</small>` : ''}`;
    if (this.filter !== 'all' && who !== this.filter) li.style.display = 'none';
    const list = this.$('events');
    list.prepend(li);
    while (list.children.length > 250) list.lastChild.remove();
  }

  renderFilter() {
    for (const li of this.$('events').children) li.style.display = this.filter === 'all' || li.dataset.agent === this.filter ? '' : 'none';
  }
}

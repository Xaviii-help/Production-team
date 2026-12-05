// Live connection to the office bridge (ws://localhost:3001/ws via the Vite proxy)
// plus a self-contained Demo Simulation Mode that replays a realistic pipeline.

const STAGES = ['Research', 'Script & Package', 'Production', 'QA', 'Publish Staging'];

export class SocketClient {
  constructor({ onEvent, onStatus }) {
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.ws = null;
    this.retry = 0;
    this.demoTimers = [];
    this.demo = false;
    this.url = new URLSearchParams(location.search).get('ws')
      || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  }

  connect() {
    try { this.ws = new WebSocket(this.url); } catch { return this.scheduleReconnect(); }
    this.onStatus?.('connecting');
    this.ws.onopen = () => { this.retry = 0; this.onStatus?.(this.demo ? 'demo' : 'live'); };
    this.ws.onmessage = (m) => { if (!this.demo) { try { this.onEvent(JSON.parse(m.data)); } catch {} } };
    this.ws.onclose = () => { if (!this.demo) this.onStatus?.('offline'); this.scheduleReconnect(); };
    this.ws.onerror = () => this.ws?.close();
  }
  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), Math.min(10000, 1000 * 2 ** this.retry++));
  }
  get live() { return this.ws?.readyState === 1; }

  // ─────────── REST helpers ───────────
  async startPipeline(topic, notes) {
    const r = await fetch('/api/pipeline', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic, notes }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
    return body;
  }
  async stopPipeline() { await fetch('/api/pipeline/stop', { method: 'POST' }).catch(() => {}); }

  // ─────────── Demo Simulation Mode ───────────
  setDemo(on, topic) {
    this.demo = on;
    this.demoTimers.forEach(clearTimeout);
    this.demoTimers = [];
    this.onStatus?.(on ? 'demo' : this.live ? 'live' : 'offline');
    if (on) this.runDemo(topic || 'Why the Moon is slowly drifting away');
  }

  runDemo(topic) {
    const slug = topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const P = `workspace/projects/${slug}`;
    const stages = STAGES.map((name) => ({ name, done: false }));
    const log = [];
    let tokens = { input: 0, output: 0 };
    let t = 0;
    let id = 100000;
    const at = (delay, evt) => {
      t += delay;
      this.demoTimers.push(setTimeout(() => this.onEvent({ id: id++, ts: new Date().toISOString(), source: 'demo', agent: 'director', ...evt }), t));
    };
    const board = (status = 'in-progress') => ({ kind: 'board', board: { active: slug, status, stages: stages.map((s) => ({ ...s })), log: [...log], projects: [] } });
    const tick = (k, line) => { stages[k].done = true; log.push(`- ${new Date().toISOString().slice(0, 19)}Z | ${line}`); };
    const usage = (agent, i, o) => { tokens = { input: tokens.input + i, output: tokens.output + o }; return { kind: 'usage', agent, tokens: { ...tokens } }; };
    const tool = (agent, toolName, summary, extra = {}) => [
      { kind: 'tool_start', agent, tool: toolName, summary, ...extra },
      { kind: 'tool_end', agent, tool: toolName, summary: `✓ ${summary}` },
    ];
    const work = (agent, steps) => steps.forEach(([d, name, s, extra]) => {
      const [a, b] = tool(agent, name, s, extra);
      at(d, a); at(1200, b); at(50, usage(agent, 1800 + Math.round(Math.random() * 2500), 300 + Math.round(Math.random() * 900)));
    });
    const dispatch = (target, desc) => {
      at(1500, { kind: 'tool_start', agent: 'director', tool: 'Agent', target, summary: `Assigning ${target}: ${desc}`, zone: 'whiteboard' });
      at(900, { kind: 'agent_start', agent: target, summary: `${target} sat down at the desk` });
    };
    const handoff = (agent) => {
      at(1200, { kind: 'agent_stop', agent, summary: `${agent} handed off` });
      at(300, { kind: 'tool_end', agent: 'director', tool: 'Agent', summary: `✓ ${agent} done` });
    };

    at(200, { kind: 'pipeline', status: 'started', topic, summary: `Pipeline started: ${topic}` });
    at(300, { kind: 'prompt', summary: `Use the yt-pipeline-orchestrator skill to produce a YouTube video about "${topic}"` });
    at(800, { kind: 'tool_start', agent: 'director', tool: 'Skill', summary: 'Using skill yt-pipeline-orchestrator', zone: 'whiteboard' });
    at(1500, { kind: 'narration', agent: 'director', summary: `Kickoff! New project "${slug}". Producer researches first, then edit, QA, and channel staging.` });
    work('director', [[1500, 'Write', `Writing brief.md`], [800, 'Edit', 'Editing task_plan.md', { zone: 'whiteboard' }]]);
    at(300, board());

    // Producer
    dispatch('producer', 'research + script + package');
    work('producer', [
      [1200, 'WebSearch', `Googling "${topic} latest research"`], [900, 'WebFetch', 'Reading nasa.gov/…'],
      [900, 'Write', 'Writing research.md'], [600, 'Skill', 'Using skill yt-script-and-package'],
      [1200, 'Write', 'Writing script.md'], [1000, 'Write', 'Writing package.md'],
    ]);
    at(400, { kind: 'narration', agent: 'producer', summary: 'Hook locked: open on the payoff in 4 seconds. Title: "The Moon Is Leaving Us (Slowly)"' });
    at(800, (tick(0, 'producer → producer | research.md with 8 sourced facts'), tick(1, 'producer → editor | script.md 7m10s, title + thumbnail picked'), board()));
    handoff('producer');

    // Editor
    dispatch('editor', 'EDL, voiceover, render draft');
    work('editor', [
      [1000, 'Read', 'Reading script.md'], [900, 'Write', 'Writing voiceover.md'], [900, 'Write', 'Writing edl.json'],
      [800, 'Write', 'Writing render.sh'], [900, 'Bash', '$ bash render.sh'], [1800, 'Bash', '$ ffprobe -v error -show_entries format=duration draft.mp4'],
    ]);
    at(400, { kind: 'narration', agent: 'editor', summary: 'draft.mp4 rendered: 7:08, 1080p30, 41 cuts.' });
    at(500, (tick(2, 'editor → qa-reviewer | draft.mp4 7:08 rendered'), board()));
    handoff('editor');

    // QA (screening room)
    dispatch('qa-reviewer', 'screen draft.mp4');
    work('qa-reviewer', [
      [1000, 'Read', 'Reading edl.json'],
      [900, 'Bash', '$ ffmpeg -i draft.mp4 -vf fps=1/10 qa/frames/f_%03d.jpg', { zone: 'screening' }],
      [2500, 'Bash', '$ ffprobe -show_entries stream=width,height,r_frame_rate draft.mp4', { zone: 'screening' }],
      [3000, 'Read', 'Reading f_001.jpg', { zone: 'screening' }], [2500, 'Read', 'Reading f_021.jpg', { zone: 'screening' }],
      [2500, 'Read', 'Reading f_042.jpg', { zone: 'screening' }],
      [2000, 'Write', 'Writing qa_report.md', { zone: 'screening' }],
    ]);
    at(400, { kind: 'narration', agent: 'qa-reviewer', summary: 'Hook 5/5, pacing 4/5, sourcing 5/5. VERDICT: PASS — minor: tighten 02:40 intro to section 3.' });
    at(500, (tick(3, 'qa-reviewer → channel-manager | VERDICT: PASS'), board()));
    handoff('qa-reviewer');

    // Channel manager
    dispatch('channel-manager', 'metadata + upload staging');
    work('channel-manager', [
      [1000, 'Read', 'Reading qa_report.md'], [900, 'Write', 'Writing metadata.json'], [900, 'Write', 'Writing upload_checklist.md'],
    ]);
    at(400, { kind: 'narration', agent: 'channel-manager', summary: '14 tags, 6 chapters, description front-loads "moon drifting away". Staged as private.' });
    at(500, (tick(4, 'channel-manager → done | metadata.json + checklist staged'), board('staged')));
    handoff('channel-manager');

    at(1500, { kind: 'pipeline', status: 'done', summary: `Video staged in ${P}/ — QA PASS, title "The Moon Is Leaving Us (Slowly)"`, tokens });
    at(1000, { kind: 'stop', summary: 'Director finished the turn' });
    // loop the demo
    this.demoTimers.push(setTimeout(() => { if (this.demo) this.runDemo(topic); }, t + 20000));
  }
}

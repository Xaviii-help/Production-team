// Live connection to the office bridge (ws://localhost:3001/ws through the Vite proxy)
// plus a local "Simulate Pipeline" mode that replays a realistic 4-agent run with no API calls.

const STAGES = ['Research', 'Script & Package', 'Production', 'QA', 'Publish Staging'];
const DEFAULT_TOPIC = 'Create a 60-second YouTube Short on how WebGPU works';

export class SocketClient {
  constructor({ onEvent, onStatus }) {
    this.onEvent = onEvent;
    this.onStatus = onStatus;
    this.ws = null;
    this.retry = 0;
    this.timers = [];
    this.simulating = false;
    this.url = new URLSearchParams(location.search).get('ws')
      || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  }

  connect() {
    try { this.ws = new WebSocket(this.url); } catch { return this.scheduleReconnect(); }
    if (!this.simulating) this.onStatus?.('connecting');
    this.ws.onopen = () => { this.retry = 0; if (!this.simulating) this.onStatus?.('live'); };
    // While simulating, live events are ignored so the two streams don't fight over the avatars.
    this.ws.onmessage = (m) => { if (this.simulating) return; try { this.onEvent(JSON.parse(m.data)); } catch { /* bad frame */ } };
    this.ws.onclose = () => { if (!this.simulating) this.onStatus?.('offline'); this.scheduleReconnect(); };
    this.ws.onerror = () => this.ws?.close();
  }
  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), Math.min(10000, 1000 * 2 ** this.retry++));
  }
  get live() { return this.ws?.readyState === 1; }

  // ─────────── REST ───────────
  async startPipeline(topic, notes) {
    const r = await fetch('/api/pipeline', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic, notes }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
    return body;
  }
  async stopPipeline() { await fetch('/api/pipeline/stop', { method: 'POST' }).catch(() => {}); }

  // ─────────── Simulate Pipeline ───────────
  stopSimulation() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.simulating = false;
    this.onStatus?.(this.live ? 'live' : 'offline');
  }

  simulate(topic = DEFAULT_TOPIC) {
    this.stopSimulation();
    this.simulating = true;
    this.onStatus?.('demo');

    const slug = topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'untitled';
    const P = `workspace/projects/${slug}`;
    const subject = topic.replace(/^create (a|an)\s+/i, '').replace(/^\d+-second youtube short on\s+/i, '').replace(/^youtube (video|short) (about|on)\s+/i, '');
    const isShort = /short|60-second|60 second/i.test(topic);
    const title = `${subject.replace(/^how\s+/i, 'How ').replace(/^\w/, (c) => c.toUpperCase())} — in ${isShort ? '60 Seconds' : '7 Minutes'}`.slice(0, 60);
    const stages = STAGES.map((name) => ({ name, done: false }));
    const log = [];
    let tokens = { input: 0, output: 0 };
    let t = 0, id = 100000;

    const at = (delay, make) => {
      t += delay;
      this.timers.push(setTimeout(() => {
        const evt = typeof make === 'function' ? make() : make;
        this.onEvent({ id: id++, ts: new Date().toISOString(), source: 'demo', agent: 'director', ...evt });
      }, t));
    };
    const board = (status = 'in-progress') => () => ({ kind: 'board', board: { active: slug, status, stages: stages.map((s) => ({ ...s })), log: [...log], projects: [] } });
    const tick = (k, line, status) => () => { stages[k].done = true; log.push(`- ${new Date().toISOString().slice(0, 19)}Z | ${line}`); return board(status)(); };
    const usage = (agent) => () => {
      tokens = { input: tokens.input + 1500 + Math.round(Math.random() * 2500), output: tokens.output + 250 + Math.round(Math.random() * 800) };
      return { kind: 'usage', agent, tokens: { ...tokens } };
    };
    const tool = (agent, steps) => steps.forEach(([d, name, summary, extra = {}]) => {
      at(d, { kind: 'tool_start', agent, tool: name, summary, ...extra });
      at(1100, { kind: 'tool_end', agent, tool: name, summary: `✓ ${summary}` });
      at(60, usage(agent));
    });
    const file = (n) => ({ file: `${P}/${n}` });
    const dispatch = (target, desc, firstToolDelay) => {
      at(1800, { kind: 'tool_start', agent: 'director', tool: 'Agent', target, summary: `Assigning ${target}: ${desc}`, zone: 'whiteboard' });
      at(600, { kind: 'agent_start', agent: target, summary: `${target} picked up the task` });
      t += firstToolDelay; // let the War Room handoff meeting play out
    };
    const stop = (agent) => {
      at(1200, { kind: 'agent_stop', agent, summary: `${agent} handed off` });
      at(200, { kind: 'tool_end', agent: 'director', tool: 'Agent', summary: `✓ ${agent} finished` });
    };

    // ── Kickoff (Director = main Claude session) ──
    at(200, { kind: 'pipeline', status: 'started', topic, summary: `Pipeline started: ${topic}` });
    at(400, { kind: 'prompt', summary: `Use the yt-pipeline-orchestrator skill: "${topic}"` });
    at(1500, { kind: 'tool_start', agent: 'director', tool: 'Skill', skill: 'yt-pipeline-orchestrator', summary: 'Using skill yt-pipeline-orchestrator' });
    at(1500, { kind: 'narration', agent: 'director', summary: `New project "${slug}". Producer first, then Editor, QA in the screening room, Channel Manager last.` });
    at(1800, { kind: 'tool_start', agent: 'director', tool: 'Write', summary: 'Writing brief.md', ...file('brief.md') });
    at(900, { kind: 'tool_start', agent: 'director', tool: 'Edit', summary: 'Editing task_plan.md', file: 'workspace/task_plan.md' });
    at(300, board());

    // ── Zone 1: Producer ──
    dispatch('producer', 'research, hook, script, title + thumbnail', 5500);
    tool('producer', [
      [0, 'Read', 'Reading brief.md'],
      [900, 'WebSearch', `Googling "${subject.slice(0, 40)} explained"`],
      [1200, 'WebFetch', 'Reading gpuweb.github.io/gpuweb/explainer'],
      [1000, 'Write', 'Writing research.md', file('research.md')],
      [800, 'Skill', 'Using skill yt-script-and-package', { skill: 'yt-script-and-package' }],
      [1500, 'Write', 'Writing script.md', file('script.md')],
      [1100, 'Write', 'Writing package.md', file('package.md')],
    ]);
    at(400, { kind: 'narration', agent: 'producer', summary: `Hook in 2s, payoff by 45s. Title: "${title}"` });
    at(600, tick(0, 'producer | research.md: 7 sourced facts'));
    at(200, tick(1, 'producer → editor | script.md + package.md ready'));
    stop('producer');

    // ── Zone 2: Editor ──
    dispatch('editor', 'voiceover, EDL, graphics, render draft', 6500);
    tool('editor', [
      [0, 'Skill', 'Using skill yt-video-production', { skill: 'yt-video-production' }],
      [900, 'Read', 'Reading script.md'],
      [1000, 'Write', 'Writing voiceover.md', file('voiceover.md')],
      [1000, 'Write', 'Writing edl.json', file('edl.json')],
      [900, 'Write', 'Writing graphics/pipeline-diagram.md', file('graphics/pipeline-diagram.md')],
      [900, 'Write', 'Writing render.sh', file('render.sh')],
      [1200, 'Bash', '$ bash render.sh  # 1080×1920, 30fps'],
      [2200, 'Bash', '$ ffprobe -v error -show_entries format=duration draft.mp4'],
    ]);
    at(400, { kind: 'narration', agent: 'editor', summary: `draft.mp4 rendered: ${isShort ? '0:58 vertical, 14 cuts' : '7:08, 41 cuts'}.` });
    at(600, tick(2, 'editor → qa-reviewer | draft.mp4 rendered'));
    stop('editor');

    // ── Zone 3: QA in the Screening Room ──
    dispatch('qa-reviewer', 'screen draft.mp4, retention + pacing audit', 8000);
    tool('qa-reviewer', [
      [0, 'Skill', 'Using skill yt-qa-screening', { skill: 'yt-qa-screening' }],
      [1200, 'Bash', '$ ffprobe -show_entries stream=width,height,r_frame_rate draft.mp4', { zone: 'screening' }],
      [1600, 'Bash', '$ ffmpeg -i draft.mp4 -vf fps=1/5 qa/frames/f_%03d.jpg', { zone: 'screening' }],
      [2200, 'Read', 'Reading f_001.jpg', { zone: 'screening' }],
      [2000, 'Read', 'Reading f_006.jpg', { zone: 'screening' }],
      [2000, 'Read', 'Reading f_012.jpg', { zone: 'screening' }],
      [1600, 'Write', 'Writing qa_report.md', { zone: 'screening', ...file('qa_report.md') }],
    ]);
    at(400, { kind: 'narration', agent: 'qa-reviewer', summary: 'Hook 5/5 · pacing 4/5 · sourcing 5/5 → VERDICT: PASS' });
    at(600, tick(3, 'qa-reviewer → channel-manager | VERDICT: PASS'));
    stop('qa-reviewer');

    // ── Zone 4: Channel Manager ──
    dispatch('channel-manager', 'metadata, chapters, SEO, upload staging', 8000);
    tool('channel-manager', [
      [0, 'Read', 'Reading qa_report.md'],
      [900, 'Read', 'Reading package.md'],
      [1100, 'Write', 'Writing metadata.json', file('metadata.json')],
      [1100, 'Write', 'Writing upload_checklist.md', file('upload_checklist.md')],
      [900, 'Edit', 'Editing task_plan.md', { file: 'workspace/task_plan.md' }],
    ]);
    at(400, { kind: 'narration', agent: 'channel-manager', summary: `12 tags, #Shorts, description front-loads "${subject.slice(0, 30)}". Staged as private.` });
    at(600, tick(4, 'channel-manager → done | metadata.json + checklist staged', 'staged'));
    stop('channel-manager');

    at(4000, () => ({ kind: 'pipeline', status: 'done', summary: `✅ Staged in ${P}/ — QA PASS · "${title}"`, tokens }));
    at(800, { kind: 'stop', summary: 'Director finished the turn' });
    this.timers.push(setTimeout(() => { this.simulating = false; this.onStatus?.(this.live ? 'live' : 'offline'); }, t + 12000));
  }
}

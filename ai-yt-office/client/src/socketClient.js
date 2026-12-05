// Live connection to the office bridge (ws://localhost:3001/ws through the Vite proxy)
// plus a local "Simulate Pipeline" mode that replays a realistic 4-agent run with no API calls.
// The simulator feeds raw Claude Code hook payloads through the SAME toSlim() → mapHook() the server uses,
// so what you see in simulation is exactly what a live run produces.
import { toSlim, mapHook, createMapperContext } from '../../shared/hookMapper.js';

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
    const r = await fetch('/api/run-pipeline', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic, notes }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
    return body;
  }
  async stopPipeline() { await fetch('/api/run-pipeline/stop', { method: 'POST' }).catch(() => {}); }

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
    const ctx = createMapperContext();
    let tokens = { input: 0, output: 0 };
    let t = 0, id = 100000;

    const send = (evt) => this.onEvent({ id: id++, ts: new Date().toISOString(), source: 'demo', agent: 'director', ...evt });
    const at = (delay, fn) => { t += delay; this.timers.push(setTimeout(fn, t)); };
    // A raw hook payload, exactly as Claude Code would write it to the hook's stdin.
    const hook = (delay, raw) => at(delay, () => mapHook(toSlim(raw), ctx).forEach((e) => send({ ...e, source: 'demo' })));
    const direct = (delay, evt) => at(delay, () => send(typeof evt === 'function' ? evt() : evt));

    const board = (status = 'in-progress') => ({ kind: 'board', board: { active: slug, status, stages: stages.map((x) => ({ ...x })), log: [...log], projects: [] } });
    const tick = (k, line, status) => direct(400, () => { stages[k].done = true; log.push(`- ${new Date().toISOString().slice(0, 19)}Z | ${line}`); return board(status); });
    const usage = (agent) => direct(60, () => {
      tokens = { input: tokens.input + 1500 + Math.round(Math.random() * 2500), output: tokens.output + 250 + Math.round(Math.random() * 800) };
      return { kind: 'usage', agent, tokens: { ...tokens } };
    });
    const f = (n) => `${P}/${n}`;
    /** One tool call inside a subagent: PreToolUse → PostToolUse (+ stream-json usage). */
    const toolCall = (agent, delay, tool_name, tool_input) => {
      hook(delay, { hook_event_name: 'PreToolUse', agent_type: agent, agent_id: `sim-${agent}`, tool_name, tool_input });
      hook(1100, { hook_event_name: 'PostToolUse', agent_type: agent, agent_id: `sim-${agent}`, tool_name, tool_input, tool_response: { ok: true } });
      usage(agent);
    };
    const director = (delay, tool_name, tool_input) => hook(delay, { hook_event_name: 'PreToolUse', tool_name, tool_input });
    /** Director dispatches a subagent: Agent tool call → SubagentStart → (work) → SubagentStop → Agent tool returns. */
    const desk = (agent, description, firstDelay, calls, narration, stageTicks) => {
      director(1800, 'Agent', { subagent_type: agent, description });
      hook(400, { hook_event_name: 'SubagentStart', agent_type: agent, agent_id: `sim-${agent}` });
      calls.forEach(([d, name, input], i) => toolCall(agent, i === 0 ? firstDelay : d, name, input));
      direct(400, { kind: 'narration', agent, summary: narration });
      stageTicks.forEach(([k, line, status]) => tick(k, line, status));
      hook(1000, { hook_event_name: 'SubagentStop', agent_type: agent, agent_id: `sim-${agent}`, last_assistant_message: narration });
      hook(200, { hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { subagent_type: agent, description } });
    };

    // ── Kickoff: the Director (main session) ──
    direct(200, { kind: 'pipeline', status: 'started', topic, summary: `Pipeline started (simulated): ${topic}` });
    director(1200, 'Skill', { skill: 'yt-pipeline-orchestrator' });
    direct(1400, { kind: 'narration', agent: 'director', summary: `New project "${slug}". Producer first, then Editor, QA in the screening room, Channel Manager last.` });
    director(1600, 'Write', { file_path: f('brief.md') });
    director(900, 'Edit', { file_path: 'workspace/task_plan.md' });
    direct(300, board());

    desk('producer', 'research, hook, script, title + thumbnail', 3500, [
      [0, 'Read', { file_path: f('brief.md') }],
      [900, 'WebSearch', { query: `${subject.slice(0, 40)} explained` }],
      [1200, 'WebFetch', { url: 'https://gpuweb.github.io/gpuweb/explainer/' }],
      [900, 'Glob', { pattern: 'workspace/projects/*/package.md' }],
      [900, 'Write', { file_path: f('research.md') }],
      [800, 'Skill', { skill: 'yt-script-and-package' }],
      [1500, 'Write', { file_path: f('script.md') }],
      [1100, 'Write', { file_path: f('package.md') }],
    ], `Hook in 2s, payoff by 45s. Title: "${title}"`, [[0, 'producer | research.md: 7 sourced facts'], [1, 'producer → editor | script.md + package.md ready']]);

    desk('editor', 'voiceover, EDL, graphics, render draft', 5500, [
      [0, 'Skill', { skill: 'yt-video-production' }],
      [900, 'Read', { file_path: f('script.md') }],
      [900, 'Grep', { pattern: '\\[TEXT:', path: f('script.md') }],
      [1000, 'Write', { file_path: f('voiceover.md') }],
      [1000, 'Write', { file_path: f('edl.json') }],
      [900, 'Write', { file_path: f('graphics/pipeline-diagram.md') }],
      [900, 'Write', { file_path: f('render.sh') }],
      [1200, 'Bash', { command: 'bash render.sh  # ffmpeg 1080x1920 30fps' }],
      [2500, 'Bash', { command: 'npx remotion render TitleCard graphics/title.mp4' }],
      [2200, 'Bash', { command: 'ffprobe -v error -show_entries format=duration draft.mp4' }],
    ], `draft.mp4 rendered: ${isShort ? '0:58 vertical, 14 cuts' : '7:08, 41 cuts'}.`, [[2, 'editor → qa-reviewer | draft.mp4 rendered']]);

    desk('qa-reviewer', 'screen draft.mp4, retention + pacing audit', 7000, [
      [0, 'Skill', { skill: 'yt-qa-screening' }],
      [1200, 'Bash', { command: 'ffprobe -show_entries stream=width,height,r_frame_rate draft.mp4' }],
      [1600, 'Bash', { command: 'ffmpeg -i draft.mp4 -vf fps=1/5 qa/frames/f_%03d.jpg' }],
      [2200, 'Read', { file_path: f('qa/frames/f_001.jpg') }],
      [2000, 'Read', { file_path: f('qa/frames/f_006.jpg') }],
      [1500, 'Read', { file_path: f('script.md') }],
      [1600, 'Write', { file_path: f('qa_report.md') }],
    ], 'Hook 5/5 · pacing 4/5 · sourcing 5/5 → VERDICT: PASS', [[3, 'qa-reviewer → channel-manager | VERDICT: PASS']]);

    desk('channel-manager', 'metadata, chapters, SEO, upload staging', 6500, [
      [0, 'Read', { file_path: f('qa_report.md') }],
      [900, 'Read', { file_path: f('package.md') }],
      [1100, 'Write', { file_path: f('metadata.json') }],
      [1100, 'Write', { file_path: f('upload_checklist.md') }],
      [900, 'Edit', { file_path: 'workspace/task_plan.md' }],
    ], `12 tags, #Shorts, description front-loads "${subject.slice(0, 30)}". Staged as private.`, [[4, 'channel-manager → done | metadata.json + checklist staged', 'staged']]);

    direct(4000, () => ({ kind: 'pipeline', status: 'done', summary: `✅ Staged in ${P}/ — QA PASS · "${title}"`, tokens }));
    hook(800, { hook_event_name: 'Stop', last_assistant_message: 'All four desks done; video staged as private.' });
    this.timers.push(setTimeout(() => { this.simulating = false; this.onStatus?.(this.live ? 'live' : 'offline'); }, t + 12000));
  }
}

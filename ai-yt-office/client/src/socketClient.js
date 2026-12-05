// Live connection to the office bridge (ws://localhost:3001/ws through the Vite proxy)
// plus a local "Simulate Pipeline" mode that replays a realistic 4-agent run with no API calls.
// The simulator feeds raw Claude Code hook payloads through the SAME toSlim() → mapHook() the server uses,
// so what you see in simulation is exactly what a live run produces.
import { toSlim, mapHook, createMapperContext, DEFAULT_STAGES as STAGES } from '../../shared/hookMapper.js';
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

    let qaScore = null, qaLoops = '0/1';
    const board = (status = 'in-progress') => ({ kind: 'board', board: { active: slug, status, stages: stages.map((x) => ({ ...x })), log: [...log], projects: [], qaScore, qaLoops } });
    const tick = (k, line, status) => direct(400, () => { if (k != null) stages[k].done = true; log.push(`- ${new Date().toISOString().slice(0, 19)}Z | ${line}`); return board(status); });
    const usage = (agent) => direct(60, () => {
      tokens = { input: tokens.input + 1500 + Math.round(Math.random() * 2500), output: tokens.output + 250 + Math.round(Math.random() * 800) };
      return { kind: 'usage', agent, tokens: { ...tokens } };
    });
    const f = (n) => `${P}/${n}`;
    const S = '.claude/skills';
    /** One tool call inside a subagent: PreToolUse → PostToolUse (+ stream-json usage). */
    const toolCall = (agent, delay, tool_name, tool_input) => {
      hook(delay, { hook_event_name: 'PreToolUse', agent_type: agent, agent_id: `sim-${agent}`, tool_name, tool_input });
      hook(1100, { hook_event_name: 'PostToolUse', agent_type: agent, agent_id: `sim-${agent}`, tool_name, tool_input, tool_response: { ok: true } });
      usage(agent);
    };
    const director = (delay, tool_name, tool_input) => hook(delay, { hook_event_name: 'PreToolUse', tool_name, tool_input });
    const status = (agent, text, delay = 400) => direct(delay, { kind: 'narration', agent, status: true, summary: text });
    /**
     * Director dispatches a subagent: Agent tool call → SubagentStart → [STATUS] start → tools → [STATUS] done → SubagentStop.
     * The final status line is the subagent's last message, exactly what the SubagentStop hook carries.
     */
    const desk = (agent, description, firstDelay, calls, startStatus, endStatus, stageTicks, before) => {
      director(1800, 'Agent', { subagent_type: agent, description });
      hook(400, { hook_event_name: 'SubagentStart', agent_type: agent, agent_id: `sim-${agent}` });
      status(agent, startStatus, 900);
      calls.forEach(([d, name, input], i) => toolCall(agent, i === 0 ? firstDelay : d, name, input));
      status(agent, endStatus);
      before?.();
      stageTicks.forEach(([k, line, st]) => tick(k, line, st));
      hook(1000, { hook_event_name: 'SubagentStop', agent_type: agent, agent_id: `sim-${agent}`, last_assistant_message: `[STATUS]: ${endStatus}\nDetails in the project folder.` });
      hook(200, { hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { subagent_type: agent, description } });
    };

    // ── Kickoff: the Director (main session) ──
    direct(200, { kind: 'pipeline', status: 'started', topic, summary: `Pipeline started (simulated): ${topic}` });
    // The Director walks to the whiteboard and briefs the team (main.js briefTeam) while writing the brief + plan.
    director(1200, 'Skill', { skill: 'yt-pipeline-orchestrator' });
    status('director', `Briefing: ${slug} · Producer → Editor → QA → Channel Manager`, 1400);
    director(1600, 'Write', { file_path: f('brief.md') });
    director(900, 'Edit', { file_path: 'workspace/task_plan.md' });
    direct(300, board());
    direct(3200, { kind: 'narration', agent: 'director', status: true, summary: 'Brief locked: one promise, 60s vertical. Pia, you are up.' });

    desk('producer', `Project ${slug}. Brief: ${f('brief.md')}. Follow your skill.`, 3000, [
      [0, 'Read', { file_path: f('brief.md') }],
      [900, 'WebSearch', { query: `${subject.slice(0, 40)} explained` }],
      [1200, 'WebFetch', { url: 'https://gpuweb.github.io/gpuweb/explainer/' }],
      [900, 'Write', { file_path: f('research.md') }],
      [800, 'Skill', { skill: 'yt-script-and-package' }],
      [1200, 'Write', { file_path: f('package.md') }],
      [1100, 'Write', { file_path: f('script.md') }],
      [1100, 'Write', { file_path: f('edl.json') }],
      [1000, 'Bash', { command: `node ${S}/yt-script-and-package/scripts/validate_edl.mjs ${f('edl.json')}` }],
    ], 'Researching + writing the 0–5s pattern-interrupt hook',
    `edl.json OK · 11 beats · ${isShort ? '57s' : '7:05'} · "${title.slice(0, 28)}" → Editor`,
    [[0, 'producer | research.md: 7 sourced facts'], [1, 'producer → editor | edl.json OK · 11 beats · 3 titles']]);

    const render = (fix) => [
      [0, 'Skill', { skill: 'yt-video-production' }],
      [900, 'Read', { file_path: f(fix ? 'qa_report.md' : 'edl.json') }],
      [1000, 'Edit', { file_path: f('edl.json') }],
      [900, 'Bash', { command: `node ${S}/yt-script-and-package/scripts/validate_edl.mjs ${f('edl.json')}` }],
      [1000, 'Bash', { command: `node ${S}/yt-video-production/scripts/render_ffmpeg.mjs ${P}` }],
      [3500, 'Read', { file_path: f('render_report.json') }],
    ];
    desk('editor', `Project ${slug}. Render the draft. Follow your skill.`, 4500, render(false),
      'Rendering edl.json → draft.mp4 (kinetic type, captions, lower-thirds)',
      `draft.mp4 rendered · ${isShort ? '0:57 · 1080x1920' : '7:05 · 1920x1080'} · placeholder VO → QA`,
      [[2, 'editor → qa-reviewer | draft.mp4 rendered']]);

    const screen = [
      [0, 'Skill', { skill: 'yt-qa-screening' }],
      [1000, 'Bash', { command: `node ${S}/yt-qa-screening/scripts/qa_scan.mjs ${P}` }],
      [3000, 'Read', { file_path: f('qa/contact_sheet.jpg') }],
      [2000, 'Read', { file_path: f('qa/keyframes.jpg') }],
      [1500, 'Read', { file_path: f('qa/waveform.png') }],
      [1600, 'Write', { file_path: f('qa_report.md') }],
    ];
    desk('qa-reviewer', `Project ${slug}. Screen draft.mp4. Follow your skill.`, 6000, screen,
      'Screening draft.mp4 — contact sheet, waveform, dead air',
      'QA 7/10 FIX · dead air 2.4s @00:43 + static 6s @00:31 → Editor',
      [[null, 'qa-reviewer → editor | QA 7/10 FIX · 2 fixes [editor]']], () => direct(0, () => { qaScore = 7; qaLoops = '1/1'; return board(); }));

    // QA feedback loop: one fix pass, then re-screen
    status('director', 'QA 7/10 — sending back to the Editor for one fix pass', 1200);
    desk('editor', 'Fix pass: apply the [editor] fixes in qa_report.md, re-render.', 4000, render(true),
      'Fix pass: tightening b09 end + splitting the 6s static beat',
      'draft.mp4 re-rendered · 2 fixes applied (00:31, 00:43) → QA',
      [[null, 'editor → qa-reviewer | fix pass: 2 fixes, re-rendered']]);
    desk('qa-reviewer', 'Re-review after fix pass.', 5000, screen,
      'Re-screening the fix pass',
      'QA 9/10 PASS · both fixes landed · placeholder VO noted',
      [[3, 'qa-reviewer → channel-manager | QA 9/10 PASS']], () => direct(0, () => { qaScore = 9; return board(); }));

    desk('channel-manager', `Project ${slug}. QA 9/10. Build the upload package.`, 5500, [
      [0, 'Read', { file_path: f('package.md') }],
      [900, 'Read', { file_path: f('qa_report.md') }],
      [900, 'Read', { file_path: f('captions.srt') }],
      [1100, 'Write', { file_path: f('metadata.json') }],
      [900, 'Write', { file_path: f('upload_package/description.txt') }],
      [700, 'Write', { file_path: f('upload_package/tags.txt') }],
      [700, 'Write', { file_path: f('upload_package/captions.srt') }],
      [700, 'Write', { file_path: f('upload_package/checklist.md') }],
      [900, 'Edit', { file_path: 'workspace/task_plan.md' }],
    ], 'Writing SEO metadata + upload package',
    `upload_package staged · 14 tags · ${isShort ? '#Shorts' : '6 chapters'} · private ✅`,
    [[4, 'channel-manager → done | upload_package/ staged (private)', 'staged']]);

    // Director's final review + sign-off (the Channel Manager handed upload_package/ to the Director at the whiteboard).
    director(3500, 'Glob', { pattern: `${P}/upload_package/*` });
    director(900, 'Read', { file_path: f('metadata.json') });
    director(900, 'Edit', { file_path: 'workspace/task_plan.md' });
    director(700, 'Edit', { file_path: 'workspace/progress.md' });
    tick(null, 'director | sign-off: approved · QA 9/10', 'staged');
    status('director', 'Signed off ✅ QA 9/10 · upload_package ready (private)', 600);
    direct(3500, () => ({ kind: 'pipeline', status: 'done', summary: `✅ Staged in ${P}/upload_package — QA 9/10 after 1 fix pass · "${title}"`, tokens }));
    hook(800, { hook_event_name: 'Stop', last_assistant_message: 'All four desks done; upload package staged as private.' });
    this.timers.push(setTimeout(() => { this.simulating = false; this.onStatus?.(this.live ? 'live' : 'offline'); }, t + 12000));
  }
}

// AI YouTube Office – event bridge
//
//  Claude Code hooks ──POST /api/hook-event──▶ mapHook() ──WS /ws──▶ 3D office
//  3D UI "Run Pipeline" ──POST /api/run-pipeline──▶ spawn `claude -p --output-format stream-json`
//                                                     ├─ hooks (project .claude/settings.json) → /api/hook-event  (movement)
//                                                     └─ stdout stream-json → narration, token + cost counters
//  workspace/task_plan.md ──fs.watch──▶ whiteboard + HUD stage tracker
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { toSlim, mapHook, createMapperContext, deskOf, statusLine, qaScoreOf, DEFAULT_STAGES, ROOT_AGENT, DESKS } from '../shared/hookMapper.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WORKSPACE = path.join(PROJECT_ROOT, 'workspace');
const PLAN = path.join(WORKSPACE, 'task_plan.md');
const PROGRESS = path.join(WORKSPACE, 'progress.md');
const PORT = Number(process.env.PORT || 3001);
const HISTORY_MAX = 400;

const history = [];
let seq = 0;
let mapperCtx = createMapperContext();

const clip = (s, n = 70) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const relPath = (f) => { if (!f) return f; const r = path.relative(PROJECT_ROOT, path.resolve(PROJECT_ROOT, String(f))); return r.startsWith('..') ? String(f) : r.split(path.sep).join('/'); };

// ───────────────────────────── broadcasting ─────────────────────────────
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function emit(evt) {
  const full = { id: ++seq, ts: new Date().toISOString(), source: 'hook', agent: 'director', ...evt };
  if (full.kind !== 'board') {
    history.push(full);
    if (history.length > HISTORY_MAX) history.shift();
  }
  const msg = JSON.stringify(full);
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
  return full;
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ kind: 'hello', ts: new Date().toISOString(), history, board: readBoard(), pipeline: pipelineState() }));
});

// ───────────────────────────── hooks → office actions ─────────────────────────────
/** QA loop: the score lives in the active project's qa_report.md ("SCORE: 7/10"); hooks don't carry it. */
function readQaScore() {
  try {
    const plan = fs.readFileSync(PLAN, 'utf8');
    const active = (plan.match(/^active:\s*(.+)$/m) || [])[1]?.trim();
    if (!active || active === 'none') return null;
    return qaScoreOf(fs.readFileSync(path.join(WORKSPACE, 'projects', active, 'qa_report.md'), 'utf8').slice(0, 400));
  } catch { return null; }
}

function ingest(slim) {
  // Root orchestrator events (no agent_id, e.g. from an older hook script) belong to the Director.
  if (!slim.agent_id || slim.agent_id === ROOT_AGENT) slim = { ...slim, agent_id: ROOT_AGENT, agent_type: DESKS.includes(slim.agent_type) ? slim.agent_type : ROOT_AGENT };
  if (slim.event === 'SubagentStop' && slim.agent_type === 'qa-reviewer' && slim.qa_score == null) {
    const q = readQaScore();
    if (q != null) slim = { ...slim, qa_score: q };
  }
  for (const evt of mapHook({ ...slim, target_file: relPath(slim.target_file) }, mapperCtx)) {
    emit({ source: 'hook', ...evt, ts: new Date().toISOString() });
  }
}

// Slim payload from .claude/hooks/office-broadcast.mjs:
//   { event, agent_id, agent_type, tool_name, target_file, summary, timestamp, ... }
app.post('/api/hook-event', (req, res) => {
  try { ingest(req.body || {}); } catch (e) { console.error('hook-event error:', e.message); }
  res.json({ ok: true }); // always fast, never blocks Claude
});

// Legacy: raw hook stdin POSTed as-is (e.g. `curl --data-binary @- …/hooks/PreToolUse`).
app.post('/hooks/:event', (req, res) => {
  try { ingest(toSlim({ hook_event_name: req.params.event, ...(req.body || {}) })); } catch (e) { console.error('hook error:', e.message); }
  res.json({ ok: true });
});

// ───────────────────────────── board (task_plan.md) ─────────────────────────────
function readBoard() {
  const plan = fs.existsSync(PLAN) ? fs.readFileSync(PLAN, 'utf8') : '';
  const progress = fs.existsSync(PROGRESS) ? fs.readFileSync(PROGRESS, 'utf8') : '';
  const active = (plan.match(/^active:\s*(.+)$/m) || [])[1]?.trim() || 'none';
  let stages = DEFAULT_STAGES.map((name) => ({ name, done: false }));
  let status = 'idle', qaScore = null, qaLoops = null;
  if (active !== 'none') {
    const block = plan.split(/^## /m).find((b) => b.startsWith(active));
    if (block) {
      status = (block.match(/^status:\s*(.+)$/m) || [])[1]?.trim() || 'in-progress';
      qaScore = (block.match(/^qa_score:\s*([\d.]+)/m) || [])[1] ?? null;
      qaLoops = (block.match(/^qa_loops:\s*(\S+)/m) || [])[1] ?? null;
      stages = [...block.matchAll(/^- \[( |x|X)\] (.+)$/gm)].map((m) => ({ name: m[2].trim(), done: m[1] !== ' ' }));
    }
  }
  const log = progress.split('\n').filter((l) => l.startsWith('- ')).slice(-8);
  const pdir = path.join(WORKSPACE, 'projects');
  const projects = fs.existsSync(pdir)
    ? fs.readdirSync(pdir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({ slug: d.name, files: fs.readdirSync(path.join(pdir, d.name)) }))
    : [];
  return { active, status, stages, log, projects, qaScore, qaLoops };
}

let boardTimer;
const pushBoard = () => { clearTimeout(boardTimer); boardTimer = setTimeout(() => emit({ kind: 'board', board: readBoard() }), 150); };
try { fs.watch(WORKSPACE, { recursive: true }, pushBoard); } catch { setInterval(pushBoard, 3000); }

app.get('/api/board', (_req, res) => res.json(readBoard()));
app.get('/api/history', (_req, res) => res.json(history));

// ───────────────────────────── pipeline runs ─────────────────────────────
let run = null; // { runner, topic, startedAt, stop(), tokens, cost }
const pipelineState = () => (run ? { running: true, runner: run.runner, topic: run.topic, startedAt: run.startedAt, tokens: run.tokens, cost: run.cost } : { running: false });

const pipelinePrompt = (topic, notes) => `As the Director, use the yt-pipeline-orchestrator skill to produce a YouTube video about: "${topic}".${notes ? `\nExtra notes from the user: ${notes}` : ''}
Work only inside workspace/. Delegate each stage to the producer, editor, qa-reviewer and channel-manager subagents in order; if QA scores below 8/10, send it back to the editor once, then re-screen.`;

/** Shared handler for stream-json (CLI) and SDK messages: narration, usage, result. Movement comes from hooks. */
function makeStreamHandler(source) {
  const taskAgents = new Map(); // tool_use_id of an Agent/Task call → desk, so subagent text is attributed correctly
  return (m) => {
    if (m.type === 'system' && m.subtype === 'init') {
      emit({ kind: 'pipeline', status: 'init', source, summary: `Model ${m.model} · ${m.agents?.length ?? 0} agents · ${m.skills?.length ?? 0} skills` });
    } else if (m.type === 'user') {
      // tool results: show failures (permission refusals, ERROR lines from the skill scripts) in the feed
      const desk = m.parent_tool_use_id ? taskAgents.get(m.parent_tool_use_id) || 'director' : 'director';
      for (const block of Array.isArray(m.message?.content) ? m.message.content : []) {
        if (block.type !== 'tool_result') continue;
        const text = (Array.isArray(block.content) ? block.content.map((c) => c.text || '').join(' ') : String(block.content || '')).trim();
        const scriptError = /^(ERROR|FAIL)\b/m.test(text);
        if (block.is_error || scriptError) {
          const blocked = /permission|not allowed|denied|requires approval/i.test(text);
          emit({ kind: 'tool_end', source, agent: desk, error: true, action: 'tool_done',
            summary: `✗ ${blocked ? 'Blocked: ' : ''}${clip((text.match(/^(ERROR|FAIL).*$/m) || [text])[0], 150)}` });
        }
      }
    } else if (m.type === 'assistant') {
      const desk = m.parent_tool_use_id ? taskAgents.get(m.parent_tool_use_id) || 'director' : 'director';
      for (const block of m.message?.content || []) {
        if (block.type === 'text' && block.text.trim()) {
          // office-status-narration: prefer the crisp `[STATUS]: …` line for the 3D bubble.
          const st = statusLine(block.text);
          emit({ kind: 'narration', source, agent: desk, status: !!st, summary: st || clip(block.text, 160) });
        }
        if (block.type === 'tool_use' && (block.name === 'Task' || block.name === 'Agent')) taskAgents.set(block.id, deskOf(block.input?.subagent_type));
      }
      const u = m.message?.usage;
      if (u && run) {
        run.tokens.input += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
        run.tokens.output += u.output_tokens || 0;
        emit({ kind: 'usage', source, agent: desk, tokens: { ...run.tokens } });
      }
    } else if (m.type === 'result' && run) {
      run.cost = m.total_cost_usd || 0;
      run.gotResult = true;
      for (const d of (m.permission_denials || []).slice(0, 5)) {
        emit({ kind: 'notification', source, agent: 'director', error: true,
          summary: `Blocked command (not on the allowed list): ${d.tool_name} ${clip(d.tool_input?.command || d.tool_input?.file_path || '', 110)}` });
      }
      emit({ kind: 'pipeline', source, status: m.subtype === 'success' && !m.is_error ? 'done' : 'error', cost: run.cost, tokens: run.tokens, project: readBoard().active,
        summary: m.subtype === 'success' ? clip(m.result, 300) : `Pipeline ended: ${m.subtype}` });
    }
  };
}

function startRun(runner, topic, stop) {
  mapperCtx = createMapperContext();
  run = { runner, topic, startedAt: Date.now(), stop, tokens: { input: 0, output: 0 }, cost: 0, gotResult: false };
  emit({ kind: 'pipeline', status: 'started', summary: `Pipeline started (${runner}): ${topic}`, topic });
}
function endRun() { run = null; pushBoard(); }

// ── Runner 1: headless Claude Code CLI (`claude -p --output-format stream-json`) ──
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const CLI_ALLOWED_TOOLS = [
  'Read', 'Write', 'Edit', 'MultiEdit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Task', 'Agent', 'Skill', 'TodoWrite',
  'Bash(cd:*)', 'Bash(ffmpeg:*)', 'Bash(ffprobe:*)', 'Bash(mkdir:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(head:*)', 'Bash(wc:*)',
  'Bash(command -v:*)', 'Bash(which:*)', 'Bash(bash render.sh)', 'Bash(bash ./render.sh)', 'Bash(chmod +x render.sh)',
  'Bash(npx remotion:*)', 'Bash(espeak-ng:*)', 'Bash(say:*)',
  // Part 4 skill scripts (deterministic helpers — cheaper than hand-written ffmpeg graphs)
  'Bash(node .claude/skills/yt-script-and-package/scripts/validate_edl.mjs:*)',
  'Bash(node .claude/skills/yt-video-production/scripts/render_ffmpeg.mjs:*)',
  'Bash(node .claude/skills/yt-qa-screening/scripts/qa_scan.mjs:*)',
  // Windows: Claude sometimes writes the same paths with backslashes
  'Bash(node .claude\\skills\\yt-script-and-package\\scripts\\validate_edl.mjs:*)',
  'Bash(node .claude\\skills\\yt-video-production\\scripts\\render_ffmpeg.mjs:*)',
  'Bash(node .claude\\skills\\yt-qa-screening\\scripts\\qa_scan.mjs:*)',
];
// Settings overlay for headless runs, passed as a file path (JSON on a Windows command line is fragile).
const PIPELINE_SETTINGS_FILE = path.join(os.tmpdir(), 'ai-yt-office-pipeline-settings.json');
fs.writeFileSync(PIPELINE_SETTINGS_FILE, JSON.stringify({ enabledPlugins: {
  'superpowers@superpowers-marketplace': false, 'superpowers@claude-plugins-official': false, 'superpowers@synced': false,
  // remotion@remotion is skills-only and non-interactive, so it stays on for the Editor.
  // youtube-agent's skills ask the human for voice samples and end on "ship it, or change it?" — interactive only
  'youtube-agent@youtube-agent-skill': false } }, null, 2));
// Windows needs a shell to run claude.cmd; quote every arg ourselves (user text never goes on the command line).
const winQuote = (a) => (/[\s"()*&|<>^]/.test(a) ? `"${a.replace(/"/g, '""')}"` : a);

function runPipelineCLI(topic, notes) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', process.env.PIPELINE_PERMISSION_MODE || 'acceptEdits',
    '--allowedTools', ...CLI_ALLOWED_TOOLS];
  // Run the main thread as the Director agent (.claude/agents/director.md); its hook events map to agent_id "director".
  if (process.env.PIPELINE_AGENT !== '') args.push('--agent', process.env.PIPELINE_AGENT || 'director');
  if (process.env.PIPELINE_MODEL) args.push('--model', process.env.PIPELINE_MODEL);
  // Interactive plugins (superpowers, youtube-agent; enabled in .claude/settings.json) expect a human to answer;
  // nobody does in a headless run, so switch them off here unless PIPELINE_SUPERPOWERS=on.
  if (process.env.PIPELINE_SUPERPOWERS !== 'on') args.push('--settings', PIPELINE_SETTINGS_FILE);
  if (process.env.PIPELINE_MAX_TURNS) args.push('--max-turns', process.env.PIPELINE_MAX_TURNS);
  const isWin = process.platform === 'win32';

  let child;
  try {
    child = spawn(CLAUDE_BIN, isWin ? args.map(winQuote) : args, {
      cwd: PROJECT_ROOT, // loads .claude/settings.json (hooks), agents and skills
      shell: isWin,
      env: { ...process.env, OFFICE_HOOK_URL: `http://localhost:${PORT}/api/hook-event` },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (e) {
    emit({ kind: 'pipeline', status: 'error', summary: `Could not start ${CLAUDE_BIN}: ${e.message}` });
    return false;
  }
  startRun('cli', topic, () => { child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 3000).unref(); });
  run.child = child;
  // Prompt goes in on stdin, so no quoting/injection issues on any OS.
  child.stdin.end(pipelinePrompt(topic, notes));

  const onMessage = makeStreamHandler('cli');
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.trim()) return;
    try { onMessage(JSON.parse(line)); } catch { /* non-JSON line */ }
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  child.on('error', (e) => {
    emit({ kind: 'pipeline', status: 'error', summary: e.code === 'ENOENT' ? `"${CLAUDE_BIN}" not found. Install Claude Code (npm i -g @anthropic-ai/claude-code) or set CLAUDE_BIN.` : `claude failed: ${e.message}` });
    endRun();
  });
  child.on('close', (code, signal) => {
    if (!run || run.child !== child) return;
    if (signal || run.stopping) emit({ kind: 'pipeline', status: 'stopped', summary: 'Pipeline stopped' });
    else if (!run.gotResult) emit({ kind: 'pipeline', status: 'error', summary: `claude exited with code ${code}${stderr ? `: ${clip(stderr, 200)}` : ''}` });
    endRun();
  });
  return true;
}

// ── Runner 2: Claude Agent SDK (in-process) ──
const SDK_ALLOWED_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Task', 'Agent', 'Skill', 'TodoWrite'];
const BASH_SAFE = /^(node\s+\.claude[\\/]skills[\\/]yt-[a-z-]+[\\/]scripts[\\/](validate_edl|render_ffmpeg|qa_scan)\.mjs|ffmpeg|ffprobe|mkdir|ls|cat|head|tail|wc|du|echo|printf|date|test|\[|true|which|command -v|cd|espeak-ng|espeak|say|bash\s+(\S*\/)?render\.sh|sh\s+(\S*\/)?render\.sh|chmod\s+\+x\s+(\S*\/)?render\.sh|\.\/render\.sh)(\s|$)/;
const bashAllowed = (cmd) => {
  if (/[`]|\$\(/.test(cmd)) return false;
  const parts = cmd.split(/\|\||&&|[;|\n]/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((x) => BASH_SAFE.test(x) && !/\brm\b|\bsudo\b|\bcurl\b|\bwget\b/.test(x));
};

async function runPipelineSDK(topic, notes) {
  let query;
  try { ({ query } = await import('@anthropic-ai/claude-agent-sdk')); }
  catch { emit({ kind: 'pipeline', status: 'error', summary: 'Claude Agent SDK not installed: cd server && npm install' }); return; }
  const abortController = new AbortController();
  startRun('sdk', topic, () => abortController.abort());
  const onMessage = makeStreamHandler('sdk');
  try {
    for await (const m of query({
      prompt: pipelinePrompt(topic, notes),
      options: {
        cwd: PROJECT_ROOT,
        settingSources: ['project'],
        allowedTools: SDK_ALLOWED_TOOLS,
        permissionMode: process.env.PIPELINE_PERMISSION_MODE || 'acceptEdits',
        abortController,
        ...(process.env.PIPELINE_MODEL ? { model: process.env.PIPELINE_MODEL } : {}),
        canUseTool: async (toolName, input) => {
          if (SDK_ALLOWED_TOOLS.includes(toolName)) return { behavior: 'allow', updatedInput: input };
          if (toolName === 'Bash' && bashAllowed(String(input.command || ''))) return { behavior: 'allow', updatedInput: input };
          emit({ kind: 'notification', summary: `Blocked ${toolName}: ${clip(input.command || JSON.stringify(input), 80)}` });
          return { behavior: 'deny', message: 'Not permitted in the office sandbox. Use ffmpeg/ffprobe/mkdir/ls or file tools inside workspace/.' };
        },
      },
    })) onMessage(m);
  } catch (e) {
    emit({ kind: 'pipeline', status: abortController.signal.aborted ? 'stopped' : 'error', summary: abortController.signal.aborted ? 'Pipeline stopped' : `Pipeline error: ${clip(e.message, 200)}` });
  } finally { endRun(); }
}

function startHandler(runner) {
  return (req, res) => {
    const topic = String(req.body?.topic || '').trim();
    const notes = String(req.body?.notes || '').trim();
    if (!topic) return res.status(400).json({ error: 'topic is required' });
    if (topic.length > 500) return res.status(400).json({ error: 'topic is too long (max 500 chars)' });
    if (run) return res.status(409).json({ error: 'A pipeline is already running', pipeline: pipelineState() });
    if (runner === 'cli') { if (!runPipelineCLI(topic, notes)) return res.status(500).json({ error: 'could not spawn claude' }); }
    else runPipelineSDK(topic, notes);
    res.json({ ok: true, pipeline: pipelineState() });
  };
}

app.post('/api/run-pipeline', startHandler(process.env.PIPELINE_RUNNER === 'sdk' ? 'sdk' : 'cli')); // headless claude -p (default)
app.post('/api/pipeline', startHandler('sdk')); // Agent SDK runner (kept for programmatic use)
app.post(['/api/run-pipeline/stop', '/api/pipeline/stop'], (_req, res) => {
  if (!run) return res.json({ ok: true, running: false });
  run.stopping = true;
  run.stop();
  res.json({ ok: true });
});
app.get(['/api/run-pipeline', '/api/pipeline'], (_req, res) => res.json(pipelineState()));
app.get('/api/health', (_req, res) => res.json({ ok: true, clients: wss.clients.size, events: history.length, pipeline: pipelineState() }));

// ───────────────────────────── video library (finished + previous projects) ─────────────────────────────
const PROJECTS = path.join(WORKSPACE, 'projects');
const SLUG_OK = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const VIDEO_PREFERENCE = ['final.mp4', 'draft.mp4'];
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = (f, n = 8000) => { try { return fs.readFileSync(f, 'utf8').slice(0, n); } catch { return null; } };
const lines = (t) => (t || '').split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

function projectInfo(slug, full = false) {
  const dir = path.join(PROJECTS, slug);
  const top = fs.readdirSync(dir);
  const video = VIDEO_PREFERENCE.find((f) => top.includes(f)) || top.find((f) => /\.mp4$/i.test(f) && !/^graphics/i.test(f)) || null;
  const meta = readJSON(path.join(dir, 'metadata.json')) || {};
  const render = readJSON(path.join(dir, 'render_report.json')) || {};
  const qa = readText(path.join(dir, 'qa_report.md'), full ? 12000 : 400);
  const metrics = readJSON(path.join(dir, 'qa', 'metrics.json'));
  const edl = readJSON(path.join(dir, 'edl.json')) || {};
  const verdict = (qa?.match(/VERDICT:\s*(PASS|FIX)/i) || [])[1]?.toUpperCase() || null;
  const mtime = fs.statSync(video ? path.join(dir, video) : dir).mtimeMs;
  const info = {
    slug, video, updated: mtime,
    title: meta.title || edl.title || slug.replace(/-/g, ' '),
    qaScore: qaScoreOf(qa) ?? metrics?.score?.total ?? null, qaAuto: !qa && metrics?.score?.total != null, verdict, belowBar: !!meta.below_bar,
    duration: render.duration ?? null, format: render.format || meta.format || null,
    width: render.width ?? null, height: render.height ?? null, audio: render.audio_mode || null,
    staged: top.includes('upload_package'),
  };
  if (!full) return info;
  const up = path.join(dir, 'upload_package');
  const upFiles = fs.existsSync(up) ? fs.readdirSync(up) : [];
  return {
    ...info,
    titleAlternates: meta.title_alternates || [],
    description: readText(path.join(up, 'description.txt')) ?? meta.description ?? '',
    tags: lines(readText(path.join(up, 'tags.txt'))).length ? lines(readText(path.join(up, 'tags.txt'))) : meta.tags || [],
    hashtags: meta.hashtags || [],
    chapters: readText(path.join(up, 'chapters.txt')) || '',
    thumbnailBrief: readText(path.join(up, 'thumbnail_brief.md'), 3000) || '',
    qaReport: qa || '',
    renderWarnings: render.warnings || [],
    contactSheet: fs.existsSync(path.join(dir, 'qa', 'contact_sheet.jpg')) ? 'qa/contact_sheet.jpg' : null,
    files: [...top.filter((f) => !f.startsWith('.')), ...upFiles.map((f) => `upload_package/${f}`)],
  };
}

app.get('/api/projects', (_req, res) => {
  if (!fs.existsSync(PROJECTS)) return res.json([]);
  const list = fs.readdirSync(PROJECTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && SLUG_OK.test(d.name))
    .map((d) => { try { return projectInfo(d.name); } catch { return null; } })
    .filter(Boolean)
    .sort((a, b) => b.updated - a.updated);
  res.json(list);
});
app.get('/api/projects/:slug', (req, res) => {
  const { slug } = req.params;
  if (!SLUG_OK.test(slug) || !fs.existsSync(path.join(PROJECTS, slug))) return res.status(404).json({ error: 'no such project' });
  res.json(projectInfo(slug, true));
});
// Project files (videos stream with HTTP Range so the player can seek). Read-only; dotfiles hidden.
app.use('/api/media', express.static(PROJECTS, { dotfiles: 'ignore', index: false, fallthrough: false, cacheControl: false }));

const dist = path.join(PROJECT_ROOT, 'client', 'dist');
if (fs.existsSync(dist)) app.use(express.static(dist));

// Friendly message instead of a stack trace when the port is taken (usually an older server still running).
function onListenError(err) {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n❌ Port ${PORT} is already in use — an office server is probably still running.`);
    console.error(`   Check: open http://localhost:${PORT}/api/health (if it says ok, just use that one).`);
    console.error(process.platform === 'win32'
      ? `   Stop it (PowerShell): Stop-Process -Id (Get-NetTCPConnection -LocalPort ${PORT} -State Listen).OwningProcess -Force`
      : `   Stop it: kill $(lsof -t -i :${PORT})`);
    console.error('   Tip: run either `npm run dev` OR `npm run server` + `npm run client`, not both.\n');
  } else console.error('Server failed to start:', err.message);
  process.exit(1);
}
server.on('error', onListenError);
wss.on('error', () => {}); // the same listen error is re-emitted here; handled above

function checkTools() {
  const which = (bin) => {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
  };
  const ffmpeg = which('ffmpeg'), claude = which(CLAUDE_BIN);
  console.log(`   ffmpeg: ${ffmpeg || '❌ NOT FOUND — the Editor cannot render. Install it, open a NEW terminal, restart the server.'}`);
  console.log(`   claude: ${claude || '❌ NOT FOUND — Run Pipeline will fail. Install Claude Code or set CLAUDE_BIN.'}`);
  return { ffmpeg, claude };
}
const TOOLS = { ffmpeg: null, claude: null };
app.get('/api/doctor', (_req, res) => res.json({ ...TOOLS, platform: process.platform, node: process.version, cwd: PROJECT_ROOT, board: readBoard(), pipeline: pipelineState(),
  recentErrors: history.filter((e) => e.error || e.status === 'error').slice(-15).map((e) => ({ ts: e.ts, agent: e.agent, summary: e.summary })) }));

server.listen(PORT, () => {
  Object.assign(TOOLS, checkTools());
  console.log(`🏢 AI YT Office bridge on http://localhost:${PORT}  (WS ws://localhost:${PORT}/ws)`);
  console.log(`   hooks → POST /api/hook-event   ·   UI runs → POST /api/run-pipeline (${CLAUDE_BIN} -p)`);
});

// AI YouTube Office – event bridge
//  • POST /hooks/:event   ← Claude Code hooks (.claude/hooks/office-broadcast.mjs)
//  • WS   /ws             → 3D office clients (normalized office events)
//  • POST /api/pipeline   → runs the pipeline with the Claude Agent SDK
//  • GET  /api/board      → parsed workspace/task_plan.md + progress tail
import express from 'express';
import cors from 'cors';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WORKSPACE = path.join(PROJECT_ROOT, 'workspace');
const PLAN = path.join(WORKSPACE, 'task_plan.md');
const PROGRESS = path.join(WORKSPACE, 'progress.md');
const PORT = Number(process.env.PORT || 3001);

const DESKS = ['producer', 'editor', 'qa-reviewer', 'channel-manager'];
const HISTORY_MAX = 300;
const history = [];
let seq = 0;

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

// ───────────────────────────── hook normalization ─────────────────────────────
const relPath = (f) => { const r = path.relative(PROJECT_ROOT, path.resolve(PROJECT_ROOT, String(f))); return r.startsWith('..') ? String(f) : r; };
const toDesk = (t) => (t && DESKS.includes(t) ? t : 'director');
const base = (p) => (p ? path.basename(String(p)) : '');
const clip = (s, n = 70) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function summarizeTool(name, input = {}) {
  switch (name) {
    case 'Read': return `Reading ${base(input.file_path)}`;
    case 'Write': return `Writing ${base(input.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Editing ${base(input.file_path)}`;
    case 'Glob': return `Looking for ${clip(input.pattern, 40)}`;
    case 'Grep': return `Searching "${clip(input.pattern, 40)}"`;
    case 'Bash': return `$ ${clip(input.command, 60)}`;
    case 'WebSearch': return `Googling "${clip(input.query, 50)}"`;
    case 'WebFetch': return `Reading ${clip(input.url, 50)}`;
    case 'Skill': return `Using skill ${input.skill || input.name || ''}`;
    case 'Task': case 'Agent': return `Assigning ${input.subagent_type || 'agent'}: ${clip(input.description || input.prompt, 50)}`;
    case 'TodoWrite': return 'Updating todo list';
    default: return name;
  }
}

function zoneHint(agent, name, input = {}) {
  const cmd = String(input.command || '');
  if (agent === 'qa-reviewer' && (/ffprobe|ffmpeg/.test(cmd) || /\.(jpg|png|mp4)$/i.test(String(input.file_path || '')))) return 'screening';
  if (name === 'Task' || name === 'Agent' || name === 'TodoWrite') return 'whiteboard';
  if (/task_plan\.md|progress\.md/.test(String(input.file_path || ''))) return 'whiteboard';
  return 'desk';
}

function normalizeHook(event, p) {
  const agent = toDesk(p.agent_type);
  const common = { hookEvent: event, sessionId: p.session_id, agentId: p.agent_id };
  switch (event) {
    case 'SessionStart': return { ...common, kind: 'session_start', summary: `Session started (${p.source || 'startup'})` };
    case 'UserPromptSubmit': return { ...common, kind: 'prompt', summary: clip(p.prompt, 120) };
    case 'PreToolUse': {
      const out = { ...common, kind: 'tool_start', agent, tool: p.tool_name, toolUseId: p.tool_use_id, summary: summarizeTool(p.tool_name, p.tool_input), zone: zoneHint(agent, p.tool_name, p.tool_input) };
      if (p.tool_input?.file_path) out.file = relPath(p.tool_input.file_path);
      if (p.tool_name === 'Skill') out.skill = p.tool_input?.skill || p.tool_input?.name;
      if ((p.tool_name === 'Task' || p.tool_name === 'Agent') && p.tool_input?.subagent_type) out.target = toDesk(p.tool_input.subagent_type);
      return out;
    }
    case 'PostToolUse': return { ...common, kind: 'tool_end', agent, tool: p.tool_name, toolUseId: p.tool_use_id, summary: `✓ ${summarizeTool(p.tool_name, p.tool_input)}` };
    case 'PostToolUseFailure': return { ...common, kind: 'tool_end', agent, tool: p.tool_name, error: true, summary: `✗ ${summarizeTool(p.tool_name, p.tool_input)}` };
    case 'SubagentStart': return { ...common, kind: 'agent_start', agent, summary: `${agent} sat down at the desk` };
    case 'SubagentStop': return { ...common, kind: 'agent_stop', agent, summary: `${agent} handed off` };
    case 'Notification': return { ...common, kind: 'notification', summary: clip(p.message, 120) };
    case 'Stop': return { ...common, kind: 'stop', summary: 'Director finished the turn' };
    default: return { ...common, kind: 'raw', summary: event };
  }
}

app.post('/hooks/:event', (req, res) => {
  try { emit({ source: 'hook', ...normalizeHook(req.params.event, req.body || {}) }); }
  catch (e) { console.error('hook error', e); }
  res.json({ ok: true }); // never block Claude
});

// ───────────────────────────── board (task_plan.md) ─────────────────────────────
function readBoard() {
  const plan = fs.existsSync(PLAN) ? fs.readFileSync(PLAN, 'utf8') : '';
  const progress = fs.existsSync(PROGRESS) ? fs.readFileSync(PROGRESS, 'utf8') : '';
  const active = (plan.match(/^active:\s*(.+)$/m) || [])[1]?.trim() || 'none';
  let stages = ['Research', 'Script & Package', 'Production', 'QA', 'Publish Staging'].map((name) => ({ name, done: false }));
  let status = 'idle';
  if (active !== 'none') {
    const block = plan.split(/^## /m).find((b) => b.startsWith(active));
    if (block) {
      status = (block.match(/^status:\s*(.+)$/m) || [])[1]?.trim() || 'in-progress';
      stages = [...block.matchAll(/^- \[( |x|X)\] (.+)$/gm)].map((m) => ({ name: m[2].trim(), done: m[1] !== ' ' }));
    }
  }
  const log = progress.split('\n').filter((l) => l.startsWith('- ')).slice(-8);
  const projects = fs.existsSync(path.join(WORKSPACE, 'projects'))
    ? fs.readdirSync(path.join(WORKSPACE, 'projects'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({
        slug: d.name,
        files: fs.readdirSync(path.join(WORKSPACE, 'projects', d.name)),
      }))
    : [];
  return { active, status, stages, log, projects };
}

let boardTimer;
const pushBoard = () => { clearTimeout(boardTimer); boardTimer = setTimeout(() => emit({ kind: 'board', board: readBoard() }), 150); };
try { fs.watch(WORKSPACE, { recursive: true }, pushBoard); }
catch { setInterval(pushBoard, 3000); } // recursive watch unsupported → poll

app.get('/api/board', (_req, res) => res.json(readBoard()));
app.get('/api/history', (_req, res) => res.json(history));

// ───────────────────────────── pipeline runner (Agent SDK) ─────────────────────────────
let run = null; // { topic, startedAt, abort, tokens, cost }
const pipelineState = () => (run ? { running: true, topic: run.topic, startedAt: run.startedAt, tokens: run.tokens, cost: run.cost } : { running: false });

const ALLOWED_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'Task', 'Agent', 'Skill', 'TodoWrite'];
// Bash is allowed only when EVERY segment (split on ; && || | and newlines) starts with a safe media/inspection command.
const BASH_SAFE = /^(ffmpeg|ffprobe|mkdir|ls|cat|head|tail|wc|du|echo|printf|date|test|\[|true|which|command -v|cd|espeak-ng|espeak|say|bash\s+(\S*\/)?render\.sh|sh\s+(\S*\/)?render\.sh|chmod\s+\+x\s+(\S*\/)?render\.sh|\.\/render\.sh)(\s|$)/;
const bashAllowed = (cmd) => {
  if (/[`]|\$\(/.test(cmd)) return false; // no command substitution
  const parts = cmd.split(/\|\||&&|[;|\n]/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((x) => BASH_SAFE.test(x) && !/\brm\b|\bsudo\b|\bcurl\b|\bwget\b/.test(x));
};

async function runPipeline(topic, notes) {
  let query;
  try { ({ query } = await import('@anthropic-ai/claude-agent-sdk')); }
  catch (e) { emit({ kind: 'pipeline', status: 'error', summary: 'Claude Agent SDK not installed: cd server && npm install' }); run = null; return; }

  const abortController = new AbortController();
  run = { topic, startedAt: Date.now(), abort: abortController, tokens: { input: 0, output: 0 }, cost: 0 };
  const taskAgents = new Map(); // tool_use_id of Task/Agent call → desk
  emit({ kind: 'pipeline', status: 'started', summary: `Pipeline started: ${topic}`, topic });

  const prompt = `Use the yt-pipeline-orchestrator skill to produce a YouTube video about: "${topic}".${notes ? `\nExtra notes from the user: ${notes}` : ''}
Work only inside workspace/. Delegate each stage to the producer, editor, qa-reviewer and channel-manager subagents in order.`;

  try {
    const q = query({
      prompt,
      options: {
        cwd: PROJECT_ROOT,
        settingSources: ['project'], // loads .claude/agents, skills and the broadcasting hooks
        allowedTools: ALLOWED_TOOLS,
        permissionMode: process.env.PIPELINE_PERMISSION_MODE || 'acceptEdits',
        abortController,
        ...(process.env.PIPELINE_MODEL ? { model: process.env.PIPELINE_MODEL } : {}),
        canUseTool: async (toolName, input) => {
          if (ALLOWED_TOOLS.includes(toolName)) return { behavior: 'allow', updatedInput: input };
          if (toolName === 'Bash' && bashAllowed(String(input.command || ''))) return { behavior: 'allow', updatedInput: input };
          emit({ kind: 'notification', summary: `Blocked ${toolName}: ${clip(input.command || JSON.stringify(input), 80)}` });
          return { behavior: 'deny', message: 'Not permitted in the office sandbox. Use ffmpeg/ffprobe/mkdir/ls or file tools inside workspace/.' };
        },
      },
    });

    for await (const m of q) {
      if (m.type === 'system' && m.subtype === 'init') {
        emit({ kind: 'pipeline', status: 'init', source: 'sdk', summary: `Model ${m.model} · ${m.agents?.length ?? 0} agents · ${m.skills?.length ?? 0} skills` });
      } else if (m.type === 'assistant') {
        const desk = m.parent_tool_use_id ? taskAgents.get(m.parent_tool_use_id) || 'director' : 'director';
        for (const block of m.message?.content || []) {
          if (block.type === 'text' && block.text.trim()) emit({ kind: 'narration', source: 'sdk', agent: desk, summary: clip(block.text, 220) });
          if (block.type === 'tool_use' && (block.name === 'Task' || block.name === 'Agent')) taskAgents.set(block.id, toDesk(block.input?.subagent_type));
        }
        const u = m.message?.usage;
        if (u) {
          run.tokens.input += (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
          run.tokens.output += u.output_tokens || 0;
          emit({ kind: 'usage', source: 'sdk', agent: desk, tokens: { ...run.tokens } });
        }
      } else if (m.type === 'result') {
        run.cost = m.total_cost_usd || 0;
        emit({ kind: 'pipeline', source: 'sdk', status: m.subtype === 'success' ? 'done' : 'error', cost: run.cost, tokens: run.tokens,
               summary: m.subtype === 'success' ? clip(m.result, 300) : `Pipeline ended: ${m.subtype}` });
      }
    }
  } catch (e) {
    emit({ kind: 'pipeline', status: abortController.signal.aborted ? 'stopped' : 'error', summary: abortController.signal.aborted ? 'Pipeline stopped' : `Pipeline error: ${clip(e.message, 200)}` });
  } finally {
    run = null;
    pushBoard();
  }
}

app.post('/api/pipeline', (req, res) => {
  const topic = String(req.body?.topic || '').trim();
  if (!topic) return res.status(400).json({ error: 'topic is required' });
  if (run) return res.status(409).json({ error: 'A pipeline is already running', pipeline: pipelineState() });
  runPipeline(topic, String(req.body?.notes || '').trim());
  res.json({ ok: true, pipeline: { running: true, topic } });
});

app.post('/api/pipeline/stop', (_req, res) => {
  if (!run) return res.json({ ok: true, running: false });
  run.abort.abort();
  res.json({ ok: true });
});

app.get('/api/pipeline', (_req, res) => res.json(pipelineState()));
app.get('/api/health', (_req, res) => res.json({ ok: true, clients: wss.clients.size, events: history.length }));

// Serve the built client if present (npm run build in client/)
const dist = path.join(PROJECT_ROOT, 'client', 'dist');
if (fs.existsSync(dist)) app.use(express.static(dist));

server.listen(PORT, () => {
  console.log(`🏢 AI YT Office bridge on http://localhost:${PORT}  (WS ws://localhost:${PORT}/ws)`);
  console.log(`   project root: ${PROJECT_ROOT}`);
});

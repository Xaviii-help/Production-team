// Shared by the hook script, the server and the browser simulator.
//
//   raw Claude Code hook stdin ──toSlim()──▶ slim payload ──mapHook()──▶ office events (with an `action`)
//
// Slim payload (what .claude/hooks/office-broadcast.mjs POSTs to /api/hook-event):
//   { event, agent_id, agent_type, tool_name, target_file, summary, timestamp, session_id, tool_use_id, subagent_type, is_error }

export const DESKS = ['producer', 'editor', 'qa-reviewer', 'channel-manager'];
export const DESK_NAMES = { producer: 'Producer', editor: 'Editor', 'qa-reviewer': 'QA Reviewer', 'channel-manager': 'Channel Manager', director: 'Director' };
export const NEXT_DESK = { producer: 'editor', editor: 'qa-reviewer', 'qa-reviewer': 'channel-manager', 'channel-manager': null };
export const STAGE_OF = { producer: 'Script & Package', editor: 'Production', 'qa-reviewer': 'QA', 'channel-manager': 'Publish Staging' };

const RESEARCH_TOOLS = new Set(['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'LS', 'NotebookRead']);
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const DISPATCH_TOOLS = new Set(['Task', 'Agent']);
const RENDER_RE = /\b(ffmpeg|ffprobe|remotion|render\.sh|espeak(-ng)?|say)\b/;

const basename = (p) => String(p ?? '').split(/[\\/]/).pop();
const clip = (s, n = 80) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export const deskOf = (t) => (t && DESKS.includes(t) ? t : 'director');

export function summarizeTool(name, input = {}) {
  switch (name) {
    case 'Read': return `Reading ${basename(input.file_path)}`;
    case 'Write': return `Writing ${basename(input.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Editing ${basename(input.file_path)}`;
    case 'Glob': return `Looking for ${clip(input.pattern, 40)}`;
    case 'Grep': return `Searching "${clip(input.pattern, 40)}"`;
    case 'Bash': return `$ ${clip(input.command, 64)}`;
    case 'WebSearch': return `Googling "${clip(input.query, 50)}"`;
    case 'WebFetch': return `Reading ${clip(String(input.url || '').replace(/^https?:\/\//, ''), 50)}`;
    case 'Skill': return `Using skill ${input.skill || input.name || ''}`;
    case 'Task': case 'Agent': return `Assigning ${input.subagent_type || 'agent'}: ${clip(input.description || input.prompt, 50)}`;
    case 'TodoWrite': return 'Updating todo list';
    default: return name || '';
  }
}

/** Raw hook stdin → slim payload. Drops file contents, tool responses and prompts. */
export function toSlim(raw = {}) {
  const input = raw.tool_input || {};
  const slim = {
    event: raw.hook_event_name || raw.event || 'Unknown',
    agent_id: raw.agent_id || null,
    agent_type: raw.agent_type || null,
    tool_name: raw.tool_name || null,
    target_file: input.file_path || input.notebook_path || input.path || null,
    summary: raw.tool_name ? summarizeTool(raw.tool_name, input) : '',
    timestamp: new Date().toISOString(),
    session_id: raw.session_id || null,
  };
  if (raw.tool_use_id) slim.tool_use_id = raw.tool_use_id;
  if (raw.tool_name === 'Bash') slim.command = clip(input.command, 160);
  if (raw.tool_name === 'Skill') slim.skill = input.skill || input.name || null;
  if (DISPATCH_TOOLS.has(raw.tool_name)) slim.subagent_type = input.subagent_type || null;
  if (raw.hook_event_name === 'PostToolUseFailure' || raw.tool_response?.is_error) slim.is_error = true;
  if (raw.hook_event_name === 'Stop' || raw.hook_event_name === 'SubagentStop') slim.summary = clip(raw.last_assistant_message || '', 160);
  return slim;
}

/** Per-run memory so handoff sentences can name what a desk actually produced. */
export function createMapperContext() { return { files: {} }; }

function handoffSentence(agent, files, given) {
  const next = NEXT_DESK[agent];
  const made = [...new Set(files)].slice(-3).map(basename);
  if (!made.length && given) return clip(String(given).split(/(?<=[.!?])\s/)[0], 110); // first sentence of the agent's last message
  const what = made.length ? made.join(', ') : 'my part';
  if (agent === 'qa-reviewer') return `QA verdict is in (${what}) — Director, your call on the next step.`;
  if (!next) return `${what} staged — the video is ready for your review.`;
  return `${what} done — over to the ${DESK_NAMES[next]}.`;
}

/**
 * Slim payload → office events. Each event has `kind` (for the feed) and `action` (what the 3D office does):
 *   to_desk | research | work | render | review | skill | tool_done | handoff | next_stage | dispatch | director | turn_end
 */
export function mapHook(slim, ctx = createMapperContext()) {
  const agent = deskOf(slim.agent_type);
  const base = { agent, agentId: slim.agent_id, sessionId: slim.session_id, tool: slim.tool_name, file: slim.target_file, ts: slim.timestamp };

  switch (slim.event) {
    case 'SubagentStart':
      if (agent !== 'director') ctx.files[agent] = [];
      return [{ ...base, kind: 'agent_start', action: 'to_desk', summary: `${DESK_NAMES[agent]} heads to the desk` }];

    case 'SubagentStop': {
      if (agent === 'director') return [{ ...base, kind: 'agent_stop', action: 'director', summary: 'A helper agent finished' }];
      const sentence = handoffSentence(agent, ctx.files[agent] || [], slim.summary);
      const next = NEXT_DESK[agent];
      const out = [{ ...base, kind: 'agent_stop', action: 'handoff', summary: sentence, next }];
      out.push({ ...base, agent: 'director', kind: 'stage', action: 'next_stage', from: agent, next, stageDone: STAGE_OF[agent],
        summary: next ? `${DESK_NAMES[agent]} finished ${STAGE_OF[agent]}. Next up: ${DESK_NAMES[next]}.` : `${DESK_NAMES[agent]} finished ${STAGE_OF[agent]}.` });
      return out;
    }

    case 'PreToolUse': {
      const ev = { ...base, kind: 'tool_start', summary: slim.summary, toolUseId: slim.tool_use_id };
      if (slim.skill) ev.skill = slim.skill;
      if (agent === 'director') {
        if (DISPATCH_TOOLS.has(slim.tool_name)) return [{ ...ev, action: 'dispatch', target: deskOf(slim.subagent_type) }];
        return [{ ...ev, action: 'director' }];
      }
      if (slim.target_file && WRITE_TOOLS.has(slim.tool_name)) (ctx.files[agent] ||= []).push(slim.target_file);
      let action = 'work';
      if (slim.tool_name === 'Skill') action = 'skill';
      else if (RESEARCH_TOOLS.has(slim.tool_name)) action = 'research';
      else if (slim.tool_name === 'Bash' && RENDER_RE.test(slim.command || slim.summary)) action = 'render';
      if (agent === 'qa-reviewer' && (action === 'render' || /\.(mp4|mov|jpg|jpeg|png)$/i.test(slim.target_file || ''))) action = 'review';
      return [{ ...ev, action }];
    }

    case 'PostToolUse':
    case 'PostToolUseFailure':
      return [{ ...base, kind: 'tool_end', action: 'tool_done', error: !!slim.is_error, toolUseId: slim.tool_use_id, summary: `${slim.is_error ? '✗' : '✓'} ${slim.summary}` }];

    case 'Stop':
      return [{ ...base, agent: 'director', kind: 'stop', action: 'turn_end', summary: slim.summary ? `Director: ${slim.summary}` : 'Director finished the turn' }];

    case 'SessionStart': return [{ ...base, kind: 'session_start', action: 'director', summary: 'Claude session started' }];
    case 'UserPromptSubmit': return [{ ...base, kind: 'prompt', action: 'director', summary: slim.summary || 'New prompt' }];
    default: return [{ ...base, kind: 'raw', action: 'director', summary: slim.event }];
  }
}

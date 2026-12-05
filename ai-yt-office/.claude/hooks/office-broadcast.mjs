#!/usr/bin/env node
// Claude Code hook → 3D office. Reads the hook's stdin JSON, slims it to
// { event, agent_id, agent_type, tool_name, target_file, summary, timestamp, ... }
// and POSTs it to the office server. File contents and tool output never leave the machine
// and never travel over the wire.
// Main-thread events (no agent_id) are attributed to OFFICE_ROOT_AGENT (default "director", set in .claude/settings.json).
// It never blocks or breaks Claude: it always exits 0 and gives up after OFFICE_HOOK_TIMEOUT_MS.
import { toSlim } from '../../shared/hookMapper.js';

const URL = process.env.OFFICE_HOOK_URL || 'http://localhost:3001/api/hook-event';
const TIMEOUT = Number(process.env.OFFICE_HOOK_TIMEOUT_MS || 800);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', async () => {
  try {
    if (process.env.OFFICE_HOOKS === 'off') return;
    const body = JSON.stringify(toSlim(JSON.parse(raw || '{}'), { rootAgent: process.env.OFFICE_ROOT_AGENT || 'director' }));
    await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(TIMEOUT) });
  } catch { /* office offline, timeout or bad JSON: ignore */ }
  finally { process.exit(0); }
});

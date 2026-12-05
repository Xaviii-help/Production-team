#!/usr/bin/env node
// Forwards every Claude Code hook payload (read from stdin) to the 3D office server.
// Never blocks Claude: always exits 0, gives up after OFFICE_HOOK_TIMEOUT_MS.
const URL_BASE = process.env.OFFICE_EVENTS_URL || 'http://localhost:3001/hooks';
const TIMEOUT = Number(process.env.OFFICE_HOOK_TIMEOUT_MS || 1500);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', async () => {
  try {
    const payload = JSON.parse(raw || '{}');
    // Trim huge tool responses so the office feed stays light.
    if (payload.tool_response) {
      const s = JSON.stringify(payload.tool_response);
      if (s.length > 2000) payload.tool_response = { truncated: true, preview: s.slice(0, 2000) };
    }
    const event = payload.hook_event_name || 'Unknown';
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    await fetch(`${URL_BASE}/${encodeURIComponent(event)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    }).catch(() => {});
    clearTimeout(t);
  } catch { /* office offline or bad JSON: ignore */ }
  process.exit(0);
});

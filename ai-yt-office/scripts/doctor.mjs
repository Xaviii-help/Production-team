// npm run doctor — one-screen checkup to paste when a run gets stuck. Reads only; changes nothing; no Claude calls.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ws = path.join(root, 'workspace');
const ok = (b) => (b ? '✅' : '❌');
const which = (bin) => { const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null; };
const read = (f, n = 4000) => { try { return fs.readFileSync(f, 'utf8').slice(0, n); } catch { return null; } };
const line = (s = '') => console.log(s);

line(`=== AI YT Office doctor · ${new Date().toISOString()} · ${process.platform} · node ${process.version}`);
const ffmpeg = which('ffmpeg'), claude = which(process.env.CLAUDE_BIN || 'claude');
line(`${ok(ffmpeg)} ffmpeg in this terminal: ${ffmpeg || 'not found'}`);
line(`${ok(claude)} claude in this terminal: ${claude || 'not found'}`);

let srv = null;
try { srv = await (await fetch('http://localhost:3001/api/doctor', { signal: AbortSignal.timeout(2000) })).json(); } catch { /* offline */ }
if (!srv) line('❌ server: not reachable on :3001 (start it with npm run server)');
else {
  line(`${ok(srv.ffmpeg)} ffmpeg as seen by the SERVER: ${srv.ffmpeg || 'not found → restart the server from a NEW terminal after installing ffmpeg'}`);
  line(`${ok(srv.claude)} claude as seen by the SERVER: ${srv.claude || 'not found'}`);
  line(`   pipeline: ${srv.pipeline.running ? `running (${srv.pipeline.runner}) · ${srv.pipeline.topic}` : 'not running'}`);
}

const plan = read(path.join(ws, 'task_plan.md'), 20000) || '';
const active = (plan.match(/^active:\s*(.+)$/m) || [])[1]?.trim() || 'none';
line(`\n--- active project: ${active}`);
if (active !== 'none') {
  const block = (plan.split(/^## /m).find((b) => b.startsWith(active)) || '').trim();
  line(block ? '## ' + block.split('\n').slice(0, 12).join('\n') : '(no block in task_plan.md)');
  const dir = path.join(ws, 'projects', active);
  if (fs.existsSync(dir)) {
    const files = fs.readdirSync(dir);
    line(`files: ${files.join(', ') || '(empty)'}`);
    for (const f of ['brief.md', 'edl.json', 'draft.mp4', 'render_report.json', 'qa_report.md', 'metadata.json']) line(`  ${ok(files.includes(f))} ${f}`);
    const rr = read(path.join(dir, 'render_report.json'));
    if (rr) { try { const j = JSON.parse(rr); line(`render: ${j.duration}s · audio=${j.audio_mode} · warnings: ${(j.warnings || []).join(' | ') || 'none'}`); } catch { /* partial */ } }
    if (fs.existsSync(path.join(dir, '.render'))) line('⚠ .render/ temp folder exists → a render started but did not finish (crashed, timed out or was stopped)');
  } else line(`❌ folder workspace/projects/${active} does not exist`);
}
const prog = (read(path.join(ws, 'progress.md'), 20000) || '').split('\n').filter((l) => l.startsWith('- ')).slice(-8);
line(`\n--- last handoffs (progress.md)\n${prog.join('\n') || '(none)'}`);
if (srv?.recentErrors?.length) line(`\n--- recent errors seen by the server\n${srv.recentErrors.map((e) => `${e.ts.slice(11, 19)} ${e.agent}: ${e.summary}`).join('\n')}`);
line('\n=== paste everything above when asking for help');

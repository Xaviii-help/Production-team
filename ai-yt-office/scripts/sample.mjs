// Free, offline demo of the production skills (no Claude, no API calls):
// copies examples/webgpu-short/edl.json into workspace/projects/sample-webgpu-short/,
// then runs the Producer's EDL check, the Editor's FFmpeg render and the QA scan.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'workspace', 'projects', 'sample-webgpu-short');
fs.mkdirSync(dir, { recursive: true });
fs.copyFileSync(path.join(root, 'examples', 'webgpu-short', 'edl.json'), path.join(dir, 'edl.json'));

const run = (label, script, ...args) => {
  console.log(`\n── ${label} ──`);
  const r = spawnSync(process.execPath, [path.join(root, '.claude', 'skills', script), ...args], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) { console.log(`\n${label} failed (exit ${r.status}).`); process.exit(r.status || 1); }
};
const ff = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
if (ff.error || ff.status !== 0) { console.log('ffmpeg not found on PATH. Install it (Windows: winget install ffmpeg), open a new terminal, and retry.'); process.exit(1); }

run('Producer: validate edl.json', 'yt-script-and-package/scripts/validate_edl.mjs', path.join(dir, 'edl.json'));
console.log('\n(Rendering takes about 20 s to 3 min depending on your PC; progress lines appear below.)');
run('Editor: render draft.mp4', 'yt-video-production/scripts/render_ffmpeg.mjs', dir);
run('QA: scan draft.mp4', 'yt-qa-screening/scripts/qa_scan.mjs', dir);
console.log(`\n✅ Open ${path.join(dir, 'draft.mp4')}\n   QA sheets: ${path.join(dir, 'qa')}`);

#!/usr/bin/env node
// Frame-by-frame QA without reading frame-by-frame: FFmpeg measures, the model reviews 2–3 images.
//
//   node qa_scan.mjs <projectDir> [--video draft.mp4]
//
// Writes qa/contact_sheet.jpg (evenly spaced, timestamped), qa/keyframes.jpg (scene changes, timestamped),
// qa/waveform.png, qa/metrics.json. Prints an AUTO-SCORE /10 and timestamped ISSUE lines (owner: editor|producer).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const projectDir = path.resolve(args.find((a) => !a.startsWith('--')) || '.');
const vi = args.indexOf('--video');
const video = path.join(projectDir, vi >= 0 ? args[vi + 1] : 'draft.mp4');
if (!fs.existsSync(video)) { console.log(`ERROR ${path.relative(process.cwd(), video)} not found — nothing to screen. Ask the Editor to render first.`); process.exit(1); }
const qaDir = path.join(projectDir, 'qa');
fs.mkdirSync(qaDir, { recursive: true });

const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(path.join(projectDir, f), 'utf8')); } catch { return null; } };
const edl = readJSON('edl.json');
const render = readJSON('render_report.json');
const run = (bin, a) => spawnSync(bin, a, { encoding: 'utf8', maxBuffer: 256 << 20 });
const ff = (a) => run('ffmpeg', ['-hide_banner', '-nostats', ...a]);
const t = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf'].find((f) => fs.existsSync(f));
const fontArg = FONT ? `fontfile='${FONT.replace(/\\/g, '/').replace(/:/g, '\\:')}':` : '';

// ── 1. probe ──
const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', video]).stdout || '{}');
const vs = probe.streams?.find((s) => s.codec_type === 'video') || {};
const as = probe.streams?.find((s) => s.codec_type === 'audio');
const dur = parseFloat(probe.format?.duration || 0);
const [fn, fd] = String(vs.r_frame_rate || '0/1').split('/').map(Number);
const fps = fd ? fn / fd : 0;
const SHORT = (vs.height || 0) > (vs.width || 0);

// ── 2. contact sheets ──
const COLS = 6, ROWS = 4, N = COLS * ROWS;
const thumbW = SHORT ? 180 : 320;
const stamp = `drawtext=${fontArg}text='%{pts\\:hms}':x=6:y=h-th-6:fontsize=${SHORT ? 16 : 18}:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=4`;
const every = Math.max(0.5, dur / N);
ff(['-y', '-loglevel', 'error', '-i', video, '-vf', `fps=1/${every.toFixed(3)},scale=${thumbW}:-2,${stamp},tile=${COLS}x${ROWS}:padding=4:color=0x111111`, '-frames:v', '1', '-q:v', '4', path.join(qaDir, 'contact_sheet.jpg')]);

// scene changes (cuts) with timestamps
// 0.08 catches hard cuts between similar-looking text cards (they score ~0.09–0.2); real footage cuts score higher.
const SCENE = 0.08;
const sceneLog = ff(['-i', video, '-an', '-vf', `select='gt(scene,${SCENE})',showinfo`, '-f', 'null', '-']).stderr;
const sceneCuts = [...sceneLog.matchAll(/pts_time:([\d.]+)/g)].map((m) => +(+m[1]).toFixed(2));
ff(['-y', '-loglevel', 'error', '-i', video, '-vf', `select='eq(n\\,0)+gt(scene\\,${SCENE})',scale=${thumbW}:-2,${stamp},tile=${COLS}x${ROWS}:padding=4:color=0x111111`, '-fps_mode', 'vfr', '-frames:v', '1', '-q:v', '4', path.join(qaDir, 'keyframes.jpg')]);

// ── 3. motion: frozen (static) stretches, black frames ──
const freezeLog = ff(['-i', video, '-an', '-vf', 'freezedetect=n=0.003:d=2', '-f', 'null', '-']).stderr;
const freezes = [];
for (const m of freezeLog.matchAll(/freeze_start: ([\d.]+)[\s\S]*?freeze_duration: ([\d.]+)/g)) freezes.push({ start: +(+m[1]).toFixed(2), duration: +(+m[2]).toFixed(2) });
const tail = freezeLog.match(/freeze_start: ([\d.]+)(?![\s\S]*freeze_duration)/); // frozen until the end
if (tail) freezes.push({ start: +(+tail[1]).toFixed(2), duration: +(dur - tail[1]).toFixed(2) });
// visual-change events = scene cuts ∪ ends of static stretches, merged within 0.3s
const changes = [...sceneCuts, ...freezes.map((f) => +(f.start + f.duration).toFixed(2)).filter((x) => x < dur - 0.2)]
  .sort((a, b) => a - b).filter((x, i, arr) => i === 0 || x - arr[i - 1] > 0.3);
const cuts = changes;
const blackLog = ff(['-i', video, '-an', '-vf', 'blackdetect=d=0.3:pix_th=0.05', '-f', 'null', '-']).stderr;
const blacks = [...blackLog.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({ start: +m[1], end: +m[2] }));

// ── 4. audio: dead air, loudness, waveform ──
let silences = [], lufs = null;
if (as) {
  const sil = ff(['-i', video, '-vn', '-af', 'silencedetect=noise=-35dB:d=0.6', '-f', 'null', '-']).stderr;
  const starts = [...sil.matchAll(/silence_start: ([\d.]+)/g)].map((m) => +m[1]);
  const ends = [...sil.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].map((m) => ({ end: +m[1], d: +m[2] }));
  silences = starts.map((s, i) => ({ start: +s.toFixed(2), duration: +(ends[i]?.d ?? dur - s).toFixed(2) }));
  const lo = ff(['-i', video, '-vn', '-af', 'ebur128', '-f', 'null', '-']).stderr;
  const I = [...lo.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop();
  lufs = I ? +I[1] : null;
  ff(['-y', '-loglevel', 'error', '-i', video, '-filter_complex', 'showwavespic=s=1600x240:colors=0x4dabf7', '-frames:v', '1', path.join(qaDir, 'waveform.png')]);
}

// ── 5. score ──
const issues = [];
const issue = (owner, at, msg) => issues.push({ owner, at, msg });
const placeholderVO = render?.audio_mode === 'placeholder';
const beats = edl?.beats || [];
let hook = 0, pacing = 0, dead = 0, caps = 0, tech = 0;

// hook (2): lands ≤5s, opens with motion/VO immediately
const hookBeat = beats[0];
if (hookBeat && hookBeat.end <= 5) hook++; else issue('producer', 0, `hook beat ends at ${hookBeat ? hookBeat.end + 's' : '?'} — must land in 0–5s`);
const lateVO = silences.find((s) => s.start <= 0.05 && s.duration > 0.5);
const firstChange = Math.min(cuts[0] ?? 99, freezes[0]?.start === 0 ? (freezes[0].duration) : 0.3);
if (!lateVO && firstChange <= 1.5) hook++;
else issue('editor', 0, lateVO ? `VO starts late (${lateVO.duration.toFixed(1)}s of silence at the open)` : 'no movement in the first 1.5s — add an animated or kinetic open');

// pacing (2): longest static stretch, cuts per minute
const MAX_STATIC = SHORT ? 5 : 10;
const longFreezes = freezes.filter((f) => f.duration > MAX_STATIC);
if (!longFreezes.length) pacing++;
longFreezes.forEach((f) => issue('editor', f.start, `no visual change for ${f.duration.toFixed(1)}s (max ${MAX_STATIC}s) — add a cut, zoom, B-roll or kinetic text`));
const cpm = dur ? cuts.length / (dur / 60) : 0;
const MIN_CPM = SHORT ? 8 : 4;
if (cpm >= MIN_CPM) pacing++; else issue('editor', 0, `${cpm.toFixed(1)} cuts/min (target ≥ ${MIN_CPM}) — pacing feels slow`);

// dead air (2): gaps ≥ 1.0s after the open (between narration)
const gaps = silences.filter((s) => s.duration >= 1.0 && s.start > 0.05 && s.start < dur - 0.6);
dead = gaps.length === 0 ? 2 : gaps.length <= 2 ? 1 : 0;
gaps.forEach((g) => issue('editor', g.start, `dead air ${g.duration.toFixed(1)}s`));
if (!as) { dead = 0; issue('editor', 0, 'no audio stream'); }

// captions (2): reading speed; size + safe zone
const fastCaps = beats.filter((b) => b.caption && b.caption.length / Math.max(0.1, b.end - b.start) > 17);
if (!fastCaps.length) caps++;
fastCaps.forEach((b) => issue('producer', b.start, `caption too fast (${Math.round(b.caption.length / (b.end - b.start))} chars/s > 17): "${b.caption}"`));
const capPct = render?.caption?.fontsize_pct_of_height;
const capY = render?.caption?.y_frac;
const sizeOk = capPct == null || capPct >= (SHORT ? 3.2 : 3.5);
const safeOk = capY == null || (SHORT ? capY <= 0.72 && capY >= 0.15 : capY <= 0.9);
if (sizeOk && safeOk) caps++;
if (!sizeOk) issue('editor', 0, `caption font ${capPct}% of frame height — too small on phones (≥ ${SHORT ? 3.2 : 3.5}%)`);
if (!safeOk) issue('editor', 0, `captions at ${Math.round(capY * 100)}% height overlap the ${SHORT ? 'Shorts' : 'player'} UI`);

// technical (2): format + duration/black frames
const wantW = edl?.width, wantH = edl?.height, wantFps = edl?.fps;
const fmtOk = (!wantW || (vs.width === wantW && vs.height === wantH)) && (!wantFps || Math.abs(fps - wantFps) < 0.5) && !!as;
if (fmtOk) tech++; else issue('editor', 0, `format ${vs.width}x${vs.height}@${fps.toFixed(2)}${as ? '' : ' no-audio'} ≠ EDL ${wantW}x${wantH}@${wantFps}`);
const edlDur = beats.at(-1)?.end;
const durOk = !edlDur || Math.abs(dur - edlDur) / edlDur <= 0.03;
if (durOk && !blacks.length) tech++;
if (!durOk) issue('editor', 0, `duration ${dur.toFixed(1)}s vs EDL ${edlDur}s`);
blacks.forEach((b) => issue('editor', b.start, `black frames ${(b.end - b.start).toFixed(1)}s`));

const score = hook + pacing + dead + caps + tech;
const notes = [];
if (placeholderVO) notes.push('VO is a placeholder tone (no TTS on the render host): dead-air reflects narration gaps only; a real voiceover is required before publishing');
if (lufs != null && !placeholderVO && (lufs < -18 || lufs > -10)) notes.push(`loudness ${lufs} LUFS (YouTube normalises to ≈ -14)`);
if (SHORT && dur > 60) notes.push(`${dur.toFixed(1)}s is over the 60s Shorts limit`);

const metrics = {
  video: path.basename(video), duration: +dur.toFixed(2), width: vs.width, height: vs.height, fps: +fps.toFixed(2), audio: !!as, format: SHORT ? 'short' : 'long',
  cuts, cuts_per_min: +cpm.toFixed(1), freezes, blacks, silences, loudness_lufs: lufs, caption: render?.caption || null, audio_mode: render?.audio_mode || 'unknown',
  score: { total: score, hook, pacing, dead_air: dead, captions: caps, technical: tech },
  issues: issues.sort((a, b) => a.at - b.at).map((i) => ({ ...i, at: t(i.at) })), notes,
  sheets: ['qa/contact_sheet.jpg', 'qa/keyframes.jpg', as ? 'qa/waveform.png' : null].filter(Boolean),
};
fs.writeFileSync(path.join(qaDir, 'metrics.json'), JSON.stringify(metrics, null, 2));

console.log(`AUTO-SCORE ${score}/10 (hook ${hook}/2 · pacing ${pacing}/2 · dead air ${dead}/2 · captions ${caps}/2 · technical ${tech}/2)`);
console.log(`VIDEO ${vs.width}x${vs.height}@${fps.toFixed(0)} · ${t(dur)} · ${cuts.length} cuts (${cpm.toFixed(1)}/min) · ${freezes.length} static stretches ≥2s · ${silences.length} silences · ${lufs ?? '?'} LUFS`);
metrics.issues.forEach((i) => console.log(`ISSUE [${i.owner}] ${i.at} ${i.msg}`));
notes.forEach((n) => console.log(`NOTE ${n}`));
console.log(`SHEETS ${metrics.sheets.join(' ')}`);

#!/usr/bin/env node
// EDL → draft.mp4 with plain FFmpeg (no Node deps). One command, compact output, so the Editor spends few tokens.
//
//   node render_ffmpeg.mjs <projectDir> [--tts auto|none] [--preview] [--out draft.mp4]
//
// Per beat: colour card + motion text by visual.type (title | kinetic | caption | broll | diagram | cta) + burned-in caption
// in the platform safe zone. Whole video: lower-thirds, Shorts progress bar, VO track (TTS if available, else a labelled
// placeholder "speech tone" so QA can still measure dead air). Writes draft.mp4, captions.srt, render_report.json.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const projectDir = path.resolve(args.find((a) => !a.startsWith('--')) || '.');
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : def; };
const PREVIEW = !!opt('preview', false);
const TTS = String(opt('tts', 'auto'));
const OUT = String(opt('out', 'draft.mp4'));

const edlPath = path.join(projectDir, 'edl.json');
if (!fs.existsSync(edlPath)) { console.log(`ERROR no edl.json in ${projectDir}`); process.exit(1); }
const edl = JSON.parse(fs.readFileSync(edlPath, 'utf8'));
const has = (bin) => spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' }).status === 0;
if (!has('ffmpeg')) { console.log('ERROR ffmpeg not found on PATH — install ffmpeg, or hand render.sh to a human. No render happened.'); process.exit(1); }

const scale = PREVIEW ? 0.5 : 1;
const W = Math.round((edl.width || 1920) * scale / 2) * 2;
const H = Math.round((edl.height || 1080) * scale / 2) * 2;
const FPS = edl.fps || 30;
const SHORT = H > W;
const PAL = { bg: '#0b1020', fg: '#ffffff', accent: '#ff4d4d', ...(edl.palette || {}) };
const beats = edl.beats || [];
const TOTAL = beats.length ? beats.at(-1).end : 0;
const tmp = path.join(projectDir, '.render');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
const warnings = [];

// ── fonts (cross-platform) ──
const FONT_BOLD = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf']
  .find((f) => fs.existsSync(f));
const fontArg = FONT_BOLD ? `fontfile='${FONT_BOLD.replace(/\\/g, '/').replace(/:/g, '\\:')}':` : '';
if (!FONT_BOLD) warnings.push('no bold TTF found; ffmpeg default font used');
// ffmpeg ≥ 6.1 can centre each line of multi-line text; older builds just centre the block.
const CENTER = /text_align/.test(spawnSync('ffmpeg', ['-hide_banner', '-h', 'filter=drawtext'], { encoding: 'utf8' }).stdout || '');

// ── helpers ──
const hex = (c) => String(c || '#000000').replace('#', '0x');
const fmtT = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const wrap = (text, fontsize, maxW = 0.86) => {
  const perLine = Math.max(8, Math.floor((W * maxW) / (fontsize * 0.58)));
  const words = String(text || '').split(/\s+/); const lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > perLine && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  return lines.join('\n');
};
let tcount = 0;
/** drawtext reading from a file (no escaping problems), path relative to tmp/ (cwd of ffmpeg). */
const textFile = (text) => { const f = `t${++tcount}.txt`; fs.writeFileSync(path.join(tmp, f), text); return f; };
const drawtext = (text, o = {}) => {
  const f = textFile(text);
  const parts = [`${fontArg}textfile='${f}'`, `fontcolor=${hex(o.color || PAL.fg)}`, `fontsize=${o.size}`, `line_spacing=${Math.round(o.size * 0.25)}`,
    `x=${o.x ?? '(w-text_w)/2'}`, `y=${o.y ?? '(h-text_h)/2'}`];
  if (CENTER && !o.left) parts.push('text_align=C');
  if (o.alpha) parts.push(`alpha='${o.alpha}'`);
  if (o.box) parts.push('box=1', `boxcolor=${o.boxcolor || 'black@0.55'}`, `boxborderw=${o.boxborder || Math.round(o.size * 0.35)}`);
  if (o.enable) parts.push(`enable='${o.enable}'`);
  if (o.shadow) parts.push(`shadowcolor=black@0.6`, `shadowx=${Math.max(2, o.size / 20 | 0)}`, `shadowy=${Math.max(2, o.size / 20 | 0)}`);
  return `drawtext=${parts.join(':')}`;
};
// Progress goes to stderr so stdout stays the short OK/WARN summary agents read.
const T0 = Date.now();
const progress = (msg) => process.stderr.write(`  [${((Date.now() - T0) / 1000).toFixed(0).padStart(3)}s] ${msg}\n`);
const FF_TIMEOUT = Number(process.env.RENDER_STEP_TIMEOUT_MS || 10 * 60 * 1000);
function ff(argv, label) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...argv], { cwd: tmp, encoding: 'utf8', maxBuffer: 64 << 20, timeout: FF_TIMEOUT });
  if (r.error?.code === 'ETIMEDOUT') { console.log(`ERROR ffmpeg timed out after ${FF_TIMEOUT / 1000}s at ${label} (set RENDER_STEP_TIMEOUT_MS to allow longer)`); process.exit(1); }
  if (r.status !== 0) { console.log(`ERROR ffmpeg failed at ${label}:\n${(r.stderr || '').trim().split('\n').slice(-6).join('\n')}`); process.exit(1); }
}

// ── typography scale ──
const BIG = Math.round(H * (SHORT ? 0.058 : 0.085));
const MID = Math.round(H * (SHORT ? 0.042 : 0.06));
const CAP = Math.round(H * (SHORT ? 0.034 : 0.045));          // caption font: ≥3.4% of height reads on phones
const CAP_Y = SHORT ? 0.66 : 0.8;                               // Shorts: above the bottom ~25% UI overlay
const SAFE = { top: SHORT ? 0.12 : 0.06, bottom: SHORT ? 0.75 : 0.92 };

// ── 1. one segment per beat ──
const list = [];
beats.forEach((b, i) => {
  const d = Math.max(0.2, b.end - b.start);
  const v = b.visual || { type: 'caption', text: b.caption };
  const bg = v.bg || PAL.bg;
  const accent = v.accent || PAL.accent;
  const f = [];
  f.push(`drawbox=x=0:y=0:w=iw:h=${Math.round(H * 0.008)}:color=${hex(accent)}:t=fill`); // brand bar
  const mainText = v.text || b.caption || '';
  // Motion so long beats never sit frozen: slow upward drift + (beats > 4s) a mid-beat accent reveal.
  const motion = v.motion || 'auto';
  const drift = motion === 'none' ? '' : `-t*${Math.round(H * 0.012)}`;
  const midY = `(h*${(SAFE.top + 0.38).toFixed(2)})-text_h/2${drift}`;
  switch (v.type) {
    case 'kinetic': // slide up + fade in, slight overshoot
      f.push(drawtext(wrap(mainText.toUpperCase(), BIG, 0.84), { size: BIG, y: `${midY}+max(0\\,(0.3-t))*${Math.round(H * 0.35)}`, alpha: 'min(1\\,t/0.22)', shadow: true }));
      break;
    case 'title':
      f.push(drawtext(wrap(mainText, BIG, 0.84), { size: BIG, y: midY, alpha: 'min(1\\,t/0.35)', shadow: true }));
      break;
    case 'diagram': {
      const items = (v.items && v.items.length ? v.items : String(mainText).split(/\s*→\s*|\s*->\s*/)).join('  →  ');
      f.push(`drawbox=x=iw*0.06:y=ih*${(SAFE.top + 0.26).toFixed(2)}:w=iw*0.88:h=ih*0.24:color=${hex(accent)}@0.18:t=fill`);
      f.push(drawtext(wrap(items, MID, 0.8), { size: MID, y: midY, alpha: 'min(1\\,t/0.3)' }));
      break;
    }
    case 'broll':
      f.push(`drawbox=x=iw*0.05:y=ih*${(SAFE.top + 0.05).toFixed(2)}:w=iw*0.9:h=ih*0.5:color=white@0.25:t=6`);
      f.push(drawtext('B-ROLL PLACEHOLDER', { size: Math.round(MID * 0.55), y: `h*${(SAFE.top + 0.08).toFixed(2)}`, color: '#adb5bd' }));
      f.push(drawtext(wrap(b.broll || mainText, MID, 0.78), { size: MID, y: midY, alpha: 'min(1\\,t/0.3)' }));
      break;
    case 'cta':
      f.push(`drawbox=x=iw*0.12:y=ih*${(SAFE.top + 0.31).toFixed(2)}:w=iw*0.76:h=ih*0.14:color=${hex(accent)}:t=fill`);
      f.push(drawtext(wrap(mainText, MID, 0.7), { size: MID, y: midY }));
      break;
    default: // caption card
      f.push(drawtext(wrap(mainText, MID, 0.84), { size: MID, y: midY, box: true, boxcolor: 'black@0.35', alpha: 'min(1\\,t/0.25)' }));
  }
  if (motion !== 'none' && d > 4) {
    const half = (d / 2).toFixed(2);
    f.push(`drawbox=x=iw*0.2:y=ih*${(SAFE.top + 0.5).toFixed(2)}:w=iw*0.6:h=ih*0.006:color=${hex(accent)}:t=fill:enable='gte(t\\,${half})'`);
    f.push(`drawbox=x=0:y=0:w=iw*0.012:h=ih:color=${hex(accent)}@0.8:t=fill:enable='gte(t\\,${half})'`);
  }
  if (b.role === 'hook' && i === 0) f.push(`drawbox=x=0:y=0:w=iw:h=ih:color=white@0.85:t=fill:enable='lt(t\\,0.07)'`); // pattern-interrupt flash
  if (b.caption) f.push(drawtext(wrap(b.caption, CAP, 0.86), { size: CAP, y: `h*${CAP_Y}`, box: true }));
  const seg = `seg_${String(i).padStart(3, '0')}.mp4`;
  progress(`video ${i + 1}/${beats.length}  ${b.id} ${v.type} ${d.toFixed(1)}s`);
  ff(['-f', 'lavfi', '-i', `color=c=${hex(bg)}:s=${W}x${H}:r=${FPS}:d=${d.toFixed(3)}`, '-vf', f.join(','),
    '-c:v', 'libx264', '-preset', PREVIEW ? 'ultrafast' : 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS), seg], `beat ${b.id}`);
  list.push(`file '${seg}'`);
});
fs.writeFileSync(path.join(tmp, 'list.txt'), list.join('\n'));
ff(['-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', 'video_raw.mp4'], 'concat');

// ── 2. whole-video overlays: lower-thirds slide in, Shorts progress bar ──
const ov = [];
(edl.lower_thirds || []).forEach((l) => {
  const en = `between(t\\,${l.start}\\,${l.end})`;
  const slide = `max(0\\,(${l.start}+0.3-t))*${Math.round(W * 1.2)}`;
  const y0 = SHORT ? 0.15 : 0.68; // Shorts: top band under the brand bar, clear of the main text and captions
  ov.push(`drawbox=x=0:y=ih*${y0}:w=iw*${SHORT ? 0.78 : 0.42}:h=ih*${SHORT ? 0.075 : 0.13}:color=black@0.7:t=fill:enable='${en}'`);
  ov.push(`drawbox=x=0:y=ih*${y0}:w=iw*0.012:h=ih*${SHORT ? 0.075 : 0.13}:color=${hex(PAL.accent)}:t=fill:enable='${en}'`);
  ov.push(drawtext(l.title || '', { left: true, size: Math.round(MID * 0.8), x: `w*0.04-${slide}`, y: `h*${(y0 + 0.008).toFixed(3)}`, enable: en }));
  if (l.subtitle) ov.push(drawtext(l.subtitle, { left: true, size: Math.round(MID * 0.5), x: `w*0.04-${slide}`, y: `h*${(y0 + (SHORT ? 0.045 : 0.08)).toFixed(3)}`, color: '#ced4da', enable: en }));
});
if (SHORT && TOTAL > 0) ov.push(`drawbox=x=0:y=ih-ih*0.006:w=iw*t/${TOTAL.toFixed(2)}:h=ih*0.006:color=${hex(PAL.accent)}:t=fill`);
progress('joining beats + lower-thirds/progress bar');
if (ov.length) ff(['-i', 'video_raw.mp4', '-vf', ov.join(','), '-c:v', 'libx264', '-preset', PREVIEW ? 'ultrafast' : 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', 'video.mp4'], 'overlays');
else fs.copyFileSync(path.join(tmp, 'video_raw.mp4'), path.join(tmp, 'video.mp4'));

// ── 3. voiceover: TTS if available, else placeholder speech-tone ──
function tts(text, outWav) {
  const tf = path.join(tmp, `vo_${path.basename(outWav, '.wav')}.txt`);
  fs.writeFileSync(tf, text);
  const wpm = String(edl.wpm || (SHORT ? 165 : 150));
  if (has('espeak-ng') || has('espeak')) return spawnSync(has('espeak-ng') ? 'espeak-ng' : 'espeak', ['-s', wpm, '-w', outWav, '-f', tf], { timeout: 45000 }).status === 0 && 'espeak';
  if (process.platform === 'darwin' && has('say')) {
    const aiff = outWav.replace(/\.wav$/, '.aiff');
    return spawnSync('say', ['-r', wpm, '-o', aiff, '-f', tf], { timeout: 45000 }).status === 0 && spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', aiff, outWav]).status === 0 && 'say';
  }
  if (process.platform === 'win32') {
    const ps = `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${outWav.replace(/'/g, "''")}'); $s.Speak([IO.File]::ReadAllText('${tf.replace(/'/g, "''")}')); $s.Dispose()`;
    // time-limited: a stuck PowerShell/SAPI call must not freeze the render (falls back to the placeholder tone)
    return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 45000, stdio: 'ignore' }).status === 0 && 'sapi';
  }
  return false;
}
let audioMode = 'placeholder', ttsEngine = null;
const alist = [];
// A real recorded voiceover in the project folder wins over per-beat TTS.
const realVo = ['voiceover.wav', 'voiceover.mp3', 'voiceover.m4a'].map((n) => path.join(projectDir, n)).find((p) => fs.existsSync(p));
if (realVo) {
  audioMode = 'voiceover';
  ff(['-i', realVo, '-af', `apad,atrim=0:${TOTAL.toFixed(3)}`, '-ar', '48000', '-ac', '2', 'a_full.wav'], 'voiceover file');
  alist.push(`file 'a_full.wav'`);
}
if (!realVo) beats.forEach((b, i) => {
  const d = Math.max(0.2, b.end - b.start);
  const out = `a_${String(i).padStart(3, '0')}.wav`;
  const words = (b.vo || '').trim() ? b.vo.trim().split(/\s+/).length : 0;
  let src = null;
  progress(`voice ${i + 1}/${beats.length}  ${b.id}${words ? '' : ' (silent)'}`);
  if (words && TTS !== 'none') {
    const eng = tts(b.vo, path.join(tmp, `raw_${i}.wav`));
    if (eng) { src = `raw_${i}.wav`; audioMode = 'tts'; ttsEngine = eng; }
  }
  if (src) {
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], { cwd: tmp, encoding: 'utf8' });
    const vd = parseFloat(probe.stdout);
    if (vd > d + 0.15) warnings.push(`${b.id} @${fmtT(b.start)}: VO ${vd.toFixed(1)}s overflows beat ${d.toFixed(1)}s (cut off)`);
    ff(['-i', src, '-af', `apad,atrim=0:${d.toFixed(3)}`, '-ar', '48000', '-ac', '2', out], `vo ${b.id}`);
  } else {
    // speech-like placeholder: 180 Hz tone with a syllable-rate envelope for the VO's natural length, then room silence
    const voDur = words ? Math.min(d - 0.1, (words / (edl.wpm || (SHORT ? 165 : 150))) * 60) : 0;
    const expr = voDur > 0 ? `if(lt(t\\,${voDur.toFixed(2)})\\,0.18*sin(2*PI*180*t)*(0.55+0.45*sin(2*PI*4*t))\\,0)` : '0';
    ff(['-f', 'lavfi', '-i', `aevalsrc=${expr}:s=48000:d=${d.toFixed(3)}`, '-ac', '2', out], `placeholder ${b.id}`);
  }
  alist.push(`file '${out}'`);
});
if (audioMode === 'placeholder') warnings.push('no TTS engine found (espeak-ng / say / Windows SAPI): VO is a placeholder tone; replace with a real voiceover');
fs.writeFileSync(path.join(tmp, 'alist.txt'), alist.join('\n'));
ff(['-f', 'concat', '-safe', '0', '-i', 'alist.txt', '-c:a', 'pcm_s16le', 'audio.wav'], 'audio concat');

// ── 4. mux ──
progress('mixing audio + video → ' + OUT);
const outPath = path.resolve(projectDir, OUT);
ff(['-i', 'video.mp4', '-i', 'audio.wav', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-movflags', '+faststart', outPath], 'mux');

// ── 5. captions.srt + report ──
const srtT = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
const srt = beats.filter((b) => b.caption || b.vo).map((b, k) => `${k + 1}\n${srtT(b.start)} --> ${srtT(b.end)}\n${b.caption || b.vo}\n`).join('\n');
fs.writeFileSync(path.join(projectDir, 'captions.srt'), srt);
const dur = parseFloat(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outPath], { encoding: 'utf8' }).stdout);
const report = {
  engine: 'ffmpeg', output: OUT, preview: PREVIEW, width: W, height: H, fps: FPS, format: SHORT ? 'short' : 'long',
  duration: +dur.toFixed(2), edl_duration: TOTAL, beats: beats.length, audio_mode: audioMode, tts_engine: ttsEngine,
  caption: { fontsize: CAP, fontsize_pct_of_height: +(CAP / H * 100).toFixed(1), y_frac: CAP_Y, safe_zone: SAFE },
  warnings, rendered_at: new Date().toISOString(), host: os.platform(),
};
fs.writeFileSync(path.join(projectDir, 'render_report.json'), JSON.stringify(report, null, 2));
if (!process.env.KEEP_RENDER_TMP) fs.rmSync(tmp, { recursive: true, force: true });

console.log(`OK rendered ${OUT} · ${W}x${H}@${FPS} · ${dur.toFixed(1)}s (EDL ${TOTAL.toFixed(1)}s) · ${beats.length} beats · audio=${audioMode}${ttsEngine ? `(${ttsEngine})` : ''}`);
warnings.forEach((w) => console.log(`WARN  ${w}`));

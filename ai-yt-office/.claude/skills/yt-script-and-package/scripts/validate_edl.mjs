#!/usr/bin/env node
// Validate an edl.json for structure + retention rules. Prints compact OK/WARN/ERROR lines (cheap for the model to read).
// Usage: node validate_edl.mjs <path/to/edl.json>   → exit 1 on any ERROR
import fs from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('usage: validate_edl.mjs <edl.json>'); process.exit(2); }
let edl;
try { edl = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.log(`ERROR cannot parse ${file}: ${e.message}`); process.exit(1); }

const out = [];
const err = (m) => out.push(`ERROR ${m}`);
const warn = (m) => out.push(`WARN  ${m}`);
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const short = edl.format === 'short' || (edl.height > edl.width);
const MAX_BEAT = short ? 6 : 12;
const TYPES = ['title', 'kinetic', 'caption', 'broll', 'diagram', 'cta'];
if (!Array.isArray(edl.beats) || !edl.beats.length) { err('beats[] missing or empty'); }
for (const k of ['width', 'height', 'fps']) if (!Number.isFinite(edl[k])) err(`${k} missing`);

let prevEnd = 0;
const ids = new Set();
(edl.beats || []).forEach((b, i) => {
  const at = `${b.id || `#${i}`} @${fmt(b.start ?? 0)}`;
  if (!b.id) err(`beat #${i} has no id`); else if (ids.has(b.id)) err(`duplicate id ${b.id}`); else ids.add(b.id);
  if (!(b.end > b.start)) err(`${at} end must be > start`);
  if (Math.abs((b.start ?? -1) - prevEnd) > 0.05) err(`${at} starts at ${b.start}, expected ${prevEnd} (beats must be contiguous)`);
  prevEnd = b.end ?? prevEnd;
  const d = (b.end - b.start) || 0;
  if (!b.visual || !TYPES.includes(b.visual.type)) err(`${at} visual.type must be one of ${TYPES.join('|')}`);
  if (d > MAX_BEAT) warn(`${at} ${d.toFixed(1)}s with one visual (max ${MAX_BEAT}s) — split it or add a visual change`);
  if (b.caption) {
    const cps = b.caption.length / d;
    if (cps > 17) warn(`${at} caption ${cps.toFixed(0)} chars/sec (>17) — shorten: "${b.caption}"`);
    if (short && b.caption.length > 44) warn(`${at} caption ${b.caption.length} chars — Shorts captions read best ≤ 44`);
  }
  if (b.vo) {
    const wpm = b.vo.trim().split(/\s+/).length / (d / 60);
    if (wpm > 190) warn(`${at} VO ${Math.round(wpm)} wpm (>190) — too fast, trim words or extend`);
  }
});

const hook = edl.beats?.[0];
if (hook) {
  if (hook.role !== 'hook') warn('first beat role should be "hook"');
  if (hook.end > 5) err(`hook beat ends at ${hook.end}s — must land within 0–5s`);
  if (!['kinetic', 'title'].includes(hook.visual?.type)) warn('hook visual should be "kinetic" or "title" (pattern interrupt)');
  if (hook.vo && hook.vo.split(/\s+/).length > 14) warn('hook VO > 14 words');
}
const total = prevEnd;
if (short && total > 60) err(`Short is ${total.toFixed(1)}s (> 60s)`);
const last = edl.beats?.at(-1);
if (last && last.role === 'cta' && (last.end - last.start) > (short ? 5 : 10)) warn('CTA too long');
(edl.lower_thirds || []).forEach((l, i) => { if (!(l.end > l.start) || l.end > total) err(`lower_thirds[${i}] out of range`); });

const errors = out.filter((l) => l.startsWith('ERROR')).length;
console.log(out.join('\n') || 'no issues');
console.log(`${errors ? 'FAIL' : 'OK'} ${edl.beats?.length || 0} beats · ${total.toFixed(1)}s · ${short ? 'short' : 'long'} · ${errors} errors · ${out.length - errors} warnings`);
process.exit(errors ? 1 : 0);

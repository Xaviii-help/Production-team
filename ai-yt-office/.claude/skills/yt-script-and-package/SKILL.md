---
name: yt-script-and-package
description: Producer desk. Turn a brief into a high-retention YouTube script (0–5s pattern-interrupt hook, beat-by-beat with B-roll/motion-graphic cues), 3 title variations, a thumbnail visual brief, and an Edit Decision List (edl.json) the Editor can render. Use for hooks, scripts, titles, thumbnails or EDLs.
---
# Script & Package (Producer)

Output to `workspace/projects/<slug>/`: `research.md`, `script.md`, `package.md`, `edl.json`.

## 1. Package first (`package.md`)
One promise, decided before writing. Title + thumbnail make it; the first 30s pays it off.
- **3 titles** (≤60 chars, different angles: curiosity gap · stakes/number · contrarian). Mark the pick + why.
- **Thumbnail brief**: focal subject · ≤4 words of text (not repeating the title) · emotion · palette (2 colours + accent) · composition (rule of thirds, face/object ≥40% frame) · what the viewer must "get" in 0.3s.

## 2. Hook (0–5s) — pattern interrupt
Open on the payoff, a surprising claim, or a visual jolt. No greetings, no "in this video". Pick one:
`bold claim` · `myth flip` · `visual impossibility` · `cold-open result` · `direct question with stakes`.
End the hook on an open loop the viewer needs closed. Hook VO ≤ 14 words.

## 3. Beats (`script.md`)
≈150 wpm long-form, ≈165 wpm Shorts. Re-hook every 20–30s (Shorts) / 60–90s (long).
Each beat: `## [mm:ss] <role>` → VO line(s) → `[VISUAL: …]` (B-roll or motion graphic) → `[TEXT: …]` on-screen caption → optional `[SFX: …]`.
Roles: hook · setup · point · proof · payoff · cta. CTA ≤ 5s (Shorts) / 10s.
Every number maps to a source in `research.md`; unverified → `[VERIFY]`.

## 4. EDL (`edl.json`)
Schema + example: read `reference/edl-schema.md` only when writing the EDL.
Rules the validator enforces: beats contiguous from 0, hook beat ≤5s with a `kinetic` or `title` visual, no beat longer than 6s (Shorts) / 12s (long) without a new visual, caption ≤ 17 chars/sec, VO ≤ 190 wpm.

Validate (cheap, run until clean):
```bash
node .claude/skills/yt-script-and-package/scripts/validate_edl.mjs workspace/projects/<slug>/edl.json
```
Fix every `ERROR`; fix `WARN`s unless the script needs them.

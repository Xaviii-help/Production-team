---
name: office-status-narration
description: Every desk and the Director print one short human-readable `[STATUS]: …` line at task start and at completion — these become the floating speech bubbles in the 3D office — and log handoffs to workspace/progress.md. Use for every subagent task.
---
# Office Status Narration

The 3D office moves on hook events automatically (no movement tools — never try to "walk" anywhere). Your words only show up through **status lines**.

## The rule: two lines per task, ≤ 80 chars each
1. **First line of your first message:** `[STATUS]: <verb-ing> <what>` — e.g. `[STATUS]: Researching WebGPU hooks + writing the 0–5s pattern interrupt`
2. **First line of your final message:** `[STATUS]: <result with a number> → <next desk>` — e.g. `[STATUS]: edl.json OK · 11 beats · 57.5s → Editor`

Style: plain text, no markdown, at most one emoji, lead with the artifact or verdict, include one concrete number (beats, seconds, score). The server strips the `[STATUS]:` tag and shows the rest as a bubble; anything longer than 80 chars gets cut.

Examples by desk:
- Producer: `[STATUS]: script.md + 3 titles + edl.json (11 beats, 57s) → Editor`
- Editor: `[STATUS]: draft.mp4 rendered · 0:57 · placeholder VO → QA`
- QA: `[STATUS]: QA 7/10 FIX · dead air @00:43 → Editor`
- Channel Manager: `[STATUS]: upload_package staged · 14 tags · 5 chapters ✅`
- Director: `[STATUS]: QA 7/10 — sending back to Editor for one fix pass`

## Board line
On completion append exactly one line to `workspace/progress.md` (Director may do this for you — don't duplicate if it's already there):
`- 2026-12-05T12:00:00Z | <from-desk> → <to-desk> | <same text as your final STATUS>`

Don't narrate mid-task. Don't repeat the status line elsewhere in the message.

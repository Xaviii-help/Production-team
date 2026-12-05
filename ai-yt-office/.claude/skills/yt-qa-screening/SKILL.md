---
name: yt-qa-screening
description: QA Reviewer desk. Screen draft.mp4 with one FFmpeg scan (contact sheet, scene-cut keyframes, waveform, silence/black/freeze detection, loudness), look at the sheets, audit hook, pacing, caption readability and dead air, and write qa_report.md with exact timestamps, a SCORE x/10 and VERDICT PASS|FIX. Use to review, screen or score a draft video.
---
# QA Screening (QA Reviewer)

Input: `workspace/projects/<slug>/draft.mp4`, `edl.json`, `render_report.json`, `script.md`.
Output: `qa_report.md` (+ `qa/` images and `qa/metrics.json` from the scan).

## 1. Scan (one command — it does all the ffmpeg work)
```bash
node .claude/skills/yt-qa-screening/scripts/qa_scan.mjs workspace/projects/<slug>
```
Prints `AUTO-SCORE n/10 (…)`, `VIDEO …`, `ISSUE [owner] mm:ss …` and `NOTE …` lines. Trust its measurements; don't re-run ffprobe by hand.
No `draft.mp4`? Score the EDL only (hook/pacing/captions from `edl.json`), cap at 6/10, VERDICT: FIX, owner editor: "render missing".

## 2. Look (3 Reads max — images are expensive)
- `qa/contact_sheet.jpg` — 24 timestamped thumbs: text legible at thumbnail size? safe margins? any near-identical runs?
- `qa/keyframes.jpg` — one thumb per visual change: does the hook frame stop the scroll?
- `qa/waveform.png` only if the scan flagged silence or loudness.

## 3. Judge (rubric details: `reference/rubric.md`)
Start from AUTO-SCORE, then adjust **±1 max** for what only eyes catch (illegible text, off-brand colours, hook frame that doesn't match the promise in `package.md`, B-roll placeholders left in a "final"). Say why in one line.

## 4. Write `qa_report.md` (exactly this shape — the server reads the first two lines)
```markdown
SCORE: 7/10
VERDICT: FIX            # PASS if SCORE ≥ 8
| area | score | note |
|---|---|---|
| hook (0–5s) | 2/2 | flash + kinetic title at 00:00.1 |
| pacing | 1/2 | static 6.2s @00:31.0 |
| dead air | 1/2 | … |
| captions | 2/2 | … |
| technical | 1/2 | … |

## Fixes (timestamped, owner in brackets)
1. [editor] 00:43.6 — 2.4s dead air: end b09 at 45.4 or tighten b10 start.
2. [producer] 00:12.0 — VO 200 wpm, cut 6 words.
```
- Every fix has `[owner]` + `mm:ss` + a concrete action. No vague notes ("improve pacing").
- Placeholder VO is a NOTE, not a deduction.
- On a re-review (`qa_loops: 1` in task_plan), add `## Re-review` listing which fixes landed.

Final message = one `[STATUS]: QA 7/10 FIX · 2 fixes for editor` line (see office-status-narration).

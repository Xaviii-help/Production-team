---
name: yt-video-production
description: Editor desk. Render edl.json into workspace/projects/<slug>/draft.mp4 — FFmpeg engine by default (kinetic type, captions, lower-thirds, progress bar, TTS or placeholder VO), Remotion React templates as an upgrade. Also the QA fix pass. Use for rendering, re-rendering, captions, lower-thirds or motion graphics.
---
# Video Production (Editor)

Input: `workspace/projects/<slug>/edl.json` (from the Producer; schema in `../yt-script-and-package/reference/edl-schema.md`) + `script.md`.
Output: `draft.mp4`, `captions.srt`, `render_report.json` in the same folder.

## 1. Check, then render (one command each — don't hand-write ffmpeg graphs)
```bash
node .claude/skills/yt-script-and-package/scripts/validate_edl.mjs workspace/projects/<slug>/edl.json
node .claude/skills/yt-video-production/scripts/render_ffmpeg.mjs workspace/projects/<slug>
```
- Fix validator **errors** in `edl.json` before rendering. Warnings are judgement calls.
- `--preview` renders at half size for a fast look. `--tts none` forces the placeholder voice track.
- The script prints `OK rendered …` plus `WARN` lines and writes `render_report.json`. Read that, not the video.
- If `ffmpeg` is missing: write nothing else — report `render pending: ffmpeg not on PATH` and stop.

## 2. What you may change in `edl.json`
- ✅ Split a long beat into two (same total time), change `visual.type`/`text`/`items`/`motion`, `caption` wording (shorter), `lower_thirds`, `palette`, transitions.
- ✅ Retime beats so VO fits (keep beats contiguous; hook must still end ≤ 5s).
- ❌ Never change `vo` wording or facts — that's the Producer's. If VO is wrong, say so in your handoff.

## 3. Voice
- The renderer auto-detects TTS (`espeak-ng`/`espeak`, macOS `say`, Windows SAPI). With none it lays a **placeholder speech-shaped tone** under each beat's VO length so pacing/dead-air QA still works. Say "placeholder VO" in your status line when that happens.
- Real voice later: drop `voiceover.wav` in the project folder → it wins over TTS (see reference).

## 4. Remotion (optional upgrade — needs Node + Chrome headless download)
Template: `.claude/skills/yt-video-production/remotion-template/` (AnimatedCaptions, KineticText, LowerThird, `calculateMetadata` from the EDL). Only use when the user asks for Remotion or FFmpeg output isn't enough. Steps: `reference/remotion.md`.
The project enables the official **Remotion plugin** (`remotion@remotion`). When you take the Remotion route, first invoke the `remotion:remotion-best-practices` skill (and `remotion:remotion-captions` / `remotion:remotion-render` as needed). If those skills aren't available, carry on with `reference/remotion.md`. FFmpeg stays the default engine.

## 5. Fix pass (when the Director sends QA back)
1. Read `qa_report.md` → only the `FIX` lines owned by `editor`.
2. Apply each in `edl.json` (dead air → shorten beat end / tighten next start; static stretch → split beat or change visual; caption too fast → shorten caption; hook late → move first visual change ≤1.5s).
3. Re-run validator + renderer. Append `## Fix pass` to `render_report.md`-style notes in your final message: one line per fix with its timestamp. One pass only.

## Done =
`draft.mp4` exists, render printed `OK`, final message = `[STATUS]: draft.mp4 rendered · 0:57 · 11 beats · placeholder VO` style line.

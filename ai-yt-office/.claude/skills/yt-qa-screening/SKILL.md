---
name: yt-qa-screening
description: Screen a draft video for technical and retention quality – ffprobe checks, frame sampling, transcript vs script, hook/pacing scoring – and produce a PASS/FIX verdict.
---
# QA Screening

## Technical (only if draft.mp4 exists)
- `ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration -of json draft.mp4`
- Expect 1920×1080, 30fps, one video + one audio stream, duration within ±10% of EDL.
- Frames: `mkdir -p qa/frames && ffmpeg -y -i draft.mp4 -vf fps=1/10 qa/frames/f_%03d.jpg`; Read 3–5 frames (first, middle, last) for text legibility and safe margins.

## Editorial rubric (1–5)
| Area | 5 looks like |
|---|---|
| Hook | Payoff or problem in <5s, open loop by 15s |
| Clarity | One idea per section, no jargon unexplained |
| Pacing | Visual change ≤ every 8–12s, re-hook ≤ every 90s |
| Retention risk | No long intros, no dead air, CTA ≤10s |
| Packaging match | Title/thumbnail promise paid off by 30s |
| Sourcing | Every number traced to research.md |

## Verdict
PASS only if no score < 3 and no technical failure. Otherwise `VERDICT: FIX` with ≤7 numbered fixes, each `[owner] timestamp – problem → fix`.

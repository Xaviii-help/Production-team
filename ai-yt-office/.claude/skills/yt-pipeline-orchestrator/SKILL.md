---
name: yt-pipeline-orchestrator
description: Run the full YouTube production pipeline for a topic by delegating to the office desks in order (producer → editor → qa-reviewer → channel-manager), tracking state in workspace/task_plan.md. Use when asked to "make a video about X", "run the pipeline", or resume an unfinished project.
---
# YouTube Pipeline Orchestrator

You are the **Director**. You do not write scripts or render video yourself – you delegate to subagents and keep the board honest.

## 1. Open the project
- Slug = kebab-case topic, ≤40 chars. Folder: `workspace/projects/<slug>/`.
- Write `brief.md`: topic, audience, target length (default 6–8 min), tone, must-include points from the user.
- Add a block to `workspace/task_plan.md` (keep older projects):
  ```
  ## <slug>
  status: in-progress
  - [ ] Research
  - [ ] Script & Package
  - [ ] Production
  - [ ] QA
  - [ ] Publish Staging
  ```
- Set `active: <slug>` at the top of task_plan.md.

## 2. Delegate in order (one subagent at a time, pass the slug)
| Stage | Subagent | Done when |
|---|---|---|
| Research + Script & Package | `producer` | script.md + package.md exist |
| Production | `editor` | edl.json + render.sh (+ draft.mp4 if ffmpeg) |
| QA | `qa-reviewer` | qa_report.md has a VERDICT line |
| Publish Staging | `channel-manager` | metadata.json + upload_checklist.md |

## 3. QA loop
If `VERDICT: FIX`, send each numbered fix to the assigned desk, then re-run `qa-reviewer`. Max **2** fix loops; after that mark `status: needs-human` and stop.

## 4. Close
Set `status: staged` (or `needs-human`), append a final line to `progress.md`, and reply with: folder path, chosen title, QA verdict, what is real vs pending (e.g. render pending).

Rules: verify each file exists (Glob) before moving on; never mark a box for work that didn't happen.

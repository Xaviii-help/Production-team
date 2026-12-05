---
name: yt-pipeline-orchestrator
description: Director. Run the YouTube pipeline for a topic by delegating to the 4 desks in order — producer (Script & Package) → editor (Render Draft) → qa-reviewer (QA Screening) → if score < 8/10 back to editor once → channel-manager (Upload Package) — using workspace/task_plan.md and workspace/progress.md as the shared file-based plan. Use for "make a video about X", "run the pipeline", or resuming an unfinished project.
---
# YouTube Pipeline Orchestrator (Director)

Used by the `director` agent, which runs as the main session (`"agent": "director"` in `.claude/settings.json`; the server's Run Pipeline adds `--agent director`). If you are a plain main session without that agent, follow this skill anyway: you are the Director.

You coordinate; you never script, render or review yourself. Files are the memory — re-read `task_plan.md` before every decision instead of relying on context.

## 1. Open (or resume) the project
- Slug = kebab-case topic, ≤ 40 chars. Folder `workspace/projects/<slug>/`.
- If `task_plan.md` already has `## <slug>` with unchecked stages → **resume** at the first unchecked one.
- Else write `brief.md` (topic · audience · format `short` ≤60s vertical or `long` · tone · must-include points) and append to `workspace/task_plan.md`, then set the top line `active: <slug>`:
```markdown
## <slug>
status: in-progress
qa_score: -
qa_loops: 0/1
- [ ] Research
- [ ] Script & Package
- [ ] Render Draft
- [ ] QA Screening
- [ ] Upload Package
```

## 2. Delegate in order (one Agent/Task call per desk, sequential — never parallel)
| # | subagent | prompt must include | done when |
|---|---|---|---|
| 1 | `producer` | slug, brief path | `edl.json` validates (OK), `script.md`, `package.md` exist → tick Research + Script & Package |
| 2 | `editor` | slug | `draft.mp4` + `render_report.json` exist → tick Render Draft |
| 3 | `qa-reviewer` | slug | `qa_report.md` first line `SCORE: n/10` → write `qa_score: n` |
| 4 | `channel-manager` | slug, qa_score, `below-bar` flag if any | `metadata.json` + `upload_package/` exist → tick Upload Package, `status: staged` |

Keep each prompt ≤ 3 lines: the desk's own skill knows the procedure. Example: `Project: webgpu-short. Brief: workspace/projects/webgpu-short/brief.md. Follow your skill.`

## 3. QA feedback loop (exactly one retry)
After step 3 read the first two lines of `qa_report.md`:
- `SCORE ≥ 8` → tick QA Screening → step 4.
- `SCORE < 8` and `qa_loops: 0/1` → set `qa_loops: 1/1`, call `editor` with `Fix pass: apply the [editor] fixes in qa_report.md, re-render.` (if fixes are `[producer]`-owned, call `producer` instead with the same wording), then `qa-reviewer` again with `Re-review after fix pass.`
- `SCORE < 8` and `qa_loops: 1/1` → tick QA Screening anyway, go to step 4 with `below-bar: QA n/10`; status ends `needs-human`.

## 4. Board hygiene (cheap, every handoff)
- Append one line to `workspace/progress.md`: `- <ISO time> | <from> → <to> | <≤80 chars>`.
- Tick a checkbox only when the "done when" file check passes (Glob/ls — don't read big files).
- On failure (desk returns without its files): retry that desk once with the error, then `status: needs-human` and stop.

## 5. Sign off (Director's final review)
- Glob `upload_package/` (description, tags, captions, checklist present?) and read `metadata.json` → `title` only.
- Approve: `status: staged` · or `needs-human` with one reason (below-bar, missing file).
- Append `- <ISO time> | director | sign-off: <approved|needs-human> · QA n/10` to `progress.md`.

## 6. Finish
Reply with 3 lines max: final title, `workspace/projects/<slug>/upload_package/`, QA score (+ below-bar if flagged). Nothing is ever uploaded — the package is staged for a human.

Narration: `[STATUS]:` lines per `office-status-narration` at start, at each dispatch, and at the end.

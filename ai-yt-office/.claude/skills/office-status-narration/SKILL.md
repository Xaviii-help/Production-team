---
name: office-status-narration
description: Keep the 3D office and the shared board in sync – how desks announce start, progress and handoffs in workspace/progress.md and task_plan.md. Use whenever a desk starts, hands off, or finishes work.
---
# Office Status Narration

The 3D office animates from Claude Code hook events automatically. Your job is to make the **file board** tell the same story.

- On start: no file write needed (the SubagentStart hook announces you).
- On handoff/finish, append exactly one line to `workspace/progress.md`:
  `- 2026-01-01T12:00:00Z | <from-desk> → <to-desk> | <≤80 char summary>`
- Tick checkboxes in `workspace/task_plan.md` only for completed, verified work.
- Keep messages short and concrete: "Script v1: 7m10s, 5 sections, title picked" – not "Working hard on it!".
- Never delete other desks' lines.

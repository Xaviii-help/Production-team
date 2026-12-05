# 🎬 AI YouTube Office

A 3D office (Three.js) where five animated AI workers walk between desks, a war-room whiteboard, a screening room and the coffee corner. They move **because real Claude Code subagents are working**: Claude Code hooks send every tool call and handoff to a small Node bridge, which forwards them to the browser over WebSocket.

```
Claude Code / Agent SDK ──hooks──▶ server :3001 ──WebSocket──▶ 3D office (Vite :5173)
   .claude/agents  (4 desks)        POST /hooks/:event           avatars · whiteboard · HUD
   .claude/skills  (5 skills)       POST /api/pipeline  ◀──────── "Run Pipeline" button
   workspace/ (shared file board)   fs.watch(task_plan.md) ──────▶ live pipeline board
```

## Quick start

```bash
cd ai-yt-office
npm run setup        # installs root, server and client deps
npm run dev          # server on :3001 + client on :5173
```

Open **http://localhost:5173**.

- **Demo mode** (toggle in the top bar, or `http://localhost:5173/?demo`): replays a full scripted pipeline. You don't need an API key for it.
- **Run Pipeline**: type a topic and press ▶. The server runs the real pipeline through `@anthropic-ai/claude-agent-sdk`. You need Claude credentials, either `ANTHROPIC_API_KEY` or an existing `claude` login. Optional env vars: `PIPELINE_MODEL` and `PIPELINE_PERMISSION_MODE` (default `acceptEdits`).
- **Interactive Claude Code**: run `claude` inside `ai-yt-office/` and say *"make a video about …"*. The project hooks in `.claude/settings.json` animate the office the same way. If the server isn't running, the hooks exit silently and never block Claude.

`ffmpeg`/`ffprobe` on PATH let the Editor render a real `draft.mp4` and let QA sample frames. Without them, the Editor writes `render.sh` and marks the render as *pending*.

## The team

| Avatar | Subagent | Zone | Output (in `workspace/projects/<slug>/`) |
|---|---|---|---|
| Dana – Director | main session + `yt-pipeline-orchestrator` skill | whiteboard / director desk | `brief.md`, task_plan.md |
| Pia – Producer | `producer` | Desk 1 | `research.md`, `script.md`, `package.md` |
| Eddie – Editor | `editor` | Desk 2 | `voiceover.md`, `edl.json`, `graphics/`, `render.sh`, `draft.mp4` |
| Quinn – QA | `qa-reviewer` | Desk 3 → screening room on ffmpeg/ffprobe/frames | `qa_report.md` (`VERDICT: PASS/FIX`) |
| Chen – Channel Mgr | `channel-manager` | Desk 4 | `metadata.json`, `upload_checklist.md` (staged *private*, no upload) |

### Avatar states
`IDLE` (breathing, the odd coffee run) · `WALKING` (A* path on a 0.5u nav grid, smoothed by line of sight) · `WORKING` (seated, typing, monitor lights up) · `MEETING` (whiteboard huddle, gesturing) · `QA` (screening room, the big screen plays).

### Event → behaviour map
| Hook event | Office reaction |
|---|---|
| pipeline started | everyone huddles at the whiteboard; anyone not assigned goes back to their desk after the kickoff |
| `PreToolUse` Agent/Task (`subagent_type`) | Director briefs at the whiteboard; the assignee walks to their desk |
| `SubagentStart` | agent sits down: `WORKING` |
| `PreToolUse` | speech bubble with a tool summary; QA ffmpeg/ffprobe/frame reads → screening room |
| `SubagentStop` | "Handoff ✅", coffee break, back to desk |
| result | team celebration at the whiteboard, toast with the result |

Click an avatar or a roster chip to open the **inspector**: state, zone, current task, tool usage, recent activity and approximate tokens. The camera follows the selected avatar until you drag it.

## Layout
```
.claude/settings.json            hooks → .claude/hooks/office-broadcast.mjs → POST localhost:3001/hooks/<Event>
.claude/agents/*.md              producer, editor, qa-reviewer, channel-manager
.claude/skills/*/SKILL.md        orchestrator, script&package, video production, QA screening, status narration
workspace/task_plan.md           live pipeline state (parsed into the whiteboard + HUD)
workspace/progress.md            handoff log
server/index.js                  Express + ws bridge, board watcher, Agent SDK runner
client/src/main.js               scene, lights, camera, choreography, render loop
client/src/officeMap.js          floor plan, zones, props, A* NavGrid
client/src/AgentAvatar.js        characters, state machine, speech bubbles
client/src/socketClient.js       WS client (auto-reconnect) + Demo Simulation Mode
client/src/uiOverlay.js          HUD, stage tracker, roster, inspector, event/token feed
```

## API
| Method | Path | Purpose |
|---|---|---|
| POST | `/hooks/:event` | Claude Code hook receiver (always returns 200 fast) |
| POST | `/api/pipeline` `{topic, notes?}` | start a pipeline (409 if one is already running) |
| POST | `/api/pipeline/stop` | abort the running pipeline |
| GET | `/api/pipeline` · `/api/board` · `/api/history` · `/api/health` | state |
| WS | `/ws` | `hello` (history + board) then normalized events `{kind, agent, tool, summary, zone, …}` |

`npm run test:hook` sends a fake hook event, so you can check that the bridge works.

## Safety
SDK runs use `acceptEdits` plus a `canUseTool` gate. File and web tools are allowed. Bash is allowed only when **every** segment of the command starts with a safe media or inspection command (`ffmpeg`, `ffprobe`, `mkdir`, `ls`, `cat`, `render.sh`, …). Command substitution, `rm`, `sudo`, `curl` and `wget` are denied. Nothing is uploaded to YouTube: the Channel Manager only stages metadata.

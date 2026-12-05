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

- **🎬 Simulate Pipeline**: plays the full 4-agent choreography locally. It makes no API calls and doesn't need the server. `http://localhost:5173/?demo` starts it automatically.
- **▶ Run Pipeline**: runs the real pipeline through `@anthropic-ai/claude-agent-sdk` for the topic in the top bar. You need Claude credentials, either `ANTHROPIC_API_KEY` or an existing `claude` login. Optional env vars: `PIPELINE_MODEL` and `PIPELINE_PERMISSION_MODE` (default `acceptEdits`).
- **Interactive Claude Code**: run `claude` inside `ai-yt-office/` and say *"make a video about …"*. The project hooks animate the office the same way. If the server isn't running, the hooks exit silently and never block Claude.

`ffmpeg`/`ffprobe` on PATH let the Editor render a real `draft.mp4` and let QA sample frames. Without them, the Editor writes `render.sh` and marks the render as *pending*.

## The office

| Zone | Agent | Landmarks | Output (in `workspace/projects/<slug>/`) |
|---|---|---|---|
| 1 · Strategy & Script | **Pia**, Producer (`producer`) | dual monitors, corkboard idea wall with red string, warm desk lamp | `research.md`, `script.md`, `package.md` |
| 2 · Production & Render | **Eddie**, Editor (`editor`) | stacked curved ultrawide timeline monitors, LED render tower, softbox studio lights | `voiceover.md`, `edl.json`, `graphics/`, `render.sh`, `draft.mp4` |
| 3 · Screening Room | **Quinn**, QA Reviewer (`qa-reviewer`) | glass room, couch facing a wall screen that glows and pulses while reviewing | `qa_report.md` (`VERDICT: PASS/FIX`) |
| 4 · Publishing & Analytics | **Chen**, Channel Manager (`channel-manager`) | upload-staging terminal, standing analytics dashboard (CTR / AVD / retention) | `metadata.json`, `upload_checklist.md` (staged *private*, no upload) |
| War Room | handoff meetings | whiteboard with stages and the `script.md → draft.mp4 → approved → staged` chain | — |
| Breakroom | idle agents | coffee counter, bar table, vending fridge | — |

Floating labels mark every zone. The **Director** (the main Claude session running the `yt-pipeline-orchestrator` skill) has no body. It speaks through a yellow bubble at the War Room whiteboard.

### Avatar states
| State | Where / what |
|---|---|
| `IDLE` | breakroom: coffee in hand, shuffles between spots |
| `WALKING` | following an 8-way A* path on a 0.5u nav grid, smoothed by line of sight and routed around furniture and glass walls |
| `WORKING` | seated and typing; the desk's screens animate and glow particles rise |
| `MEETING` | at the War Room table, gesturing and exchanging handoff bubbles |
| `REVIEWING` | QA on the Screening Room couch, chin on hand, wall screen pulsing |

Each avatar has a colour, a role badge on chest and back (P / E / QA / CM), an accessory, a name tag and a CSS2D speech bubble.

### Handoff choreography
1. The Director assigns work (`Agent`/`Task` tool call or `SubagentStart`). The first agent gets a brief from the whiteboard.
2. When an agent finishes (`SubagentStop`), it walks to the War Room carrying its artifact (📄 `script.md`, `draft.mp4`, `approved ✅`).
3. The next assignee walks in from the breakroom. The giver says "Here's script.md 👉", the artifact tag passes over and the receiver says "Got it! On it 👍".
4. The giver goes to the breakroom (`IDLE`) and the receiver goes to their zone (`WORKING` or `REVIEWING`).
5. When the pipeline finishes, the whole team cheers at the whiteboard, then heads back to the breakroom.

### HUD
- Top bar: topic, ▶ Run Pipeline (live), 🎬 Simulate Pipeline, ⏹ Stop, connection pill and FPS meter.
- Left: pipeline stage tracker and a team roster with live states.
- **Agent Inspector**: click an avatar or roster chip and it slides out. It shows role, zone, state, active skill, current tool call (live or finished), tool counts, output files, speech history and approximate tokens. `Esc` closes it.
- Bottom: event feed filterable by agent, plus token and cost counters.
- Rendering adapts the pixel ratio to hold about 60 FPS.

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

# 🎬 AI YouTube Office

A 3D office (Three.js) where five animated AI workers walk between desks, a war-room whiteboard, a screening room and the coffee corner. They move **because real Claude Code subagents are working**: Claude Code hooks send every tool call and handoff to a small Node bridge, which forwards them to the browser over WebSocket.

```
claude -p (stream-json) ──hooks──▶ POST /api/hook-event ──mapHook()──▶ WebSocket ──▶ 3D office (Vite :5173)
   .claude/agents  (4 desks)        server :3001                                         avatars · whiteboard · HUD
   .claude/skills  (5 skills)       POST /api/run-pipeline ◀───────────────────────────── "Run Pipeline" button
   workspace/ (shared file board)   fs.watch(task_plan.md) ─────────────────────────────▶ live pipeline board
```

No agent ever calls a "move" tool. The office is driven **passively** by Claude Code hooks, so it costs zero extra context tokens.

## Quick start

```bash
cd ai-yt-office
npm run setup        # installs root, server and client deps
npm run dev          # server on :3001 + client on :5173
```

Open **http://localhost:5173**.

- **🎬 Simulate Pipeline**: plays the full 4-agent choreography locally, including one QA fix loop (7/10 → Editor fix pass → 9/10 → Channel Manager). It makes no API calls and doesn't need the server. `http://localhost:5173/?demo` starts it automatically.
- **▶ Run Pipeline**: the server starts `claude -p --output-format stream-json --verbose` in `ai-yt-office/` with the `yt-pipeline-orchestrator` skill for the topic in the top bar. You need the Claude Code CLI on PATH and logged in, or `ANTHROPIC_API_KEY`. Optional env vars: `CLAUDE_BIN`, `PIPELINE_MODEL`, `PIPELINE_MAX_TURNS`, `PIPELINE_PERMISSION_MODE` (default `acceptEdits`), and `PIPELINE_RUNNER=sdk` to use the Agent SDK instead.
- **Interactive Claude Code**: run `claude` inside `ai-yt-office/` and say *"make a video about …"*. The project hooks animate the office the same way. If the server isn't running, the hooks exit silently and never block Claude.

`ffmpeg`/`ffprobe` on PATH (and Node) let the Editor render a real `draft.mp4` and let QA scan it. Without ffmpeg the Editor reports *render pending*. A TTS engine (`espeak-ng`, macOS `say`, or Windows SAPI) is optional: without one the draft gets a placeholder speech-shaped tone so pacing and dead-air QA still work. Drop a real `voiceover.wav` in the project folder to use your own voice.

## The office

| Zone | Agent | Landmarks | Output (in `workspace/projects/<slug>/`) |
|---|---|---|---|
| 1 · Strategy & Script | **Pia**, Producer (`producer`) | dual monitors, corkboard idea wall with red string, warm desk lamp | `research.md`, `package.md` (3 titles + thumbnail brief), `script.md` (beats), `edl.json` |
| 2 · Production & Render | **Eddie**, Editor (`editor`) | stacked curved ultrawide timeline monitors, LED render tower, softbox studio lights | `draft.mp4`, `captions.srt`, `render_report.json` |
| 3 · Screening Room | **Quinn**, QA Reviewer (`qa-reviewer`) | glass room, couch facing a wall screen that glows and pulses while reviewing | `qa/` (contact sheet, keyframes, waveform, metrics), `qa_report.md` (`SCORE: n/10`, `VERDICT: PASS/FIX`) |
| 4 · Publishing & Analytics | **Chen**, Channel Manager (`channel-manager`) | upload-staging terminal, standing analytics dashboard (CTR / AVD / retention) | `metadata.json`, `upload_package/` (staged *private*, no upload) |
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

## The pipeline (Part 4: skills & subagents)

```
Producer (Script & Package) ─▶ Editor (Render Draft) ─▶ QA Reviewer (Inspect Frames & Pacing) ─┬─▶ Channel Manager (SEO + Upload Package)
                                      ▲                                                       │ score < 8/10 (once)
                                      └───────────────────── fix pass ◀───────────────────────┘
```

The Director (`yt-pipeline-orchestrator`) keeps state in **files**, not context: `workspace/task_plan.md` (checklist, `qa_score:`, `qa_loops: 0/1`) and `workspace/progress.md` (one line per handoff). Re-running it on an unfinished slug resumes at the first unchecked stage. If QA scores below 8/10, the Editor gets **one** fix pass and QA re-screens. If it's still below 8, the Channel Manager packages it anyway with a `below-bar` warning and the status becomes `needs-human`.

| Skill | Desk | Token-saving trick | Deterministic helper |
|---|---|---|---|
| `yt-pipeline-orchestrator` | Director | file-based plan; ≤3-line prompts per desk; checks files with Glob instead of reading them | — |
| `yt-script-and-package` | Producer | lean SKILL.md, EDL schema in `reference/` read on demand | `scripts/validate_edl.mjs`: contiguity, hook ≤5s, caption chars/s, VO wpm, beat length |
| `yt-video-production` | Editor | one command renders everything; reads `render_report.json`, not the video | `scripts/render_ffmpeg.mjs`: kinetic type, captions (Shorts safe zone), lower-thirds, progress bar, TTS or placeholder VO, `captions.srt`. Optional `remotion-template/` (React: `KineticText`, `AnimatedCaptions`, `LowerThird`, EDL-driven `calculateMetadata`) |
| `yt-qa-screening` | QA Reviewer | one scan, then ≤3 image reads of composite sheets instead of dozens of frames | `scripts/qa_scan.mjs`: contact sheet, scene-cut keyframes, waveform, silence / black / freeze detection, loudness, auto-score /10 with timestamped `ISSUE [owner] mm:ss` lines |
| `office-status-narration` | everyone | 2 lines per task, ≤80 chars | `[STATUS]: …` at start and completion → becomes the 3D speech bubble |

Try the helpers by hand on any project folder:
```bash
node .claude/skills/yt-script-and-package/scripts/validate_edl.mjs workspace/projects/<slug>/edl.json
node .claude/skills/yt-video-production/scripts/render_ffmpeg.mjs workspace/projects/<slug>   # --preview for half size
node .claude/skills/yt-qa-screening/scripts/qa_scan.mjs workspace/projects/<slug>
```
The Remotion template type-checks against Remotion 4 but hasn't been render-tested yet. See `.claude/skills/yt-video-production/reference/remotion.md`.

## Hooks → office actions

`.claude/settings.json` registers `PreToolUse`, `PostToolUse`, `SubagentStart`, `SubagentStop` and `Stop`. Each runs `.claude/hooks/office-broadcast.mjs`, which:
- reads the hook's stdin and slims it to `{ event, agent_id, agent_type, tool_name, target_file, summary, timestamp, session_id }`. File contents, tool output and prompts are dropped and never sent over the wire.
- POSTs it to `http://localhost:3001/api/hook-event` with an 800 ms timeout, then **always exits 0**. If the server isn't running, Claude CLI use is unaffected. Set `OFFICE_HOOKS=off` to mute it.

It's a tiny Node script rather than `curl` because the raw hook input can contain whole files (Write `content`, Read output), so it has to be trimmed first, and `curl` + `jq` isn't reliably available on Windows.

`shared/hookMapper.js` maps each payload to an office action. The server and the browser simulator both use it, so 🎬 Simulate shows exactly what a live run does:

| Hook | Action | Office |
|---|---|---|
| `SubagentStart` | `to_desk` | avatar walks from the breakroom to its desk (via the War Room if a handoff is waiting for it) |
| `PreToolUse` Read / Grep / Glob / WebSearch / WebFetch | `research` | `WORKING · 🔎 researching`: hand on chin, scanning the reference screen |
| `PreToolUse` Write / Edit / Bash | `work` | `WORKING · ⌨️ typing` |
| `PreToolUse` Bash with ffmpeg / ffprobe / Remotion / `render_ffmpeg` / `qa_scan` | `render` | `WORKING · 🎞️ rendering`: the Editor's tower LEDs go into overdrive and the preview shows RENDERING |
| QA ffmpeg/ffprobe or reading frames/videos | `review` | `REVIEWING` in the Screening Room |
| `SubagentStop` | `handoff` + `next_stage` | walks to the War Room carrying its artifact. The bubble is the desk's final `[STATUS]:` line (e.g. *"edl.json OK · 11 beats · 57s → Editor"*), or a generated sentence if there isn't one. For QA, the server reads `SCORE: n/10` from the active project's `qa_report.md`: below 8 on the first pass sends Quinn to hand `qa_report.md · 7/10 FIX` back to the Editor. The Director announces the next stage and the next desk walks over to receive it, then waits at its desk until its own `SubagentStart`. |
| `PreToolUse` Agent/Task (main session) | `dispatch` | Director bubble at the whiteboard: "Assigning …" |
| `Stop` | `turn_end` | Director's final bubble |

The `claude -p` stream-json output adds the extras hooks don't carry: narration bubbles (the `[STATUS]:` line when there is one), token and cost counters, and the final result.

## Layout
```
.claude/settings.json            hooks → .claude/hooks/office-broadcast.mjs → POST localhost:3001/api/hook-event
.claude/agents/*.md              producer, editor, qa-reviewer, channel-manager
.claude/skills/*/SKILL.md        orchestrator, script&package, video production, QA screening, status narration
workspace/task_plan.md           live pipeline state (parsed into the whiteboard + HUD)
workspace/progress.md            handoff log
server/index.js                  hook receiver, WS broadcaster, board watcher, `claude -p` + Agent SDK runners
client/src/main.js               scene, lights, camera, choreography, render loop
client/src/officeMap.js          floor plan, zones, props, A* NavGrid
client/src/AgentAvatar.js        characters, state machine, speech bubbles
client/src/socketClient.js       WS client (auto-reconnect) + Simulate Pipeline (replays raw hook payloads)
shared/hookMapper.js             raw hook → slim payload → office actions (used by hook script, server, simulator)
client/src/uiOverlay.js          HUD, stage tracker, roster, inspector, event/token feed
```

## API
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/hook-event` | slim hook payload receiver (always returns 200 fast) |
| POST | `/hooks/:event` | legacy: raw hook stdin, slimmed on the server |
| POST | `/api/run-pipeline` `{topic, notes?}` | spawn `claude -p --output-format stream-json` (409 if a run is active) |
| POST | `/api/run-pipeline/stop` | stop the running pipeline (kills the CLI process) |
| POST | `/api/pipeline` | same as run-pipeline, but through the Agent SDK in-process |
| GET | `/api/run-pipeline` · `/api/board` · `/api/history` · `/api/health` | state |
| WS | `/ws` | `hello` (history + board) then normalized events `{kind, agent, tool, summary, zone, …}` |

`npm run test:hook` sends a fake hook event through the real hook script, so you can check that the bridge works.

## Safety
CLI runs use `--permission-mode acceptEdits` and an explicit `--allowedTools` list. In headless mode, anything not on the list is refused automatically, never prompted. The prompt goes in on stdin, so the topic text never touches a shell. SDK runs use `acceptEdits` plus a `canUseTool` gate. File and web tools are allowed. Bash is allowed only when **every** segment of the command starts with a safe media or inspection command (`ffmpeg`, `ffprobe`, `mkdir`, `ls`, `cat`, `render.sh`, the three skill scripts, …). Command substitution, `rm`, `sudo`, `curl` and `wget` are denied. Nothing is uploaded to YouTube: the Channel Manager only stages metadata.

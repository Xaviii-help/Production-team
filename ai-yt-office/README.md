# 🎬 AI YouTube Office

A 3D office (Three.js) where five animated AI workers (a Director and four production desks) walk between desks, a war-room whiteboard, a screening room and the coffee corner. They move **because real Claude Code agents are working**: Claude Code hooks send every tool call and handoff to a small Node bridge, which forwards them to the browser over WebSocket.

```
claude --agent director ──hooks──▶ POST /api/hook-event ──mapHook()──▶ WebSocket ──▶ 3D office (Vite :5173)
   .claude/agents  (director + 4)      server :3001                                         avatars · whiteboard · HUD
   .claude/skills  (5 skills)       POST /api/run-pipeline ◀───────────────────────────── "Run Pipeline" button
   workspace/ (shared file board)   fs.watch(task_plan.md) ─────────────────────────────▶ live pipeline board
```

No agent ever calls a "move" tool. The office is driven **passively** by Claude Code hooks, so it costs zero extra context tokens.

## Quick start

You need **Node.js 20+** (22 recommended). For real renders you also need **ffmpeg/ffprobe** on PATH, and for live runs the **Claude Code CLI** (`npm i -g @anthropic-ai/claude-code`, then run `claude` once to log in).

**1. Install dependencies.** Run this once, from the repository root:

```bash
cd ai-yt-office
npm run setup
```

That's the same as `npm install && npm --prefix server install && npm --prefix client install`.

**2a. Launch both with one command.** This starts the server on `:3001` and the client on `:5173`:

```bash
npm run dev
```

**2b. Or use two terminals.**

Terminal 1, the WebSocket and hook server (http://localhost:3001):

```bash
cd ai-yt-office/server
npm start
```

Terminal 2, the Three.js 3D office (http://localhost:5173):

```bash
cd ai-yt-office/client
npm run dev
```

Open **http://localhost:5173**.

**See a real video for free.** This makes no Claude calls and needs only ffmpeg. It renders the bundled sample Short with the same scripts the Editor and QA use:

```bash
npm run sample
```

The output goes to `workspace/projects/sample-webgpu-short/draft.mp4`, with QA sheets in `qa/`. On Windows the voice comes from built-in speech (SAPI); elsewhere it's a placeholder tone unless `espeak-ng` is installed. Check the server with `curl http://localhost:3001/api/health`, and send a test hook event with `npm run test:hook` (from `ai-yt-office/`).

To serve a production build from the server alone (http://localhost:3001):

```bash
npm start
```

- **🎬 Simulate Pipeline**: plays the full 5-role choreography locally (Director briefing → 4 desks → Director sign-off), including one QA fix loop (7/10 → Editor fix pass → 9/10 → Channel Manager). It makes no API calls and doesn't need the server. `http://localhost:5173/?demo` starts it automatically.
- **▶ Run Pipeline**: the server starts `claude -p --agent director --output-format stream-json --verbose` in `ai-yt-office/` with the `yt-pipeline-orchestrator` skill for the topic in the top bar. You need the Claude Code CLI on PATH and logged in, or `ANTHROPIC_API_KEY`. Optional env vars: `CLAUDE_BIN`, `PIPELINE_MODEL`, `PIPELINE_MAX_TURNS`, `PIPELINE_PERMISSION_MODE` (default `acceptEdits`), `PIPELINE_AGENT` (default `director`; set it empty to drop `--agent`), and `PIPELINE_RUNNER=sdk` to use the Agent SDK instead.
- **Interactive Claude Code**: run `claude` inside `ai-yt-office/` and say *"make a video about …"*. The session runs as the Director, because `.claude/settings.json` sets `"agent": "director"`. The project hooks animate the office the same way. If the server isn't running, the hooks exit silently and never block Claude.

`ffmpeg`/`ffprobe` on PATH (and Node) let the Editor render a real `draft.mp4` and let QA scan it. Without ffmpeg the Editor reports *render pending*. A TTS engine (`espeak-ng`, macOS `say`, or Windows SAPI) is optional: without one the draft gets a placeholder speech-shaped tone so pacing and dead-air QA still work. Drop a real `voiceover.wav` in the project folder to use your own voice.

## The office

| Zone | Agent | Landmarks | Output (in `workspace/projects/<slug>/`) |
|---|---|---|---|
| 1 · Strategy & Script | **Pia**, Producer (`producer`) | dual monitors, corkboard idea wall with red string, warm desk lamp | `research.md`, `package.md` (3 titles + thumbnail brief), `script.md` (beats), `edl.json` |
| 2 · Production & Render | **Eddie**, Editor (`editor`) | stacked curved ultrawide timeline monitors, LED render tower, softbox studio lights | `draft.mp4`, `captions.srt`, `render_report.json` |
| 3 · Screening Room | **Quinn**, QA Reviewer (`qa-reviewer`) | glass room, couch facing a wall screen that glows and pulses while reviewing | `qa/` (contact sheet, keyframes, waveform, metrics), `qa_report.md` (`SCORE: n/10`, `VERDICT: PASS/FIX`) |
| 4 · Publishing & Analytics | **Chen**, Channel Manager (`channel-manager`) | upload-staging terminal, standing analytics dashboard (CTR / AVD / retention) | `metadata.json`, `upload_package/` (staged *private*, no upload) |
| 5 · Director's Corner | **Dana**, Director (`director`, main session) | wide glass-and-walnut executive desk, dual screens (pipeline overview + brief), gold lamp, straight sightline up the aisle to the whiteboard | `brief.md`, `workspace/task_plan.md`, sign-off line in `progress.md` |
| War Room | handoff meetings | whiteboard with stages and the `script.md → draft.mp4 → approved → staged` chain | — |
| Breakroom | idle agents | coffee counter, bar table, vending fridge | — |

Floating labels mark every zone. The **Director** is the main Claude session, running `.claude/agents/director.md` with the `yt-pipeline-orchestrator` skill. Dana sits at the Executive Desk, wearing a beret and a gold **D** badge. Their hook events carry no `agent_id`, so they are attributed to `agent_id: "director"`.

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
0. **Kickoff**: Dana leaves the Executive Desk, walks to the War Room whiteboard and briefs the whole team. Everyone gathers round the table, then the desks not yet assigned go back to the breakroom.
1. The Director assigns work from the whiteboard (`Agent` tool call, then `SubagentStart`). Between assignments Dana goes back to the Executive Desk and works there (plan edits, reading reports).
2. When an agent finishes (`SubagentStop`), it walks to the War Room carrying its artifact (📄 `script.md`, `draft.mp4`, `approved ✅`).
3. The next assignee walks in from the breakroom. The giver says "Here's script.md 👉", the artifact tag passes over and the receiver says "Got it! On it 👍".
4. The giver goes to the breakroom (`IDLE`) and the receiver goes to their zone (`WORKING` or `REVIEWING`).
5. Dana walks to the whiteboard for every handoff and announces the next stage. That includes the QA loop: *"QA scored 7/10, Editor: one fix pass"*.
6. **Final review**: the Channel Manager hands `upload_package/` to Dana, who reviews it, says *"Signed off ✅"* and records the sign-off.
7. The whole team cheers at the whiteboard. The desks head to the breakroom and Dana goes back to the Executive Desk.

### 🎞️ Videos (watch the finished product + every previous video)
Click **🎞️ Videos** in the top bar to open the library. The server must be running. The library lists every project in `workspace/projects/`, newest first, each with its QA score. Pick one to:
- **watch** it in the page (`final.mp4` if present, otherwise `draft.mp4`), with seeking, fullscreen and a download link;
- see its title, alternate titles, description and tags (with **Copy** buttons for YouTube Studio), chapters, QA report, thumbnail brief, contact sheet, and links to every file.

When a **live** run finishes, the Videos button lights up and the library opens on the new video by itself. Simulated runs don't make a real video, so the library stays closed. Use `npm run sample` for a free real render to watch.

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
| `PreToolUse` Agent/Task (Director) | `dispatch` | Dana walks to the whiteboard: "Assigning Pia: …" |
| `PreToolUse` any other tool (Director) | `director` | Dana works at the Executive Desk (researching or typing pose), unless they're briefing or reviewing at the whiteboard |
| `SubagentStop` of the last desk | `handoff` → Director | Chen hands `upload_package/` to Dana at the whiteboard for sign-off |
| `Stop` | `turn_end` | Dana's final bubble |

**Who is who:** events from a subagent carry its `agent_id` and `agent_type` (`producer`, …). Root (main-thread) events carry no `agent_id`, even in an `--agent director` session, so `toSlim()` sets `agent_id`/`agent_type` to `"director"`. You can change that name with `OFFICE_ROOT_AGENT`, which `.claude/settings.json` sets under `env`. The server also normalises any slim payload that arrives without an `agent_id`.

The `claude -p` stream-json output adds the extras hooks don't carry: narration bubbles (the `[STATUS]:` line when there is one), token and cost counters, and the final result.

## Layout
```
.claude/settings.json            "agent": "director" · hooks → .claude/hooks/office-broadcast.mjs → POST localhost:3001/api/hook-event
.claude/agents/*.md              director (main session), producer, editor, qa-reviewer, channel-manager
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

## Optional add-ons: skill packs and MCP tools (install 1–2 at a time)

The office works without any of these. Every plugin adds its skill descriptions, commands and hooks to **every** session, and every MCP server adds tool definitions. Installing a dozen "just in case" quietly eats the context window and makes the Director slower and more expensive. Follow these rules:

- **Add one pack when a concrete need shows up**, try it on a real run, and keep it only if it earns its place. Check the cost with `/context` before and after.
- **Turn things off instead of piling them up**: use `/plugin` to disable or uninstall, and `/mcp` to disable a server. Re-enable them for the run that needs them.
- **Read the source before installing.** Plugins can run hooks and shell commands on your machine.
- Run the `/plugin` commands inside Claude Code, started in `ai-yt-office/`. Restart Claude Code after installing.

| Pack | When it helps | Install |
|---|---|---|
| [`obra/superpowers`](https://github.com/obra/superpowers) ✅ **already added to this project** | disciplined brainstorming, planning, TDD and debugging workflows when you extend the office's code | nothing to run. `.claude/settings.json` registers the `superpowers-marketplace` and enables `superpowers@superpowers-marketplace`, so Claude Code offers to install it the first time you open `ai-yt-office/` in a trusted session. Manual route: `/plugin marketplace add obra/superpowers-marketplace` then `/plugin install superpowers@superpowers-marketplace` |
| [`Jakeschincariol/youtube-agent-skill`](https://github.com/Jakeschincariol/youtube-agent-skill) ✅ **already added to this project** | 11 interactive creator skills (`/yt-script` with a hook scorer, `/yt-package` title + thumbnail linter, `/yt-chapters`, `/yt-retention` for your Studio retention CSV, `/yt-shorts`, `/yt-seo`, `/yt-comment`, `/yt-plan`, `/yt-viral`, `/yt-audit`, `/yt-edit`) | nothing to run (enabled in `.claude/settings.json`). Manual route: `/plugin marketplace add Jakeschincariol/youtube-agent-skill` then `/plugin install youtube-agent@youtube-agent-skill`. Its tools need **Python 3**. The first time, it asks for 3 of your videos to write `~/.claude/youtube/voice.md` (template in the repo's `templates/voice.md`). |
| [`OthmanAdi/planning-with-files`](https://github.com/OthmanAdi/planning-with-files) | a stricter, hook-enforced version of the file-based plan the Director already keeps (`task_plan.md` / `progress.md`) | `/plugin marketplace add OthmanAdi/planning-with-files` then `/plugin install planning-with-files@planning-with-files` |
| [`remotion-dev/claude-code-plugin`](https://www.remotion.dev/docs/agents/claude-code-plugin) ✅ **already added to this project** | 14 official Remotion skills (`remotion:remotion-best-practices`, `-captions`, `-render`, `-studio`, `-create`, …). The Editor uses them when it takes the `remotion-template/` route instead of FFmpeg | nothing to run (enabled in `.claude/settings.json`). Manual route: `/plugin marketplace add remotion-dev/claude-code-plugin` then `/plugin install remotion@remotion`. Skills only (no hooks, nothing interactive), so it **stays on** during pipeline runs |

**Superpowers and the pipeline:** superpowers tells the main session to brainstorm with you before acting. That helps when you're coding interactively, but a headless **▶ Run Pipeline** has no one to answer. The same goes for `youtube-agent`, whose skills ask you for voice samples and end on *"ship it, or change it?"*. The server therefore switches both off for pipeline runs only, by passing a `--settings` file with it disabled. To keep it on, set `PIPELINE_SUPERPOWERS=on`. Subagents ignore its start-up rule anyway. Install superpowers once only, from one marketplace (not also from `claude-plugins-official`). `planning-with-files` overlaps with `yt-pipeline-orchestrator`, so try it on a single project first.

### YouTube MCP tools (uploads, metadata updates, analytics)

The pipeline deliberately stops at a **private, staged** `upload_package/`. To let the Channel Manager upload or read analytics, register a YouTube Data API MCP server. There's no official Google or Anthropic server; community ones include [`youtube-complete-mcp`](https://pypi.org/project/youtube-complete-mcp/) (Data, Analytics and Reporting APIs) and [`maagpi-youtube-mcp`](https://mcpservers.org/servers/vamsi-kodimela/maagpi-youtube-mcp) (upload and analytics). Review the code and scopes before connecting a channel you care about.

1. **Google Cloud**: create a project, enable **YouTube Data API v3** (and **YouTube Analytics API** if you want stats), then create an **OAuth client ID** (Desktop app). Uploads need OAuth; an API key can only read public data. The default quota allows only a handful of uploads a day.
2. **Register the server**, using one of these two methods. Don't use both.

   Option A, the CLI. `local` scope keeps it in your user config for this project only:

   ```bash
   claude mcp add youtube --scope local -e YOUTUBE_CLIENT_ID=... -e YOUTUBE_CLIENT_SECRET=... -- npx -y <youtube-mcp-package>
   ```

   Option B, a committed `ai-yt-office/.mcp.json`. Secrets come from your environment, never the file:

   ```json
   {
     "mcpServers": {
       "youtube": {
         "command": "npx",
         "args": ["-y", "<youtube-mcp-package>"],
         "env": {
           "YOUTUBE_CLIENT_ID": "${YOUTUBE_CLIENT_ID}",
           "YOUTUBE_CLIENT_SECRET": "${YOUTUBE_CLIENT_SECRET}"
         }
       }
     }
   }
   ```

   Replace `<youtube-mcp-package>` and the variable names with what your chosen server's README specifies. The first tool call usually opens a browser for OAuth consent.
3. **Give the tools to one desk only.** Agents with a `tools:` list don't see MCP tools automatically. Add them to `.claude/agents/channel-manager.md` only, for example `tools: Read, Write, Edit, Glob, Grep, mcp__youtube__*` (or `mcpServers: [youtube]` in the frontmatter). Then tell the Channel Manager to upload as `private` and leave publishing to a human.
4. Check with `/mcp` (connected, tool count) and `/context` (token cost). Disable the server with `/mcp` when you're not uploading.

## API
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/hook-event` | slim hook payload receiver (always returns 200 fast) |
| POST | `/hooks/:event` | legacy: raw hook stdin, slimmed on the server |
| POST | `/api/run-pipeline` `{topic, notes?}` | spawn `claude -p --output-format stream-json` (409 if a run is active) |
| POST | `/api/run-pipeline/stop` | stop the running pipeline (kills the CLI process) |
| POST | `/api/pipeline` | same as run-pipeline, but through the Agent SDK in-process |
| GET | `/api/run-pipeline` · `/api/board` · `/api/history` · `/api/health` | state |
| GET | `/api/projects` · `/api/projects/:slug` | video library: project list (newest first) and one project's details |
| GET | `/api/media/<slug>/<file>` | read-only project files; videos stream with HTTP Range so seeking works |
| WS | `/ws` | `hello` (history + board) then normalized events `{kind, agent, tool, summary, zone, …}` |

`npm run test:hook` sends a fake hook event through the real hook script, so you can check that the bridge works.

## Troubleshooting

Run the checkup. It's read-only, makes no Claude calls, and gives one screen you can paste when asking for help:

```bash
npm run doctor
```

| Symptom | Likely cause → fix |
|---|---|
| Stage tracker stops at **Render Draft**, never reaches QA | No `draft.mp4` was made. Check the doctor's **"ffmpeg as seen by the SERVER"** line: if it's ❌, you installed ffmpeg after opening that terminal. Close it, open a new terminal and restart `npm run server`. Look in the event feed for a red `✗ Blocked:` or `✗ ERROR …` line from Eddie. |
| `⚠ .render/ temp folder exists` | a render started but crashed, timed out or was stopped; the last `ERROR` line in the feed says why |
| `Blocked command (not on the allowed list)` | Claude wrote the command differently from the allowed one. The agents are told to use `node .claude/skills/...` with forward slashes from the project root; Windows backslash spellings are allowed too. |
| `EADDRINUSE :3001` | a server is already running; see the message it prints |

## Safety
CLI runs use `--permission-mode acceptEdits` and an explicit `--allowedTools` list. In headless mode, anything not on the list is refused automatically, never prompted. The prompt goes in on stdin, so the topic text never touches a shell. SDK runs use `acceptEdits` plus a `canUseTool` gate. File and web tools are allowed. Bash is allowed only when **every** segment of the command starts with a safe media or inspection command (`ffmpeg`, `ffprobe`, `mkdir`, `ls`, `cat`, `render.sh`, the three skill scripts, …). Command substitution, `rm`, `sudo`, `curl` and `wget` are denied. Nothing is uploaded to YouTube: the Channel Manager only stages metadata.

# Production-team

**AI YouTube Office**: a Three.js 3D office driven by Claude Code agents (Director, Producer, Editor, QA Reviewer, Channel Manager). Everything lives in [`ai-yt-office/`](ai-yt-office/README.md).

Install dependencies once:

```bash
cd ai-yt-office
npm run setup
```

Start the WebSocket server (:3001) and the 3D client (:5173) together:

```bash
npm run dev
```

Then open http://localhost:5173 and press **🎬 Simulate Pipeline**. The full guide covers separate server and client terminals, live runs, optional skill packs and YouTube MCP tools: [ai-yt-office/README.md](ai-yt-office/README.md).

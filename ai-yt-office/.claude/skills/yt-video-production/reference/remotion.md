# Remotion path (optional)

Status: the template type-checks against remotion 4.0.x but was **not render-tested** in the build container (no Chrome headless there). Treat the first run as a smoke test.

```bash
cd workspace/projects/<slug>
cp -r ../../../.claude/skills/yt-video-production/remotion-template remotion && cd remotion
npm install                                  # once; ~250 packages
node -e "const e=require('../edl.json');require('fs').writeFileSync('../edl-props.json',JSON.stringify({edl:e}))"
npx remotion render src/index.ts Main ../graphics.mp4 --props=../edl-props.json
```
- Use a **file path** for `--props` (inline JSON breaks on Windows quoting).
- `Root.tsx` `calculateMetadata` sets duration/size/fps from the EDL; `Video.tsx` maps each beat to a `<Sequence>`.
- Components: `KineticText` (spring word-pop + drift), `AnimatedCaptions` (karaoke word highlight, Shorts-safe band at 64% height), `LowerThird` (spring in/out).
- Audio: put `voiceover.wav` in `remotion/public/` and add `"audio":"voiceover.wav"` to the props. Otherwise mux afterwards:
  `ffmpeg -y -i ../graphics.mp4 -i ../voiceover.wav -c:v copy -c:a aac -shortest ../draft.mp4`
- Studio preview: `npm run studio`.

# Real voiceover
`render_ffmpeg.mjs` looks for `voiceover.wav` (or `.mp3`) in the project folder first; if present it's used as the full track (no per-beat TTS).

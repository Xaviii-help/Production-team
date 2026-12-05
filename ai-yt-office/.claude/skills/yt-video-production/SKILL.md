---
name: yt-video-production
description: Turn a script into an EDL, voiceover plan, graphics specs and an FFmpeg-rendered draft. Use for video assembly, render scripts, Remotion graphics specs and FFmpeg commands.
---
# Video Production

## EDL (`edl.json`)
```json
{"fps":30,"width":1920,"height":1080,"duration":0,
 "clips":[{"id":"c1","start":0,"end":5,"type":"title","text":"...","bg":"#101820","transition":"cut"}]}
```
Types: `title` (big text), `text` (lower-third/caption card), `broll` (source path or search query), `talking` (narration over card). `duration` = last clip end.

## Voiceover
`voiceover.md`: per section → text, words, target seconds. If a local TTS exists (`command -v espeak-ng || command -v say`) generate `vo/section-N.wav`; otherwise leave `vo/` empty and note it.

## Draft render (`render.sh`, bash, idempotent)
- One segment per clip: `ffmpeg -y -f lavfi -i color=c=<bg>:s=1920x1080:d=<dur>:r=30 -vf "drawtext=text='<escaped>':fontcolor=white:fontsize=72:x=(w-tw)/2:y=(h-th)/2" -c:v libx264 -pix_fmt yuv420p seg_<id>.mp4`
- Escape `:` `'` `%` `\` in drawtext text. If drawtext/fonts fail, render plain colour segments and log it.
- Concat with the concat demuxer, then add audio: VO wavs if present, else `anullsrc` silence → `draft.mp4` (AAC 128k).
- End with `ffprobe -v error -show_entries format=duration -of csv=p=0 draft.mp4`.

## Remotion graphics (spec only)
For each `[TEXT: ...]` write `graphics/<id>.md`: component name, props, duration in frames, animation (spring in, hold, fade out). Do not scaffold a Remotion project unless asked.

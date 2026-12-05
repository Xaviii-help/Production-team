# edl.json schema (v1)

```jsonc
{
  "version": 1,
  "title": "How WebGPU Works — in 60 Seconds",
  "format": "short",            // "short" (1080x1920) | "long" (1920x1080)
  "width": 1080, "height": 1920, "fps": 30,
  "wpm": 165,
  "palette": { "bg": "#0b1020", "fg": "#ffffff", "accent": "#ff4d4d" },
  "beats": [
    {
      "id": "b01", "start": 0, "end": 3.5, "role": "hook",
      "vo": "Your browser can now talk to your GPU directly.",
      "caption": "Your browser → your GPU",
      "visual": { "type": "kinetic", "text": "DIRECT GPU ACCESS", "bg": "#0b1020" },
      "broll": "macro shot of a GPU die, slow push-in",
      "transition": "cut", "sfx": "whoosh"
    }
  ],
  "lower_thirds": [ { "start": 5, "end": 9, "title": "WebGPU", "subtitle": "W3C standard · 2023" } ]
}
```

- `visual.type`: `title` (big centred text) · `kinetic` (words pop/slide in) · `caption` (text card) · `broll` (placeholder card + search query in `broll`) · `diagram` (labelled boxes, `visual.items: ["CPU","→","GPU"]`) · `cta`.
- `start`/`end` in seconds; next beat's `start` == previous `end`.
- `caption` = burned-in subtitle (short, ≤ 2 lines of ~22 chars on Shorts).
- `broll` = what a human editor would source later; renderer shows a labelled placeholder.
- Optional per beat: `visual.accent`, `visual.items`, `emphasis` (word to highlight in captions).

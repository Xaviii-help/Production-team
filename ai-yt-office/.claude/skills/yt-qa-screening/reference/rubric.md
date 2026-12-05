# QA rubric (10 points, 5 areas × 2)

| area | 2 | 1 | 0 |
|---|---|---|---|
| **Hook** | hook beat ends ≤5s, VO starts ≤0.5s, first visual change ≤1.5s, frame reads as a pattern interrupt | one of those late | no hook beat / static open |
| **Pacing** | no static stretch > 5s (Short) / 10s (long); cuts/min ≥ 8 (Short) / 4 (long) | one violation | both |
| **Dead air** | no silence ≥ 1.0s inside the video | 1–2 gaps | 3+ gaps or any ≥ 3s |
| **Captions** | ≤ 17 chars/s, font ≥ 3.2% of height (Short) / 3.5% (long), inside safe zone (Shorts: not in bottom 25% / right 15%) | one fails | two+ fail |
| **Technical** | size/fps match EDL, duration within ±3%, no black frames, loudness −16…−12 LUFS (Short) / −18…−14 (long) | one fails | file unplayable / wrong aspect |

**PASS ≥ 8/10.** Below 8 → FIX. The Director sends a FIX back to the Editor **once**; a second FIX goes to the Channel Manager flagged `below-bar`.

## Eyes-only checks (±1 total)
- Text legible on the contact sheet thumbnail (≈ phone size).
- Hook frame matches the title/thumbnail promise in `package.md`.
- No placeholder text visible in a frame meant to be final (B-ROLL PLACEHOLDER is OK in a draft — note it).
- Colour contrast: caption box vs background.

## Owners
- `editor`: timing, visuals, captions layout, audio levels, render issues.
- `producer`: VO wording/length, facts, hook concept, title/thumbnail mismatch.

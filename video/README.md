# video

`/video` turns a coding session's work into a short narrated MP4 for someone who wasn't there:
what changed, shown on the real product, the proof it works, and what's left.

Any project and stack: web UI (Playwright captures), CLI (real terminal output), API or library
(code and test-run cards), native apps (simulator screenshots).

## Requirements

- Node 18+, ffmpeg
- Playwright + Chromium: uses the project's copy, otherwise installs one beside the video
- [uv](https://docs.astral.sh/uv/), for the local Kokoro voice. Its first run downloads a few hundred MB. Without it, use macOS `say` or captions only.

No cloud services: the voice, rendering and captures all run locally.

## Use

```
/video                      # this session's work on the current branch
/video 123                  # a PR
/video --audience reviewer  # stakeholder (default) | reviewer | user
/video --voice none --format vertical
```

Claude gathers the work, shows you a script (`plan.md`) to approve, films, voices, renders and
checks the frames. Output goes to `video-out/<date>-<slug>/`: `video.mp4`, `poster.jpg`,
`plan.md` and `summary.md` (share text, chapters, findings).

## Files

| File | What it does |
|---|---|
| `SKILL.md` | The pipeline Claude follows |
| `template.html` | Scene engine: title, screenshot with zoom/highlight, before/after, code, terminal, bullets, clip, custom HTML, end card. Open in a browser to preview (Space plays). |
| `voice.mjs` | Script lines → speech (Kokoro, `say`, or none), `voice.wav` and a timeline |
| `render.mjs` | Page → MP4 with headless Chromium and ffmpeg, plus QA stills and a frame-count check |

The scripts also run by hand:

```
node voice.mjs work/script.json --out-dir work/voice --engine kokoro
node render.mjs work/index.html --stills auto --out-dir work/stills
node render.mjs work/index.html --out video.mp4 --audio work/voice/voice.wav --poster auto
```

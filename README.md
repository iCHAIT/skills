# skills

My Claude Code Agent skills.

## Setup

```sh
git clone https://github.com/iCHAIT/skills.git
cd skills
./setup.sh
```

Symlinks each skill into `~/.claude/skills`, so keep the clone somewhere
permanent. Safe to re-run, and it leaves skills it doesn't own alone.

## Updating

```sh
git pull && ./setup.sh
```

Edits to existing skills are live on `git pull` alone - the symlinks point
here. `setup.sh` is what picks up a newly added skill, so just run both.

## The skills

| Skill | What it does |
|---|---|
| `grill-me` | Adversarial interview to sharpen a plan. |
| `to-spec` | Conversation -> `specs/<slug>/spec.md`. |
| `to-tickets` | Spec -> vertical-slice tickets at `specs/<slug>/tickets/NN-*.md`. |
| `to-questionnaire` | Decision you can't answer alone -> `to-questionnaire-<slug>.md` for someone else to fill in. |
| `implement` | Build a ticket: TDD, lint, tests, review, commit. |
| `tdd` | The red/green method: seams, good tests, anti-patterns. |
| `ralph-report` | Post-run report built from git, not the agent's claims. |
| `pr` | PR body template: Summary visual, before/after Evidence, Merge Danger (door + blast radius). |
| `pr-review` | Review a GitHub PR; real blockers only. Needs `gh`. |
| `ranger` | One-time codebase survey -> the standard `docs/` set. Maps only what it can cite; judgment headings left for you. |
| `refine` | Session-end `docs/` pass: delete what's finished, fold in what's new, hold the file budget. |
| `retro` | Session retrospective: suggest environment fixes (checks, nav pointers, steering cleanup). |
| `video` | Narrated explainer MP4 of a session's work for someone who wasn't there: real captures, captions, local TTS. Needs node, ffmpeg, Playwright; uv for Kokoro. |

Flow: `/to-spec` -> `/to-tickets` -> build -> `/ralph-report`. Build is either
`/implement` by hand or an autonomous loop over the tickets (see ralph-loop,
which reads the `specs/` layout but doesn't need these installed).

Docs: `/ranger` once, when picking up a codebase with no `docs/`. `/refine` at the
end of every session after that.


## Adding a skill

Add `<name>/SKILL.md`, re-run `./setup.sh`.

## Thanks

Thanks to Matt for creating and sharing his awesome set of skills.
Inspired by [Matt Pocock's skills repo](https://github.com/mattpocock/skills).

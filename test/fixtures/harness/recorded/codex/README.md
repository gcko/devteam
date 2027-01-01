# Codex 0.180.0, recorded

What the `codex` entry in `docs/devteam/scripts/lib/harness.mjs` is built from: one short session of the real program, on Linux, taken on 2026-12-28 and cleaned. Paths, ids, emails and texts are replaced, and the record's times are moved; its structure, and the screens' marks and spacing, are as they were.

- `session.jsonl`: the session's own record, `sessions/<y>/<m>/<d>/rollout-<time>-<id>.jsonl` in Codex's home.
- `processes.txt`: the processes in its pane while a shell command ran, started with `--no-daemon`.
- `screens/`: `start` (before the folder-trust dialog), `trust` (that dialog), `busy-starting`, `busy-command`, `idle`, `idle-resumed` (the same session, resumed and answered), `question-approval` (an approval prompt, from a session started without the no-approvals flag).
- `colours/`: its input box with tmux's colour codes, taken on 2026-12-30 from the same version with no login: `box-empty`, whose hint is dim, and two with words typed in it, which are not: `box-typed`, and `box-typed-below`, whose first row is blank.

## Not recorded

- A question Codex asks of its own accord, and its screen at a usage limit.
- A session started with every argument the entry gives. Each was seen by itself: the two update switches only with `codex features list`, and `--no-daemon` on a resume only in its help, both on 0.179.0. The first ticket worked on Codex shows them together.

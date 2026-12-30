# Claude Code 2.1.358, recorded

Its own screens, on Linux in a pane of 150 by 45, taken on 2026-12-30: the real program, signed in with a made-up token, against a stand-in for the API on the same machine. Nobody's login was used. The work folder's path is replaced; nothing else is.

- `screens/`: `trust` (the folder-trust dialog), `start`, `question-permission` (it asks before a shell command, in `--permission-mode default`), `idle`, `limit`, `busy`.
- `limit` is what it draws when the API answers 429 with the headers of a used-up five-hour window. The words are the program's own, and the headers the stand-in's.

## Not recorded

- The menu it can put up at a limit ("Stop and wait for limit to reset"), and a weekly limit.

# harness@1

How the kit starts, resumes, recognises and measures one agent harness: a program such as Claude Code or Codex that works in a terminal. Provided by `docs/devteam/scripts/lib/harness.mjs`, held by `test/harness-contract.test.mjs`. Version 1.

## 1. The table

`HARNESSES` is a frozen object, an entry by name: `claude-code`, `codex`. A launch reads the table through `harnesses()`, which is `HARNESSES` but in a test run (§7).

`harness.mjs` **imports only `node:` modules**, so any module can read it without a cycle. What needs the rest of the kit is passed in by the caller (the policy file, a folder to trust) or named by its key (`usage`). It prints nothing, writes nothing and starts no program.

An entry rests on a recording of the real program, kept in `test/fixtures/harness/recorded/<name>/` (Claude Code is held to the default settings instead). **What no recording shows is `null`, and `null` reads as unknown**, never as no.

## 2. An entry

| field | what | may be null |
|---|---|---|
| `bin` | the program's name | |
| `version` | `{ args, read }`: the arguments that ask it, and a function from what it printed to the version, or null when that isn't there | |
| `start(pointer, options)` | the arguments of a fresh, unattended start (§3) | |
| `resume(id, pointer, options)` | the arguments that carry a session on (§3) | a resume starts fresh |
| `sessionId(worktree, since)` | the worker's session (§4) | not known |
| `env` | an object of variables the launch sets, such as the switch that turns its updater off. `{}` when there are none: Codex's switches are arguments | |
| `process` | `{ name, helpers }`: the program's name as a process shows it (the file name of the first word of its command line, not `comm`), and the names of its own programs that can stand between it and a command it runs. No screen patterns: its screens are recordings, read by the kit's own | not known |
| `usage` | the key in `USAGE_SOURCES` (`spend.mjs`) of what reads its tokens | not measured |
| `accounts` | ccswap's name for its provider | room not known |
| `signedIn()`, `skills()` | §5 | |

`harnessProblem(entry)` gives null for a whole entry, else the first field, in the order above, that is missing or of the wrong type: `start is missing`, `env must be …`. A field left out is missing; only `null` says not known. A field it doesn't know is no problem, so a later kit may add one and stay at version 1. One such field is Codex's `hookArgs({ command })`: the arguments that give a session-start hook and no trust in it, with which its app-server is asked for the hook's key and hash.

## 3. Start and resume

Both return a **list of arguments**, without the program. The caller quotes each once for the shell it types into, and puts `bin` (or the full path it checked) before them. The pointer is always the last argument, whole and unchanged, whatever quotes, dollar signs or newlines it holds.

`options`, each optional; an entry ignores one it has no use for:

| option | what | used by |
|---|---|---|
| `policy` | the path of the session's policy file | `claude-code`: `--settings <path>` |
| `path` | the whole PATH the agent's commands must see, for a harness that doesn't hand on the pane's. Codex doesn't: it starts commands through a login shell, which builds the PATH anew | `codex` |
| `trust` | a folder to trust for this session, without asking or saving it. The caller decides that it may | `codex` |
| `agentHook` | `{ command, key, hash }`: a command to run when the session starts or resumes, and the key and hash the harness itself gives it, by which it trusts that command alone. Without all three it is left out: the harness would ask about the hook. `agentHook.codex` in `responder.mjs` makes one, or null | `codex` |

`claude-code` gives exactly the arguments of the default `agent_command` and `resume_command`. `resume(null, …)` is the default itself, the folder's last conversation (`--continue`); with an id, `--resume <id>` stands in that place. **Every other harness resumes by id alone**: with no id, start fresh.

They throw a `TypeError` on a pointer that is empty, not text, starts with a dash or holds a NUL, and on an id that isn't letters, digits, `-` and `_` after a first letter or digit. Such a call is a mistake in the caller, and nothing may be typed.

## 4. The session

`sessionId(worktree, since)` is the id of **the first session begun in that folder at or after `since`**, from the harness's own records, or null. `since` is an ISO time or milliseconds, noted just before the start is typed, at the ticket's last fresh launch. So a reviewer's run in the same folder, which comes later, is never taken for the worker's. A resume keeps the id in both harnesses, so the answer stays the same after one.

- A script's run is skipped: `claude -p` (`entrypoint` `sdk-…`), `codex exec` (`originator` other than `codex-tui`).
- Folders are compared by their real path. A folder or a time that isn't one gives null.
- A record that can't be read, is empty, whose last line is cut short before any start, or that shows no start in its first 1 MiB, might be the first, so the answer is null rather than a guess. A whole file with no session in it is passed over.

Records are looked for in `CLAUDE_CONFIG_DIR` or `~/.claude`, and `CODEX_HOME` or `~/.codex`, as `spend.mjs` does.

## 5. Signed in, and skills

Each answers `yes`, `no` or `unknown`, from files and variables alone. They never throw, and never print, return or keep any part of a login: only whether one is there is looked at.

- `signedIn()`: `yes` when the harness's own login file holds a login, which doesn't say that it still works. `unknown` when the file can't be read, when Codex's is there but holds no login it knows, or when there is none but another way in may be set (a key, a cloud provider, an organisation's managed settings, the system's keychain). Else `no`.
- `skills()`: superpowers is installed for every folder and turned on. `unknown` when it is there but that can't be told. Else `no`.

A caller refuses on `no` and warns on `unknown`.

## 6. Versions

A new harness, a new field, a new option or a field going from null to known keeps version 1. A field removed or given another meaning is `harness@2`.

## 7. The fake

`test/fixtures/harness/fake/` is a harness for tests: `harness.cjs` is its entry, `bin/fake-harness` its program. **The one way to add it to the table** is these three variables, on the process that launches:

```
DEVTEAM_TEST_HARNESS=<full path of test/fixtures/harness/fake/harness.cjs>
NODE_TEST_CONTEXT=child-v8          (node --test sets it; a test that clears it sets it again)
PATH=<full path of test/fixtures/harness/fake/bin>:$PATH
```

`harnesses()` then holds `fake` beside the real ones. **Without `NODE_TEST_CONTEXT` it isn't a test run, and `DEVTEAM_TEST_HARNESS` is ignored**; `HARNESSES` never changes. In a test run, a path that isn't a full one, a module that doesn't load, an entry with a problem, or the name of a real harness throws. A test that needs an entry of its own names its own module the same way: CommonJS, exporting `{ name, entry }`.

The program keeps its records in `FAKE_HARNESS_HOME` or `~/.fake-harness`: `sessions/<id>.jsonl`, whose lines hold the `args` and prompt it got, each message typed to it, and each command it ran with its exit code and output. In its pane it prints its prompt; a typed `/busy`, `/idle` or `/limit` shows that screen, `/run <command>` runs the command under `bash -c`, and `/quit` ends it. `-p <prompt>` is a script's run. `signedIn()` and `skills()` read the word in `signed-in` and `skills` there; no file is `no`.

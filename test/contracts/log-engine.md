# The log engine

Contract `log-engine@1`: how a process saves to a project's log, so that two saves never cross, a decision is never made on a log that has moved, a repeated answer is saved once, and a read that uses an index gives what the full replay gives. The log in `run/log` and in git stays the only record; everything else here is a file that may be deleted. Provided by the kit's `lib/engine/guard.mjs` (§2 to §5), `lib/engine/index.mjs` (§7), `lib/engine/answer.mjs` (§8), `appendLog`, `answer` and the dashboard server. Used by every command that saves, the dashboard's page (§8) and `metrics` (§9). `test/log-engine-contract.test.mjs` holds this document, its fake (`test/lib/log-engine-fake.mjs`, §10) and the lists of what saves (`test/fixtures/log-writers/`, §6) to one another and to the kit's code.

"The log" is the project's log files: `run/log/*.jsonl`, `run/log/outside/*.jsonl` and a planner's own file. "Saved" means a whole line is in one of them and synced to disk. A question's "version" is the hash the kit keeps of its words. A hash is lowercase hex.

## 1. Versioning

Version 1: `v: 1` in a hold, a note and a timing line. A new optional field, a new reason word, a new step name or a new outer lock keeps it, and a reader ignores fields it doesn't know. Anything else is `log-engine@2`: a changed limit, a field removed or given another meaning, another naming of the holds, another meaning of "gone".

## 2. The guard

One guard per project covers every write to its log. Its folder is `run/log-guard/`.

**A hold** is a file named by a whole number, with no leading zero (`41`). It holds one JSON object: `{ v, pid, start, boot, up, ns, token, at, command, long }`.

- `pid`, `start`: the holder's process, and when that process started, as text. On Linux it is the start time in `/proc/<pid>/stat`; on macOS it is what `ps -o lstart=` prints under `TZ=UTC LC_ALL=C`. The holder reads it once, at its first hold, and a waiter reads it the same way. It is `null` when the holder can't read its own.
- `boot`: which boot of the machine. `up`: seconds since that boot, when the hold was made. `ns`: the process namespace. `token`: random, for this hold alone.
- `at`: the wall-clock time, for people; no rule reads it. `command`: the command's words, no argument. `long`: whether this is a long hold.

**Taking it.**

1. Find the highest number there, `n` (0 when there is none).
2. If `n` is held (no `<n>.free`) and its holder isn't gone, wait and look again.
3. Write the hold whole under a name of its own beside it, sync it, and link it to `n+1`. The link fails if that name exists: someone else took it, so start over.
4. Look again. If `n+1` is not the highest number, remove it and start over.
5. The guard is held.

A hold ends when `<n>.free` appears. **A number is never used again**, so two waiters that judge the same dead holder compete for one name and one of them gets it. Files 100 or more behind the highest are cleared by whoever takes a hold; the highest is never cleared.

**Gone.** The first that applies decides:

1. another `boot`: gone;
2. the same `ns`, and no such process, or one that has exited and waits to be collected (state `Z`): gone;
3. the same `ns`, and the process has another start time: gone;
4. the same `ns`, and the start time matches: **not gone, however old the hold is**;
5. otherwise the holder can't be seen (another `ns`, or a start time that can't be read): gone once its hold is **60 s** old, or **180 s** for a `long` hold.

Age is counted in seconds since boot (`up`), never by the wall clock. An age below zero counts as past the limit.

**A hold that can't be read** (empty, or not a hold by the shape above) has no `up` of its own. The first waiter to see it leaves a synced note beside it, `<n>.seen`, holding `{ v, boot, up }`, written whole and linked into place as a hold is, and its age runs from that note. A note from another boot, and **an empty or unreadable note, counts as past the limit**. A note is never rewritten.

**Before each write** every holder checks that its number is still the highest and that its hold is no older than half its limit (30 s, or 90 s for a `long` hold): it can't know whether a waiter sees it. If either fails it writes nothing more and lets the hold go. Then: with nothing written, it stops and nothing was saved, or, with "keep waiting", it starts again at step 1 of §4, reading the log anew (the hold of its step 6 is taken again as it was, with no read); with its deciding line written, it has saved, and names what is missing (§4), or, with "keep waiting", takes the guard again and writes the rest as they stand: they follow from a line that is on disk. A lost hold counts as one of §4's rounds.

One gap is accepted: a process in another namespace, frozen for over 30 s between that check and its write.

**Waiting.** A waiter waits at most **20 s**, or **180 s** behind a `long` hold, then stops with nothing written and says so. A timeout never becomes a write without the guard. **Keep waiting** (`keepWaiting: true`) is an option for a command that has already acted outside the log (§5): it has no limit.

**Inside it.**

- The code run is synchronous. A promise returned from it is an error, and nothing of it is counted as saved.
- Taking the guard again inside the same call is counted, not waited for.
- A refusal is thrown. The guard is released, and only then does the command print it, deliver nudges and exit.
- No network, `git fetch`, tmux or dashboard build.
- A hold over **2 s** is recorded (§9).

## 3. The outer locks

A command that needs its own lock around more than one save takes it before the guard. These locks are numbered holds too, taken, freed and judged by the same code, each in its own folder under `run/log-holds/`:

| Lock | Folder | Held while |
|---|---|---|
| `answer` | `answer-<q-id>` | one owner answer is spent (§5) |
| `decision` | `decision-<d-id>` | a decision with no owner answer is carried out (§5) |
| `launch` | `launch-<session>` | a session is started, suspended or ended |
| `landed` | `landed-<repo>-<ticket>` | `merge --landed` records a landing |
| `artifact-archive` | `artifact-archive` | artifacts are archived or restored |
| `artifact-handoff` | `artifact-handoff` | an artifact's notes are handed over |
| `claims` | `claims` | a ticket's parts are claimed |
| `thread-subject` | `thread-subject` | a thread is opened on a subject |
| `news` | `news` | the daily news is written |
| `learning` | `learning` | the weekly learning records are written |
| `stuck-digest` | `stuck-digest` | the stuck-question digest is asked or closed |

- **Order.** `answer` and `decision` first, then the rest, then the guard, then the file lock inside `appendLog`. Two locks of the first group, or two of the rest, are taken in the byte order of their folder names (two `launch` locks too). No code takes an earlier one while it holds a later one.
- An unseen holder (§2, rule 5), and a hold that can't be read (by its note, §2), is gone after the lock's own limit before this contract, or 60 s if that is less; for `answer` and `decision`, 10 minutes. A waiter waits at least 45 s.
- While it holds one of the locks a kit before this contract also took, a command makes that kit's lock folder too, with that kit's limits, so an older process is kept out.
- Any other lock of the kit is unchanged. One under which a line is saved must be in this table, or its function's list says why it needs none of these (`own_lock`, §6). The kit's other locks that run a function are `withLock`, `tryLock`, `typeLock.run`, `typeLockAsync`, `outsideLock`, `sopsQuestionLock`, `hubLock` and `browserStartLock`, and a new one joins the contract test's list of them. A lock file held for a whole run (`recurringLock`, a sensor's `poll.lock`) runs no function, so the test can't see it; where a decision rests on one, its reason says so.
- Posted secrets keep `sopsQuestionLock` and its limits; it is not one of these.

## 4. Saving

- **Every line goes through `appendLog`**, which takes the guard, syncs the file before it returns, and syncs the folder when it made the file. `fleetUndo`, which rebuilds the log from main, takes the guard too. Nothing else writes under `run/log`.
- `withLock` on the file itself stays, inside the guard, for a kit before this contract.

**Deciding, then saving.** A command that reads something and would write something else, or nothing, had another save landed first, saves with `decideAndAppend({ read, watch, outside, check, lines, keepWaiting })`.

| Part | What it is |
|---|---|
| `outside()` | returns a text: the fingerprint of what the decision reads beside the log (main's commit, the settings file, a linked artifact's version, the planner-seen file); taken before `read` and compared under the guard |
| `read()` | returns `{ state, path, reason }`: what the decision needs from the log, and how it was read (§9) |
| `check(state)` | the decision's own checks. It throws a refusal, or returns `decided`, what `lines` needs |
| `watch(line, state)` | returns whether a line added since the read could change the decision |
| `lines(decided, now, unchecked)` | returns the lines to write, the deciding one first, all in one hold; an empty list when there is nothing left to write. `unchecked` is true only for one that has acted, after its fourth round (below). It runs under the guard and reads nothing. `now` is the clock, read there: a decision that rests on a deadline compares it here, and throws a refusal when it doesn't hold |

It returns `{ written, missing, path, reason, rounds }`: the lines on disk, and those that aren't, in order, because one failed or the hold was lost (one that has acted loses none to a lost hold). With an empty list from `lines`, both are empty, and that is no error. It speaks only of its own lines. It also returns `why`: what stopped the first missing line, as a file error's code (`ENOSPC`), else the error's words, or that the hold was lost. It is for the message that names the step, and no code reads it. It is null when nothing is missing. It throws when it had a line to write and wrote none: the refusal of `check` or `lines`, or an error whose `code` is `busy` (it waited too long, or lost the hold before the first line) or `failed`.

1. Note where each log file ends and take `outside()`, then `read()`, then `check()`, all before the guard.
2. Take the guard. Look at every line added since that note, in every log file, and take `outside()` again.
3. Nothing watched was added and nothing outside changed: call `lines`, write what it returns, release, done. `appendLog` is given the read the decision used, and folds nothing again.
4. Otherwise release and start again at 1.
5. After **three** rounds that end in 4, the fourth takes a `long` hold and does its read under it, so a busy log delays a save and never starves it. That read must finish within **90 s**, and `outside()` must be the same after it as before it, or nothing is written.
6. **One that has acted** (`keepWaiting`) isn't stopped by step 5. When its fourth round fails, it takes an ordinary hold and calls `lines` with what its last `check` returned and `unchecked` true. Those lines record what the command did, with a warning that the log may have moved, and nothing that would replace what someone else saved: no `answer`, no status.

A full replay never runs under the guard but in that fourth round.

**What `watch` covers.** Things that weren't there before, not only known ids. It names line types, ids or both, and never "any line".

- An owner's answer: any line on the question, on what it settles, or on the ticket or goal a planner's question names, and any new thread on the question. For a retry, the later steps' own lines too, by what each names (§8).
- A default, and an answer recorded from a thread turn or from chat: those, and any owner turn anywhere, any line that cites the same turn, and any owner "no" to the same remediation.
- A command that can't narrow it watches whole line types (every `goal` line).
- **A goal's own line is matched to its question by `decision.question`.** A goal's line that says `decision: { question: <q-id> }` is on that question. The `refs` of a reading that names the question don't make its goal met, so they don't count as that line.

**Once the deciding line is on disk the command has saved.** If a later line fails, or the hold is lost before it and not taken again (§2), the command still says it saved, and names the missing step. "Nothing was saved, try again" is said only when nothing was. A step that needs its own lock, a check outside the log or a further read has that done first, in the order of §3, before the guard; only its lines are written in the hold.

## 5. One owner answer, one use

- Every command that writes under an owner's approval takes the `answer` lock named for that answer, from before its first check to its last line: one given `--approved`, and one given a decision that carries an approval. A decision with no owner answer takes the `decision` lock. The command dispatcher takes them, so no command can miss it. A command that only reads (`check-pr --approved`, `merge --dry-run`) takes none.
- **Given both an answer and a decision resting on another**, it takes the two locks in the byte order of their folder names (§3), and holds both before its first check.
- **It reads the log again once it holds them.** Whatever it read to name the locks is not used for a check.
- **The lock only makes a command wait. It decides nothing.** Whether an answer may be used again is today's check, made after the wait: a link and the merge that lands it, an act and its merge, a decision and its act, and the several things one question approves keep today's result.
- A waiter gives up after 45 s with nothing done. Its refusal says that it was **only waiting for another command that uses the same answer, and can be run again**.
- **Right before it acts outside the log** (a forge merge, a deploy, a posted secret), a command checks that its `answer` or `decision` hold is still the highest in its folder. If not, it stops, and has done nothing.
- **Once it has acted it can't be refused.** It takes the guard with "keep waiting", and its line is always written; so its `check` and `lines` throw nothing: they may add a warning to the line and never drop it (§4, step 6). Killed in between, the way back is `merge --landed` for a merge, and posting again for a secret.
- **The lock is held until the command has finished**: until its promise settles, when it returns one (`remediate` does), and it is released when the command refuses and exits.
- A posted secret whose question was answered or withdrawn while it was stored records `secrets_posted` with a warning and no `answer`.
- **`remediate` is an exception to `decideAndAppend`**, because it runs a production script between its check and its line: the check can't be made again once the script has run. It keeps its own one-run rule, inside its answer's lock, and always writes its line.

## 6. What saves: the lists

`test/fixtures/log-writers/` holds one list per module of the kit's `scripts/lib/` that saves a line: `<module>.json`, the module's path under `lib/` without `.mjs`, with `-` for `/` (`threads/command.mjs` is `threads-command.json`).

```
{ "module": "holds.mjs", "functions": { "<name>": { "kind", "why" | "reads", "tickets", "reason", "method", "lock", "own_lock", "no_line_under_lock" } } }
```

A function is a top-level declaration of the module, and it saves when it names `appendLog`, `decideAndAppend` or a function some list calls `passes`. Its `kind`:

- **`decides`**: something it reads in the log settles whether it writes, or what, so another save landing first could have changed it. `reads` says what. It has `decideAndAppend` in it, or `tickets` naming the tickets that will convert it, or a written `reason` it stays as it is. A function converted in part may have both.
- **`plain`**: nothing in the log settles its line, but for whether a record it names exists. `why` says so.
- **`passes`**: it writes what its caller hands it, so the decision is its caller's. `why` says so. Every function that names it must be listed too. When it is an object and only one of its methods saves, `method` names that one, and its callers are those that name the method.
- **`holds`**: it saves nothing by its own hand, and calls something that does while it holds a lock, or takes a lock and what runs in it can't be read off (`no_line_under_lock`, below). `why` says what.

A line is saved under a lock when the code run in it reaches a save, however many calls away. The function that takes the lock then names it in `lock` (§3), or says in `own_lock` why it needs none of those. Where what runs in it can't be read off (it is handed a function by a local name), and nothing is saved there, `no_line_under_lock` says why. What the kit's `die` does on its way out isn't counted, nor a saver called by a name that the function also gives something of its own.

The ticket that converts a function changes its module's list with it. The contract test fails on a function that saves and is in no list, a listed one that doesn't save or isn't there, a `decides` with none of the three, a list for no module, and a lock with a save under it that no list accounts for.

## 7. The index

- `run/cache/engine/<generation>/index.db`: the folder mode 0700, its files 0600, never committed. Deleting it loses nothing. Another kit version uses another generation. WAL, and short transactions.
- **It gives what the full replay gives.** It keeps accepted lines by id, and makes a record by running the kit's own `fold` over that id's lines and those it depends on, never by rules of its own.
- For each log file it keeps the identity, size, times, a hash of the bytes read and the last whole line. It reads only what was added; any other change to a file reads that file again and replaces its rows.
- It reads the same copies the full replay reads: each live file merged with main's committed copy, a planner's file from the committed copies only, and only the names the full replay would read in that checkout. When a checkout's own copy holds a line that neither has, the command replays in full.
- **It is checked against the log's bytes before a decision rests on it.** A mismatch is a full replay.
- It is used only when `node:sqlite` loads, its SQLite is 3.51.3 or later (or carries the same fix) and a smoke test passes.
- **The fallback.** In any other case, and on any error, the command does the full replay, outside the guard, with the same result, and records why (`reason`, §9). No command needs the index, and no command needs a dashboard.
- It leaves `run/log/outside/` out, as the fold does.
- It can approve, answer or refuse nothing. It never holds anything the log doesn't.

## 8. The operation ID and the receipt

**The fields.** Every line that answers a question or applies its default carries:

- `client`: `c-` and 16 to 32 hex digits, naming one press or one command;
- `client_hash`: the first 16 hex digits of the sha256 of the whole request, taken after claim links are redacted: the question, the version seen, the choice, the words, the files, the rule and its scope, the trust direction and its scope, the review's result.

On a long answer kept in parts only the last line carries them. They never change a question's version. They are accepted only on a line whose writer may write that answer or default; reading enforces it as writing does. An answer without them stays valid. They prove nothing and grant nothing.

**Who makes `client`.**

| The answer comes from | `client` |
|---|---|
| the page | made at the press, and kept for every retry of it |
| a terminal | `--client`, else made by the command, which prints the line to retry with if it fails |
| a thread turn | derived from the turn's id, the clause taken (its place and its words), the question and its version |
| a default | derived from the question, its version and its deadline |
| chat | made by each command, which prints the line to retry with: the same words said twice count twice |

A derived one is the same each time, and a rewritten question gives a new one.

**The search** is the first thing `check` does, over the question's own history. `watch` names every line on the question, and the later steps' own lines, so an answer or a step that lands after the read is seen under the guard and searched for in the next round:

- the same `client` and `client_hash` on that question: the first save is found, and the answer is not written again;
- the same `client` with another `client_hash`: refused.

**A retry finishes the job.** The steps after an answer are, in order, `rule`, `acks`, `goal-met`, `thread-resolve` and `tell-asker`. Each is looked for among the lines after that answer's line, by what they already name: a rule by the question in its `evidence`; an ack by the question in its `refs`; a goal's own line by `decision.question` (§4); a resolve by the question's thread. `lines` returns only the missing ones, or an empty list when none is; if that call throws, the reply still says `saved: true`, with those steps in `missing`. One that is missing is done, **only while that answer still stands**. If a later answer replaced it, or the question was rewritten or closed, nothing more is done. A step whose line was ever written is done, even if it was undone since. Telling the asker twice is allowed.

**The receipt.** `answer` replies with one object:

| Field | What it holds |
|---|---|
| `ok` | whether the command did what it was asked, or found it done |
| `saved` | whether this request's answer is in the log: the same `client` and `client_hash` |
| `client` | the ID |
| `id`, `at` | the question, and the time on the answer's line; `at` is null when `saved` is false |
| `repeated` | the line was already there |
| `current` | the answer still stands; false when it was replaced, or the question changed or closed after it |
| `missing` | the later steps that failed, by the names above; an empty list when none did |
| `code` | null when `ok`; else `answered`, `busy`, `mismatch`, `refused` or `failed` |
| `stands` | `{ answer, choice, by, at }`: for `answered`, the answer that stands; for `mismatch`, the one this `client` saved before; else null |
| `out` | the command's own words, for people |

- `saved: true` always has `ok: true` and `code: null`, with the failed steps in `missing`.
- `answered`: someone else's answer landed first. `busy`: it only waited, and nothing was saved. `mismatch`: this `client` was used for another request, whose answer is in the log; this one's isn't. `refused`: a check said no. `failed`: anything else.
- **`saved: false` is said only after looking.** A caller that got no receipt knows nothing yet, and asks again with the same `client`.

## 9. Timings

Each save leaves timing lines in `run/cache/saves.jsonl`: a cache, one JSON object per line, at most 1 KB each, appended with one write. When it is over 2 MB the next writer renames it to `saves.old.jsonl`, over the one there, and starts it again; a reader reads both, and skips a line it can't read. A timing line that can't be written never fails a save.

**It holds a save's steps, its path and the reason for that path, and never words**: no answer, title, choice, path or error text. `command` is the command's own name and subcommand, taken by the writer from the kit's table of commands and never from what was typed: a shape can't tell a command from two other words. A writer writes no field that isn't in the table below; a reader ignores one it doesn't know (§1), and keeps the rest of the line. A `reason` is one of the words below.

A save can leave several `guard` lines, one each time it asks for the guard; a reader adds up those with one `save`. Every line has `{ v, at, save, part, command }`. `save` (`s-` and 16 hex digits) is one save's: the server makes it and passes it to the command as `DEVTEAM_SAVE_ID`, and a command without one makes its own. Times are whole milliseconds.

| `part` | Fields | Written by |
|---|---|---|
| `guard` | `outcome` (`saved`, `nothing`, `timeout`, `failed`), `wait_ms`, `write_ms`, `held_ms`, `lines`, `long` | `lib/engine/guard.mjs`, once the guard is released |
| `decision` | `path` (`index`, `full`), `reason`, `read_ms`, `check_ms`, `rounds` | `lib/engine/guard.mjs`, from `decideAndAppend`; `path` and `reason` are what `read` returned |
| `action` | `spare` (whether a spare process served it), `start_ms`, `reply_ms` | the dashboard server, for an action it ran |

- `outcome`: `saved`, its lines were written; `nothing`, it was held and let go with nothing to write (something moved, or a refusal); `timeout`, it was never held; `failed`, a line could not be written or the hold was lost, whether or not some lines were.
- `wait_ms` runs from asking for the guard to holding it; `write_ms` from the first line's write to the last one's sync; `held_ms` from holding to releasing. `read_ms` and `check_ms` add up every round. `start_ms` runs from the server taking the request to the command running, `reply_ms` from taking the request to sending the reply.
- `reason` is null when `path` is `index`. When it is `full`, one of: `not-plain` (a kind of answer the index doesn't serve), `no-index-yet` (a command that has no index path, or no index built yet), `no-sqlite`, `old-sqlite`, `smoke-failed`, `locked`, `corrupt`, `mismatch`, `checkout-ahead`, `error`.
- `metrics` reads them. A `held_ms` over 2000, and a `read_ms` over 45000 with `path` `full`, are each a finding.

## 10. The fake

`test/lib/log-engine-fake.mjs` is a small project whose log is saved to by this contract's rules, with made-up processes and a made-up clock, so a test decides who runs when. `makeLogEngineFake()` makes a folder under the temp folder with real log files, and holds in `run/log-guard/` as §2 names and fills them.

- **The clock** is settable: `clock.tick(seconds)` moves both the time since boot and the wall clock, `clock.wall(ms)` sets the wall clock alone, `reboot()` starts another boot, with every process gone.
- **An actor** is one process that saves: `actor({ fields })` writes a line, `actor({ decide })` saves by `decideAndAppend`'s parts. It runs one step at a time (`step()`, `runTo(step)`, `run()`), so it is paused wherever it is left; `at` is the step it is at. `kill()` ends it there; `kill({ collected: false })` leaves it waiting to be collected. The steps are `ready`, `looked`, `linked`, `held`, `checked`, `wrote`, and at the end `freed`, `cut-short` (saved, with lines in `missing`), `gave-up` or `refused`; a deciding actor has `marked` (`outside()` taken) and `read` before `looked`, or after `held` in its fourth round.
- **What it counts:** `folds` (full replays), `foldsUnderGuard`, `mostInside` (the most live actors that held the guard at once).
- **The rules as functions**, for a test of the real code: `gone(hold, seen)`, `watchesGoalMet(line, qid)`, `shapeErrors(kind, value)` for a `hold`, `note`, `receipt`, `timing` and `list`, and the `LIMITS`, `OUTER_LOCKS`, `STEPS`, `REASONS` and `CODES` above.

It is not the engine: one Node process, no waiting in real time, no outer locks, no index.

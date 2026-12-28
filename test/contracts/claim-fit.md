# claim-fit@1

Whether each entry of a ticket's `touches` still names what its repo's main has, and where it went when it doesn't (design "The kit keeps a perfect dependency graph", §1). Version 1.

Provided by kit-1702: the read and `ticket judge`. Consumed by kit-1703 (rewriting an entry whose code moved, and finding the landing that moved it) and kit-2058 (the names a ticket's spec and plan use). It only says what it finds: nothing is rewritten, held or refused because of a state unless a consumer does it.

A new state, a new field, or a changed meaning is a new version. A reader that meets a state it doesn't know treats it as `unclear`.

## The judged commit

An entry is right or wrong as of some commit of main, its **judged commit**, and the read compares that commit with main now. Each entry has its own. It is the later of:

- **where the entry appeared:** main's last first-parent commit at or before the log line at which the entry's present unbroken run in `touches` began. An entry taken out and put back starts afresh. Editing one entry, widening `touches` or rewriting a neighbour moves no other entry's;
- **its last judgement** (below), when that was written after the entry appeared.

Before main's first commit, in a full clone, nothing existed. In a shallow clone a time before its first commit is **unreadable**, and so is a judgement that names no commit or one that isn't on main's first-parent line.

A file that wasn't there at the judged commit is judged from the landing that first made it since. So an entry for a file that didn't exist yet, now made and later emptied, reads `split`. A file that was there, left and was made again is still judged from the judged commit: a stub left in its old place reads `split`.

## What the read returns

- `claimFits(tickets)` → `Map(ticket id → rows)`, a row per entry in the order of `touches`. `claimFit(t)` → one ticket's rows.
- `fitNames(repo, asks, { main })` → a row per ask, in order. An ask is `{ name, at, judged, ticket }`: a path or `path#part`; the commit to compare from; whether someone judged it right at that commit; and the ticket whose dependencies count (none by default). `main` is an earlier commit of main to compare with instead of main now, and a ticket landed after it counts as not landed. `claimFits` is this, asked for each entry.
- `mainShaAt(repo, time)` → main's last first-parent commit at that time, `'start'` before its first, null when that can't be read. It is the form `at` takes everywhere.
- `judgements(t)` → every judgement of a ticket, and `judgeKey(name, { doc })` → the key one is kept under (Judging, below).

They write nothing but a cache of their own, `run/cache/claim-fit/`, which may be deleted at any time.

A row:

| field | value |
|---|---|
| `entry` | the entry as written |
| `state` | one of the eight below |
| `at` | the entry's judged commit: 40 hex, `'start'`, or null when it can't be read. A file first made after it is compared from the landing that made it, which the row doesn't name: at `at` that file isn't there |
| `to` | a list, never null and never cut: where it went. Entries (`path#name`) when the row is about a part; paths when it is about a file or folder, and so for a `#+part` that is `split`, or `unclear` because its file left main: those rows say where the file's content went. For a split file, the file that took most comes first |
| `certain` | true only on `added` and `moved`, whose `to` then has exactly one place |
| `lost` | the share (0 to 1) of the file's parts at the judged commit that aren't in it now, or of its lines when it has no parts. For a folder or a glob, the share of what its files held together that has left it, by their parts, else by the lines of its files without any; what moved inside it hasn't left. Null where nothing was compared, and on a folder or a glob that lost nothing |
| `went` | only where parts were lost, on a `split` and on the `unclear` of a file that left main: each lost part's name → the files that have it now and didn't at the judged commit. A part found in none, or in too many to say, isn't in it |
| `short` | true when something lost may be somewhere `to` doesn't list: a lost part whose name is now in more than 5 files, or lost lines not all found. Always false on `fits`, `new`, `added` and `moved`. A consumer that holds places by `to` can't count on a short list alone |
| `why` | a plain sentence: shown, never parsed |
| `warning` | null, or why this repo wasn't judged |

The states. A `#part` is judged by itself: if it is still in its file it fits, however much else left. A `#+part` is one the ticket adds.

| state | when | a consumer may |
|---|---|---|
| `fits` | the entry names what main has, and none below holds | go on |
| `new` | the entry is a file, folder or glob, and main never had it, or lost it before someone judged the entry; or the `#+part` isn't in its file, and nothing in the `split` or `unclear` row holds; or a `#part` that an unmerged dependency (direct or not) adds, or whose file, not yet at main, one creates | go on |
| `added` | a `#+part` main has now, put there by the landing of a ticket this one depends on (in the file at that commit, not at its first parent): a direct dependency that claimed the part, its file or a folder of it, or a deeper one that named the part. It is said even when the rest of the file has left | rewrite to `to` when `certain` |
| `moved` | the certain rules below | rewrite to `to` when `certain` |
| `split` | the file is still there, but over half its parts have left it; or, by its lines, over half have left it and either most of those are in other files or it has under half the lines it had. The same for a folder or a glob taken together (a part that moved inside it hasn't left), and for the file of a `#+part` main doesn't have | ask for a ruling; never rewrite |
| `unclear` | it isn't where it was, something like it is elsewhere, and no rule makes that certain (a folder that left main whole, a file whose twin was already elsewhere, and a part whose twin was already in another file, its name in at most 5, included); or a file, folder or `#part` is missing and its judged commit is unreadable; or main has a `#+part` no dependency added; or a dependency added the `#+part` and it has left the file since, unless someone judged the entry after that landing; or the file of a `#+part` has left main, unless someone judged the entry after it went, or is missing with an unreadable judged commit | ask for a ruling; never rewrite |
| `gone` | it isn't at main, was there or was deleted before the entry was written with no judgement since, and no place for it was found; or a `#part` neither the file nor a dependency has | plan again |
| `wide` | a folder of more than one file, or a glob matching every file under its fixed folder (or every one directly in it), with no judgement since it was written. | ask for a ruling, or narrow it |

**Which is said first.** For a `#+part`: `added`; main has it otherwise (`unclear`); a dependency landed it and it has left (`unclear`); its file is `split`; its file has left main (`unclear`); `new`. For a folder or glob, `split` comes before `wide`. An entry inside the ticket's own record folder is `fits` when its file or folder is at main and `new` when it isn't, whatever part it names, and never `wide`, `gone` or `unclear`; a folder or glob there can still be `split`.

**When the judged commit can't be read,** nothing is compared, and an entry reads:

| the entry | main has it | main hasn't |
|---|---|---|
| a file, folder or glob | `fits`, or `wide` | `unclear` |
| a `#part` | `fits` | `new` when an unmerged dependency adds it, or makes its file and main never had that file; else `unclear` |
| a `#+part`, its file at main | `added` or `unclear`, as always | `unclear` when a dependency landed it and it has left, else `new`: it isn't missing, only not built yet |
| a `#+part`, its file not at main | | `unclear` |

**`moved` is certain** only for:

- a `#part` that was in the file at the judged commit, is declared in exactly one other file at main now, was not in that file at the judged commit, has the same text there (apart from `export`, indentation and blank lines at its end) with more in it than a heading or region marks, and lies in the same component line;
- a whole file, not empty, whose exact content is exactly one file at main now, which wasn't there at the judged commit and lies in the same component line. A rename with any edit is `unclear`.

Two new files, changed text, another component's line, or a new path that no entry can name (one with a `#`, or a glob's `*`, `?`, `{` or `[`) are `unclear`, with the places in `to`. Markdown parts are looked for in Markdown files, all others in every other file.

**By its lines.** A file is compared by its lines when it had no parts at the judged commit, or when all it had were marked regions, whatever kind of file it is, and it has none now. The marks themselves are never counted, so putting them in or taking them out is no split. Lost lines are looked for in the other files of its extension that have no parts and didn't hold them at the judged commit: a file counts when it has a tenth of them, and they are found when such files together have most. Only lines of 12 characters or more say anything.

**Symlinks and submodules.** A symlink is compared as the small file git keeps it as. A submodule counts as an empty file whose content is its commit; nothing in it is read.

**What can't be read blocks nothing new.** A repo with no checkout or no main, an unknown repo, a `main` that isn't one of its commits, or any one git call that fails on the way: every entry of that repo `fits`, with a `warning`, and no row of that read is kept, so the next read asks again. So `fits` with a `warning` is no evidence that the entry fits.

**What it misses.** It compares two commits, so a `#+part` that a ticket outside the dependencies landed and a later landing took away again, between the two, reads `new`. A file that lost under half its parts fits (`lost` says how much), and so does a part that kept its name and lost its body. A folder's `lost` counts names: a part that left while another of its name was added in the folder isn't counted.

**Edges.** No tickets → an empty map; a ticket with no `touches` → `[]`; an entry written twice → two equal rows; a path with a newline is read as not at main. A landed or superseded ticket is answered if asked, but its states mean nothing: ask about open ones. `fitNames` with a name that isn't text throws.

## Judging

`devteam.mjs ticket judge <id> "<name>" --why "<why>" [--doc]` says: this name is right as main is now. It is for the answer to a `split`, an `unclear` or a `wide`: someone looked, and the entry stands.

- **What it writes:** one `ticket` set line, and when the supervisor writes it one reversible act of class `replan-within-feature`. The line holds `judged: { "<key>": { "at": "<40-hex commit of main>", "why": "<1 to 300 characters>" } }`.
- **The key:** `entry:<the entry>`, or with `--doc` `doc:<name>` for a name in the ticket's spec or plan. The two never share a judgement.
- **Reading them:** `judgements(t)` → `Map(key → { commit, why, when, by })`, the last of each key. One line holds one judgement, and the folded `judged` field keeps only the last line's, so never read that field: a second judgement would seem to have dropped the first.
- **What it does to an entry:** a split file, a shrunk one or a wide folder then reads `fits`; a file main lost reads `new` (the ticket makes it again); a `#+part` in a split or lost file reads `new`.
- **Who:** the supervisor; or a planner, on a ticket of its own feature that it made, that no worker has started and whose judgements the supervisor hasn't written.
- **Refused** for a ticket that is superseded, merged or done elsewhere; for an entry the ticket doesn't claim, for a `#part` main doesn't have (name its new place instead), for a `#+part` main has, when main can't be read, and while the ticket is building. With `--doc` only the first of these and an unreadable main still refuse: a document may name code that has gone, and holds no place.
- It is the one way in: `ticket add` and `ticket set` refuse `judged`.

## Building

A ticket is **building** when `claimsNow()` holds a claim for it (claims@1): a worker that took its claim at launch and is still planning is building too. A ticket whose worker holds a claim is building until it parks, ends or lands. It starts to hold one at its launch, when the launch takes the claim; with no claim line, at its worker's first phase of `contract` or later, once every dependency has landed.

A consumer never rewrites a building ticket's entries, and `ticket judge` refuses them: its claim covers the places its code went to, and either change would drop that hold under a worker that is counting on it.

## The fake

One ticket with an entry in each state, for a consumer to build on without a git history. It is what the read answers for a real repo built that way (`eightStates()` in `test/lib/moving-repo.mjs`), and `test/claim-fit.test.mjs` holds the two equal. `@asked` stands for the judged commit's 40 hex. `web/shared.mjs#+extra` was landed by a dependency, `w-02-dep`.

```json claim-fit-fake
{
  "ticket": "w-01-states",
  "touches": ["web/keep.mjs#keep", "web/later.mjs#+soon", "web/shared.mjs#+extra", "web/mv.mjs#mover", "web/big.mjs", "web/two.mjs#twin", "web/dead.mjs", "web/dir"],
  "rows": [
    {"state": "fits", "to": [], "certain": false, "short": false, "lost": null, "why": "at main now", "entry": "web/keep.mjs#keep", "at": "@asked", "warning": null},
    {"state": "new", "to": [], "certain": false, "short": false, "lost": null, "why": "its file is not at main yet", "entry": "web/later.mjs#+soon", "at": "@asked", "warning": null},
    {"state": "added", "to": ["web/shared.mjs#extra"], "certain": true, "short": false, "lost": null, "why": "a ticket this one depends on added it", "entry": "web/shared.mjs#+extra", "at": "@asked", "warning": null},
    {"state": "moved", "to": ["web/mv2.mjs#mover"], "certain": true, "short": false, "lost": null, "why": "now in web/mv2.mjs, its text unchanged", "entry": "web/mv.mjs#mover", "at": "@asked", "warning": null},
    {"state": "split", "to": ["web/x1.mjs", "web/x2.mjs"], "certain": false, "short": false, "lost": 1, "why": "8 of the 8 parts web/big.mjs had are not in it now", "went": {"pa": ["web/x1.mjs"], "pb": ["web/x1.mjs"], "pc": ["web/x1.mjs"], "pd": ["web/x1.mjs"], "pe": ["web/x1.mjs"], "pf": ["web/x2.mjs"], "pg": ["web/x2.mjs"], "ph": ["web/x2.mjs"]}, "entry": "web/big.mjs", "at": "@asked", "warning": null},
    {"state": "unclear", "to": ["web/twin1.mjs#twin", "web/twin2.mjs#twin"], "certain": false, "short": false, "lost": null, "why": "twin is in more than one file now", "entry": "web/two.mjs#twin", "at": "@asked", "warning": null},
    {"state": "gone", "to": [], "certain": false, "short": false, "lost": null, "why": "it has left main, and what it held is nowhere it could be told", "entry": "web/dead.mjs", "at": "@asked", "warning": null},
    {"state": "wide", "to": [], "certain": false, "short": false, "lost": null, "why": "a folder (2 files), not judged since it was written", "entry": "web/dir", "at": "@asked", "warning": null}
  ]
}
```

## History

- `claim-fit@1` (kit-1702): this contract.
- within `claim-fit@1` (kit-1703), additive: a folder's or a glob's `fits` and `wide` rows give `lost` when some of what they held has left; it was null there. No state changes.

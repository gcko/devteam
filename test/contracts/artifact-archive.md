# Archiving artifacts

Contract `artifact-archive@1`: how a landed artifact is archived and restored from the Library, how its row says who archived it, what the cleanup job finds, and the one question it asks the owner. Archiving deletes nothing: it moves an artifact to the Library's Archived tab, and Restore moves it back.

| Part | Provided by | Used by |
|---|---|---|
| The route (§2) | the dashboard server (`lib/dashboard/hub.mjs#libraryArchiveRoute`) | the Library's Archive and Restore |
| The record (§3) | `lib/artifact-notes.mjs#archiveRecords` | `/api/data`, `artifacts --json`, the Library's cards |
| The lists (§4) | the `cleanup` command | the cleanup job, the supervisor |
| The question (§5) | `cleanup offer` | the Inbox, `cleanup apply` |

`test/library-archive-route.test.mjs` reads every example below. An example is a `json` block, and the line above it names it. The examples stand in for each part until the part is built.

## 1. Versioning

A new field in an answer, a record, a list or the question keeps `artifact-archive@1`, and a reader ignores a key it doesn't know. A new `why`, `via` or `state` keeps it too: a reader shows a `why` it doesn't know by its `words`, takes a `via` it doesn't know as `supervisor`, and a `state` it doesn't know as unsettled. A field removed or given another meaning, or another label in §5, is `artifact-archive@2`.

## 2. The route

`POST /api/artifact/archive?slug=<slug>` runs `artifact archive <slug> --owner`, or `artifact restore <slug> --owner`, as the person who pressed. It is the owner's word, so the supervisor can't undo it. The body is JSON, at most 1,024 bytes; other keys in it are ignored.

Example `request`:

```json
{ "archived": true }
```

`true` archives and `false` restores. When it is done, the answer is 200 and repeats it. The next `/api/data` shows it.

Example `done`:

```json
{ "ok": true, "archived": true }
```

The checks run in this order, and the first that fails answers. A refused press writes nothing to the log, but for a command stopped part way (below).

| Check | Status | Body |
|---|---|---|
| The method is POST | 404 | empty |
| The dashboard's own host, the page's own origin, no relay mark, a well-formed person header, a person who may act (not view-only) | 403 | empty |
| `content-type` is `application/json` | 415 | empty |
| No mark of a computer's sign-in (`x-devteam-grant`), which posts to threads only | 403 | empty |
| The body is at most 1,024 bytes | 413 | empty |
| The body is a JSON object with a boolean `archived` | 400 | empty |
| The slug is lowercase words joined by `-` | 404 | `none` |
| No other press on that slug is running on this dashboard | 409 | `busy` |
| An artifact by that name is on main (a draft isn't) | 404 | `none` |
| The command went through | 409 | `failed` |

`failed` includes pressing for the state it is already in, from a page that is out of date: nothing is written. After 120 seconds the command is stopped and the answer is `failed`; it may have been carried out, which is why the words send the reader to look.

A refusal with a body is `{ why, words }`. `words` is for the person, in plain words.

Example `none`:

```json
{ "why": "none", "words": "This artifact isn't on main, so it can't be archived or restored." }
```

Example `busy`:

```json
{ "why": "busy", "words": "This artifact is being archived or restored already. Try again in a moment." }
```

Example `failed`:

```json
{ "why": "failed", "words": "That didn't go through. Reload the page to see where this artifact is now." }
```

## 3. The record

A landed artifact that is archived carries `archived` on its row in `/api/data` (`library.artifacts`) and in `artifacts --json`. One that isn't archived, and a draft, has no such key.

| Field | Holds |
|---|---|
| `at` | when it was archived |
| `by` | `owner` or `supervisor` |
| `goal` | the goal it was archived for, or null |
| `via` | how it was archived, the first of the rows below that fits |

| `via` | The line that archived it |
|---|---|
| `owner` | the owner wrote it |
| `goal` | it has a `goal` |
| `cleanup` | the supervisor's; its `reason` is `cleanup `, then the id of the decision the cleanup job acted on, and nothing else |
| `supervisor` | any other |

Each example is a log line's fields (`line`) and what the row then carries (`archived`, without `at`).

Example `via-owner`:

```json
{ "line": { "by": "owner", "archived": true, "goal": null, "reason": null }, "archived": { "by": "owner", "goal": null, "via": "owner" } }
```

Example `via-goal`:

```json
{ "line": { "by": "supervisor", "archived": true, "goal": "g-20261201-090000000-supervisor", "reason": "its goal is met" }, "archived": { "by": "supervisor", "goal": "g-20261201-090000000-supervisor", "via": "goal" } }
```

Example `via-cleanup`:

```json
{ "line": { "by": "supervisor", "archived": true, "goal": null, "reason": "cleanup d-20261228-120000000-supervisor" }, "archived": { "by": "supervisor", "goal": null, "via": "cleanup" } }
```

Example `via-supervisor`:

```json
{ "line": { "by": "supervisor", "archived": true, "goal": null, "reason": "replaced by a newer mock" }, "archived": { "by": "supervisor", "goal": null, "via": "supervisor" } }
```

## 4. The lists

`cleanup --json` prints one object and writes nothing. Each landed artifact that was never archived, restored or kept is in exactly one list; one that was is in none.

| Key | Holds | Order |
|---|---|---|
| `offer` | those whose work has all shipped and that nothing holds back: no open draft, note or thread, no open cleanup question naming it, no corrected cleanup decision naming it | the longest on main first |
| `unnamed` | those that name no work (an empty `for`) | by slug |
| `waiting` | the rest | by slug |
| `unsettled` | the cleanup question, or decision, not carried out yet; null when there is none. `cleanup offer` refuses while there is one | |

Every row has `slug` and `title`. An artifact whose own file can't be read is in `waiting`, with a null `title` and that as its reason: what it was drawn for isn't known, so it isn't `unnamed`. A row in `offer` also has `shipped`, one entry for each entry of its `for`:

| Field | Holds |
|---|---|
| `ref` | the entry: `goal:…`, `feature:…` or `ticket:…` |
| `title` | that goal's, feature's or ticket's title |
| `how` | `met` (a goal, or every goal a feature serves), `merged` (a ticket) or `elsewhere` (a ticket that landed another way) |

A row in `waiting` has `reason`: why it isn't offered, in a few plain words. `unsettled` has an `id` and a `state`:

| `state` | It means | `id` |
|---|---|---|
| `corrected` | the owner corrected the decision, and a page it names that is still on main has no record yet | the question's; the decision's where the job decided without asking |
| `started` | the job decided without asking and stopped part way: a page it names that is still on main has no record yet | the decision's |
| `answered` | the owner answered, and a page it names that is still on main has no record yet | the question's |
| `open` | the owner hasn't answered, and a page it names that is still on main has no record yet | the question's |

A question names the pages in its `links` (section 5). A cleanup decision, class `artifact-archive`, names them in its `refs`, each as `artifact:<slug>`, whether or not a question came first.

When there is more than one, it is the first in this table's order, then the oldest. A page that has left main, or that anyone has archived, restored or kept since, holds up nothing. `cleanup apply <id>` carries out each state but `open`; an answer in the owner's other words is carried out page by page, with `artifact archive` and `cleanup keep`. A question that was withdrawn, or whose default was applied, isn't unsettled: the owner never answered it, so nothing is archived and its pages may be offered again.

Example `lists`:

```json
{
  "offer": [
    { "slug": "checkout-mock", "title": "Checkout: a clickable mock", "shipped": [
      { "ref": "ticket:pay-12-card-form", "title": "Pay by card", "how": "merged" },
      { "ref": "goal:g-20261201-090000000-supervisor", "title": "Launch checkout", "how": "met" }
    ] }
  ],
  "unnamed": [{ "slug": "latency-report", "title": "Where the time goes" }],
  "waiting": [
    { "slug": "refunds-flow", "title": "How a refund moves", "reason": "its goal isn't met yet" },
    { "slug": "search-demo", "title": "Search as you type", "reason": "a question about it is open" }
  ],
  "unsettled": { "id": "q-20261228-120000000-supervisor", "state": "open" }
}
```

## 5. The question

`cleanup offer` asks one question about up to 10 artifacts, or as many as fit one log line of 4,096 bytes. It is a `question` line of the log's own schema, with these fields; `ask` adds its own beside them (`why_asked`).

| Field | Holds |
|---|---|
| `kind` | `owner-decision` |
| `class` | `artifact-archive` |
| `question` | what is asked, then a line for each artifact (its title, and what shipped, each cut to 80 characters), then that archiving deletes nothing; no id, path or command |
| `context` | that nothing is archived until the owner answers, and that no work waits on it |
| `choices` | two, labelled `Archive them` and `Keep them`, also when there is one artifact |
| `recommendation` | `Archive them` |
| `no_default` | why it has no default, on rung 2. On rung 1 the field is absent: no question there has a default, so `ask` leaves the reason off, and `context` still says it |
| `default`, `deadline` | never there, on any rung |
| `links` | one for each artifact, in the question's order: `title` (cut as in `question`), `artifact` (its slug), `at` (`main`) and `sha256`, which `ask` writes |

The artifacts offered are read back from `links`, never from the text. Only the owner's own `Archive them` archives anything.

Example `question`:

```json
{
  "type": "question",
  "kind": "owner-decision",
  "class": "artifact-archive",
  "question": "These 2 pages show work that has shipped. Archive them?\n- Checkout: a clickable mock. Its ticket, Pay by card, is merged.\n- How a refund moves. Its goal, Refunds without support, is met.\nArchiving deletes nothing. You can restore any of them from the Library's Archived tab.",
  "context": "Nothing is archived until you answer, and no work waits on it.",
  "choices": [{ "label": "Archive them" }, { "label": "Keep them" }],
  "recommendation": "Archive them",
  "no_default": "Nothing is archived until you answer.",
  "links": [
    { "title": "Checkout: a clickable mock", "artifact": "checkout-mock", "at": "main", "sha256": "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0" },
    { "title": "How a refund moves", "artifact": "refunds-flow", "at": "main", "sha256": "f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f" }
  ]
}
```

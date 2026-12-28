# wait-class@1

What every wait of an open ticket is, and who clears it (design "No ticket waits on something that isn't real", §1; ticket kit-1684; its second pass, "The kit keeps a perfect dependency graph", §2, kit-1703, added `stale-edge`, `stale-path`, `wide-claim` and `repo`). `waitsOf(t, ctx)` in `docs/devteam/scripts/lib/holds.mjs` gives it, and `devteam.mjs waits [<id>] [--json]` prints it. Version 1.

## Which tickets

Every ticket that is active (not superseded), not landed (merged or done elsewhere), and not building. A ticket is **building** when its worker is live (`activeWorker`: a last phase other than `done` or `parked`, and not ended since its last launch) and either every dependency has landed or its phase lines since its last `starting` include `contract`, `build`, `verify`, `final-review` or `merging`. So a parked ticket is listed, and so is a plan-ahead ticket: a live worker, an unlanded dependency, never past plan.

## The record

One object per wait:

```
{ class, kind, ref, clear, since, words, inverted?, paused?, planned?, entry?, state? }
```

| field | what |
|---|---|
| `class` | `real` or `artificial` |
| `kind` | one of the kinds below |
| `ref` | what it waits on: a ticket id, a question id, `goal:<g-id>`, `fleet`, `repo:<name>`, or the ticket's own id for its own hold or its own claim |
| `clear` | who clears an artificial wait: `kit` or `supervisor`; `null` on every real wait |
| `since` | an ISO time: when the wait became what it is, from structured times only; `null` when the log doesn't say |
| `words` | a plain sentence built from ids and kinds, never from a reason, a question or an act's text |
| `inverted` | on an `order-edge`, or a `wide-claim` on a dependency, only, `true` when the dependency's goal is 3 or more priority numbers worse than the ticket's |
| `paused` | on the same two only, `true` when the dependency's goal is not running |
| `planned` | on a `stale-edge` only, `true` when a planner added the edge between two tickets of one feature: more often a real need, so it is told apart |
| `entry` | on a `stale-path`, and on a `wide-claim` whose `ref` is the ticket itself: the entry of its `touches` |
| `state` | on a `stale-path` only: the entry's state in claim-fit@1 |

One wait is one entry, whatever its flags: a ticket and one it waits on never give two. A ticket's own claims are a wait each, told apart by `entry`.

## Kinds

| class | kind | when | ref | clear | since |
|---|---|---|---|---|---|
| real | `dependency` | an unlanded `depends_on` that is none of the artificial edges below: same feature, an edge the plan says uses the dependency's output (a contract ticket, a contract it consumes, an added part it names), an edge between two that never claimed a common file, or one with a `depends_why`. Same feature alone isn't enough once a `stale-edge` fits (below) | the dependency | null | the later of the line that added the edge and the latest landing among the ticket's other dependencies |
| real | `claim` | before claims (kit-1688): every dependency has landed, and a building ticket (above) in the same repo has touches that overlap; one entry per holder | the holder | null | the latest of the holder's last `starting` line, the ticket's creation and its dependencies' landings |
| real | `owner` | an open question (not a detail) whose `ticket` or `blocks` names the ticket, or one of its real dependencies | the question | null | the question's `created_at` |
| real | `hold` | the ticket's goal is not running (parked, drained, let go), or the ticket's own hold is not a resolved-hold (below): an owner's or a planner's hold, a cause still open, a question cause, a failed cause, an `external:` or `chore:` cause, or no cause | `goal:<g-id>` (`fleet` for a ticket that follows the fleet), or the ticket's own id | null | the goal's last hold update (let go: its abandoned update; `fleet`: null), or the hold's line |
| real | `repo` | the ticket has never been started, its repo can be read, and that repo's main has a file no component line owns (or one that two lines own, a component whose link can't hold files, paths that differ only by case, or a tree git can't read: what the start gate refuses on; an `owns` glob that matches nothing is no such gap): no new ticket starts there | `repo:<name>` | null | null |
| real | `stack-base` | reserved for kit-1695 (stack@1): its one unmerged dependency waits only on the owner's check. Not written in wait-class@1's first release; a reader that meets a kind it doesn't know goes by its `class` | the base | null | |
| artificial | `order-edge` | an unlanded dependency in another feature, in the same repo, whose code overlaps the ticket's (Where a ticket's code is, below), that is no contract or added-part edge, and has no `depends_why` entry | the dependency | `supervisor` | as `dependency` |
| artificial | `superseded-edge` | a dependency that is superseded | the dependency | `supervisor` | the later of the edge's line and the `superseded_by` update |
| artificial | `missing-edge` | a dependency id not in the log | the id | `supervisor` | the line that added the edge |
| artificial | `footprint-guess` | before claims: every dependency has landed, and the touches overlap with a live worker that is not building (a plan-ahead worker in spec, plan, awaiting-word or blocked, never past plan), one entry per worker; a ticket can have a `claim` beside it | the worker's ticket | `kit` (gone with kit-1688) | as `claim` |
| artificial | `resolved-hold` | the ticket's hold line was written by the supervisor, names at least one cause, none of them `chore:`, and `holdEnd` reads it done: every cause resolved, none a question, none failed (an `external:` cause never resolves) | the ticket's own id | `kit` (kit-1691 releases it) | `holdEnd`'s since: when the last cause ended |
| artificial | `stale-edge` | an unlanded dependency in the same repo, in any feature: the two claimed a common file (by path) when the edge was added, their claims don't overlap now (as claims do: two different parts of one file don't), and nothing says it is real: no `depends_why`, no contract, no added part. Where a ticket's code is, below. It stays a `dependency` when an entry of either has a `warning`, or when some of what a dependency that is building or holds a claim held may be where no row says | the dependency | `supervisor` | the last line after which their claims no longer overlapped, by where main has their code now (below), or the edge's own; or the later landing of its other dependencies |
| artificial | `stale-path` | an entry of the ticket is `added`, `moved`, `split`, `unclear` or `gone` (claim-fit@1); one wait an entry | the ticket's own id | `kit` for `added` and `moved`, else `supervisor` | the landing at which the entry stopped fitting, or the line that wrote or judged it, when it didn't fit then. For a `#part` that was to come (claim-fit@1's `new`: a dependency still to land, direct or not, adds it or makes its file), not before the line or landing that ended that |
| artificial | `wide-claim` | an edge that would be an `order-edge`, or a holder that would be a `claim`, where every overlap is through an entry that is `wide` (claim-fit@1), on either ticket: it stands in that wait's place. A holder stays a `claim` when some of what it held may be where no row says. And each `wide` entry of the ticket itself | the dependency or the holder; the ticket's own id for its own entry | `supervisor` | the later of the line that wrote the entry (the first of them, for a pair) and the start of the wait it stands for |

A hold's line is the last update that set `held` to text, or the ticket's new line when it was made held; a hold with neither reads `real hold`, since `null`.

**Where a ticket's code is.** At its entries. A dependency that is building or holds a claim, and a holder, are also at every place in their rows' `to` (claim-fit@1). Any other ticket is also at the one place of an entry that is `added` or has `moved`, where the kit will rewrite it to. Some of what an entry held may be where no row says when its row is `short`, has a `warning`, or has `lost` something and an empty `to`.

**The since of these three** is moved up to the time the ticket's goal last began to run again after a hold (with several running goals, the first of them to; a goal that was never held moves nothing, nor do the others beside it), so a resume gives the usual grace. It is never null: a time that can't be read is the ticket's creation. The landing a `stale-path` names is found by halving main since the entry's judged commit. One read compares with at most 16 commits of a repo to find them; until a search is done its since is the earliest landing known to have the entry unfit, never earlier than the true one. What is found is kept in `run/cache/claim-fit/<repo>-since.json`, which may be deleted at any time.

When git can't read a repo, its entries all fit, with a warning (claim-fit@1): no `stale-path` and no `wide-claim` there, and what would be a `wide-claim` keeps its earlier kind. No `stale-edge` either: a row with a warning says nothing about where code is. Every ticket not started there may show a `repo` wait, as the start gate would. When git fails only while the landing is looked for, since is the ticket's creation, and the next read looks again.

## A ticket's count

A ticket **waits artificially** when it has at least one wait and every one is artificial. With any real wait it does not, but its artificial waits are still listed (and cleared by the kinds' clearers).

## What is read, and what never is

Read: `depends_on`, `depends_why`, `superseded_by`, `touches` and `feature`; landings (merge facts, done elsewhere); goal priority, mode, status and hold updates; claim lines (claims@1); each entry of `touches` against main (claim-fit@1), and main's coverage by component lines; `held`, `held_for`, `held_until` and the hold line's writer; `holdEnd`/`causeNow` (a `pr:` or `run:` cause from the forge cache the tick writes); the open questions' `ticket`, `blocks`, `detail` and status; phase lines.

Never read: a reason, a question's words, an act's or decision's text (but for the kit's own launch and end acts, below), a tmux pane or window. Liveness is the phase lines, and whether the session was ended since its last launch: the kit's `worker-slots` acts `made|resumed worker <id> in …` and `ended worker <id>`, never the reason an end carries. A `chore:` cause, which `causeNow` ends by an act's text, never makes a hold resolved.

## Not in wait-class@1

The 6 h grace before an artificial wait counts (`ARTIFICIAL_GRACE_HOURS`), the `artificial-wait` and `artificial-waits` findings and `waits --artificial --count [--box]` are kit-1685's. The count's rule is unchanged by the kinds above: a ticket held only by artificial waits, past the grace. Beside it, `waits --artificial --count` and the `artificial-waits` finding say how many (ticket, kind) artificial waits past the grace sit behind a real one, and how many tickets are withheld because their own claims don't fit main (a `stale-path`, or a `wide-claim` of their own). The last line stays the bare number; with `--box` it is the only line. "Withheld" is what claim-fit@1 says; `ready` acts on it from kit-2057.

## A fake for consumers

```json
{ "tickets": [
  { "id": "web-11-order", "artificial": true, "waits": [
    { "class": "artificial", "kind": "order-edge", "ref": "web-10-lodep", "clear": "supervisor", "since": "2026-12-13T10:00:00.000Z", "words": "waits on web-10-lodep only to keep their files apart (src/o.js): the supervisor rules on it", "inverted": true } ] },
  { "id": "web-02-dep", "artificial": false, "waits": [
    { "class": "real", "kind": "dependency", "ref": "web-03-open", "clear": null, "since": "2026-12-13T09:00:00.000Z", "words": "waits for web-03-open to merge" } ] },
  { "id": "web-21-stale", "artificial": true, "waits": [
    { "class": "artificial", "kind": "stale-path", "ref": "web-21-stale", "clear": "supervisor", "since": "2026-12-14T08:00:00.000Z", "words": "its claim src/big.js no longer fits main (split): the supervisor rules on it", "entry": "src/big.js", "state": "split" } ] },
  { "id": "web-22-apart", "artificial": true, "waits": [
    { "class": "artificial", "kind": "stale-edge", "ref": "web-20-other", "clear": "supervisor", "since": "2026-12-14T09:00:00.000Z", "words": "waits on web-20-other for files they no longer share: the supervisor drops it or says why it is real", "planned": true } ] },
  { "id": "web-23-folder", "artificial": true, "waits": [
    { "class": "artificial", "kind": "wide-claim", "ref": "web-23-folder", "clear": "supervisor", "since": "2026-12-14T10:00:00.000Z", "words": "claims the whole of src/pages: the supervisor narrows it or judges it right", "entry": "src/pages" },
    { "class": "artificial", "kind": "wide-claim", "ref": "web-20-other", "clear": "supervisor", "since": "2026-12-14T11:00:00.000Z", "words": "waits on web-20-other only because of a whole-folder claim (src/pages): the supervisor narrows it" } ] },
  { "id": "api-01-new", "artificial": false, "waits": [
    { "class": "real", "kind": "repo", "ref": "repo:api", "clear": null, "since": null, "words": "api's main has a gap in its component lines (components check names it): no new ticket starts there until a chore fixes it" } ] }
] }
```

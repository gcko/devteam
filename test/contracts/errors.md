# Error lines

Contract `errors@1`: the one shape in which a failure of the kit itself is kept, met in a page, a dashboard, the hub or the box's gateway. It is safe because of its shape: each field is a name from a list, a number in a range or a template's own text, built afresh by the server that writes it. Nothing that was sent is copied, so a line has no room for anyone's words.

Provided by the `errors-contract` region of `docs/devteam/scripts/lib/failures.mjs`. Used by the pages' module (`apps/dashboard/src/shared/errors.ts`), both servers, the gateway, the `errors` sensor and the check that a fix worked. `test/errors-contract.test.mjs` holds this document, the code and the fixtures (`test/fixtures/errors/`, §10) to one another.

## 1. Versioning

`v: 1`. A new route, view, class, template or gateway code keeps it. A new kind, app or field, or another meaning of one, is `errors@2`; an optional key of a page's report (§2), which no line keeps, is not. A reader leaves out a key it doesn't know and skips a line of another version.

The hub, a dashboard and the sensor can each run another version of the kit, so a reader meets names its own lists don't have. It keeps the line: a view, class, route or `why` that is well formed (`ERROR_SHAPES`) is read as its fallback from §2, and a message whose template it doesn't have as withheld, also when a looser template of its own fits the text. Its level and fingerprint are then the fallback's: a 500 from a new route is still an error, a gateway's new code is only counted, until the reader is updated. From then on a crash whose class or template was new has its own fingerprint, another one than before: a second incident can open for the same bug, and the first go quiet with no fix behind it. Whoever reads a quiet incident as a fix must not count one that a new version of the reader explains.

## 2. The line

One JSON object a line, its keys in this order. "Absent" means the key isn't there.

| Field | Holds | Given anything else |
|---|---|---|
| `v` | 1 | |
| `at` | when the server wrote the line, in UTC with milliseconds | the time now |
| `kind` | `page-error`, `unhandled-rejection`, `server-error`, `failed-read`, `gateway`, `start`, `stop` | no line |
| `app` | `dashboard` or `hub`, the server that writes; `gateway` for a gateway error, whichever page met it | no line |
| `kit` | the version of the server that writes: `v1.2.3` (the `v` may be missing, and `-beta.1` or `-rc.1` may follow), `unreleased`, either with `+local` | `other` |
| `image` | on a hub's `start`: the box image's version, when it runs from one | absent |
| `old_tab` | `true`: the page runs code this server no longer serves | absent |
| `view` | a name from §5 | `other` |
| `class` | JavaScript's, the DOM's, Node's or the kit's own name for an error, from `ERROR_CLASSES` | `Error` |
| `message` | a template's text (§3) | absent |
| `withheld` | `true`: there was a message and no template fits it | absent |
| `frames` | up to 20 of `{ file, line, fn }`: a file of the kit's by its path in the repo, a line from 1 to 1,000,000, a name the kit's code has | a frame that isn't the kit's is `{ "file": "other" }`; a bad line or name is absent |
| `route` | a route's name from §4 | `other` |
| `status` | a whole number from 100 to 599 | `other`; absent when none was given |
| `why` | on a failed read, `net`, `timeout` or `not-json`; on a gateway error, a code from §6 | `other`; absent when none was given |
| `for_s` | on a gateway error: the whole seconds, 0 to 86400, for which this one page has met this failure with no good answer between | absent |
| `count` | how many times, 1 to 10,000 | 1 |
| `seen_at` | when it happened: the server's clock less the age the page gave, up to 7 days | `at` |

Which kind has which:

| Kind | Fields, after `v`, `at`, `kind`, `app` and `kit` |
|---|---|
| `page-error` | `old_tab`, `view`, `class`, `message`, `withheld`, `frames`, `count`, `seen_at` |
| `unhandled-rejection` | `old_tab`, `view`, `class`, `message`, `withheld`, `frames`, `count`, `seen_at` |
| `server-error` | `class`, `message`, `withheld`, `frames`, `route`, `count`, `seen_at` |
| `failed-read` | `old_tab`, `view`, `route`, `status`, `why`, `count`, `seen_at` |
| `gateway` | `old_tab`, `view`, `route`, `status`, `why`, `for_s`, `count`, `seen_at` |
| `start` | `image` |
| `stop` | none |

`errorLine(o)` builds a line from what the server itself knows. `errorReport(body, ctx)` builds one from a page's report. Both rebuild every field and leave out every other key.

`ctx` is what the server knows: `app` and `kit`, as above; `now`, its clock in milliseconds; `oldTab`, exactly `true` for an old tab; `mapFrames` and `confirmed`, below; and `known`, for tests, in place of the names and files of §3. Without `mapFrames` the page's own frames are held to the rule as they came, so a built file's is `other`.

**A page's report** is `{ kind, view, class, message, frames, route, status, why, for_s, count, age, scripts }`, each as above, at most 64 KB. `kind` is one of `page-error`, `unhandled-rejection`, `failed-read`, `gateway`. `age` is how long ago it happened, in whole milliseconds. `route` is the name from the page's copy of §4, never a path. `frames` are the built files' (`{ file, line, col, fn }`): `ctx.mapFrames(frames)` gives the kit's own for them, as `[{ file, line, fn }]`, at once: what a promise would give is lost. If it throws, there are no frames. A failed read has a `status` or a `why`; with both, the `why` is kept. `scripts`, optional, is how the server tells an old tab: the file names of the kit scripts the page has loaded, those it got from its own server's `/_next/` and no other (a browser extension's would make every tab old), each without its path and any query (`0cz1d0mv5g_q7.js`). The server reads the first 100 and keeps none. The tab is old when one of them is no longer a script of that app's built pages here; a server with no built pages can't tell, and calls no tab old. A report without `scripts`, or with anything but a list there, is no old tab's.

**No line is written** for a kind a page can't report; a failed read with neither a status nor a why; a 401 or a 403 (a sign-in that lapsed); a status its route gives on purpose; or `not-json` from a route that doesn't answer JSON, or that isn't on the list.

**A timeout** stays `timeout` only when the server confirms it was its own: `ctx.confirmed(route, when)`, given the route's name and the time it happened in milliseconds, returns exactly `true`, at once. Otherwise it is `net`, since a weak signal and a sleeping laptop look the same to a page. **Not covered:** a server that stalls for more than 2 minutes and then goes on by itself. Such a stall can't be told from a laptop's sleep, and no restart follows it, so its timeouts are counted as `net` and make no finding.

**A script that loads later and fails** is a failed read of `/_next/*` with `net`.

## 3. Messages

A page can't know which words are the owner's, so no message is kept as it came. `errorMessage` takes off what the browser puts before it (`Uncaught TypeError: `) and compares the whole of it with `ERROR_TEMPLATES`, the browsers' and Node's own texts. In a template `{}` stands for a name, `{n}` for a number up to 999 and `{*}` for anything.

- The line holds the template's text. `{*}` is always `…`. `{}` is kept only when each of its parts (at most five, between dots) is a name in the kit's own code, else it is `…` too.
- No template fits, or the message is over 2000 characters: `message` is absent and `withheld` is `true`. The frames still say which line threw it.
- No message at all: neither key.

**The kit's own names** are the names its scripts and its pages' built files read, call or declare, 2 to 60 characters. Folders named `vendor` are left out. Comments and strings are cut out first, by pattern and line by line: a template literal over several lines isn't cut, nor always the rest of a line after a quote in a regular expression. So a few words of the kit's own published text can be among them; nothing of the owner's can. **Its own files** are its scripts. A server reads both once, at its start and in the background (`errorKnownLoad`); until that is done (1 to 2 seconds with the pages' built files, one file at a time; the largest can hold the server for about a tenth of a second) no name and no file is known, so none is kept. A server that crashes in that time has only `other` frames, and a fingerprint without them, unlike the same crash later. The step that maps the pages' frames adds their sources with `errorKnownAdd`. A name the owner used that is also a name in the kit's code (`title`) is kept: it says nothing the code doesn't.

## 4. The routes

What the server decides by, and what the page's own copy must equal (`errors.ts` can't import it, so a test compares them). A `*` between slashes stands for one part and a `/*` at the end for all that follows; the first that fits is a path's name (`errorRouteOf`).

| App | Route | Answers JSON | Error statuses it gives on purpose |
|---|---|---|---|
| dashboard | `/` | no | none |
| dashboard | `/_next/*` | no | none |
| dashboard | `/view/*` | no | 404 |
| dashboard | `/api/hello` | yes | none |
| dashboard | `/api/data` | yes | none |
| dashboard | `/api/threads` | yes | none |
| dashboard | `/api/recent` | yes | none |
| dashboard | `/api/fleet` | yes | none |
| dashboard | `/api/artifact-fp` | yes | 404 |
| dashboard | `/api/view` | yes | 404 |
| dashboard | `/api/artifact-versions` | yes | 404 |
| dashboard | `/api/artifact-remote` | yes | none |
| dashboard | `/api/record` | yes | none |
| dashboard | `/api/peek` | yes | none |
| dashboard | `/api/sensor` | yes | none |
| dashboard | `/api/schema` | yes | none |
| dashboard | `/api/timeline` | yes | none |
| dashboard | `/api/governance` | yes | none |
| dashboard | `/api/review` | yes | none |
| dashboard | `/api/file` | no | 404 |
| dashboard | `/api/shot/*` | no | 404 |
| dashboard | `/api/canvas/doc` | yes | 404, 503 |
| dashboard | `/api/canvas/export` | yes | 404, 413 |
| dashboard | `/api/canvas/image/*` | no | 404 |
| dashboard | `/api/term/token` | yes | none |
| dashboard | `/api/term/*/screen` | yes | none |
| dashboard | `/api/term/*/history` | yes | 400 |
| dashboard | `/api/*` | yes | none |
| dashboard | `/upload` | yes | none |
| dashboard | `/upload/*` | no | 404 |
| dashboard | `/artifact/*` | no | 404 |
| dashboard | `/public-manifest/*` | yes | 404, 409 |
| dashboard | `/review/*` | no | 404 |
| hub | `/` | no | none |
| hub | `/_next/*` | no | none |
| hub | `/instances.json` | yes | none |
| hub | `/box.json` | yes | 404 |
| hub | `/memory.json` | yes | 400 |
| hub | `/box-health.json` | yes | 404 |
| hub | `/operator/threads` | yes | none |
| hub | `/operator/*` | yes | none |
| hub | `/upload` | yes | none |
| hub | `/upload/*` | no | 404 |
| hub | `/auth/people/list` | yes | none |
| hub | `/auth/method/list` | yes | none |
| hub | `/auth/grant/list` | yes | 404 |
| hub | `/auth/*` | yes | none |
| hub | `/push/*` | yes | none |

A status is on purpose when it is a normal state of what was asked for: a draft that is gone, a canvas another dashboard holds, a laptop's hub with no `/box.json`. The 404 that `/api/peek`, `/api/record` and their like give when their command fails for any reason is not: it is counted.

One status can have several causes, and a line can't tell them apart. The 503 of `/api/canvas/doc` is mostly a draft that another dashboard holds; it is also given when the canvas module or the draft's worktree is missing, and those are missed here. The 400 and the 503 of `/api/canvas/export` (a wrong target, an export that ran out of time) are nobody's normal state, so they count.

## 5. The views

- `dashboard`: `overview`, `goals`, `progress`, `board`, `library`, `trust`, `efficiency`, `awareness`, `governance`, `sensors`, `jobs`, `retros`, `loop`, `settings`, `artifact`, `preview`, `canvas`, `design-system`. The first fourteen are the page's own list of routes; `artifact`, `preview` and `canvas` are the pages under `/view/`.
- `hub`: `overview`, `settings`, `terminal`, `project`. `project` is a project's tab, whichever project.

## 6. The gateway's reasons

Every 5xx the gateway makes itself carries `x-devteam-why: <code>`. A 5xx it passes on from the hub or a dashboard carries none.

| Code | Means | Level |
|---|---|---|
| `state-unreadable` | its own store, or a person's record in it, can't be read | error |
| `pages-missing` | the kit's pages, or the terminal's, aren't installed | error |
| `page-broken` | a page is there and can't be served: its policy, its hashes, a published copy that is gone | error |
| `gateway-failed` | anything else that threw in it, or that it can't do | error |
| `store-failed` | it could not store a file, or has no folder for one | error |
| `hub-too-big` | the hub's answer was over its limit | error |
| `instance-down` | nothing answers on an instance's port | error once one page has met it for 2 minutes, else warning |
| `hub-down` | the hub doesn't answer, or what answered isn't a hub's answer | error once one page has met it for 2 minutes, else warning |
| `hub-old` | the hub is served by an older kit, without the route | warning |
| `preview-down` | a project's own dev server doesn't answer, or stopped | warning |
| `box-full` | the disk, or the room for dropped files, is full | warning |
| `push-failed` | the browser's push service refused | warning |

"One page has met it for 2 minutes" is read from `for_s`: 120 or more.

## 7. What is a finding

`errorLevel(line)` is `error` (a finding), `warning` (counted only) or null (a `start` or a `stop`). `failedSendLevel(line)` is the same for a line of an action-failures file, whose format is unchanged.

| Error | Level |
|---|---|
| Page error, unhandled rejection or server exception | error |
| Failed read: a 5xx | error |
| Failed read: a confirmed timeout | error |
| Failed read: not JSON | error |
| Failed read: a 400 | error |
| Failed read: a 404 or another 4xx | warning |
| Failed read: a 401 or a 403 | no line |
| Failed read: no connection, or a timeout the server can't confirm | warning |
| A later script that didn't load | warning |
| Gateway: its state can't be read, or its pages are missing | error |
| Gateway: nothing answers on an instance | error once one page has met it for 2 minutes, else warning |
| Gateway: a preview is down | warning |
| Failed send: a 5xx, or a command that failed | error |
| Failed send: a field the page got wrong | error |
| Failed send: any other 4xx, or no answer | warning |
| An old tab: a 5xx, a confirmed timeout or a gateway error | as without the old tab |
| An old tab: anything else | warning |

A failed read whose status or why is `other` is a warning. "A command that failed" is one that crashed (its text ends in the line Node prints last, `Node.js v24.1.0`), ran out of memory (`FATAL ERROR: `, or a text that ends in a native stack), could not start, was stopped for taking too long, or was ended with nothing said. A refusal always says why.

Two refusals quote another program: a preview that didn't start ends in what the project's own server said, and a goal that isn't marked met in what its check said. A crash quoted there is that program's, so it is a warning, and a crash of `preview start` itself can't be told from it. A crash of the command that marks a goal met, or that takes an answer, is still an error. A crash of a command that works asynchronously (a preview's start and stop) prints its message alone and looks like a refusal; it is a warning until milestone 3 gives commands lines of their own. When the line's text was withheld, or cut where it matters, or not kept (a secret's), none of this can be seen, and it is a warning. A command that refused is "any other 4xx".

## 8. Fingerprints

One cause has one fingerprint: a word, a colon and 16 hex digits, the start of a sha256 over the parts below. None is a line number or a built file's name, so a rebuild changes nothing.

| Kind | Word | Made of |
|---|---|---|
| page error, unhandled rejection, server error, with a frame of the kit's | `crash` | app, class, template, and the first such frame's file and name |
| the same with no such frame | `crash` | app, class, template, and the view (a server error's route) |
| failed read | `read` | app, route, and the why or the status |
| gateway | `gateway` | the code |
| failed send | `send` | app, action, status |
| failed send with a field the page got wrong | `send` | the same, the field, and the version of the server that refused it |

The template is its id, so its names don't count and the browsers' words for one mistake are one; `withheld` when the message was withheld, `none` when there was none. A failed send's app is the one whose file it is in. Its version is the `kit` of the `start` line in force at the send's time: an old tab can repeat a field the fix changed, and must not look like the fix failing.

## 9. The files, and what start, stop and deploy hold

A dashboard's is `run/sensors/.errors.jsonl` (`errorsFile()`), the hub's `~/.devteam/hub-<port>-errors.jsonl` (`hubErrorsFile()`). Both stay on the machine, readable by its user alone.

- **Writing.** `appendError(file, line)` writes at once, so a server about to exit has the line on disk. A file over 5 MB is moved to `.1` first, over the `.1` before it. After a line that was cut off, it starts a new one. It never throws; `false` means the line is not whole on disk. Two processes moving one file at the same moment can lose the older half; a project has one dashboard and a machine one hub.
- **Reading.** `readErrors(file)` gives the lines of `.1` and then of the file. It reads them in one go, about 1.5 seconds for 5 MB, so it is for a command (the sensor's poll) and not for a server. `parseError(text)` gives one line, or null for one that is cut off, over 16 KB, of another version, or with any field outside its rule, but for the well-formed names of §1. Names are held to their shape alone here, since the kit that wrote the line knew its own.
- **`start`** is written as a server begins to listen: `v`, `at`, `kind`, `app`, `kit`, and on a hub `image`.
- **`stop`** is written as it exits cleanly, by its own choice or by SIGTERM, SIGINT or SIGHUP: `v`, `at`, `kind`, `app`, `kit`. A `start` with no `stop` since the `start` before it means that process died or hung.
- **A deploy** is no line of the file. The sensor makes it from a `start` whose version differs from that app's last: `{ "kind": "deploy", "release": "<app>@<kit>", "commit": "<sha>", "at": "<the start's at>" }`, the commit the version's tag has in the linked repo's checkout. A hub's `image` that changed is the gateway's deploy in the same way. A version with no tag there gives none until the tag arrives, and one that is `unreleased`, `+local` or `other` never does.

## 10. Fixtures

In `test/fixtures/errors/`, for every ticket that writes or reads these lines:

- `reports.json`: a page's reports and the line each becomes, or null. `known` is the names and files taken as the kit's, `frames` what the page's frames map to, `confirmed` and `old_tab` what the server found.
- `lines.json`: lines of every kind with their level and fingerprint. `failed-sends.json`: the same for the action-failures files.
- `file.jsonl`: a file with torn and foreign lines among the five a reader keeps, one of them with a route that isn't on the list.
- `deploys.json`: `start` lines, the tags of a linked repo, and the deploys they make.

## 11. The measure

`node test/errors-measure.mjs` prints how many of the goal's ten kinds reach a finding, in under a minute, and exits 0. When it can't tell, as when the sensor's poll fails, it exits 1 and prints no number. Once the pages' module exists it needs a Node that runs TypeScript as it is: 22.18 or later, and of 23, 23.6 or later. `--why` says what each kind lacks.

A kind counts when its error, made as real use makes it, becomes an observation of the `errors` sensor on a started dashboard, and its browser test is in `test/errors-browser.test.mjs`, by exactly this name and not skipped. A test with `skip` or `todo` set to `true` or a text is skipped; one that skips on a condition counts, since CI runs it. That a page error's frames map back to the kit's own files isn't measured yet: no build has maps until kit-2144, and kit-2146 adds a small stand-in build to the measure for it.

The kinds:

| Kind | Milestone | Browser test |
|---|---|---|
| `page-error` | 1 | `errors@1 page-error: reaches a finding in a real browser` |
| `unhandled-rejection` | 1 | `errors@1 unhandled-rejection: reaches a finding in a real browser` |
| `failed-read` | 1 | `errors@1 failed-read: reaches a finding in a real browser` |
| `gateway` | 1 | `errors@1 gateway: reaches a finding in a real browser` |
| `failed-send` | 1 | `errors@1 failed-send: reaches a finding in a real browser` |
| `server-error` | 1 | `errors@1 server-error: reaches a finding in a real browser` |
| `upstream-pr` | 2 | named by the first ticket of its milestone |
| `command` | 3 | named by the first ticket of its milestone |
| `background-job` | 3 | named by the first ticket of its milestone |
| `kit-load` | 3 | named by the first ticket of its milestone |

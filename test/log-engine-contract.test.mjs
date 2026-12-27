// log-engine@1 (test/contracts/log-engine.md): the document says what the design settled (L1 to L6, its own
// words); every shape takes a good value and refuses each broken one (S1 to S4); and the fake keeps the guard's rules, whoever runs
// when, on lines the kit itself takes (G1 to G16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIMITS, OUTER_LOCKS, STEPS, CODES, REASONS, LIST_KINDS, CONVERTING, KINDS, SEED, QUESTION, shapeErrors, gone, watchesGoalMet, makeLogEngineFake,
} from './lib/log-engine-fake.mjs';
import { kitProbe } from './lib/kit-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(here, '..', 'docs', 'devteam', 'scripts', 'lib');
const contract = () => fs.readFileSync(path.join(here, 'contracts', 'log-engine.md'), 'utf8');
const has = (text, needle) => assert.ok(text.includes(needle), `the contract says ${JSON.stringify(needle)}`);
// The text from the `## ` heading that starts with `head` to the next one.
function section(head) {
  const hit = contract().split(/^## /m).filter((p) => p.startsWith(head));
  assert.equal(hit.length, 1, `one ## section starts ${head}`);
  return hit[0];
}
const all = (head, needles) => { const s = section(head); for (const n of needles) has(s, n); };

// ---- the document ----
test('L1: the guard: its holds, who is gone, the wait, and what never runs inside', () => {
  all('2. The guard', [
    'One guard per project covers every write', '`run/log-guard/`', '`{ v, pid, start, boot, up, ns, token, at, command, long }`', 'The link fails if that name exists', 'It is `null` when the holder can\'t read its own', 'written whole and linked into place as a hold is',
    'If `n+1` is not the highest number, remove it and start over', 'A hold ends when `<n>.free` appears', '**A number is never used again**', 'Files 100 or more behind',
    'another `boot`: gone', 'state `Z`', 'has another start time: gone', '**not gone, however old the hold is**', `**${LIMITS.unseenS} s** old, or **${LIMITS.unseenLongS} s** for a \`long\` hold`,
    'never by the wall clock', 'An age below zero counts as past the limit', '`<n>.seen`', '**an empty or unreadable note, counts as past the limit**',
    'its number is still the highest and that its hold is no older than half its limit (30 s, or 90 s for a `long` hold)', 'One gap is accepted', 'with its deciding line written, it has saved, and names what is missing', 'it starts again at step 1 of §4, reading the log anew', 'takes the guard again and writes the rest as they stand', 'A lost hold counts as one of §4\'s rounds', 'the hold of its step 6 is taken again as it was',
    `at most **${LIMITS.waitS} s**, or **${LIMITS.waitLongS} s** behind a \`long\` hold`, 'A timeout never becomes a write without the guard', '**Keep waiting** (`keepWaiting: true`) is an option for a command that has already acted',
    'A promise returned from it is an error', 'is counted, not waited for', 'A refusal is thrown', 'No network, `git fetch`, tmux or dashboard build', 'A hold over **2 s** is recorded',
  ]);
});

test('L2: the outer locks: the table is the fake\'s list, their order and their limits', () => {
  const s = section('3. The outer locks');
  assert.deepEqual([...s.matchAll(/^\| `([\w-]+)` \| `/gm)].map((m) => m[1]).sort(), [...OUTER_LOCKS].sort());
  all('3. The outer locks', ['`run/log-holds/`', '`answer` and `decision` first, then the rest, then the guard, then the file lock', 'are taken in the byte order of their folder names', 'and a hold that can\'t be read (by its note, §2), is gone after the lock\'s own limit', `${LIMITS.outerUnseenS} s if that is less; for \`answer\` and \`decision\`, ${LIMITS.answerUnseenS / 60} minutes`, `A waiter waits at least ${LIMITS.outerWaitS} s`, "makes that kit's lock folder too", 'keep `sopsQuestionLock`']);
});

test('L3: saving: one append, a decision made again when the log moved, and what is watched', () => {
  all('4. Saving', [
    '**Every line goes through `appendLog`**', 'syncs the file before it returns', '`fleetUndo`', '`decideAndAppend({ read, watch, outside, check, lines, keepWaiting })`', 'Look at every line added since that note, in every log file,', 'any line on the question, on what it settles, or on the ticket or goal a planner\'s question names, and any new thread on the question',
    'After **three** rounds', 'the fourth takes a `long` hold and does its read under it', `within **${LIMITS.longReadS} s**`, 'A full replay never runs under the guard but in that fourth round',
    'any owner turn anywhere', "**A goal's own line is matched to its question by `decision.question`.**", "The `refs` of a reading that names the question don't make its goal met",
    '**Once the deciding line is on disk the command has saved.**', 'only its lines are written in the hold',
    'returns `{ state, path, reason }`', 'returns `decided`, what `lines` needs', '`lines(decided, now, unchecked)`', 'an empty list when there is nothing left to write', 'It speaks only of its own lines', 'For a retry, the later steps\' own lines too, by what each names (§8)', '**One that has acted** (`keepWaiting`) isn\'t stopped by step 5', 'nothing that would replace what someone else saved: no `answer`, no status', 'a decision that rests on a deadline compares it here', 'It returns `{ written, missing, path, reason, rounds }`', 'whose `code` is `busy`', '`outside()` must be the same after it as before it, or nothing is written',
  ]);
});

test('L4: one answer, one use: a wait and never a new refusal, two locks in order, the check before acting', () => {
  all('5. One owner answer, one use', [
    'one given `--approved`, and one given a decision that carries an approval', 'A command that only reads (`check-pr --approved`, `merge --dry-run`) takes none',
    '**Given both an answer and a decision resting on another**, it takes the two locks in the byte order of their folder names', '**It reads the log again once it holds them.**',
    '**The lock only makes a command wait. It decides nothing.**', "keep today's result", 'only waiting for another command that uses the same answer, and can be run again',
    '**Right before it acts outside the log**', 'is still the highest in its folder', `A waiter gives up after ${LIMITS.outerWaitS} s with nothing done`, 'they may add a warning to the line and never drop it', 'It takes the guard with "keep waiting", and its line is always written', '`merge --landed`',
    'until its promise settles', 'it is released when the command refuses and exits', 'records `secrets_posted` with a warning and no `answer`',
    '**`remediate` is an exception to `decideAndAppend`**, because it runs a production script between its check and its line',
  ]);
});

test('L5: the index and its fallback; the operation ID, its search and what a retry finishes', () => {
  all('7. The index', ['`run/cache/engine/<generation>/index.db`', 'mode 0700, its files 0600, never committed', "running the kit's own `fold`", '3.51.3', "**It is checked against the log's bytes before a decision rests on it.**", '**The fallback.**', 'the full replay, outside the guard, with the same result, and records why', 'It can approve, answer or refuse nothing']);
  all('8. The operation ID', [
    '`c-` and 16 to 32 hex digits', 'the first 16 hex digits of the sha256', 'only the last line carries them', "whose writer may write that answer or default", 'made at the press, and kept for every retry', '`--client`',
    "derived from the turn's id", 'derived from the question, its version and its deadline', 'the same words said twice count twice', 'the first save is found, and the answer is not written again', 'is the first thing `check` does', 'and the later steps\' own lines', '`lines` returns only the missing ones, or an empty list when none is', 'with another `client_hash`: refused',
    '**only while that answer still stands**', "a goal's own line by `decision.question`", 'even if it was undone since', '**`saved: false` is said only after looking.**',
  ]);
  has(section('8. The operation ID'), `${STEPS.slice(0, -1).map((s) => `\`${s}\``).join(', ')} and \`${STEPS.at(-1)}\``);
  for (const c of CODES) has(section('8. The operation ID'), `\`${c}\``);
});

test('L6: the timing record: its fields, who writes each part, and never words', () => {
  const s = section('9. Timings');
  all('9. Timings', ['`run/cache/saves.jsonl`', 'at most 1 KB', '**It holds a save\'s steps, its path and the reason for that path, and never words**', 'can\'t be written never fails a save', `A \`held_ms\` over ${LIMITS.slowHoldMs}, and a \`read_ms\` over ${LIMITS.slowReadMs}`, `at most ${LIMITS.timingBytes / 1024} KB each`, `over ${LIMITS.timingFileBytes / 1024 / 1024} MB`, 'a reader adds up those with one `save`', 'never from what was typed', '`nothing`, it was held and let go with nothing to write', '`timeout`, it was never held', '| `part` | Fields | Written by |', '`DEVTEAM_SAVE_ID`']);
  for (const [part, by] of [['guard', '`lib/engine/guard.mjs`'], ['decision', '`lib/engine/guard.mjs`, from `decideAndAppend`'], ['action', 'the dashboard server']]) {
    const row = s.split('\n').find((l) => l.startsWith(`| \`${part}\` |`));
    assert.ok(row, `a row for ${part}`);
    has(row, by);
    for (const k of Object.keys(TIMINGS[part]).filter((x) => !['v', 'at', 'save', 'part', 'command'].includes(x))) has(row, `\`${k}\``);
  }
  for (const r of REASONS) has(s, `\`${r}\``);
});

// ---- the shapes ----
const AT = '2026-12-01T13:00:00.000Z';
const HOLD = { v: 1, pid: 41, start: '900', boot: 'b', up: 12.5, ns: 'n', token: 'ab'.repeat(8), at: AT, command: 'goal set', long: false };
const RECEIPT = { ok: true, saved: true, client: `c-${'0f'.repeat(8)}`, id: QUESTION, at: AT, repeated: false, current: true, missing: [], code: null, stands: null, out: 'answered' };
const line = (part, more) => ({ v: 1, at: AT, save: `s-${'0f'.repeat(8)}`, part, command: 'answer', ...more });
const TIMINGS = {
  guard: line('guard', { outcome: 'saved', wait_ms: 3, write_ms: 9, held_ms: 14, lines: 2, long: false }),
  decision: line('decision', { path: 'full', reason: 'no-sqlite', read_ms: 12000, check_ms: 4, rounds: 1 }),
  action: line('action', { spare: false, start_ms: 30, reply_ms: 220 }),
};
const good = (kind, v) => assert.deepEqual(shapeErrors(kind, v), [], `a good ${kind}`);
// every field taken away is named; every broken copy is refused, by a message that starts with its field
function refuses(kind, value, broken) {
  good(kind, value);
  for (const k of Object.keys(value)) { const { [k]: gone1, ...rest } = value; assert.ok(shapeErrors(kind, rest).includes(`${k}: missing`), `${kind} without ${k}`); }
  for (const [k, more] of broken) assert.ok(shapeErrors(kind, { ...value, ...more }).some((e) => e.startsWith(`${k}:`)), `${kind} with ${JSON.stringify(more)} is refused at ${k}`);
  for (const v of [null, [], 'x']) assert.equal(shapeErrors(kind, v).length, 1);
}

test('S1: a hold and a note', () => {
  refuses('hold', HOLD, [['v', { v: 2 }], ['pid', { pid: 0 }], ['start', { start: 900 }], ['up', { up: -1 }], ['token', { token: 'xyz' }], ['at', { at: 'today' }], ['command', { command: 'answer Yes, ship it' }], ['long', { long: 'no' }]]);
  good('hold', { ...HOLD, start: null, later: 'a field a later version adds' });
  refuses('note', { v: 1, boot: 'b', up: 0 }, [['up', { up: null }], ['boot', { boot: '' }]]);
});

test('S2: a receipt: what its fields say together', () => {
  refuses('receipt', RECEIPT, [
    ['client', { client: 'c-12' }], ['id', { id: 'g-1' }], ['missing', { missing: ['lunch'] }], ['code', { code: 'odd', ok: false }], ['ok', { ok: false, code: 'failed' }], ['code', { code: 'busy' }],
    ['at', { at: null }], ['stands', { stands: { answer: 'Yes', choice: null, by: 'owner', at: AT } }],
  ]);
  const no = { ...RECEIPT, ok: false, saved: false, at: null, current: false, code: 'busy' };
  good('receipt', no);
  for (const code of ['answered', 'mismatch']) good('receipt', { ...no, code, stands: { answer: 'Yes', choice: 'Yes', by: 'owner', at: AT } });
  good('receipt', { ...RECEIPT, repeated: true, current: false, missing: ['thread-resolve'] });
  for (const [k, more] of [['stands', { code: 'answered' }], ['stands', { code: 'mismatch' }], ['repeated', { repeated: true }], ['current', { current: true }], ['missing', { missing: ['rule'] }]]) assert.ok(shapeErrors('receipt', { ...no, ...more }).some((e) => e.startsWith(`${k}:`)), `not saved, with ${JSON.stringify(more)}`);
});

test('S3: a timing line holds its own fields and no words', () => {
  refuses('timing', TIMINGS.guard, [['outcome', { outcome: 'Yes' }], ['wait_ms', { wait_ms: 1.5 }], ['save', { save: 's-1' }], ['part', { part: 'lunch' }], ['command', { command: 'Ship the shop' }]]);
  refuses('timing', TIMINGS.decision, [['path', { path: '/home/x' }], ['reason', { reason: 'the file was locked' }], ['reason', { path: 'index' }], ['reason', { reason: null }]]);
  refuses('timing', TIMINGS.action, [['spare', { spare: 1 }], ['reply_ms', { reply_ms: -1 }]]);
  good('timing', { ...TIMINGS.decision, path: 'index', reason: null });
  for (const v of Object.values(TIMINGS)) assert.deepEqual(shapeErrors('timing', { ...v, answer: 'Yes' }), ['answer: not a field here']);
});

test('S4: a kind it has not is refused by name', () => {
  assert.deepEqual([...KINDS], ['hold', 'note', 'receipt', 'timing', 'list']);
  assert.throws(() => shapeErrors('lunch', {}), /no kind lunch/);
});

// ---- the guard, by the fake ----
const withFake = (fn) => { const F = makeLogEngineFake(); try { return fn(F); } finally { F.remove(); } };
const written = (F) => F.lines().length - Object.values(SEED).flat().length;

test('G1: two breakers of one dead hold: one is ever inside, whichever runs when, and both save', () => {
  // the case by name: both judge the dead hold before either takes the next number
  withFake((F) => {
    F.actor().runTo('held').kill();
    const a = F.actor(), b = F.actor();
    a.runTo('looked'); b.runTo('looked');
    a.runTo('held');
    assert.equal(b.step(), 'looked', 'b found the number taken, and looks again');
    assert.equal(b.inside, false);
    assert.equal(b.run(20), 'looked', 'b waits while a is inside');
    assert.equal(a.run(), 'freed');
    assert.equal(b.run(), 'freed');
    assert.equal(F.counts.mostInside, 1);
    assert.equal(written(F), 2);
  });
  // and every order of the first ten steps
  for (let order = 0; order < 1024; order++) withFake((F) => {
    F.actor().runTo('held').kill();
    const two = [F.actor(), F.actor()];
    for (let i = 0; i < 10; i++) { const x = two[(order >> i) & 1]; if (!x.done) x.step(); }
    for (let i = 0; i < 200 && two.some((x) => !x.done); i++) for (const x of two) if (!x.done) x.step();
    assert.deepEqual(two.map((x) => x.at), ['freed', 'freed'], `order ${order}`);
    assert.equal(F.counts.mostInside, 1, `order ${order}: one inside`);
    assert.equal(written(F), 2, `order ${order}: both saved`);
  });
});

test('G2: killed at any step, it leaves a whole line or none, and the next one saves', () => {
  for (const [step, saved] of [['ready', 0], ['looked', 0], ['linked', 0], ['held', 0], ['checked', 0], ['wrote', 1]]) for (const collected of [true, false]) withFake((F) => {
    const a = F.actor();
    if (step !== 'ready') a.runTo(step);
    a.kill({ collected });
    assert.equal(written(F), saved, `killed at ${step}`);
    assert.equal(F.actor().run(), 'freed', `after one killed at ${step}`);
    assert.equal(written(F), saved + 1);
  });
});

test('G3: a holder that can be seen is waited for however old it is; the waiter stops with nothing saved', () => withFake((F) => {
  const a = F.actor().runTo('held');
  F.clock.tick(100000);
  const b = F.actor().runTo('looked');
  F.clock.tick(LIMITS.waitS - 1);
  assert.equal(b.run(5), 'looked');
  F.clock.tick(1);
  assert.equal(b.run(), 'gave-up');
  const c = F.actor({ keepWaiting: true }).runTo('looked');
  F.clock.tick(LIMITS.waitS * 100);
  assert.equal(c.run(5), 'looked', 'one that has acted keeps waiting');
  assert.equal(a.run(), 'gave-up', 'a, back after so long, writes nothing');
  assert.equal(written(F), 0);
  assert.equal(F.counts.mostInside, 1);
}));

test('G4: a holder that can\'t be seen is gone at its limit, by the time since boot alone', () => {
  for (const [who, limit] of [[{ ns: 'other' }, LIMITS.unseenS], [{ unreadable: true }, LIMITS.unseenS]]) withFake((F) => {
    F.actor(who).runTo('held');
    F.clock.wall(F.clock.now + 86400000);
    F.clock.tick(limit - 1);
    const b = F.actor().runTo('looked');
    assert.equal(b.run(3), 'looked', 'not yet, whatever the wall clock says');
    F.clock.tick(1);
    assert.equal(b.run(), 'freed');
  });
  const me = { boot: 'b', up: 1000, ns: 'n' }, seen = (p) => ({ me, processOf: () => p });
  const hold = { ...HOLD, boot: 'b', ns: 'other', up: 1000 - LIMITS.unseenS };
  assert.equal(gone(hold, seen(null)), true);
  assert.equal(gone({ ...hold, long: true }, seen(null)), false);
  assert.equal(gone({ ...hold, long: true, up: 1000 - LIMITS.unseenLongS }, seen(null)), true);
  assert.equal(gone({ ...hold, up: 400 }, { ...seen(null), unseenS: LIMITS.answerUnseenS }), true, 'an outer lock has a limit of its own');
  assert.equal(gone({ ...hold, up: 401 }, { ...seen(null), unseenS: LIMITS.answerUnseenS }), false);
  for (const [up, past] of [[400, true], [401, false]]) assert.equal(gone(null, { ...seen(null), note: { v: 1, boot: 'b', up }, unseenS: LIMITS.answerUnseenS }), past, 'and so has one with only its note');
  assert.equal(gone({ ...hold, up: 1001 }, seen(null)), true, 'an age below zero');
  assert.equal(gone({ ...hold, up: 1000, boot: 'before' }, seen(null)), true, 'another boot');
  const mine = { ...hold, ns: 'n', up: 0 };
  assert.equal(gone(mine, seen({ state: 'S', start: '900' })), false, 'seen, and as old as the boot');
  assert.equal(gone(mine, seen({ state: 'Z', start: '900' })), true, 'exited');
  assert.equal(gone(mine, seen({ state: 'S', start: '901' })), true, 'its id used again');
  assert.equal(gone({ ...mine, up: 990 }, seen({ state: 'S', start: null })), false, "a start that can't be read is aged");
});

test('G5: a hold that can\'t be read is aged from the first waiter\'s note, and a bad note is past the limit', () => {
  for (const text of ['', '{"v":1,"pid"', '{}']) withFake((F) => {
    fs.writeFileSync(path.join(F.guardDir, '1'), text);
    const b = F.actor().runTo('looked');
    assert.deepEqual(shapeErrors('note', JSON.parse(fs.readFileSync(path.join(F.guardDir, '1.seen'), 'utf8'))), []);
    assert.equal(b.run(3), 'looked');
    F.clock.tick(LIMITS.unseenS);
    assert.equal(F.actor().run(), 'freed', 'a later waiter counts from the same note');
  });
  for (const note of ['', 'x', JSON.stringify({ v: 1, boot: 'boot-0', up: 1000 }), JSON.stringify({ v: 1, boot: 'boot-1', up: 5000 })]) withFake((F) => {
    fs.writeFileSync(path.join(F.guardDir, '1'), '');
    fs.writeFileSync(path.join(F.guardDir, '1.seen'), note);
    assert.equal(F.actor().run(), 'freed', `a note of ${JSON.stringify(note)}`);
  });
});

test('G6: a number is never used again, and old holds are cleared', () => withFake((F) => {
  const slow = F.actor().runTo('looked');
  for (let i = 0; i < LIMITS.keepHolds + 5; i++) F.actor().run();
  const top = F.highest();
  assert.equal(top, LIMITS.keepHolds + 5);
  assert.equal(fs.existsSync(path.join(F.guardDir, '1')), false, 'the first is cleared');
  assert.equal(slow.step(), 'linked', 'its number was free to link again');
  assert.equal(slow.step(), 'looked', 'and not the highest, so it was dropped');
  assert.equal(slow.run(), 'freed');
  assert.equal(F.highest(), top + 1);
  assert.equal(F.counts.mostInside, 1);
}));

test('G7: after a restart of the machine every hold is gone', () => withFake((F) => {
  F.actor({ ns: 'other' }).runTo('held');
  F.reboot();
  F.clock.tick(1000); // the new boot's seconds pass the old hold's, so only its boot says it is gone
  assert.equal(F.actor().run(), 'freed');
}));

test('G8: a decision is made again when a watched line or something outside moved; the fourth reads under the guard', () => {
  const open = Date.parse('2026-12-31T00:00:00.000Z');
  const lines = (decided, now) => { if (now > open) throw new Error('too late'); return [{ id: QUESTION, type: 'question', status: 'answered', answer: 'Yes', reason: decided?.words }]; };
  const watch = (l) => l.id === QUESTION;
  // a line it watches lands in each of its rounds, up to the end of the last
  const moving = (F, a) => { for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); } };
  const check = (all) => { if (all.get(QUESTION).status) throw new Error('it is closed'); return { words: 'as asked' }; };
  withFake((F) => { // nothing it watches moved: one read, none under the guard
    const a = F.actor({ decide: { watch, check, lines } }).runTo('read');
    F.actor({ fields: { id: 'g-20261201-090000000-supervisor', type: 'goal', note: 'x' } }).run();
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, F.counts.folds, F.counts.foldsUnderGuard, a.wrote.length], [1, 1, 0, 1]);
    assert.equal(a.wrote[0].reason, 'as asked', 'lines is given what check returned');
  });
  withFake((F) => { // a deadline that passes while it waits: lines sees the clock under the guard
    const a = F.actor({ decide: { watch, check, lines } }).runTo('read');
    F.clock.wall(open + 1);
    assert.equal(a.run(), 'refused');
    assert.deepEqual([a.why, written(F), F.isFree(F.highest())], ['too late', 0, true]);
  });
  for (const step of ['marked', 'read']) withFake((F) => { // what lands during the read, or after it, is seen
    const a = F.actor({ decide: { watch, check, lines } }).runTo(step);
    F.setOutside('main-2');
    assert.equal(a.run(), 'freed');
    assert.equal(a.reads, 2, `main moved at ${step}`);
  });
  for (const [by, where] of [['supervisor', 'the file it read'], ['owner', "another writer's file"], ['worker', 'a file made since']]) withFake((F) => {
    const a = F.actor({ decide: { watch, lines } }).runTo('read');
    F.append({ id: QUESTION, type: 'question', note: 'x' }, by);
    assert.equal(a.run(), 'freed');
    assert.equal(a.reads, 2, `a watched line in ${where}`);
  });
  withFake((F) => { // watch is given what was read
    const a = F.actor({ decide: { watch: (l, state) => l.type === 'goal' && state.has(QUESTION), lines } }).runTo('read');
    F.append({ id: 'g-20261201-090000000-supervisor', type: 'goal', note: 'x' }, 'supervisor');
    assert.equal(a.run(), 'freed');
    assert.equal(a.reads, 2);
  });
  withFake((F) => { // refused in the fourth round: the long hold is let go
    const a = F.actor({ decide: { watch, check, lines } });
    moving(F, a);
    a.runTo('held');
    F.append({ id: QUESTION, type: 'question', status: 'withdrawn' }, 'supervisor');
    assert.equal(a.run(), 'refused');
    assert.deepEqual([a.why, a.readUnderGuard, F.isFree(F.highest())], ['it is closed', true, true]);
  });
  withFake((F) => { // two answers from one read of the log: the second sees the first and is refused
    const a = F.actor({ decide: { watch, check, lines } }).runTo('read'), b = F.actor({ decide: { watch, check, lines } }).runTo('read');
    assert.equal(a.run(), 'freed');
    assert.equal(b.run(), 'refused');
    assert.equal(b.why, 'it is closed');
    assert.equal(written(F), 1);
  });
  withFake((F) => { // a log that never stops moving: it saves on the fourth, reading under a long hold
    const a = F.actor({ decide: { watch, lines } });
    moving(F, a);
    a.runTo('held');
    assert.equal(F.holdAt(F.highest()).long, true);
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, F.counts.foldsUnderGuard, a.readUnderGuard], [LIMITS.rounds + 1, 1, true]);
  });
  withFake((F) => { // what lies outside moved while it read there: nothing is saved
    const a = F.actor({ decide: { watch, lines } });
    moving(F, a);
    a.runTo('held'); a.runTo('marked');
    F.setOutside('main-2');
    const before = written(F);
    assert.equal(a.run(), 'gave-up');
    assert.equal(written(F), before);
  });
  withFake((F) => { // and one that takes too long there saves nothing
    const a = F.actor({ decide: { watch, lines } });
    moving(F, a);
    a.runTo('held'); a.runTo('read');
    F.clock.tick(LIMITS.longReadS);
    const before = written(F);
    assert.equal(a.run(), 'gave-up');
    assert.equal(written(F), before);
  });
});

test('G9: a goal\'s own line is known by decision.question, and a reading\'s refs are not it', () => {
  assert.equal(watchesGoalMet({ type: 'goal', id: 'g-1', status: 'met', decision: { question: QUESTION } }, QUESTION), true);
  assert.equal(watchesGoalMet({ type: 'goal', id: 'g-1', reading: 4, refs: [QUESTION] }, QUESTION), false);
  assert.equal(watchesGoalMet({ type: 'observation', decision: { question: QUESTION } }, QUESTION), false);
});

test('G10: the fake\'s lines, and one an actor writes, are lines the kit takes', () => withFake((F) => {
  F.actor({ fields: { id: QUESTION, type: 'question', status: 'withdrawn', reason: 'asked twice' } }).run();
  const all = fs.readdirSync(F.logDir).flatMap((f) => fs.readFileSync(path.join(F.logDir, f), 'utf8').trim().split('\n').map((l) => [f, JSON.parse(l)]));
  assert.equal(all.length, Object.values(SEED).flat().length + 1);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'log-engine-kit-'));
  try {
    const kitDir = path.join(base, 'docs', 'devteam');
    fs.cpSync(path.join(LIB, '..', '..'), kitDir, { recursive: true, filter: (p) => !/^[\\/](project|run)([\\/]|$)/.test(p.slice(path.join(LIB, '..', '..').length)) });
    const script = kitProbe(kitDir, 'log-engine-probe.mjs', { names: ['out', 'checkLine', 'integrity'], body: `  out(JSON.stringify(${JSON.stringify(all)}.map(([f, l]) => [checkLine(l, f), integrity(l, f) ?? null])));` });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DEVTEAM_')));
    const r = spawnSync(process.execPath, [script], { cwd: base, env: { ...env, HOME: base, DEVTEAM_OWN_KIT: '1' }, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
    assert.equal(r.status, 0, r.stderr);
    for (const [i, [errs, why]] of JSON.parse(r.stdout).entries()) assert.deepEqual([errs, why], [[], null], JSON.stringify(all[i][1]));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}));

test('G11: a hold lost: before the first line nothing is saved, after it the rest is named, and one that has acted reads again', () => {
  const two = { lines: () => [{ id: QUESTION, type: 'question', status: 'answered', answer: 'Yes' }, { id: 't-20261201-110000000-supervisor', type: 'thread', status: 'resolved' }] };
  const half = LIMITS.unseenS / 2;
  withFake((F) => { // at half the limit it still writes, past it not
    const a = F.actor().runTo('held');
    F.clock.tick(half);
    assert.equal(a.run(), 'freed');
    const b = F.actor().runTo('held');
    F.clock.tick(half + 1);
    assert.equal(b.run(), 'gave-up');
    assert.deepEqual([written(F), F.isFree(F.highest())], [1, true]);
  });
  withFake((F) => { // another took the next number
    const a = F.actor().runTo('held');
    fs.writeFileSync(path.join(F.guardDir, '2'), JSON.stringify(HOLD));
    assert.equal(a.run(), 'gave-up');
    assert.equal(written(F), 0);
  });
  withFake((F) => {
    const a = F.actor({ decide: two }).runTo('wrote');
    F.clock.tick(half + 1);
    assert.equal(a.run(), 'cut-short');
    assert.deepEqual([a.wrote.length, a.missing.map((l) => l.type), written(F)], [1, ['thread'], 1]);
  });
  withFake((F) => { // one that has acted, its hold lost before its first line: the owner answered meanwhile, and that is read
    const seen = (log) => ({ closed: log.get(QUESTION).status === 'answered' });
    const lines = (d) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(d.closed ? { warning: 'answered meanwhile' } : { status: 'answered', answer: 'posted' }) }];
    const a = F.actor({ keepWaiting: true, decide: { watch: (l) => l.id === QUESTION, check: seen, lines } }).runTo('held');
    F.clock.tick(half + 1);
    a.runTo('freed');
    assert.equal(written(F), 0);
    F.append({ id: QUESTION, type: 'question', status: 'answered', answer: "Can't right now" }, 'owner');
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, a.wrote.length, a.wrote[0].warning, F.fold().get(QUESTION).answer], [2, 1, 'answered meanwhile', "Can't right now"]);
  });
  withFake((F) => { // ... and after it: the rest as they stand, in a second hold, though the question has moved again
    const watch = (l) => l.id === QUESTION;
    const a = F.actor({ decide: { ...two, watch }, keepWaiting: true }).runTo('wrote');
    F.clock.tick(half + 1);
    a.runTo('freed');
    F.append({ id: QUESTION, type: 'question', note: 'seen' }, 'supervisor');
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, a.wrote.map((l) => l.type), a.missing, written(F), F.highest()], [1, ['question', 'thread'], [], 3, 2], 'each line once');
  });
});

test('G13: one that has acted is always recorded: a fourth round that fails is followed by its lines, marked unchecked', () => {
  for (const [name, spoil] of [['main moved', (F) => F.setOutside('main-2')], ['the read took too long', (F) => F.clock.tick(LIMITS.longReadS)]]) for (const keepWaiting of [true, false]) withFake((F) => {
    const lines = (decided, now, unchecked) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(unchecked ? { warning: 'the log may have moved' } : { answer: 'posted' }) }];
    const a = F.actor({ keepWaiting, decide: { watch: (l) => l.id === QUESTION, lines } });
    for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); }
    a.runTo('held'); a.runTo('marked');
    spoil(F);
    assert.equal(a.run(), keepWaiting ? 'freed' : 'gave-up', name);
    assert.deepEqual(a.wrote.map((l) => [l.warning, l.answer]), keepWaiting ? [['the log may have moved', undefined]] : [], name);
    assert.equal(F.counts.foldsUnderGuard, 1, `${name}: it reads no more`);
  });
});

test('G15: an unchecked hold lost before its line is taken again as it was: no more reads, and one line', () => withFake((F) => {
  const lines = (decided, now, unchecked) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(unchecked ? { warning: 'the log may have moved' } : { answer: 'posted' }) }];
  const a = F.actor({ keepWaiting: true, decide: { watch: (l) => l.id === QUESTION, lines } });
  for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); }
  a.runTo('held'); a.runTo('marked');
  F.setOutside('main-2');
  a.runTo('freed'); a.runTo('held');
  F.clock.tick(LIMITS.unseenS / 2 + 1);
  a.runTo('freed');
  assert.equal(a.run(), 'freed');
  assert.deepEqual([a.reads, a.wrote.map((l) => [l.warning, l.answer])], [LIMITS.rounds + 1, [['the log may have moved', undefined]]]);
}));

test('G16: a lost hold is a round: after three, the next reads under a long hold', () => withFake((F) => {
  const a = F.actor({ keepWaiting: true, decide: { lines: () => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'] }] } });
  for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('held'); F.clock.tick(LIMITS.unseenS / 2 + 1); a.runTo('freed'); }
  assert.deepEqual([a.reads, a.readUnderGuard, written(F)], [LIMITS.rounds, false, 0]);
  assert.equal(a.run(), 'freed');
  assert.deepEqual([a.reads, a.readUnderGuard, a.hold.long, a.wrote.length], [LIMITS.rounds + 1, true, true, 1]);
  // that long hold lost after its read (another has the next number): then an ordinary one, no more reads, unchecked
  const lines = (decided, now, unchecked) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(unchecked ? { warning: 'the log may have moved' } : {}) }];
  const b = F.actor({ keepWaiting: true, decide: { lines } });
  for (let i = 0; i < LIMITS.rounds; i++) { b.runTo('held'); F.clock.tick(LIMITS.unseenS / 2 + 1); b.runTo('freed'); }
  b.runTo('held'); b.runTo('read');
  fs.writeFileSync(path.join(F.guardDir, String(F.highest() + 1)), JSON.stringify(HOLD));
  b.runTo('freed');
  assert.equal(b.run(), 'freed');
  assert.deepEqual([b.reads, b.hold.long, b.wrote.map((l) => l.warning)], [LIMITS.rounds + 1, false, ['the log may have moved']]);
}));

test('G14: with nothing left to write, a decision ends well with nothing written', () => withFake((F) => {
  const a = F.actor({ decide: { lines: () => [] } });
  assert.equal(a.run(), 'freed');
  assert.deepEqual([a.wrote, a.missing, written(F), F.isFree(1)], [[], [], 0, true]);
}));

test('G12: a long hold is waited for up to 180 s, and may write up to 90 s', () => {
  const watch = (l) => l.id === QUESTION;
  const longHold = (F, lines) => {
    const a = F.actor({ decide: { watch, lines } });
    for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); }
    return a.runTo('held');
  };
  const line = { id: QUESTION, type: 'question', note: 'x' };
  withFake((F) => {
    longHold(F, () => [line]);
    const b = F.actor().runTo('looked');
    F.clock.tick(LIMITS.waitLongS - 1);
    assert.equal(b.run(5), 'looked');
    F.clock.tick(1);
    assert.equal(b.run(), 'gave-up');
  });
  withFake((F) => {
    const a = longHold(F, () => [line, line, line]).runTo('wrote');
    F.clock.tick(LIMITS.unseenLongS / 2);
    a.runTo('wrote');
    F.clock.tick(1);
    assert.equal(a.run(), 'cut-short');
    assert.equal(a.missing.length, 1);
  });
});

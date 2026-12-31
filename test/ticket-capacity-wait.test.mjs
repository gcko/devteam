// kit-2268: a ready ticket the supervisor doesn't start for want of room (the machine's load, a full share of
// workers) says so: ticket wait <id> --for capacity --reason "<why>" records it, status, moves and the findings
// show it waiting for room with the reason, its next start ends it, and past 24 h it is one finding.
// One fleet of real branches, in ./lib/merge-line-fixture.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { json } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { DAY, group, iso, NOW, setup, wchore } from './lib/kit-1202-recurring-chores.mjs';
import { F, first, G, H, LOG, MIN, SUP, add, ask, main, message, metrics, move, old, ok, phase, stamp, statusOf, sv, tell, ticket, world } from './lib/merge-line-fixture.mjs';

const A = 'ch-01-a', B = 'ch-02-b';
const WHY = 'load 26, over the cap of 24';
let n = 0;
const act = (what, ago, cls) => add(sv, { id: `a-${stamp(Date.now() - ago + n++)}-supervisor`, type: 'act', by: 'supervisor', class: cls, what, refs: [], reversible: true }, ago);
const session = (what, ago) => act(what, ago, 'worker-slots');
const waited = (id, ago, why = WHY) => act(`ticket ${id} waits for room: ${why}`, ago, 'replan-within-feature');
const wait = (id, ...more) => ok(old, ['ticket', 'wait', id, '--for', 'capacity', '--reason', WHY, ...more], SUP);
const refused = (args, re, role = SUP) => { const r = F.run(old, args, role); assert.notEqual(r.status, 0, `${args.join(' ')} should be refused`); assert.match(`${r.err}${r.out}`, re); };
const log = () => cliRead(fs.readFileSync, fs, path.join(LOG, sv), 'utf8');
const about = (id, m = metrics()) => m.findings.filter((x) => String(x.subject).split(' ')[0].replace('ticket:', '') === id).map((x) => `${x.severity} ${x.kind}`).sort();
// planned, then its worker ended to give its slot to another: the plan approved, nothing asked. Its last phase is
// awaiting-word, or blocked, as a worker says that waited for another ticket to merge (kit-2180, once kit-2178 had)
const planned = (id, ago, last = 'awaiting-word') => {
  ticket(id);
  session(`made worker ${id} in s:${id}`, ago + 2 * H);
  phase(id, 'plan', ago + H);
  phase(id, last, ago + 30 * MIN);
  session(`ended worker ${id}: its slot goes to another`, ago);
};

test('W1: ticket wait records why a ready ticket is not started, and refuses what is not a wait for room', () => {
  world([]);
  ticket(A);
  ticket(B, { depends_on: [A] });
  const before = log();
  refused(['ticket', 'wait', A, '--reason', WHY], /records a wait for room only \(--for capacity\)/);
  refused(['ticket', 'wait', A, '--for', 'external:later', '--reason', WHY], /ticket hold ch-01-a --for/);
  refused(['ticket', 'wait', A, '--for', 'capacity'], /--reason is one line of 1 to 300 characters/);
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', 'x'.repeat(301)], /--reason is one line of 1 to 300 characters/);
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', 'one\ntwo'], /--reason is one line of 1 to 300 characters/);
  refused(['ticket', 'wait', '--for', 'capacity', '--reason', WHY], /usage: ticket wait/);
  refused(['ticket', 'wait', 'ch-77-none', '--for', 'capacity', '--reason', WHY], /no ticket ch-77-none/);
  refused(['ticket', 'wait', B, '--for', 'capacity', '--reason', WHY], /ch-02-b waits on ch-01-a, not on room/);
  refused(['ticket', 'wait', 'ch-90-done', '--for', 'capacity', '--reason', WHY], /ch-90-done is merged/);
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', WHY], /supervisor/, { DEVTEAM_ROLE: 'worker', DEVTEAM_TICKET: B });
  assert.equal(log(), before, 'nothing refused was written');
  assert.match(wait(A), /^ch-01-a waits for room: load 26, over the cap of 24/);
  const line = JSON.parse(log().trim().split('\n').at(-1));
  assert.deepEqual([line.type, line.class, line.what, line.refs], ['act', 'replan-within-feature', `ticket ${A} waits for room: ${WHY}`, [A]], 'one act, never worker-slots: auto-start would stand back');
  session(`made worker ${A} in s:${A}`, -1000);
  phase(A, 'build', -2000);
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', WHY], /ch-01-a has a worker/);
});

test('W2: a ticket never started shows its wait in status, ready and moves, and the audit owes nothing for it', () => {
  world([], 2 * H);
  ticket(A);
  const m0 = move(A);
  assert.deepEqual([m0.move, m0.flag], ['start-worker', 'owed'], 'no wait: a start owed since the last slot freed (the control)');
  assert.ok(metrics().findings.some((x) => x.kind === 'idle-capacity' && x.suggestion.includes(A)), 'and idle-capacity offers it (the control)');
  waited(A, 6 * H);
  assert.match(statusOf(A), /\[WAITS FOR ROOM: load 26, over the cap of 24 \(6 h\)\]/);
  assert.deepEqual(json(ok(old, ['status', '--json'], SUP)).tickets.find((t) => t.id === A).waits_for_room?.reason, WHY);
  assert.match(ok(old, ['ready'], SUP), /^build +ch-01-a .*WAITS FOR ROOM: load 26/m, 'still on the list to start from');
  const m = move(A);
  assert.deepEqual([m.move, m.quiet, m.flag, m.rung, m.words], ['waits-for-slot', 'queue', null, 0, `Waits for room for a worker slot: ${WHY}`]);
  const mm = metrics();
  assert.deepEqual(about(A, mm), []);
  assert.ok(!mm.findings.some((x) => x.kind === 'idle-capacity' && x.suggestion.includes(A)), 'idle-capacity no longer offers it');
  const idle = mm.findings.find((x) => x.kind === 'fleet-idle');
  assert.match(idle.detail, /; 0 tickets ready, 1 waiting for room, 0 held, 0 planned /, 'nor does an idle fleet count it as ready');
  assert.doesNotMatch(idle.suggestion, /worker ch-01-a/);
});

test('W3: a ticket whose worker was ended at awaiting-word reads as waiting for room, not on the supervisor', () => {
  world([]);
  planned(A, 6 * H);
  assert.match(statusOf(A), /WAITING ON SUPERVISOR/, 'no wait (the control)');
  assert.ok(about(A).some((x) => x.endsWith('waiting-on-supervisor')), 'and the finding (the control)');
  waited(A, 5 * H);
  assert.match(statusOf(A), /\[awaiting-word, \d+m WAITS FOR ROOM: load 26, over the cap of 24 \(5 h\)\]/);
  assert.doesNotMatch(statusOf(A), /SUPERVISOR/);
  assert.match(ok(old, ['ready'], SUP), /^ended +ch-01-a .*WAITS FOR ROOM: load 26/m);
  assert.deepEqual([move(A).move, move(A).quiet, move(A).flag], ['waits-for-slot', 'queue', null]);
  assert.deepEqual(about(A), []);
  // what the supervisor still owes is not hidden by it
  const m = ask(A, 4 * H, 'blocked');
  assert.match(statusOf(A), /WAITING ON SUPERVISOR/, 'its unanswered message');
  tell(A, 'ruling', 3 * H, m);
  assert.match(statusOf(A), /WAITS FOR ROOM/, 'answered');
});

test('W3a: a ticket ended at blocked, nothing left to wait on, reads as waiting for room too', () => {
  world([]);
  planned(A, 6 * H, 'blocked');
  assert.match(statusOf(A), /\[blocked, \d+m WAITING ON SUPERVISOR\]/, 'no wait (the control)');
  assert.ok(about(A).includes('high blocked'), 'and the finding (the control)');
  waited(A, 5 * H);
  assert.match(statusOf(A), /\[blocked, \d+m WAITS FOR ROOM: load 26, over the cap of 24 \(5 h\)\]/);
  assert.deepEqual([about(A), move(A).move, move(A).quiet], [[], 'waits-for-slot', 'queue'], 'blocked: nothing owed');
});
test('W3b: a parked ticket under a running goal waits for room too, and its overdue start is a resume', () => {
  world([]);
  for (const id of [A, B]) { ticket(id); session(`made worker ${id} in s:${id}`, 32 * H); phase(id, 'build', 31 * H); phase(id, 'parked', 30 * H); }
  assert.deepEqual([about(A).includes('medium parked-under-run'), move(A).move], [true, 'resume'], 'no wait (the control)');
  waited(A, 5 * H);
  waited(B, 25 * H);
  assert.deepEqual([about(A), move(A).move, move(A).quiet], [[], 'waits-for-slot', 'queue']);
  assert.deepEqual([about(B), move(B).command], [['high capacity-wait'], `worker ${B} --resume`]);
});

test('W3c: an ended ticket whose last update met a conflict waits for room too: its resume is what is put off', () => {
  world([]);
  for (const id of [A, B]) {
    planned(id, 31 * H);
    message('supervisor', { to: id, kind: 'info', ticket: id, kit: true, sha: 'c'.repeat(40), text: `Update conflict: main at ${'c'.repeat(12)} and home both change a.txt. Nothing was merged. In w: git merge` }, 30.5 * H);
  }
  assert.equal(move(A).move, 'resume-worker', 'no wait (the control)');
  waited(A, 5 * H);
  waited(B, 25 * H);
  assert.deepEqual([move(A).move, move(A).quiet, about(A)], ['waits-for-slot', 'queue', []], 'its resume waits for room');
  assert.deepEqual([about(B), move(B).command], [['high capacity-wait'], `worker ${B} --resume`], 'past 24 h, the resume is owed once');
});
test('W3d: an idle fleet counts a parked ticket with a wait as waiting for room, not as held', () => {
  world([], 9 * H);
  ticket(A);
  session(`made worker ${A} in s:${A}`, 8 * H);
  phase(A, 'parked', 7 * H);
  waited(A, 6 * H);
  assert.match(metrics().findings.find((x) => x.kind === 'fleet-idle').detail, /; 0 tickets ready, 1 waiting for room, 0 held, 0 planned /, 'parked, and waiting for room');
});
test('W4: starting its worker ends the wait, and an end after that does not bring it back', () => {
  world([]);
  ticket(A);
  wait(A);
  assert.match(statusOf(A), /WAITS FOR ROOM/);
  assert.match(ok(old, ['worker', A], SUP), /made worker ch-01-a/);
  assert.doesNotMatch(statusOf(A), /WAITS FOR ROOM/);
  assert.notEqual(move(A).move, 'waits-for-slot');
  ok(old, ['worker', A, '--end', '--reason', 'told to stop'], SUP);
  assert.doesNotMatch(statusOf(A), /WAITS FOR ROOM/, 'ended: the old wait stays over');
  wait(A);
  assert.match(statusOf(A), /WAITS FOR ROOM/, 'waiting for room again, recorded again');
  session(`resumed worker ${A} in s:${A}`, -60000);
  assert.doesNotMatch(statusOf(A), /WAITS FOR ROOM/, 'resumed: over');
});

test('W5: past 24 h it is one high finding, and saying it again does not restart the 24 h', () => {
  world([]);
  ticket(A);
  planned(B, 30 * H);
  waited(A, 23 * H);
  waited(B, 25 * H);
  waited(B, H, 'the share is full');
  assert.deepEqual(about(A), [], '23 h: none');
  assert.deepEqual(about(B), ['high capacity-wait'], '25 h: one, and no move finding beside it');
  assert.match(metrics().findings.find((x) => x.kind === 'capacity-wait').detail, /has waited for room for 25h: the share is full/);
  assert.match(statusOf(B), /WAITED FOR ROOM OVER 24 H: the share is full \(25 h\)/);
  const m = move(B);
  assert.deepEqual([m.move, m.holder, m.flag, m.command], ['start-worker', 'supervisor', 'owed', `worker ${B}`]);
});

test('W6: a hold, an open question, a dependency and a goal on hold say why it waits, never room', () => {
  world([]);
  ticket(A);
  waited(A, 30 * H);
  const day = new Date(Date.now() + 7 * 24 * H).toISOString().slice(0, 10);
  ok(old, ['ticket', 'hold', A, '--for', 'external:the vendor', '--until', day, '--reason', 'waits for the vendor'], SUP);
  assert.equal(move(A).move, 'held');
  assert.ok(!about(A).includes('high capacity-wait'), 'held');
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', WHY], /ch-01-a is held/);
  ok(old, ['ticket', 'release', A], SUP);
  assert.ok(about(A).includes('high capacity-wait'), 'released (the control)');
  const q = first(ok(old, ['ask', '--blocks', A, '--reasons', 'missing-info', '--question', 'May the first ticket use the new vendor?', '--kind', 'owner-decision', '--recommendation', 'Yes', '--choice', 'Yes', '--choice', 'No', '--context', 'It changes what the first ticket builds.', '--no-default', 'only the owner can say'], SUP));
  assert.equal(move(A).ref?.id, q, 'an open question that blocks it is its move');
  assert.ok(!about(A).includes('high capacity-wait'), 'the owner is asked');
  ok(old, ['withdraw', q, '--reason', 'decided another way'], SUP);
  assert.ok(about(A).includes('high capacity-wait'), 'withdrawn (the control)');
  ticket(B);
  ok(old, ['ticket', 'set', A, '--json', JSON.stringify({ depends_on: [B] })], SUP);
  assert.equal(move(A).move, 'waits-for-ticket', 'a dependency added since');
  assert.ok(!about(A).includes('high capacity-wait'), 'behind a dependency');
  ok(old, ['ticket', 'set', A, '--json', '{"depends_on": []}'], SUP);
  assert.ok(about(A).includes('high capacity-wait'), 'the dependency dropped (the control)');
  ok(old, ['goal', 'hold', G, 'drain', '--reason', 'later', '--for', 'external:the vendor', '--until', day], SUP);
  assert.ok(!about(A).includes('high capacity-wait'), 'its goal drains');
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', WHY], /ch-01-a is on a goal that is on hold/);
});
test('W7: a running ticket with overlapping touches, or a repo this machine can\'t read, says why it waits, never room', () => {
  world([]);
  ticket(A);
  waited(A, 30 * H);
  assert.ok(about(A).includes('high capacity-wait'), 'room alone (the control)');
  ticket(B, { touches: [`${A}/x.txt`] });
  session(`made worker ${B} in s:${B}`, 2 * H);
  phase(B, 'build', H);
  assert.equal(move(A).words, `Waits for ${B}`, 'the ticket it overlaps');
  assert.deepEqual(about(A), [], 'no start is asked for beside it');
  refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', WHY], /ch-01-a waits on ch-02-b, whose touches overlap its own, not on room/);
  world([]);
  const C = 'ch-03-c';
  ticket(A);
  planned(B, 31 * H);
  ticket(C);
  session(`made worker ${C} in s:${C}`, 33 * H);
  phase(C, 'parked', 32 * H);
  for (const id of [A, B, C]) waited(id, 30 * H);
  assert.deepEqual([A, B, C].map((id) => about(id).includes('high capacity-wait')), [true, true, true], 'never started, ended and parked, its repo readable (the control)');
  const f = path.join(old, 'docs/devteam/project/settings.md');
  const was = cliRead(fs.readFileSync, fs, f, 'utf8');
  try {
    const block = was.match(/```json devteam\s*\n([\s\S]*?)\n```/)[1];
    const gone = { ...JSON.parse(block), components: { ch: { link: 'gone' } }, links: { gone: { kind: 'repo', title: 'Gone', remote: path.join(F.base, 'gone.git'), main_branch: 'main', gates: {} } } };
    const now = was.replace(block, () => JSON.stringify(gone, null, 2));
    fs.writeFileSync(f, now);
    main([{ files: { 'docs/devteam/project/settings.md': now }, ago: H }]); // a ticket's repo is read from main's settings
    assert.equal(move(A).words, "Can't start: repo unreachable", 'its repo is not on this machine');
    for (const [id, what] of [[A, 'never started'], [B, 'ended'], [C, 'parked']]) {
      assert.ok(!about(id).includes('high capacity-wait'), `${what}: no start is asked for in a repo it can't read`);
      refused(['ticket', 'wait', id, '--for', 'capacity', '--reason', WHY], new RegExp(`${id} can't start for another reason: repo unreachable`));
    }
  } finally { fs.writeFileSync(f, was); }
});
test('W10: a finished ticket waits for its merge, never for room', () => {
  for (const last of ['done', 'merging']) {
    world([]);
    ticket(A);
    session(`made worker ${A} in s:${A}`, 40 * H);
    phase(A, 'build', 39 * H);
    session(`ended worker ${A}: its slot goes to another`, 38 * H);
    waited(A, 30 * H);
    assert.ok(about(A).includes('high capacity-wait'), `ended while it built (the control for ${last})`);
    phase(A, last, 29 * H);
    assert.deepEqual([move(A).move, move(A).command], ['merge-it', `merge ${A}`], `${last}: its merge is asked for`);
    assert.ok(!about(A).includes('high capacity-wait'), `${last}: no start is asked for`);
    assert.doesNotMatch(statusOf(A), /FOR ROOM/, last);
    refused(['ticket', 'wait', A, '--for', 'capacity', '--reason', WHY], new RegExp(`ch-01-a is ${last}: it waits for its merge, not on room`));
  }
});
test('W8: a better goal that waits on it does not ask to start it now', () => {
  world([]);
  const from = first(ok(old, ['observe', '--subject', 'project', '--kind', 'note', '--detail', 'where the low goal came from'], SUP));
  const low = first(ok(old, ['goal', 'add', '--title', 'Low', '--outcome', 'it ships', '--measure', 'the owner says it ships', '--target', '1', '--unit', 'attested', '--direction', 'up', '--source', 'owner', '--question', 'Does it ship?', '--non-goals', 'none', '--preconditions', 'a', '--priority', '9', '--from', from], SUP));
  ok(old, ['feature', 'add', 'low', '--json', JSON.stringify({ title: 'Low', goals: [low], stories: [{ id: 'LOW-S1', text: 'it works', release: 'v1.0.0' }] })], SUP);
  ticket(A, { feature: 'low' });
  ticket(B, { depends_on: [A] });
  const inversion = () => metrics().findings.filter((x) => x.kind === 'priority-inversion').map((x) => x.subject);
  assert.deepEqual(inversion(), [G], 'no wait (the control)');
  waited(A, 5 * H);
  assert.deepEqual(inversion(), [], 'its start is what is put off');
});
const jobs = group(() => setup('wait', { pins: wchore({ every: '1d', grace_days: 1 }) }, { gh: true }));
test('W9: a recurring job whose ticket waits for room is not called stuck', () => {
  const T = jobs();
  const id = 'ops-01-recurring-pins';
  T.hand('supervisor', { type: 'ticket', feature: 'chores', id, title: 'Recurring: A worker chore', component: 'ops', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['ops/**'], done_when: ['the chore is done'] }, NOW - 2 * DAY);
  T.addLine('pins', { slot: iso(NOW - 10 * DAY), ref: id, at: NOW - 2 * DAY });
  assert.equal(T.finding('recurring-stuck', 'pins').length, 1, 'no wait (the control)');
  T.ok(['ticket', 'wait', id, '--for', 'capacity', '--reason', WHY]);
  assert.deepEqual(T.finding('recurring-stuck', 'pins'), [], 'its worker is what is put off');
});

// kit-2061: finished or rejected work holds no slot and hides no ticket. A worker ended since its last launch
// (worker --end) isn't active, a rejected final leaves an unstarted ticket to its own move, and merge names a
// worker that planned ahead of the ticket it landed. One fleet of real branches, in ./lib/merge-line-fixture.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { json, review, write } from './lib/kit.mjs';
import { MIN, H, G, old, ok, g, gd, SUP, origin, sv, W, add, stamp, phase, on, put, commit, work, final, main, ticket, world, move } from './lib/merge-line-fixture.mjs';

let n = 0;
const act = (what, ago) => add(sv, { id: `a-${stamp(Date.now() - ago + n++)}-supervisor`, type: 'act', by: 'supervisor', class: 'worker-slots', what, refs: [], reversible: true }, ago);
const launched = (id, ago, how = 'made') => act(`${how} worker ${id} in s:${id}`, ago);
const cli = (...a) => ok(old, a, SUP);
const ready = (...a) => json(cli('ready', '--json', ...a));
const rowOf = (r, id) => r.ready.find((x) => x.id === id);
const whyOf = (r, id) => r.waiting.find((x) => x.id === id)?.why ?? null;
const running = (id, to, ago, o = {}) => { ticket(id, o); launched(id, ago + MIN); phase(id, 'starting', ago + MIN); phase(id, to, ago); };

// A runs in build and touches shared/**; B, not started, touches shared/x.js
const A = 'ch-01-a', B = 'ch-02-b';
const pair = () => { world([]); running(A, 'build', 2 * H, { touches: ['shared/**'] }); ticket(B, { touches: ['shared/x.js'] }); };
const end = () => cli('worker', A, '--end', '--reason', 'told to stop');
const waitsOfB = () => json(cli('waits', '--json')).tickets.find((x) => x.id === B)?.waits.map((w) => w.ref) ?? [];

test('a worker ended with --end fills no slot, until a later launch', () => {
  pair();
  assert.deepEqual(ready().active, [A], 'running (the control)');
  end();
  assert.deepEqual(ready().active, [], 'ended: no slot');
  launched(A, -1000, 'resumed');
  assert.deepEqual(ready().active, [A], 'launched again: it counts');
});

test('a worker ended with --end blocks no overlapping ticket, until a later launch', () => {
  pair();
  const state = () => [rowOf(ready(), B)?.overlaps_active ?? null, waitsOfB(), move(B).move];
  assert.deepEqual(state(), [[A], [A], 'waits-for-slot'], 'running (the control)');
  end();
  assert.deepEqual(state(), [null, [], 'start-worker'], 'ended: nothing waits on its files');
  assert.ok(Date.now() - Date.parse(move(B).since) < 10 * MIN, `ended: its wait for a start begins at the end, not when it was filed: ${move(B).since}`);
  launched(A, -1000, 'resumed');
  assert.deepEqual(state(), [[A], [A], 'waits-for-slot'], 'launched again: its files are held');
});

test('an ended worker\'s ticket is listed as ended, never offered or started by the kit', () => {
  pair();
  end();
  const r = ready('--plan-ahead');
  assert.deepEqual([rowOf(r, A)?.mode ?? null, whyOf(r, A), move(A).move], [null, 'ended', 'ended']);
  assert.match(cli('ready'), /^ended +ch-01-a {2}\(no new worker: its worker was ended; `worker <id>` starts it again when it is wanted\)$/m);
});

test('an ended worker\'s hold, or its goal\'s, is still what ready says of its ticket', () => {
  pair();
  end();
  cli('ticket', 'hold', A, '--for', 'external:later', '--until', new Date(Date.now() + 7 * 24 * H).toISOString().slice(0, 10), '--reason', 'waits for later');
  let r = ready();
  assert.deepEqual([r.held.map((h) => h.id), whyOf(r, A)], [[A], null], 'held');
  cli('ticket', 'release', A);
  ok(old, ['goal', 'hold', G, 'park', '--owner']);
  r = ready();
  assert.match(whyOf(r, A), /^goal /, 'its goal parked');
});

test('a launch that never ran, ended, is offered as a new start', () => {
  world([]);
  ticket(A);
  launched(A, H);
  phase(A, 'starting', H);
  act(`ended worker ${A}: told to stop`, 30 * MIN);
  const r = ready();
  assert.deepEqual([r.active, rowOf(r, A)?.mode, whyOf(r, A), move(A).move], [[], 'build', null, 'start-worker']);
});

const X = 'ch-04-d';
const state = () => { const r = ready(); return [whyOf(r, X), rowOf(r, X)?.mode ?? null, move(X).move]; };
const IN = ['in review', null, 'cant-start'], OWN = [null, 'build', 'start-worker'];
const branch = () => { world([]); ticket(X); g(['checkout', '-q', '--detach', 'refs/remotes/origin/main'], W); commit({ [`${X}/a.txt`]: 'one\n' }, 5 * H); put(X); };

test('a CHANGES final leaves an unstarted ticket to its own move', () => {
  branch();
  final(X, '1', 4 * H, { verdict: 'CHANGES' });
  assert.deepEqual(state(), OWN, 'rejected on the first pass');
  final(X, '2', 3 * H);
  final(X, '3', 2 * H, { verdict: 'CHANGES' });
  assert.deepEqual(state(), OWN, 'approved, then rejected');
});

test('an approved final keeps an unstarted ticket in review', () => {
  branch();
  final(X, '1', 4 * H);
  assert.deepEqual(state(), IN);
});

test('an approved final keeps it in review with main merged in', () => {
  branch();
  final(X, '1', 4 * H);
  main([{ files: { 'other.txt': 'main moved\n' }, ago: 2 * H }]);
  on(X);
  gd(['merge', '-q', '--no-ff', '-m', 'merge main', 'refs/remotes/origin/main'], W, H);
  put(X);
  assert.deepEqual(state(), IN);
});

test('an approved final keeps it in review with a confirm owed', () => {
  branch();
  final(X, '1', 4 * H);
  work(X, { [`${X}/a.txt`]: 'two\n' }, 30 * MIN);
  assert.deepEqual(state(), IN);
});

// a dependency with everything merge asks for, on origin
const mergeable = (id, o = {}) => {
  ticket(id, o);
  g(['checkout', '-q', '--detach', 'refs/remotes/origin/main'], W);
  const dir = `docs/devteam/project/tickets/${id}`;
  commit({ [`${id}/a.txt`]: 'one\n', [`${dir}/spec.md`]: '# spec\n', [`${dir}/plan.md`]: '# plan\n\n## TL;DR\n\n- x\n', [`${dir}/verification.md`]: '| Done-when | Command | Result |\n|---|---|---|\n| s | t | pass |\n' }, 3 * H);
  commit({ [`${dir}/reviews/final-1.md`]: review(`r-${id}`, g(['rev-parse', 'HEAD'], W)) }, 2 * H);
  g(['push', '-q', 'origin', `HEAD:refs/heads/ticket/${id}`], W);
  put(id);
  for (const c of ['approve-spec', 'approve-plan']) cli('act', '--class', c, '--refs', id, '--no-selfcheck', 'a test fixture: no worker draft to check', '--', 'ok');
  write(path.join(old, `docs/devteam/run/pr/ticket/${id}.md`), `# ${id}: work\n\n## One-way doors\n\nNone.\n`);
};
const merged = (id) => cli('merge', id, '--no-gates').split('\n').filter((l) => /^(now |free to build)/.test(l)).sort();
const line = (id, dep) => `now free to build: ${id}, which planned ahead (tell it: send ${id} "${dep} has merged, your last dependency: build once your plan is approved" --kind ruling)`;
const lineFiles = (id, y) => line(id, y).replace('your last dependency', 'which touched files you touch');
const lineFirst = (id, x) => line(id, x).replace(`${x} has merged, your last dependency`, `${x} waits for you on the files you share`);
const lineAfter = (id, dep, y) => `free to build once ${y} merges or lets go of its files (their touches overlap): ${id}, which planned ahead (tell it: send ${id} "${dep} has merged, your last dependency: build once your plan is approved and ${y} has merged or let go of its files" --kind ruling)`;

test('merge names the worker that planned ahead, once its last dependency lands, with the line that tells it to build', (t) => {
  const D = 'ch-05-dep', D2 = 'ch-06-dep';
  world([]);
  mergeable(D);
  mergeable(D2);
  running('ch-10-ahead', 'blocked', H, { depends_on: [D, D2] });
  running('ch-11-early', 'plan', H, { depends_on: [D] });
  running('ch-12-ended', 'blocked', H, { depends_on: [D2] });
  act('ended worker ch-12-ended: told to stop', 30 * MIN);
  running('ch-13-builds', 'build', H, { depends_on: [D2] });
  ticket('ch-14-new', { depends_on: [D2] });
  running('ch-15-again', 'build', 3 * H, { depends_on: [D2] });
  phase('ch-15-again', 'parked', 2 * H);
  phase('ch-15-again', 'blocked', H);
  // began to build early, and was told to go back to its plan
  running('ch-17-back', 'build', H, { depends_on: [D2] });
  phase('ch-17-back', 'plan', 30 * MIN);
  running('ch-19-contract', 'contract', H, { depends_on: [D2] });
  // building, and waiting on an answer
  running('ch-18-asks', 'build', H, { depends_on: [D2] });
  phase('ch-18-asks', 'blocked', 30 * MIN);
  // one whose launch is still setting up (this process stands for it)
  ticket('ch-16-starting', { depends_on: [D2] });
  const mark = path.join(old, 'docs/devteam/run/starting', `ch-16-starting.${process.pid}.json`);
  write(mark, JSON.stringify({ name: 'ch-16-starting', role: 'worker', id: 'ch-16-starting', pid: process.pid, at: new Date().toISOString() }));
  t.after(() => fs.rmSync(mark, { force: true }));
  assert.ok(ready().starting.includes('ch-16-starting'), 'its start is in flight (the control)');
  assert.deepEqual(merged(D), [line('ch-11-early', D)], 'ch-10-ahead still waits on the other');
  assert.deepEqual(merged(D2), [line('ch-10-ahead', D2), line('ch-15-again', D2), line('ch-17-back', D2), 'now ready: ch-14-new (start it: worker ch-14-new)'].sort());
});

test('merge\'s line for a worker that planned ahead waits for those building on its files, and names none replaced or under a parked goal', () => {
  const D = 'ch-07-dep';
  world([]);
  mergeable(D);
  running('ch-20-builds', 'build', H, { touches: ['one/**'] });
  running('ch-21-ahead', 'blocked', H, { depends_on: [D], touches: ['one/x.js'] });
  running('ch-22-first', 'blocked', H, { depends_on: [D], touches: ['two/**'] });
  running('ch-23-second', 'blocked', H, { depends_on: [D], touches: ['two/x.js'] });
  running('ch-26-free', 'plan', H, { touches: ['three/**'] });
  running('ch-27-ahead', 'blocked', H, { depends_on: [D], touches: ['three/x.js'] });
  running('ch-24-plans', 'plan', H, { depends_on: ['ch-20-builds'], touches: ['two/**'] });
  // replaced: no line for it, and no wait on it for its replacement
  running('ch-28-replaced', 'blocked', H, { depends_on: [D], touches: ['four/**'], superseded_by: 'ch-30-replaces' });
  running('ch-30-replaces', 'blocked', H, { depends_on: [D], touches: ['four/x.js'] });
  // replaced, and still building: its files are held until it is parked
  running('ch-31-old', 'build', H, { touches: ['five/**'], superseded_by: 'ch-32-new' });
  running('ch-32-new', 'blocked', H, { depends_on: [D], touches: ['five/x.js'] });
  // a goal of its own each, held so
  for (const [id, mode] of [['ch-25-parked', 'park'], ['ch-29-drained', 'drain']]) {
    const goal = cli('goal', 'add', '--title', id, '--outcome', 'it holds', '--measure', 'the owner says it holds', '--target', '1', '--unit', 'attested', '--direction', 'up', '--source', 'owner', '--question', 'Does it hold?', '--non-goals', 'none', '--preconditions', 'a', '--priority', '2', '--from', origin).split('\n')[0].trim();
    cli('feature', 'add', mode, '--json', JSON.stringify({ title: mode, goals: [goal], stories: [{ id: `${mode.toUpperCase()}-S1`, text: 'it works', release: 'v1.0.0' }] }));
    ok(old, ['goal', 'hold', goal, mode, '--owner']);
    running(id, 'plan', H, { depends_on: [D], feature: mode });
  }
  assert.deepEqual(merged(D), [lineAfter('ch-21-ahead', D, 'ch-20-builds'), line('ch-22-first', D), lineAfter('ch-23-second', D, 'ch-22-first'), lineAfter('ch-27-ahead', D, 'ch-26-free'), line('ch-29-drained', D), line('ch-30-replaces', D), lineAfter('ch-32-new', D, 'ch-31-old')].sort());
});

test('merge of the ticket whose files it waited for tells the worker that planned ahead its wait is over', () => {
  const D = 'ch-08-dep', Y = 'ch-09-holds';
  world([]);
  mergeable(D);
  mergeable(Y, { touches: [`${Y}/**`] });
  launched(Y, 2 * H);
  phase(Y, 'build', 2 * H);
  running('ch-30-ahead', 'blocked', H, { depends_on: [D], touches: [`${Y}/x.js`] });
  running('ch-31-ahead', 'blocked', H, { depends_on: [D], touches: ['two/x.js'] });
  running('ch-32-plans', 'plan', H, { touches: [`${Y}/y.js`] });
  running('ch-34-again', 'blocked', H, { depends_on: [D], touches: [`${Y}/w.js`] });
  assert.deepEqual(merged(D), [lineAfter('ch-30-ahead', D, Y), line('ch-31-ahead', D), lineAfter('ch-34-again', D, Y)].sort());
  phase('ch-34-again', 'parked', -5000);
  phase('ch-34-again', 'plan', -6000);
  ticket('ch-33-later', { depends_on: [D], touches: [`${Y}/z.js`] });
  launched('ch-33-later', -5000);
  phase('ch-33-later', 'plan', -5000);
  assert.deepEqual(merged(Y), [lineFiles('ch-30-ahead', Y), lineFiles('ch-34-again', Y)], 'not ch-31 (other files), nor ch-32 and ch-33, which never planned ahead');
});

test('two workers that planned ahead on the same files never wait on each other, whatever merges next', () => {
  const D0 = 'ch-40-dep', D1 = 'ch-41-dep', M = 'ch-42-chore', FIRST = 'ch-44-first', SECOND = 'ch-43-second';
  world([]);
  ticket(D0);
  g(['fetch', '-q', 'origin'], W);
  main([{ lands: D0, ago: 2 * H }]);
  g(['push', '-q', 'origin', 'refs/remotes/origin/main:refs/heads/main'], W);
  mergeable(D1);
  running(FIRST, 'blocked', 3 * H, { depends_on: [D0], touches: ['one/**', `${M}/y.js`] });
  running(SECOND, 'blocked', H, { depends_on: [D1], touches: ['one/x.js'] });
  assert.deepEqual(merged(D1), [lineAfter(SECOND, D1, FIRST), lineFirst(FIRST, SECOND)].sort(), 'the one freed first goes first');
  mergeable(M, { touches: [`${M}/**`] });
  launched(M, -1000);
  phase(M, 'build', -1000);
  assert.deepEqual(merged(M), [lineFiles(FIRST, M)], 'and is still first after another merge');
});

test('one told to wait for a worker that is itself free to build comes with the line that tells that one to build', () => {
  const D0 = 'ch-50-dep', D1 = 'ch-51-dep', FIRST = 'ch-52-first', EARLY = 'ch-53-early';
  world([]);
  mergeable(D0);
  mergeable(D1);
  running(FIRST, 'blocked', 3 * H, { depends_on: [D0], touches: ['one/**'] });
  running(EARLY, 'build', H, { depends_on: [D1], touches: ['one/x.js'] });
  assert.deepEqual(merged(D0), [lineAfter(FIRST, D0, EARLY)], 'it builds already: the first waits for it');
  phase(EARLY, 'parked', -2000);
  phase(EARLY, 'plan', -4000);
  assert.deepEqual(merged(D1), [lineAfter(EARLY, D1, FIRST), lineFirst(FIRST, EARLY)].sort(), 'back from a park it plans again: it waits, and the first is told to build');
});

test('ending a worker that held no slot leaves a ready ticket\'s wait for a start as it was', () => {
  world([]);
  ticket(B);
  running(A, 'build', 3 * H);
  phase(A, 'parked', 2 * H);
  const since = () => Date.parse(move(B).since);
  const before = since();
  act(`ended worker ${A}: its worktree removed`, MIN);
  assert.equal(since(), before, 'parked: the park freed the slot, not the end');
  world([]);
  ticket(B);
  phase('ch-90-done', 'merging', 2 * H);
  const landed = since();
  act('ended worker ch-90-done: its worktree removed', MIN);
  assert.equal(since(), landed, 'merged: the merge freed the slot, not the end');
  const set = (o) => add(sv, { id: A, type: 'ticket', op: 'set', by: 'supervisor', ...o }, 2 * H);
  for (const [why, o] of [['held: the hold freed it', { held: 'waits' }], ['closed: the close freed it', { done_elsewhere: { commit: g(['rev-parse', 'origin/main~1'], old), repo: 'home' } }]]) {
    world([]);
    ticket(B);
    running(A, 'build', 3 * H);
    set(o);
    const was = since();
    act(`ended worker ${A}: told to stop`, MIN);
    assert.equal(since(), was, `${why}, not the end`);
  }
});

test('a ready ticket\'s wait for a start begins at the newest end that freed a slot, whatever came after it', () => {
  world([]);
  ticket(B);
  const early = 'ch-60-early', late = 'ch-61-late';
  for (const id of [early, late]) running(id, 'build', 3 * H);
  act(`ended worker ${early}: told to stop`, 50 * MIN);
  act(`ended worker ${late}: told to stop`, 40 * MIN);
  // no worker of that name ever ran
  act('ended worker ch-62-never: told to stop', 5 * MIN);
  const since = () => Date.parse(move(B).since);
  const at = since();
  assert.ok(Math.abs(Date.now() - 40 * MIN - at) < 5 * MIN, `the newest that freed one: ${new Date(at).toISOString()}`);
  phase(late, 'done', 10 * MIN);
  assert.equal(since(), at, 'done since: it held a slot when it ended');
  add(sv, { id: late, type: 'ticket', op: 'set', by: 'supervisor', held: 'waits' }, 10 * MIN);
  assert.equal(since(), at, 'held since: it held a slot when it ended');
});

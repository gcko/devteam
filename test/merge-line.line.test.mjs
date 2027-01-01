// The merge line: who waits in it, its place, its stall, and what it costs to ask.
// Its fleet and helpers are in ./lib/merge-line-fixture.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { gitShim, json, write } from './lib/kit.mjs';
import { kitFns } from './lib/kit-code.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { MIN, F, old, ok, g, SUP, sup, gd, G, RUN, sv, W, add, phase, message, ask, tell, on, put, commit, final, main, ticket, world, movesNow, move, metrics, said, statusOf, SEVEN, inLine, H } from './lib/merge-line-fixture.mjs';

test('seven approved, no merge request, a landing an hour ago: all wait to merge, no finding, the goal waits; with 3 h and no landing, one finding and the goal is stalled', () => {
  world(SEVEN);
  let ms = movesNow();
  assert.deepEqual(SEVEN.map((t) => [move(t.id, ms).move, move(t.id, ms).flag, move(t.id, ms).via]), SEVEN.map(() => ['merge-line', 'waiting', null]));
  assert.equal(move('ch-03-c', ms).words, 'Waiting to merge: 3 of 7 approved in merge-line');
  assert.equal(ms.get(`goal:${G}`).flag, 'waiting');
  assert.deepEqual(said(), []);
  assert.match(statusOf('ch-03-c'), /\[awaiting-word, 480m WAITING TO MERGE: 3 of 7, last landing 60 min ago\]/);

  world(SEVEN, 3 * H + 5 * MIN);
  ms = movesNow();
  assert.deepEqual(SEVEN.map((t) => [move(t.id, ms).flag, move(t.id, ms).via]), SEVEN.map((t, i) => ['stalled', i ? 'ticket:ch-01-a' : null]));
  assert.equal(ms.get(`goal:${G}`).flag, 'stalled');
  const m = metrics();
  assert.deepEqual(said(m), ['move-stalled ticket:ch-01-a merge-line:']);
  const f = m.findings.find((x) => x.kind === 'move-stalled');
  assert.equal(f.severity, 'high');
  assert.match(f.detail, /7 approved tickets wait to merge in merge-line and none has landed for 3 h/);
  ok(old, ['ack', 'move-stalled', 'ticket:ch-01-a merge-line:', '--reason', 'main is red', '--next', 'fix main', '--by', new Date(Date.now() + 5 * H).toISOString()], SUP);
  assert.deepEqual(said(), [], 'set aside, and no per-ticket finding comes back');
});

test('a ticket whose PR was just updated (main merged in cleanly, its delta final still pending) stays in line', () => {
  world(SEVEN.slice(0, 2));
  main([{ files: { 'other.txt': 'main moved\n' }, ago: 20 * MIN }]);
  on('ch-01-a');
  gd(['merge', '-q', '--no-ff', '-m', 'merge main', 'refs/remotes/origin/main'], W, 10 * MIN);
  // as gh pr update-branch leaves it: origin's tip moved, the worker's branch not yet
  put('ch-01-a', ['remotes/origin']);
  assert.equal(move('ch-01-a').words, 'Waiting to merge: 1 of 2 approved in merge-line');
  put('ch-01-a');
  phase('ch-01-a', 'final-review', 5 * MIN);
  const ms = movesNow();
  assert.deepEqual([move('ch-01-a', ms).flag, move('ch-01-a', ms).words], ['waiting', 'Waiting to merge: 1 of 2 approved in merge-line']);
  assert.deepEqual(said(), []);
});

test('a conflict fix drops it out of line until its delta final approves; its place stays its first approval\'s', () => {
  world(SEVEN.slice(0, 3));
  main([{ files: { 'ch-01-a/a.txt': 'main\n' }, ago: 20 * MIN }]);
  on('ch-01-a');
  assert.throws(() => gd(['merge', '-q', '--no-ff', '-m', 'merge main', 'refs/remotes/origin/main'], W, 10 * MIN));
  commit({ 'ch-01-a/a.txt': 'both\n' }, 10 * MIN, 'merge main');
  put('ch-01-a');
  let ms = movesNow();
  assert.equal(move('ch-01-a', ms).move, 'give-word');
  assert.equal(move('ch-02-b', ms).words, 'Waiting to merge: 1 of 2 approved in merge-line');
  final('ch-01-a', '2', 5 * MIN);
  assert.equal(move('ch-01-a').words, 'Waiting to merge: 1 of 3 approved in merge-line');
});

test('a detail question on a ticket in line leaves it in line (PR #961 round 24, AS1): it holds nothing up', () => {
  const two = SEVEN.slice(0, 2);
  const X = 'ch-01-a';
  world(two);
  sup(['ask', '--stake', '1', '--urgency', '1', '--detail', '--ticket', X, '--question', 'Should the button read "Save" or "Store"?', '--recommendation', 'Save', '--options', 'Save', 'Store']);
  const ms = movesNow();
  assert.deepEqual(two.map((t) => [move(t.id, ms).move, move(t.id, ms).flag]), [['merge-line', 'waiting'], ['merge-line', 'waiting']], 'both still wait to merge');
  assert.equal(move(X, ms).words, 'Waiting to merge: 1 of 2 approved in merge-line');
  assert.deepEqual(said(), [], 'no give-word owed, no waiting-on-supervisor');
  assert.match(statusOf(X), /WAITING TO MERGE: 1 of 2/);
  assert.doesNotMatch(statusOf(X), /WAITING ON SUPERVISOR/);
  // the control: an ordinary question on its ticket still takes it out
  world(two);
  sup(['ask', '--reasons', 'missing-info', '--question', 'Which colour?', '--recommendation', 'Blue', '--ticket', X]);
  assert.ok(!inLine(X), 'an ordinary question about it holds it');
});

test('a reply of info ("queued") keeps it in line; after a ruling, a new approval or a new request puts it back', () => {
  const X = 'ch-01-a';
  world(SEVEN.slice(0, 2));
  const m = ask(X, 4 * H);
  tell(X, 'info', 3 * H, m);
  assert.equal(move(X).move, 'merge-line');
  tell(X, 'ruling', 2 * H);
  assert.equal(move(X).move, 'give-word');
  ask(X, H);
  assert.equal(move(X).move, 'merge-line', 'a new request');
  tell(X, 'ruling', 50 * MIN);
  assert.equal(move(X).move, 'give-word');
  final(X, '2', 40 * MIN);
  assert.equal(move(X).move, 'merge-line', 'a delta final, no request');
});

test('alone in line: owed 60 min after the last landing or its approval, whichever is later', () => {
  world([SEVEN[0]], 50 * MIN);
  assert.deepEqual([move('ch-01-a').move, move('ch-01-a').flag], ['merge-it', null]);
  assert.deepEqual(said(), []);
  assert.match(statusOf('ch-01-a'), /WAITING ON SUPERVISOR TO MERGE\]/);
  world([SEVEN[0]], 65 * MIN);
  assert.deepEqual(said(), ['move-owed ticket:ch-01-a merge-it:']);
  world([{ id: 'ch-01-a', ago: 50 * MIN, phaseAgo: 5 * H }], 20 * H);
  assert.deepEqual(said(), [], 'approved 50 min ago');
  world([{ id: 'ch-01-a', ago: 65 * MIN }], null);
  final('ch-01-a', '2', 5 * MIN);
  ask('ch-01-a', 2 * MIN);
  assert.deepEqual(said(), ['move-owed ticket:ch-01-a merge-it:'], 'a delta final and a new request restart nothing');
  world([{ id: 'ch-01-a', ago: 3 * H }], 5 * H);
  final('ch-01-a', '2', 2 * H, { verdict: 'CHANGES' });
  final('ch-01-a', '3', 30 * MIN);
  assert.deepEqual(said(), [], 'a CHANGES since: counted from the approval after it');
});

test('24 h after its finals first approved it, it leaves even a moving line and reads as today: no delta final, CHANGES, ruling or request restarts that', () => {
  const X = 'ch-01-a';
  world([{ id: X, ago: 25 * H }, SEVEN[1], SEVEN[2]], 10 * MIN);
  const today = () => { const ms = movesNow(); assert.deepEqual([move(X, ms).move, move(X, ms).flag, move('ch-02-b', ms).words], ['give-word', 'stalled', 'Waiting to merge: 1 of 2 approved in merge-line']); };
  today();
  assert.deepEqual(said(), [`move-stalled ticket:${X} give-word:`, `waiting-on-supervisor ${X}`]);
  assert.match(statusOf(X), /WAITING ON SUPERVISOR\]/);
  final(X, '2', 3 * H);
  today();
  final(X, '3', 2 * H, { verdict: 'CHANGES' });
  final(X, '4', H);
  today();
  tell(X, 'ruling', 30 * MIN);
  ask(X, 20 * MIN);
  assert.equal(move(X).move, 'give-word');
  // the other way: reviews that began over 24 h ago but first approved it, as a whole, 2 h ago
  world([{ id: X, ago: 30 * H, final: false }, SEVEN[1]], 10 * MIN);
  final(X, '1', 29 * H);
  final(X, '1b', 28 * H, { verdict: 'CHANGES' });
  add(sv, { id: X, type: 'ticket', op: 'set', by: 'supervisor', risk: 'high' }, 27 * H);
  final(X, '2b', 2 * H);
  assert.equal(move(X).move, 'merge-line');
  // one track approving while another says CHANGES is no approval: its 24 h start at the whole's
  world([{ id: X, ago: 30 * H, final: false }, SEVEN[1]], 10 * MIN);
  final(X, '1', 29 * H, { verdict: 'CHANGES' });
  final(X, '1b', 28 * H);
  final(X, '2', 2 * H);
  assert.equal(move(X).move, 'merge-line');
});

test('a review record with a future author date counts at its true time: the line still stops at 3 h and the ticket still leaves at 24 h', () => {
  // as an agent's GIT_AUTHOR_DATE, clock skew or a hand edit leaves it: authored two days ahead, committed `ago` back
  const skewed = (id, name, ago) => {
    on(id);
    write(path.join(W, `docs/devteam/project/tickets/${id}/reviews/final-${name}.md`), `# Final\n\n- Reviewer: r-${name}\n\n| ID | Severity | Finding | Disposition |\n|---|---|---|---|\n\nVerdict: APPROVE ${g(['rev-parse', 'HEAD'], W)}\n`);
    g(['add', '-A'], W);
    execFileSync('git', ['commit', '-qm', `${id}: final ${name}`], { cwd: W, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: new Date(Date.now() + 48 * H).toISOString(), GIT_COMMITTER_DATE: new Date(Date.now() - ago).toISOString() } });
    put(id);
  };
  world([{ ...SEVEN[0], final: false }, { ...SEVEN[1], final: false }], 5 * H);
  skewed('ch-01-a', '1', 4 * H);
  skewed('ch-02-b', '1', 4 * H);
  const ms = movesNow();
  assert.deepEqual([move('ch-01-a', ms).flag, move('ch-02-b', ms).via], ['stalled', 'ticket:ch-01-a']);
  assert.deepEqual(said(), ['move-stalled ticket:ch-01-a merge-line:']);
  const X = 'ch-01-a';
  world([{ id: X, ago: 25 * H, final: false }, { ...SEVEN[1], final: false }], 10 * MIN);
  skewed(X, '1', 25 * H);
  skewed('ch-02-b', '1', 2 * H);
  assert.deepEqual([move(X).move, move('ch-02-b').move], ['give-word', 'merge-it']);
});

test('silent in final-review with its window gone: in line, no stale-worker; wait doesn\'t say its request again', () => {
  world([{ ...SEVEN[0], phase: 'final-review' }, SEVEN[1]]);
  assert.deepEqual(said(), [], 'silent for hours with no request: no stale-worker');
  const m = ask('ch-01-a', 2 * H);
  const b = ask('ch-08-x', 2 * H, 'blocked');
  const got = metrics();
  assert.deepEqual(said(got), [`unanswered-message ${b}`]);
  assert.deepEqual(got.messages.in_merge_line, [m]);
  assert.match(statusOf('ch-01-a'), /\[final-review, 120m WAITING TO MERGE: 1 of 2/);
  const r = spawnSync(process.execPath, [path.join(old, 'docs/devteam/scripts/devteam.mjs'), 'wait', '--minutes', '0.05'], { cwd: old, env: { ...F.env(SUP), DEVTEAM_TEST_WAIT_CYCLE_MS: '1000' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`still owed: ${b}`));
  assert.ok(!r.stdout.includes(`still owed: ${m}`), r.stdout);
});

test('a cached merge line stalls 3 h after its clock, so the watchdog still wakes a supervisor that stopped', () => {
  const { moveFlag } = kitFns(path.join(old, 'docs/devteam'), ['moveFlag'], { Date }, ['MERGE_LINE_STOPPED_MS']);
  world(SEVEN, 2 * H);
  metrics();
  const m = json(cliRead(fs.readFileSync, fs, path.join(RUN, 'cache/next-moves.json'), 'utf8')).moves.find((x) => x.subject === `goal:${G}`);
  assert.deepEqual([m.move, moveFlag(m).flag], ['merge-line', 'waiting']);
  assert.equal(moveFlag({ ...m, since: new Date(Date.parse(m.since) - 65 * MIN).toISOString() }).flag, 'stalled');
});

test('once its answers are kept, a line of seven costs metrics and status no git call', () => {
  world(SEVEN);
  const spy = gitShim(F);
  const count = (cmd) => { spy.reset(); ok(old, [cmd], { ...SUP, ...spy.env }); return spy.calls().split('\n').filter(Boolean).sort(); };
  for (const cmd of ['metrics', 'status']) { ok(old, [cmd], SUP); }
  const warm = { metrics: count('metrics'), status: count('status') };
  assert.ok(warm.metrics.length > 0, 'the spy sees git');
  assert.ok(inLine('ch-07-g'));
  for (const t of SEVEN) phase(t.id, 'verify', MIN);
  for (const cmd of ['metrics', 'status']) assert.deepEqual(warm[cmd], count(cmd), `${cmd}: the same calls as with no line`);
});

// A worker that sent its merge-request and then logged merging or blocked (worker.md lets it log either
// while it waits) is in line as one in awaiting-word is: the ticket behind one mid-merge reads its place,
// not WAITING ON SUPERVISOR, and one queued under a merge hold reads the hold.
test('one ahead mid-merge (merge-request, then phase merging) keeps the ticket behind it in line: WAITING TO MERGE, 2 of 2', () => {
  world(SEVEN.slice(0, 2));
  ask('ch-01-a', 30 * MIN);
  phase('ch-01-a', 'merging', 29 * MIN);
  const line = statusOf('ch-02-b');
  assert.match(line, /WAITING TO MERGE: 2 of 2, last landing 60 min ago\]/);
  assert.doesNotMatch(line, /WAITING ON SUPERVISOR/);
  const row = json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-02-b');
  assert.deepEqual(row.merge_line, { repo: row.merge_line.repo, n: 2, of: 2, stopped: false, owed: false, fixed: false, confirming: false });
  // its request ruled on (what's missing): out of line again until it asks anew
  tell('ch-01-a', 'ruling', 20 * MIN);
  assert.match(statusOf('ch-02-b'), /\[awaiting-word, \d+m WAITING ON SUPERVISOR TO MERGE\]/);
});

test('queued under a merge hold (merge-request, then phase blocked) reads the hold, not WAITING ON SUPERVISOR, and raises no blocked finding', () => {
  world(SEVEN.slice(0, 3));
  const X = 'ch-03-c';
  ask(X, 2 * H);
  phase(X, 'blocked', 119 * MIN);
  sup(['merge', 'hold', 'home', '--reason', 'kit release freeze', '--until', '6h']);
  const line = statusOf(X);
  assert.match(line, /\[blocked, \d+m WAITING TO MERGE: 3 of 3, last landing 60 min ago, HELD: kit release freeze \(until .*Z\)\]/);
  assert.doesNotMatch(line, /WAITING ON SUPERVISOR/);
  const row = json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === X);
  assert.equal(row.merge_line.n, 3);
  assert.equal(row.merge_line.hold.reason, 'kit release freeze');
  const m = metrics();
  assert.deepEqual(m.findings.filter((f) => f.subject === X && ['blocked', 'blocked-without-question', 'stale-worker', 'waiting-on-supervisor'].includes(f.kind)), []);
  assert.equal(move(X).move, 'merge-held');
});

test('alone at the front with nothing merging and no hold, a blocked ticket whose merge-request stands still reads WAITING ON SUPERVISOR TO MERGE; blocked with no request reads WAITING ON SUPERVISOR', () => {
  world([SEVEN[0]]);
  ask('ch-01-a', 2 * H);
  phase('ch-01-a', 'blocked', 119 * MIN);
  assert.match(statusOf('ch-01-a'), /\[blocked, \d+m WAITING ON SUPERVISOR TO MERGE\]/);
  assert.equal(json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-01-a').merge_line.owed, true);
  world([SEVEN[0]]);
  phase('ch-01-a', 'blocked', 119 * MIN);
  assert.match(statusOf('ch-01-a'), /\[blocked, \d+m WAITING ON SUPERVISOR\]/);
  assert.equal(json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-01-a').merge_line, undefined);
});

test('a merging ticket in line takes the line\'s move: under a hold merge-held, two merging both wait their turn (neither owed merge-it)', () => {
  world(SEVEN.slice(0, 2));
  for (const id of ['ch-01-a', 'ch-02-b']) { ask(id, 30 * MIN); phase(id, 'merging', 29 * MIN); }
  let ms = movesNow();
  assert.deepEqual(['ch-01-a', 'ch-02-b'].map((id) => [move(id, ms).move, move(id, ms).flag]), [['merge-line', 'waiting'], ['merge-line', 'waiting']]);
  assert.equal(move('ch-01-a', ms).words, 'Waiting to merge: 1 of 2 approved in merge-line');
  assert.deepEqual(said(), []);
  assert.match(statusOf('ch-01-a'), /\[merging, \d+m WAITING TO MERGE: 1 of 2/);
  sup(['merge', 'hold', 'home', '--reason', 'kit release freeze', '--until', '6h']);
  ms = movesNow();
  assert.deepEqual(['ch-01-a', 'ch-02-b'].map((id) => [move(id, ms).move, move(id, ms).flag]), [['merge-held', 'waiting'], ['merge-held', 'waiting']]);
  assert.deepEqual(said(), []);
  assert.match(statusOf('ch-02-b'), /WAITING TO MERGE: 2 of 2, .*HELD: kit release freeze/);
  // its request ruled on: out of line, merging is the supervisor's merge-it again (T4)
  world([SEVEN[0]]);
  phase('ch-01-a', 'merging', 29 * MIN);
  assert.equal(move('ch-01-a').move, 'merge-it');
  assert.equal(json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-01-a').merge_line, undefined);
});

test('blocked with a merge-request but a dependency not landed stays out of line; a request older than its approving finals does not count', () => {
  world([{ ...SEVEN[0], ticket: { depends_on: ['ch-40-dep'] } }, SEVEN[1]]);
  ticket('ch-40-dep');
  ask('ch-01-a', 30 * MIN);
  phase('ch-01-a', 'blocked', 29 * MIN);
  assert.notEqual(move('ch-01-a').move, 'merge-line');
  assert.doesNotMatch(statusOf('ch-01-a'), /WAITING TO MERGE/);
  assert.equal(json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-01-a').merge_line, undefined);
  assert.match(statusOf('ch-02-b'), /WAITING ON SUPERVISOR TO MERGE/, 'alone in line without it');
  // a request, then CHANGES, a fix and a new APPROVE: the old request is void
  world([{ ...SEVEN[0], final: false }]);
  final('ch-01-a', '1', 4 * H, { verdict: 'CHANGES' });
  ask('ch-01-a', 3 * H);
  final('ch-01-a', '2', 2 * H);
  phase('ch-01-a', 'blocked', H);
  assert.equal(json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-01-a').merge_line, undefined);
  ask('ch-01-a', 30 * MIN);
  assert.equal(json(ok(old, ['status', '--json'], SUP)).tickets.find((r) => r.id === 'ch-01-a').merge_line.n, 1);
});

// A merge-request sent before its dependencies merged is a chain wait, not a turn: it neither heads the
// line nor runs its stall clock, status reads it as waiting on them, and nothing calls it stuck.
test('approved and asking to merge before its dependency merged: out of line, WAITING ON <dep> TO MERGE, the line not STALLED, no supervisor finding', () => {
  const W0 = { ...SEVEN[0], ticket: { depends_on: ['ch-40-dep'] } };
  world([W0, SEVEN[1]], 5 * H);
  ticket('ch-40-dep');
  const req = ask('ch-01-a', 2 * H);
  let ms = movesNow();
  assert.ok(!['merge-line', 'merge-it', 'give-word', 'answer-message'].includes(move('ch-01-a', ms).move), JSON.stringify(move('ch-01-a', ms)));
  assert.equal(move('ch-01-a', ms).ref?.id, 'ch-40-dep', 'its move is its chain\'s');
  assert.notEqual(move('ch-02-b', ms).flag, 'stalled', 'the one that could land is not behind a stopped line');
  assert.match(statusOf('ch-01-a'), /\[awaiting-word, \d+m WAITING ON ch-40-dep TO MERGE\]/);
  assert.doesNotMatch(statusOf('ch-02-b'), /STALLED|of 2/, 'alone among those that could land');
  assert.match(statusOf('ch-02-b'), /WAITING ON SUPERVISOR TO MERGE\]/);
  const kinds = (m) => m.findings.filter((x) => x.subject.includes('ch-01-a') || x.subject === req || /merge-line/.test(x.subject)).map((x) => `${x.kind} ${x.subject}`);
  assert.deepEqual(kinds(metrics()), [], 'no waiting-on-supervisor, unanswered-message, or merge-line stall on it');
  // the control: the same with its dependency landed heads a line of two, stopped 5 h after the landing
  main([{ lands: 'ch-40-dep', ago: 6 * H }]);
  assert.match(statusOf('ch-01-a'), /WAITING TO MERGE: 1 of 2, last landing 5 h ago, STALLED\]/);
  // blocked with only its early request standing: the same chain wait
  world([W0, SEVEN[1]], 5 * H);
  ticket('ch-40-dep');
  const r = ask('ch-01-a', 30 * MIN);
  phase('ch-01-a', 'blocked', 15 * MIN);
  ms = movesNow();
  assert.ok(!['merge-line', 'merge-it', 'answer-message'].includes(move('ch-01-a', ms).move), JSON.stringify(move('ch-01-a', ms)));
  assert.doesNotMatch(statusOf('ch-02-b'), /STALLED/);
  assert.deepEqual(metrics().findings.filter((x) => x.subject.includes('ch-01-a') || x.subject === r).map((x) => `${x.kind} ${x.subject}`), [], 'no blocked or unanswered-message on it');
  // a blocked note naming the dependency is free text (a real question, often): the supervisor's to answer
  message('ch-01-a', { kind: 'blocked', text: 'ch-40-dep is not merged: should I stub it?' }, 10 * MIN);
  phase('ch-01-a', 'blocked', 5 * MIN);
  assert.equal(move('ch-01-a').move, 'answer-message');
});

test('merging behind an unmerged dependency is a dependency wait (merge refuses it); final review idle after its request waits on it however silent, and works again with a new line', () => {
  const W0 = { ...SEVEN[0], ticket: { depends_on: ['ch-40-dep'] } };
  for (const req of [false, true]) {
    world([W0, SEVEN[1]]);
    ticket('ch-40-dep');
    if (req) ask('ch-01-a', 30 * MIN);
    phase('ch-01-a', 'merging', 20 * MIN);
    const m = move('ch-01-a');
    assert.deepEqual([m.move !== 'merge-it', m.ref?.id], [true, 'ch-40-dep'], `merging, request ${req}: ${JSON.stringify(m)}`);
  }
  // finals approved, its request sent, then idle on the dependency (worker.md): silent past stale with its
  // window and agent live is no stall
  world([{ ...W0, phase: 'final-review' }, SEVEN[1]]);
  ticket('ch-40-dep');
  const req = ask('ch-01-a', 2 * H);
  let ms = movesNow();
  assert.equal(move('ch-01-a', ms).ref?.id, 'ch-40-dep', JSON.stringify(move('ch-01-a', ms)));
  assert.match(statusOf('ch-01-a'), /\[final-review, 120m WAITING ON ch-40-dep TO MERGE\]/);
  let k = said().filter((x) => x.includes('ch-01-a') || x.includes(req));
  assert.deepEqual(k, [], 'no stale-worker, unanswered-message or move finding');
  // a real line since its request: it is working again, so its own moves and findings stand
  message('ch-01-a', { kind: 'info', text: 'found a bug, fixing it' }, 30 * MIN);
  ms = movesNow();
  assert.equal(move('ch-01-a', ms).move, 'answer-message', JSON.stringify(move('ch-01-a', ms)));
  assert.doesNotMatch(statusOf('ch-01-a'), /TO MERGE/);
  k = said();
  assert.ok(k.includes(`unanswered-message ${req}`), k.join('; '));
  // a new merge-request after that line: lines count from the newest request, so it waits on its dependency again
  ask('ch-01-a', 20 * MIN);
  assert.equal(move('ch-01-a').ref?.id, 'ch-40-dep', JSON.stringify(move('ch-01-a')));
});

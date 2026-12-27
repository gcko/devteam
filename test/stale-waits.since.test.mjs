// kit-1703: since when a stale-path, a wide-claim or a stale-edge has been so (wait-class@1): the landing or the line
// that did it, whatever was read before. Its other half is stale-waits.test.mjs. Nothing here starts a session.
// Run: env -u TMUX node --test --test-concurrency=1 test/stale-waits.since.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { line } from './lib/kit.mjs';
import { fn, many } from './lib/moving-repo.mjs';
import { compared, finish, letters, one, project, sec, settled, sinceFile } from './lib/stale-waits.mjs';

after(finish);

test('S13: one read compares with a bounded number of commits; what it has not found yet is never dated before its landing, the next reads finish it, and a later landing costs a look or two', async () => {
  const Z = project('stale-waits-many');
  const n = 12, name = (i) => `web/f${i}.mjs`, broke = (i) => sec(Z.M.iso(5 + i / 10));
  Z.M.commit(0, Object.fromEntries(Array.from({ length: n + 1 }, (_, i) => [name(i), fn(`go${i}`) + fn(`stay${i}`)])));
  for (let i = 0; i <= n; i++) Z.ticket(1, `w-${60 + i}-t`, 'one', [`${name(i)}#go${i}`]);
  // three landings on each file, one after another, the second of them taking the part away: no two files share a look
  for (let i = 0; i < n; i++) {
    Z.M.commit(5 + i / 10 - 0.01, { [name(i)]: `${fn(`go${i}`)}${fn(`stay${i}`)}// 1\n` });
    Z.M.commit(5 + i / 10, { [name(i)]: fn(`stay${i}`) });
    Z.M.commit(5 + i / 10 + 0.01, { [name(i)]: `${fn(`stay${i}`)}// 3\n` });
  }
  const s = Z.M.shim();
  const read = async () => { const W = await Z.waits({ env: s.env }); return { cost: compared(s), since: Array.from({ length: n }, (_, i) => one(W, `w-${60 + i}-t`, `w-${60 + i}-t`).since) }; };
  const want = Array.from({ length: n }, (_, i) => broke(i));
  let r = await read();
  assert.ok(r.cost <= 17, `${r.cost} comparisons: main now, and at most 16 before it`);
  assert.notDeepEqual(r.since, want, 'more than one read can find');
  for (let k = 0; k < 9 && r.cost > 0; k++) {
    r.since.forEach((x, i) => assert.ok(x >= want[i], `${name(i)}: ${x} is not before ${want[i]}`));
    r = await read();
    assert.ok(r.cost <= 16, `${r.cost} comparisons`);
  }
  assert.deepEqual([r.cost, r.since], [0, want]);
  // the last file is touched twelve times, read, and then broken
  for (let i = 0; i < 12; i++) Z.M.commit(9 + i / 100, { [name(n)]: `${fn(`go${n}`)}${fn(`stay${n}`)}// ${i}\n` });
  await read();
  Z.M.commit(10, { [name(n)]: fn(`stay${n}`) });
  const W = await Z.waits({ env: s.env });
  assert.equal(one(W, `w-${60 + n}-t`, `w-${60 + n}-t`).since, sec(Z.M.iso(10)));
  assert.ok(compared(s) <= 2, 'the search starts from the last main it was read at');
});

test('S16: since is never before the change that did it: a landing off its path, a second break, a line that came late, a part nobody adds any more', async () => {
  const Y = project('stale-waits-since'), M = Y.M, day = (d) => sec(M.iso(d));
  const ls = (a, b, w) => Array.from({ length: b - a }, (_, i) => `${w} number ${a + i} says something of its own\n`).join('');
  const since = async (id) => (await Y.waits()).get(id).waits.find((w) => w.kind === 'stale-path')?.since;
  M.commit(0, { 'web/a.txt': ls(0, 20, 'old'), 'web/big.mjs': many(letters), 'web/f.mjs': fn('go') + fn('stay'), 'web/n.mjs': fn('n') });
  Y.ticket(1, 'w-01-lines', 'one', ['web/a.txt']);
  Y.ticket(1, 'w-02-twice', 'one', ['web/big.mjs']);
  Y.ticket(1, 'w-03-adds', 'one', ['web/n.mjs#+soon']);
  Y.ticket(1, 'w-04-adds', 'one', ['web/n.mjs#+late']);
  Y.ticket(1, 'w-05-drops', 'one', ['web/n.mjs#soon'], { depends_on: ['w-03-adds', 'w-04-adds'] });
  Y.ticket(1, 'w-06-left', 'one', ['web/n.mjs#late'], { depends_on: ['w-04-adds'] });
  Y.ticket(1, 'w-07-adds', 'one', ['web/n.mjs#+third']);
  Y.ticket(1, 'w-08-left', 'one', ['web/n.mjs#third'], { depends_on: ['w-07-adds'] });
  const split = { 'web/big.mjs': "export * from './x1.mjs';\n", 'web/x1.mjs': many(letters) };
  M.commit(3, { 'web/a.txt': ls(0, 6, 'old') + ls(0, 14, 'new'), ...split });
  assert.equal(await since('w-02-twice'), day(3));
  M.commit(5, { 'web/big.mjs': many(letters), 'web/x1.mjs': null });
  assert.equal(await since('w-02-twice'), undefined, 'put back, it fits');
  M.commit(6, { 'web/f.mjs': fn('stay') });
  M.commit(7, { 'web/z.mjs': fn('z') });
  await Y.waits();
  M.commit(8, { 'web/b.txt': ls(6, 20, 'old') });
  M.commit(9, split);
  // a plan written on day 3 lands on day 10
  M.commit(10, { 'docs/devteam/project/log/plan-f-one.jsonl': line({ type: 'ticket', op: 'new', id: 'w-09-late', at: M.iso(3), by: 'plan-f-one', title: 'late', feature: 'f-one', component: 'web', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['web/f.mjs#go'], done_when: ['it is done'] }) });
  assert.equal(await since('w-01-lines'), day(8), 'another file took its lines; its own path was last touched on day 3');
  assert.equal(await since('w-02-twice'), day(9), 'not the split of day 3');
  assert.equal(await since('w-09-late'), day(6), 'main had been read before its line was there');
  assert.equal(await since('w-05-drops'), undefined, 'a dependency still adds it');
  const at = Y.set(12, 'w-05-drops', { depends_on: ['w-04-adds'] });
  assert.equal(await since('w-05-drops'), at, 'the line that dropped the dependency');
  const gone = Y.set(13, 'w-04-adds', { touches: ['web/n.mjs#n'] });
  assert.equal(await since('w-06-left'), gone, 'the line that stopped its dependency adding it');
  assert.equal(await since('w-05-drops'), at, 'another part\'s end moves nothing');
  const over = Y.set(14, 'w-07-adds', { superseded_by: 'w-01-lines' });
  assert.equal(await since('w-08-left'), over, 'the line that superseded it');
});

test('S17: an edge between two repos is never judged by its files', async () => {
  const Y = project('stale-waits-repos', { link: true });
  Y.M.commit(0, { 'src/a.mjs': fn('a'), 'src/b.mjs': fn('b') });
  Y.ticket(1, 'w-01-home', 'two', ['src/a.mjs'], { component: 'web' });
  Y.ticket(2, 'w-02-link', 'one', ['src/a.mjs'], { depends_on: ['w-01-home'] });
  Y.ticket(2, 'w-03-link', 'one', ['src/a.mjs'], { depends_on: ['w-01-home'] });
  Y.set(4, 'w-03-link', { touches: ['src/b.mjs'] });
  Y.ticket(1, 'w-05-home', 'two', ['src/a.mjs#+x'], { component: 'web' });
  const own = Y.ticket(2, 'w-04-link', 'one', ['src/a.mjs#x'], { depends_on: ['w-05-home'] });
  Y.set(6, 'w-05-home', { touches: ['src/a.mjs#+y'] });
  const W = await Y.waits();
  assert.equal(one(W, 'w-04-link', 'w-04-link').since, own, 'home\'s file is another file: nothing was to add this part');
  assert.deepEqual(['w-02-link', 'w-03-link'].map((id) => one(W, id, 'w-01-home').kind), ['dependency', 'dependency']);
});

test('S18: an entry that fits again is forgotten, though it was the repo\'s only one: its next break is a new one', async () => {
  const Y = project('stale-waits-again'), M = Y.M;
  const split = { 'web/big.mjs': "export * from './x1.mjs';\n", 'web/x1.mjs': many(letters) };
  M.commit(0, { 'web/big.mjs': many(letters) });
  Y.ticket(1, 'w-01-t', 'one', ['web/big.mjs']);
  const since = async () => (await Y.waits()).get('w-01-t').waits.map((w) => w.since);
  M.commit(3, split);
  assert.deepEqual(await since(), [sec(M.iso(3))]);
  M.commit(5, { 'web/big.mjs': many(letters), 'web/x1.mjs': null });
  assert.deepEqual(await since(), []);
  M.commit(9, split);
  assert.deepEqual(await since(), [sec(M.iso(9))]);
});

test('S19: a part is to come while a dependency still to land, however deep, adds it or makes its file; the line that ended that is its since, and a line that ended nothing moves none', async () => {
  const Y = project('stale-waits-coming'), M = Y.M, day = (d) => sec(M.iso(d));
  M.commit(0, { 'web/n.mjs': fn('n'), 'web/g.mjs': fn('g'), 'web/old.mjs': fn('old') });
  Y.ticket(1, 'w-86-holds', 'one', ['web/old.mjs']); // a file that was there: nobody was to make it
  Y.ticket(1, 'w-86-t', 'one', ['web/old.mjs#old'], { depends_on: ['w-86-holds'] });
  for (const k of ['1', '2', '3', '5', '6']) { Y.ticket(1, `w-7${k}-makes`, 'one', [`web/new${k}.mjs`]); Y.ticket(1, `w-7${k}-t`, 'one', [`web/new${k}.mjs#soon`], { depends_on: [`w-7${k}-makes`] }); }
  Y.ticket(1, 'w-74-adds', 'one', ['web/n.mjs#+mid']);
  Y.ticket(1, 'w-74-mid', 'one', ['web/x.mjs'], { depends_on: ['w-74-adds'] });
  Y.ticket(1, 'w-74-t', 'one', ['web/n.mjs#mid'], { depends_on: ['w-74-mid'] });
  Y.ticket(1, 'w-79-names', 'one', ['web/n.mjs#plain']);
  const plain = Y.ticket(1, 'w-79-t', 'one', ['web/n.mjs#plain'], { depends_on: ['w-79-names'] }); // to name a part is not to add it
  Y.ticket(1, 'w-77-adds', 'one', ['web/n.mjs#+here']);
  Y.ticket(1, 'w-77-t', 'one', ['web/n.mjs#here'], { depends_on: ['w-77-adds'] });
  Y.ticket(1, 'w-81-x', 'one', ['web/n.mjs#+x']);
  Y.ticket(1, 'w-82-x', 'one', ['web/n.mjs#+x'], { depends_on: ['w-81-x'] });
  Y.ticket(1, 'w-83-x', 'one', ['web/n.mjs#+x'], { depends_on: ['w-81-x', 'w-82-x'] });
  Y.ticket(1, 'w-85-y', 'one', ['web/g.mjs#+y']);
  Y.ticket(1, 'w-84-y', 'one', ['web/g.mjs#y'], { depends_on: ['w-85-y'] });
  M.land(4, 'w-81-x', { 'web/n.mjs': fn('n') + fn('x') });
  M.land(5, 'w-85-y', { 'web/g.mjs': fn('g') + fn('y') });
  M.commit(6, { 'web/new5.mjs': fn('other'), 'web/new6.mjs': fn('other') }); // made without the part
  M.commit(8, { 'web/g.mjs': fn('g'), 'web/old.mjs': null, 'web/new6.mjs': null });
  Y.ticket(8.5, 'w-78-t', 'one', ['web/old.mjs#old'], { depends_on: ['w-86-holds'] }); // judged right though main has lost it: it is to be made again
  M.judge(9, 'w-78-t', 'entry:web/old.mjs#old', M.F.g(['rev-parse', 'HEAD'], M.root));
  const other = M.commit(11, { 'web/e.mjs': fn('e') }); // the main read last before the lines of day 12
  const kept = { 'w-79-t': plain, 'w-75-t': day(6), 'w-76-t': day(6), 'w-83-x': day(4), 'w-84-y': day(8), 'w-86-t': day(8) };
  const mine = ['w-71-t', 'w-72-t', 'w-73-t', 'w-74-t', 'w-77-t', 'w-78-t'], since = (W) => Object.fromEntries([...mine, ...Object.keys(kept)].map((id) => [id, W.get(id).waits.find((w) => w.kind === 'stale-path')?.since]));
  assert.deepEqual(since(await settled(Y)), { ...Object.fromEntries(mine.map((id) => [id, undefined])), ...kept });
  const want = {
    'w-71-t': Y.set(12, 'w-71-t', { depends_on: [] }), 'w-72-t': Y.set(12, 'w-72-makes', { superseded_by: 'w-74-adds' }),
    'w-73-t': Y.set(12, 'w-73-makes', { touches: ['web/n.mjs#n'] }), 'w-74-t': Y.set(12, 'w-74-mid', { depends_on: [] }),
    'w-78-t': Y.set(12, 'w-78-t', { depends_on: [] }),
    'w-77-t': Y.set(12, 'w-77-adds', { done_elsewhere: { commit: other, repo: 'home', why: 'done there', landed_at: M.iso(11) } }), ...kept,
  };
  Y.set(12, 'w-82-x', { touches: ['web/n.mjs#x'] }); // what the kit writes for an added entry
  Y.set(12, 'w-84-y', { depends_on: [] }); // it had landed
  for (const id of ['w-75-t', 'w-76-t', 'w-79-t', 'w-86-t']) Y.set(12, id, { depends_on: [] });
  M.commit(13, { 'web/new1.mjs': fn('other'), 'web/new2.mjs': fn('other'), 'web/z.mjs': fn('z') }); // made too late to matter
  assert.deepEqual(since(await settled(Y)), want, 'from the main read last');
  fs.rmSync(sinceFile(M));
  assert.deepEqual(since(await settled(Y)), want, 'with nothing kept');
});

test('rules: whose goal, whose edge, which line and which judgement count, and a claim held before the build', async () => {
  const Y = project('stale-waits-rules'), M = Y.M, day = (d) => sec(M.iso(d));
  M.put(0, { type: 'feature', op: 'new', id: 'f-mix', title: 'Feature mix', goals: [Y.goalId(1), Y.goalId(2)], stories: [] });
  M.commit(0, { 'web/a.mjs': fn('a'), 'web/s.mjs': fn('s'), 'web/j.mjs': fn('j'), 'web/u.mjs': fn('twin') + fn('stay') + fn('more'), 'web/o.mjs': fn('o') });
  M.commit(0.5, { 'web/a.mjs': null });
  // goal one was never held; two ran again on day 8; three is parked, after it ran again on day 6
  const made = Y.ticket(1, 'w-01-mix', 'mix', ['web/a.mjs']);
  Y.ticket(1, 'w-02-both', 'both', ['web/a.mjs']);
  const goal = (d, n, mode) => Y.owner(d, { type: 'goal', id: Y.goalId(n), hold: mode === 'run' ? { mode } : { mode, reason: 'later' } });
  goal(5, 3, 'park'); goal(6, 3, 'run'); goal(7, 3, 'park'); goal(7, 2, 'park');
  const ran = goal(8, 2, 'run');
  // a planner's edge from one feature to another
  Y.ticket(1, 'w-10-dep', 'late', ['web/s.mjs']);
  Y.planned(2, 'w-10-t', 'one', ['web/s.mjs', 'web/o.mjs'], { depends_on: ['w-10-dep'] });
  Y.set(4, 'w-10-t', { touches: ['web/o.mjs'] });
  // an entry taken out and put back; one judged right, then taken out and put back
  Y.ticket(1, 'w-20-t', 'one', ['web/a.mjs', 'web/o.mjs']);
  Y.set(2, 'w-20-t', { touches: ['web/o.mjs'] });
  const back = Y.set(3, 'w-20-t', { touches: ['web/a.mjs', 'web/o.mjs'] });
  Y.ticket(1, 'w-30-t', 'one', ['web/j.mjs', 'web/o.mjs']);
  M.judge(1.5, 'w-30-t', 'entry:web/j.mjs', M.F.g(['rev-parse', 'HEAD'], M.root));
  M.commit(2, { 'web/j.mjs': null });
  Y.set(4, 'w-30-t', { touches: ['web/o.mjs'] });
  const again = Y.set(5, 'w-30-t', { touches: ['web/j.mjs', 'web/o.mjs'] });
  // a dependency that holds its claim and isn't building yet; its part is in two files now
  Y.ticket(1, 'w-50-dep', 'one', ['web/o.mjs']);
  Y.ticket(1, 'w-40-dep', 'late', ['web/u.mjs#twin'], { depends_on: ['w-50-dep'] });
  Y.phases(2, 'w-40-dep', 'starting', 'spec', 'plan');
  M.put(2.5, { type: 'claim', op: 'new', id: `c-${M.iso(2.5).slice(0, 10).replace(/-/g, '')}-000000001-supervisor`, event: 'new', ticket: 'w-40-dep', repo: 'home', parts: ['web/u.mjs#twin'] });
  Y.ticket(2, 'w-40-t', 'one', ['web/u.mjs#twin'], { depends_on: ['w-40-dep'] });
  M.commit(6, { 'web/u.mjs': fn('stay'), 'web/u1.mjs': fn('twin'), 'web/u2.mjs': fn('twin') });
  Y.set(9, 'w-40-t', { touches: ['web/u1.mjs#twin'] });
  const W = await settled(Y), since = (id) => one(W, id, id).since;
  assert.equal(since('w-01-mix'), made, 'a goal that was never held moves nothing');
  assert.equal(since('w-02-both'), ran, 'only the goal that runs');
  const across = one(W, 'w-10-t', 'w-10-dep');
  assert.deepEqual([across.kind, across.planned], ['stale-edge', undefined]);
  assert.equal(since('w-20-t'), back, 'the line of its present run');
  assert.equal(since('w-30-t'), again, 'a judgement of its earlier run says nothing of this one');
  assert.equal(one(W, 'w-40-t', 'w-40-dep').kind, 'order-edge');
});

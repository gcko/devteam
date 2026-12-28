// kit-1703: since when a stale-path, a wide-claim or a stale-edge has been so (wait-class@1): the landing or the line
// that did it, whatever was read before. Its other half is stale-waits.test.mjs. Nothing here starts a session.
// Run: env -u TMUX node --test --test-concurrency=1 test/stale-waits.since.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { line } from './lib/kit.mjs';
import { fn, many } from './lib/moving-repo.mjs';
import { compared, finish, letters, one, project, sec, settled, short, sinceFile } from './lib/stale-waits.mjs';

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
  M.commit(0, { 'web/a.mjs': fn('a'), 'web/s.mjs': fn('s'), 'web/j.mjs': fn('j'), 'web/u.mjs': fn('twin') + fn('stay') + fn('more'), 'web/o.mjs': fn('o'), ...Object.fromEntries(['d1', 'd2'].flatMap((d) => ['a', 'b'].map((x) => [`web/${d}/${x}.mjs`, fn(d + x)]))) });
  M.commit(0.5, { 'web/a.mjs': null });
  // goal one was never held; two ran again on day 8; three is parked, after it ran again on day 6
  const made = Y.ticket(1, 'w-01-mix', 'mix', ['web/a.mjs']);
  Y.ticket(1, 'w-02-both', 'both', ['web/a.mjs']);
  M.put(0, { type: 'goal', op: 'new', id: Y.goalId(4), title: 'Goal met', priority: 4, outcome: 'it ships', horizon: '2027-12-31' });
  M.put(0, { type: 'feature', op: 'new', id: 'f-met', title: 'Feature met', goals: [Y.goalId(2), Y.goalId(4)], stories: [] });
  Y.ticket(1, 'w-03-met', 'met', ['web/a.mjs']);
  Y.owner(4, { type: 'goal', id: Y.goalId(4), status: 'met', evidence: 'it shipped' });
  // whole folders in the way: of goal two, which ran again on day 8, and of goal one, never held
  Y.ticket(1, 'w-60-dir', 'one', ['web/d1']);
  Y.phases(2, 'w-60-dir', 'starting', 'spec', 'plan', 'build');
  Y.ticket(3, 'w-61-edge', 'two', ['web/d1/a.mjs'], { depends_on: ['w-60-dir'] });
  Y.ticket(3, 'w-62-claim', 'two', ['web/d1/a.mjs']);
  Y.ticket(1, 'w-65-two', 'late', ['web/o.mjs']);
  Y.ticket(1, 'w-66-t', 'one', ['web/d1/a.mjs', 'web/d2/a.mjs'], { depends_on: ['w-65-two'] });
  const first = Y.set(3, 'w-65-two', { touches: ['web/d1'] });
  Y.set(10, 'w-65-two', { touches: ['web/d1', 'web/d2'] });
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
  assert.equal(since('w-03-met'), ran, 'a met goal does not run');
  for (const id of ['w-61-edge', 'w-62-claim']) assert.deepEqual([one(W, id, 'w-60-dir').kind, one(W, id, 'w-60-dir').since], ['wide-claim', ran], id);
  assert.deepEqual([one(W, 'w-66-t', 'w-65-two').kind, one(W, 'w-66-t', 'w-65-two').since], ['wide-claim', first], 'the first of the two folders');
  const across = one(W, 'w-10-t', 'w-10-dep');
  assert.deepEqual([across.kind, across.planned], ['stale-edge', undefined]);
  assert.equal(since('w-20-t'), back, 'the line of its present run');
  assert.equal(since('w-30-t'), again, 'a judgement of its earlier run says nothing of this one');
  assert.equal(one(W, 'w-40-t', 'w-40-dep').kind, 'order-edge');
});

test('places: a folder that lost some of what it held, a part its dependency added, and code that moved between two lines', async () => {
  const Y = project('stale-waits-places'), M = Y.M;
  const plain = ['one', 'two', 'three', 'four', 'five'].map((n) => `import './side-effect-${n}.mjs';\n`).join('');
  const css = (n) => `.${n}-first { color: red; }\n.${n}-second { color: blue; }\n`;
  M.commit(0, {
    'web/dir/x.mjs': fn('held') + fn('kept') + fn('more'), 'web/dir/o.mjs': fn('o'), 'web/in/x.mjs': fn('inner') + fn('stay'), 'web/in/o.mjs': fn('io'),
    'web/tw/x.mjs': fn('render') + fn('x1'), 'web/tw/y.mjs': fn('render') + fn('y1'), 'web/tw/o.mjs': fn('to'), 'web/mk/m.mjs': `/* reg start */\n${plain}/* reg end */\n`, 'web/mk/o.mjs': '// nothing\n',
    'web/ml/m.mjs': `/* reg start */\n${plain}/* reg end */\n`, 'web/ml/o.mjs': '// nothing\n', 'web/my/s.mjs': "import './polyfill-runtime.mjs';\n", 'web/my/x.mjs': `import './polyfill-runtime.mjs';\n${fn('yy')}`, 'web/my/o.mjs': fn('myo'), 'web/mx/s.css': css('six') + css('seven'), 'web/mx/o.mjs': fn('mo'),
    'web/st/a.css': css('one'), 'web/st/b.css': css('two') + css('three') + css('four'), 'web/st/o.mjs': fn('so'), 'web/a.mjs': fn('a'), 'web/h.mjs': fn('hh') + fn('hrest'), 'web/n.mjs': fn('n'), ...Object.fromEntries(['81', '82'].map((n) => [`web/v${n}.mjs`, fn(`v${n}`) + fn(`r${n}`)])), 'web/t.mjs': fn('tt') + fn('trest'),
  });
  const build = (id, touches) => { Y.ticket(1, id, 'two', touches); Y.phases(2, id, 'starting', 'spec', 'plan', 'build'); };
  build('w-10-dir', ['web/dir']);
  build('w-20-in', ['web/in']);
  build('w-30-st', ['web/st']);
  build('w-40-judged', ['web/dir']);
  for (const d of ['tw', 'mk', 'ml', 'mx', 'my']) { build(`w-60-${d}`, [`web/${d}`]); Y.ticket(2, `w-70-${d}`, 'one', [`web/${d}/o.mjs`]); }
  M.judge(1.5, 'w-40-judged', 'entry:web/dir', M.F.g(['rev-parse', 'HEAD'], M.root));
  build('w-50-h', ['web/h.mjs#hh']);
  build('w-54-two', ['web/t.mjs#tt']);
  Y.ticket(2, 'w-11-both', 'one', ['web/dir/o.mjs', 'web/out.mjs']);
  Y.ticket(2, 'w-12-follows', 'one', ['web/dir/x.mjs#held'], { depends_on: ['w-10-dir'] });
  Y.ticket(2, 'w-42-follows', 'one', ['web/dir/x.mjs#held'], { depends_on: ['w-40-judged'] });
  Y.ticket(2, 'w-21-o', 'one', ['web/in/o.mjs']);
  Y.ticket(2, 'w-31-both', 'one', ['web/st/o.mjs', 'web/moved.css']);
  Y.ticket(2, 'w-51-t', 'one', ['web/h.mjs#hh'], { depends_on: ['w-50-h'] });
  Y.ticket(2, 'w-55-t', 'one', ['web/t.mjs#tt'], { depends_on: ['w-54-two'] });
  Y.ticket(2, 'w-52-t', 'one', ['web/h.mjs#hh'], { depends_on: ['w-53-dep'] });
  Y.ticket(1, 'w-53-dep', 'two', ['web/h.mjs#hh']);
  // two that both dropped a part before today: only their earlier lines name it, each from a commit of its own
  M.commit(1.7, { 'web/later.mjs': fn('later') });
  for (const n of ['81', '82']) {
    Y.ticket(1, `w-${n}-dep`, 'two', [`web/v${n}.mjs#v${n}`]);
    Y.ticket(2, `w-${n}-t`, 'one', [`web/v${n}.mjs#v${n}`], { depends_on: [`w-${n}-dep`] });
  }
  Y.ticket(1, 'w-01-adds', 'one', ['web/a.mjs#+extra']);
  Y.ticket(1, 'w-02-edits', 'one', ['web/a.mjs#extra']);
  Y.ticket(2, 'w-03-t', 'one', ['web/a.mjs#+extra'], { depends_on: ['w-01-adds', 'w-02-edits'] });
  M.land(4, 'w-01-adds', { 'web/a.mjs': fn('a') + fn('extra') });
  M.commit(4.5, { 'web/dir/x.mjs': fn('kept') + fn('more'), 'web/out.mjs': fn('held'), 'web/in/x.mjs': fn('stay'), 'web/in/new.mjs': fn('inner'), 'web/st/a.css': null, 'web/moved.css': css('one') });
  M.commit(4.6, {
    'web/my/s.mjs': null, 'web/my/x.mjs': `import './polyfill-runtime.mjs';\n${fn('yy')}// edited\n`,
    'web/tw/x.mjs': fn('x1'), 'web/tw/y.mjs': `${fn('render')}${fn('y1')}// edited\n`, 'web/twout.mjs': fn('render'), 'web/mk/m.mjs': plain, 'web/ml/m.mjs': plain.split('\n').slice(1).join('\n'),
    'web/mx/s.css': css('six'), 'web/mx/o.mjs': `${fn('mo')}/*\n${css('seven')}*/\n`,
  });
  M.commit(5, { ...Object.fromEntries(['81', '82'].flatMap((n) => [[`web/v${n}.mjs`, fn(`r${n}`)], [`web/u${n}.mjs`, fn(`v${n}`)]])), 'web/h.mjs': fn('hrest'), 'web/h2.mjs': fn('hh'), 'web/t.mjs': fn('trest'), 'web/t1.mjs': fn('tt'), 'web/t2.mjs': fn('tt') });
  for (const id of ['w-12-follows', 'w-42-follows']) Y.set(6, id, { touches: ['web/out.mjs#held'] });
  Y.set(6, 'w-51-t', { touches: ['web/h2.mjs#hh'] });
  Y.set(6, 'w-55-t', { touches: ['web/t1.mjs#tt'] }); // one of the two places the builder's part is in
  const both = Y.set(12, 'w-55-t', { touches: ['web/n.mjs'] });
  const left = Y.set(12, 'w-51-t', { touches: ['web/n.mjs'] });
  const parted = Object.fromEntries(['81', '82'].map((n) => { const at = Y.set(7, `w-${n}-dep`, { touches: ['web/n.mjs'] }); Y.set(9, `w-${n}-t`, { touches: ['web/later.mjs'] }); return [n, at]; }));
  // the dependency is rewritten first; the waiter still claims the old place until day 12
  Y.set(6, 'w-53-dep', { touches: ['web/h2.mjs#hh'] });
  const went = Y.set(12, 'w-52-t', { touches: ['web/n.mjs'] });
  const W = await settled(Y);
  assert.deepEqual(short(W.get('w-11-both')).filter((x) => x.includes('w-10-dir')), ['real claim w-10-dir'], 'what left the folder is where its row does not say');
  assert.equal(one(W, 'w-12-follows', 'w-10-dir').kind, 'dependency');
  assert.equal(one(W, 'w-42-follows', 'w-40-judged').kind, 'dependency', 'nor does the row of a folder judged right');
  assert.equal(one(W, 'w-21-o', 'w-20-in').kind, 'wide-claim', 'a part that moved inside the folder has not left it');
  assert.equal(one(W, 'w-70-tw', 'w-60-tw').kind, 'claim', 'one of two parts of a name left it');
  assert.equal(one(W, 'w-70-mk', 'w-60-mk').kind, 'wide-claim', 'only the marks of a region went');
  assert.equal(one(W, 'w-70-ml', 'w-60-ml').kind, 'claim', 'some of its lines went with them');
  assert.equal(one(W, 'w-70-mx', 'w-60-mx').kind, 'wide-claim', 'lines that moved to a file with parts are still in it');
  assert.equal(one(W, 'w-70-my', 'w-60-my').kind, 'claim', 'a line another file had all along is not the one that left');
  assert.equal(one(W, 'w-31-both', 'w-30-st').kind, 'claim', 'a file with no parts left it');
  const rows = Object.entries(JSON.parse(fs.readFileSync(path.join(M.F.old, 'docs/devteam/run/cache/claim-fit/home-states.json'), 'utf8')).rows), share = (e) => rows.find(([k]) => JSON.parse(k)[0] === e)[1].lost;
  assert.deepEqual(['web/tw', 'web/st', 'web/mk', 'web/mx', 'web/in'].map(share), [1 / 5, 2 / 8, null, null, null], 'the share of all the folder held');
  assert.equal(one(W, 'w-03-t', 'w-02-edits').kind, 'dependency', 'the kit is to rewrite its entry to the part that one edits');
  assert.deepEqual([one(W, 'w-51-t', 'w-50-h').kind, one(W, 'w-51-t', 'w-50-h').since], ['stale-edge', left], 'they shared the code until it left it');
  assert.deepEqual([one(W, 'w-55-t', 'w-54-two').kind, one(W, 'w-55-t', 'w-54-two').since], ['stale-edge', both], 'a builder is at each place its part went');
  assert.deepEqual([one(W, 'w-52-t', 'w-53-dep').kind, one(W, 'w-52-t', 'w-53-dep').since], ['stale-edge', went], 'at the old place too');
  for (const n of ['81', '82']) assert.deepEqual([one(W, `w-${n}-t`, `w-${n}-dep`).kind, one(W, `w-${n}-t`, `w-${n}-dep`).since], ['stale-edge', parted[n]]);
  // the claims of every line are judged with the present ones: the repo is searched as often as for one judging
  fs.rmSync(path.join(M.F.old, 'docs/devteam/run/cache/claim-fit/home-states.json'));
  const s = M.shim();
  assert.deepEqual([...await Y.waits({ env: s.env })], [...W]);
  const searches = s.calls().filter((l) => /(^| )grep /.test(l)).length;
  assert.equal(searches, 1);
});

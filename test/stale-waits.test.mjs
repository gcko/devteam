// kit-1703: the waits that old files and whole-folder claims make (wait-class@1's stale-edge, stale-path and
// wide-claim), the real wait an unowned file makes, and what stands beside the count. A repo whose main
// moves on named days, and the tickets beside it (lib/stale-waits.mjs). When a wait began is mostly in
// stale-waits.since.test.mjs. Nothing here starts a session.
// Run: env -u TMUX node --test --test-concurrency=1 test/stale-waits.test.mjs
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fn, many } from './lib/moving-repo.mjs';
import { compared, finish, letters, one, project, sec, settled, short, sinceFile } from './lib/stale-waits.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
after(finish);

let X, R, A = {}; // the main fixture, one read of it, and the times it expects
before(async () => {
  X = project('stale-waits');
  const { M, ticket, planned, owner, set, phases } = X;
  M.commit(0, {
    'web/s.mjs': fn('sa') + fn('sb'), 'web/n1.mjs': fn('n1'), 'web/n2.mjs': fn('n2'), 'web/dir/a.mjs': fn('da'), 'web/dir/b.mjs': fn('dbb'), 'web/k/a.mjs': fn('ka'), 'web/k/b.mjs': fn('kb'),
    'web/mv.mjs': fn('mover') + fn('stay'), 'web/two.mjs': fn('twin') + fn('stayb'), 'web/dead.mjs': fn('deadfn'), 'web/old.mjs': fn('old'), 'web/big.mjs': many(letters), 'web/shared.mjs': fn('s1'),
    'web/hold.mjs': fn('held') + fn('kept'), 'web/res.mjs': fn('res') + fn('rest'),
    'web/pk/a.mjs': fn('pa'), 'web/pk/b.mjs': fn('pb'), 'web/lots.mjs': fn('lots') + fn('few'), ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [`web/lots${i}.mjs`, `export function lots() {\n  return ${i} * 7 + ${i};\n}\n`])),
  });
  // edges on a file both claimed when each was added
  const pair = (n, feature, mine = {}, theirs = {}, file = 'web/s.mjs') => { ticket(1, `w-${n}-dep`, 'two', [file], theirs); ticket(2, `w-${n}-t`, feature, [file, `web/own-${n}.mjs`], { depends_on: [`w-${n}-dep`], ...mine }); };
  pair('10', 'one');
  pair('11', 'one', { depends_why: { 'w-11-dep': 'uses its parser' } });
  pair('12', 'one', { contracts: { consumes: ['shape@1'] } }, { contracts: { provides: ['shape@1'] } });
  pair('13', 'two');
  ticket(1, 'w-14-dep', 'two', ['web/s.mjs']);
  planned(2, 'w-14-t', 'two', ['web/s.mjs', 'web/own-14.mjs'], { depends_on: ['w-14-dep'] });
  pair('15', 'one');
  ticket(1, 'w-16-dep', 'two', ['web/n1.mjs']);
  ticket(2, 'w-16-t', 'one', ['web/n2.mjs'], { depends_on: ['w-16-dep'] });
  ticket(1, 'w-17-dep', 'two', ['web/s.mjs', 'web/n1.mjs#+extra']);
  ticket(2, 'w-17-t', 'one', ['web/s.mjs', 'web/n1.mjs#extra'], { depends_on: ['w-17-dep'] });
  for (const n of ['10', '11', '12', '13', '14']) A[n] = set(4, `w-${n}-t`, { touches: [`web/own-${n}.mjs`] });
  set(4, 'w-17-t', { touches: ['web/n1.mjs#extra'] });
  ticket(2, 'w-18-behind', 'one', ['web/dead.mjs'], { depends_on: ['w-16-dep'], depends_why: { 'w-16-dep': 'uses its numbers' } }); // its file goes: an artificial wait behind a real one
  // its other dependency landed on day 4, after the two came apart on day 3
  ticket(1, 'w-19-dep', 'two', ['web/s.mjs']);
  ticket(2, 'w-19-t', 'one', ['web/s.mjs', 'web/n2.mjs'], { depends_on: ['w-19-dep', 'w-02-dep'] });
  set(3, 'w-19-t', { touches: ['web/n2.mjs'] });
  // a dependency nobody builds, whose code moved to where the waiter claims it
  ticket(1, 'w-45-mover', 'two', ['web/mv.mjs#mover']);
  ticket(2, 'w-46-new', 'one', ['web/mv.mjs#mover'], { depends_on: ['w-45-mover'] });
  // two goals, held and run again on different days
  ticket(2, 'w-35-both', 'both', ['web/res.mjs#res']);
  // whole folders
  ticket(3, 'w-20-wide', 'two', ['web/dir']);
  A.wide = set(5, 'w-20-wide', { touches: ['web/n1.mjs', 'web/dir'] }); // the entry stays: its line is day 3's
  ticket(6, 'w-21-edge', 'one', ['web/dir/a.mjs'], { depends_on: ['w-20-wide'] });
  ticket(6, 'w-22-both', 'one', ['web/dir/a.mjs', 'web/n1.mjs'], { depends_on: ['w-20-wide'] });
  ticket(3, 'w-23-judged', 'two', ['web/k']);
  M.judge(5, 'w-23-judged', 'entry:web/k', M.F.g(['rev-parse', 'HEAD'], M.root));
  ticket(6, 'w-24-edge', 'one', ['web/k/a.mjs'], { depends_on: ['w-23-judged'] });
  // a folder in the way of a builder: claimed by the waiter
  ticket(3, 'w-25-builder', 'one', ['web/k/b.mjs']);
  phases(7, 'w-25-builder', 'starting', 'spec', 'plan', 'build');
  A.folder = ticket(6, 'w-26-folder', 'one', ['web/k/**']);
  ticket(6, 'w-27-file', 'one', ['web/k/b.mjs']);
  // on a goal far down the list that is parked
  ticket(3, 'w-28-far', 'late', ['web/pk']);
  ticket(6, 'w-29-edge', 'one', ['web/pk/a.mjs'], { depends_on: ['w-28-far'] });
  // entries that stop fitting
  ticket(2, 'w-02-dep', 'one', ['web/shared.mjs#+extra']);
  A.states = ticket(2, 'w-30-states', 'one', ['web/shared.mjs#+extra', 'web/mv.mjs#mover', 'web/two.mjs#twin', 'web/dead.mjs', 'web/later.mjs', 'web/s.mjs#sa'], { depends_on: ['w-02-dep'] });
  A.split = ticket(2, 'w-31-split', 'one', ['web/big.mjs']);
  ticket(2, 'w-33-parked', 'two', ['web/res.mjs#res']);
  M.land(4, 'w-02-dep', { 'web/shared.mjs': fn('s1') + fn('extra') });
  A.after = ticket(4.5, 'w-34-after', 'one', ['web/shared.mjs#+extra'], { depends_on: ['w-02-dep'] }); // main has it already
  M.commit(4.8, { 'web/shared.mjs': fn('s1') + fn('extra') + '// later\n' });
  M.commit(5, { 'web/mv.mjs': fn('stay'), 'web/mv2.mjs': fn('mover') });
  M.commit(5.5, { 'web/res.mjs': fn('rest') });
  for (let i = 0; i < 20; i++) M.commit(6 + i / 10, { 'web/big.mjs': `${many(letters)}// ${i}\n` });
  M.commit(8.5, { 'web/big.mjs': "export * from './x1.mjs';\n", 'web/x1.mjs': many(letters) });
  for (let i = 0; i < 3; i++) M.commit(9 + i / 10, { 'web/big.mjs': `export * from './x1.mjs'; // ${i}\n` });
  M.commit(9.5, { 'web/two.mjs': fn('stayb'), 'web/twin1.mjs': fn('twin'), 'web/twin2.mjs': fn('twin') });
  M.commit(9.6, { 'web/dead.mjs': null, 'web/old.mjs': null });
  A.late = ticket(10, 'w-32-late', 'one', ['web/old.mjs']);
  // a building ticket whose code moved: its old place and its new one
  ticket(2, 'w-40-builder', 'two', ['web/hold.mjs#held']);
  phases(3, 'w-40-builder', 'starting', 'spec', 'plan', 'build');
  ticket(2, 'w-41-new', 'one', ['web/hold.mjs#held', 'web/hold2.mjs#held'], { depends_on: ['w-40-builder'] });
  ticket(2, 'w-42-apart', 'one', ['web/hold.mjs#held'], { depends_on: ['w-40-builder'] });
  ticket(2, 'w-43-builder', 'two', ['web/lots.mjs#lots']); // its part leaves, and six other files have one of that name: its row is short
  phases(3, 'w-43-builder', 'starting', 'spec', 'plan', 'build');
  ticket(2, 'w-44-unsure', 'one', ['web/lots.mjs#lots'], { depends_on: ['w-43-builder'] });
  M.commit(10.5, { 'web/lots.mjs': fn('few') });
  M.commit(11, { 'web/hold.mjs': fn('kept'), 'web/hold2.mjs': fn('held') });
  set(12, 'w-41-new', { touches: ['web/hold2.mjs#held'] });
  set(12, 'w-44-unsure', { touches: ['web/n2.mjs'] });
  set(12, 'w-46-new', { touches: ['web/mv2.mjs#mover'] });
  A.apart = set(12, 'w-42-apart', { touches: ['web/n2.mjs'] });
  owner(13, { type: 'goal', id: X.goalId(5), hold: { mode: 'park', reason: 'later' } });
  owner(12.5, { type: 'goal', id: X.goalId(3), hold: { mode: 'park', reason: 'later' } });
  A.first = owner(13.5, { type: 'goal', id: X.goalId(3), hold: { mode: 'run' } });
  // goal two: parked on day 13, run again on day 14
  owner(13, { type: 'goal', id: X.goalId(2), hold: { mode: 'park', reason: 'later' } });
  A.resume = owner(14, { type: 'goal', id: X.goalId(2), hold: { mode: 'run' } });
  R = await settled(X);
});

test('S1: the contract names the three kinds, who clears each and its since, the repo wait, and stays version 1 with every field it had', () => {
  const text = fs.readFileSync(path.join(root, 'test/contracts/wait-class.md'), 'utf8');
  assert.match(text, /^# wait-class@1$/m);
  const rows = new Map(text.split('\n').filter((l) => /^\| (real|artificial) \| `/.test(l)).map((l) => l.split('|').map((c) => c.trim())).map((c) => [c[2].replace(/`/g, ''), { cls: c[1], clear: c[5].replace(/`/g, ''), since: c[6] }]));
  assert.deepEqual(['stale-edge', 'stale-path', 'wide-claim', 'repo'].map((k) => [rows.get(k)?.cls, rows.get(k)?.clear]), [['artificial', 'supervisor'], ['artificial', 'kit for added and moved, else supervisor'], ['artificial', 'supervisor'], ['real', 'null']]);
  // what each since is, by the words a reader goes by
  for (const [k, re] of Object.entries({ 'stale-edge': /^the last line after which their claims no longer overlapped.* or the edge's own; or the later landing of its other dependencies$/, 'stale-path': /^the landing at which the entry stopped fitting, or the line that wrote or judged it/, 'wide-claim': /^the later of the line that wrote the entry .* and the start of the wait it stands for$/, repo: /^null$/ })) assert.match(rows.get(k).since, re, k);
  // the kinds it had: class, who clears each, and its since
  const had = {
    dependency: ['real', 'null', 'the later of the line that added the edge and'], claim: ['real', 'null', 'the latest of the holder\'s last `starting` line'], owner: ['real', 'null', 'the question\'s `created_at`'],
    hold: ['real', 'null', 'the goal\'s last hold update'], 'stack-base': ['real', 'null', ''], 'order-edge': ['artificial', 'supervisor', 'as `dependency`'],
    'superseded-edge': ['artificial', 'supervisor', 'the later of the edge\'s line and the `superseded_by` update'], 'missing-edge': ['artificial', 'supervisor', 'the line that added the edge'],
    'footprint-guess': ['artificial', 'kit (gone with kit-1688)', 'as `claim`'], 'resolved-hold': ['artificial', 'kit (kit-1691 releases it)', '`holdEnd`\'s since'],
  };
  for (const [k, [cls, clear, since]] of Object.entries(had)) { const r = rows.get(k); assert.deepEqual([r?.cls, r?.clear, r?.since.slice(0, since.length)], [cls, clear, since], `${k} is what it was`); }
  assert.match(text, /^\{ class, kind, ref, clear, since, words, inverted\?, paused\?, planned\?, entry\?, state\? \}$/m);
  const fields = text.split('\n').map((l) => /^\| `(\w+)` \|/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(fields, ['class', 'kind', 'ref', 'clear', 'since', 'words', 'inverted', 'paused', 'planned', 'entry', 'state']);
  const fake = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)[1]).tickets.flatMap((t) => t.waits);
  for (const w of fake) {
    assert.deepEqual(Object.keys(w).slice(0, 6), ['class', 'kind', 'ref', 'clear', 'since', 'words']);
    assert.deepEqual([w.class, w.since === null], [rows.get(w.kind).cls, rows.get(w.kind).since === 'null'], `the fake's ${w.kind}`);
  }
  assert.deepEqual(fake.slice(-5).map((w) => [w.kind, w.clear, w.entry, w.state, w.planned]), [
    ['stale-path', 'supervisor', 'src/big.js', 'split', undefined], ['stale-edge', 'supervisor', undefined, undefined, true], ['wide-claim', 'supervisor', 'src/pages', undefined, undefined],
    ['wide-claim', 'supervisor', undefined, undefined, undefined], ['repo', null, undefined, undefined, undefined]]);
  for (const t of R.values()) for (const w of t.waits) assert.deepEqual(Object.keys(w).slice(0, 6), ['class', 'kind', 'ref', 'clear', 'since', 'words']);
});

test('S2: an edge whose shared file has gone is a stale-edge, since the line that parted them; one with a why, a contract or an added part, or that never overlapped, is a dependency', () => {
  const w = one(R, 'w-10-t', 'w-10-dep');
  assert.deepEqual([w.class, w.kind, w.clear, w.since, w.planned], ['artificial', 'stale-edge', 'supervisor', A['10'], undefined]);
  for (const n of ['11', '12', '16', '17']) assert.deepEqual([one(R, `w-${n}-t`, `w-${n}-dep`).class, one(R, `w-${n}-t`, `w-${n}-dep`).kind], ['real', 'dependency'], `w-${n}`);
  assert.equal(one(R, 'w-15-t', 'w-15-dep').kind, 'order-edge', 'they still share it');
  assert.equal(one(R, 'w-46-new', 'w-45-mover').kind, 'order-edge', 'the kit will rewrite the other claim to the same place');
  assert.deepEqual([one(R, 'w-19-t', 'w-19-dep').kind, one(R, 'w-19-t', 'w-19-dep').since], ['stale-edge', sec(X.M.iso(4))], 'until then it waited for the other one too');
});

test('S3: inside one feature it is a stale-edge too, and a planner\'s edge is told apart', async () => {
  assert.deepEqual([one(R, 'w-13-t', 'w-13-dep').kind, one(R, 'w-13-t', 'w-13-dep').planned], ['stale-edge', undefined]);
  assert.deepEqual([one(R, 'w-14-t', 'w-14-dep').kind, one(R, 'w-14-t', 'w-14-dep').planned], ['stale-edge', true]);
  assert.match(await X.kit(['waits', 'w-14-t']), /artificial stale-edge w-14-dep since \S+ \(clears: supervisor\) \(planned\): /);
});

test('S4: a wait made only by a whole folder is one wide-claim, in place of the order-edge or the claim', () => {
  assert.deepEqual(short(R.get('w-21-edge')), ['artificial wide-claim w-20-wide']);
  assert.equal(one(R, 'w-21-edge', 'w-20-wide').clear, 'supervisor');
  assert.deepEqual([one(R, 'w-29-edge', 'w-28-far').kind, one(R, 'w-29-edge', 'w-28-far').inverted, one(R, 'w-29-edge', 'w-28-far').paused], ['wide-claim', true, true], 'the flags of an order-edge stay');
  assert.deepEqual(short(R.get('w-22-both')), ['artificial order-edge w-20-wide'], 'a file they share as well keeps it an order-edge');
  assert.deepEqual(short(R.get('w-24-edge')), ['artificial order-edge w-23-judged'], 'a folder judged right is no wide claim');
  assert.deepEqual(short(R.get('w-26-folder')), ['artificial wide-claim w-26-folder', 'artificial wide-claim w-25-builder']);
  assert.deepEqual(short(R.get('w-27-file')), ['real claim w-25-builder']);
  for (const t of R.values()) { const refs = t.waits.filter((w) => w.ref !== t.id).map((w) => w.ref); assert.deepEqual(refs, [...new Set(refs)], `${t.id}: one entry a pair`); }
});

test('S5: a wide-claim is since the later of the line that wrote the folder and the start of the wait', () => {
  assert.equal(one(R, 'w-26-folder', 'w-26-folder').since, A.folder);
  assert.equal(one(R, 'w-26-folder', 'w-25-builder').since, X.M.iso(7), 'the builder started later');
  assert.equal(one(R, 'w-21-edge', 'w-20-wide').since > A.wide, true, 'the edge came later');
});

test('S6: each entry that stopped fitting is a stale-path of its own; the kit clears added and moved, the supervisor the rest', () => {
  const of = (id) => R.get(id).waits.filter((w) => w.kind === 'stale-path').map((w) => [w.entry, w.state, w.clear, w.ref]);
  assert.deepEqual(of('w-30-states'), [
    ['web/shared.mjs#+extra', 'added', 'kit', 'w-30-states'], ['web/mv.mjs#mover', 'moved', 'kit', 'w-30-states'],
    ['web/two.mjs#twin', 'unclear', 'supervisor', 'w-30-states'], ['web/dead.mjs', 'gone', 'supervisor', 'w-30-states'],
  ]);
  assert.deepEqual(of('w-31-split'), [['web/big.mjs', 'split', 'supervisor', 'w-31-split']]);
});

test('S7: a stale-path is since the landing that broke it: of 24 commits on a file, the split', () => {
  const since = (id, entry) => { const w = R.get(id).waits.find((x) => x.entry === entry); assert.ok(w, `${id} has a wait for ${entry}`); return w.since; };
  const day = (d) => sec(X.M.iso(d));
  assert.equal(since('w-31-split', 'web/big.mjs'), day(8.5));
  assert.equal(since('w-30-states', 'web/shared.mjs#+extra'), day(4));
  assert.equal(since('w-30-states', 'web/mv.mjs#mover'), day(5));
  assert.equal(since('w-30-states', 'web/two.mjs#twin'), day(9.5));
  assert.equal(since('w-30-states', 'web/dead.mjs'), day(9.6));
  assert.equal(since('w-32-late', 'web/old.mjs'), A.late, 'gone before it was written: its own line');
  assert.equal(since('w-34-after', 'web/shared.mjs#+extra'), A.after, 'there before it was written, and its file touched since: its own line, not that landing');
});

test('S8: no since of the three is null, and each is moved up to the goal\'s last resume', () => {
  const three = [...R.values()].flatMap((t) => t.waits.filter((w) => ['stale-edge', 'stale-path', 'wide-claim'].includes(w.kind)).map((w) => [t.id, w]));
  assert.ok(three.length > 10, `${three.length} waits of the three kinds`);
  for (const [id, w] of three) assert.ok(Number.isFinite(Date.parse(w.since)), `${id} ${w.kind}`);
  for (const [id, ref] of [['w-33-parked', 'w-33-parked'], ['w-13-t', 'w-13-dep'], ['w-20-wide', 'w-20-wide']]) assert.equal(one(R, id, ref).since, A.resume, `${id}: goal two ran again on day 14`);
  assert.equal(one(R, 'w-35-both', 'w-35-both').since, A.first, 'of two goals the first to run again');
});

test('S9: an edge to a building ticket is no stale-edge while they share its code, at the old place or the new', () => {
  assert.equal(one(R, 'w-41-new', 'w-40-builder').kind, 'order-edge', 'its code is at the new place, which the waiter claims');
  assert.deepEqual([one(R, 'w-42-apart', 'w-40-builder').kind, one(R, 'w-42-apart', 'w-40-builder').since], ['stale-edge', A.apart], 'one that shares neither is');
  assert.equal(one(R, 'w-44-unsure', 'w-43-builder').kind, 'dependency', 'where its code went isn\'t known whole, so nothing says they share none');
});

test('S10: a second read compares nothing again; without what was kept, or with it broken, it is worked out again and says the same', async () => {
  const s = X.M.shim();
  assert.deepEqual([...await X.waits({ env: s.env })], [...R]);
  assert.equal(compared(s), 0);
  assert.ok(fs.existsSync(sinceFile(X.M)), 'what was found is kept');
  const kept = JSON.parse(fs.readFileSync(sinceFile(X.M), 'utf8'));
  for (const text of [null, '{"head":', '', JSON.stringify({ ...kept, head: [1] }), JSON.stringify({ ...kept, found: null })]) {
    if (text === null) fs.rmSync(sinceFile(X.M)); else fs.writeFileSync(sinceFile(X.M), text);
    await X.waits({ env: s.env });
    assert.ok(compared(s) > 0, `${text}: it did compare`);
    assert.deepEqual([...await settled(X)], [...R], String(text));
  }
});

test('S15: a building ticket is where its code went: its holder is no wide-claim there, and an edge to it is no stale-edge while git or its row can\'t say where all of it is', async () => {
  const Y = project('stale-waits-built'), M = Y.M;
  M.commit(0, { 'web/dir/hold.mjs': fn('held') + fn('kept'), 'web/dir/o.mjs': fn('o'), 'web/m.mjs': fn('mm') + fn('stay'), 'web/bd/o.mjs': fn('bo'), 'web/bd/big.mjs': many(letters) });
  const build = (id, touches) => { Y.ticket(1, id, 'two', touches); Y.phases(2, id, 'starting', 'spec', 'plan', 'build'); };
  build('w-10-builder', ['web/dir/hold.mjs#held']);
  build('w-20-builder', ['web/m.mjs#mm']);
  build('w-30-builder', ['web/bd/big.mjs']);
  Y.ticket(2, 'w-11-both', 'one', ['web/dir', 'web/g.mjs#held']); // a folder over the old place, and the new place itself
  Y.ticket(2, 'w-32-folder', 'one', ['web/bd']);
  Y.ticket(1, 'w-40-open', 'two', ['web/m.mjs#mm']); // nobody builds it
  Y.ticket(1.5, 'w-41-moved', 'one', ['web/m.mjs#mm'], { depends_on: ['w-40-open'] });
  Y.ticket(1.5, 'w-21-moved', 'two', ['web/m.mjs#mm'], { depends_on: ['w-20-builder'] });
  Y.ticket(1.5, 'w-31-part', 'one', ['web/bd/big.mjs'], { depends_on: ['w-30-builder'] });
  M.commit(4, { 'web/dir/hold.mjs': fn('kept'), 'web/g.mjs': fn('held') });
  M.commit(5, { 'web/m.mjs': fn('stay'), 'web/m2.mjs': fn('mm') });
  M.commit(6, { 'web/bd/big.mjs': many(letters.slice(3)), 'web/part.mjs': many(letters.slice(0, 3)) }); // 3 of 8 parts leave: it still fits
  Y.set(8, 'w-21-moved', { touches: ['web/m2.mjs#mm'] });
  Y.set(8, 'w-41-moved', { touches: ['web/m2.mjs#mm'] });
  Y.set(8, 'w-31-part', { touches: ['web/part.mjs'] });
  const W = await Y.waits();
  assert.deepEqual(short(W.get('w-11-both')).slice(1), ['real claim w-10-builder']);
  assert.deepEqual(short(W.get('w-32-folder')).slice(1), ['real claim w-30-builder'], 'some of what it holds has left, so more than the folder may meet it');
  assert.equal(one(W, 'w-21-moved', 'w-20-builder').kind, 'dependency');
  assert.equal(one(W, 'w-31-part', 'w-30-builder').kind, 'dependency', 'some of what it holds has left, and its row doesn\'t say where to');
  const s = M.shim();
  s.fail('grep');
  fs.rmSync(path.join(M.F.old, 'docs/devteam/run/cache/claim-fit/home-states.json'));
  assert.equal(one(W, 'w-41-moved', 'w-40-open').kind, 'order-edge');
  const B = await Y.waits({ env: s.env });
  assert.deepEqual([one(B, 'w-21-moved', 'w-20-builder').kind, one(B, 'w-41-moved', 'w-40-open').kind], ['dependency', 'dependency'], 'git couldn\'t say where they went');
});

test('S14: when git fails, nothing is said to be unfit or wide; when it fails during the search only, since is the ticket\'s creation, and the next read finds it', async () => {
  const of = (W) => [...W.values()].flatMap((t) => t.waits.filter((w) => ['stale-path', 'wide-claim'].includes(w.kind)));
  assert.ok(of(R).length > 5, `${of(R).length} waits say so when git works`);
  const states = path.join(X.M.F.old, 'docs/devteam/run/cache/claim-fit/home-states.json'), had = fs.readFileSync(states);
  const s = X.M.shim();
  s.fail('ls-tree');
  fs.rmSync(states);
  assert.deepEqual(of(await X.waits({ env: s.env })), []);
  fs.writeFileSync(states, had);
  for (const call of ['log.showRoot=true', 'ls-tree']) { // the list of landings, then a comparison: main's own rows are kept
    fs.rmSync(sinceFile(X.M));
    s.fail(call);
    const W = await X.waits({ env: s.env });
    assert.equal(of(W).length, of(R).length);
    assert.equal(one(W, 'w-31-split', 'w-31-split').since, A.split, `${call}: its creation`);
    assert.deepEqual([...await settled(X)], [...R], `${call}: found again`);
  }
});

test('S12: a file on main that no line owns is a real wait of kind repo on each ticket not started yet, and on no other', async () => {
  const Y = project('stale-waits-unowned');
  Y.M.commit(0, { 'web/a.mjs': fn('a'), 'web/b.mjs': fn('b') });
  Y.ticket(1, 'w-50-ready', 'one', ['web/a.mjs']);
  Y.ticket(1, 'w-51-parked', 'one', ['web/b.mjs']);
  Y.ticket(1, 'w-52-behind', 'one', ['web/a.mjs'], { depends_on: ['w-50-ready'] });
  Y.phases(2, 'w-51-parked', 'starting', 'spec', 'parked');
  assert.deepEqual([...(await Y.waits()).values()].flatMap(short), ['real dependency w-50-ready'], 'every file has its line');
  Y.M.commit(3, { 'stray.txt': 'nobody owns this\n' });
  const read = await Y.waits();
  assert.deepEqual(short(read.get('w-50-ready')), ['real repo repo:home'], 'it says what holds it');
  assert.equal(read.get('w-50-ready').waits[0].clear, null);
  assert.equal(read.get('w-50-ready').waits[0].words.replace('home\'s', 'api\'s'), /"kind": "repo".*"words": "([^"]+)"/.exec(fs.readFileSync(path.join(root, 'test/contracts/wait-class.md'), 'utf8'))[1], 'the words of the contract\'s fake');
  assert.deepEqual(short(read.get('w-52-behind')), ['real repo repo:home', 'real dependency w-50-ready']);
  assert.deepEqual(short(read.get('w-51-parked')), [], 'one that was started carries on');
  Y.M.commit(4, { 'stray.txt': null });
  assert.deepEqual([...(await Y.waits()).values()].flatMap(short), ['real dependency w-50-ready']);
});

test('S11: waits --artificial --count prints what stands beside the number, then the bare number last; the finding says the same', async () => {
  const out = (await X.kit(['waits', '--artificial', '--count'])).split('\n');
  const artificial = [...R.values()].filter((t) => t.artificial), old = (w) => w.class === 'artificial' && Date.now() - Date.parse(w.since) >= 6 * 3600000;
  const kinds = (ts) => ts.reduce((n, t) => n + new Set(t.waits.filter(old).map((w) => w.kind)).size, 0);
  const behind = kinds([...R.values()].filter((t) => !t.artificial));
  const withheld = [...R.values()].filter((t) => t.waits.some((w) => w.ref === t.id && ['stale-path', 'wide-claim'].includes(w.kind))).length;
  assert.ok(withheld > 2 && behind > 0, `${withheld} withheld, ${behind} behind`);
  assert.equal(out.at(-1), String(kinds(artificial)));
  assert.equal(out.length, 2);
  assert.match(out[0], new RegExp(`^${behind} more artificial waits? .*behind a real one; ${withheld} tickets withheld `));
  const f = JSON.parse(await X.kit(['metrics', '--json'])).findings.find((x) => x.kind === 'artificial-waits');
  assert.match(f.detail, new RegExp(`; ${behind} more behind a real wait, and ${withheld} tickets withheld because of claims that don't fit main$`));
});

test('edges: an entry judged again starts a new search; a saved commit main no longer has is not used; empty and doubled touches; a planned dependency\'s new place', async () => {
  const Y = project('stale-waits-edges'), M = Y.M, day = (d) => sec(M.iso(d));
  const since = (W, id) => W.get(id).waits.find((w) => w.kind === 'stale-path')?.since;
  M.commit(0, { 'web/a.mjs': many(letters), 'web/b.mjs': many(letters), 'web/m.mjs': fn('mover') + fn('stay'), 'web/s.mjs': fn('s'), 'web/c.mjs': fn('c'), 'web/e.mjs': fn('e') });
  const lost = M.commit(0.5, { 'web/e.mjs': null });
  const early = Y.ticket(1, 'w-10-early', 'one', ['web/e.mjs', 'web/s.mjs']); // gone before it was written
  Y.ticket(1, 'w-01-judged', 'one', ['web/a.mjs']);
  Y.ticket(1, 'w-09-edited', 'one', ['web/c.mjs', 'web/s.mjs']);
  Y.ticket(1, 'w-02-lost', 'one', ['web/b.mjs']);
  Y.ticket(1, 'w-03-none', 'two', []);
  Y.ticket(2, 'w-04-none', 'one', ['web/s.mjs'], { depends_on: ['w-03-none'] });
  Y.ticket(2, 'w-11-none', 'one', [], { depends_on: ['w-05-twice'] });
  Y.ticket(2, 'w-12-null', 'one', ['web/s.mjs'], { depends_on: ['w-13-null'] });
  Y.ticket(1, 'w-13-null', 'two', ['web/s.mjs']);
  Y.set(3, 'w-13-null', { touches: null });
  Y.ticket(1, 'w-05-twice', 'two', ['web/s.mjs', 'web/s.mjs']);
  Y.ticket(2, 'w-06-twice', 'one', ['web/s.mjs', 'web/s.mjs'], { depends_on: ['w-05-twice'] });
  Y.ticket(1, 'w-07-plans', 'two', ['web/m.mjs#mover']);
  Y.phases(2, 'w-07-plans', 'starting', 'spec');
  Y.ticket(2, 'w-08-waits', 'one', ['web/m.mjs#mover'], { depends_on: ['w-07-plans'] });
  M.commit(3, { 'web/a.mjs': "export * from './a1.mjs';\n", 'web/a1.mjs': many(letters), 'web/b.mjs': "export * from './b1.mjs';\n", 'web/b1.mjs': many(letters), 'web/c.mjs': null });
  M.commit(4, { 'web/m.mjs': fn('stay'), 'web/m2.mjs': fn('mover') });
  Y.set(5, 'w-08-waits', { touches: ['web/m2.mjs#mover'] });
  const W = await settled(Y);
  assert.deepEqual(['w-01-judged', 'w-02-lost', 'w-09-edited', 'w-10-early'].map((id) => since(W, id)), [day(3), day(3), day(3), early]);
  for (const [id, dep] of [['w-04-none', 'w-03-none'], ['w-11-none', 'w-05-twice']]) assert.deepEqual(short(W.get(id)), [`real dependency ${dep}`]);
  assert.deepEqual([short(W.get('w-12-null')), W.get('w-13-null').waits], [['artificial stale-edge w-13-null'], []], 'it claims nothing any more');
  const bare = (x) => x.replace(/\b(w|web)-\d+-\w+/g, 'T').replace(/(web|src)\/[\w./]+/g, 'F');
  const fake = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(fs.readFileSync(path.join(root, 'test/contracts/wait-class.md'), 'utf8'))[1]).tickets.flatMap((t) => t.waits);
  const said = new Set([...R.values(), ...W.values()].flatMap((t) => t.waits.map((w) => `${w.kind}: ${bare(w.words)}`)));
  for (const w of fake.filter((x) => ['stale-path', 'stale-edge', 'wide-claim'].includes(x.kind))) assert.ok(said.has(`${w.kind}: ${bare(w.words)}`), `the contract's fake has the words waits writes: ${w.words}`);
  assert.deepEqual(short(W.get('w-06-twice')), ['artificial order-edge w-05-twice'], 'one wait, however often an entry is written');
  assert.deepEqual(short(W.get('w-08-waits')), ['artificial order-edge w-07-plans'], 'it moved to where the waiter claims it');
  const file = sinceFile(M), saved = JSON.parse(fs.readFileSync(file, 'utf8')), keyOf = (id) => Object.keys(saved.found).find((k) => k.includes(id));
  saved.found[keyOf('w-02-lost')] = { landing: 'f'.repeat(40) };
  saved.found[keyOf('w-01-judged')] = { fit: null, unfit: saved.found[keyOf('w-01-judged')].landing }; // a search half done
  fs.writeFileSync(file, JSON.stringify(saved));
  M.judge(6, 'w-01-judged', 'entry:web/a.mjs', M.F.g(['rev-parse', 'HEAD'], M.root)); // right as it is now
  Y.set(6, 'w-09-edited', { touches: ['web/s.mjs'] });
  const back = Y.set(7, 'w-09-edited', { touches: ['web/c.mjs', 'web/s.mjs'] });
  M.judge(6, 'w-10-early', 'entry:web/e.mjs', lost); // to be made again: right at the very commit it was written at
  M.commit(7, { 'web/e.mjs': fn('e') });
  M.commit(8, { 'web/a.mjs': null, 'web/e.mjs': null });
  const N = await settled(Y);
  assert.deepEqual(['w-01-judged', 'w-02-lost', 'w-09-edited', 'w-10-early'].map((id) => since(N, id)), [day(8), day(3), back, day(8)]);
});

test('grace: an artificial wait behind a real one is counted once it is 6 h old, as the count\'s own are', async () => {
  const Y = project('stale-waits-grace'), M = Y.M;
  M.commit(0, { 'web/o.mjs': fn('o'), 'web/a.mjs': fn('a'), 'web/b.mjs': fn('b') });
  M.commit(1, { 'web/a.mjs': null, 'web/b.mjs': null });
  Y.ticket(2, 'w-01-dep', 'one', ['web/o.mjs']);
  const ago = (minutes) => (Date.now() - minutes * 60000 - Date.parse(M.iso(0))) / 86400000;
  Y.ticket(ago(10), 'w-02-young', 'one', ['web/a.mjs'], { depends_on: ['w-01-dep'] });
  assert.deepEqual(short((await Y.waits()).get('w-02-young')), ['artificial stale-path w-02-young', 'real dependency w-01-dep']);
  const count = () => Y.kit(['waits', '--artificial', '--count']);
  assert.match(await count(), /^0 more artificial waits past the grace behind a real one; 1 ticket withheld because its claims don't fit main\n0$/);
  Y.ticket(3, 'w-03-old', 'one', ['web/a.mjs', 'web/b.mjs'], { depends_on: ['w-01-dep'] }); // two waits of one kind: one, as the count has them
  assert.match(await count(), /^1 more artificial wait past the grace behind a real one; 2 tickets withheld because their claims don't fit main\n0$/);
});

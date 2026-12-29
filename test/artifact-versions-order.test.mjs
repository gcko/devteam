// An artifact's versions in one list (kit-947): one entry per distinct page content, keyed by its
// fingerprint, ordered strictly by time, newest first, each dated by the change that made it; a
// draft that only copies main's landed or an earlier version is no version and no Library draft.
// The Library's and the viewer's side is in artifact-versions-order.library.test.mjs, pages deleted on main in
// artifact-versions-order.deleted.test.mjs (kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { threadsFixture, write } from './lib/kit.mjs';
import { cleanup } from './lib/chrome.mjs';
import { ARTIFACTS_REL, page, gitAt, putIn, touchAll, landAt, wtDir, draftAt, versions, treeFps, remoteBranch, gitSpy } from './lib/kit-2299-artifact-versions-order.mjs';

const ISO = (d) => new Date(d).toISOString();
const nonIncreasing = (vs) => vs.every((v, i) => i === 0 || Date.parse(vs[i - 1].time) >= Date.parse(v.time));

test('one list, strictly by time, newest first, whatever the kind', (t) => {
  const F = threadsFixture('order-o1');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const v2 = landAt(F, 'order-mock', page(2), '2026-03-01T00:00:00Z');
  // a draft whose page last changed between the two, its files touched now (a fresh checkout)
  draftAt(F, 'demo-01-draft', 'order-mock', page('d'), '2026-02-01T00:00:00Z');
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => [v.kind, v.kind === 'draft' ? v.at : v.commit]), [['landed', v2.commit], ['draft', 'demo-01-draft'], ['earlier', v1.commit]], 'O1: landed (March), the draft (February), earlier (January)');
  assert.ok(nonIncreasing(vs), 'O1: newest first');
});

test('times compare as instants, not text: a commit in another time zone sorts by when it was made', (t) => {
  const F = threadsFixture('order-o1b');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  // 03:00 at +05:00 is 22:00 UTC the day before: older than the draft, though its text sorts after
  const v2 = landAt(F, 'order-mock', page(2), '2026-02-01T03:00:00+05:00');
  assert.match(gitAt(F.old, null, ['log', '-1', '--format=%cI', v2.commit]), /\+05:00$/, 'git keeps the offset');
  draftAt(F, 'demo-01-draft', 'order-mock', page('d'), '2026-02-01T00:00:00Z');
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => [v.kind, v.kind === 'draft' ? v.at : v.commit]), [['draft', 'demo-01-draft'], ['landed', v2.commit], ['earlier', v1.commit]], 'O1b: the draft (00:00Z) above landed (22:00Z the day before)');
});

test('A -> B -> A on main: one A entry, landed, dated by its first commit', (t) => {
  const F = threadsFixture('order-o2');
  cleanup(t)(() => F.done());
  const A1 = landAt(F, 'order-mock', page('A'), '2026-01-01T00:00:00Z');
  const B = landAt(F, 'order-mock', page('B'), '2026-02-01T00:00:00Z');
  const A2 = landAt(F, 'order-mock', page('A'), '2026-03-01T00:00:00Z');
  assert.equal(A2.tree, A1.tree, 'the same files, the same tree');
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => [v.kind, v.tree, v.commit, Date.parse(v.time)]), [['earlier', B.tree, B.commit, Date.parse(B.when)], ['landed', A1.tree, A1.commit, Date.parse(A1.when)]], 'O2: B, then A landed at its first commit');
});

test('landed is chosen by fingerprint: A back on main under another tree id (a mode change) is the one landed A', (t) => {
  const F = threadsFixture('order-landed-fp');
  cleanup(t)(() => F.done());
  const A1 = landAt(F, 'order-mock', page('A'), '2026-01-01T00:00:00Z');
  const B = landAt(F, 'order-mock', page('B'), '2026-02-01T00:00:00Z');
  // A's bytes again, index.html executable: the same fingerprint (paths and blobs), another tree id
  const dir = path.join(F.old, ARTIFACTS_REL, 'order-mock');
  fs.rmSync(dir, { recursive: true, force: true });
  putIn(dir, page('A'));
  fs.chmodSync(path.join(dir, 'index.html'), 0o755);
  gitAt(F.old, '2026-03-01T00:00:00Z', ['add', '-A', dir]);
  gitAt(F.old, '2026-03-01T00:00:00Z', ['commit', '-qm', 'order-mock: A, executable']);
  gitAt(F.old, null, ['push', '-q', 'origin', 'main']);
  const now = gitAt(F.old, null, ['rev-parse', `HEAD:${ARTIFACTS_REL}/order-mock`]);
  assert.notEqual(now, A1.tree, 'another tree id');
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => [v.kind, v.tree, v.commit]), [['earlier', B.tree, B.commit], ['landed', now, A1.commit]], 'one A entry, landed (main\'s tree now), at A\'s first commit');
});

test('a draft is dated by committer time, not author time (a rebased page is dated by its rebase)', (t) => {
  const F = threadsFixture('order-committer');
  cleanup(t)(() => F.done());
  landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const root = path.join(F.old, '.worktrees', 'demo-08-rebased');
  putIn(wtDir(F, 'demo-08-rebased', 'order-mock'), page('rebased'));
  gitAt(root, null, ['init', '-q']);
  gitAt(root, null, ['add', '-A']);
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'rebased'], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: '2026-02-10T00:00:00Z', GIT_COMMITTER_DATE: '2026-04-01T00:00:00Z' } });
  touchAll(wtDir(F, 'demo-08-rebased', 'order-mock'), new Date());
  const d = versions(F, 'order-mock').find((v) => v.kind === 'draft');
  assert.equal(d?.time, ISO('2026-04-01T00:00:00Z'), 'the committer time (April), not the author time (February)');
});

test('each entry carries its fingerprint, describe\'s, and a main tree\'s is kept in run/cache by tree id', (t) => {
  const F = threadsFixture('order-o3');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const v2 = landAt(F, 'order-mock', page(2), '2026-02-01T00:00:00Z');
  const fpOf = (at) => JSON.parse(F.owner(['artifact', 'describe', 'order-mock', '--at', at, '--json'])).fp;
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => v.fp), [fpOf(`tree:${v2.tree}`), fpOf(`tree:${v1.tree}`)], 'O3: each main entry\'s fp is describe\'s for its tree');
  const kept = treeFps(F);
  assert.deepEqual([kept[v2.tree], kept[v1.tree]], [vs[0].fp, vs[1].fp], 'O3b: kept in run/cache by tree id');
});

test('a worktree draft is dated by its page\'s own last change, never the branch head', (t) => {
  const F = threadsFixture('order-o5');
  cleanup(t)(() => F.done());
  landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  // the page committed in February, an unrelated file in April (the head), every file touched now
  const root = draftAt(F, 'demo-01-draft', 'order-mock', page('d'), '2026-02-10T00:00:00Z');
  write(path.join(root, 'other.txt'), 'not the artifact');
  gitAt(root, '2026-04-01T00:00:00Z', ['add', 'other.txt']);
  gitAt(root, '2026-04-01T00:00:00Z', ['commit', '-qm', 'unrelated']);
  const dir = wtDir(F, 'demo-01-draft', 'order-mock');
  touchAll(dir, new Date());
  let d = versions(F, 'order-mock').find((v) => v.kind === 'draft');
  assert.equal(d.time, ISO('2026-02-10T00:00:00Z'), 'O5: the commit that changed the folder, not the head (April) nor the files\' time (now)');
  // uncommitted changes there: the folder's newest file time
  write(path.join(dir, 'index.html'), 'edited, not committed');
  touchAll(dir, new Date('2026-05-01T00:00:00Z'));
  fs.utimesSync(path.join(dir, 'index.html'), new Date('2026-05-03T00:00:00Z'), new Date('2026-05-03T00:00:00Z'));
  d = versions(F, 'order-mock').find((v) => v.kind === 'draft');
  assert.equal(d.time, ISO('2026-05-03T00:00:00Z'), 'O6: uncommitted, the newest file time');
});

test('a branch draft from another machine is dated by its folder\'s last change, not its tip', (t) => {
  const F = threadsFixture('order-o7');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const tip = remoteBranch(F, 'ticket/far-02', v1.commit, '2026-03-01T00:00:00Z', '2026-05-01T00:00:00Z');
  const r = versions(F, 'far-mock').find((v) => v.at === 'origin:ticket/far-02');
  assert.deepEqual([r?.time, r?.commit], [ISO('2026-03-01T00:00:00Z'), tip], 'O7: dated by the commit that changed far-mock, still served from the tip');
});

test('a draft\'s last-change time is kept by its head: a second versions read runs no one-commit git log', (t) => {
  const F = threadsFixture('order-o12');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  remoteBranch(F, 'ticket/far-02', v1.commit, '2026-03-01T00:00:00Z', '2026-05-01T00:00:00Z');
  draftAt(F, 'kit-103-checkout', 'order-mock', page('checkout'), '2026-03-05T00:00:00Z');
  const run = gitSpy(F);
  // the branch tip's, and the clean checkout's HEAD's
  const one = (c) => /^log\b/.test(c) && /(^|\s)(-1|-n\s?1|--max-count[=\s]1)(\s|$)/.test(c);
  for (const slug of ['far-mock', 'order-mock']) {
    const firstRead = run(['artifact', 'versions', slug, '--json']);
    assert.ok(firstRead.calls.some(one), `${slug}: the first read asks git for the folder's last change`);
    const again = run(['artifact', 'versions', slug, '--json']);
    assert.deepEqual(again.calls.filter(one), [], `O12: ${slug}: no one-commit git log on a second versions read with nothing changed`);
  }
});

test('the cap keeps landed: A, 200 other pages, then A again', (t) => {
  const F = threadsFixture('order-cap');
  cleanup(t)(() => F.done());
  const dir = path.join(F.old, ARTIFACTS_REL, 'cap-mock');
  const at = (i) => new Date(Date.UTC(2026, 0, 1) + i * 3600 * 1000).toISOString();
  // one push at the end: 202 commits, each an hour after the last
  const commit = (n, i) => { fs.rmSync(dir, { recursive: true, force: true }); putIn(dir, page(n)); gitAt(F.old, at(i), ['add', '-A', dir]); gitAt(F.old, at(i), ['commit', '-qm', `cap-mock ${n}`]); };
  commit('A', 0);
  for (let i = 1; i <= 200; i++) commit(`x${i}`, i);
  commit('A', 201);
  gitAt(F.old, null, ['push', '-q', 'origin', 'main']);
  const r = JSON.parse(F.owner(['artifact', 'versions', 'cap-mock', '--json']));
  assert.equal(r.versions.length, 200);
  assert.equal(r.truncated, true);
  assert.deepEqual([r.versions.at(-1).kind, Date.parse(r.versions.at(-1).time)], ['landed', Date.parse(at(0))], 'landed, dated by its first commit, kept at the end');
  assert.ok(nonIncreasing(r.versions), 'newest first');
  assert.equal(r.versions[0].time.slice(0, 13), at(200).slice(0, 13), 'the newest other page first');
});

test('a draft whose checkout ignores its folder is dated by its files\' time', (t) => {
  const F = threadsFixture('order-ignored');
  cleanup(t)(() => F.done());
  landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const root = path.join(F.old, '.worktrees', 'demo-07-ignored');
  write(path.join(root, 'other.txt'), 'not the artifact');
  gitAt(root, null, ['init', '-q']);
  gitAt(root, '2026-04-01T00:00:00Z', ['add', 'other.txt']);
  gitAt(root, '2026-04-01T00:00:00Z', ['commit', '-qm', 'unrelated']);
  write(path.join(root, '.git/info/exclude'), 'docs/\n');
  putIn(wtDir(F, 'demo-07-ignored', 'order-mock'), page('ignored'));
  touchAll(wtDir(F, 'demo-07-ignored', 'order-mock'), new Date('2026-06-01T00:00:00Z'));
  const d = versions(F, 'order-mock').find((v) => v.kind === 'draft');
  assert.equal(d?.time, ISO('2026-06-01T00:00:00Z'), 'a clean status and no commit for the folder: its files\' newest time');
});

test('help says the order the list has: one list, newest first', (t) => {
  const F = threadsFixture('order-help');
  cleanup(t)(() => F.done());
  const line = F.owner(['help']).split('\n').find((l) => /^\s*artifact versions <slug>/.test(l));
  assert.match(line ?? '', /one list, newest first/, 'H1: artifact versions in help says one list, newest first');
  assert.doesNotMatch(line ?? '', /drafts, main's, then earlier/, 'H1: not the drafts-first order');
});

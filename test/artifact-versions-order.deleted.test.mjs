// An artifact's versions (kit-947) once its page is deleted on main: a restored page is a draft again, a leftover
// copy stays hidden (split from artifact-versions-order.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { threadsFixture, write } from './lib/kit.mjs';
import { cleanup } from './lib/chrome.mjs';
import { ARTIFACTS_REL, page, gitAt, putIn, touchAll, landAt, wtDir, draftAt, plainCopy } from './lib/kit-2299-artifact-versions-order.mjs';

// kit-949: a page deleted on main. A worktree is a linked checkout of main's repo (git worktree add),
// as a ticket's is; `at` names the commit it starts from
function linkedAt(F, name, at) {
  const root = path.join(F.old, '.worktrees', name);
  gitAt(F.old, null, ['worktree', 'add', '-q', '-b', `wt-${name}`, root, at]);
  return root;
}
// main lands A, then deletes it: A's commit and the deletion's
function landThenDelete(F) {
  const A = landAt(F, 'gone-mock', page('A'), '2026-01-01T00:00:00Z');
  gitAt(F.old, '2026-02-01T00:00:00Z', ['rm', '-rq', `${ARTIFACTS_REL}/gone-mock`]);
  gitAt(F.old, '2026-02-01T00:00:00Z', ['commit', '-qm', 'gone-mock deleted']);
  gitAt(F.old, null, ['push', '-q', 'origin', 'main']);
  return { A, deleted: gitAt(F.old, null, ['rev-parse', 'HEAD']) };
}
const libRows = (F, slug) => JSON.parse(F.owner(['dashboard-data'])).library.artifacts.filter((a) => a.slug === slug).map((a) => a.at).sort();

test('a page deleted on main: a worktree restoring it in a commit of its own is a draft again', (t) => {
  const F = threadsFixture('order-restore');
  cleanup(t)(() => F.done());
  const { A, deleted } = landThenDelete(F);
  const root = linkedAt(F, 'kit-201-restore', deleted);
  gitAt(root, null, ['checkout', A.commit, '--', `${ARTIFACTS_REL}/gone-mock`]);
  gitAt(root, '2026-03-01T00:00:00Z', ['commit', '-qm', 'gone-mock back']);
  assert.equal(gitAt(F.old, null, ['rev-parse', `wt-kit-201-restore:${ARTIFACTS_REL}/gone-mock`]), A.tree, 'the restore is A\'s own tree');
  assert.deepEqual(libRows(F, 'gone-mock'), ['kit-201-restore'], 'R1: the restoring worktree is listed as a draft');
});

test('a page deleted on main: a worktree restoring it, not yet committed, is a draft again', (t) => {
  const F = threadsFixture('order-restore-wip');
  cleanup(t)(() => F.done());
  const { A, deleted } = landThenDelete(F);
  const root = linkedAt(F, 'kit-202-restore-wip', deleted);
  putIn(path.join(root, ARTIFACTS_REL, 'gone-mock'), page('A'));
  assert.equal(gitAt(F.old, null, ['rev-parse', `${A.commit}:${ARTIFACTS_REL}/gone-mock`]), A.tree);
  assert.deepEqual(libRows(F, 'gone-mock'), ['kit-202-restore-wip'], 'R2: the uncommitted restore is listed as a draft');
});

test('a page deleted on main: a worktree behind the deletion stays hidden', (t) => {
  const F = threadsFixture('order-stale-gone');
  cleanup(t)(() => F.done());
  const { A } = landThenDelete(F);
  // a branch left from before the deletion, its page made only by main's commit
  linkedAt(F, 'kit-203-stale', A.commit);
  touchAll(wtDir(F, 'kit-203-stale', 'gone-mock'), new Date());
  assert.deepEqual(libRows(F, 'gone-mock'), [], 'R3: a stale copy of the deleted page is no draft');
});

test('a page deleted on main: a plain folder holding a copy, which git can\'t vouch for, is a draft', (t) => {
  const F = threadsFixture('order-plain-gone');
  cleanup(t)(() => F.done());
  landThenDelete(F);
  plainCopy(F, 'kit-204-plain', 'gone-mock', page('A'));
  assert.deepEqual(libRows(F, 'gone-mock'), ['kit-204-plain'], 'R4: a plain folder\'s copy is listed');
});

test('a page deleted on main: a squash-merged branch\'s leftover worktree stays hidden', (t) => {
  const F = threadsFixture('order-squashed-gone');
  cleanup(t)(() => F.done());
  const base = gitAt(F.old, null, ['rev-parse', 'HEAD']);
  // the branch makes A in its own commit; main lands A's bytes in another commit (a squash), then deletes it
  const root = linkedAt(F, 'kit-205-squashed', base);
  putIn(path.join(root, ARTIFACTS_REL, 'gone-mock'), page('A'));
  gitAt(root, '2026-01-01T00:00:00Z', ['add', '-A', ARTIFACTS_REL]);
  gitAt(root, '2026-01-01T00:00:00Z', ['commit', '-qm', 'gone-mock on the branch']);
  landThenDelete(F);
  assert.equal(gitAt(F.old, null, ['branch', '--list', 'main', '--contains', 'wt-kit-205-squashed']), '', 'the branch\'s commit is not on main');
  assert.deepEqual(libRows(F, 'gone-mock'), [], 'X1: a squash-merged branch\'s copy of the deleted page is no draft');
});

test('a page deleted on main: a copy in a checkout of another repo, which git can\'t vouch for, is a draft', (t) => {
  const F = threadsFixture('order-other-repo-gone');
  cleanup(t)(() => F.done());
  landThenDelete(F);
  draftAt(F, 'kit-206-other-repo', 'gone-mock', page('A'), '2026-03-01T00:00:00Z');
  assert.deepEqual(libRows(F, 'gone-mock'), ['kit-206-other-repo'], 'R5: a copy in another repo\'s checkout is listed');
});

test('a page deleted on main in a merge\'s resolution: a worktree behind it stays hidden', (t) => {
  const F = threadsFixture('order-merge-gone');
  cleanup(t)(() => F.done());
  const base = gitAt(F.old, null, ['rev-parse', 'HEAD']);
  const A = landAt(F, 'gone-mock', page('A'), '2026-01-01T00:00:00Z');
  // a side branch from before A, never holding the folder, merged into main with the folder removed
  gitAt(F.old, null, ['branch', 'side', base]);
  const side = linkedAt(F, 'kit-207-side', 'side');
  write(path.join(side, 'side.txt'), 'side work');
  gitAt(side, '2026-01-15T00:00:00Z', ['add', 'side.txt']);
  gitAt(side, '2026-01-15T00:00:00Z', ['commit', '-qm', 'side work']);
  gitAt(F.old, null, ['merge', '-q', '--no-commit', '--no-ff', 'wt-kit-207-side']);
  gitAt(F.old, null, ['rm', '-rq', `${ARTIFACTS_REL}/gone-mock`]);
  gitAt(F.old, '2026-02-01T00:00:00Z', ['commit', '-qm', 'merge side, gone-mock removed']);
  gitAt(F.old, null, ['push', '-q', 'origin', 'main']);
  gitAt(F.old, null, ['worktree', 'remove', '--force', side]);
  linkedAt(F, 'kit-208-stale', A.commit);
  assert.deepEqual(libRows(F, 'gone-mock'), [], 'X2: a copy behind a deletion made in a merge is no draft');
});

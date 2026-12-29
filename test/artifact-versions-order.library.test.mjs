// An artifact's versions (kit-947) as the Library and the viewer show them: a copy of main's landed or an earlier
// version is no draft, and the viewer's list is in order (split from artifact-versions-order.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { threadsFixture } from './lib/kit.mjs';
import { cleanup } from './lib/chrome.mjs';
import { CHROME, versOn, cardTitle, frameIs, LIST_OPEN, OPTS, VERS, VERS_WT } from './lib/dashboard-library-fixture.mjs';
import { ARTIFACTS_REL, page, gitAt, putIn, touchAll, landAt, draftAt, plainCopy, versions, treeFps, remoteBranch, gitSpy } from './lib/kit-2299-artifact-versions-order.mjs';

test('byte-identical copies collapse: one entry per content, at the copy made first; none for a copy of main\'s', (t) => {
  const F = threadsFixture('order-o4');
  cleanup(t)(() => F.done());
  const B = landAt(F, 'order-mock', page('B'), '2026-01-01T00:00:00Z');
  const A = landAt(F, 'order-mock', page('A'), '2026-02-01T00:00:00Z');
  // two worktrees hold B (an earlier main version), one holds A (landed), two hold the same new page D
  plainCopy(F, 'demo-02-b', 'order-mock', page('B'));
  draftAt(F, 'demo-03-b', 'order-mock', page('B'), '2026-04-01T00:00:00Z');
  plainCopy(F, 'demo-04-a', 'order-mock', page('A'));
  draftAt(F, 'demo-05-d', 'order-mock', page('D'), '2026-04-10T00:00:00Z');
  draftAt(F, 'demo-06-d', 'order-mock', page('D'), '2026-04-05T00:00:00Z');
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => [v.kind, v.at, Date.parse(v.time)]), [['draft', 'demo-06-d', Date.parse('2026-04-05T00:00:00Z')], ['landed', `tree:${A.tree}`, Date.parse(A.when)], ['earlier', `tree:${B.tree}`, Date.parse(B.when)]], 'O4: one D entry, at the copy made first; no entry for a copy of B or A');
});

test('21 worktrees holding main\'s or an older main copy and one real draft: the draft and main\'s versions', (t) => {
  const F = threadsFixture('order-o8');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const v2 = landAt(F, 'order-mock', page(2), '2026-02-01T00:00:00Z');
  for (let i = 1; i <= 21; i++) plainCopy(F, `kit-${100 + i}-other`, 'order-mock', page(i % 2 ? 1 : 2));
  plainCopy(F, 'kit-200-real', 'order-mock', page('real'));
  const vs = versions(F, 'order-mock');
  assert.deepEqual(vs.map((v) => [v.kind, v.kind === 'draft' ? v.at : v.commit]), [['draft', 'kit-200-real'], ['landed', v2.commit], ['earlier', v1.commit]], 'O8: the real draft and main\'s two versions');
});

test('the Library lists no copy of main\'s landed or an earlier version as a draft', (t) => {
  const F = threadsFixture('order-o9');
  cleanup(t)(() => F.done());
  landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  landAt(F, 'order-mock', page(2), '2026-02-01T00:00:00Z');
  plainCopy(F, 'kit-101-old', 'order-mock', page(1));
  plainCopy(F, 'kit-102-landed', 'order-mock', page(2));
  plainCopy(F, 'kit-103-real', 'order-mock', page('real'));
  // dashboard-data is the child each /api/data build runs (the dashboard's dashboardData)
  const lib = JSON.parse(F.owner(['dashboard-data'])).library.artifacts.filter((a) => a.slug === 'order-mock');
  assert.deepEqual(lib.map((a) => a.at).sort(), ['kit-103-real', 'main'], 'O9: the Library row opens main; no Draft row for a stale copy');
});

test('main moving refreshes the drop: a copy listed while main lacks it goes once main has had it', (t) => {
  const F = threadsFixture('order-moved');
  cleanup(t)(() => F.done());
  landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  plainCopy(F, 'kit-101-x', 'order-mock', page('X'));
  const rows = () => JSON.parse(F.owner(['dashboard-data'])).library.artifacts.filter((a) => a.slug === 'order-mock').map((a) => a.at).sort();
  assert.deepEqual(rows(), ['kit-101-x', 'main'], 'X is a draft while main never had it');
  // main lands X, then Y: X is an earlier version now, not landed
  landAt(F, 'order-mock', page('X'), '2026-02-01T00:00:00Z');
  landAt(F, 'order-mock', page('Y'), '2026-03-01T00:00:00Z');
  assert.deepEqual(rows(), ['main'], 'main moved: the copy of its earlier X is no draft');
});

test('a branch from another machine holding a copy of an earlier main version is no draft, even under another tree id', (t) => {
  const F = threadsFixture('order-remote-copy');
  cleanup(t)(() => F.done());
  landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const v2 = landAt(F, 'order-mock', page(2), '2026-02-01T00:00:00Z');
  // v1's bytes with index.html executable: the same fingerprint (paths and blobs), another tree id
  const side = path.join(path.dirname(F.old), 'order-copy');
  gitAt(F.old, null, ['worktree', 'add', '-q', '-b', 'order-copy', side, v2.commit]);
  const dir = path.join(side, ARTIFACTS_REL, 'order-mock');
  putIn(dir, page(1));
  fs.chmodSync(path.join(dir, 'index.html'), 0o755);
  gitAt(side, '2026-03-01T00:00:00Z', ['add', '-A']);
  gitAt(side, '2026-03-01T00:00:00Z', ['commit', '-qm', 'order-mock back to v1, executable']);
  const tip = gitAt(side, null, ['rev-parse', 'HEAD']);
  gitAt(F.old, null, ['update-ref', 'refs/devteam-remote/ticket/copy-01', tip]);
  gitAt(F.old, null, ['worktree', 'remove', '--force', side]);
  gitAt(F.old, null, ['branch', '-qD', 'order-copy']);
  const v1tree = gitAt(F.old, null, ['rev-parse', `HEAD~1:${ARTIFACTS_REL}/order-mock`]);
  assert.notEqual(gitAt(F.old, null, ['rev-parse', `${tip}:${ARTIFACTS_REL}/order-mock`]), v1tree, 'another tree id');
  const lib = JSON.parse(F.owner(['dashboard-data'])).library.artifacts.filter((a) => a.slug === 'order-mock').map((a) => a.at);
  assert.deepEqual(lib, ['main'], 'the branch copy of v1 is no draft');
});

test('the drop is kept in run/cache: a second dashboard-data read runs no git log or ls-tree -r for it', (t) => {
  const F = threadsFixture('order-o10');
  cleanup(t)(() => F.done());
  const v1 = landAt(F, 'order-mock', page(1), '2026-01-01T00:00:00Z');
  const v2 = landAt(F, 'order-mock', page(2), '2026-02-01T00:00:00Z');
  plainCopy(F, 'kit-101-other', 'order-mock', page(1));
  plainCopy(F, 'kit-102-real', 'order-mock', page('real'));
  remoteBranch(F, 'ticket/far-02', v1.commit, '2026-03-01T00:00:00Z', '2026-05-01T00:00:00Z');
  draftAt(F, 'kit-103-checkout', 'order-mock', page('checkout'), '2026-03-05T00:00:00Z');
  const run = gitSpy(F);
  const first = run(['dashboard-data']);
  assert.ok(first.calls.length > 0, 'the wrapper saw git');
  assert.equal(typeof treeFps(F)[v2.tree], 'string', 'O10: main\'s tree fingerprint kept by tree id after a Library read');
  const second = run(['dashboard-data']);
  // the drop's git: a log of an artifact's folder, or a recursive ls-tree of a tree id or an artifact
  // (dashboard-data runs other recursive ls-trees, of the kit's own files, every time)
  const lsR = (c) => /^ls-tree\b/.test(c) && /\s-[a-z]*r[a-z]*(\s|$)/.test(c) && (/\s[0-9a-f]{40,64}(\s|$)/.test(c) || c.includes(ARTIFACTS_REL));
  const forDrop = second.calls.filter((c) => (/^log\b/.test(c) && c.includes(ARTIFACTS_REL)) || lsR(c));
  assert.deepEqual(forDrop, [], 'O11: nothing changed, no git log or ls-tree -r for the drop');
  assert.deepEqual(JSON.parse(second.out).library.artifacts.filter((a) => a.slug === 'order-mock').map((a) => a.at).sort(), ['kit-102-real', 'kit-103-checkout', 'main'], 'O11: the same drop, from the cache');
});

test('the viewer\'s version list: each entry\'s date, drafts included', { ...CHROME, timeout: 300000 }, async (t) => {
  const { p, soon, go, made } = await versOn(t);
  await go('#library');
  await soon(`!!document.querySelector(${JSON.stringify(cardTitle(VERS))})`, 'the card');
  await p.click(cardTitle(VERS));
  await soon(frameIs(`/artifact/wt/${VERS_WT}/${VERS}/`), 'the draft in the viewer');
  await p.click('#av-ver');
  await soon(`${LIST_OPEN} && ${OPTS}.length === ${made.versions.length}`, 'the versions listed');
  const opts = await p.ev(OPTS);
  const days = await p.ev(`${JSON.stringify(made.versions.map((v) => v.time))}.map((t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))`);
  assert.equal(opts[0].text, `Draft · live in ${VERS_WT} · ${days[0]}`, 'O13: the draft with its date');
  for (const [i, o] of opts.entries()) assert.ok(o.text.includes(days[i]), `O13: ${o.text} has its date ${days[i]}`);
});

test('the viewer\'s version list: newest at the top, a draft older than main\'s below it', { ...CHROME, timeout: 300000 }, async (t) => {
  const { p, soon, go, made } = await versOn(t);
  // the draft's files an hour older than main's three commits
  touchAll(made.draft, new Date(Date.now() - 3600 * 1000));
  const [, landed, mid, oldest] = made.versions;
  await go('#library');
  await soon(`!!document.querySelector(${JSON.stringify(cardTitle(VERS))})`, 'the card');
  await p.click(cardTitle(VERS));
  await soon(frameIs(`/artifact/wt/${VERS_WT}/${VERS}/`), 'the draft in the viewer');
  await p.click('#av-ver');
  await soon(`${LIST_OPEN} && ${OPTS}.length === ${made.versions.length}`, 'the versions listed');
  assert.deepEqual((await p.ev(OPTS)).map((o) => o.at), ['main', mid.at, oldest.at, VERS_WT], 'O14: by time, the hour-old draft last');
  assert.equal(landed.kind, 'landed');
});

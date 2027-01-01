// merge's pin check (kit-957; kit-sync@2's checks, kit-install@1). Checks are numbered as in the
// ticket's spec (M1 to M9). Each test is a fixture instance (the kit copied in, init, main pushed to a
// bare origin, forge "git", upstream_base v0.100.0, main pinned to 0.100.0) merging chore PRs as the
// supervisor, against test/lib/fake-registry.mjs (a loopback registry, a fake npm first on PATH, and
// statements signed by the fake's own test CA) and a fake upstream of this file's: the kit at v0.100.0,
// v0.101.0 (one governance file changed) and v1.0.0 (the launcher's marker as devteam.mjs's second
// line), all on its main, reached through url.insteadOf in the registry's HOME.
// This part: the manifest and npm's answers, and the pair's exemption.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './lib/kit-1204-merge-pin-check-github.mjs';

const { g, instance, sync, craft, ghPairOf } = await setup();

test('M2 a pin the release answers differently is refused, with and without --approved, sync or not (the pack\'s own manifest)', async () => {
  const I = await instance('m2-manifest');
  const q = I.answered();
  // packs of the test's own at the release, each rightly signed and rightly pinned, so only the manifest is wrong
  for (const [how, edit, why] of [
    ['dependencies', (m) => ({ ...m, dependencies: { a: '1.0.0' } }), /differs from its GitHub release \([^)]*\): the package has dependencies \(dependencies\)/],
    ['name', (m) => ({ ...m, name: '@someone/devteam' }), /differs from its GitHub release \([^)]*\): its package\.json names @someone\/devteam@0\.101\.0/],
    ['no-layout', ({ devteam, ...m }) => m, /differs from its GitHub release \([^)]*\): its package\.json has no devteam\.layout of 1 or 2/],
    ['layout-2', (m) => ({ ...m, devteam: { layout: 2 } }), /differs from its GitHub release \([^)]*\): its package\.json says layout 2, but v0\.101\.0 lacks the launcher's marker/],
  ]) {
    const bytes = craft(edit);
    await I.reg.githubPack('0.101.0', bytes);
    const C = I.pr(`pin-${how}`, { pin: ghPairOf('0.101.0', { bytes }), set: 'v0.101.0' });
    const r = I.dt([...C.args, '--approved', q, '--dry-run']);
    assert.notEqual(r.status, 0, `M2 ${how}: refused (${r.out})`);
    assert.match(r.out, why, `M2 ${how}: refused naming why`);
  }
  await I.reg.githubPack('0.101.0', null);
  assert.equal(g(['for-each-ref', 'refs/devteam-pin'], I.root), '', 'M2 the tag refs are removed after each check');
});

test('M7 the pair is exempt from the sync checks and only the pair: another change still needs the answer', async () => {
  const I = await instance('m7');
  const S = sync(I, 'v0.101.0', { edit: (w) => fs.appendFileSync(path.join(w, 'docs/devteam/process/worker.md'), '\nNot upstream.\n') });
  const r = I.dt([...S.args, '--dry-run']);
  assert.notEqual(r.status, 0, 'M7 refused');
  assert.match(r.out, /covers only a whole newer release: its kit files aren't exactly what upstream changed from v0\.100\.0 to v0\.101\.0; extra docs\/devteam\/process\/worker\.md\. The owner's answer is needed/, 'M7 the other file is named, the pair is not');
  assert.doesNotMatch(r.out.split('\n').find((l) => l.includes('covers only a whole newer release')), /package(-lock)?\.json/, "M7 the sync check doesn't name the pair");
  // the same files as the release, one of them not upstream's byte for byte: the verbatim check names it, and only it
  const J = await instance('m7-bytes');
  const B = sync(J, 'v0.101.0', { edit: (w) => fs.appendFileSync(path.join(w, 'docs/devteam/governance/quality.md'), 'x') });
  const b = J.dt([...B.args, '--dry-run']);
  assert.notEqual(b.status, 0, 'M7 a changed byte: refused');
  const line = b.out.split('\n').find((l) => l.includes('copied verbatim from upstream')) ?? '';
  assert.match(line, /standing approval covers only files copied verbatim from upstream v0\.101\.0; these differ: docs\/devteam\/governance\/quality\.md\. The owner's answer is needed/, 'M7 a changed byte: the file is named');
  assert.doesNotMatch(line, /package(-lock)?\.json/, "M7 a changed byte: the verbatim check doesn't name the pair");
});

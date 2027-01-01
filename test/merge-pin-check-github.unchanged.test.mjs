// merge's pin check for a GitHub-form pin (kit-1055; kit-install@2's checks, kit-sync@2's). Checks are
// numbered as in kit-1055's spec (H1 to H6), apart from test/merge-pin-check.test.mjs's M1 to M9 so
// each file stays under CI's 300 s watchdog. Each test is a fixture instance (the kit copied in, init,
// main pushed to a bare origin, forge "git", upstream_base v0.100.0, main pinned to 0.100.0, its
// package_source as the test sets it) merging chore PRs as the supervisor, --dry-run only, against
// test/lib/fake-registry.mjs (a loopback registry and the fake GitHub on the same port, a fake npm first
// on PATH, and statements signed by the fake's own test CA) and a fake upstream of this file's: the kit
// at v0.100.0, v0.101.0 (one governance file changed) and v1.0.0 (the launcher's marker as
// devteam.mjs's second line), all on its main, reached through url.insteadOf in the registry's HOME.
// The fixture's helpers are test/merge-pin-check.test.mjs's, with a source option, a pair as mainPin
// and dtAsync.
// This part: an unchanged pin on a launcher sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './lib/kit-1204-merge-pin-check-github.mjs';

const { ghPairOf, instance, sync, asked, mark } = await setup();

test('H5 an unchanged pin on a launcher sync is checked against its GitHub release, whatever main\'s package_source', async () => {
  // main says npm (read as github), and pins 1.0.0 already: checked against the release
  const I = await instance('h5-gh', { source: 'npm', mainPin: '1.0.0', mainBase: 'v0.101.0' });
  const P = sync(I, 'v1.0.0', { pin: undefined });
  let at = mark(I);
  const p = I.dt([...P.args, '--approved', I.answered(), '--dry-run']);
  assert.equal(p.status, 0, `H5 checked (${p.out})`);
  assert.match(p.stdout, /pin: @sanctuarycomputer\/devteam@1\.0\.0 \(layout 2\) is its GitHub release's, with its provenance; it installs before the merge/, 'H5 verified, strict');
  assert.equal(asked(I, at).pack('1.0.0'), 1, 'H5 fetched from the release');
  assert.equal(asked(I, at).views, 0, 'H5 npm view never asked');
  await I.reg.githubFail('digest');
  const d = I.dt([...P.args, '--approved', I.answered(), '--dry-run']);
  assert.notEqual(d.status, 0, 'H5 another digest: refused');
  assert.match(d.out, /its provenance is refused \(digest\)/, 'H5 another digest: named');
  // main pins another repository's release (its upstream_repo changed since): refused naming main's
  // upstream_repo, with nothing fetched from GitHub, though the pin is unchanged
  const K = await instance('h5-repo', { mainPin: ghPairOf('1.0.0', { repo: 'someone-else/devteam' }), mainBase: 'v0.101.0' });
  const R = sync(K, 'v1.0.0', { pin: undefined });
  at = mark(K);
  const k = K.dt([...R.args, '--approved', K.answered(), '--dry-run']);
  assert.notEqual(k.status, 0, `H5 an unchanged pin of another repository: refused (${k.out})`);
  assert.match(k.out, /its pin names the release of someone-else\/devteam, not main's upstream_repo sanctuarycomputer\/devteam/, 'H5 an unchanged pin of another repository: named');
  assert.equal(asked(K, at).github, 0, 'H5 an unchanged pin of another repository: nothing fetched from GitHub');
});

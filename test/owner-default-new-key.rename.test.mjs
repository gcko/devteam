// A release that renames an owner key settings.md sets (owner-default-new-key.test.mjs has the
// other cases): the old key is reported as dropped, in the class the base gave it, and nothing in
// that landing passes as new, so the new name is the owner's too, whatever its default (N9, N9b).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fleetFixture } from './lib/kit.mjs';
import { kitNames } from './lib/kit-line.mjs';
import { kitOf, merge, onMain } from './lib/kit-1205-owner-default-drift.mjs';
import { release, renameOwned } from './lib/owner-default-new-key.mjs';

test('N9: a release that renames an owner key settings.md sets (merge_admin_v2, Merge_admin, merge-admin-v2) is the owner\'s, naming the dropped key', () => {
  for (const name of ['merge_admin_v2', 'Merge_admin', 'merge-admin-v2']) {
    const F = fleetFixture(`newkey-rename-${name.replace(/_/g, '-').toLowerCase()}`);
    try {
      // the base kit never names the new name, so only the dropped-key guard keeps it the owner's
      assert.ok(!kitNames(kitOf(F.old), new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`)), `the kit never names ${name}`);
      const sync = release(F, null, renameOwned(name));
      onMain(F, (j) => { j.merge_admin = true; });
      sync();
      const r = merge(F, 'devteam-sync-v0.3.0');
      assert.notEqual(r.status, 0, `${name}: refused: ${r.text}`);
      assert.match(r.text, /changes owner settings: settings\.md sets merge_admin, which this kit no longer has as an owner setting \(governance-edit\)/, name);
      assert.match(r.text, new RegExp(`${name.replace(/[-_]/g, '[-_]')}'s default changes from none to false`), name);
    } finally { F.done(); }
  }
});

test('N9b: a rename to a null-default name is still the owner\'s: the dropped key holds the new one back', () => {
  // without the dropped-key gate the new name (null, never named) would pass as new
  const F = fleetFixture('newkey-rename-null');
  try {
    const sync = release(F, null, renameOwned('merge_admin_v2', null));
    onMain(F, (j) => { j.merge_admin = true; });
    sync();
    const r = merge(F, 'devteam-sync-v0.3.0');
    assert.notEqual(r.status, 0, `refused: ${r.text}`);
    assert.match(r.text, /settings\.md sets merge_admin, which this kit no longer has as an owner setting \(governance-edit\)/);
    assert.match(r.text, /merge_admin_v2's default changes from none to null, and settings\.md leaves it unset \(governance-edit\)/);
  } finally { F.done(); }
});


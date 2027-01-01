// package pin's rules that no source changes (kit-955; kit-2284 left GitHub as the only one): the name comes
// from main's settings, and a tag or a repository it can't use is refused with the pin's line.
// Checks keep the numbers of the ticket that made them (C2, C6). The release is test/lib/fake-registry.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startFakeRegistry, NAME } from './lib/fake-registry.mjs';
import { setup } from './lib/kit-1204-package-pin.mjs';

const { scratch, PAIR, instance } = await setup();

test('C2 package_name is read from main\'s settings, never the working tree\'s', async () => {
  const I = instance('c2');
  const reg = await startFakeRegistry();
  try {
    const env = reg.env(I.clean);
    // a working-tree name not on main is not read
    I.settle('package_name', '@acme/devteam');
    let r = I.dt(['package', 'pin', 'v0.101.0'], env);
    assert.equal(r.status, 0, `C2 a working-tree name: exit 0 (${r.stderr})`);
    assert.match(r.stdout, new RegExp(`pinned ${NAME}@0\\.101\\.0`), 'C2 the name pinned is main\'s, not the working tree\'s');
    // committed on main, its pack is the one asked for
    I.g(['commit', '-qam', 'package_name']);
    I.g(['push', '-q', 'origin', 'main']);
    for (const f of PAIR) fs.rmSync(path.join(I.kitDir, f));
    const before = reg.requests().length;
    r = I.dt(['package', 'pin', 'v0.101.0'], env);
    assert.equal(reg.requests()[before]?.url, '/sanctuarycomputer/devteam/releases/download/v0.101.0/acme-devteam-0.101.0.tgz', 'C2 the release is asked for main\'s package_name');
    assert.equal(r.status, 0, 'C2 an unpublished name is a skip');
    assert.deepEqual(I.pair(), { 'package.json': null, 'package-lock.json': null }, 'C2 nothing written');
  } finally { await reg.close(); }
});

test('C6 a tag that is not vX.Y.Z exits 1, fetches nothing and writes nothing', async () => {
  const I = instance('c6');
  const reg = await startFakeRegistry();
  try {
    for (const tag of ['0.101.0', 'v0.101', 'v01.0.0', 'v0.101.0-rc.1', 'v0.101.0 ', 'V0.101.0', 'latest']) {
      const r = I.dt(['package', 'pin', tag], reg.env(I.clean));
      assert.equal(r.status, 1, `C6 ${JSON.stringify(tag)}: exit 1`);
      assert.match(r.stderr, /is not a release tag vX\.Y\.Z/, `C6 ${JSON.stringify(tag)}: says why`);
    }
    // run from another git repo (a link's checkout has a docs/devteam too): refused, nothing written anywhere
    const other = scratch('other-repo');
    execFileSync('git', ['init', '-q', '-b', 'main', other]);
    fs.mkdirSync(path.join(other, 'docs', 'devteam'), { recursive: true });
    const o = I.dt(['package', 'pin', 'v0.101.0'], reg.env(I.clean), other);
    assert.equal(o.status, 1, `C6 from another repo: exit 1 (${o.stdout}${o.stderr})`);
    assert.match(o.stderr, /package pin runs in one of home's checkouts/, 'C6 from another repo: says where it runs');
    assert.deepEqual(I.pair(path.join(other, 'docs', 'devteam')), { 'package.json': null, 'package-lock.json': null }, 'C6 from another repo: nothing written there');
    assert.equal(reg.calls().length, 0, 'C6 npm is never called');
    assert.deepEqual(I.pair(), { 'package.json': null, 'package-lock.json': null }, 'C6 nothing written');
  } finally { await reg.close(); }
});

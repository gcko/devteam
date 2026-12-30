// packageProvenance (kit-974; kit-install@2): what it reads beside the bundle: main's upstream_repo, the tag at
// upstream, and nothing of the machine's own (npm config, a repository round the temp folder). Checks keep
// kit-974's numbers (P8, P11, P14, P15, P17); test/package-provenance.github*.test.mjs hold the bundle's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setup as libSetup } from './lib/kit-1204-package-provenance.mjs';

const { scratch, g, gitconfig, ghArgs, askedSince, refusedBy, setupRegistry: setup } = await libSetup();
const UPSTREAM = 'https://github.com/sanctuarycomputer/devteam.git';

test('P8 upstream_repo is main\'s committed one, never a branch\'s; P11 a tag upstream lacks is refused; P14 npm config changes nothing and npm never runs', async () => {
  const { I, reg, good } = await setup('p8', { fail: 'hostile-env' });
  try {
    const n = reg.requests().length;
    const ok = good();
    assert.equal(ok.ok, true, `P14 npm_config_registry and its kin in the environment change nothing (${JSON.stringify(ok)})`);
    assert.equal(askedSince(reg, n).filter((u) => u.includes('/releases/download/')).length, 2, 'P14 the pack and the bundle, once each');
    assert.deepEqual(reg.calls(), [], 'P14 and no npm call');
    refusedBy(good('1.0.0'), 'P11 no such tag upstream', 'tag', /has no tag v1\.0\.0/);
    I.upstreamRepo('someone-else/devteam', { push: false });
    assert.equal(good().ok, true, "P8 a branch's own upstream_repo changes nothing: main's is read");
    g(['push', '-q', 'origin', 'HEAD:main'], I.root);
    refusedBy(good(), "P8 once main's says someone-else, sanctuarycomputer's release is refused", 'upstream', /not a release asset of someone-else\/devteam/);
  } finally { await reg.close(); }
});

test('P15 an upstream that can\'t be reached is unreachable, never a pass; P17 a repository round the temp folder is not read, and none is left behind', async () => {
  const { U, I, reg, env, good } = await setup('p15');
  try {
    gitconfig(reg.home, { [UPSTREAM]: 'http://127.0.0.1:9/devteam.git' });
    const u = good();
    assert.deepEqual([u.unreachable, u.ok], [true, false], `P15 unreachable, never a pass (${JSON.stringify(u)})`);
    assert.match(u.why, /upstream .* can't be reached/, 'P15 says so');
    gitconfig(reg.home, { [UPSTREAM]: U.dir });
    // a temp folder inside a repository whose own config forbids the local upstream: read, it would fail the call
    const around = scratch('p17-around');
    execFileSync('git', ['init', '-q', around]);
    execFileSync('git', ['config', 'protocol.file.allow', 'never'], { cwd: around });
    const tmp = path.join(around, 'tmp');
    fs.mkdirSync(tmp);
    const r = I.prov(ghArgs(), { ...env, TMPDIR: tmp });
    assert.equal(r.ok, true, `P17 a repository around the temp folder changes nothing (${JSON.stringify(r)})`);
    assert.deepEqual(fs.readdirSync(tmp).filter((x) => x.startsWith('devteam-provenance-')), [], 'P17 no devteam-provenance-* folder is left');
  } finally { await reg.close(); }
});

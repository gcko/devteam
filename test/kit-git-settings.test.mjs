// lib/kit.mjs puts pack.window=0 and core.compression=0 in the environment the git of a test inherits: a fixture
// commits the whole kit and pushes it to a throwaway origin, and compressing that was most of the fixture's CPU.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fleetFixture, testDir, write } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const KEYS = ['pack.window', 'core.compression'];
const realGit = process.env.PATH.split(path.delimiter).map((d) => path.join(d, 'git')).find((f) => fs.existsSync(f));

const F = fleetFixture('git-settings');
after(() => F.done());

test('git in a fixture\'s repo reads both settings as 0', () => {
  for (const k of KEYS) assert.equal(F.g(['config', '--default', 'unset', '--get', k], F.old), '0', `${k} in a fixture's repo`);
});

test('so does a git that a CLI call starts', () => {
  // a git first on the call's PATH notes what the real one reads there, then runs it
  const bin = path.join(F.base, 'bin'), log = path.join(F.base, 'git.log');
  const get = (k) => `$('${realGit}' config --default unset --get ${k})`;
  write(path.join(bin, 'git'), `#!/bin/sh\necho "${KEYS.map(get).join(' ')}" >> '${log}'\nexec '${realGit}' "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  F.ok(F.old, ['status'], { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  const read = [...new Set(cliRead(fs.readFileSync, fs, log, 'utf8').trim().split('\n'))];
  assert.ok(read.includes('0 0'), `a git the CLI call starts reads both as 0, not ${read.join(', ')}`);
});

// the GIT_CONFIG_* a process has once it has imported lib/kit.mjs, and what its git then reads
const imported = (given) => {
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_CONFIG_(COUNT|KEY_|VALUE_)/.test(k))), ...given };
  const code = `import { execFileSync } from 'node:child_process'; await import(${JSON.stringify(pathToFileURL(path.join(testDir, 'lib/kit.mjs')).href)});
const get = (k) => execFileSync('git', ['config', '--default', 'unset', '--get', k], { encoding: 'utf8' }).trim();
console.log(JSON.stringify({ env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /^GIT_CONFIG_(COUNT|KEY_|VALUE_)/.test(k))), read: ${JSON.stringify([...KEYS, 'devteam.given'])}.map(get) }));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' }));
};

test('entries already in GIT_CONFIG_COUNT are kept, and the two settings come after them', () => {
  const alone = {
    env: { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'pack.window', GIT_CONFIG_VALUE_0: '0', GIT_CONFIG_KEY_1: 'core.compression', GIT_CONFIG_VALUE_1: '0' },
    read: ['0', '0', 'unset'],
  };
  assert.deepEqual(imported({}), alone, 'none given');
  // git takes the last entry for a key, so a given pack.window gives way only to one after it
  const given = { GIT_CONFIG_KEY_0: 'devteam.given', GIT_CONFIG_VALUE_0: 'kept', GIT_CONFIG_KEY_1: 'pack.window', GIT_CONFIG_VALUE_1: '7' };
  assert.deepEqual(imported({ GIT_CONFIG_COUNT: '2', ...given }), {
    env: { GIT_CONFIG_COUNT: '4', ...given, GIT_CONFIG_KEY_2: 'pack.window', GIT_CONFIG_VALUE_2: '0', GIT_CONFIG_KEY_3: 'core.compression', GIT_CONFIG_VALUE_3: '0' },
    read: ['0', '0', 'kept'],
  }, 'two given');
  assert.deepEqual(imported({ GIT_CONFIG_COUNT: 'x' }), alone, 'a count git would refuse');
});

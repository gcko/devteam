// The kit's package comes from GitHub's releases, whatever main's package_source says (kit-2284, the
// owner's u-20261229-014018022-owner; kit-install@2). The readers: `package pin`, merge's check of a
// changed pin (pinCheck), `package install` of main's pin, and `package install --into`. Checks N1 to N6
// are numbered as in the ticket's spec; N7 and N8 keep two rules the removed npm tests held (kit-1976, kit-955). Every request goes to test/lib/fake-registry.mjs, which records
// each one and serves GitHub's release files alone; its npm refuses any call that isn't offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { setup } from './lib/kit-1204-merge-pin-check-github.mjs';
import { cliRead } from './lib/cli-source.mjs';

const { instance, sync, scratch, pairOf, editSettings, g, kit } = await setup();
const V = '0.101.0', TAG = `v${V}`, LOCK = 'package-lock.json';
const GH = { ...pairOf(V) };
const src = cliRead(fs.readFileSync, fs, path.join(kit, 'scripts', 'devteam.mjs'), 'utf8');

const pin = (I, w) => {
  const r = spawnSync(process.execPath, [path.join(w, 'docs/devteam/scripts/devteam.mjs'), 'package', 'pin', TAG], { cwd: w, env: I.env, encoding: 'utf8', timeout: 300000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
const pairIn = (w) => Object.fromEntries(Object.keys(GH).map((f) => [f, cliRead(fs.readFileSync, fs, path.join(w, 'docs/devteam', f), 'utf8')]));
const into = (I, args = []) => {
  const dir = path.join(scratch('into'), 'kit');
  const r = I.dt(['package', 'install', '--version', V, '--into', dir, ...args]);
  return { ...r, lock: fs.existsSync(dir) ? cliRead(fs.readFileSync, fs, path.join(dir, LOCK), 'utf8') : null };
};
// every request the fake was sent is for a release file (a process on the machine may knock with GET /),
// and every npm call was offline and named no registry
const onlyGitHub = (I, what) => {
  const asked = I.reg.requests().map((q) => q.url).filter((u) => u !== '/');
  assert.ok(asked.length > 0, `${what}: the release was fetched`);
  assert.deepEqual(asked.filter((u) => !/^\/(sanctuarycomputer\/devteam\/releases\/download|-\/githubusercontent)\//.test(u)), [], `${what}: every request is for a GitHub release file`);
  for (const c of I.reg.calls()) {
    assert.ok(c.argv[0] === '--version' || c.argv[0] === 'ci', `${what}: npm runs only --version and ci (${c.argv.join(' ')})`);
    assert.ok(c.argv.includes('--offline') && !c.argv.some((a) => /^--[^=]*reg/i.test(a)), `${what}: offline, naming no registry (${c.argv.join(' ')})`);
  }
};

for (const [name, source] of [['unset', null], ['npm', 'npm']]) {
  test(`N1 package_source ${name}: pin, merge, install and --into all use GitHub's release files, and npm's registry is asked nothing`, { timeout: 280000 }, async () => {
    const I = await instance(`n1-${name}`, { source });
    let said;
    const S = sync(I, TAG, { pin: undefined, edit: (w) => { said = pin(I, w); } });
    onlyGitHub(I, `N1 ${name}, package pin`);
    assert.equal(said.status, 0, `N1 ${name}: package pin exits 0 (${said.out})`);
    assert.deepEqual(pairIn(S.w), GH, `N1 ${name}: package pin wrote the GitHub form (${said.out})`);
    const noted = /; main's package_source "npm" is read as github, the only source/;
    if (source === null) assert.doesNotMatch(said.out, /package_source/, 'N1 unset: the line names no setting');
    else assert.match(said.out, noted, 'N1 npm: the line says how the setting is read');
    const m = I.dt(S.args);
    assert.equal(m.status, 0, `N1 ${name}: merge takes the pin (${m.out})`);
    assert.match(m.out, /pin: @sanctuarycomputer\/devteam@0\.101\.0 \(layout 1\) is its GitHub release's, with its provenance/, `N1 ${name}: merge verified the pin`);
    I.tip();
    const i = I.dt(['package', 'install']);
    assert.equal(i.status, 0, `N1 ${name}: package install (${i.out})`);
    const st = JSON.parse(I.ok(['package', 'status', '--json']).stdout);
    assert.deepEqual(st.pin_source, { source: 'github', repo: 'sanctuarycomputer/devteam' }, `N1 ${name}: main's pin is GitHub's`);
    assert.equal(st.kit.installs.find((x) => x.folder === st.kit.current)?.source?.source, 'github', `N1 ${name}: and so is the current install`);
    const t = into(I);
    assert.equal(t.status, 0, `N1 ${name}: --into (${t.out})`);
    assert.equal(t.lock, GH[LOCK], `N1 ${name}: --into installs from GitHub`);
    const found = JSON.parse(I.ok(['metrics', '--json']).stdout).findings.filter((x) => x.kind.startsWith('package-'));
    assert.deepEqual(found, [], `N1 ${name}: nothing for anyone to do`);
    onlyGitHub(I, `N1 ${name}`);
  });
}

test('N2 any other package_source, null included, is read as github too: pin, merge and --into work, and pin\'s line says so', { timeout: 280000 }, async () => {
  const I = await instance('n2');
  for (const v of ['gitlab', '', 42, null, ['npm']]) {
    editSettings(I.root, (s) => ({ ...s, package_source: v }));
    g(['commit', '-qam', 'package_source'], I.root);
    g(['push', '-q', 'origin', 'main'], I.root);
    const p = pin(I, I.root);
    assert.equal(p.status, 0, `N2 ${JSON.stringify(v)}: package pin (${p.out})`);
    assert.ok(p.out.includes(`main's package_source ${JSON.stringify(v)} is read as github`), `N2 ${JSON.stringify(v)}: named (${p.out})`);
    assert.deepEqual(pairIn(I.root), GH, `N2 ${JSON.stringify(v)}: the GitHub form`);
    const t = into(I);
    assert.equal(t.lock, GH[LOCK], `N2 ${JSON.stringify(v)}: --into installs from GitHub (${t.out})`);
    g(['checkout', '-q', '--', 'docs/devteam'], I.root);
  }
  editSettings(I.root, (s) => ({ ...s, package_source: 'gitlab' }));
  g(['commit', '-qam', 'package_source'], I.root);
  g(['push', '-q', 'origin', 'main'], I.root);
  const m = I.dt([...sync(I, TAG, { pin: GH }).args, '--dry-run']);
  assert.equal(m.status, 0, `N2 "gitlab": merge takes GitHub's pin (${m.out})`);
  onlyGitHub(I, 'N2');
});

test('N3 a pin of npm\'s own tarball is no pin: merge and install refuse it, say how to pin again, and fetch nothing', { timeout: 280000 }, async () => {
  const NPM = { ...GH, [LOCK]: GH[LOCK].replace(/https:\/\/github\.com\/[^"]+/, 'https://registry.npmjs.org/@sanctuarycomputer/devteam/-/devteam-0.101.0.tgz') };
  assert.notEqual(NPM[LOCK], GH[LOCK], 'N3 the lock names npm');
  const I = await instance('n3', { source: 'npm' });
  const S = sync(I, TAG, { pin: NPM });
  const m = I.dt([...S.args, '--dry-run']);
  assert.notEqual(m.status, 0, `N3 merge refuses it (${m.out})`);
  assert.match(m.out, /resolved is not a GitHub release asset of name@version.*package pin v0\.101\.0/s, 'N3 merge says why, and the way out');
  const J = await instance('n3-main', { mainPin: NPM, mainBase: TAG });
  const i = J.dt(['package', 'install']);
  assert.equal(i.status, 1, `N3 install refuses it (${i.out})`);
  assert.match(i.out, /refused \(pin\): .*resolved is not a GitHub release asset of name@version.*package pin v0\.101\.0/, 'N3 install says why, and the way out');
  for (const x of [I, J]) assert.deepEqual([x.reg.requests().filter((q) => q.url !== '/'), x.reg.calls()], [[], []], 'N3 nothing fetched, npm not run');
});

test('N4 package install --into takes --source github, as a box image\'s build passes it, and refuses any other', { timeout: 280000 }, async () => {
  const I = await instance('n4');
  for (const bad of ['npm', 'gitlab']) {
    const r = into(I, ['--source', bad]);
    assert.equal(r.status, 1, `N4 --source ${bad}: exit 1 (${r.out})`);
    assert.ok(r.out.includes(`--source "${bad}": the kit's package comes only from GitHub's releases; leave --source out`), `N4 --source ${bad}: says why (${r.out})`);
    assert.equal(r.lock, null, `N4 --source ${bad}: nothing installed`);
  }
  assert.deepEqual([I.reg.requests().filter((q) => q.url !== '/'), I.reg.calls()], [[], []], 'N4 a refused --source fetches nothing and runs no npm');
  const ok = into(I, ['--source', 'github']);
  assert.equal(ok.lock, GH[LOCK], `N4 --source github installs from GitHub (${ok.out})`);
});

test('N5 an older kit\'s log lines: npm lacking the package and the two package-source kinds raise no finding; any other skip does, until its tag is pinned', () => {
  const at = src.search(/^(?:export )?function packagePinFindings\(/m);
  assert.ok(at >= 0, 'N5 packagePinFindings is there');
  const now = Date.parse('2026-12-29T00:00:00Z');
  const line = (tag, kind, cause, hours, detail = '') => ({ type: 'observation', subject: `package:${tag}`, kind, detail: detail || `package pin ${tag} (${cause})`, source_key: `package-pin:${tag}:${cause}`, created_at: new Date(now - hours * 3600000).toISOString() });
  const run = (log) => {
    const out = [];
    vm.runInNewContext(`${src.slice(at, src.indexOf('\n}\n', at) + 2).replace(/^export /, '')}\npackagePinFindings(add, now)`, { DAY: 86400000, logObjects: () => log, add: (severity, kind, subject) => out.push(`${severity} ${kind} ${subject}`), now,
      // read by the version before this one, so the check runs on it too
      mainRef: () => null, SETTINGS_DEFAULTS: { package_name: '@x/y' } });
    return out;
  };
  const old = [
    line('v1.0.0', 'package-pin-skipped', 'unpublished', 9, 'package pin v1.0.0 skipped (unpublished): npm has no @x/y@1.0.0 (E404)'),
    line('v1.0.1', 'package-pin-skipped', 'never-published', 8),
    line('v1.0.2', 'package-source-npm-ready', 'npm-ready', 7),
    line('v1.0.3', 'package-source-differs', 'npm-differs', 6),
  ];
  assert.deepEqual(run(old), [], 'N5 npm lacking the package, and the package-source kinds, raise nothing');
  assert.deepEqual(run([...old, line('v1.0.4', 'package-pin-skipped', 'unpublished', 5)]), ['medium package-pin-skipped v1.0.4'], 'N5 GitHub\'s own skip is a finding');
  // an E404 newer than the last never-published is a finding too: by then npm knew the package
  assert.deepEqual(run([...old, line('v1.0.4', 'package-pin-skipped', 'unpublished', 5, 'package pin v1.0.4 skipped (unpublished): npm has no @x/y@1.0.4 (E404)')]), ['medium package-pin-skipped v1.0.4'], 'N5 an E404 newer than the last never-published is a finding');
  // that sync still has no pin, whichever source it was skipped for, and package pin now writes it
  for (const cause of ['unreachable', 'no-npm', 'old-npm', 'npm-failed', 'unpublished']) {
    const skipped = line('v1.0.4', 'package-pin-skipped', cause, 5, cause === 'unpublished' ? 'package pin v1.0.4 skipped (unpublished): npm has no @x/y@1.0.4 (E404)' : '');
    assert.deepEqual(run([skipped]), ['medium package-pin-skipped v1.0.4'], `N5 an old kit's ${cause} skip stays a finding`);
    assert.deepEqual(run([skipped, line('v1.0.4', 'package-pinned', 'pinned', 4)]), [], `N5 ${cause}: until its tag is pinned`);
  }
});

test('N6 the package code names no npm registry, and the words for package_source say GitHub', () => {
  const lib = path.join(kit, 'scripts', 'lib');
  const code = fs.readdirSync(lib, { recursive: true }).map(String).filter((f) => f.endsWith('.mjs')).map((f) => [f, fs.readFileSync(path.join(lib, f), 'utf8')]);
  assert.ok(code.length > 20, 'N6 the lib modules are read');
  // box-pins.mjs asks npm for other makers' tools (claude-code, codex, opencode), never for the kit
  const naming = code.filter(([, t]) => /registry\.npmjs\.org|DEVTEAM_NPM_REGISTRY|npmHasRelease|packageSourceAt|audit', 'signatures'|npmRun\(\['view'/.test(t)).map(([f]) => f);
  assert.deepEqual(naming, ['box-pins.mjs'], 'N6 only box-pins.mjs names npm\'s registry');
  const words = /^ {2}package_source: \['Upstream and releases', .*$/m.exec(src)?.[0] ?? '';
  assert.match(words, /always GitHub\\'s release files; any other value here, npm too, is read as github/, 'N6 the description');
  const step4 = /^4\. Fill `project\/settings\.md`.*$/m.exec(cliRead(fs.readFileSync, fs, path.resolve(kit, '..', '..', 'README.md'), 'utf8'))?.[0] ?? '';
  assert.match(step4, /The kit's package always comes from this repo's GitHub releases/, 'N6 README step 4');
  assert.doesNotMatch(step4, /until npm|from npm/, 'N6 README step 4 promises no npm');
});

// The env of a command whose git reads of main's settings.md fail as a transient git failure would, when
// settingsRead or packageSourceAt (its name before kit-2284) asks: `which` is show (the file's text) or
// all. No other read of that file fails.
const failingReads = (which) => {
  const hook = path.join(scratch('reads'), 'hook.cjs');
  fs.writeFileSync(hook, `const cp = require('node:child_process'), real = cp.execFileSync;
cp.execFileSync = function (cmd, args, ...rest) {
  if (cmd === 'git' && args?.some((a) => String(a).endsWith('project/settings.md')) && /settingsRead|packageSourceAt/.test(new Error().stack) && (${JSON.stringify(which)} === 'all' || args[0] === ${JSON.stringify(which)})) throw new Error('a git read failed');
  return real.call(this, cmd, args, ...rest);
};
require('node:module').syncBuiltinESMExports();
`);
  return { NODE_OPTIONS: `--require=${hook}` };
};

test('N7 a read of main\'s settings that fails stops pin, --into and merge of a changed pin, never goes on with the default repository; no settings.md, or a project folder outside the repo, is the defaults', { timeout: 280000 }, async () => {
  const named = /can't read (?:package_\w+ from )?main's settings \((?:origin\/)?main\)/;
  const I = await instance('n7');
  const fetched = () => I.reg.requests().filter((q) => q.url !== '/').length;
  for (const which of ['show', 'all']) {
    const dir = path.join(scratch('into'), 'kit');
    const t = I.dt(['package', 'install', '--version', V, '--into', dir], failingReads(which));
    assert.deepEqual([t.status, fs.existsSync(dir)], [1, false], `N7 ${which}: --into installs nothing (${t.out})`);
    assert.match(t.out, named, `N7 ${which}: --into names the read`);
    const p = I.dt(['package', 'pin', TAG], failingReads(which));
    assert.equal(p.status, 1, `N7 ${which}: package pin exits 1 (${p.out})`);
    assert.match(p.out, named, `N7 ${which}: package pin names the read`);
  }
  const m = I.dt([...sync(I, TAG, { pin: GH }).args, '--dry-run'], failingReads('show'));
  assert.notEqual(m.status, 0, `N7 merge refuses the changed pin (${m.out})`);
  assert.match(m.out, named, 'N7 merge names the read');
  assert.equal(fetched(), 0, 'N7 nothing was fetched');
  // a launcher sync with main's own pair changes no pin, so it needs no such read
  const J = await instance('n7-own', { mainPin: { ...pairOf('1.0.0') }, mainBase: TAG });
  const own = J.dt([...sync(J, 'v1.0.0', { pin: undefined }).args, '--approved', J.answered(), '--dry-run'], failingReads('show'));
  assert.equal(own.status, 0, `N7 main's own pair: merge goes on (${own.out})`);
  assert.match(own.out, /pin: \S+ \(layout 2\) is its GitHub release's, with its provenance; it installs before the merge/, 'N7 and is verified in full');
  const outside = path.join(scratch('outside'), 'project');
  fs.cpSync(path.join(I.root, 'docs/devteam/project'), outside, { recursive: true });
  const dirs = [0, 1].map(() => path.join(scratch('into'), 'kit'));
  const o = I.dt(['package', 'install', '--version', V, '--into', dirs[0]], { DEVTEAM_PROJECT: outside });
  assert.equal(o.status, 0, `N7 a project folder outside the repo: the defaults (${o.out})`);
  g(['rm', '-q', '--cached', 'docs/devteam/project/settings.md'], I.root);
  g(['commit', '-qm', 'no settings.md'], I.root);
  g(['push', '-q', 'origin', 'main'], I.root);
  const b = I.dt(['package', 'install', '--version', V, '--into', dirs[1]]);
  assert.equal(b.status, 0, `N7 no settings.md: the defaults (${b.out})`);
});

test('N8 npm gets none of the caller\'s npm config: only its two empty config files, scripts off, offline', { timeout: 280000 }, async () => {
  const I = await instance('n8');
  for (const d of [I.root, path.join(I.root, 'docs/devteam')]) fs.writeFileSync(path.join(d, '.npmrc'), 'registry=http://127.0.0.1:9/\nignore-scripts=false\n');
  const dir = path.join(scratch('into'), 'kit');
  const r = I.dt(['package', 'install', '--version', V, '--into', dir], { npm_config_registry: 'http://127.0.0.1:9/', NPM_CONFIG_OFFLINE: 'false', Npm_Config_Registry: 'http://127.0.0.1:9/', nPm_CoNfIg_IgNoRe_ScRiPtS: 'false' });
  const calls = I.reg.calls();
  assert.ok(calls.some((c) => c.argv[0] === 'ci'), `N8 npm ci ran (${r.out})`);
  for (const c of calls) {
    assert.deepEqual(Object.keys(c.npm_env).sort(), ['npm_config_globalconfig', 'npm_config_userconfig'], `N8 only the two config files reach npm (${c.argv[0]})`);
    assert.notEqual(c.npm_env.npm_config_userconfig, c.npm_env.npm_config_globalconfig, 'N8 two different files');
    for (const flag of ['--ignore-scripts', '--offline']) assert.equal(c.argv.filter((a) => a === flag).length, 1, `N8 ${flag} once (${c.argv[0]})`);
  }
  assert.equal(r.status, 0, `N8 installed under a hostile environment (${r.out})`);
});

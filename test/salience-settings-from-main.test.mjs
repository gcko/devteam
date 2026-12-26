// The supervisor's tuning applies as main has it (kit-1707). kit-1304 binds what lands on main to a
// signal-tuning decision; this makes the kit read production_sensors and salience from main too, so an
// uncommitted edit to them in the checkout's settings.md changes nothing the kit reads (a sensor's
// trust, the bars signals uses, the salience findings) until it lands. The owner's settings and the two
// askable ones stay pinned as before; validate still checks the checkout's own file, and says the edit
// isn't in force until it lands.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scratch, server, checkOf, fixture } from './lib/sensor-trust-fixture.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { gitShim } from './lib/kit.mjs';

scratch('dt-salience-from-main-');

const SETTINGS = 'docs/devteam/project/settings.md';
// the checkout's settings.md with these keys over the block main has, written and not committed
const edit = (F, keys) => {
  const f = path.join(F.root, SETTINGS);
  const txt = cliRead(fs.readFileSync, fs, f, 'utf8');
  const m = txt.match(/```json devteam\s*\n([\s\S]*?)\n```/);
  fs.writeFileSync(f, txt.replace(m[1], () => JSON.stringify({ ...JSON.parse(m[1]), ...keys }, null, 2)));
};
const gitIn = (F) => (args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: F.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// origin/HEAD unset, whatever this git's fetch did, and seen to be
const noOriginHead = (F) => {
  try { gitIn(F)(['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD']); } catch { /* it had none */ }
  assert.throws(() => gitIn(F)(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']), 'the control: origin/HEAD is unset');
};
const TUNING_WARNING = /^devteam: warning: production_sensors, salience here differs from main; it applies as on main until a signal-tuning decision lands it through the settings chore$/m;
const count = (s, re) => (s.match(new RegExp(re.source, `${re.flags.replace('g', '')}g`)) ?? []).length;
const findings = async (F) => { const r = await F.dt(['metrics', '--json']); assert.equal(r.status, 0, `metrics: ${r.stderr}`); return JSON.parse(r.stdout).findings; };

describe('salience-settings-from-main', { concurrency: 3 }, () => {
  test('kit-1707 A1: an uncommitted production_sensors mark changes no sensor\'s trust or finding until it lands', async () => {
    const S = await server('mark');
    const s = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 }, api: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } } };
    // main marks api with its own check; web is unmarked
    const F = fixture('mark', { ...s, production_sensors: { api: { check: checkOf(s, 'api') } } });
    assert.deepEqual([(await F.status()).web.trust, (await F.status()).api.trust], ['unmarked', 'production'], 'the control: main\'s marks');
    // the checkout marks web with its true check, and gives api's mark a check that isn't its own
    edit(F, { production_sensors: { web: { check: checkOf(s, 'web') }, api: { check: 'sha256:0' } } });
    const st = await F.status();
    assert.equal(st.web.trust, 'unmarked', 'web: a mark only the checkout has marks nothing');
    assert.equal(st.api.trust, 'production', 'api: main\'s mark holds, whatever the checkout says');
    assert.ok(!(await findings(F)).some((f) => f.kind === 'production-mark-stale'), 'no production-mark-stale finding from a mark main doesn\'t have');
    S.set('fail');
    await F.poll('web');
    assert.equal(F.kinds('web', 'down')[0]?.trust, 'unmarked', 'web\'s down line says unmarked');
    // landed, it applies
    F.set({ ...s, production_sensors: { web: { check: checkOf(s, 'web') }, api: { check: 'sha256:0' } } });
    const landed = await F.status();
    assert.deepEqual([landed.web.trust, landed.api.trust], ['production', 'stale'], 'once main has it, it applies');
    assert.ok((await findings(F)).some((f) => f.kind === 'production-mark-stale'), 'and the stale mark is a finding');
  });

  test('kit-1707 A2: an uncommitted salience edit moves no bar until it lands, and the warning names both keys once', async () => {
    // main sets a salience that leaves the bars at the kit's defaults
    const F = fixture('bars', { salience: { half_life_days: 10 } });
    const bars = async () => { const r = await F.dt(['signals', '--json']); assert.equal(r.status, 0, `signals: ${r.stderr}`); return { ...JSON.parse(r.stdout), err: r.stderr }; };
    assert.deepEqual([(await bars()).orient, (await bars()).act], [0.3, 0.45], 'the control: the kit\'s default bars');
    edit(F, { salience: { orient: 0.2, act: 0.4 }, production_sensors: { web: { check: 'sha256:0' } } });
    const b = await bars();
    assert.deepEqual([b.orient, b.act], [0.3, 0.45], 'the checkout\'s bars are not read');
    assert.equal(count(b.err, TUNING_WARNING), 1, `named once, both keys: ${b.err}`);
    const got = await F.dt(['settings', '--get', 'salience']);
    assert.equal(got.status, 0, got.stderr);
    assert.deepEqual(JSON.parse(got.stdout), { half_life_days: 10 }, 'settings --get prints main\'s value');
    F.set({ salience: { orient: 0.2, act: 0.4 } });
    const landed = await bars();
    assert.deepEqual([landed.orient, landed.act], [0.2, 0.4], 'once main has it, it applies');
    assert.doesNotMatch(landed.err, TUNING_WARNING, 'nothing differs: no warning');
  });

  test('kit-1707 A3: the owner\'s settings and the askable caps stay pinned, each named once; another supervisor key still reads from the checkout', async () => {
    const F = fixture('owner', {});
    edit(F, { gates: { tidy: { cmd: 'true' } }, max_active_tickets: 3, telemetry_kinds: ['ack'] });
    const caps = await F.dt(['settings', '--get', 'max_active_tickets']);
    assert.equal(caps.stdout.trim(), '', 'max_active_tickets: main\'s (unset)');
    assert.equal(count(caps.stderr, /owner settings apply as they are on/), 1, caps.stderr);
    assert.equal(count(caps.stderr, /max_active_tickets here differs from main; it applies as on main, so change it with settings set in the settings chore/), 1, caps.stderr);
    const gates = await F.dt(['settings', '--get', 'gates']);
    assert.doesNotMatch(gates.stdout, /tidy/, 'gates: main\'s');
    const tk = await F.dt(['settings', '--get', 'telemetry_kinds']);
    assert.match(tk.stdout, /ack/, 'telemetry_kinds is not pinned: the checkout\'s');
    assert.doesNotMatch(caps.stderr, /signal-tuning/, 'no tuning warning when neither tuned key differs');
  });

  test('kit-1707 A4: validate checks the checkout\'s production_sensors and salience, and says an edit isn\'t in force until it lands', async () => {
    const F = fixture('validate', {});
    edit(F, { salience: { act: 0.9 } });
    const bad = await F.dt(['validate']);
    assert.equal(bad.status, 1, `an out-of-range act only the checkout has fails validate: ${bad.stdout}${bad.stderr}`);
    assert.match(bad.stdout + bad.stderr, /settings salience\.act/, 'named');
    edit(F, { salience: { act: 0.4 }, production_sensors: {} });
    const ok = await F.dt(['validate']);
    assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
    assert.match(ok.stdout + ok.stderr, /settings\.md here changes salience: checked as written here, but not in force until it lands on main \(a signal-tuning decision, merged in the settings chore\)/);
  });

  test('kit-1707 A5: an unlanded sensors entry or probe file can\'t make a marked sensor production (spec-1 F1)', async () => {
    const S = await server('revive');
    const old = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 2, down_after: 1 } } };
    const now = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } } };
    // main: the mark pins the old entry, the entry is the new one, so stale
    const F = fixture('revive', { ...now, production_sensors: { web: { check: checkOf(old, 'web') } } });
    assert.equal((await F.status()).web.trust, 'stale', 'the control: main says stale');
    // the checkout puts the old entry back, uncommitted: still stale, and still a finding
    edit(F, old);
    assert.equal((await F.status()).web.trust, 'stale', 'an unlanded entry doesn\'t revive main\'s stale mark');
    assert.ok((await findings(F)).some((f) => f.kind === 'production-mark-stale'), 'the stale finding stays');
    // a sensor only the checkout has is still polled (sensors aren't pinned), and unmarked
    edit(F, { sensors: { ...old.sensors, fresh: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } } });
    S.set('fail');
    await F.poll('fresh');
    assert.ok(F.samples('fresh').length > 0, 'an unlanded sensor is polled');
    assert.equal(F.kinds('fresh', 'down')[0]?.trust, 'unmarked', 'and its line says unmarked');
    S.set('ok');
    edit(F, old);
    // a probe whose file only the checkout has, marked on main with that file's hash: not production
    const probe = 'docs/devteam/project/sensors/pr.mjs';
    const text = 'console.log(JSON.stringify({ cursor: "c" }));\n';
    const P = { sensors: { pr: { kind: 'probe', probe: 'sensors/pr.mjs' } } };
    const G = fixture('probe-here', { ...P, production_sensors: { pr: { check: checkOf(P, 'pr', text) } } });
    fs.mkdirSync(path.dirname(path.join(G.root, probe)), { recursive: true });
    fs.writeFileSync(path.join(G.root, probe), text);
    assert.equal((await G.status()).pr.trust, 'stale', 'a probe file not on main doesn\'t make its mark production');
    // landed, both apply
    F.set({ ...old, production_sensors: { web: { check: checkOf(old, 'web') } } });
    G.set({ ...P, production_sensors: { pr: { check: checkOf(P, 'pr', text) } } }, { [probe]: text });
    assert.deepEqual([(await F.status()).web.trust, (await G.status()).pr.trust], ['production', 'production'], 'once main has them, the marks hold');
  });

  // final-1 F1 (ruling m-20261217-044201343): main's settings unreadable is never "not adopted yet"
  const UNREADABLE = /^devteam: warning: main's settings can't be read here \((.*)\): no production mark holds and salience is at the kit's defaults until they can be$/m;
  const bars = async (F, more) => { const r = await F.dt(['signals', '--json'], more); assert.equal(r.status, 0, `signals: ${r.stderr}`); return { ...JSON.parse(r.stdout), err: r.stderr }; };

  test('kit-1707 A6: an uncommitted main_branch edit doesn\'t move main\'s ref, so the tuning and the owner\'s settings stay pinned', async () => {
    const S = await server('branch');
    const s = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } } };
    // no origin/HEAD, as in many repos (init, remote add, push); a newer git's fetch makes one, so it goes
    const F = fixture('branch', s);
    noOriginHead(F);
    edit(F, { main_branch: 'no-such-branch', production_sensors: { web: { check: checkOf(s, 'web') } }, salience: { orient: 0.2 }, gates: { tidy: { cmd: 'true' } } });
    assert.equal((await F.status()).web.trust, 'unmarked', 'a mark only the checkout has marks nothing, main_branch edited or not');
    const b = await bars(F);
    assert.equal(b.orient, 0.3, 'the checkout\'s bar is not read');
    assert.match(b.err, TUNING_WARNING, 'the tuning warning, not the unreadable one');
    const gates = await F.dt(['settings', '--get', 'gates']);
    assert.doesNotMatch(gates.stdout, /tidy/, 'the owner pin holds too: gates as main has them');
    assert.equal((await F.dt(['settings', '--get', 'main_branch'])).stdout.trim(), 'main', 'and main_branch itself is main\'s');
  });

  test('kit-1707 A7: main\'s settings.md doesn\'t parse: no mark holds, salience at the defaults, a warning says why', async () => {
    const S = await server('broken');
    const s = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } }, production_sensors: { web: { check: 'sha256:0' } } };
    const F = fixture('broken', s);
    const f = path.join(F.root, SETTINGS);
    const good = cliRead(fs.readFileSync, fs, f, 'utf8');
    // main gets a settings.md whose block isn't JSON, landed as the fixture lands settings
    const git = (args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: F.root, stdio: ['ignore', 'pipe', 'pipe'] });
    fs.writeFileSync(f, good.replace(/```json devteam\s*\n[\s\S]*?\n```/, '```json devteam\n{ not json\n```'));
    git(['commit', '-qam', 'broken']);
    git(['push', '-q', 'origin', 'HEAD:main']);
    git(['fetch', '-q', 'origin']);
    // the checkout's own file is valid, and marks web with its true check, uncommitted
    fs.writeFileSync(f, good);
    edit(F, { production_sensors: { web: { check: checkOf(s, 'web') } }, salience: { orient: 0.2 } });
    const st = await F.dt(['sensor', 'status', '--json']);
    assert.equal(st.status, 0, st.stderr);
    assert.equal(JSON.parse(st.stdout).find((x) => x.name === 'web').trust, 'stale', 'the checkout\'s mark doesn\'t hold');
    assert.equal(st.stderr.match(UNREADABLE)?.[1], 'settings.md on origin/main has no valid json devteam block', `the warning says why: ${st.stderr}`);
    const b = await bars(F);
    assert.deepEqual([b.orient, b.act], [0.3, 0.45], 'salience at the kit\'s defaults, not the checkout\'s');
    const v = await F.dt(['validate']);
    // validate's own warning line (`warning: …`), not loadSettings' (`devteam: warning: …`)
    assert.match(v.stdout + v.stderr, /^warning: main's settings can't be read here \(settings\.md on origin\/main has no valid json devteam block\)/m, `validate says so: ${v.stdout}`);
  });

  test('kit-1707 A8: no git on PATH in a checkout: no mark holds, salience at the defaults, a warning says why', async () => {
    const S = await server('nogit');
    const s = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } }, production_sensors: { web: { check: 'sha256:0' } } };
    const F = fixture('nogit', s);
    edit(F, { production_sensors: { web: { check: checkOf(s, 'web') } }, salience: { orient: 0.2 } });
    // a PATH with no git on it (node itself is run by its absolute path)
    const bin = path.join(F.root, '..', 'empty-bin');
    fs.mkdirSync(bin);
    const nogit = { PATH: bin };
    const st = await F.dt(['sensor', 'status', '--json'], nogit);
    assert.equal(st.status, 0, st.stderr);
    assert.equal(JSON.parse(st.stdout).find((x) => x.name === 'web').trust, 'stale', 'the checkout\'s mark doesn\'t hold');
    assert.equal(st.stderr.match(UNREADABLE)?.[1], 'git does not run here', `the warning says why: ${st.stderr}`);
    const b = await bars(F, nogit);
    assert.deepEqual([b.orient, b.act], [0.3, 0.45], 'salience at the kit\'s defaults, not the checkout\'s');
  });

  // the checkout's uncommitted true mark on web and orient 0.2, over main's mark that doesn't hold
  const unlandedMark = async (name) => {
    const S = await server(name);
    const s = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } }, production_sensors: { web: { check: 'sha256:0' } } };
    const F = fixture(name, s);
    edit(F, { production_sensors: { web: { check: checkOf(s, 'web') } }, salience: { orient: 0.2 } });
    const git = (args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: F.root, stdio: ['ignore', 'pipe', 'pipe'] });
    // no mark holds, salience at the defaults, and the warning names why
    const unread = async (why, more, what) => {
      const st = await F.dt(['sensor', 'status', '--json'], more);
      assert.equal(st.status, 0, `${what}: ${st.stderr}`);
      assert.equal(JSON.parse(st.stdout).find((x) => x.name === 'web').trust, 'stale', `${what}: the checkout's mark doesn't hold`);
      assert.equal(st.stderr.match(UNREADABLE)?.[1], why, `${what}: the warning says why: ${st.stderr}`);
      const b = await bars(F, more);
      assert.deepEqual([b.orient, b.act], [0.3, 0.45], `${what}: salience at the kit's defaults`);
    };
    return { F, git, unread };
  };

  test('kit-1707 A9: no main ref resolves while a commit holds settings.md: unreadable, on a branch and in an orphan checkout (final-2b F2, F3)', async () => {
    const { git, unread } = await unlandedMark('noref');
    // main lives on as trunk at origin; neither origin/main nor main resolves here, and origin/HEAD is unset
    git(['push', '-q', 'origin', 'main:trunk']);
    git(['fetch', '-q', 'origin']);
    git(['checkout', '-q', '-b', 'side']);
    git(['branch', '-q', '-D', 'main']);
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    // origin/HEAD left dangling at the deleted origin/main, as CI's git leaves it: each ref is named once
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    await unread('no main ref (origin/main, main) resolves here', {}, 'origin/HEAD dangling at a deleted origin/main');
    // and with no origin/HEAD
    git(['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD']);
    await unread('no main ref (origin/main, main) resolves here', {}, 'on a branch whose HEAD holds settings.md');
    // an orphan checkout: HEAD is unborn and holds nothing, but origin/trunk does
    git(['checkout', '-q', '--orphan', 'orphan']);
    await unread('no main ref (origin/main, main) resolves here', {}, 'an orphan checkout');
  });

  test('kit-1707 A10: git runs but refuses the checkout as another owner\'s: unreadable, never outside the repo (final-2 F1)', async () => {
    const { F, unread } = await unlandedMark('refused');
    // no system gitconfig (a CI runner's can trust every folder): git itself must refuse the checkout
    const refused = { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_NOSYSTEM: '1' };
    assert.throws(() => execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: F.root, env: { ...process.env, HOME: path.join(F.root, '..', 'home'), ...refused }, stdio: 'pipe' }), /dubious ownership/, 'the control: git refuses this checkout');
    await unread('git can\'t read this checkout', refused, 'dubious ownership');
  });

  test('kit-1707 A11: a GIT_DIR naming nothing: unreadable, never outside the repo (final-2b F1)', async () => {
    const { F, unread } = await unlandedMark('gitdir');
    await unread('git can\'t read this checkout', { GIT_DIR: path.join(F.root, '..', 'no-such-git-dir') }, 'a missing GIT_DIR');
  });

  // final-2 F2, final-2b F2 (kit-1898): who names main when origin/HEAD is unset
  test('kit-1898 A12: a branch commit that names itself main_branch doesn\'t make its own marks, salience or gates apply', async () => {
    const S = await server('selfnamed');
    const s = { sensors: { web: { kind: 'http', url: S.url, timeout_s: 1, down_after: 1 } } };
    const F = fixture('selfnamed', s);
    const git = gitIn(F);
    git(['checkout', '-q', '-b', 'side']);
    edit(F, { main_branch: 'side', production_sensors: { web: { check: checkOf(s, 'web') } }, salience: { orient: 0.2 }, gates: { tidy: { cmd: 'true' } } });
    git(['commit', '-qam', 'side names itself']);
    const asMain = async (what, ref) => {
      noOriginHead(F);
      assert.equal((await F.status()).web.trust, 'unmarked', `${what}: the branch's mark marks nothing`);
      const b = await bars(F);
      assert.equal(b.orient, 0.3, `${what}: the branch's bar is not read`);
      assert.match(b.err, TUNING_WARNING, `${what}: the tuning warning`);
      const gates = await F.dt(['settings', '--get', 'gates']);
      assert.doesNotMatch(gates.stdout, /tidy/, `${what}: gates as main has them`);
      assert.ok(gates.stderr.includes(`owner settings apply as they are on ${ref} until`), `${what}: the owner warning names main's ref: ${gates.stderr}`);
    };
    await asMain('committed, not pushed', 'origin/main');
    git(['push', '-q', 'origin', 'side']);
    git(['fetch', '-q', 'origin']);
    await asMain('pushed', 'origin/main');
    git(['remote', 'remove', 'origin']);
    await asMain('no origin at all', 'main');
  });

  test('kit-1898 A13: a main_branch main itself names is followed, and HEAD\'s counts where main holds no settings.md', async () => {
    const F = fixture('trunk', {});
    const git = gitIn(F);
    const orient = async () => (await bars(F)).orient;
    // main names trunk, which has its own bar; a ticket branch's edit is read from neither
    git(['checkout', '-q', '-b', 'trunk']);
    edit(F, { main_branch: 'trunk', salience: { orient: 0.25 } });
    git(['commit', '-qam', 'trunk']);
    git(['push', '-q', 'origin', 'trunk']);
    git(['checkout', '-q', 'main']);
    edit(F, { main_branch: 'trunk', salience: { orient: 0.28 } });
    git(['commit', '-qam', 'main names trunk']);
    git(['push', '-q', 'origin', 'main']);
    git(['fetch', '-q', 'origin']);
    noOriginHead(F);
    git(['checkout', '-q', '-b', 'ticket']);
    edit(F, { salience: { orient: 0.2 } });
    assert.equal(await orient(), 0.25, 'main names trunk: trunk\'s bar');
    // no main at all, on a branch from trunk: HEAD's settings name trunk
    git(['checkout', '-q', '-f', '-B', 'ticket', 'trunk']);
    git(['branch', '-q', '-D', 'main']);
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    edit(F, { salience: { orient: 0.2 } });
    noOriginHead(F);
    assert.equal(await orient(), 0.25, 'only trunk: trunk\'s bar');
  });

  test('kit-1898 A14: main\'s settings.md has no block: the kit\'s defaults as main has them, never unreadable (final-4b F1)', async () => {
    const F = fixture('noblock', {});
    const git = gitIn(F);
    const f = path.join(F.root, SETTINGS);
    const good = cliRead(fs.readFileSync, fs, f, 'utf8');
    fs.writeFileSync(f, '# Settings\n\nNo block here.\n');
    git(['commit', '-qam', 'no block']);
    git(['push', '-q', 'origin', 'HEAD:main']);
    git(['fetch', '-q', 'origin']);
    fs.writeFileSync(f, good);
    edit(F, { salience: { orient: 0.2 }, gates: { tidy: { cmd: 'true' } } });
    const asDefaults = async (what) => {
      const b = await bars(F);
      assert.equal(b.orient, 0.3, `${what}: the default bar`);
      assert.doesNotMatch(b.err, UNREADABLE, `${what}: main is readable`);
      assert.match(b.err, /^devteam: warning: salience here differs from main; it applies as on main/m, `${what}: the tuning warning`);
      assert.doesNotMatch((await F.dt(['settings', '--get', 'gates'])).stdout, /tidy/, `${what}: the checkout's gates are not read`);
    };
    noOriginHead(F);
    await asDefaults('no origin/HEAD');
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    await asDefaults('origin/HEAD at origin/main');
  });

  test('kit-1898 A15: choosing main\'s ref reads each ref\'s settings.md once, in no more git processes than at kit-1707\'s base', async () => {
    // the git calls loadSettings makes to choose main's ref: from the symbolic-ref on, while they name a ref of main's
    const chosen = async (F) => {
      const spy = gitShim({ base: path.dirname(F.root) });
      spy.reset();
      const r = await F.dt(['settings', '--get', 'telemetry_kinds'], spy.env);
      assert.equal(r.status, 0, r.stderr);
      const calls = spy.calls().split('\n').filter(Boolean);
      // the last one: in a state it can't read plainly, the launcher asks the same first, for main's pin
      const from = calls.lastIndexOf('symbolic-ref --short refs/remotes/origin/HEAD');
      assert.ok(from >= 0, `the control: loadSettings asked for origin's HEAD: ${calls.join(' | ')}`);
      const rest = calls.slice(from);
      const end = rest.findIndex((c, i) => i > 0 && !/^(cat-file |show |rev-parse --verify -q |rev-list -1 --all )/.test(c));
      return end < 0 ? rest : rest.slice(0, end);
    };
    // cap: what this design needs, each at or under kit-1707's base (4, 3, 4, 5 and 7), so a second read shows
    const held = async (what, F, cap) => {
      const calls = await chosen(F);
      assert.ok(calls.length <= cap, `${what}: ${calls.length} git processes, at most ${cap}: ${calls.join(' | ')}`);
      assert.ok(!calls.some((c) => c.startsWith('cat-file -e')), `${what}: no cat-file -e: ${calls.join(' | ')}`);
      const shows = calls.filter((c) => c.startsWith('show '));
      assert.equal(new Set(shows).size, shows.length, `${what}: no ref shown twice: ${shows.join(' | ')}`);
    };
    const F = fixture('calls', {});
    const git = gitIn(F);
    const good = cliRead(fs.readFileSync, fs, path.join(F.root, SETTINGS), 'utf8');
    noOriginHead(F);
    await held('adopted, no origin/HEAD', F, 2);
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    await held('adopted, origin/HEAD', F, 2);
    noOriginHead(F);
    fs.writeFileSync(path.join(F.root, SETTINGS), 'no block\n');
    git(['commit', '-qam', 'no block']);
    git(['push', '-q', 'origin', 'HEAD:main']);
    git(['fetch', '-q', 'origin']);
    noOriginHead(F);
    await held('no block, no origin/HEAD', F, 2);
    git(['rm', '-q', SETTINGS]);
    git(['commit', '-qm', 'not adopted']);
    git(['push', '-q', 'origin', 'HEAD:main']);
    git(['fetch', '-q', 'origin']);
    fs.writeFileSync(path.join(F.root, SETTINGS), good);
    noOriginHead(F);
    await held('not adopted', F, 3);
    git(['checkout', '-q', '-b', 'side']);
    git(['branch', '-q', '-D', 'main']);
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    await held('no main ref', F, 5);
  });

  // a git first on PATH that fails the calls this shell test picks ($* its arguments, $asked a batch's specs), and is git for the rest
  const failingGit = (F, name, when) => {
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = path.join(F.root, '..', name);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nasked=\nif [ "$*" = "cat-file --batch" ]; then asked=$(cat); fi\nif ${when}; then echo failed >> "${bin}/failed"; exit 128; fi\nif [ -n "$asked" ]; then printf '%s\\n' "$asked" | "${real}" "$@"; exit $?; fi\nexec "${real}" "$@"\n`, { mode: 0o755 });
    return { env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` }, failed: () => fs.existsSync(path.join(bin, 'failed')) };
  };

  test('kit-1898 A16: git fails reading main\'s settings.md, in the first batch or the second: unreadable, never "not adopted yet"', async () => {
    const { F, git, unread } = await unlandedMark('failedread');
    noOriginHead(F);
    const asks = (spec) => `printf '%s\\n' "$asked" | grep -qx '${spec}:${SETTINGS}'`;
    await unread('git can\'t read settings.md on main', failingGit(F, 'first', asks('HEAD')).env, 'the first batch fails');
    // main names trunk, so trunk is read in a second batch; the checkout's edit is put back over it
    const f = path.join(F.root, SETTINGS);
    const mine = cliRead(fs.readFileSync, fs, f, 'utf8');
    git(['checkout', '-q', '--', SETTINGS]);
    edit(F, { main_branch: 'trunk' });
    git(['commit', '-qam', 'main names trunk']);
    git(['push', '-q', 'origin', 'HEAD:main', 'HEAD:trunk']);
    git(['fetch', '-q', 'origin']);
    noOriginHead(F);
    fs.writeFileSync(f, mine);
    await unread('git can\'t read settings.md on main', failingGit(F, 'second', asks('origin/trunk')).env, 'the second batch fails');
  });

  test('kit-1898 A18: origin/HEAD set and its one git show fails: main is asked again, never taken for "not adopted yet" (spec-1 F1)', async () => {
    const { F, git } = await unlandedMark('failedshow');
    git(['checkout', '-q', '-b', 'side']);
    git(['branch', '-q', '-D', 'main']);
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    const G = failingGit(F, 'noshow', `[ "$*" = "show origin/main:${SETTINGS}" ]`);
    const st = await F.dt(['sensor', 'status', '--json'], G.env);
    assert.equal(st.status, 0, st.stderr);
    assert.ok(G.failed(), 'the control: the show was asked and failed');
    assert.equal(JSON.parse(st.stdout).find((x) => x.name === 'web').trust, 'stale', 'main\'s mark, not the checkout\'s');
    assert.match(st.stderr, TUNING_WARNING, 'main is read: the tuning warning');
    assert.doesNotMatch(st.stderr, UNREADABLE, 'and not called unreadable');
  });

  test('kit-1898 A17: a known limit: with no origin/HEAD and no main that holds settings.md, a branch that names itself is taken at its word', async () => {
    // it looks the same as standing on trunk, which must read trunk's own settings (m-20261226-222142573)
    const F = fixture('trunkonly', { main_branch: 'trunk' });
    const git = gitIn(F);
    git(['branch', '-q', '-m', 'main', 'trunk']);
    git(['push', '-q', 'origin', 'trunk']);
    git(['fetch', '-q', 'origin']);
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    edit(F, { salience: { orient: 0.25 } });
    git(['commit', '-qam', 'trunk\'s bar']);
    git(['push', '-q', 'origin', 'trunk']);
    git(['update-ref', '-d', 'refs/remotes/origin/main']);
    noOriginHead(F);
    assert.equal((await bars(F)).orient, 0.25, 'on trunk: trunk\'s own bar');
    git(['checkout', '-q', '-b', 'side']);
    edit(F, { main_branch: 'side', salience: { orient: 0.2 } });
    git(['commit', '-qam', 'side names itself']);
    assert.equal((await bars(F)).orient, 0.2, 'on side: side\'s, the limit');
    // origin/HEAD set is what ends it
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk']);
    assert.equal((await bars(F)).orient, 0.25, 'origin/HEAD at trunk: trunk\'s');
  });

  test('kit-1898 A19: origin/main is asked before local main: a commit on main not pushed yet names nothing (task-1 F2)', async () => {
    const F = fixture('unpushed', { salience: { orient: 0.25 } });
    const git = gitIn(F);
    edit(F, { main_branch: 'side', salience: { orient: 0.2 } });
    git(['commit', '-qam', 'local main names side']);
    git(['branch', '-q', 'side']);
    noOriginHead(F);
    assert.equal((await bars(F)).orient, 0.25, 'origin/main\'s bar, not the one local main names');
  });

  test('kit-1898 A20: a folder named settings.md on main is not settings.md: main holds none, with and without origin/HEAD (task-1 F1)', async () => {
    const F = fixture('folder', {});
    const git = gitIn(F);
    const f = path.join(F.root, SETTINGS);
    const good = cliRead(fs.readFileSync, fs, f, 'utf8');
    git(['rm', '-q', SETTINGS]);
    fs.mkdirSync(f);
    fs.writeFileSync(path.join(f, 'x.md'), 'x\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'a folder']);
    git(['push', '-q', 'origin', 'HEAD:main']);
    git(['fetch', '-q', 'origin']);
    fs.rmSync(f, { recursive: true });
    fs.writeFileSync(f, good);
    edit(F, { salience: { orient: 0.2 } });
    noOriginHead(F);
    assert.equal((await bars(F)).orient, 0.2, 'no origin/HEAD: not adopted yet, so the checkout\'s bar');
    git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    assert.equal((await bars(F)).orient, 0.2, 'origin/HEAD at origin/main: the same');
  });
});

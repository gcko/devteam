// The box image's account tools and harnesses (kit-2109): claude-swap and ccswap side by side with one
// launcher in front (cswap, claude-swap), Codex and OpenCode with their updates off, and the build's own
// check. Everything runs from cloud/Dockerfile's text against stand-ins; the built image's own run is
// the RUN after DEVTEAM_BOX_TOOLS, in box-image.yml's build. Checks are numbered as in the ticket's spec.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const df = fs.readFileSync(path.join(here, '..', 'cloud', 'Dockerfile'), 'utf8');
// the body of the heredoc the Dockerfile writes to dest
const heredoc = (dest) => {
  const lines = df.split('\n');
  const from = lines.findIndex((l) => l.startsWith('COPY ') && l.endsWith(`<<'EOF' ${dest}`));
  assert.ok(from >= 0, `the Dockerfile writes ${dest}`);
  return `${lines.slice(from + 1, lines.indexOf('EOF', from)).join('\n')}\n`;
};
const LAUNCHER = heredoc('/usr/local/bin/cswap');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'image-harnesses-')));
after(() => {
  spawnSync('chmod', ['-R', 'u+w', tmp]); // B1 makes folders nobody can write
  fs.rmSync(tmp, { recursive: true, force: true });
});
let n = 0;
const scratch = () => { const d = path.join(tmp, String(++n)); fs.mkdirSync(d); return d; };
const script = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return file; };
const REAL = { ccswap: '/opt/ccswap/bin/ccswap', 'claude-swap': '/opt/claude-swap/bin/cswap' };
// the launcher with the image's two tools replaced
function launcherAt(file, tools) {
  let text = LAUNCHER;
  for (const [name, real] of Object.entries(REAL)) {
    assert.equal(text.split(real).length, 2, `the launcher names ${real} once`);
    text = text.replace(real, tools[name]);
  }
  fs.writeFileSync(file, text, { mode: 0o755 });
  return file;
}
// A home, the launcher, and two stand-in tools that say who they are, what they got, and exit as told.
function box() {
  const dir = scratch();
  const home = path.join(dir, 'home');
  const file = path.join(home, '.devteam', 'accounts-tool');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tools = Object.fromEntries(Object.keys(REAL).map((name) => [name, script(path.join(dir, name), `echo "tool=${name}"
echo "telemetry=\${CCSWAP_TELEMETRY-unset}"
echo "pid=$$"
for a do printf 'arg=[%s]\\n' "$a"; done
[ -z "\${READ_STDIN:-}" ] || sed 's/^/in=/'
echo "said by ${name}" >&2
[ -z "\${WAIT:-}" ] || exec sleep 60
exit "\${EXIT:-0}"`)]));
  const bin = launcherAt(path.join(dir, 'cswap'), tools);
  const env = (extra = {}) => { const e = { ...process.env, HOME: home, ...extra }; delete e.CCSWAP_TELEMETRY; return e; };
  const run = (args = [], extra = {}, input = '') => {
    const r = spawnSync(bin, args, { env: env(extra), input, encoding: 'utf8', timeout: 30000 });
    const all = (k) => r.stdout.split('\n').filter((l) => l.startsWith(`${k}=`)).map((l) => l.slice(k.length + 1));
    return { ...r, tool: all('tool')[0] ?? null, telemetry: all('telemetry')[0], args: all('arg').map((a) => a.slice(1, -1)), stdin: all('in') };
  };
  const set = (text, age = 0) => { fs.rmSync(file, { recursive: true, force: true }); fs.writeFileSync(file, text); const at = Date.now() / 1000 - age; fs.utimesSync(file, at, at); };
  return { home, file, bin, env, run, set };
}

test('L1 the switch file picks the tool: ccswap by its word, claude-swap with no file, an empty one or any other word', () => {
  const B = box();
  assert.equal(B.run().tool, 'claude-swap', 'no file');
  for (const word of ['ccswap', 'ccswap\n', ' ccswap \n']) { B.set(word); assert.equal(B.run().tool, 'ccswap', JSON.stringify(word)); }
  for (const word of ['', '\n', 'claude-swap\n', 'CCSWAP\n', 'ccswap2\n', 'ccswap claude-swap\n', '\nccswap\n', '*\n', '$(ccswap)\n']) {
    B.set(word);
    const r = B.run();
    assert.equal(r.tool, 'claude-swap', JSON.stringify(word));
    assert.equal(r.stderr, 'said by claude-swap\n', 'and nothing of the launcher\'s own');
  }
  B.set('ccswap\n');
  fs.chmodSync(B.file, 0o000);
  if (process.getuid() !== 0) assert.deepEqual([B.run().tool, B.run().stderr], ['claude-swap', 'said by claude-swap\n'], 'a file it cannot read');
  fs.rmSync(B.file);
  fs.mkdirSync(B.file);
  assert.deepEqual([B.run().tool, B.run().stderr], ['claude-swap', 'said by claude-swap\n'], 'a folder');
  fs.rmdirSync(B.file);
  assert.equal(spawnSync('mkfifo', [B.file]).status, 0);
  assert.equal(B.run().tool, 'claude-swap', 'a pipe nobody writes to does not hang it');
});

test('L2 a move under way: nothing runs, exit 1 in plain words, for under five minutes', () => {
  const B = box();
  for (const age of [0, 240]) {
    B.set('moving\n', age);
    const r = B.run(['list', '--json']);
    assert.equal(r.status, 1, `${age} s old`);
    assert.equal(r.stdout, '', 'no tool ran');
    assert.equal(r.stderr, 'cswap: the accounts are moving from one tool to the other; try again in a few minutes\n');
  }
  for (const age of [301, 86400, -600]) { B.set('moving\n', age); assert.equal(B.run().tool, 'claude-swap', `${age} s old: a move that died, or a clock set back, blocks nothing`); }
});

test('L3 arguments, input, output and exit codes 0 to 3 pass through, with either tool', () => {
  const B = box();
  const args = ['switch', '2', '--json', 'two words', '', '*', '$HOME', "it's", 'a\\b'];
  for (const tool of ['claude-swap', 'ccswap']) {
    B.set(tool);
    for (const code of [0, 1, 2, 3]) {
      const r = B.run(args, { EXIT: String(code), READ_STDIN: '1' }, 'one\ntwo\n');
      assert.equal(r.tool, tool);
      assert.equal(r.status, code, `${tool} exits ${code}`);
      assert.deepEqual(r.args, args);
      assert.deepEqual(r.stdin, ['one', 'two']);
      assert.equal(r.stderr, `said by ${tool}\n`);
    }
  }
});

test('L4 ccswap: exactly `list --json` asks for Claude\'s accounts; everything else goes as typed', () => {
  const B = box();
  B.set('ccswap');
  assert.deepEqual(B.run(['list', '--json']).args, ['list', '--json', '--provider', 'claude']);
  const typed = [[], ['list'], ['--json', 'list'], ['list', '--json', '--provider', 'codex'], ['list', '--json', ''], ['auto', '--once', '--json'], ['switch', '2', '--json'], ['list --json']];
  for (const a of typed) assert.deepEqual(B.run(a).args, a, JSON.stringify(a));
  B.set('claude-swap');
  assert.deepEqual(B.run(['list', '--json']).args, ['list', '--json'], 'claude-swap knows no --provider');
});

test('L5 ccswap runs with its telemetry off', () => {
  const B = box();
  B.set('ccswap');
  assert.equal(B.run(['list', '--json']).telemetry, '0');
  assert.equal(B.run(['auto', '--once', '--json']).telemetry, '0');
  assert.match(df, /^ENV CCSWAP_TELEMETRY=0$/m, 'and when ccswap itself is typed');
});

test('L6 the launcher becomes the tool: its pid is the tool\'s, and killing it ends the tool', async () => {
  const B = box();
  for (const tool of ['claude-swap', 'ccswap']) {
    B.set(tool);
    const p = spawn(B.bin, ['auto'], { env: B.env({ WAIT: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
    const ended = new Promise((r) => p.on('close', (code, signal) => r(signal)));
    const pid = await new Promise((resolve, reject) => {
      let out = '';
      p.stdout.on('data', (d) => { out += d; const m = /^pid=(\d+)$/m.exec(out); if (m) resolve(Number(m[1])); });
      p.on('close', () => reject(new Error(`${tool} ended early: ${out}`)));
    });
    assert.equal(pid, p.pid, `${tool} has the launcher's pid`);
    p.kill('SIGKILL');
    // close waits for the tool's end of the pipes: a tool left behind would hold them for 60 s
    assert.equal(await Promise.race([ended, new Promise((r) => { setTimeout(() => r('still running'), 20000).unref(); })]), 'SIGKILL');
  }
});

test('I1 claude-swap\'s own programs are off the PATH, and both its names are the launcher', () => {
  assert.match(df, /UV_TOOL_BIN_DIR=\/opt\/claude-swap\/bin uv tool install --python 3\.12 "claude-swap==\$CLAUDE_SWAP_VERSION"/);
  assert.match(df, /^RUN ln -s cswap \/usr\/local\/bin\/claude-swap$/m);
  assert.ok(!/^ENV .*PATH=.*\/opt\/claude-swap/m.test(df));
});

test('I2 ccswap installs only packages at a version and sha256 of the list, and is held at the reviewed release', () => {
  const run = /^ARG CCSWAP_VERSION=[\d.]+\nRUN <<'EOF'\n([\s\S]*?)\nEOF$/m.exec(df)?.[1];
  assert.ok(run, 'the RUN right below its ARG');
  assert.match(run, /uv pip install .*--require-hashes -r \/tmp\/ccswap\.txt/);
  const reqs = /<<REQS\n([\s\S]*?)\nREQS/.exec(run)[1].split('\n');
  assert.match(reqs[0], /^ccswap==\$CCSWAP_VERSION( --hash=sha256:[0-9a-f]{64})+$/);
  for (const l of reqs.slice(1)) assert.match(l, /^[a-z0-9-]+==[\d.]+( --hash=sha256:[0-9a-f]{64})+$/);
  assert.match(df, /^# hold: \S.*\nARG CCSWAP_VERSION=/m);
});

test('U1 Codex\'s and OpenCode\'s own updates are off, beside Claude Code\'s', () => {
  assert.equal(heredoc('/etc/codex/config.toml'), 'check_for_update_on_startup = false\n\n[features]\nin_app_updates = false\ndaemon_auto_start = false\n');
  assert.match(df, /^RUN install -d -m 755 \/etc\/codex\nCOPY --chmod=644 <<'EOF' \/etc\/codex\/config\.toml$/m, 'dev can enter the folder, whatever the builder');
  assert.match(df, /^ENV OPENCODE_DISABLE_AUTOUPDATE=1$/m);
  assert.match(df, /^ENV .*\bDISABLE_AUTOUPDATER=1\b/m);
});

test('S1 a new box\'s setup steps show how to add superpowers to Codex and OpenCode', () => {
  const rc = /cat >> \.bashrc <<'RC'\n([\s\S]*?)\nRC\n/.exec(df)[1].replace(/^eval .*$/m, '');
  const home = scratch();
  const r = spawnSync('bash', ['-c', rc], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('codex plugin marketplace add obra/superpowers && codex plugin add superpowers@superpowers-dev'), r.stdout);
  assert.ok(r.stdout.includes('"plugins": ["superpowers@git+https://github.com/obra/superpowers.git"]'), r.stdout);
  assert.ok(r.stdout.includes('~/.config/opencode/opencode.json'), r.stdout);
});

// The build's check, dev's part of it, with the image's folders moved under a scratch one and each
// program a stand-in that nobody can write to.
test('B1 the build stops unless dev gets each tool at its pin, the launcher, nothing dev can write, and Codex\'s updates off', { skip: process.getuid() === 0 ? 'root can write anything' : false }, () => {
  const after = df.slice(df.indexOf('DEVTEAM_BOX_TOOLS="'));
  const step = /RUN <<'EOF'\n([\s\S]*?)\nEOF\n/.exec(after)?.[1];
  assert.match(step ?? '', /^setpriv --reuid=dev --regid=dev --init-groups env HOME="\$home" sh -e <<'DEV'$/m);
  const dev = /<<'DEV'\n([\s\S]*?)\nDEV\n/.exec(step)[1];
  // DEVTEAM_BOX_TOOLS as the image has it: each name with its ARG's value
  const pins = Object.fromEntries([.../^ +DEVTEAM_BOX_TOOLS="(.*)"$/m.exec(df)[1].matchAll(/([\w-]+)=\$(\w+)/g)].map(([, name, arg]) => [name, new RegExp(`^ARG ${arg}=(.+)$`, 'm').exec(df)[1]]));
  const says = (name, form = (v) => `${name} ${v}`) => `echo '${form(pins[name].replace(/^v/, ''))}'`;
  const check = (change = () => {}) => {
    const root = scratch();
    const home = path.join(root, 'home');
    fs.mkdirSync(home);
    const bin = path.join(root, 'usr/local/bin');
    const at = (p) => path.join(root, p);
    script(at('opt/claude-swap/bin/cswap'), says('claude-swap', (v) => `cswap ${v}`));
    script(at('opt/ccswap/bin/ccswap'), says('ccswap'));
    fs.mkdirSync(bin, { recursive: true });
    const codexItself = script(at('usr/local/lib/node_modules/@openai/codex/bin/codex'), ':'); // the one on the PATH only starts it
    for (const f of ['opt/uv/tools', 'opt/uv/python']) { fs.mkdirSync(at(f), { recursive: true }); fs.writeFileSync(at(`${f}/.lock`), ''); }
    launcherAt(path.join(bin, 'cswap'), { ccswap: at('opt/ccswap/bin/ccswap'), 'claude-swap': at('opt/claude-swap/bin/cswap') });
    fs.symlinkSync('cswap', path.join(bin, 'claude-swap'));
    fs.symlinkSync(at('opt/ccswap/bin/ccswap'), path.join(bin, 'ccswap'));
    script(path.join(bin, 'claude'), says('claude-code', (v) => `${v} (Claude Code)`));
    script(path.join(bin, 'opencode'), says('opencode', (v) => `opencode v${v}`));
    const codex = (features) => { const f = path.join(bin, 'codex'); fs.rmSync(f, { force: true }); script(f, `[ "$1" = features ] || { ${says('codex', (v) => `codex-cli ${v}`)}; exit; }\n${Object.entries(features).map(([k, v]) => `echo '${k}    stable    ${v}'`).join('\n')}`); };
    codex({ daemon_auto_start: false, daemon_updates: true, in_app_updates: false });
    script(path.join(bin, 'gh'), says('gh', (v) => `gh version ${v} (2026-12-16)`));
    script(path.join(bin, 'ttyd'), says('ttyd', (v) => `ttyd version ${v}-40e79c7`));
    script(path.join(bin, 'mise'), says('mise', (v) => `${v} linux-x64 (2026-10-21)`));
    script(path.join(bin, 'uv'), says('uv', (v) => `uv ${v} (x86_64-unknown-linux-gnu)`));
    const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, DEVTEAM_BOX_TOOLS: Object.entries(pins).map(([k, v]) => `${k}=${v}`).join(' ') };
    change({ at, bin, env, codex });
    spawnSync('chmod', ['-R', 'a-w', at('usr'), at('opt')]);
    for (const f of ['opt/uv/tools/.lock', 'opt/uv/python/.lock']) if (fs.existsSync(at(f))) fs.chmodSync(at(f), 0o666); // as uv leaves them
    change.late?.({ at, bin, codexItself });
    const text = dev.replaceAll('/usr/local/', `${at('usr/local')}/`).replaceAll(' /opt/', ` ${at('opt')}/`);
    return spawnSync('sh', ['-e'], { input: text, env, encoding: 'utf8', timeout: 30000 });
  };
  const ok = check();
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const program = { 'claude-code': 'claude', 'claude-swap': 'cswap' };
  assert.deepEqual(ok.stdout.trim().split('\n'), Object.entries(pins).map(([k, v]) => `${program[k] ?? k}: ${v.replace(/^v/, '')}`), 'the versions are printed');
  const late = (f) => Object.assign(() => {}, { late: f });
  const bad = [
    ['a tool not at its pin', ({ bin }) => { fs.rmSync(path.join(bin, 'uv')); script(path.join(bin, 'uv'), 'echo "uv 0.0.1"'); }, /uv is '0\.0\.1', not /],
    ['a tool that prints no version', ({ bin }) => { fs.rmSync(path.join(bin, 'uv')); script(path.join(bin, 'uv'), ':'); }, /uv is '', not /],
    ['claude-swap\'s program missing', ({ at }) => { fs.rmSync(at('opt/claude-swap/bin/cswap')); }, /cswap does not run/],
    ['claude-swap\'s own program on the PATH as cswap', ({ at, bin }) => { fs.rmSync(path.join(bin, 'cswap')); fs.symlinkSync(at('opt/claude-swap/bin/cswap'), path.join(bin, 'cswap')); }, /^box: cswap on the PATH is not the launcher$/m],
    ['claude-swap\'s own program on the PATH', ({ at, bin }) => { fs.rmSync(path.join(bin, 'claude-swap')); fs.symlinkSync(at('opt/claude-swap/bin/cswap'), path.join(bin, 'claude-swap')); }, /claude-swap on the PATH is not the launcher/],
    ['the launcher starting ccswap with no switch file', ({ at, bin }) => { launcherAt(path.join(bin, 'cswap'), { ccswap: at('opt/ccswap/bin/ccswap'), 'claude-swap': at('opt/ccswap/bin/ccswap') }); }, /cswap is '.*', not /],
    ['a program dev can write', late(({ bin }) => fs.chmodSync(path.join(bin, 'codex'), 0o755)), /dev can write \S+\/bin\/codex$/m],
    ['a program behind its starter', late(({ codexItself }) => fs.chmodSync(codexItself, 0o777)), /dev can write \S+@openai\/codex\/bin\/codex$/m],
    ['claude-swap\'s own program', late(({ at }) => fs.chmodSync(at('opt/claude-swap/bin/cswap'), 0o777)), /dev can write \S+claude-swap\/bin\/cswap$/m],
    ['a folder of tools gone', ({ at }) => fs.rmSync(at('opt/uv'), { recursive: true }), /could not look through/],
    ['a program in a folder dev can write', late(({ at }) => fs.chmodSync(at('opt/ccswap/bin'), 0o755)), /dev can write \S+ccswap\/bin$/m],
    ['Codex\'s updates on', ({ codex }) => codex({ daemon_auto_start: false, in_app_updates: true }), /Codex's in_app_updates is not off/],
    ['Codex\'s background server on', ({ codex }) => codex({ daemon_auto_start: true, in_app_updates: false }), /Codex's daemon_auto_start is not off/],
    ['Codex not listing its features', ({ bin }) => { const f = path.join(bin, 'codex'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('exit; }', 'exit; }\nexit 1')); }, /codex does not list its features/],
    ['no such switch in Codex', ({ codex }) => codex({ other: false }), /Codex's in_app_updates is not off/],
  ];
  for (const [what, change, says] of bad) { const r = check(change); assert.notEqual(r.status, 0, what); assert.match(r.stderr, says, what); }
});

// The kit's own account tests again, with the launcher and a ccswap-shaped tool where their stand-in
// cswap was: a hook loaded into the test's process moves the stand-in aside as it is written. The
// ccswap-shaped tool answers `list --json` for every harness, as ccswap does, unless asked for Claude's.
// The two files about what the tool answers run each time; the others are about panes and restarts, and
// run too with ACCOUNTS_BEHIND_LAUNCHER=all: about six minutes for all six, so by hand, where a file has
// no time limit of the test run's.
const EVERY = fs.readdirSync(here).filter((f) => /^accounts\..*\.test\.mjs$/.test(f));
const DRIVE = ['accounts.leaving.test.mjs', 'accounts.rotation.test.mjs'];
const ALL = process.env.ACCOUNTS_BEHIND_LAUNCHER === 'all';
for (const f of ALL ? EVERY : DRIVE) {
  test(`A1 ${f} passes with the launcher in front of a ccswap-shaped tool`, () => {
    const dir = scratch();
    const file = path.join(dir, 'accounts-tool');
    fs.writeFileSync(file, 'ccswap\n');
    const inFront = LAUNCHER.replace('switch=${HOME:-}/.devteam/accounts-tool', `switch='${file}'`);
    assert.notEqual(inFront, LAUNCHER, 'the switch file moved');
    const used = path.join(dir, 'used.log');
    const hook = path.join(dir, 'hook.mjs');
    fs.writeFileSync(hook, `import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
const real = fs.writeFileSync;
fs.writeFileSync = (f, text, ...rest) => {
  if (path.basename(String(f)) !== 'cswap') return real(f, text, ...rest);
  const at = path.dirname(f);
  real(path.join(at, 'claude-shaped'), text, { mode: 0o755 });
  real(path.join(at, 'ccswap'), \`#!/bin/sh
[ "$CCSWAP_TELEMETRY" = 0 ] || { echo "telemetry is on" >&2; exit 9; }
echo "$*" >> '${used}'
case "$*" in
  'list --json --provider claude') set -- list --json ;;
  list*) echo '{"schemaVersion":1,"providers":[]}'; exit 0 ;;
esac
exec '\${at}/claude-shaped' "$@"
\`, { mode: 0o755 });
  real(f, ${JSON.stringify(inFront)}.replace(${JSON.stringify(REAL.ccswap)}, path.join(at, 'ccswap')).replace(${JSON.stringify(REAL['claude-swap'])}, '/nonexistent/claude-swap'), ...rest);
};
syncBuiltinESMExports();
`);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && k !== 'CCSWAP_TELEMETRY'));
    const r = spawnSync(process.execPath, ['--import', hook, '--test-reporter=tap', path.join(here, f)], { env, encoding: 'utf8', timeout: ALL ? 1200000 : 240000, maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, `${f} ${r.signal ?? ''}\n${(r.stdout + r.stderr).split('\n').filter((l) => /^\s*(not ok|error:|# )/.test(l)).join('\n')}`);
    assert.match(r.stdout, /^# pass [1-9]/m, `${f} ran`);
    const calls = fs.readFileSync(used, 'utf8').split('\n');
    assert.ok(calls.includes('list --json --provider claude'), 'the kit read the accounts through ccswap');
    if (DRIVE.includes(f)) assert.ok(calls.includes('auto --once --json'), 'and rotated with it');
  });
}

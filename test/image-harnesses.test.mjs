// The box image's account tools and harnesses (kit-2109): claude-swap and ccswap side by side with one
// launcher in front (cswap, claude-swap), Codex and OpenCode with their updates off, and the build's own
// check. Everything runs from cloud/Dockerfile's text against stand-ins; the built image's own run is
// the RUN after DEVTEAM_BOX_TOOLS, in box-image.yml's build. Checks are numbered as in the ticket's spec;
// N1, N2, C1, B2, B3, K1 and D1 are kit-2275's: the npm agents checked by their sha512, no cache left, the
// build's check stopping the build, nothing of the kit running ccswap, and the tools named in help and README.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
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

// The agents from npm, each by its own RUN and the image's npm-agent, moved under a scratch folder: curl is
// a stand-in that serves a registry made here, and npm one that must never run.
const AGENTS = {
  claude: { pkg: '@anthropic-ai/claude-code', arg: 'CLAUDE_CODE', build: (v, a) => `@anthropic-ai/claude-code-linux-${a}/-/claude-code-linux-${a}-${v}.tgz`, program: 'claude', bin: 'bin/claude.exe' },
  codex: { pkg: '@openai/codex', arg: 'CODEX', build: (v, a) => `@openai/codex/-/codex-${v}-linux-${a}.tgz`, program: null, bin: 'bin/codex.js' },
  opencode: { pkg: '@opencode/cli', arg: 'OPENCODE', build: (v, a) => `@opencode/cli-linux-${a}/-/cli-linux-${a}-${v}.tgz`, program: 'bin/opencode', bin: 'bin/opencode.exe' },
};
const integrity = (f) => `sha512-${crypto.createHash('sha512').update(fs.readFileSync(f)).digest('base64')}`;
function npmAgent(name, { machine = 'x86_64', change = () => {}, manifest = {} } = {}) {
  const { pkg, arg, build, program, bin } = AGENTS[name];
  const root = scratch();
  const at = (p) => path.join(root, p);
  const tgz = (file, files) => { // a package's tarball, at its path in the registry
    const dir = scratch();
    for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, 'package', f)), { recursive: true }); fs.writeFileSync(path.join(dir, 'package', f), body); }
    fs.mkdirSync(path.dirname(at(`registry/${file}`)), { recursive: true });
    assert.equal(spawnSync('tar', ['-czf', at(`registry/${file}`), '-C', dir, 'package']).status, 0);
  };
  const v = '9.8.7';
  const own = `${pkg}/-/${path.basename(pkg)}-${v}.tgz`;
  tgz(own, { 'package.json': JSON.stringify({ name: pkg, version: v, ...manifest }), [bin]: program ? 'the package\'s own stub' : '#!/bin/sh\necho "codex-cli 9.8.7"\n' });
  for (const a of ['x64', 'arm64']) tgz(build(v, a), { 'package.json': '{}', [program ?? 'vendor/codex']: `#!/bin/sh\necho "${name} ${v} ${a}"\n` });
  const env = {
    PATH: `${at('stand-ins')}:${at('usr/local/bin')}:/usr/bin:/bin`, HOME: at('home'), LOG: at('npm.log'),
    [`${arg}_VERSION`]: v, [`${arg}_SHA512`]: integrity(at(`registry/${own}`)),
    [`${arg}_SHA512_X86_64`]: integrity(at(`registry/${build(v, 'x64')}`)), [`${arg}_SHA512_AARCH64`]: integrity(at(`registry/${build(v, 'arm64')}`)),
  };
  for (const d of ['home', 'usr/local/bin', 'tmp']) fs.mkdirSync(at(d), { recursive: true });
  script(at('stand-ins/curl'), `while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done
case $1 in https://registry.npmjs.org/*) cp '${at('registry')}'/"\${1#https://registry.npmjs.org/}" "$out" ;; *) exit 9 ;; esac`);
  script(at('stand-ins/uname'), `echo ${machine}`);
  script(at('stand-ins/npm'), 'echo "$*" >> "$LOG"');
  const moved = (text) => text.replace(/\/(usr\/local|tmp)\//g, (all, d) => `${at(d)}/`);
  fs.writeFileSync(at('stand-ins/npm-agent'), moved(heredoc('/usr/local/sbin/npm-agent')), { mode: 0o755 });
  const run = new RegExp(`^ARG ${arg}_SHA512_AARCH64=.*\\nRUN ((?:.*\\\\\\n)*.*)$`, 'm').exec(df)?.[1];
  assert.ok(run, `${name}'s RUN is right below its ARGs`);
  const other = (f) => { // its files again, and one more
    const dir = scratch();
    assert.equal(spawnSync('tar', ['-xzf', f, '-C', dir]).status, 0);
    fs.writeFileSync(path.join(dir, 'package', 'more'), '');
    assert.equal(spawnSync('tar', ['-czf', f, '-C', dir, 'package']).status, 0);
  };
  change({ at, other, own: at(`registry/${own}`), build: (a) => at(`registry/${build(v, a)}`), env });
  const r = spawnSync('sh', ['-c', moved(run)], { env, encoding: 'utf8', timeout: 30000 });
  const says = () => spawnSync(name, [], { env, encoding: 'utf8', timeout: 30000 });
  return { ...r, says, npm: fs.existsSync(at('npm.log')), left: fs.readdirSync(at('tmp')), home: fs.readdirSync(at('home')) };
}

test('N1 each agent from npm is its own package and this machine\'s build, both at their sha512, with npm never run', () => {
  for (const name of Object.keys(AGENTS)) {
    for (const [machine, a] of [['x86_64', 'x64'], ['aarch64', 'arm64']]) {
      const r = npmAgent(name, { machine });
      assert.equal(r.status, 0, `${name} on ${machine}: ${r.stderr}`);
      assert.equal(r.says().stdout, name === 'codex' ? 'codex-cli 9.8.7\n' : `${name} 9.8.7 ${a}\n`, `${name} on ${machine} runs`);
      assert.deepEqual([r.npm, r.left, r.home], [false, [], []], `${name}: npm did not run, and nothing is left`);
    }
    // another package of the same name and version, whole and runnable, in place of the one that was pinned
    const own = npmAgent(name, { change: ({ own: f, other }) => other(f) });
    assert.notEqual(own.status, 0, `${name}'s own package changed`);
    assert.match(own.stderr, /^npm-agent: @\S+-9\.8\.7\.tgz is sha512-\S+, not sha512-\S+$/m);
    for (const [machine, a] of [['x86_64', 'x64'], ['aarch64', 'arm64']]) {
      const build = npmAgent(name, { machine, change: ({ build: f, other }) => other(f(a)) });
      assert.notEqual(build.status, 0, `${name}'s ${a} build changed`);
      assert.match(build.stderr, new RegExp(`^npm-agent: @\\S+linux-${a}\\S*\\.tgz is sha512-\\S+, not sha512-\\S+$`, 'm'));
      assert.notEqual(build.says().status, 0, `${name} is not on the PATH`);
    }
  }
  assert.match(npmAgent('codex', { machine: 'riscv64' }).stderr, /^npm-agent: no @openai\/codex for riscv64$/m);
  for (const s of ['_AARCH64', '_X86_64', '']) assert.match(npmAgent('codex', { change: ({ env }) => { env[`CODEX_SHA512${s}`] = ''; } }).stderr, /^npm-agent: @openai\/codex: its version or a sum is empty$/m, `no CODEX_SHA512${s}, whatever the machine`);
  const needs = npmAgent('codex', { manifest: { dependencies: { 'left-pad': '1.0.0' } } });
  assert.notEqual(needs.status, 0);
  assert.match(needs.stderr, /^npm-agent: @openai\/codex now needs left-pad, which nothing here checks$/m);
});

const code = (text) => text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
// each RUN of the Dockerfile, its heredoc's body or its own lines, comments aside
const RUNS = [...df.matchAll(/^RUN <<'EOF'\n([\s\S]*?)\nEOF$|^RUN ((?:.*\\\n)*.*)$/gm)].map((m) => code(m[1] ?? m[2]));
test('N2 nothing in the image is installed by npm itself, and every npm tool of box-pins comes through npm-agent', async () => {
  for (const r of RUNS) assert.doesNotMatch(r, /\b(?:npm (?:install|i|add|ci|exec)|npx|pnpm|yarn)\b/);
  assert.ok(RUNS.length > 20, 'the steps were read');
  const { BOX_TOOLS } = await import(path.join(here, '..', 'docs', 'devteam', 'scripts', 'lib', 'box-pins.mjs'));
  const npm = BOX_TOOLS.filter((t) => t.source === 'npm');
  assert.ok(npm.length >= 3);
  for (const { pkg, prefix: p } of npm) assert.ok(df.includes(`\nRUN npm-agent ${pkg} "$${p}_VERSION" "$${p}_SHA512" "$${p}_SHA512_X86_64" "$${p}_SHA512_AARCH64" `), pkg);
});

test('C1 no step leaves uv\'s cache or npm\'s in its layer', () => {
  const uv = RUNS.filter((r) => /\buv (?:tool|pip|venv|python|sync|run)\b/.test(r));
  assert.equal(uv.length, 2, 'claude-swap\'s and ccswap\'s');
  for (const r of uv) assert.ok(/^UV_NO_CACHE=1 .*\buv tool install/.test(r) && (r.match(/\buv (?:tool|pip|venv)\b/g).length === 1) || /^set -e\nexport UV_NO_CACHE=1\n/.test(r), r.slice(0, 120));
  // the kit's install step runs npm (kit-install@1), as root, whose cache is /root/.npm
  const npm = RUNS.filter((r) => /devteam\.mjs package install/.test(r));
  assert.equal(npm.length, 1);
  assert.match(npm[0], /; \\\n rm -rf "\$\{HOME:-\/root\}\/\.npm"$/);
});

// The build's check as root runs it, dev's part a stand-in that passes or not.
test('B2 the build\'s check fails when any of its commands does, and when a cache is left', () => {
  const step = /RUN <<'EOF'\n([\s\S]*?)\nEOF\n/.exec(df.slice(df.indexOf('DEVTEAM_BOX_TOOLS="')))?.[1];
  const run = (exits = {}, cache = null) => {
    const root = scratch();
    for (const p of ['setpriv', 'chown', 'du']) script(path.join(root, 'bin', p), `exit ${exits[p] ?? 0}`);
    fs.mkdirSync(path.join(root, 'tmp'));
    if (cache) fs.mkdirSync(path.join(root, cache), { recursive: true });
    return spawnSync('sh', [], { input: step.replaceAll('/root/', `${root}/`), env: { PATH: `${root}/bin:/usr/bin:/bin`, TMPDIR: `${root}/tmp` }, encoding: 'utf8', timeout: 30000 });
  };
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.notEqual(run({ setpriv: 1 }).status, 0, 'dev\'s part fails');
  assert.notEqual(run({ chown: 1 }).status, 0, 'dev cannot have its home');
  for (const c of ['.cache/uv', '.npm/_cacache']) {
    const r = run({}, c);
    assert.notEqual(r.status, 0, c);
    assert.match(r.stderr, new RegExp(`^box: a step left its cache in \\S+/${c.replace('.', '\\.')}$`, 'm'));
  }
});

test('B3 the build stops on a cache left by the kit\'s install step, the last that runs npm', () => {
  const at = RUNS.findIndex((r) => /devteam\.mjs package install/.test(r));
  const last = RUNS.findIndex((r) => /^for c in \/root\/\.cache\/uv \/root\/\.npm;/.test(r));
  assert.equal(last, at + 1, 'the check is right after the install');
  for (const r of RUNS.slice(last + 1)) assert.doesNotMatch(r, /\b(?:uv|npm)\b|package install/);
  for (const [cache, status] of [[null, 0], ['.cache/uv', 1], ['.npm', 1]]) {
    const root = scratch();
    if (cache) fs.mkdirSync(path.join(root, cache), { recursive: true });
    const r = spawnSync('sh', ['-c', RUNS[last].replaceAll('/root/', `${root}/`)], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, status, `${cache}: ${r.stderr}`);
  }
});

// Nothing of the kit runs ccswap itself but `box-pins installed`, which asks its version, and `machine accounts`,
// which moves the accounts to it: that asks the version, then lists the accounts. Else only the launcher does,
// once they are moved (a release may hold logins only once it has been read). Every line of the kit's code that
// names it is one of these; a new one is a person's decision, made here.
test('K1 the kit\'s code never calls ccswap, but for box-pins asking its version and machine accounts listing', () => {
  const allowed = {
    'docs/devteam/scripts/lib/box-pins.mjs': [/^ {2}\{ name: 'ccswap', prefix: 'CCSWAP', source: 'pypi', pkg: 'ccswap', run: \['ccswap', '--version'\], parse: firstVersion \},$/],
    'docs/devteam/scripts/lib/harness.mjs': [/^ {2}accounts: \['ccswap\\'s name for the provider', harnessWords, true\],$/],
    'docs/devteam/scripts/lib/help.mjs': [/^ {2}box-pins verify /],
    'docs/devteam/scripts/lib/recover.mjs': [/^export const machineUsage = '/],
  };
  const ACCOUNTS = 'docs/devteam/scripts/lib/accounts.mjs';
  const root = path.join(here, '..');
  const files = ['docs/devteam/scripts', 'apps/hub/src', 'apps/dashboard/src', 'cloud'].flatMap((d) => fs.readdirSync(path.join(root, d), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(?:mjs|cjs|js|ts|tsx|sh)$/.test(e.name)).map((e) => path.relative(root, path.join(e.parentPath ?? e.path, e.name))));
  assert.ok(files.length > 100 && [...Object.keys(allowed), ACCOUNTS].every((f) => files.includes(f)), 'the kit\'s code was read');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  // the move's own function: each line of it that names a tool's or the launcher's path, or one of the helpers
  // below that run a program, is one of these, and they only ask a tool its version and list the accounts
  const [move] = /^export function accountsMove\([\s\S]*?^\}$/m.exec(read(ACCOUNTS)) ?? assert.fail('no accountsMove');
  const runs = /\b(?:TOOLS|LAUNCHER|findCswap)\b|\/opt\/|\b(?:runCswap|call|switchAccount|leaveFullAccount|rotateAccounts|cswapAccounts|sendLine|typeNow|typeQuietLine)\b|\b(?:tmux|git)\(|\bsh\(|\bspawn|(?<!\.)\bexec|\bexec(?:File|Sync)/;
  assert.deepEqual(move.split('\n').map((l) => l.trim()).filter((l) => runs.test(l) && !l.startsWith('//')), [
    "const TOOLS = { 'claude-swap': '/opt/claude-swap/bin/cswap', ccswap: '/opt/ccswap/bin/ccswap' };",
    "const LAUNCHER = '/usr/local/bin/cswap';",
    'if (!Object.hasOwn(TOOLS, to)) die(usage, 2);',
    "const isLauncher = (f) => { try { return fs.realpathSync(f) === fs.realpathSync(LAUNCHER) && fs.readFileSync(f, 'utf8').includes('accounts-tool'); } catch { return false; } };",
    "return [...new Set([LAUNCHER, ...found, ...(v?.includes('/') ? [v] : [])])].filter((f) => !isLauncher(f));",
    "const r = runCswap(TOOLS[tool], ['--version']);",
    "if (r.status !== 0) die(`${tool} doesn't run (${TOOLS[tool]}: ${r.error?.code ?? `exit ${r.status}`}); nothing was changed`);",
    'const call = (tool, args) => { hold(); return runCswap(TOOLS[tool], args); };',
    "const r = call(tool, ['list', '--json', ...(tool === 'ccswap' ? ['--provider', 'claude'] : [])]);",
    "const OURS = new Set([...Object.values(TOOLS), ...['cswap', 'claude-swap', 'ccswap'].map((n) => path.join(path.dirname(LAUNCHER), n))]);",
  ]);
  const named = files.flatMap((f) => (f === ACCOUNTS ? read(f).replace(move, () => '') : read(f)).split('\n').filter((l) => /ccswap/i.test(l) && !/^\s*(?:\/\/|\*|\/\*)/.test(l) && !allowed[f]?.some((re) => re.test(l))).map((l) => `${f}: ${l.trim().slice(0, 160)}`));
  assert.deepEqual(named, []);
  // in the Dockerfile: its install, its launcher, the pins and the build's check, and nowhere else (the boot, the box's commands)
  const rest = [/^RUN <<'EOF'\nset -e\nexport UV_NO_CACHE=1\ncat > \/tmp\/ccswap\.txt[\s\S]*?\nEOF$/m, /^COPY --chmod=755 <<'EOF' \/usr\/local\/bin\/cswap\n[\s\S]*?\nEOF$/m, /^ARG CCSWAP_VERSION=.*$/m, /^ENV CCSWAP_TELEMETRY=0$/m, /^ +DEVTEAM_BOX_TOOLS="[\s\S]*?\nRUN <<'EOF'\n[\s\S]*?\nEOF$/m]
    .reduce((t, re) => { assert.match(t, re); return t.replace(re, ''); }, df);
  assert.deepEqual(code(rest).split('\n').filter((l) => /ccswap/i.test(l)), []);
});

test('D1 help and the README name every tool the image ships', () => {
  const NAMES = { 'claude-code': 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
  const tools = [.../^ +DEVTEAM_BOX_TOOLS="(.*)"$/m.exec(df)[1].matchAll(/([\w-]+)=/g)].map(([, n]) => NAMES[n] ?? n).sort();
  const listed = (text, re) => (re.exec(text)?.[1] ?? '').replaceAll('`', '').split(/, | and /).sort();
  const read = (f) => fs.readFileSync(path.join(here, '..', f), 'utf8');
  assert.deepEqual(listed(read('docs/devteam/scripts/lib/help.mjs'), /tool pins in cloud\/Dockerfile \(([^)]*)\)/), tools, 'help');
  assert.deepEqual(listed(read('README.md'), /each at a pinned version that `box-status` shows: ([^.]*)\./), tools, 'the README');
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

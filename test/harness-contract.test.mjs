// harness@1: the table in docs/devteam/scripts/lib/harness.mjs, its contract (test/contracts/harness.md)
// and the fake harness (test/fixtures/harness/fake), held to one another; the codex entry to its
// recording; and claude-code to the default settings. Every HOME here is made up: no test reads the
// machine's own logins, and none starts a real harness.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HARNESSES, HARNESS_CLAUDE_MANAGED, HARNESS_HEAD_MAX, harnessProblem, harnesses } from '../docs/devteam/scripts/lib/harness.mjs';
import { SETTINGS_DEFAULTS } from '../docs/devteam/scripts/lib/settings-defaults.mjs';
import { supervisorResumeCommand } from '../docs/devteam/scripts/lib/accounts.mjs';
import { USAGE_SOURCES } from '../docs/devteam/scripts/lib/spend.mjs';
import { PANE_WAITS } from '../docs/devteam/scripts/lib/graph.mjs';
import { PANE_BUSY } from '../docs/devteam/scripts/lib/panes.mjs';
import { shq } from '../docs/devteam/scripts/lib/scores.mjs';
import { hasTmux } from './lib/kit.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULE = path.join(root, 'docs', 'devteam', 'scripts', 'lib', 'harness.mjs');
const DOC = fs.readFileSync(path.join(root, 'test', 'contracts', 'harness.md'), 'utf8');
const FAKE = path.join(root, 'test', 'fixtures', 'harness', 'fake');
const RECORDED = path.join(root, 'test', 'fixtures', 'harness', 'recorded', 'codex');
const TEST_RUN = { DEVTEAM_TEST_HARNESS: path.join(FAKE, 'harness.cjs'), NODE_TEST_CONTEXT: 'child-v8' };
// its entry as it is, so a break in harnesses() shows in that function's own tests
const fake = createRequire(import.meta.url)(TEST_RUN.DEVTEAM_TEST_HARNESS).entry;
const claude = HARNESSES['claude-code'], codex = HARNESSES.codex;
const ID = '0a1b2c3d-0000-4000-8000-000000000001', ID2 = '0a1b2c3d-0000-4000-8000-000000000002';
const POINTER = 'Your prompt is in the file /tmp/p.txt. Read all of it.';

// a made-up HOME a test, and none of the variables that would point a harness elsewhere
const OWN = /^(HOME$|CLAUDE|ANTHROPIC_|CODEX_|OPENAI_|FAKE_HARNESS_|DEVTEAM_|TMUX$|TMUX_PANE$)/;
const kept = {};
let base;
before(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'harness-')));
  for (const k of Object.keys(process.env)) if (OWN.test(k)) { kept[k] = process.env[k]; delete process.env[k]; }
});
after(() => { Object.assign(process.env, kept); fs.rmSync(base, { recursive: true, force: true }); });
function home(files = {}) {
  const dir = fs.mkdtempSync(path.join(base, 'home-'));
  process.env.HOME = dir;
  for (const [f, v] of Object.entries(files)) put(path.join(dir, f), v);
  return dir;
}
function put(file, v) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v));
  return file;
}
const folder = () => fs.mkdtempSync(path.join(base, 'work.'));

// --- the entries' shape ----------------------------------------------------------------------------
test('the table holds claude-code and codex, whole, and cannot be changed', () => {
  assert.deepEqual(Object.keys(HARNESSES), ['claude-code', 'codex']);
  for (const [name, e] of [...Object.entries(HARNESSES), ['fake', fake]]) assert.equal(harnessProblem(e), null, name);
  assert.throws(() => { HARNESSES.other = {}; }, TypeError);
  assert.throws(() => { codex.process.helpers.push('x'); }, TypeError);
  for (const e of [claude, codex]) assert.ok(Object.hasOwn(USAGE_SOURCES, e.usage), `${e.usage} is a key of USAGE_SOURCES`);
});

test('what a launch sets and what is measured, for each entry', () => {
  const of = ({ env, process, usage, accounts }) => ({ env, process, usage, accounts });
  // Claude Code's updater has a variable, Codex's only its arguments
  assert.deepEqual(of(claude), { env: { DISABLE_AUTOUPDATER: '1' }, process: { name: 'claude', helpers: [] }, usage: 'claude-code', accounts: 'claude' });
  assert.deepEqual(of(codex), { env: {}, process: { name: 'codex', helpers: ['codex-code-mode-host'] }, usage: 'codex', accounts: 'codex' });
});

const WRONG = {
  bin: ['', 7], version: ['--version', { args: ['--version'] }, { args: '--version', read: () => null }], start: ['--yes'], resume: ['--resume'], sessionId: ['x'],
  env: [null, ['A=1'], { A: 1 }, { 'A B': 'x' }], process: ['codex', { name: 'codex' }, { name: 'codex', helpers: 'x' }, { helpers: [] }], usage: [7, ''], accounts: [{}],
  signedIn: ['yes', null], skills: [true, null],
};
const NULLABLE = ['resume', 'sessionId', 'process', 'usage', 'accounts'];
for (const field of Object.keys(WRONG)) {
  test(`harnessProblem names ${field}: missing, of the wrong type, and null`, () => {
    const { [field]: _, ...without } = fake;
    assert.equal(harnessProblem(without), `${field} is missing`);
    for (const v of WRONG[field]) assert.match(harnessProblem({ ...fake, [field]: v }) ?? 'no problem', new RegExp(`^${field} must be `), JSON.stringify(v));
    const asNull = harnessProblem({ ...fake, [field]: null });
    if (NULLABLE.includes(field)) assert.equal(asNull, null, 'null says not known');
    else assert.match(asNull ?? 'no problem', new RegExp(`^${field} must be `));
  });
}
test('harnessProblem: the first in order is named, a field it does not know is no problem, and no entry is one', () => {
  // built up a field at a time, each next one is the one it names
  const part = {};
  for (const field of Object.keys(WRONG)) { assert.equal(harnessProblem(part), `${field} is missing`); part[field] = fake[field]; }
  assert.equal(harnessProblem(part), null);
  assert.equal(harnessProblem({ ...fake, tools: 7 }), null);
  for (const v of [null, undefined, 'codex', []]) assert.equal(harnessProblem(v), 'the entry is not an object');
});
test('the contract\'s table names every field, in the order they are checked, and which may be null', () => {
  const rows = DOC.split('## 2.')[1].split('## 3.')[0].split('\n').filter((l) => l.startsWith('| `')).map((l) => l.split('|').map((c) => c.trim()));
  assert.deepEqual(rows.flatMap((r) => [...r[1].matchAll(/`(\w+)/g)].map((m) => m[1])), Object.keys(WRONG));
  assert.deepEqual(rows.filter((r) => r[3]).map((r) => /`(\w+)/.exec(r[1])[1]), NULLABLE);
});

// --- its imports -----------------------------------------------------------------------------------
test('harness.mjs imports only node: modules, and the contract says so', () => {
  const text = fs.readFileSync(MODULE, 'utf8');
  const from = [...text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*'([^']+)'|^\s*import\s*'([^']+)'|\bimport\(\s*([^)]*)\)/gm)].map((m) => m[1] ?? m[2] ?? m[3]);
  assert.ok(from.length > 0);
  assert.deepEqual(from.filter((f) => !f.startsWith('node:')), []);
  assert.deepEqual(text.match(/['"`]\.\.?\/[^\n]*/g), null, 'nor names one of the kit\'s files, for createRequire to load');
  assert.match(DOC, /\*\*imports only `node:` modules\*\*/);
});

// --- start and resume ------------------------------------------------------------------------------
test('claude-code starts and resumes with exactly the default settings\' arguments', () => {
  const typed = (cmd) => cmd.split(' ');
  assert.deepEqual([claude.bin, ...claude.start(POINTER)], [...typed(SETTINGS_DEFAULTS.agent_command), POINTER]);
  assert.deepEqual([claude.bin, ...claude.resume(null, POINTER)], [...typed(SETTINGS_DEFAULTS.resume_command), POINTER]);
  assert.deepEqual([claude.bin, ...claude.resume(ID, POINTER)], [...typed(supervisorResumeCommand(ID, SETTINGS_DEFAULTS)), POINTER]);
  // the policy file, where makeSession puts it
  const P = '/run/agent/w-claude.json', withPolicy = (cmd) => typed(cmd.replace(/^claude/, `claude --settings ${P}`));
  assert.deepEqual([claude.bin, ...claude.start(POINTER, { policy: P })], [...withPolicy(SETTINGS_DEFAULTS.agent_command), POINTER]);
  assert.deepEqual([claude.bin, ...claude.resume(null, POINTER, { policy: P })], [...withPolicy(SETTINGS_DEFAULTS.resume_command), POINTER]);
});
test('codex starts and resumes unattended, with no shared server and no updates, and trusts only a folder it is given', () => {
  const flags = ['--no-daemon', '--dangerously-bypass-approvals-and-sandbox', '-c', 'check_for_update_on_startup=false', '-c', 'features.in_app_updates=false'];
  assert.deepEqual(codex.start(POINTER), [...flags, POINTER]);
  assert.deepEqual(codex.start(POINTER, { policy: '/run/p.json' }), [...flags, POINTER], 'an option it has no use for');
  assert.deepEqual(codex.resume(ID, POINTER), ['resume', ...flags, ID, POINTER]);
  const PATH = '/guard:/usr/bin';
  assert.deepEqual(codex.start(POINTER, { path: PATH }), [...flags, '-c', 'shell_environment_policy.set.PATH="/guard:/usr/bin"', POINTER], 'the PATH its commands see');
  const trust = ['-c', 'projects={"/w/.worktrees/a \\"b\\""={trust_level="trusted"}}'];
  assert.deepEqual(codex.start(POINTER, { trust: '/w/.worktrees/a "b"' }), [...flags, ...trust, POINTER]);
  assert.deepEqual(codex.resume(ID, POINTER, { trust: '/w/.worktrees/a "b"' }), ['resume', ...flags, ...trust, ID, POINTER]);
});
test('the pointer is the last argument, whole and unchanged', () => {
  const nasty = 'It\'s "quoted", costs $HOME and `id`\nand has a second line; \\ done ';
  for (const e of [claude, codex, fake]) for (const args of [e.start(nasty), e.resume(ID, nasty)]) {
    assert.ok(Array.isArray(args) && args.every((a) => typeof a === 'string'));
    assert.equal(args.at(-1), nasty);
  }
});
test('a pointer or an id that could be read as something else throws, and nothing is returned to type', () => {
  for (const e of [claude, codex, fake]) {
    for (const p of ['', '  ', undefined, null, 7, '-p', '--help', 'a\0b']) {
      assert.throws(() => e.start(p), TypeError, `start ${JSON.stringify(p)}`);
      assert.throws(() => e.resume(ID, p), TypeError, `resume ${JSON.stringify(p)}`);
    }
    for (const id of ['', '--last', 'a b', '$(x)', undefined, 7]) assert.throws(() => e.resume(id, POINTER), TypeError, `id ${JSON.stringify(id)}`);
  }
  for (const e of [codex, fake]) assert.throws(() => e.resume(null, POINTER), TypeError);
});
test('the version is read from what each program prints', () => {
  assert.equal(claude.version.read('2.1.358 (Claude Code)\n'), '2.1.358');
  assert.equal(codex.version.read('WARNING: proceeding\ncodex-cli 0.180.0\n'), '0.180.0');
  for (const e of [claude, codex, fake]) assert.equal(e.version.read('command not found'), null);
});

// --- the fake in the table -------------------------------------------------------------------------
test('the fake is in the table only in a test run, and a real launch ignores it', () => {
  const names = (env) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(pathToFileURL(MODULE).href)}); process.stdout.write(Object.keys(m.harnesses()).join(' ') + ' | ' + Object.keys(m.HARNESSES).join(' '));`], { env: { PATH: process.env.PATH, HOME: base, ...env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  assert.equal(names(TEST_RUN), 'claude-code codex fake | claude-code codex');
  assert.equal(names({ DEVTEAM_TEST_HARNESS: TEST_RUN.DEVTEAM_TEST_HARNESS }), 'claude-code codex | claude-code codex');
  assert.equal(names({ NODE_TEST_CONTEXT: 'child-v8' }), 'claude-code codex | claude-code codex');
  // the contract gives these three variables, and no other way
  for (const v of ['DEVTEAM_TEST_HARNESS=<full path of test/fixtures/harness/fake/harness.cjs>', 'NODE_TEST_CONTEXT=child-v8', 'PATH=<full path of test/fixtures/harness/fake/bin>:$PATH']) assert.ok(DOC.includes(`\n${v}`), v);
});
test('in a test run, a module that is no whole new entry throws', () => {
  const dir = folder();
  const as = (name, text) => ({ ...TEST_RUN, DEVTEAM_TEST_HARNESS: put(path.join(dir, name), text) });
  assert.throws(() => harnesses({ ...TEST_RUN, DEVTEAM_TEST_HARNESS: 'fake/harness.cjs' }), /must be a full path/);
  assert.throws(() => harnesses({ ...TEST_RUN, DEVTEAM_TEST_HARNESS: path.join(dir, 'none.cjs') }), /none\.cjs/);
  assert.throws(() => harnesses(as('a.cjs', 'module.exports = { name: "x", entry: {} };')), /bin is missing/);
  assert.throws(() => harnesses(as('b.cjs', 'module.exports = { entry: {} };')), /it has no name/);
  assert.throws(() => harnesses(as('c.cjs', 'module.exports = { name: "codex", entry: {} };')), /codex is a real harness/);
});

// --- sessions --------------------------------------------------------------------------------------
const T0 = Date.parse('2026-12-20T23:30:00.000Z');
const iso = (min) => new Date(T0 + min * 60e3).toISOString();
const slug = (d) => fs.realpathSync(d).replace(/[^a-zA-Z0-9]/g, '-');
// a Claude Code session file, as 2.1.358 begins one: undated records first
function claudeSession(h, dir, id, min, { entrypoint = 'cli', cwd = fs.realpathSync(dir) } = {}) {
  return put(path.join(h, '.claude', 'projects', slug(dir), `${id}.jsonl`), [{ type: 'mode', mode: 'normal', sessionId: id }, { type: 'attachment', timestamp: iso(min), cwd, sessionId: id, entrypoint }, { type: 'user', timestamp: iso(min + 1), cwd, sessionId: id }].map((o) => JSON.stringify(o)).join('\n') + '\n');
}
function codexSession(h, dir, id, min, { originator = 'codex-tui', day = iso(min).slice(0, 10) } = {}) {
  return put(path.join(h, '.codex', 'sessions', ...day.split('-'), `rollout-${id}.jsonl`), `${JSON.stringify({ timestamp: iso(min), type: 'session_meta', payload: { id, cwd: dir, timestamp: iso(min), originator } })}\n`);
}
for (const [name, e, make, scripted, sessions] of [
  ['claude-code', claude, claudeSession, { entrypoint: 'sdk-cli' }, (h, d) => path.join(h, '.claude', 'projects', slug(d))],
  ['codex', codex, codexSession, { originator: 'codex_exec' }, (h) => path.join(h, '.codex', 'sessions', '2026', '12', '20')],
]) {
  test(`${name}: the first session begun in the folder since the launch, and no other`, () => {
    const h = home(), w = folder(), other = folder();
    assert.equal(e.sessionId(w, iso(0)), null, 'no records at all');
    make(h, w, 'before', -5);
    make(h, other, 'elsewhere', 1);
    assert.equal(e.sessionId(w, iso(0)), null, 'one begun before the launch, one in another folder');
    make(h, w, 'script', 2, scripted);
    assert.equal(e.sessionId(w, iso(0)), null, 'a script\'s run');
    make(h, w, ID2, 45); // past midnight, UTC
    make(h, w, ID, 10);
    assert.equal(e.sessionId(w, iso(0)), ID);
    assert.equal(e.sessionId(w, T0), ID, 'since in milliseconds');
    assert.equal(e.sessionId(w, iso(10)), ID, 'begun at that very moment');
    assert.equal(e.sessionId(w, iso(11)), ID2, 'a later launch has its own');
    const link = path.join(base, `link-${path.basename(w)}`);
    fs.symlinkSync(w, link);
    assert.equal(e.sessionId(link, iso(0)), ID, 'the folder by another path');
    for (const [d, s] of [[w, 'soon'], [w, undefined], [w, null], ['', iso(0)], [undefined, iso(0)]]) assert.equal(e.sessionId(d, s), null);
  });
  test(`${name}: a record that can't be read or has no start in reach makes it null; one with no session is passed over`, () => {
    const h = home(), w = folder();
    make(h, w, ID, 10);
    const beside = (f, text) => put(path.join(sessions(h, w), f), text);
    beside('rollout-junk.jsonl', 'not json\n{"type":"mode"}\n');
    assert.equal(e.sessionId(w, iso(0)), ID);
    const long = beside('rollout-long.jsonl', `{"type":"x","text":"${'x'.repeat(HARNESS_HEAD_MAX)}"}\n`);
    assert.equal(e.sessionId(w, iso(0)), null, 'no start in its first 1 MiB');
    fs.rmSync(long);
    const whole = fs.readFileSync(make(h, w, 'cut', 2), 'utf8').split('\n').at(name === 'codex' ? 0 : 1);
    const cut = beside('rollout-cut-short.jsonl', whole.slice(0, -1));
    fs.rmSync(path.join(sessions(h, w), name === 'codex' ? 'rollout-cut.jsonl' : 'cut.jsonl'));
    assert.equal(e.sessionId(w, iso(0)), null, 'its first line cut short');
    fs.writeFileSync(cut, '');
    assert.equal(e.sessionId(w, iso(0)), null, 'nothing in it yet');
    fs.rmSync(cut);
    assert.equal(e.sessionId(w, iso(0)), ID);
    fs.mkdirSync(path.join(sessions(h, w), 'rollout-folder.jsonl')); // reading it fails, for root too
    assert.equal(e.sessionId(w, iso(0)), null, 'can\'t be read');
  });
}
test('codex: the day folders are read from a day before the launch, and a record two pieces long is read whole', () => {
  const h = home(), w = folder();
  codexSession(h, w, 'west', 5, { day: '2026-12-19' }); // a machine west of UTC
  assert.equal(codex.sessionId(w, iso(0)), 'west');
  const h2 = home();
  put(path.join(h2, '.codex/sessions/2026/12/20/rollout-big.jsonl'), `${JSON.stringify({ type: 'session_meta', payload: { base_instructions: 'é'.repeat(90e3), id: ID, cwd: w, timestamp: iso(1), originator: 'codex-tui' } })}\n`);
  assert.equal(codex.sessionId(w, iso(0)), ID);
});

// --- codex and its recording -----------------------------------------------------------------------
test('codex reads its recording: the session\'s id, and its process', () => {
  const h = home();
  put(path.join(h, '.codex/sessions/2026/12/31/rollout-recorded.jsonl'), fs.readFileSync(path.join(RECORDED, 'session.jsonl'), 'utf8'));
  assert.equal(codex.sessionId('/scratch/work', '2026-12-31T23:59:00Z'), '00000000-0000-0000-0000-000000000002');
  assert.equal(codex.sessionId('/scratch/work', '2027-01-01T00:00:00Z'), null);
  // the pane's shell, the program, then its helper and the shell of the command it runs
  const seen = fs.readFileSync(path.join(RECORDED, 'processes.txt'), 'utf8').trimEnd().split('\n').map((l) => ({ depth: l.search(/\d/) / 2, program: path.basename(l.trim().split(' ')[1]) }));
  assert.deepEqual(seen.filter((p) => p.depth === 1).map((p) => p.program), [codex.process.name]);
  assert.deepEqual(seen.filter((p) => p.depth === 2 && p.program !== 'bash').map((p) => p.program), codex.process.helpers);
  assert.deepEqual(fs.readdirSync(path.join(RECORDED, 'screens')).sort(), ['busy-command', 'busy-starting', 'idle', 'idle-resumed', 'question-approval', 'start', 'trust'].map((s) => `${s}.txt`).sort());
});

// --- signed in, and skills -------------------------------------------------------------------------
const TOKEN = 'made-up-token-7f3a';
const PLUGIN = 'superpowers@superpowers-dev', CACHE = '.codex/plugins/cache/superpowers-dev/superpowers/7.1.0/x';
const codexPlugin = (line, more = '') => `[tui]\nx = 1\n\n[plugins."${PLUGIN}"]\n${line}\n\n[plugins."other@x"]\nenabled = ${line.includes('true') ? 'false' : 'true'}\n${more}`;
const claudePlugins = (o = {}) => ({ version: 2, plugins: { [PLUGIN]: [{ scope: 'user', installPath: '@/plugin', ...o }] } });
const on = (v) => ({ enabledPlugins: { [PLUGIN]: v } });
// where Claude Code may be signed in another way, its no is never sure
const UNSURE = process.platform === 'darwin' || fs.existsSync(HARNESS_CLAUDE_MANAGED);
const STATES = [
  // [entry, question, answer, the case, files, variables]
  ['claude-code', 'signedIn', 'yes', 'a login', { '.claude/.credentials.json': { claudeAiOauth: { accessToken: TOKEN, refreshToken: TOKEN } } }],
  ['claude-code', 'signedIn', UNSURE ? 'unknown' : 'no', 'nothing', {}],
  ['claude-code', 'signedIn', UNSURE ? 'unknown' : 'no', 'only a tool server\'s login', { '.claude/.credentials.json': { mcpOAuth: { x: { accessToken: TOKEN } } } }],
  ['claude-code', 'signedIn', 'unknown', 'a file that is not JSON', { '.claude/.credentials.json': `{"claudeAiOauth": "${TOKEN}` }],
  ['claude-code', 'signedIn', 'unknown', 'a folder in its place', { '.claude/.credentials.json/x': '' }],
  ['claude-code', 'signedIn', 'unknown', 'a key in the environment', {}, { ANTHROPIC_API_KEY: TOKEN }],
  ['claude-code', 'signedIn', 'unknown', 'a cloud provider', {}, { CLAUDE_CODE_USE_MANTLE: '1' }],
  ['claude-code', 'signedIn', 'unknown', 'a token by its descriptor', {}, { CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '3' }],
  ['claude-code', 'signedIn', 'unknown', 'a key it keeps itself', { '.claude.json': { primaryApiKey: TOKEN } }],
  ['claude-code', 'signedIn', 'unknown', 'a state file that is not JSON', { '.claude.json': '{' }],
  ['claude-code', 'signedIn', 'unknown', 'variables in its settings', { '.claude/settings.json': { env: { ANTHROPIC_API_KEY: TOKEN } } }],
  ['claude-code', 'signedIn', 'unknown', 'a key helper', { '.claude/settings.json': { apiKeyHelper: 'get-key' } }],
  ['claude-code', 'skills', 'yes', 'installed and on', { '.claude/plugins/installed_plugins.json': claudePlugins(), '.claude/settings.json': on(true), 'plugin/x': '' }],
  ['claude-code', 'skills', 'no', 'nothing', {}],
  ['claude-code', 'skills', 'no', 'other plugins only', { '.claude/plugins/installed_plugins.json': { plugins: { 'x@y': [{}] } } }],
  ['claude-code', 'skills', 'no', 'turned off', { '.claude/plugins/installed_plugins.json': claudePlugins(), '.claude/settings.json': on(false), 'plugin/x': '' }],
  ['claude-code', 'skills', 'unknown', 'its folder gone', { '.claude/plugins/installed_plugins.json': claudePlugins(), '.claude/settings.json': on(true) }],
  ['claude-code', 'skills', 'unknown', 'for one project only', { '.claude/plugins/installed_plugins.json': claudePlugins({ scope: 'project' }), '.claude/settings.json': on(true), 'plugin/x': '' }],
  ['claude-code', 'skills', 'unknown', 'a list that is not JSON', { '.claude/plugins/installed_plugins.json': '{' }],
  ['codex', 'signedIn', 'yes', 'a login', { '.codex/auth.json': { OPENAI_API_KEY: null, tokens: { access_token: TOKEN, refresh_token: TOKEN } } }],
  ['codex', 'signedIn', 'yes', 'a key', { '.codex/auth.json': { OPENAI_API_KEY: TOKEN } }],
  ['codex', 'signedIn', 'no', 'nothing', {}],
  ['codex', 'signedIn', 'unknown', 'a file with neither', { '.codex/auth.json': {} }],
  ['codex', 'signedIn', 'unknown', 'a file that is not JSON', { '.codex/auth.json': TOKEN }],
  ['codex', 'signedIn', 'unknown', 'the system\'s keyring', { '.codex/config.toml': 'cli_auth_credentials_store = "keyring"\n' }],
  ['codex', 'signedIn', 'unknown', 'a key in the environment', {}, { OPENAI_API_KEY: TOKEN }],
  ['codex', 'skills', 'yes', 'installed and on', { '.codex/config.toml': codexPlugin('enabled = true'), [CACHE]: '' }],
  ['codex', 'skills', 'no', 'nothing', {}],
  ['codex', 'skills', 'no', 'other plugins only', { '.codex/config.toml': '[plugins."x@y"]\nenabled = true\n' }],
  ['codex', 'skills', 'no', 'turned off', { '.codex/config.toml': codexPlugin('enabled = false'), [CACHE]: '' }],
  ['codex', 'skills', 'yes', 'off from one marketplace, on from another', { '.codex/config.toml': codexPlugin('enabled = true', '\n').replace('[plugins."other@x"]\nenabled = false', '').replace('[tui]\nx = 1', '[plugins."superpowers@old"]\nenabled = false'), [CACHE]: '' }],
  ['codex', 'skills', 'unknown', 'off in one table, on in a form it does not read', { '.codex/config.toml': codexPlugin('enabled = false', `\n[plugins.'superpowers@other']\nenabled = true\n`) }],
  ['codex', 'skills', 'unknown', 'its folder gone', { '.codex/config.toml': codexPlugin('enabled = true') }],
  ['codex', 'skills', 'unknown', 'written another way', { '.codex/config.toml': `plugins = { "${PLUGIN}" = { enabled = true } }\n`, [CACHE]: '' }],
  ['codex', 'skills', 'unknown', 'a folder in its config\'s place', { '.codex/config.toml/x': '' }],
  ['fake', 'signedIn', 'yes', 'said so', { '.fake-harness/signed-in': 'yes\n' }],
  ['fake', 'signedIn', 'no', 'nothing', {}],
  ['fake', 'signedIn', 'unknown', 'said so', { '.fake-harness/signed-in': 'unknown\n' }],
  ['fake', 'skills', 'yes', 'said so', { '.fake-harness/skills': 'yes\n' }],
  ['fake', 'skills', 'no', 'nothing', {}],
  ['fake', 'skills', 'unknown', 'said so', { '.fake-harness/skills': 'unknown\n' }],
];
test('signedIn() and skills() answer yes, no and unknown for every entry', () => {
  for (const [name, ask, want, what, files, env = {}] of STATES) {
    const h = home();
    for (const [f, v] of Object.entries(files)) put(path.join(h, f), typeof v === 'string' ? v : JSON.stringify(v).replaceAll('@/', `${h}/`));
    Object.assign(process.env, env);
    try { assert.equal({ ...HARNESSES, fake }[name][ask](), want, `${name} ${ask}: ${what}`); } finally { for (const k of Object.keys(env)) delete process.env[k]; }
  }
  for (const name of ['claude-code', 'codex', 'fake']) for (const ask of ['signedIn', 'skills']) assert.deepEqual([...new Set(STATES.filter((s) => s[0] === name && s[1] === ask).map((s) => s[2]))].sort(), ['no', 'unknown', 'yes'], `${name} ${ask}`);
});
test('a harness\'s own folder, moved by its variable, is where its sessions, login and skills are read', (t) => {
  const h = home(), moved = home(), w = folder();
  process.env.HOME = h; // where there is nothing
  t.after(() => { delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME; });
  claudeSession(moved, w, ID, 1);
  codexSession(moved, w, ID2, 1);
  put(path.join(moved, '.claude/.credentials.json'), { claudeAiOauth: { accessToken: TOKEN } });
  put(path.join(moved, '.claude/plugins/installed_plugins.json'), claudePlugins({ installPath: moved }));
  put(path.join(moved, '.claude/settings.json'), on(true));
  put(path.join(moved, '.codex/auth.json'), { OPENAI_API_KEY: TOKEN });
  put(path.join(moved, '.codex/config.toml'), codexPlugin('enabled = true'));
  put(path.join(moved, CACHE), '');
  const all = (e) => [e.sessionId(w, iso(0)), e.signedIn(), e.skills()];
  assert.deepEqual(all(codex), [null, 'no', 'no']);
  process.env.CLAUDE_CONFIG_DIR = path.join(moved, '.claude');
  process.env.CODEX_HOME = path.join(moved, '.codex');
  assert.deepEqual(all(claude), [ID, 'yes', 'yes'], 'CLAUDE_CONFIG_DIR');
  assert.deepEqual(all(codex), [ID2, 'yes', 'yes'], 'CODEX_HOME');
  fs.rmSync(path.join(moved, '.claude/.credentials.json'));
  assert.equal(claude.signedIn(), UNSURE ? 'unknown' : 'no');
  put(path.join(moved, '.claude/.claude.json'), { primaryApiKey: TOKEN });
  assert.equal(claude.signedIn(), 'unknown', 'its state file is moved too');
});
test('claude-code: an organisation\'s managed settings make a missing login unknown', (t) => {
  home();
  const real = fs.existsSync;
  t.mock.method(fs, 'existsSync', (p) => p === HARNESS_CLAUDE_MANAGED || real(p));
  assert.equal(claude.signedIn(), 'unknown');
});
test('they print nothing, whatever the files hold', () => {
  const h = home({ '.claude/.credentials.json': `{"claudeAiOauth": "${TOKEN}`, '.codex/auth.json': TOKEN, '.claude/plugins/installed_plugins.json': TOKEN, '.codex/config.toml': `superpowers@ ${TOKEN}` });
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const { harnesses } = await import(${JSON.stringify(pathToFileURL(MODULE).href)}); for (const e of Object.values(harnesses())) { e.signedIn(); e.skills(); }`], { env: { PATH: process.env.PATH, HOME: h, ...TEST_RUN }, encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
});

// --- the fake in a real pane -----------------------------------------------------------------------
test('the fake runs in a tmux pane: its pointer whole, its screens, its commands, its session', { skip: hasTmux ? false : 'no tmux', timeout: 120e3 }, async () => {
  const h = home(), w = folder(), sock = path.join(base, 'tmux.sock');
  // a server of its own by its socket, through lib/kit.mjs's private TMUX_TMPDIR
  const env = { PATH: `${path.join(FAKE, 'bin')}:${path.dirname(process.execPath)}:${process.env.PATH}`, HOME: h, TERM: 'xterm-256color', LANG: 'C.UTF-8', TMUX_TMPDIR: process.env.TMUX_TMPDIR };
  const tmux = (...a) => { const r = spawnSync('tmux', ['-S', sock, '-u', ...a], { env, encoding: 'utf8' }); assert.equal(r.status, 0, `tmux ${a[0]}: ${r.stderr}`); return r.stdout; };
  const screen = () => tmux('capture-pane', '-p', '-t', 'fake');
  const type = (line) => { tmux('send-keys', '-t', 'fake', '-l', line); tmux('send-keys', '-t', 'fake', 'Enter'); };
  const seen = async (ok, what) => { const end = Date.now() + 15e3; for (;;) { const s = screen(); if (ok(s)) return s; if (Date.now() > end) assert.fail(`${what}, not on the screen:\n${s}`); await new Promise((r) => setTimeout(r, 50)); } };
  const busy = (s) => s.split('\n').some((l) => PANE_BUSY.test(l));
  const waits = (s) => PANE_WAITS.filter(([, re]) => s.split('\n').some((l) => re.test(l.trim()))).map(([k]) => k);
  const shell = (s) => /(^|\n)bash-[\d.]+[$#]$/.test(s.trimEnd());
  const records = (id) => fs.readFileSync(path.join(h, '.fake-harness', 'sessions', `${id}.jsonl`), 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l));
  const launch = (args) => type([fake.bin, ...args].map(shq).join(' '));
  tmux('new-session', '-d', '-x', '160', '-y', '40', '-s', 'fake', '-c', w, '/bin/bash --norc --noprofile');
  try {
    const pointer = 'It\'s "quoted", costs $HOME and `id`\nand has a second line; \\ done';
    await seen(shell, 'the shell');
    const since = new Date().toISOString();
    launch(fake.start(pointer));
    const idle = await seen((s) => s.includes('● Ready.'), 'the idle screen');
    assert.ok(idle.includes('❯ It\'s "quoted", costs $HOME and `id`\nand has a second line; \\ done'), `its prompt:\n${idle}`);
    assert.deepEqual([busy(idle), waits(idle)], [false, []], 'idle, by the kit\'s patterns');
    const id = fake.sessionId(w, since);
    assert.deepEqual(records(id)[1].args, ['--yes', pointer], 'one argument, unchanged');

    type('/busy');
    const b = await seen(busy, 'the busy screen');
    assert.deepEqual(waits(b), []);
    type('/limit');
    const l = await seen((s) => waits(s).length > 0, 'the limit screen');
    assert.deepEqual([busy(l), waits(l)], [false, ['limit']]);
    type('/idle');
    await seen((s) => s.includes('● Ready.'), 'the idle screen again');
    type('/run ps -o ppid= -p $$; exit 3');
    await seen((s) => /^ +exit 3$/m.test(s), 'the command\'s end');
    const ran = records(id).find((r) => r.type === 'command');
    const pane = Number(tmux('display-message', '-p', '-t', 'fake', '#{pane_pid}'));
    const parent = spawnSync('ps', ['-o', 'ppid=', '-p', ran.output.trim()], { encoding: 'utf8' });
    assert.deepEqual([ran.code, Number(parent.stdout)], [3, pane], 'its command is the harness\'s child, and the harness the pane shell\'s');
    const shown = spawnSync('ps', ['-o', 'args=', '-p', ran.output.trim()], { encoding: 'utf8' }).stdout.trim().split(' ')[0];
    assert.equal(path.basename(shown), fake.process.name, 'and shows under the name its entry gives');

    // later runs in the folder: a script's, then another session in the pane
    const run = (args, cwd) => assert.equal(spawnSync(path.join(FAKE, 'bin', 'fake-harness'), args, { cwd, env, encoding: 'utf8' }).status, 0);
    run(['-p', 'review this'], w);
    type('/quit');
    await seen(shell, 'the shell again');
    const again = new Date().toISOString();
    launch(fake.start('a second session'));
    await seen((s) => s.includes('❯ a second session'), 'the second session');
    assert.equal(fake.sessionId(w, since), id, 'the first since the launch, not a later run');
    const second = fake.sessionId(w, again);
    assert.ok(second && second !== id);

    type('/quit');
    await seen(shell, 'the shell again');
    launch(fake.resume(id, 'carry on'));
    await seen((s) => s.includes('❯ carry on'), 'the resumed session');
    assert.equal(records(id).at(-1).text, 'carry on', 'a resume adds to the same record');
    assert.equal(fake.sessionId(w, since), id);
  } finally { spawnSync('tmux', ['-S', sock, 'kill-server'], { env }); }
});
test('the fake\'s session is null while a record is not whole', () => {
  const h = home(), w = folder();
  put(path.join(h, '.fake-harness', 'sessions', 'a.jsonl'), `${JSON.stringify({ type: 'session', id: ID, cwd: w, at: iso(1), script: false })}\n`);
  assert.equal(fake.sessionId(w, iso(0)), ID);
  for (const bad of [undefined, '', 7]) assert.equal(fake.sessionId(bad, 0), null, 'no folder');
  put(path.join(h, '.fake-harness', 'sessions', 'b.jsonl'), '');
  assert.equal(fake.sessionId(w, iso(0)), null);
});
test('the fake\'s version is read from the program itself', () => {
  const r = spawnSync(process.execPath, [path.join(FAKE, 'bin', fake.bin), ...fake.version.args], { encoding: 'utf8' });
  assert.equal(fake.version.read(r.stdout), '1.0.0');
});

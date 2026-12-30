/* imports start */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
/* imports end */
// harness@1 (test/contracts/harness.md): how each agent harness is started, resumed, recognised and
// measured. One entry a harness, built from a recording of the real program; what no recording shows
// is null, which reads as unknown. Imports only node: modules, so any module can read it without a
// cycle: what needs the rest of the kit is passed in by the caller (the policy file) or named by its
// key (usage, in spend.mjs's USAGE_SOURCES). Nothing here prints, writes, or starts a program.

// The most of a session's file that is read to find where it begins.
export const HARNESS_HEAD_MAX = 1024 * 1024;

const harnessHome = (variable, folder) => process.env[variable] || path.join(os.homedir(), folder);
const harnessRealPath = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const harnessWords = (v) => typeof v === 'string' && v.trim() !== '';

// A file's first lines, parsed, handed to pick until it answers: { hit }, {} when the whole file was
// read and none did (no session in it), or null when it can't be told (unreadable, empty, a last
// line cut short, or past the cap).
function harnessFirstRecord(file, pick) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const chunk = Buffer.alloc(64 * 1024);
    let held = Buffer.alloc(0), read = 0;
    for (;;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, read);
      read += n;
      held = Buffer.concat([held, chunk.subarray(0, n)]);
      for (let i = held.indexOf(10); i !== -1; i = held.indexOf(10)) {
        let o = null;
        try { o = JSON.parse(held.toString('utf8', 0, i)); } catch {}
        const hit = o && typeof o === 'object' ? pick(o) : null;
        if (hit) return { hit };
        held = held.subarray(i + 1);
      }
      if (n === 0) return held.length || !read ? null : {}; // empty, or a line cut short: it says nothing sure
      if (read >= HARNESS_HEAD_MAX) return null;
    }
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

// The first session begun in the folder at or after since (an ISO time or milliseconds), or null.
// pick gives { id, cwd, at } from a record, or null; a session it marks skip is no worker's. A file
// that can't be read might be the first, so it makes the answer null rather than a guess.
function harnessFirstSession(files, worktree, since, pick) {
  const from = typeof since === 'number' ? since : Date.parse(since);
  if (!Number.isFinite(from) || !harnessWords(worktree) || !files) return null;
  const folder = harnessRealPath(worktree);
  let first = null;
  for (const f of files) {
    const r = harnessFirstRecord(f, pick);
    if (!r) return null;
    const s = r.hit;
    const at = Date.parse(s?.at);
    if (!s || s.skip || !(at >= from) || !harnessWords(s.cwd) || harnessRealPath(s.cwd) !== folder || !HARNESS_SESSION_ID.test(s.id ?? '')) continue;
    if (!first || at < first.at) first = { id: s.id, at };
  }
  return first?.id ?? null;
}
// a folder's names; [] when it isn't there, null when it can't be read
const harnessNamesIn = (dir) => { try { return fs.readdirSync(dir); } catch (e) { return e.code === 'ENOENT' ? [] : null; } };

// An id goes on a command line, so only the characters an id has, and never a leading dash.
export const HARNESS_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const harnessCheckedId = (id) => { if (typeof id !== 'string' || !HARNESS_SESSION_ID.test(id)) throw new TypeError(`not a session id: ${JSON.stringify(id)}`); return id; };
const harnessCheckedPointer = (p) => { if (!harnessWords(p) || p.startsWith('-') || p.includes('\0')) throw new TypeError('the pointer must be text, with no leading dash and no NUL'); return p; };

// A small file's text; { missing } when it isn't there, { unreadable } when it can't be read.
const harnessTextOf = (file) => { try { return { text: fs.readFileSync(file, 'utf8') }; } catch (e) { return e.code === 'ENOENT' ? { missing: true } : { unreadable: true }; } };
const harnessJsonOf = (file) => { const t = harnessTextOf(file); if (t.text === undefined) return t; try { const v = JSON.parse(t.text); return v && typeof v === 'object' && !Array.isArray(v) ? { v } : { unreadable: true }; } catch { return { unreadable: true }; } };
const harnessAnyEnv = (names) => Object.keys(process.env).some((n) => names.test(n) && harnessWords(process.env[n]));

// ---- Claude Code. start and resume are the default agent_command and resume_command, in words; with
// an id, resume_command as supervisorResumeCommand makes it.
const harnessClaudeDir = () => harnessHome('CLAUDE_CONFIG_DIR', '.claude');
// settings an organisation puts on a Linux machine, which may hold a way in
export const HARNESS_CLAUDE_MANAGED = '/etc/claude-code/managed-settings.json';
const harnessClaudePolicyArgs = (o) => (o?.policy ? ['--settings', o.policy] : []);
const harnessClaudeCode = {
  bin: 'claude',
  version: { args: ['--version'], read: (text) => /^(\d+\.\d+\.\d+\S*) \(Claude Code\)/m.exec(String(text))?.[1] ?? null },
  start: (pointer, o) => [...harnessClaudePolicyArgs(o), '--dangerously-skip-permissions', harnessCheckedPointer(pointer)],
  resume: (id, pointer, o) => [...harnessClaudePolicyArgs(o), ...(id === null ? ['--continue'] : ['--resume', harnessCheckedId(id)]), '--dangerously-skip-permissions', harnessCheckedPointer(pointer)],
  // projects/<the folder, slugged>/<id>.jsonl; the first dated record says when and where it began.
  // `claude -p` runs say sdk-cli: a script's, never a worker in a pane.
  sessionId: (worktree, since) => {
    if (!harnessWords(worktree)) return null;
    const dir = path.join(harnessClaudeDir(), 'projects', harnessRealPath(worktree).replace(/[^a-zA-Z0-9]/g, '-'));
    const files = harnessNamesIn(dir)?.filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f));
    return harnessFirstSession(files, worktree, since, (o) => (o.timestamp && o.cwd ? { id: o.sessionId, cwd: o.cwd, at: o.timestamp, skip: /^sdk/.test(o.entrypoint ?? '') } : null));
  },
  env: { DISABLE_AUTOUPDATER: '1' },
  process: { name: 'claude', helpers: [] },
  usage: 'claude-code',
  accounts: 'claude',
  // yes: a login of Claude's own is in the file. No file login, but another way in may be set (a key,
  // a cloud provider, the machine's managed settings, the macOS keychain): unknown, since a no refuses
  // a start. Only whether a token is there is looked at.
  signedIn: () => {
    const f = harnessJsonOf(path.join(harnessClaudeDir(), '.credentials.json'));
    if (f.unreadable) return 'unknown';
    if (harnessWords(f.v?.claudeAiOauth?.accessToken) || harnessWords(f.v?.claudeAiOauth?.refreshToken)) return 'yes';
    const settings = harnessJsonOf(path.join(harnessClaudeDir(), 'settings.json'));
    if (process.platform === 'darwin' || settings.unreadable || harnessWords(settings.v?.apiKeyHelper) || settings.v?.env) return 'unknown';
    const state = harnessJsonOf(path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'));
    if (state.unreadable || harnessWords(state.v?.primaryApiKey) || fs.existsSync(HARNESS_CLAUDE_MANAGED)) return 'unknown';
    return harnessAnyEnv(/^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_OAUTH_TOKEN)/) ? 'unknown' : 'no';
  },
  // plugins/installed_plugins.json names it for every folder (scope user), and settings.json turns it on
  skills: () => {
    const f = harnessJsonOf(path.join(harnessClaudeDir(), 'plugins', 'installed_plugins.json'));
    if (f.missing) return 'no';
    if (f.unreadable) return 'unknown';
    const keys = Object.keys(f.v.plugins ?? {}).filter((k) => /^superpowers@/.test(k));
    if (!keys.length) return 'no';
    const settings = harnessJsonOf(path.join(harnessClaudeDir(), 'settings.json'));
    if (settings.unreadable) return 'unknown';
    const on = settings.v?.enabledPlugins ?? {};
    if (keys.every((k) => on[k] === false)) return 'no';
    const there = (k) => on[k] === true && [f.v.plugins[k]].flat().some((i) => i?.scope === 'user' && harnessWords(i.installPath) && fs.existsSync(i.installPath));
    return keys.some(there) ? 'yes' : 'unknown';
  },
};

// ---- Codex, from the recording of 0.180.0 (test/fixtures/harness/recorded/codex, whose README says
// what it doesn't show). --no-daemon: by
// default sessions share one background server, which outlives the pane and runs their commands.
// Its updater has no variable, so it is switched off on the command line.
const harnessCodexDir = () => harnessHome('CODEX_HOME', '.codex');
// a session-start hook of the kit's (agentHook in responder.mjs), and with its hash Codex's trust in
// that one command alone; without one Codex would ask about it, so a start is given a hook only with both
const harnessCodexHook = (h) => (!h ? [] : ['-c', `hooks.SessionStart=[{hooks=[{type="command",command=${JSON.stringify(h.command)},timeout=30}]}]`,
  ...(h.hash ? ['-c', `hooks.state={${JSON.stringify(h.key)}={trusted_hash=${JSON.stringify(h.hash)}}}`] : [])]);
const harnessCodexArgs = (o) => ['--no-daemon', '--dangerously-bypass-approvals-and-sandbox', '-c', 'check_for_update_on_startup=false', '-c', 'features.in_app_updates=false',
  // Codex starts commands through a login shell, which builds the PATH anew: the pane's never reaches them
  ...(o?.agentHook?.command && o.agentHook.key && o.agentHook.hash ? harnessCodexHook(o.agentHook) : []),
  ...(o?.path ? ['-c', `shell_environment_policy.set.PATH=${JSON.stringify(o.path)}`] : []),
  ...(o?.trust ? ['-c', `projects={${JSON.stringify(o.trust)}={trust_level="trusted"}}`] : [])]; // a folder it hasn't seen is asked about even so; the dotted form of the key fails on a path with a dot
const harnessCodex = {
  bin: 'codex',
  hookArgs: harnessCodexHook,
  version: { args: ['--version'], read: (text) => /^codex-cli (\d\S*)$/m.exec(String(text))?.[1] ?? null },
  start: (pointer, o) => [...harnessCodexArgs(o), harnessCheckedPointer(pointer)],
  resume: (id, pointer, o) => ['resume', ...harnessCodexArgs(o), harnessCheckedId(id), harnessCheckedPointer(pointer)],
  // sessions/<y>/<m>/<d>/rollout-<time>-<id>.jsonl, whose first line is session_meta. The day folders
  // are in local time, so one day before since is read too. `codex exec` says codex_exec.
  sessionId: (worktree, since) => {
    const from = typeof since === 'number' ? since : Date.parse(since);
    if (!Number.isFinite(from)) return null;
    const oldest = new Date(from - 864e5).toISOString().slice(0, 10);
    const root = path.join(harnessCodexDir(), 'sessions');
    let files = [];
    const walk = (dir, parts) => {
      const names = harnessNamesIn(dir);
      if (!names) { files = null; return; }
      for (const n of names) {
        if (!files) return;
        if (parts.length === 3) { if (/^rollout-.*\.jsonl$/.test(n)) files.push(path.join(dir, n)); continue; }
        const next = [...parts, n];
        if (/^\d+$/.test(n) && next.join('-') >= oldest.slice(0, next.join('-').length)) walk(path.join(dir, n), next);
      }
    };
    walk(root, []);
    return harnessFirstSession(files, worktree, from, (o) => (o.type === 'session_meta' ? { id: o.payload?.id, cwd: o.payload?.cwd, at: o.payload?.timestamp, skip: o.payload?.originator !== 'codex-tui' } : null));
  },
  env: {},
  process: { name: 'codex', helpers: ['codex-code-mode-host'] },
  usage: 'codex',
  accounts: 'codex',
  signedIn: () => {
    const f = harnessJsonOf(path.join(harnessCodexDir(), 'auth.json'));
    if (f.v && (harnessWords(f.v.OPENAI_API_KEY) || harnessWords(f.v.tokens?.access_token) || harnessWords(f.v.tokens?.refresh_token))) return 'yes';
    if (!f.missing) return 'unknown';
    // no file: the login may be in the system's keyring, a key, or another provider's
    const config = harnessTextOf(path.join(harnessCodexDir(), 'config.toml'));
    if (config.unreadable || /^\s*(cli_auth_credentials_store|model_provider)\s*=/m.test(config.text ?? '')) return 'unknown';
    return harnessAnyEnv(/^(OPENAI|CODEX)_API_KEY$/) ? 'unknown' : 'no';
  },
  // `codex plugin list` hangs once superpowers is installed, so its config is read: the plugin's own
  // table, and its folder in the cache
  skills: () => {
    const config = harnessTextOf(path.join(harnessCodexDir(), 'config.toml'));
    if (config.missing) return 'no';
    if (config.unreadable) return 'unknown';
    const lines = config.text.split('\n').map((l) => l.trim());
    // one table a marketplace it came from: any that is on and there will do
    const tables = lines.flatMap((l, at) => {
      const market = /^\[plugins\."superpowers@([^"]+)"\]\s*(#.*)?$/.exec(l)?.[1];
      if (!market) return [];
      const end = lines.findIndex((x, n) => n > at && x.startsWith('['));
      return [{ market, enabled: lines.slice(at + 1, end === -1 ? undefined : end).map((x) => /^enabled\s*=\s*(true|false)\b/.exec(x)?.[1]).find(Boolean) }];
    });
    // named in a way this doesn't read (an inline table, a dotted key, other quotes), it may be on there
    const named = lines.filter((l) => !l.startsWith('#') && /superpowers@/.test(l)).length;
    if (named === tables.length && tables.every((t) => t.enabled === 'false')) return 'no';
    return tables.some((t) => t.enabled === 'true' && harnessNamesIn(path.join(harnessCodexDir(), 'plugins', 'cache', t.market, 'superpowers'))?.length) ? 'yes' : 'unknown';
  },
};

const harnessFrozen = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') harnessFrozen(v); return Object.freeze(o); };
export const HARNESSES = harnessFrozen({ 'claude-code': harnessClaudeCode, codex: harnessCodex });

// ---- The shape of an entry
const harnessIsFn = (v) => typeof v === 'function';
const harnessIsRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const harnessIsTexts = (v) => Array.isArray(v) && v.every(harnessWords);
// field: [what it must be, the check, whether it may be null (not known)]
const HARNESS_FIELDS = {
  bin: ['a program\'s name', harnessWords],
  version: ['{ args, read }: a list of text and a function', (v) => harnessIsRecord(v) && harnessIsTexts(v.args) && harnessIsFn(v.read)],
  start: ['a function', harnessIsFn],
  resume: ['a function', harnessIsFn, true],
  sessionId: ['a function', harnessIsFn, true],
  env: ['an object of variables, each text', (v) => harnessIsRecord(v) && Object.entries(v).every(([k, x]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof x === 'string')],
  process: ['{ name, helpers }: text and a list of text', (v) => harnessIsRecord(v) && harnessWords(v.name) && harnessIsTexts(v.helpers), true],
  usage: ['a key of USAGE_SOURCES', harnessWords, true],
  accounts: ['ccswap\'s name for the provider', harnessWords, true],
  signedIn: ['a function', harnessIsFn],
  skills: ['a function', harnessIsFn],
};
// The first field that is missing or of the wrong type, in words, or null when the entry is whole. A
// field it doesn't know is no problem: a later kit may add one.
export function harnessProblem(entry) {
  if (!harnessIsRecord(entry)) return 'the entry is not an object';
  for (const [field, [want, ok, nullable]] of Object.entries(HARNESS_FIELDS)) {
    if (entry[field] === undefined) return `${field} is missing`;
    if (entry[field] === null && nullable) continue;
    if (!ok(entry[field])) return `${field} must be ${want}${nullable ? ', or null when not known' : ''}`;
  }
  return null;
}

// The table a launch reads: HARNESSES, and in a test run the one DEVTEAM_TEST_HARNESS names, the full
// path of a CommonJS module that exports { name, entry }. Both variables must be set: node --test's own
// NODE_TEST_CONTEXT says it is a test run, so the other left behind in a shell adds nothing.
export function harnesses(env = process.env) {
  const file = env.DEVTEAM_TEST_HARNESS;
  if (!file || !env.NODE_TEST_CONTEXT) return HARNESSES;
  if (!path.isAbsolute(file)) throw new Error(`DEVTEAM_TEST_HARNESS must be a full path: ${file}`);
  const { name, entry } = createRequire(file)(file);
  const problem = !harnessWords(name) ? 'it has no name' : Object.hasOwn(HARNESSES, name) ? `${name} is a real harness` : harnessProblem(entry);
  if (problem) throw new Error(`DEVTEAM_TEST_HARNESS ${file}: ${problem}`);
  return Object.freeze({ ...HARNESSES, [name]: entry });
}

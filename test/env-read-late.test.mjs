// Who is acting (DEVTEAM_PERSON) and through which computer (DEVTEAM_GRANT) is read when asked, never as the kit
// loads (kit-2082): a process that loads the kit first and is handed its command later (the dashboard's spare) must
// not record a computer's post as the owner's own words. L1-L3 ask after the module has loaded. L4 holds every
// module of scripts/lib to it: what one reads of process.env while it loads is on AT_LOAD, with its reason. It looks
// twice, since each look misses what the other sees: a parse finds a read behind a condition that was false, and a
// load under a recording process.env finds one made through a helper or another module. L5 is that check on modules
// that break the rule.
// Run: node --test test/env-read-late.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = path.join(root, 'docs', 'devteam', 'scripts', 'lib');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'env-read-late-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// What a module may read as it loads: settings of the machine or of a test, the same for a server and for
// everything it starts. Never who is acting, for whom, or what for: read those when asked.
const TEST_WAIT = 'a wait or a limit only tests set';
const AT_LOAD = {
  'accounts.mjs DEVTEAM_DATA_WAIT_MS': TEST_WAIT,
  'accounts.mjs DEVTEAM_DATA_QUICK_MS': TEST_WAIT,
  'accounts.mjs DEVTEAM_DATA_REUSE_MS': TEST_WAIT,
  'accounts.mjs DEVTEAM_DATA_LIMIT_MIN_MS': TEST_WAIT,
  'holds.mjs DEVTEAM_PARK_SETTLE_MINUTES': TEST_WAIT,
  'log.mjs DEVTEAM_UPKEEP_MOVE_STALE_HOURS': TEST_WAIT,
  'dashboard/data.mjs DEVTEAM_HUB_PORT': "the machine's hub port",
  'dashboard/data.mjs DEVTEAM_PORT_BASE': "the first of the machine's dashboard ports",
  'previews.mjs DEVTEAM_TTYD_PORT': "the port of the machine's web terminal",
  'previews.mjs DEVTEAM_RELAY_PORTS': "the ports of a laptop's preview relays",
  'hub/health.mjs UV_THREADPOOL_SIZE': "Node's own thread count, fixed when the process starts",
};

// a node process with no DEVTEAM_* and a HOME of its own; its last line is its answer, as JSON
const node = (args, code, input) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DEVTEAM_|GIT_|NODE_|TMUX)/.test(k)));
  const r = spawnSync(process.execPath, [...args, '-e', code], { cwd: tmp, env: { ...env, HOME: tmp }, input, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr || r.error?.message || `exit ${r.status}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};

// ---- L1-L3: asked after the module loaded ----
const PERSON = { id: 'p-alex', name: 'Alex' };
const GRANT = { id: 'g-x', label: "Alex's laptop", owner_act: false };
// the module loaded with neither set, as the command a grant may be on; body fills out
const late = (body) => node(['--input-type=module'], `
  import { envPerson, envGrant } from ${JSON.stringify(pathToFileURL(path.join(LIB, 'dashboard', 'data.mjs')).href)};
  import { setDieThrows } from ${JSON.stringify(pathToFileURL(path.join(LIB, 'base.mjs')).href)};
  process.argv = [process.argv[0], 'cli.mjs', 'thread', 'say'];
  const set = (k, v) => { process.env[k] = typeof v === 'string' ? v : JSON.stringify(v); };
  const left = () => ['DEVTEAM_PERSON', 'DEVTEAM_GRANT'].filter((k) => k in process.env);
  const out = {};
  ${body}
  console.log(JSON.stringify(out));
`);

test('L1: a person and a grant set after the module loaded are what envPerson and envGrant return', () => {
  const o = late(`
    set('DEVTEAM_PERSON', ${JSON.stringify(PERSON)}); set('DEVTEAM_GRANT', ${JSON.stringify(GRANT)});
    out.first = [envPerson(), envGrant()]; out.left = left(); out.again = [envPerson(), envGrant()];
  `);
  assert.deepEqual(o.first, [PERSON, GRANT]);
  assert.deepEqual(o.left, [], 'both are taken out of the environment, so nothing this process starts inherits them');
  assert.deepEqual(o.again, [PERSON, GRANT], 'and asked again, they are still known');
});

test('L2: asked before they are set they are null, and a later one takes the place of an earlier', () => {
  const o = late(`
    out.none = [envPerson(), envGrant()];
    set('DEVTEAM_PERSON', ${JSON.stringify(PERSON)}); set('DEVTEAM_GRANT', ${JSON.stringify(GRANT)});
    out.first = [envPerson(), envGrant()];
    set('DEVTEAM_PERSON', { id: 'p-bo', name: 'Bo' }); set('DEVTEAM_GRANT', { id: 'g-y', label: 'Bo', owner_act: true });
    out.next = [envPerson(), envGrant()];
  `);
  assert.deepEqual(o, { none: [null, null], first: [PERSON, GRANT], next: [{ id: 'p-bo', name: 'Bo' }, { id: 'g-y', label: 'Bo', owner_act: true }] });
});

test('L3: a malformed one set after the module loaded is refused each time it is asked for, never taken as none', () => {
  const o = late(`
    setDieThrows(true);
    const ask = (f) => { try { return f(); } catch (e) { return e.message; } };
    set('DEVTEAM_PERSON', ${JSON.stringify(PERSON)}); set('DEVTEAM_GRANT', ${JSON.stringify(GRANT)});
    envPerson(); envGrant();
    set('DEVTEAM_PERSON', '{"id":"p-alex"}'); set('DEVTEAM_GRANT', 'g-x');
    out.first = [ask(envPerson), ask(envGrant)]; out.left = left(); out.again = [ask(envPerson), ask(envGrant)];
  `);
  const refused = ['DEVTEAM_PERSON is not a person', "DEVTEAM_GRANT is not a computer's mark"];
  assert.deepEqual(o, { first: refused, left: [], again: refused });
  // an empty one is malformed too, never unset: asked for where nothing was set before, so no earlier one answers for it
  const none = late(`
    setDieThrows(true);
    const ask = (f) => { try { return f(); } catch (e) { return e.message; } };
    set('DEVTEAM_PERSON', ''); set('DEVTEAM_GRANT', '');
    out.asks = [ask(envPerson), ask(envGrant)];
  `);
  assert.deepEqual(none.asks, refused, 'an empty one is refused');
  // a good mark on a command that takes none is refused on every ask too
  const other = late(`
    setDieThrows(true);
    const ask = (f) => { try { return f(); } catch (e) { return e.message; } };
    process.argv[2] = 'answer';
    set('DEVTEAM_GRANT', ${JSON.stringify(GRANT)});
    out.asks = [ask(envGrant), ask(envGrant)];
  `);
  const only = "a computer's sign-in only posts to a thread; nothing was done (DEVTEAM_GRANT is set)";
  assert.deepEqual(other.asks, [only, only]);
});

// ---- L4, L5: what a module reads of process.env while it loads ----
// Both looks answer ["<module> <NAME>"], NAME "*" for the whole environment.
// By parse (Node's own acorn): code outside every function, and in a function called where it stands or handed to a
// call, even one kept for later (an exit handler): which it is can't be told here, so move that read into a function of
// its own. Any use of process but process.<name> counts as the whole environment: it may be read through that name.
const PARSED = String.raw`
const acorn = require('internal/deps/acorn/acorn/dist/acorn');
const found = new Set();
const isFn = (n) => ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(n?.type);
const key = (m) => (!m.computed ? m.property.name : m.property.type === 'Literal' ? String(m.property.value) : null);
const isProcess = (n) => (n.type === 'Identifier' && n.name === 'process') || (n.type === 'MemberExpression' && n.object.type === 'Identifier' && ['globalThis', 'global'].includes(n.object.name) && key(n) === 'process');
const isEnv = (n) => n.type === 'MemberExpression' && isProcess(n.object) && key(n) === 'env';
const kids = (n) => Object.values(n).flat().filter((c) => c && typeof c.type === 'string');
for (const { file, text } of JSON.parse(require('fs').readFileSync(0, 'utf8'))) {
  const note = (name) => found.add(file + ' ' + (name ?? '*'));
  const walk = (n) => {
    if (n.source && /^(Import|Export).*Declaration$/.test(n.type)) { if (/^(node:)?process$/.test(n.source.value)) note(); return; }
    if (n.type === 'CallExpression' || n.type === 'NewExpression') { for (const f of [n.callee.type === 'MemberExpression' && isFn(n.callee.object) ? n.callee.object : n.callee, ...n.arguments]) if (isFn(f)) { f.params.forEach(walk); walk(f.body); } else walk(f); return; }
    if (isFn(n)) return;
    if (n.type === 'PropertyDefinition' || n.type === 'MethodDefinition' || n.type === 'Property') { if (n.computed) walk(n.key); if (n.value && (n.type !== 'PropertyDefinition' || n.static)) walk(n.value); return; }
    if (n.type === 'MemberExpression') {
      if (isEnv(n) || isProcess(n)) return note();
      if (isEnv(n.object)) note(key(n)); else if (!isProcess(n.object)) walk(n.object); else if (key(n) === null) note();
      if (n.computed) walk(n.property);
      return;
    }
    if (isProcess(n)) return note();
    kids(n).forEach(walk);
  };
  walk(acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'module' }));
}
console.log(JSON.stringify([...found].sort()));
`;
// By load: every module imported under a process.env that notes each read made from a module's own line.
const LOADED = String.raw`
const { lib, files } = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const { pathToFileURL } = require('url');
const base = pathToFileURL(lib).href + '/';
const found = new Set();
const note = (name) => {
  const line = new Error().stack.split('\n').find((l) => l.includes(base));
  if (line) found.add(line.slice(line.indexOf(base) + base.length).replace(/:\d+:\d+\)?$/, '') + ' ' + name);
};
process.env = new Proxy(process.env, {
  get: (t, k) => { note(String(k)); return t[k]; },
  has: (t, k) => { note(String(k)); return k in t; },
  getOwnPropertyDescriptor: (t, k) => { note(String(k)); return Reflect.getOwnPropertyDescriptor(t, k); },
  ownKeys: (t) => { note('*'); return Reflect.ownKeys(t); },
});
(async () => { for (const f of files) await import(base + f); console.log(JSON.stringify([...found].sort())); })();
`;
const atLoad = (lib) => {
  const files = fs.readdirSync(lib, { recursive: true }).map(String).filter((f) => f.endsWith('.mjs')).map((f) => f.split(path.sep).join('/')).sort();
  const parsed = node(['--expose-internals'], PARSED, JSON.stringify(files.map((file) => ({ file, text: fs.readFileSync(path.join(lib, file), 'utf8') }))));
  const loaded = node([], LOADED, JSON.stringify({ lib, files }));
  return { files, parsed, loaded, all: [...new Set([...parsed, ...loaded])].sort() };
};

test('L4: no module of scripts/lib reads process.env as it loads, but for the machine settings on AT_LOAD', () => {
  const { files, all } = atLoad(LIB);
  assert.ok(files.includes('dashboard/data.mjs') && files.includes('state.mjs'), 'the modules were found');
  assert.deepEqual(all.filter((r) => !Object.hasOwn(AT_LOAD, r)), [], 'read as the module loads: read it in a function, when asked. Only a setting that is the same for a server and everything it starts goes on AT_LOAD, with its reason');
  assert.deepEqual(Object.keys(AT_LOAD).filter((r) => !all.includes(r)), [], 'on AT_LOAD, and no longer read as its module loads: take it off');
});

test('L5: the check finds each way a module can read process.env as it loads, and no read made later', () => {
  const lib = path.join(tmp, 'lib');
  const mods = {
    'plain.mjs': 'export const A = process.env.PLAIN;\n',
    'quoted.mjs': "export const A = process.env['QUOTED'];\n",
    'global.mjs': 'export const A = globalThis.process.env.GLOBAL;\n',
    'global2.mjs': 'export const A = global.process.env.GLOBAL2;\n',
    'statement.mjs': 'let a = 0;\nif (process.env.STATEMENT) a = 1;\nexport { a };\n',
    'branch.mjs': 'export const A = false ? process.env.BRANCH : 0;\n',
    'called.mjs': 'export const A = (() => process.env.CALLED)();\n',
    'bound.mjs': 'export const A = false ? (function () { return process.env.BOUND; }).call(null) : 0;\n',
    'handed.mjs': "export const A = [].map(() => process.env.HANDED);\n",
    'field.mjs': 'export class A { static a = process.env.FIELD; }\n',
    'whole.mjs': 'export const A = { ...process.env };\n',
    'taken.mjs': 'const { env } = process;\nexport const A = env.TAKEN;\n',
    'imported.mjs': "import { env } from 'node:process';\nexport const A = env.IMPORTED;\n",
    'passed.mjs': "export { env } from 'node:process';\n",
    'helper.mjs': 'const read = (k) => process.env[k];\nexport const A = read(`HELPER`);\n',
    'lazy.mjs': 'export const a = () => process.env.LAZY;\nexport function b(env = process.env) { return env.LAZY; }\nexport class C { d = process.env.LAZY; e() { return process.env.LAZY; } }\nexport const f = { g() { return process.env.LAZY; } };\nexport const h = process.pid;\n',
  };
  fs.mkdirSync(lib);
  for (const [f, text] of Object.entries(mods)) fs.writeFileSync(path.join(lib, f), text);
  const { parsed, loaded, all } = atLoad(lib);
  assert.deepEqual(parsed, ['bound.mjs BOUND', 'branch.mjs BRANCH', 'called.mjs CALLED', 'field.mjs FIELD', 'global.mjs GLOBAL', 'global2.mjs GLOBAL2', 'handed.mjs HANDED', 'imported.mjs *', 'passed.mjs *', 'plain.mjs PLAIN', 'quoted.mjs QUOTED', 'statement.mjs STATEMENT', 'taken.mjs *', 'whole.mjs *'], 'by parse');
  assert.ok(loaded.includes('helper.mjs HELPER'), 'by load: a read made through a helper');
  assert.deepEqual(all.filter((r) => r.startsWith('lazy.mjs')), [], 'a read made when asked is no finding');
});

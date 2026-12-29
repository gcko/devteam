// A server's stack as the kit's own module, top-level name and line (errors-own-frames in lib/failures.mjs), when it
// runs from the one file cli.mjs joins, as by default, and when it runs from the modules.
//   D1  a started dashboard that throws in two places, from the one file and from the modules: the same frames
//   D2  its joined file can't be read at its start: the crash still leaves its line, before the exit
//   D3  the file goes later, as another start's trim takes it: the frames are named as before
//   J1  every module's first and last declaration, by a line of the real joined file
//   J2  a joined file that is gone, empty, can't be read, is a folder or isn't its own, and a line of none of it
//   J3  every top-level name is a known one
//   J4  a module changed, or gone, under a server that runs; a kit's folder reached by a link
//   J5  run from the modules, every one of them is named, in folders too; one that can't be read is passed over
//   L1  a kit whose folder can't be read stops no server
//   L2  a file is known only once its names are read
//   N1  the rule for a declaration finds each one, and nothing else, in every module
import { bareProject, dashboardOnFreePort, PORTS } from './lib/kit.mjs';
import { scan } from './split/lib/js.mjs';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'errors-own-')));
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const root = bareProject(base, 'ownframes');
fs.rmSync(path.join(root, 'docs/devteam/apps'), { recursive: true, force: true }); // the pages a checkout has built: not needed, and slow to read names from
const home = path.join(base, 'home');
fs.mkdirSync(home, { mode: 0o700 });
for (const k of ['DEVTEAM_ONE_FILE', 'XDG_CACHE_HOME']) delete process.env[k];
Object.assign(process.env, { HOME: home, DEVTEAM_HUB_PORT: String(PORTS + 40), DEVTEAM_PORT_BASE: String(PORTS + 41), DEVTEAM_MEMORY_RECORD: 'off' });
process.chdir(root);
const scripts = path.join(root, 'docs/devteam/scripts');
const lib = (f) => import(pathToFileURL(path.join(scripts, 'lib', f)).href);
await (await lib('state.mjs')).init();
const E = await lib('failures.mjs');
const DASH = path.join(root, 'docs/devteam/run/sensors/.errors.jsonl');
const ONE = path.join(home, '.cache/devteam/one');
const FAILURES = 'docs/devteam/scripts/lib/failures.mjs';
const source = fs.readFileSync(path.join(root, FAILURES), 'utf8').split('\n');

// ----- a started dashboard -----
// On SIGUSR2, once the kit's names are read (the scripts' folder, then the pages' folder, is walked: errorKnownRead),
// the next Date.now called from the function OWN_IN throws; for one a connection's close calls, the next response's
// closes as soon as something listens for it. With OWN_GONE the joined file goes as that throw comes, and with OWN_NEVER
// as the server is about to read it (as latin1: Node 18's own loader reads by the same function). A dashboard starts kit
// commands of its own, and one that finds no joined file writes it again: so nothing may come between its going and what
// the test wants it gone for, and the read is of a path that no command writes.
const probe = path.join(base, 'cue.mjs');
fs.writeFileSync(probe, `import fs from 'node:fs';
import http from 'node:http';
if (process.argv[2] === 'dashboard') {
  const { promise: known, resolve } = (() => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; })();
  const readdir = fs.promises.readdir;
  fs.promises.readdir = async function (d, ...a) { try { return await readdir.call(this, d, ...a); } finally { if (/[\\\\/]devteam[\\\\/]apps$/.test(String(d))) setTimeout(resolve, 100); } };
  const { readFile } = fs.promises;
  if (process.env.OWN_NEVER) fs.promises.readFile = function (f, ...a) { if (/[0-9a-f]{64}\\.mjs$/.test(String(f)) && a[0] === 'latin1') { fs.unlinkSync(f); process.stdout.write('taken\\n'); f += '.taken'; } return readFile.call(this, f, ...a); };
  const take = (d) => { const all = fs.readdirSync(d).filter((n) => /^[0-9a-f]{64}\\.mjs$/.test(n)); for (const n of all) fs.rmSync(d + '/' + n, { force: true }); process.stdout.write('gone ' + all.length + '\\n'); };
  process.on('SIGUSR2', async () => {
    await known;
    const now = Date.now;
    Date.now = () => { if (!new RegExp('at (?:\\\\w+\\\\.)?' + process.env.OWN_IN + ' ').test(new Error().stack.split('\\n')[2])) return now(); Date.now = now; if (process.env.OWN_GONE) take(process.env.OWN_GONE); return undefined.title; };
    const { once } = http.ServerResponse.prototype;
    if (process.env.OWN_IN === 'done') http.ServerResponse.prototype.once = function (ev, f) { const r = once.call(this, ev, f); if (ev === 'close' && f.name === 'done') this.emit('close'); return r; };
    process.stdout.write('cue set\\n');
  });
}\n`);
async function crash(t, where, extra = {}) {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex'), NODE_OPTIONS: `--import ${pathToFileURL(probe).href}`, OWN_IN: where, ...extra };
  const n = E.readErrors(DASH).length;
  const { dash, port } = await dashboardOnFreePort(root, env);
  t.after(() => dash.stop());
  const gone = once(dash.p, 'exit');
  dash.p.kill('SIGUSR2');
  for (let i = 0; i < 600 && !dash.out().includes('cue set'); i++) await new Promise((r) => { setTimeout(r, 50); });
  assert.ok(dash.out().includes('cue set'), dash.out().slice(-500));
  // a request, for a throw in a request; one in the tick comes by itself
  http.get({ host: '127.0.0.1', port, path: '/api/hello' }, (res) => res.resume()).on('error', () => {});
  assert.deepEqual(await gone, [1, null]);
  assert.doesNotMatch(dash.out(), /started from the modules/, 'it ran from the one file unless told not to');
  const added = E.readErrors(DASH).slice(n);
  assert.deepEqual(added.map((l) => l.kind), ['start', 'server-error'], 'on disk by the time it has exited');
  assert.equal(added[1].class, 'TypeError');
  const joined = /devteam[\\/]one[\\/][0-9a-f]{64}\.mjs:\d+/.test(dash.out());
  return { out: dash.out(), line: added[1], own: added[1].frames?.filter((f) => f.file !== 'other') ?? [], joined };
}
test('D1 two throws of one class and message name their modules, top-level names and lines, from the one file and from the modules alike, and are two bugs', { timeout: 280000 }, async (t) => {
  const prints = [];
  for (const [where, says] of [
    ['errorTick', [['errorTick', /const now = Date\.now\(\);/]]],
    // in a function inside errorTimed, which one with no name calls
    ['done', [['errorTimed', /const done = .*Date\.now\(\)/], ['errorTimed', /res\.once\('close', done\);/], ['errorWatch', /prependListener\('request', \(req, res\) => errorTimed/]]],
  ]) {
    const one = await crash(t, where);
    assert.equal(one.joined, true, 'the stack is of the joined file');
    assert.deepEqual(one.own.map((f) => [f.file, f.fn]), says.map(([fn]) => [FAILURES, fn]), 'the one file: module and names');
    for (const [i, [, text]] of says.entries()) assert.match(source[one.own[i].line - 1], text, 'the one file: the line within the module');
    const modules = await crash(t, where, { DEVTEAM_ONE_FILE: 'off' });
    assert.equal(modules.joined, false, 'the stack is of the modules');
    prints.push(E.errorFingerprint(one.line));
    assert.equal(E.errorFingerprint(modules.line), prints.at(-1), 'one fingerprint both ways');
    assert.deepEqual(modules.own, one.own, 'the modules: the same frames');
  }
  assert.notEqual(prints[0], prints[1], 'two throws are two bugs');
});
test('D2 a dashboard whose joined file is gone before it reads it still leaves its server-error line, without those frames', { timeout: 120000 }, async (t) => {
  const { line, own, joined, out } = await crash(t, 'errorTick', { OWN_NEVER: '1' });
  assert.match(out, /^taken$/m);
  assert.equal(joined, true);
  assert.deepEqual(own, [], 'no frame of the joined file');
  assert.match(line.message, /^Cannot read properties of undefined/);
});
test('D3 one whose joined file goes after its start names its frames as before', { timeout: 120000 }, async (t) => {
  const { own, joined, out } = await crash(t, 'errorTick', { OWN_GONE: ONE });
  assert.match(out, /^gone [1-9]\d*$/m, 'it was there, and gone as the throw came');
  assert.equal(joined, true);
  assert.deepEqual(own.map((f) => [f.file, f.fn]), [[FAILURES, 'errorTick']], 'named after the file is gone');
});

// ----- the joined file itself -----
// a copy of the one this kit's command starts from, in a cache of this test's own: D2 and D3 take the other away
let one = null;
before(() => {
  execFileSync(process.execPath, [path.join(scripts, 'devteam.mjs'), 'help'], { cwd: root, stdio: 'ignore' });
  const made = fs.readdirSync(ONE).filter((n) => /^[0-9a-f]{64}\.mjs$/.test(n));
  assert.equal(made.length, 1, 'one kit, one joined file');
  one = path.join(base, 'cache/devteam/one', made[0]);
  fs.mkdirSync(path.dirname(one), { recursive: true });
  fs.copyFileSync(path.join(ONE, made[0]), one);
});
const DECLARED = new RegExp(E.ERROR_DECLARED.source); // on one line
const KIT = path.join(root, 'docs/devteam');
const at = (file, line) => `    at zq (${pathToFileURL(file).href}:${line}:5)`;
const modulesOf = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? modulesOf(path.join(dir, e.name)) : e.name.endsWith('.mjs') ? [path.join(dir, e.name)] : []));

const TICK = 'export function errorTick(';
const lineOf = (text) => text.split('\n').findIndex((l) => l.startsWith(TICK)) + 2; // the line after it

test('J1 a line of the joined file is that line of its module, for the first and last declaration of each', async () => {
  const own = await E.errorOwnRead(KIT, one);
  const lines = fs.readFileSync(one, 'utf8').split('\n');
  const index = new Map(lines.map((l, i) => [l, i + 1]));
  const list = lines[2].match(/lib\/\S+\.mjs/g);
  assert.ok(list.length > 50, `${list.length} modules`);
  const want = [];
  for (const m of list) {
    const text = fs.readFileSync(path.join(scripts, m), 'utf8').split('\n');
    const decls = text.flatMap((l, i) => (DECLARED.test(l) && index.has(l) ? [i] : []));
    for (const i of new Set([decls[0], decls.at(-1)])) if (i !== undefined) want.push({ in: index.get(text[i]), out: { file: `docs/devteam/scripts/${m}`, line: i + 1, fn: DECLARED.exec(text[i])[1] } });
  }
  assert.ok(want.length > 100, `${want.length} declarations`);
  for (let i = 0; i < want.length; i += 20) {
    const some = want.slice(i, i + 20);
    assert.deepEqual(E.errorStack(`Error: x\n${some.map((w) => at(one, w.in)).join('\n')}`, 'x', own), some.map((w) => w.out), 'each is its module\'s own line');
  }
});

test('J2 a joined file that is gone, can\'t be read, is a folder or isn\'t its own leaves its frames out, and only those', async (t) => {
  const text = fs.readFileSync(one, 'utf8');
  const f = one;
  t.after(() => { fs.rmSync(f, { recursive: true, force: true }); fs.writeFileSync(f, text); });
  const kept = { file: 'docs/devteam/scripts/cli.mjs', line: 7, fn: 'zq' };
  const frames = async (line = lineOf(text)) => E.errorStack(`Error: x\n${at(f, line)}\n${at(path.join(scripts, 'cli.mjs'), 7)}`, 'x', await E.errorOwnRead(KIT, f));
  assert.deepEqual(await frames(), [{ file: FAILURES, line: lineOf(source.join('\n')), fn: 'errorTick' }, kept], 'whole');
  assert.deepEqual(await frames(text.split('\n').length + 1), [kept], 'a line past its end');
  assert.deepEqual(await frames(1), [kept], 'a line above every name');
  const many = `Error: x\n${`${at(f, 1)}\n`.repeat(5)}${`${at(f, lineOf(text))}\n`.repeat(25)}`;
  assert.equal(E.errorStack(many, 'x', await E.errorOwnRead(KIT, f)).length, 20, '20 are kept after those left out');
  // a name no module has now: the kit was changed between its join and this read
  fs.writeFileSync(f, text.replace(TICK, 'export function errorTickBefore('));
  assert.deepEqual(await frames(), [kept], 'of another kit');
  fs.writeFileSync(f, text.replace(/^\/\/ key .*$/m, '// key 0'));
  assert.deepEqual(await frames(), [kept], 'not the one its name says');
  fs.writeFileSync(f, '');
  assert.deepEqual(await frames(), [kept], 'empty');
  if (process.getuid() !== 0) {
    fs.writeFileSync(f, text);
    fs.chmodSync(f, 0);
    assert.deepEqual(await frames(), [kept], 'can\'t be read');
  }
  fs.rmSync(f);
  assert.deepEqual(await frames(), [kept], 'gone');
  fs.mkdirSync(f);
  assert.deepEqual(await frames(), [kept], 'a folder');
});

test('J3 every top-level name is a known one, so that a line keeps it', async () => {
  E.errorKnown.names.clear();
  await E.errorOwnRead(KIT, one);
  const list = fs.readFileSync(one, 'utf8').split('\n')[2].match(/lib\/\S+\.mjs/g);
  const all = list.flatMap((m) => fs.readFileSync(path.join(scripts, m), 'utf8').split('\n').flatMap((l) => DECLARED.exec(l)?.[1] ?? []));
  assert.ok(all.length > 3000, `${all.length} names`);
  assert.deepEqual(all.filter((n) => !E.errorKnown.names.has(n)), [], 'names a line would lose');
});

test('J4 a frame is named as its server started: a module changed or gone since changes nothing, nor does a link to the kit', async (t) => {
  const f = path.join(root, FAILURES);
  const text = source.join('\n');
  t.after(() => fs.writeFileSync(f, text));
  const link = path.join(base, 'kit-link');
  fs.symlinkSync(KIT, link);
  const want = [{ file: FAILURES, line: lineOf(text), fn: 'errorTick' }];
  const both = [['the modules', f, lineOf(text)], ['the one file', one, lineOf(fs.readFileSync(one, 'utf8'))]];
  for (const [what, running, line] of both) {
    fs.writeFileSync(f, text);
    const own = await E.errorOwnRead(link, running);
    const now = () => E.errorStack(`Error: x\n${at(running, line)}`, 'x', own);
    assert.deepEqual(now(), want, `${what}: by a link`);
    fs.writeFileSync(f, text.replace('export const ERRORS_V', `${'// more\n'.repeat(40)}export const ERRORS_V`));
    assert.deepEqual(now(), want, `${what}: changed since`);
    fs.rmSync(f);
    assert.deepEqual(now(), want, `${what}: gone since`);
  }
});

test('J5 every module names its frames when run from the modules, and one that can\'t be read costs only its own', async (t) => {
  const own = await E.errorOwnRead(KIT, path.join(root, FAILURES));
  const want = modulesOf(path.join(scripts, 'lib')).flatMap((f) => {
    const text = fs.readFileSync(f, 'utf8').split('\n');
    const i = text.findIndex((l) => DECLARED.test(l));
    return i < 0 ? [] : [{ in: at(f, i + 1), out: { file: path.relative(root, f).split(path.sep).join('/'), line: i + 1, fn: DECLARED.exec(text[i])[1] } }];
  });
  assert.ok(want.filter((w) => w.out.file.split('/').length > 5).length > 5, 'some are in folders of lib/');
  assert.deepEqual(want.flatMap((w) => E.errorStack(`Error: x\n${w.in}`, 'x', own)), want.map((w) => w.out), 'each module, in folders too');
  // the first other module of the joined file, and failures.mjs gone before the read
  const lines = fs.readFileSync(one, 'utf8').split('\n');
  const other = want.find((w) => w.out.file !== FAILURES && w.out.file.endsWith(lines[2].match(/lib\/\S+\.mjs/)[0]));
  const line = lines.indexOf(fs.readFileSync(path.join(root, other.out.file), 'utf8').split('\n')[other.out.line - 1]) + 1;
  const f = path.join(root, FAILURES);
  t.after(() => fs.writeFileSync(f, source.join('\n')));
  fs.rmSync(f);
  const stack = `Error: x\n${at(one, lineOf(lines.join('\n')))}\n${at(one, line)}`;
  assert.deepEqual(E.errorStack(stack, 'x', await E.errorOwnRead(KIT, one).catch(() => new Map())), [other.out], 'one that can\'t be read is passed over');
});

// what a server's start does, in a process of its own: errorServe is once for a process
const started = (before, after) => execFileSync(process.execPath, ['--input-type=module', '-e', `import fs from 'node:fs';
const lib = ${JSON.stringify(pathToFileURL(path.join(scripts, 'lib/')).href)};
await (await import(lib + 'state.mjs')).init();
const E = await import(lib + 'failures.mjs');
${before}
E.errorServe('dashboard');
${after}`], { cwd: root, encoding: 'utf8', timeout: 60000 });

test('L1 a kit whose folder can\'t be read as its server starts stops nothing, and its files are known all the same', () => {
  const out = started("fs.promises.realpath = async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); };", "await E.errorOwnLoad(); await E.errorKnownLoad(); console.log(E.errorOwn.size, E.errorKnown.files.size > 50);");
  assert.equal(out, '0 true\n');
});

test('L2 no file is known until the names are read, so no line has a frame that can\'t be named yet', () => {
  const out = started("let go; const held = new Promise((r) => { go = r; }); const { realpath } = fs.promises; fs.promises.realpath = async (...a) => { await held; return realpath.call(fs.promises, ...a); };",
    "const known = () => E.errorKnown.files.size; for (let i = 0; i < 100 && !known(); i++) await new Promise((r) => { setTimeout(r, 20); }); console.log('held', known()); go(); await E.errorOwnLoad(); await E.errorKnownLoad(); console.log('read', E.errorOwn.size > 50, known() > 50);");
  assert.equal(out, 'held 0\nread true true\n');
});

test('N1 in every module the rule for a declaration finds each one there is, and no other line', () => {
  const wrong = [];
  let found = 0;
  for (const f of modulesOf(path.join(scripts, 'lib'))) {
    const text = fs.readFileSync(f, 'utf8');
    const { code, lines } = scan(text);
    const blank = code.split('\n');
    for (const [i, l] of text.split('\n').entries()) {
      const top = lines[i].depth === 0 && !lines[i].inside;
      const is = top && /^(?:export\s|async\s|function\b|class\b|const\b|let\b|var\b)/.test(blank[i]);
      const name = DECLARED.exec(l)?.[1];
      if (name) found++;
      // what else stands at the top level: an import, a comment, the end of something
      const loose = top && !is && /^[^\s})\]/;`]/.test(blank[i]) && !blank[i].startsWith('import ');
      if (Boolean(name) !== is || loose) wrong.push(`${path.relative(scripts, f)}:${i + 1} ${l.slice(0, 80)}`);
    }
  }
  assert.ok(found > 3000, `${found} declarations`);
  assert.deepEqual(wrong, [], 'write a declaration on one line from column 0, and nothing else there: a server\'s error is named by it');
});

// The guard of log-engine@1 on the kit's own commands, with real processes (test/contracts/log-engine.md §2, §3,
// §4 and §9): every save goes through it, one at a time; a killed holder is passed at once and a slow one never;
// a line is on disk before its command goes on; and each save leaves its times, and no words. Its rules, step by
// step, are log-guard.schedules.test.mjs's.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fleetFixture, until } from './lib/kit.mjs';
import { kitProbe } from './lib/kit-code.mjs';
import { OUTER_LOCKS, shapeErrors } from './lib/log-engine-fake.mjs';
import { guardMachine, lockOrder, whoHolds } from '../docs/devteam/scripts/lib/engine/guard.mjs';
import { scan } from './split/lib/js.mjs';

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'devteam', 'scripts', 'lib');
const SUP = { DEVTEAM_ROLE: 'supervisor' };
let F, RUN, LOG, GUARD, PROBE;
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const logText = () => fs.readdirSync(LOG).filter((f) => f.endsWith('.jsonl')).sort().map((f) => read(path.join(LOG, f))).join('');
const logLines = () => logText().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const supFile = () => path.join(LOG, `supervisor-${new Date().toISOString().slice(0, 7)}.jsonl`);
const saves = () => read(path.join(RUN, 'cache', 'saves.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const kids = new Set();

// A command of its own kind: the kit started as its command is, then one of these run in place of the command.
const JOBS = `
  const job = process.env.JOB, arg = process.env.ARG, mark = (n) => fs.writeFileSync(path.join(process.env.MARKS, n), '');
  const waitFor = (n) => { for (let i = 0; i < 4800 && !fs.existsSync(path.join(process.env.MARKS, n)); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); };
  const note = (detail, more = {}) => ({ type: 'observation', source: 'supervisor', subject: 'project', kind: 'note', detail, ...more });
  if (job === 'many') { mark('up-' + arg); waitFor('go'); for (let i = 0; i < 6; i++) { appendLog(note('w' + arg + '-' + i), 'supervisor'); mark('wrote-' + arg + '-' + i); } }
  else if (job === 'one') { appendLog(note(arg), 'supervisor'); mark('returned'); }
  else if (job === 'slow') appendLog(note('a private phrase'), 'supervisor', { unless: () => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100); return null; } });
  else if (job === 'refused') {
    // the line is good when it is first tried, and refused when it is made again under the guard
    let n = 0;
    queuedNudges.push({ get line() { const d = path.join(runDir, 'log-guard'), top = Math.max(...fs.readdirSync(d).filter((f) => /^[0-9]+$/.test(f)).map(Number)); mark('typed-' + !fs.existsSync(path.join(d, top + '.free'))); return 'x'; } });
    appendLog({ type: 'question', kind: 'owner-decision', class: 'scope-cut', question: 'Ship?', context: 'c', options: ['Yes', 'No'], recommendation: 'Yes', deadline: () => (++n > 1 ? 7 : new Date(Date.now() + 864e5).toISOString()) }, 'supervisor');
  } else if (job === 'promise') { try { underGuard(() => Promise.resolve(1)); out('ran'); } catch (e) { out(e.message); } }
  else if (job === 'folders') out(JSON.stringify(JSON.parse(arg).map((f) => outerFolder(path.join(runDir, f)))));
  else if (job === 'lock') { const [file, me] = arg.split('|'); fs.mkdirSync(path.dirname(path.join(runDir, file)), { recursive: true }); withLock(path.join(runDir, file), () => { mark('in-' + me); waitFor('leave-' + me); }); mark('out-' + me); }
  else if (job === 'outer') {
    // one waiter on an outer lock, the clock and the processes made up: how long until it has the lock, or gives up
    const [seen, staleMs, waitMs] = JSON.parse(arg), t = { up: 1000 }, dir = path.join(runDir, 'log-holds', 'learning');
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const me = { pid: 9, start: 's9', boot: 'b', ns: 'n' };
    fs.writeFileSync(path.join(dir, '1'), JSON.stringify({ v: 1, ...me, pid: 1, start: 's1', ns: seen ? 'n' : 'm', up: 1000, token: 't', at: nowIso(), command: 'kit', long: false }));
    const h = takeOuter(path.join(runDir, 'learning'), { staleMs, waitMs }, { me: () => me, up: () => t.up, now: () => Date.now(), processOf: () => ({ state: 'S', start: 's1' }), wait: () => { t.up += 1; if (t.up > 5000) throw new Error('waits for good'); } });
    out(JSON.stringify([h ? 'held' : 'gave up', t.up - 1000])); h?.free();
  } else if (job === 'twice') { appendLog(note(arg), 'supervisor'); mark('first'); waitFor('second'); appendLog(note(arg + ' again'), 'supervisor'); }
  else if (job === 'within') { const f = path.join(runDir, 'claims'), d = path.join(runDir, 'log-holds', 'claims'); out(JSON.stringify(withLock(f, () => { const n = fs.readdirSync(d).length; return [withLock(f, () => 'ran'), tryLock(f, () => 'ran') ?? null, fs.existsSync(f + '.lock'), fs.readdirSync(d).length - n]; }))); }
  else if (job === 'order') { const at = (l) => path.join(runDir, 'landings', l), files = JSON.parse(arg).map(at); out(JSON.stringify([lockOrder(files), lockOrder([...files].reverse())].map((l) => l.map(outerFolder)))); }
  else if (job === 'leftstays') {
    // a dead holder's folder that can't be taken away: the hold it was met under is let go
    const f = path.join(runDir, 'claims'), d = path.join(runDir, 'log-holds', 'claims'), rm = fs.rmSync, holds = () => fs.readdirSync(d).filter((n) => /^[0-9]+$/.test(n)).length;
    fs.mkdirSync(f + '.lock', { recursive: true }); fs.writeFileSync(path.join(f + '.lock', 'hold'), JSON.stringify({ v: 1, folder: 'claims', n: 0 }));
    fs.rmSync = (p, ...a) => { if (p === f + '.lock') throw Object.assign(new Error('not now'), { code: 'EACCES' }); return rm(p, ...a); };
    let said = null; try { withLock(f, () => 'ran'); } catch (e) { said = e.code; } finally { fs.rmSync = rm; }
    const before = holds(); out(JSON.stringify([said, withLock(f, () => holds() - before)]));
  }
  else if (job === 'try') { guardMachine.wait = () => { out('waited'); process.exit(0); }; out(String(tryLock(path.join(runDir, arg), () => 'ran'))); }
`;
// Loaded before the kit. FAST: the time since boot runs 60 times as fast, so a wait of 20 s takes a third of a
// second. STOP=torn|whole: the first line saying "victim" is written half, or whole, and the process stops there.
// WHOLE: each write of a whole file under run/log, and each rename there, in order.
// FRESH: the lock folders under run/log always look as if just made.
// LOOKS=<n>: a mark once it has read a hold n times. SYNCS: each sync of a file, and its size then, in order.
const HOOK = `
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { FAST, STOP, LOOKS, SYNCS, RACE, WHOLE, FRESH, MARKS } = process.env;
const mark = (n) => fs.appendFileSync(path.join(MARKS, n), '');
if (FAST) { const up = os.uptime(), t = Date.now(); os.uptime = () => up + ((Date.now() - t) / 1000) * 60; }
if (STOP) { const w = fs.writeFileSync; fs.writeFileSync = function (f, text, ...a) {
  if (typeof f !== 'number' || !String(text).includes('victim')) return w.call(this, f, text, ...a);
  w.call(this, f, STOP === 'torn' ? String(text).slice(0, 40) : text); mark('stopped-' + process.env.ARG);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000);
}; }
if (LOOKS) { let n = 0; const r = fs.readFileSync; fs.readFileSync = function (f, ...a) { if (typeof f === 'string' && /log-(guard|holds).*[/][0-9]+$/.test(f) && ++n === Number(LOOKS)) mark('looked'); return r.call(this, f, ...a); }; }
if (SYNCS) { const s = fs.fsyncSync; fs.fsyncSync = function (fd) { const r = s.call(this, fd); fs.appendFileSync(SYNCS, fs.readlinkSync('/proc/self/fd/' + fd) + ' ' + fs.fstatSync(fd).size + '\\n'); return r; }; }
if (FRESH) { const s = fs.statSync; fs.statSync = function (f, ...a) { const r = s.call(this, f, ...a); if (r && typeof f === 'string' && f.endsWith('.jsonl.lock')) r.mtimeMs = Date.now(); return r; }; }
if (WHOLE) { const say = (s) => fs.appendFileSync(WHOLE, s + '\\n'), log = (f) => typeof f === 'string' && /[/]run[/]log[/]/.test(f), w = fs.writeFileSync, r = fs.renameSync, o = fs.openSync;
  fs.writeFileSync = function (f, ...a) { if (log(f)) say('write ' + path.basename(f)); return w.call(this, f, ...a); };
  fs.openSync = function (f, how, ...a) { if (log(f) && String(how).startsWith('w')) say('open ' + path.basename(f)); return o.call(this, f, how, ...a); };
  fs.renameSync = function (a, b) { if (log(b)) say('rename ' + path.basename(a) + ' ' + path.basename(b)); return r.call(this, a, b); }; }
if (RACE) { let done = false; const m = fs.mkdirSync; fs.mkdirSync = function (p, ...a) { if (!done && String(p).endsWith('log-guard')) { done = true; m.call(this, path.dirname(RACE), { recursive: true }); fs.writeFileSync(RACE, process.env.RACE_TEXT); } return m.call(this, p, ...a); }; }
`;
let marks = 0;
function job(name, arg = '', env = {}, dir = null) {
  const at = dir ?? path.join(F.base, `marks-${++marks}`);
  fs.mkdirSync(at, { recursive: true });
  const child = spawn(process.execPath, ['--require', path.join(F.base, 'hook.cjs'), PROBE], { cwd: F.old, env: { ...F.env(SUP), DEVTEAM_OWN_KIT: '1', JOB: name, ARG: arg, MARKS: at, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.add(child);
  const j = { child, marks: at, has: (n) => fs.existsSync(path.join(at, n)), mark: (n) => fs.writeFileSync(path.join(at, n), ''), said: '', out: '' };
  child.stdout.on('data', (d) => { j.said += d; j.out += d; });
  child.stderr.on('data', (d) => { j.said += d; });
  j.closed = new Promise((resolve) => child.once('close', (code, signal) => { kids.delete(child); resolve(signal ?? code); }));
  return j;
}
const cli = (args, env = {}) => spawnSync(process.execPath, ['--require', path.join(F.base, 'hook.cjs'), path.join(F.old, 'docs/devteam/scripts/devteam.mjs'), ...args], { cwd: F.old, env: { ...F.env(SUP), DEVTEAM_OWN_KIT: '1', MARKS: F.base, ...env }, encoding: 'utf8', timeout: 120000, killSignal: 'SIGKILL' });
const fresh = () => { fs.rmSync(path.join(RUN, 'cache', 'saves.jsonl'), { force: true }); };
// A hold of this test's own process, which lives on: nobody may pass it
function heldHere(dir, more = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const n = Math.max(0, ...fs.readdirSync(dir).filter((f) => /^\d+$/.test(f)).map(Number)) + 1;
  fs.writeFileSync(path.join(dir, String(n)), JSON.stringify({ v: 1, ...whoHolds(), up: guardMachine.up(), token: '0'.repeat(16), at: new Date().toISOString(), command: 'kit', long: false, ...more }));
  return () => fs.writeFileSync(path.join(dir, `${n}.free`), '');
}

before(() => {
  F = fleetFixture('log-guard', { home: true });
  RUN = path.join(F.old, 'docs/devteam/run'); LOG = path.join(RUN, 'log'); GUARD = path.join(RUN, 'log-guard');
  fs.writeFileSync(path.join(F.base, 'hook.cjs'), HOOK);
  PROBE = kitProbe(path.join(F.old, 'docs/devteam'), 'log-guard-probe.mjs', { names: ['appendLog', 'nowIso', 'takeOuter', 'withLock', 'tryLock', 'underGuard', 'outerFolder', 'lockOrder', 'queuedNudges', 'runDir', 'out', 'guardMachine'], body: JOBS });
  F.ok(F.old, ['observe', '--subject', 'project', '--kind', 'note', '--detail', 'the first line'], SUP);
});
after(() => { for (const c of kids) c.kill('SIGKILL'); F?.done(); });

test('six processes saving while two holders are killed, one in the middle of its line: no line is lost, and none crosses another', { timeout: 240000 }, async () => {
  const dir = path.join(F.base, 'six');
  const six = Array.from({ length: 6 }, (_, i) => job('many', String(i), {}, dir));
  await until(() => six.every((_, i) => six[0].has(`up-${i}`)), 'six writers up');
  const torn = job('one', 'victim torn', { STOP: 'torn' });
  await until(() => torn.has('stopped-victim torn'), 'the first holder in the middle of its line');
  six[0].mark('go');
  torn.child.kill('SIGKILL');
  await until(() => six[0].has('wrote-0-0') || six[0].has('wrote-1-0') || six[0].has('wrote-2-0'), 'a writer past the first dead holder');
  const whole = job('one', 'victim whole', { STOP: 'whole' });
  await until(() => whole.has('stopped-victim whole'), 'the second holder, its line written');
  whole.child.kill('SIGKILL');
  assert.deepEqual(await Promise.all(six.map((j) => j.closed)), [0, 0, 0, 0, 0, 0], six.map((j) => j.said).join(''));
  assert.deepEqual(logText().split('\n').filter((l) => { try { return l && !JSON.parse(l); } catch { return true; } }), [], 'every line is whole');
  const lines = logLines(), details = lines.map((l) => l.detail);
  for (let w = 0; w < 6; w++) assert.deepEqual(details.filter((d) => d?.startsWith(`w${w}-`)), [0, 1, 2, 3, 4, 5].map((i) => `w${w}-${i}`), `writer ${w}, in its own order`);
  assert.equal(details.filter((d) => d === 'victim whole').length, 1);
  assert.equal(details.filter((d) => d === 'victim torn').length, 0);
  assert.equal(new Set(lines.map((l) => l.id)).size, lines.length, 'no id twice');
  const at = logLines().filter((l) => l.by === 'supervisor').map((l) => l.at);
  assert.deepEqual(at, [...at].sort(), 'and in time order');
});

test('a waiter that times out exits non-zero, says so, and has written nothing', () => {
  const was = logText(), free = heldHere(GUARD);
  fresh();
  try {
    const r = cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'never saved'], { FAST: '1' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /^devteam: the log is busy: .*log-guard too long, and this one was not saved$/m);
    assert.equal(logText(), was);
    assert.deepEqual(saves().map((s) => [s.outcome, s.lines, s.wait_ms > 0]), [['timeout', 0, true]]);
  } finally { free(); }
  assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'saved after']).status, 0);
});

test('a second line that times out says nothing of the first, which is saved', async () => {
  const j = job('twice', 'one of two', { FAST: '1' });
  await until(() => j.has('first'), 'the first line saved');
  const free = heldHere(GUARD);
  try {
    j.mark('second');
    assert.equal(await j.closed, 1, j.said);
  } finally { free(); }
  assert.match(j.said, /this one was not saved/);
  assert.doesNotMatch(j.said, /nothing was saved|try again/);
  assert.doesNotMatch(j.said, /timed out waiting for /, 'the words by which holds.mjs knows a busy claims lock, and says that nothing was done');
  assert.deepEqual(logLines().map((l) => l.detail).filter((d) => d?.startsWith('one of two')), ['one of two']);
});

test('catching up with main and cutting a half line never rewrite the file', () => {
  for (const d of ['one more', 'and another']) assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', d]).status, 0);
  F.land();
  const file = supFile(), whole = read(file);
  const cut = whole.trimEnd().split('\n').slice(0, -2).join('\n');
  for (const [what, text] of [['behind main', `${cut}\n`], ['a half line', `${whole}{"v":1,"id":"o-half`]]) {
    fs.writeFileSync(file, text);
    const log = path.join(F.base, `whole-${what.replaceAll(' ', '-')}`);
    const r = cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', what], { WHOLE: log });
    assert.equal(r.status, 0, r.stderr);
    const now = read(file);
    assert.ok(now.startsWith(whole), `${what}: every earlier line is there`);
    assert.deepEqual(now.slice(whole.length).trim().split('\n').map((l) => JSON.parse(l).detail), [what]);
    assert.deepEqual(read(log).split('\n').filter((l) => l.includes('supervisor-')), [], `${what}: nothing written whole`);
    fs.writeFileSync(file, whole);
  }
});

test('a file lock left by a killed save is cleared at once by its mark, in a save and in a rebuild', async () => {
  // never old enough to be taken for its age (FRESH): a save that waited for that would time out
  const left = () => { const lock = `${supFile()}.lock`; fs.mkdirSync(lock, { recursive: true }); fs.writeFileSync(path.join(lock, 'hold'), JSON.stringify({ v: 1, folder: 'log-guard', n: 1 })); };
  const killed = job('one', 'victim of the folder', { STOP: 'whole' });
  await until(() => killed.has('stopped-victim of the folder'), 'a save inside its file lock');
  killed.child.kill('SIGKILL');
  await killed.closed;
  assert.ok(fs.existsSync(`${supFile()}.lock`), 'it left its folder');
  const r = cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'past the folder'], { FRESH: '1' });
  assert.equal(r.status, 0, r.stderr);
  F.land();
  fs.rmSync(LOG, { recursive: true });
  left();
  const u = cli(['fleet', 'unpark'], { FRESH: '1' });
  assert.match(u.stdout, /run\/log was empty: rebuilt/, u.stderr);
});

test('two outer locks held at once are taken in the byte order of their names, by the tidy that takes two', async () => {
  const at = (n) => path.join(RUN, `launch-${n}`);
  for (const id of ['site-04', 'auth-02']) assert.deepEqual(lockOrder([at(id), at(`records-${id}`)]).map((f) => path.basename(f)), id < 'records-' ? [`launch-${id}`, `launch-records-${id}`] : [`launch-records-${id}`, `launch-${id}`]);
  assert.deepEqual(lockOrder([at('a'), at('a')]), [at('a')], 'the same one, once');
  const j = job('order', JSON.stringify(['home/landed-b-2', 'kit/landed-a-1', 'apps/landed-b-2']));
  assert.equal(await j.closed, 0, j.said);
  const inOrder = ['landed-apps-b-2', 'landed-home-b-2', 'landed-kit-a-1'];
  assert.deepEqual(JSON.parse(j.out), [inOrder, inOrder], 'two landings go by the folders their holds are in, not by their files');
  const [, , tidy] = declared(fs.readFileSync(path.join(LIB, 'fleet.mjs'), 'utf8')).find(([n]) => n === 'tidyFinishedWorktrees');
  assert.match(tidy, /const \[first, second\] = lockOrder\(/);
  assert.match(tidy, /withLock\(second \?\? first, /);
  assert.match(tidy, /second \? withLock\(first, move\) : move\(\)/);
});

test('an outer lock\'s limits: a holder that can\'t be seen goes at the lock\'s own limit or 60 s, a live one is waited for 45 s or longer', async () => {
  for (const [arg, want] of [[[false, 300000, 310000], ['held', 60]], [[false, 25000, 30000], ['held', 25]], [[true, 10000, 15000], ['gave up', 45]], [[true, 120000, 150000], ['gave up', 150]]]) {
    const j = job('outer', JSON.stringify(arg));
    assert.equal(await j.closed, 0, j.said);
    assert.deepEqual(JSON.parse(j.out), want, JSON.stringify(arg));
  }
});

test('a line refused under the guard: the guard is let go before anything is said or typed, and nothing is written', async () => {
  const was = logText();
  const j = job('refused');
  assert.equal(await j.closed, 1, j.said);
  assert.match(j.said, /devteam: log line refused: .*deadline/);
  assert.ok(j.has('typed-false'), `the guard was free when the nudge was typed: ${fs.readdirSync(j.marks)}`);
  assert.equal(logText(), was);
  const p = job('promise');
  assert.equal(await p.closed, 0, p.said);
  assert.match(p.out, /returned a promise/);
});

test('a line is on disk before appendLog returns, and so is the folder of a new file', { skip: process.platform === 'linux' ? false : 'it reads /proc to name what was synced' }, async () => {
  const file = supFile(), kept = read(file);
  fs.rmSync(file);
  try {
    for (const made of [true, false]) {
      const log = path.join(F.base, `syncs-${made}`);
      const j = job('one', `synced ${made}`, { SYNCS: log });
      assert.equal(await j.closed, 0, j.said);
      const synced = read(log).split('\n').filter(Boolean).map((l) => l.split(' '));
      const real = fs.realpathSync(file);
      assert.ok(synced.some(([f, size]) => f === real && Number(size) === fs.statSync(file).size), `the whole line, synced: ${JSON.stringify(synced)}`);
      const folder = synced.findIndex(([f]) => f === path.dirname(real));
      assert.equal(folder >= 0, made, 'the folder, when the file is new');
      assert.ok(folder < synced.findLastIndex(([f]) => f === real), 'and before the line: once that is synced nothing is left to fail');
      assert.ok(synced.some(([f]) => /log-guard\/\d+\.tmp-/.test(f)), 'and the hold');
    }
  } finally { fs.writeFileSync(file, kept + read(file)); }
});

// Everything a module declares at its margin: name -> its code, comments and strings blank
function declared(text) {
  const { code } = scan(text);
  const out = [];
  let from = 0;
  for (const m of code.matchAll(/^(?:export )?(?:async )?(?:function\*?|const|let|class) ([\w$]+)/gm)) { if (out.length) out[out.length - 1][1] = [from, m.index]; out.push([m[1], [m.index, code.length]]); from = m.index; }
  return out.map(([name, [a, b]]) => [name, code.slice(a, b), text.slice(a, b)]);
}
// The writes under the log's folder in one declaration: each call that writes, whose path is made from the folder,
// itself or by way of the names it is given on the way. at: which arguments are a path it writes.
const CALLS = { writeFileSync: [0], appendFileSync: [0], writeFile: [0], appendFile: [0], createWriteStream: [0], openSync: [0], renameSync: [0, 1], rename: [0, 1], rmSync: [0], rm: [0], unlinkSync: [0], unlink: [0], truncateSync: [0], copyFileSync: [1], copyFile: [1], cpSync: [1], linkSync: [1], symlinkSync: [1], writeJsonAtomic: [0], appendSynced: [0] };
const FOLDER = /\bliveLogDir\b|\boutsideDirs\b|runDir,\s*'log'|runPath\('log'|run\/log\//;
function logWrites(code, text) {
  const said = code; // no comments, no words of a string
  const quoted = text.replace(/\/\/[^\n]*/g, (c) => (/['"`]/.test(c) ? c : ' '.repeat(c.length)));
  const known = new Set();
  const isLog = (a, b) => FOLDER.test(quoted.slice(a, b)) || [...known].some((n) => new RegExp(`(?<![\\w$.])${n.replaceAll('$', '\\$')}(?![\\w$])`).test(said.slice(a, b)));
  for (let was = -1; was !== known.size;) {
    was = known.size;
    for (const m of said.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) {
      const at = m.index + m[0].length;
      let depth = 0, end = at;
      for (; end < said.length; end++) { const c = said[end]; if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) { if (!depth--) break; } else if (!depth && (c === ';' || c === ',')) break; }
      // what is read from the log is not a path in it
      if (!/^\s*(?:readText|mergeLogText|fs\.\w+|\w*\.?slice)\(/.test(said.slice(at, end)) && isLog(at, end)) known.add(m[1]);
    }
  }
  const found = [];
  for (const m of said.matchAll(new RegExp(`(?<![\\w$])(${Object.keys(CALLS).join('|')})\\(`, 'g'))) {
    const args = [];
    let depth = 0, from = m.index + m[0].length;
    for (let i = from; i < said.length; i++) {
      const c = said[i];
      if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) { if (!depth) { args.push([from, i]); break; } depth--; } else if (c === ',' && !depth) { args.push([from, i]); from = i + 1; }
    }
    if (m[1] === 'openSync' && (!args[1] || /^\s*'r'\s*$/.test(quoted.slice(...args[1])))) continue;
    if (CALLS[m[1]].some((i) => args[i] && isLog(...args[i]))) found.push(m);
  }
  return found;
}
test('nothing writes under run/log but appendLog and fleetUndo, and every write of theirs is under the guard', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []));
  const found = new Map();
  for (const f of walk(LIB)) for (const [name, code, text] of declared(fs.readFileSync(f, 'utf8'))) { const w = logWrites(code, text); if (w.length) found.set(`${path.relative(LIB, f)} ${name}`, [code, w]); }
  // the outside commands' own lock is a file beside the log's: no line, and nothing but the lock
  const lock = found.get('observe.mjs outsideLock');
  assert.match(lock[0], /\n  const file = path\.join\(dir, ' *'\);\n/);
  for (const m of lock[1]) assert.match(lock[0].slice(m.index), /^\w+\((?:tmp|file|aside)\b/);
  found.delete('observe.mjs outsideLock');
  assert.deepEqual([...found.keys()].sort(), ['fleet.mjs fleetUndo', 'log-sync.mjs appendLog']);
  for (const [who, [code, w]] of found) {
    assert.match(code, /\bunderGuard\(/, who);
    for (const m of w) assert.match(code.slice(code.lastIndexOf('\n', m.index), m.index), /guardedWrite\(\(\) =>/, `${who}: ${code.slice(m.index, m.index + 60)}`);
  }
  // the check itself: each of these is found, and each of those is not
  const count = (t) => declared(t).map(([, c, x]) => logWrites(c, x).length).reduce((a, b) => a + b, 0);
  for (const bad of ["export function a() {\n  fs.appendFileSync(path.join(liveLogDir(), 'x.jsonl'), 'y');\n}\n", "const b = () => fs.writeFileSync(path.join(runDir, 'log', 'x.jsonl'), '');\n", "function c(f) {\n  const dir = liveLogDir();\n  const to = path.join(dir, f);\n  fs.renameSync('x', to);\n}\n", "function d() {\n  const fd = fs.openSync(path.join(liveLogDir(), 'x'), 'a');\n}\n"]) assert.equal(count(bad), 1, bad);
  for (const good of ["function a() {\n  const t = readText(path.join(liveLogDir(), 'x'));\n  fs.writeFileSync(path.join(runDir, 'cache', 'x'), t);\n}\n", "function b() {\n  return fs.openSync(path.join(liveLogDir(), 'x'), 'r');\n}\n"]) assert.equal(count(good), 0, good);
});

test('the outer locks of the contract are numbered holds, each in its folder, and no other lock is', async () => {
  const files = ['claims', 'learning', 'news', 'thread-subject', 'artifact-archive', 'artifact-handoff', 'stuck-digest', 'launch-kit-1', 'landings/kit/landed-kit-2', 'recover', 'held-locks/launch-x', 'log/supervisor-2026-12.jsonl', 'accounts-resumed.json'];
  const j = job('folders', JSON.stringify(files));
  assert.equal(await j.closed, 0, j.said);
  const got = JSON.parse(j.out);
  assert.deepEqual(got, ['claims', 'learning', 'news', 'thread-subject', 'artifact-archive', 'artifact-handoff', 'stuck-digest', 'launch-kit-1', 'landed-kit-kit-2', null, null, null, null]);
  // every lock of the contract's table is one of them, but the two a later ticket brings (kit-2087)
  const kinds = new Set(got.filter(Boolean).map((f) => OUTER_LOCKS.find((l) => f === l || f.startsWith(`${l}-`))));
  assert.deepEqual(OUTER_LOCKS.filter((l) => !kinds.has(l)), ['answer', 'decision']);
});

for (const file of ['launch-kit-1', 'claims', 'landings/kit/landed-kit-2']) test(`a live holder of ${file} paused past today's limit keeps its lock`, async () => {
  const dir = path.join(F.base, `pause-${file.replaceAll('/', '-')}`);
  const a = job('lock', `${file}|a`, {}, dir);
  await until(() => a.has('in-a'), 'the first inside');
  const hourAgo = new Date(Date.now() - 3600e3);
  fs.utimesSync(path.join(RUN, `${file}.lock`), hourAgo, hourAgo);
  const b = job('lock', `${file}|b`, { LOOKS: '5' }, dir);
  await until(() => a.has('looked') || a.has('in-b'), 'the second at the lock');
  assert.ok(!a.has('in-b'), 'the second went in while the first was inside');
  a.mark('leave-a'); a.mark('leave-b');
  assert.deepEqual([await a.closed, await b.closed], [0, 0], a.said + b.said);
  assert.ok(a.has('in-b') && !fs.existsSync(path.join(RUN, `${file}.lock`)), 'then it had its turn, and the folder is gone');
});

test('an outer lock whose holder was killed is passed at once, with the folder it left; one held is not waited for by tryLock', async () => {
  const a = job('lock', 'claims|a');
  await until(() => a.has('in-a'), 'the first inside');
  assert.equal(await (async () => { const t = job('try', 'claims'); await t.closed; return t.out.trim(); })(), 'undefined');
  a.child.kill('SIGKILL');
  await a.closed;
  assert.ok(fs.existsSync(path.join(RUN, 'claims.lock')), 'the folder is still there, seconds old');
  const t = job('try', 'claims');
  assert.equal(await t.closed, 0, t.said);
  assert.equal(t.out.trim(), 'ran');
  // a folder an older kit made has no mark: it keeps its own limits
  fs.mkdirSync(path.join(RUN, 'claims.lock'));
  const old = job('try', 'claims');
  await old.closed;
  assert.equal(old.out.trim(), 'undefined');
  fs.rmdirSync(path.join(RUN, 'claims.lock'));
});

test('an outer lock taken again inside itself runs what it is given, and stays held', async () => {
  const j = job('within', '', { FAST: '1' });
  assert.equal(await j.closed, 0, j.said);
  assert.deepEqual(JSON.parse(j.out), ['ran', 'ran', true, 0]);
  const left = job('leftstays', '', { FAST: '1' });
  assert.equal(await left.closed, 0, left.said);
  assert.deepEqual(JSON.parse(left.out), ['EACCES', 1], 'one whose folder could not be cleared was let go, and the next takes a hold of its own');
});

test('each save leaves its times, a hold over 2 s among them, and no words', async () => {
  fresh();
  const id = 's-0123456789abcdef';
  const r = cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'a private phrase'], { DEVTEAM_SAVE_ID: id });
  assert.equal(r.status, 0, r.stderr);
  const slow = job('slow');
  assert.equal(await slow.closed, 0, slow.said);
  const all = saves();
  for (const s of all) assert.deepEqual(shapeErrors('timing', s), [], JSON.stringify(s));
  assert.deepEqual(all.map((s) => [s.part, s.outcome, s.lines]), [['guard', 'saved', 1], ['guard', 'saved', 1]]);
  assert.equal(all[0].command, 'observe');
  assert.equal(all[0].save, id);
  assert.notEqual(all[1].save, id);
  assert.ok(all[1].held_ms > 2000, `held ${all[1].held_ms} ms`);
  assert.ok(all[1].held_ms >= all[1].write_ms);
  assert.doesNotMatch(read(path.join(RUN, 'cache', 'saves.jsonl')), /private|phrase|project/);
  // over 2 MB it starts again, and one that can't be written fails no save
  const file = path.join(RUN, 'cache', 'saves.jsonl');
  fs.writeFileSync(file, `${'x'.repeat(2 * 1024 * 1024)}\n`);
  assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'rotated']).status, 0);
  assert.equal(saves().length, 1);
  assert.ok(fs.statSync(path.join(RUN, 'cache', 'saves.old.jsonl')).size > 2 * 1024 * 1024);
  fs.rmSync(file); fs.mkdirSync(file);
  assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'no timing']).status, 0);
  assert.equal(logLines().at(-1).detail, 'no timing');
  fs.rmdirSync(file);
});

test('fleetUndo rebuilds an empty log under the guard, and keeps a line saved while it looked', () => {
  assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'before the move']).status, 0);
  F.land();
  const file = supFile(), kept = read(file);
  fs.rmSync(LOG, { recursive: true });
  const free = heldHere(GUARD);
  try {
    const r = cli(['fleet', 'unpark'], { FAST: '1' });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /the log is busy: .*log-guard/);
    assert.ok(!fs.existsSync(file), 'nothing rebuilt while another holds the guard');
  } finally { free(); }
  const late = `${JSON.stringify({ ...JSON.parse(kept.trim().split('\n').at(-1)), id: 'o-20991231-000000000-supervisor', detail: 'landed meanwhile' })}\n`;
  const trace = path.join(F.base, 'whole-rebuild');
  const r = cli(['fleet', 'unpark'], { RACE: file, RACE_TEXT: late, WHOLE: trace, SYNCS: path.join(F.base, 'syncs-rebuild') });
  assert.match(r.stdout, /run\/log was empty: rebuilt/, r.stderr);
  const now = read(file);
  assert.ok(now.startsWith(kept), 'main\'s lines first');
  assert.ok(now.includes('landed meanwhile'), 'and the line saved meanwhile');
  // whole or not at all: written beside, synced, renamed, and never written in place
  const name = path.basename(file);
  const steps = read(trace).split('\n').filter((l) => l.includes(name));
  assert.equal(steps.at(-1), `rename ${name}.new ${name}`);
  assert.deepEqual(steps.filter((l) => l !== `write ${name}` && l !== `open ${name}`), steps.filter((l) => /\.new/.test(l)));
  // the one write in place is this test's own, the line that landed meanwhile
  assert.ok(steps.filter((l) => l === `write ${name}`).length <= 1, steps.join());
  if (process.platform === 'linux') assert.ok(read(path.join(F.base, 'syncs-rebuild')).includes(`${name}.new `), 'and synced');
});

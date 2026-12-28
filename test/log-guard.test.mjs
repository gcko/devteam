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
  else if (job === 'late') {
    // the line is on disk, and then its file can't be closed, or the lock folder can't be taken away
    let fd = null, once = true; const w = fs.writeFileSync, c = fs.closeSync, rm = fs.rmSync, fail = () => { once = false; throw Object.assign(new Error('not now'), { code: 'EIO' }); };
    fs.writeFileSync = (f, text, ...a) => { if (typeof f === 'number' && String(text).includes('late ' + arg)) fd = f; return w(f, text, ...a); };
    fs.closeSync = (f) => { c(f); if (once && arg === 'close' && f === fd) fail(); };
    fs.rmSync = (p, ...a) => { if (once && arg === 'folder' && fd !== null && String(p).endsWith('.jsonl.lock')) fail(); return rm(p, ...a); };
    appendLog(note('late ' + arg), 'supervisor'); out(String(once)); appendLog(note('after ' + arg), 'supervisor');
  }
  else if (job === 'try') { guardMachine.wait = () => { out('waited'); process.exit(0); }; out(String(tryLock(path.join(runDir, arg), () => 'ran'))); }
`;
// Loaded before the kit. FAST: the time since boot runs 60 times as fast, so a wait of 20 s takes a third of a
// second; FAST=<a mark>: only once that mark is there.
// STOP=torn|whole: the first line saying "victim" is written half, or whole, and the process stops there.
// STOP=full: it is written half, and then the disk is full.
// WHOLE: each write of a whole file under run/log, and each rename there, in order.
// FRESH: the lock folders under run/log always look as if just made.
// SLOW=<s>: each log file renamed into place takes so many seconds of the time since boot. CUT=kill:<n>|full:<n>:
// the process is killed, or the disk is full, at the nth of them; CUT=kill:read: killed when it first reads one from git. PAUSES: each wait of 200 ms or more, and whether
// the guard was free in it.
// BETWEEN=<file>: another rebuild makes its mark and this first file, right after fleetUndo's first look for either.
// LOOKS=<n>: a mark once it has read a hold n times. SYNCS: each sync of a file, and its size then, in order, with each log
// file renamed into place and the taking away of the mark of an unfinished rebuild.
const HOOK = `
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { FAST, STOP, LOOKS, SYNCS, RACE, WHOLE, FRESH, MARKS, SLOW, CUT, PAUSES, BETWEEN } = process.env;
const mark = (n) => fs.appendFileSync(path.join(MARKS, n), '');
if (FAST) { const up = os.uptime; let from = FAST === '1' ? [up(), Date.now()] : null; os.uptime = () => { if (!from && fs.existsSync(path.join(MARKS, FAST))) from = [up(), Date.now()]; return from ? from[0] + ((Date.now() - from[1]) / 1000) * 60 : up(); }; }
if (STOP) { const w = fs.writeFileSync; fs.writeFileSync = function (f, text, ...a) {
  if (typeof f !== 'number' || !String(text).includes('victim')) return w.call(this, f, text, ...a);
  w.call(this, f, STOP === 'whole' ? text : String(text).slice(0, 40)); if (STOP === 'full') throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); mark('stopped-' + process.env.ARG);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000);
}; }
if (LOOKS) { let n = 0; const r = fs.readFileSync; fs.readFileSync = function (f, ...a) { if (typeof f === 'string' && /log-(guard|holds).*[/][0-9]+$/.test(f) && ++n === Number(LOOKS)) mark('looked'); return r.call(this, f, ...a); }; }
if (SYNCS) { const s = fs.fsyncSync; fs.fsyncSync = function (fd) { const r = s.call(this, fd); fs.appendFileSync(SYNCS, fs.readlinkSync('/proc/self/fd/' + fd) + ' ' + fs.fstatSync(fd).size + '\\n'); return r; };
  const m = fs.renameSync, d = fs.rmSync, say = (w, f) => fs.appendFileSync(SYNCS, w + ':' + path.basename(f) + ' 0\\n');
  fs.renameSync = function (a, b) { const r = m.call(this, a, b); if (/[/]run[/]log[/].*[.]jsonl$/.test(String(b))) say('renamed', b); return r; };
  fs.rmSync = function (f, ...a) { const r = d.call(this, f, ...a); if (String(f).endsWith('log-rebuild-unfinished')) say('gone', f); return r; }; }
if (FRESH) { const s = fs.statSync; fs.statSync = function (f, ...a) { const r = s.call(this, f, ...a); if (r && typeof f === 'string' && f.endsWith('.jsonl.lock')) r.mtimeMs = Date.now(); return r; }; }
if (WHOLE) { const say = (s) => fs.appendFileSync(WHOLE, s + '\\n'), log = (f) => typeof f === 'string' && /[/]run[/]log[/]/.test(f), w = fs.writeFileSync, r = fs.renameSync, o = fs.openSync;
  fs.writeFileSync = function (f, ...a) { if (log(f)) say('write ' + path.basename(f)); return w.call(this, f, ...a); };
  fs.openSync = function (f, how, ...a) { if (log(f) && String(how).startsWith('w')) say('open ' + path.basename(f)); return o.call(this, f, how, ...a); };
  fs.renameSync = function (a, b) { if (log(b)) say('rename ' + path.basename(a) + ' ' + path.basename(b)); return r.call(this, a, b); }; }
if (CUT === 'kill:read') { const cp = require('node:child_process'), x = cp.execFileSync; cp.execFileSync = function (c, a, ...o) { if (c === 'git' && a[0] === 'show' && /[/]log[/].*[.]jsonl$/.test(a[1])) process.kill(process.pid, 'SIGKILL'); return x.call(this, c, a, ...o); }; require('node:module').syncBuiltinESMExports(); }
if (SLOW || CUT) { let n = 0, on = 0; const up = os.uptime, r = fs.renameSync, [how, at] = String(CUT).split(':'); os.uptime = () => up() + on;
  fs.renameSync = function (a, b) { if (!/[/]run[/]log[/].*[.]jsonl$/.test(String(b))) return r.call(this, a, b);
    if (++n === Number(at)) { if (how === 'kill') process.kill(process.pid, 'SIGKILL'); throw Object.assign(new Error('ENOSPC: no space left on device, rename'), { code: 'ENOSPC' }); }
    on += Number(SLOW ?? 0); return r.call(this, a, b); }; }
if (BETWEEN) { let done = false; const e = fs.existsSync, log = path.dirname(BETWEEN), mark = path.join(path.dirname(log), 'log-rebuild-unfinished');
  fs.existsSync = function (p) { const r = e.call(this, p); if (!done && (p === log || p === mark) && /fleetUndo/.test(new Error().stack)) { done = true; fs.writeFileSync(mark, ''); fs.mkdirSync(log, { recursive: true }); fs.writeFileSync(BETWEEN, ''); } return r; }; }
if (PAUSES) { const w = Atomics.wait; Atomics.wait = function (a, i, v, t) { if (t >= 200) { const d = path.join(process.env.GUARD), n = Math.max(...fs.readdirSync(d).filter((f) => /^[0-9]+$/.test(f)).map(Number)); fs.appendFileSync(PAUSES, (fs.existsSync(path.join(d, n + '.free')) ? 'free' : 'held') + '\\n'); } return w.call(this, a, i, v, t); }; }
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
  const j = job('twice', 'one of two', { FAST: 'second' }); // the first has its hold's whole time to be saved in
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

test('a line the disk had no room for leaves nothing of itself, and a failure after a line is on disk is none', async () => {
  const file = supFile(), was = read(file);
  const full = job('one', 'victim of a full disk', { STOP: 'full' });
  assert.notEqual(await full.closed, 0);
  assert.match(full.said, /ENOSPC/);
  assert.equal(read(file), was, 'the half that was written is taken back');
  for (const at of ['close', 'folder']) {
    const j = job('late', at);
    assert.equal(await j.closed, 0, j.said);
    assert.equal(j.out.trim(), 'false', 'it did fail');
    assert.deepEqual(logLines().map((l) => l.detail).filter((d) => d === `late ${at}` || d === `after ${at}`), [`late ${at}`, `after ${at}`]);
  }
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
const FOLDER = /\bliveLogDir\b|\boutsideDirs\b|runDir,\s*'log'|'run',\s*'log'|runPath\('log'|run\/log\b|\$\{runDir\}\/log\b/;
// They are given a log file and touch only the lock folder beside it.
const LOCKS = new Set(['withLock', 'tryLock', 'onLogFile', 'clearLeftFolder', 'markLockFolder']);
// The end of what starts at i: the first of ends outside any bracket.
function endOf(said, i, ends) {
  for (let depth = 0; i < said.length; i++) { const c = said[i]; if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) { if (!depth--) break; } else if (!depth && ends.includes(c)) break; }
  return i;
}
const named = (names, s) => [...names].some((n) => new RegExp(`(?<![\\w$.])${n.replaceAll('$', '\\$')}(?![\\w$])`).test(s));
// What comes of these is what the log says, or the names in it, and not a path in it.
const reads = (s) => /\breaddirSync\(/.test(s) ? !/path\.(?:join|resolve)\(|`/.test(s) : /^\s*(?:readText|mergeLogText|fs\.\w+|\w*\.?slice)\(/.test(s);
// tree: { makers: the functions that return a path in the log, writers: name -> which arguments one writes to }.
// given: a function's own parameter taken for such a path. Then only it counts, and what is plainly a path made of it.
const plainly = (n) => new RegExp(`^\\s*(?:path\\.(?:join|resolve)\\(\\s*)?(?:${n.replaceAll('$', '\\$')})(?![\\w$])\\s*(?:,|$)`);
function pathsIn(code, text, tree, given = null) {
  const said = code; // no comments, no words of a string
  const quoted = text.replace(/\/\/[^\n]*/g, (c) => (/['"`]/.test(c) ? c : ' '.repeat(c.length)));
  const known = new Set(given);
  const isLog = given ? (a, b) => { const s = said.slice(a, b), q = quoted.slice(a, b); return [...known].some((n) => plainly(n).test(s) || q.trim().startsWith('`${' + n + '}')); }
    : (a, b) => FOLDER.test(quoted.slice(a, b)) || named(tree.makers, said.slice(a, b)) || named(known, said.slice(a, b));
  const from = (a, b) => !reads(said.slice(a, b)) && isLog(a, b);
  for (let was = -1; was !== known.size;) {
    was = known.size;
    for (const m of said.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) { const at = m.index + m[0].length; if (from(at, endOf(said, at, ';,'))) known.add(m[1]); }
    for (const m of said.matchAll(/\bfor\s*\(\s*(?:const|let)\s+([^;=]*?)\s+of\b/g)) { const at = m.index + m[0].length; if (from(at, endOf(said, at, ''))) for (const n of m[1].match(/[A-Za-z_$][\w$]*/g)) known.add(n); }
    for (const m of said.matchAll(/\[([^[\]]*)\]\.(?:forEach|map|flatMap|filter|some|every|find)\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)/g)) if (from(m.index + 1, m.index + 1 + m[1].length)) known.add(m[2]);
  }
  return { said, quoted, isLog, from };
}
function logWrites(code, text, tree, given = null) {
  if (!given && !FOLDER.test(text) && !named(tree.makers, code)) return [];
  const { said, quoted, isLog } = pathsIn(code, text, tree, given);
  const found = [], calls = { ...tree.writers, ...CALLS };
  for (const m of said.matchAll(/(?<![\w$])(\.?)([A-Za-z_$][\w$]*)\(/g)) {
    if (!Object.hasOwn(calls, m[2]) || (m[1] && !Object.hasOwn(CALLS, m[2])) || /\bfunction\*?\s*$/.test(said.slice(0, m.index))) continue;
    const args = [];
    for (let i = m.index + m[0].length; i <= said.length; i++) { const end = endOf(said, i, ','); args.push([i, end]); i = end; if (said[end] !== ',') break; }
    if (m[2] === 'openSync' && (!args[1] || /^\s*'r'\s*$/.test(quoted.slice(...args[1])))) continue;
    if (calls[m[2]].some((i) => args[i] && isLog(...args[i]))) found.push(Object.assign(m, { index: m.index + m[1].length }));
  }
  return found;
}
// Whether a function returns what is plainly a path in the log: the folder, a path that starts with it, or a name
// given one, by an arrow's one expression or a return.
function returnsPath({ code, text, body }, makers) {
  if (!FOLDER.test(text) && !named(makers, code)) return false;
  const own = new Set();
  const isPath = (at, end) => {
    while (at < end && /\s/.test(code[at])) at++;
    // brackets round the whole, either side of ? :, and a joined path by what it starts with
    if (code[at] === '(') { const to = endOf(code, at + 1, ''); if (!code.slice(to + 1, end).trim()) return isPath(at + 1, to); }
    for (let i = at; i < end; i++) { const to = Math.min(endOf(code, i, '?:'), end); if (i === at && to === end) break; if (isPath(i, to)) return true; i = to; }
    const joined = /^path\.(?:join|resolve)\(/.exec(code.slice(at, end))?.[0];
    if (joined) return FOLDER.exec(text.slice(at + joined.length, end))?.index === 0 || isPath(at + joined.length, Math.min(endOf(code, at + joined.length, ','), end));
    const s = code.slice(at, end), q = text.slice(at, end), f = FOLDER.exec(q), n = /^[A-Za-z_$][\w$]*/.exec(s)?.[0];
    return !!(f && /^[`${]*$/.test(q.slice(0, f.index))) || !!(n && (makers.has(n) || (own.has(n) && !s.slice(n.length).trim()))) || [...own].some((o) => q.startsWith('`${' + o + '}'));
  };
  for (let was = -1; was !== own.size;) {
    was = own.size;
    for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=(?![=>])/g)) { const at = m.index + m[0].length; if (isPath(at, endOf(code, at, ';,\n'))) own.add(m[1]); }
  }
  for (const m of code.slice(body).matchAll(/(?:^\)?\s*=>|\breturn\b)/g)) {
    const at = body + m.index + m[0].length;
    if (isPath(at, endOf(code, at, ';,\n'))) return true;
  }
  return false;
}
// What the modules' own functions hand on, however many calls away: declarations -> tree. It reads text, so it can't
// see a path kept in an object or a class, handed to a function by another name, or put together from pieces of words.
function treeOf(all) {
  const tree = { makers: new Set(), writers: {} };
  // a path kept at a module's margin
  for (const [name, code, text] of all) { const m = /^(?:export )?(?:const|let) [\w$]+ = (?=path\.(?:join|resolve)\()/.exec(code); if (m && FOLDER.test(text.slice(m[0].length))) tree.makers.add(name); }
  const functions = all.flatMap(([name, code, text]) => {
    const m = /^(?:export )?(?:async )?(?:function\*? [\w$]+\s*\(|const [\w$]+ = (?:async )?(?:\(|(?=[\w$]+ =>)))/.exec(code);
    if (!m || LOCKS.has(name) || Object.hasOwn(CALLS, name)) return [];
    const params = [];
    let i = m[0].length;
    if (m[0].endsWith('(')) for (; i <= code.length; i++) { const end = endOf(code, i, ','); params.push(/[A-Za-z_$][\w$]*/.exec(code.slice(i, end))?.[0]); i = end; if (code[end] !== ',') break; }
    else { params.push(/^[\w$]+/.exec(code.slice(i))[0]); i += params[0].length; }
    return [{ name, code, text, params, body: i }];
  });
  for (let was = -1, size = 0; was !== size;) {
    was = size;
    for (const f of functions) {
      if (!tree.makers.has(f.name) && returnsPath(f, tree.makers)) tree.makers.add(f.name);
      const calls = new Set([...Object.keys(CALLS), ...Object.keys(tree.writers)]);
      if (![...f.code.matchAll(/[A-Za-z_$][\w$]*(?=\()/g)].some(([n]) => calls.has(n) && n !== f.name)) continue;
      const at = f.params.flatMap((p, i) => (p && logWrites(f.code, f.text, tree, [p]).length ? [i] : []));
      if (at.length) tree.writers[f.name] = at;
    }
    size = tree.makers.size + Object.values(tree.writers).flat().length;
  }
  return tree;
}
test('nothing writes under run/log but appendLog and fleetUndo, and every write of theirs is under the guard', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []));
  const found = new Map(), all = walk(LIB).flatMap((f) => declared(fs.readFileSync(f, 'utf8')).map((d) => [...d, path.relative(LIB, f)])), tree = treeOf(all);
  for (const [name, code, text, file] of all) { const w = logWrites(code, text, tree); if (w.length) found.set(`${file} ${name}`, [code, w]); }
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
  const count = (t) => { const all = declared(t), own = treeOf(all); return all.map(([, c, x]) => logWrites(c, x, own).length).reduce((a, b) => a + b, 0); };
  for (const bad of ["export function a() {\n  fs.appendFileSync(path.join(liveLogDir(), 'x.jsonl'), 'y');\n}\n", "const b = () => fs.writeFileSync(path.join(runDir, 'log', 'x.jsonl'), '');\n", "function c(f) {\n  const dir = liveLogDir();\n  const to = path.join(dir, f);\n  fs.renameSync('x', to);\n}\n", "function d() {\n  const fd = fs.openSync(path.join(liveLogDir(), 'x'), 'a');\n}\n",
    "export function e(f) {\n  for (const d of [liveLogDir(), durableLogDir()]) fs.appendFileSync(path.join(d, f), 'x');\n}\n",
    "const at = (f) => path.join(liveLogDir(), f);\nexport function g(f) {\n  fs.appendFileSync(at(f), 'x');\n}\n",
    "function at(f) {\n  return path.join(liveLogDir(), f);\n}\nconst there = (f) => at(f);\nexport function g(f) {\n  fs.appendFileSync(there(f), 'x');\n}\n",
    "function put(file, t) {\n  fs.appendFileSync(file, t);\n}\nconst putOn = (t, file) => put(file, t);\nexport function h(f) {\n  putOn('x', path.join(liveLogDir(), f));\n}\n",
    "export function i(f) {\n  fs.appendFileSync(`${runDir}/log/${f}`, 'x');\n}\n",
    "function at(f) {\n  const dir = liveLogDir();\n  const to = path.join(dir, f);\n  return to;\n}\nexport function j(f) {\n  fs.appendFileSync(at(f), 'x');\n}\n",
    "const at = (f, own) => own ? path.join(durableLogDir(), f) : path.join(liveLogDir(), f);\nexport function k(f) {\n  fs.appendFileSync(at(f), 'x');\n}\n",
    "const at = (f) => path.join(runDir, 'log', f);\nexport function p(f) {\n  fs.appendFileSync(at(f), 'x');\n}\n",
    "const at = (f, live) => (live ? path.join(liveLogDir(), f) : path.join(durableLogDir(), f));\nexport function n(f) {\n  fs.appendFileSync(at(f, true), 'x');\n}\n",
    "function at(f, live) {\n  const dir = live ? liveLogDir() : durableLogDir();\n  return path.join(dir, f);\n}\nexport function o(f) {\n  fs.appendFileSync(at(f, true), 'x');\n}\n",
    "export function l(f) {\n  [liveLogDir(), durableLogDir()].forEach((d) => fs.appendFileSync(path.join(d, f), 'x'));\n}\n",
    "const LOG = path.join(runDir, 'log');\nexport function m(f) {\n  fs.appendFileSync(path.join(LOG, f), 'x');\n}\n"]) assert.equal(count(bad), 1, bad);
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
  const later = new Date(Date.now() + 8e3); // stale at 10 s either way: a process slow to start has 18
  fs.utimesSync(path.join(RUN, 'claims.lock'), later, later);
  const old = job('try', 'claims');
  await old.closed;
  assert.equal(old.out.trim(), 'undefined');
  fs.rmdirSync(path.join(RUN, 'claims.lock'));
});

test('a waiter on an outer lock whose holder lives gives up, and never goes in by the age of the old folder', async () => {
  const lock = path.join(RUN, 'claims.lock'), free = heldHere(path.join(RUN, 'log-holds', 'claims'));
  fs.mkdirSync(lock, { recursive: true });
  const hourAgo = new Date(Date.now() - 3600e3);
  fs.utimesSync(lock, hourAgo, hourAgo);
  try {
    const late = job('lock', 'claims|late', { FAST: '1' }), tried = job('try', 'claims');
    late.mark('leave-late'); // one that went in comes out at once
    assert.deepEqual([await late.closed, await tried.closed], [1, 0], late.said + tried.said);
    assert.match(late.said, /^devteam: timed out waiting for .*claims\.lock$/m);
    assert.ok(!late.has('in-late'), 'it went in beside the holder');
    assert.equal(tried.out.trim(), 'undefined', 'and tryLock says it is held');
  } finally { free(); fs.rmSync(lock, { recursive: true, force: true }); }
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
    assert.match(r.stderr, /^devteam: the log is busy: .*log-guard/m);
    assert.doesNotMatch(r.stderr, /\n {4}at /, 'said, not thrown at the reader');
    assert.ok(!fs.existsSync(file), 'nothing rebuilt while another holds the guard');
    assert.ok(fs.existsSync(path.join(RUN, 'log-rebuild-unfinished')), 'and the next run is told, whatever is saved before it');
    assert.match(r.stderr, /run\/log is not whole yet: run fleet unpark again to finish it/);
    fs.rmSync(path.join(RUN, 'log-rebuild-unfinished'));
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
  if (process.platform === 'linux') {
    const steps = read(path.join(F.base, 'syncs-rebuild')).split('\n').map((l) => l.split(' ')[0]), run = fs.realpathSync(RUN), log = fs.realpathSync(LOG), at = (s) => steps.indexOf(s);
    const first = steps.findIndex((s) => s.startsWith('renamed:')), last = steps.findLastIndex((s) => s.startsWith('renamed:')), gone = at('gone:log-rebuild-unfinished');
    assert.ok(steps.some((s) => s.endsWith(`${name}.new`)), 'and synced');
    // what a power cut may leave: never a file without the mark, nor a log without a file once the mark is gone
    assert.ok(at(path.join(run, 'log-rebuild-unfinished')) >= 0 && at(path.join(run, 'log-rebuild-unfinished')) < at(run) && at(run) < first, `the mark, on disk before the first file: ${steps}`);
    assert.ok(steps.slice(last, gone).includes(log), `the files' folder, on disk before the mark goes: ${steps}`);
  }
});

test('a rebuild longer than a hold may write is made in short ones, and one cut short is finished by the next run, never skipped', () => {
  const now = supFile(), main = path.join(F.old, 'docs/devteam/project/log'), line = JSON.parse(read(now).trim().split('\n').at(-1));
  const months = Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`);
  for (const m of months) fs.writeFileSync(path.join(LOG, `supervisor-${m}.jsonl`), `${JSON.stringify({ ...line, id: `o-${m.replace('-', '')}01-000000000-supervisor`, at: `${m}-01T00:00:00.000Z`, detail: `of ${m}` })}\n`);
  assert.equal(cli(['fleet', 'park', '--move', '--reason', 'new laptop']).status, 0);
  F.land();
  const names = fs.readdirSync(main).filter((f) => f.endsWith('.jsonl')).sort(), mark = path.join(RUN, 'log-rebuild-unfinished');
  assert.ok(names.length >= 13);
  const there = () => names.filter((f) => fs.existsSync(path.join(LOG, f))), whole = (f) => read(path.join(LOG, f)).startsWith(read(path.join(main, f)));
  const all = (why) => { assert.deepEqual(names.filter((f) => !whole(f)), [], why); assert.ok(!fs.existsSync(mark), why); };
  const none = () => fs.rmSync(LOG, { recursive: true });

  // 4 s a file is 52 s and more in all, where one hold may write for 30. Another rebuild starts as this one looks:
  // it sees the log empty, or the other's mark, and never neither
  none(); fresh();
  const pauses = path.join(F.base, 'pauses');
  const slow = cli(['fleet', 'unpark'], { SLOW: '4', PAUSES: pauses, GUARD, BETWEEN: path.join(LOG, 'supervisor-2025-01.jsonl') });
  assert.match(slow.stdout, /run\/log had a rebuild cut short: rebuilt/, slow.stderr);
  all('a slow one');
  assert.ok(saves().filter((s) => s.part === 'guard' && s.outcome === 'saved').length >= names.length, 'a hold a file, at that pace');
  const waited = read(pauses).trim().split('\n');
  assert.ok(waited.length >= names.length - 1 && waited.every((w) => w === 'free'), `the others' turn between holds: ${waited}`);

  // killed as it reads main, before it holds the guard or writes a file; a save lands, so run/log is not empty
  none();
  assert.equal(cli(['fleet', 'unpark'], { CUT: 'kill:read' }).signal, 'SIGKILL');
  assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'before any of it']).status, 0);

  // killed at the fifth file; a save lands; the next run goes on, though run/log is not empty
  const killed = cli(['fleet', 'unpark'], { CUT: 'kill:5' });
  assert.equal(killed.signal, 'SIGKILL');
  assert.ok(fs.existsSync(mark) && there().length === 5, there().join());
  assert.match(cli(['prompt', 'supervisor']).stdout, /^The fleet is parked .*This looks like the machine it moved to\. Before anything else: .*fleet unpark/, 'a session that starts here is told to finish it');
  assert.equal(cli(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'between the two runs']).status, 0);
  const again = cli(['fleet', 'unpark']);
  assert.match(again.stdout, /run\/log had a rebuild cut short: rebuilt/, again.stderr);
  all('killed, and run again');
  assert.match(logText(), /before any of it[^]*between the two runs/);

  // one that fails says what to do, and leaves the mark for it
  none();
  const full = cli(['fleet', 'unpark'], { CUT: 'full:5' });
  assert.notEqual(full.status, 0);
  assert.match(full.stderr, /run\/log is not whole yet: run fleet unpark again to finish it/);
  assert.ok(fs.existsSync(mark));
});

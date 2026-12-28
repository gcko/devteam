/* imports start */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COMMANDS } from '../state.mjs';
import { HELP } from '../state.mjs';
import { command } from '../state.mjs';
import { die } from '../base.mjs';
import { dieThrows } from '../base.mjs';
import { isObj } from '../canvas-command.mjs';
import { positional } from '../state.mjs';
import { runDir } from '../state.mjs';
import { setDieThrows } from '../base.mjs';
import { spawnSync } from 'node:child_process';
import { withLock } from '../log.mjs';
/* imports end */
// log-engine@1 (test/contracts/log-engine.md), §2 to §5 and §9: the guard every write to a project's log goes
// through, the outer locks made of the same numbered holds, and decideAndAppend, which makes a decision again
// when the log moved under it. A hold is passed on only when its holder is gone, never because it is slow.
//
// A folder of holds has a file per number: <n> (the hold), <n>.free (it ended), <n>.seen (the first waiter's
// note beside one that can't be read), <n>.tmp-<token> (one being written). A number is never used again.

// Seconds, but for keepHolds and rounds (counts), and the two limits of the timing file (bytes).
export const GUARD_LIMITS = Object.freeze({
  unseen: 60, unseenLong: 180, wait: 20, waitLong: 180, keepHolds: 100, rounds: 3, longRead: 90,
  outerWait: 45, outerUnseen: 60, timingBytes: 1024, timingFileBytes: 2 * 1024 * 1024,
});
export const guardDir = () => path.join(runDir, 'log-guard');

// ---- this machine, and the processes on it ----
// What a waiter sees of a process: null when there is none, else { state, start }, each null when it can't be
// read. Linux: the state and field 22 of /proc/<pid>/stat, after the command's closing paren. Elsewhere: ps.
export function processSeen(pid) {
  const there = () => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
  if (!there()) return null;
  if (process.platform === 'linux') {
    let t = null;
    try { t = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); } catch {}
    if (t === null) return there() ? { state: null, start: null } : null;
    const f = t.slice(t.lastIndexOf(')') + 2).split(' ');
    return { state: f[0] || null, start: /^\d+$/.test(f[19] ?? '') ? f[19] : null };
  }
  const r = spawnSync('ps', ['-o', 'stat=,lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 10000, env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } });
  const m = /^\s*(\S+)\s+(\S.*?)\s*$/.exec(r.status === 0 ? r.stdout : '');
  return m ? { state: m[1][0], start: m[2].replace(/\s+/g, ' ') } : there() ? { state: null, start: null } : null;
}
// Who this process is, read once. A start time that can't be read is null, a namespace is one no other process
// shares, and a boot is 'unknown', which is never taken for another boot.
let guardSelf = null;
export function whoHolds() {
  if (guardSelf) return guardSelf;
  const text = (f) => { try { return fs.readFileSync(f, 'utf8').trim() || null; } catch { return null; } };
  const linux = process.platform === 'linux';
  let boot = linux ? text('/proc/sys/kernel/random/boot_id') : null;
  if (!linux) { const r = spawnSync('sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', timeout: 10000 }); boot = (r.status === 0 && r.stdout.trim()) || null; }
  let ns = linux ? null : 'host';
  if (linux) try { ns = fs.readlinkSync('/proc/self/ns/pid'); } catch {}
  return (guardSelf = Object.freeze({ pid: process.pid, start: processSeen(process.pid)?.start ?? null, boot: boot ?? 'unknown', ns: ns ?? `unknown-${crypto.randomBytes(8).toString('hex')}` }));
}
// What taking a hold asks of the machine: a test hands in its own.
export const guardMachine = { me: whoHolds, up: () => os.uptime(), now: () => Date.now(), processOf: processSeen, wait: (t) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, t); } };

// ---- the holds ----
const guardRead = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const guardSeconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const guardWords = (v) => typeof v === 'string' && v !== '';
const guardParsed = (text, ok) => { try { const o = JSON.parse(text); return isObj(o) && o.v === 1 && guardWords(o.boot) && guardSeconds(o.up) && ok(o) ? o : null; } catch { return null; } };
const guardHoldIn = (text) => guardParsed(text, (o) => Number.isSafeInteger(o.pid) && o.pid > 0 && (o.start === null || guardWords(o.start)) && guardWords(o.ns) && guardWords(o.token) && typeof o.long === 'boolean');
const highestHold = (dir) => fs.readdirSync(dir).reduce((m, f) => (/^[1-9]\d*$/.test(f) ? Math.max(m, Number(f)) : m), 0);

// Whether a hold's holder is gone (§2). hold: as read, or null for one that can't be read, whose age runs from
// its note. unseen: the seconds after which a holder that can't be seen is gone.
export function holderGone(hold, { unseen, note = null }, io = guardMachine) {
  const me = io.me();
  const past = (from) => { const age = io.up() - from; return age < 0 || age >= unseen; };
  const otherBoot = (boot) => boot !== me.boot && boot !== 'unknown' && me.boot !== 'unknown';
  if (!hold) return !note || otherBoot(note.boot) || past(note.up);
  if (otherBoot(hold.boot)) return true;
  if (hold.ns === me.ns) {
    const p = io.processOf(hold.pid);
    if (!p || p.state === 'Z') return true;
    if (hold.start !== null && p.start !== null) return p.start !== hold.start;
  }
  return past(hold.up);
}
// A file written whole under a name of its own and synced, then linked to its name: false when that is taken, or
// when its own was cleared away, so long was its taker paused.
function writeBeside(dir, name, what) {
  const tmp = path.join(dir, `${name}.tmp-${crypto.randomBytes(8).toString('hex')}`);
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, JSON.stringify(what)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  return tmp;
}
function linkBeside(tmp, dir, name) {
  try { fs.linkSync(tmp, path.join(dir, name)); return true; } catch (e) {
    if (e.code === 'EEXIST' || (e.code === 'ENOENT' && fs.existsSync(dir))) return false;
    throw e;
  } finally { clearFile(tmp); }
}
// Takes a file away that nothing rests on: one that can't go now is no error, since the next clean-up tries again.
const clearFile = (f) => { try { fs.rmSync(f, { force: true }); } catch {} };
// Files 100 or more behind n go; the highest number never does.
function clearOldHolds(dir, n) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  for (const f of names) { const m = /^([1-9]\d*)(\.|$)/.exec(f); if (m && Number(m[1]) <= n - GUARD_LIMITS.keepHolds) clearFile(path.join(dir, f)); }
}
// Taking a hold in dir, a step at a time: it yields the step it is at ('looked', 'wait', 'written', 'linked') and
// returns the hold, or null when it waited its limit out (once: when it would wait at all). wait(long): the seconds to wait
// behind such a hold. The steps are what a test runs in every order; takeHold runs them as they come.
export function* takingHold(dir, { long = false, unseen = null, wait = (l) => (l ? GUARD_LIMITS.waitLong : GUARD_LIMITS.wait), keepWaiting = false, once = false } = {}, io = guardMachine) {
  const limitOf = (l) => unseen ?? (l ? GUARD_LIMITS.unseenLong : GUARD_LIMITS.unseen);
  const from = io.up();
  for (;;) {
    const top = highestHold(dir);
    let clear = true, theirs = null;
    if (top && !fs.existsSync(path.join(dir, `${top}.free`))) {
      const text = guardRead(path.join(dir, String(top)));
      if (text === null) continue; // its taker found a higher one and took it away: look again
      theirs = guardHoldIn(text);
      let note = null;
      if (!theirs) {
        if (!fs.existsSync(path.join(dir, `${top}.seen`))) linkBeside(writeBeside(dir, `${top}.seen`, { v: 1, boot: io.me().boot, up: io.up() }), dir, `${top}.seen`);
        note = guardParsed(guardRead(path.join(dir, `${top}.seen`)) ?? '', () => true);
      }
      clear = holderGone(theirs, { unseen: limitOf(theirs?.long), note }, io);
    }
    yield 'looked';
    if (!clear) {
      if (once || (!keepWaiting && io.up() - from >= wait(!!theirs?.long))) return null;
      yield 'wait';
      continue;
    }
    const n = top + 1, { pid, start, boot, ns } = io.me();
    const hold = { v: 1, pid, start, boot, up: io.up(), ns, token: crypto.randomBytes(8).toString('hex'), at: new Date(io.now()).toISOString(), command: commandWords(), long };
    const tmp = writeBeside(dir, String(n), hold);
    yield 'written';
    if (!linkBeside(tmp, dir, String(n))) continue;
    const held = { dir, n, up: hold.up, long, half: limitOf(long) / 2 };
    try {
      yield 'linked';
      if (highestHold(dir) !== n) { fs.rmSync(path.join(dir, String(n)), { force: true }); continue; }
    } catch (e) { freeHold(held); throw e; } // others wait for it from the link on, and the caller never got it
    clearOldHolds(dir, n);
    return held;
  }
}
function takeHold(dir, opts, io) {
  fs.mkdirSync(dir, { recursive: true });
  const steps = takingHold(dir, opts, io);
  for (;;) {
    freeLeft(); // or this process would wait for a hold of its own
    const s = steps.next();
    if (s.done) return s.value;
    if (s.value === 'wait') io.wait(process.platform === 'linux' ? 5 + Math.floor(Math.random() * 20) : 100); // elsewhere each look starts ps
  }
}
// Lets a hold go, by a second link to its file: no data and no open file, so a full disk or a process out of files
// can still do it. It never throws, since what it guarded is done. One that can't be let go now is tried again at
// each look this process takes for a hold and every second while it lives, since others wait for it.
const unfreed = new Set();
let freeing = null;
export function freeHold(h) { unfreed.add(h); freeLeft(); }
function freeLeft() {
  for (const h of unfreed) {
    try { fs.linkSync(path.join(h.dir, String(h.n)), path.join(h.dir, `${h.n}.free`)); } catch (e) { if (e.code !== 'EEXIST' && e.code !== 'ENOENT') continue; }
    unfreed.delete(h);
  }
  if (unfreed.size) freeing ??= setTimeout(() => { freeing = null; freeLeft(); }, 1000).unref();
}
// Whether a holder may still write (§2): its number is the highest, and its hold no older than half its limit,
// since it can't know whether a waiter sees it.
export function stillHeld(h, io = guardMachine) {
  const age = io.up() - h.up;
  return age >= 0 && age <= h.half && highestHold(h.dir) === h.n;
}
const guardError = (code, message, more = {}) => Object.assign(new Error(message), { code, ...more });

// ---- the guard ----
let guardHeld = null; // the hold this process is inside, with what its timing line needs
export const mustHold = () => {
  if (!guardHeld) throw new Error('a write to the log outside its guard');
  if (!stillHeld(guardHeld, guardHeld.io)) throw guardError('busy', "this save held the log's guard too long, so another may go ahead: this line was not written", { lost: true });
};
// One write to the log: checked right before, and timed from the first to the last.
export function guardedWrite(write, lines = 0) {
  mustHold();
  guardHeld.first ??= performance.now();
  try { return write(); } catch (e) { guardHeld.failed = true; throw e; } finally { guardHeld.last = performance.now(); if (!guardHeld.failed) guardHeld.lines += lines; }
}
// text at the end of file, on disk before it returns; a write that fails part way takes back what it added, and
// once it is on disk no failure is one.
export function appendSynced(file, text) {
  const fd = fs.openSync(file, 'a');
  try {
    const size = fs.fstatSync(fd).size;
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } catch (e) { try { fs.ftruncateSync(fd, size); } catch {} throw e; }
  } finally { try { fs.closeSync(fd); } catch {} }
}
export const syncFile = (p) => { const fd = fs.openSync(p, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } };
// Runs fn, which is synchronous, with the project's guard held; inside it already, just runs it. A die in fn
// throws, so the guard is let go before anything is printed or typed. It throws what fn threw, or an error of
// code 'busy' when it waited too long: then fn never ran.
export function underGuard(fn, { long = false, keepWaiting = false, save = saveId() } = {}, io = guardMachine) {
  const run = () => {
    const r = fn();
    if (typeof r?.then === 'function') { r.then(() => {}, () => {}); guardHeld.failed = true; throw new Error('the code under the log\'s guard returned a promise'); }
    return r;
  };
  if (guardHeld) return run();
  const asked = performance.now();
  const line = (outcome, h, more) => saveTiming({ save, part: 'guard', outcome, wait_ms: guardMs(more.held - asked), write_ms: guardMs((h?.last ?? 0) - (h?.first ?? 0)), held_ms: guardMs(more.done - more.held), lines: h?.lines ?? 0, long });
  const h = takeHold(guardDir(), { long, keepWaiting }, io);
  const held = performance.now();
  if (!h) {
    line('timeout', null, { held, done: held });
    throw guardError('busy', `the log is busy: other saves held ${guardDir()} too long, and this one was not saved`);
  }
  guardHeld = Object.assign(h, { io, lines: 0, first: null, last: null, failed: false });
  const was = dieThrows;
  setDieThrows(true);
  let lost = false;
  try { return run(); } catch (e) { lost = !!e?.lost; throw e; } finally {
    setDieThrows(was);
    guardHeld = null;
    freeHold(h);
    line(h.failed || lost ? 'failed' : h.lines ? 'saved' : 'nothing', h, { held, done: performance.now() });
  }
}
// An error that is a refusal in the kit's own words: any other is a full disk, or a mistake in the code.
const isRefusal = (e) => e?.constructor === Error && (e.code === undefined || e.code === 'busy');
// What a save threw, said by the command once the guard is let go; inside a longer hold, and for any error that is
// no refusal, thrown on as it is.
export function sayRefusal(e) {
  if (!guardHeld && isRefusal(e)) die(e.message);
  throw e;
}

// ---- the lock folders of a kit before this one ----
// A kit without the guard locks by a folder, <file>.lock, which this one still makes inside its hold. The mark
// in it names the hold it was made under, so what a killed holder left is taken away by the next one at once
// instead of being waited out. A folder with no mark is an older kit's, and keeps its limits.
export const markLockFolder = (lock, h) => { try { fs.writeFileSync(path.join(lock, 'hold'), JSON.stringify({ v: 1, folder: path.basename(h.dir), n: h.n })); } catch {} };
export function clearLeftFolder(lock, h) {
  let m = null;
  try { m = JSON.parse(fs.readFileSync(path.join(lock, 'hold'), 'utf8')); } catch { return; }
  if (isObj(m) && m.folder === path.basename(h.dir) && Number.isSafeInteger(m.n) && m.n < h.n) fs.rmSync(lock, { recursive: true, force: true });
}
// fn with the lock on one log file held, inside the guard, its folder cleared and marked the same way. Once fn has
// saved, a folder that can't be taken away is no failure: its mark lets the next save clear it.
export function onLogFile(file, fn) {
  const h = guardHeld;
  clearLeftFolder(`${file}.lock`, h);
  let done = false, r;
  try { return withLock(file, () => { markLockFolder(`${file}.lock`, h); r = fn(); done = true; return r; }); } catch (e) { if (done) return r; throw e; }
}

// ---- the outer locks (§3) ----
const OUTER_LOCKS = new Set(['artifact-archive', 'artifact-handoff', 'claims', 'thread-subject', 'news', 'learning', 'stuck-digest']);
const outerHeld = new Map(); // folder -> the hold this process is inside
// The folder under run/log-holds/ of the outer lock kept on file, or null for any other lock.
export function outerFolder(file) {
  if (!runDir) return null;
  const rel = path.relative(runDir, file).split(path.sep).join('/');
  if (OUTER_LOCKS.has(rel) || /^launch-[^/]+$/.test(rel)) return rel;
  const m = /^landings\/([^/]+)\/landed-([^/]+)$/.exec(rel);
  return m ? `landed-${m[1]}-${m[2]}` : null;
}
// The files of outer locks held at once, in the one order they may be taken in: the bytes of their folders' names (§3). A live holder
// is never passed by, so two commands taking two of them the other way round would wait each other out.
const lockName = (file) => Buffer.from(outerFolder(file) ?? path.basename(file));
export const lockOrder = (files) => [...new Set(files)].sort((a, b) => Buffer.compare(lockName(a), lockName(b)));
// Takes the outer lock kept on file: undefined for a lock that isn't one; null when it is held (once) or was
// waited for too long; else { free }, with the older kit's folder cleared of a dead holder's. again: this
// process is inside it already.
export function takeOuter(file, { staleMs, waitMs = 0, once = false }, io = guardMachine) {
  const name = outerFolder(file);
  if (!name) return undefined;
  const dir = path.join(runDir, 'log-holds', name);
  if (outerHeld.has(dir)) return { again: true };
  const h = takeHold(dir, { unseen: Math.min(staleMs / 1000, GUARD_LIMITS.outerUnseen), wait: () => Math.max(waitMs / 1000, GUARD_LIMITS.outerWait), once }, io);
  if (!h) return null;
  try { clearLeftFolder(`${file}.lock`, h); } catch (e) { freeHold(h); throw e; }
  outerHeld.set(dir, h);
  return { mark: () => markLockFolder(`${file}.lock`, h), free: () => { outerHeld.delete(dir); freeHold(h); } };
}

// ---- timings (§9) ----
const guardMs = (v) => Math.max(0, Math.round(v));
// The command's own words, from the kit's table and its help, never as typed; 'kit' for code run with neither.
let guardNamed;
export function commandWords() {
  if (guardNamed) return guardNamed;
  const c = typeof command === 'string' && COMMANDS && Object.hasOwn(COMMANDS, command) && /^[a-z][a-z-]{0,39}$/.test(command) ? command : null;
  if (!c) return 'kit';
  const sub = [...String(HELP ?? '').matchAll(/^ {2}([a-z][a-z-]*) ([a-z][a-z-]{0,39})(?![\w-])/gm)].find((m) => m[1] === c && m[2] === positional[0])?.[2];
  return (guardNamed = sub ? `${c} ${sub}` : c);
}
export const saveId = () => (/^s-[0-9a-f]{16}$/.test(process.env.DEVTEAM_SAVE_ID ?? '') ? process.env.DEVTEAM_SAVE_ID : `s-${crypto.randomBytes(8).toString('hex')}`);
export const timingFile = () => path.join(runDir, 'cache', 'saves.jsonl');
// One timing line: a cache, so one that can't be written never fails a save.
function saveTiming(fields) {
  try {
    const text = `${JSON.stringify({ v: 1, at: new Date().toISOString(), command: commandWords(), ...fields })}\n`;
    if (Buffer.byteLength(text) > GUARD_LIMITS.timingBytes) return;
    const file = timingFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > GUARD_LIMITS.timingFileBytes) fs.renameSync(file, path.join(path.dirname(file), 'saves.old.jsonl'));
    fs.appendFileSync(file, text);
  } catch {}
}

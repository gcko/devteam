// log-engine@1's fake (test/contracts/log-engine.md §10): a small project whose log is saved to by the
// contract's rules, with made-up processes and a made-up clock, so a test decides who runs when; and the
// contract's rules as functions, for the tests of the real engine. Node built-ins only.
//
// Not the engine: one Node process, no waiting in real time, no outer locks, no index. Its files are real
// (run/log/*.jsonl, and the holds of run/log-guard/ as §2 names and fills them), its processes are not.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LIMITS = Object.freeze({
  unseenS: 60, unseenLongS: 180, waitS: 20, waitLongS: 180, keepHolds: 100, rounds: 3, longReadS: 90,
  outerWaitS: 45, outerUnseenS: 60, answerUnseenS: 600, slowHoldMs: 2000, slowReadMs: 45000,
  timingBytes: 1024, timingFileBytes: 2 * 1024 * 1024,
});
// §3's table: an outer lock, by the name a list gives it.
export const OUTER_LOCKS = Object.freeze([
  'answer', 'decision', 'launch', 'landed', 'artifact-archive', 'artifact-handoff', 'claims', 'thread-subject', 'news', 'learning', 'stuck-digest',
]);
// §8: the steps after an answer, in order, and the receipt's codes.
export const STEPS = Object.freeze(['rule', 'acks', 'goal-met', 'thread-resolve', 'tell-asker']);
export const CODES = Object.freeze(['answered', 'busy', 'mismatch', 'refused', 'failed']);
// §9: why a save read by the full replay.
export const REASONS = Object.freeze(['not-plain', 'no-index-yet', 'no-sqlite', 'old-sqlite', 'smoke-failed', 'locked', 'corrupt', 'mismatch', 'checkout-ahead', 'error']);
// §6: a list's kinds, and the tickets that may still be converting a function.
export const LIST_KINDS = Object.freeze(['decides', 'plain', 'passes', 'holds']);
export const CONVERTING = Object.freeze(['kit-1557', 'kit-1560', 'kit-1561', 'kit-2087']);
export const KINDS = Object.freeze(['hold', 'note', 'receipt', 'timing', 'list']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const isSeconds = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isBool = (v) => typeof v === 'boolean';
const isTime = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;
// a command as the kit lists it: one or two plain words, so none of the owner's
const isCommand = (v) => typeof v === 'string' && /^[a-z][a-z-]{0,39}( [a-z][a-z-]{0,39})?$/.test(v);

// Each check pushes `<field>: <why>`; a missing one is "missing", so a removed field always says so.
function need(o, key, ok, why, errs) {
  if (!Object.hasOwn(o, key)) { errs.push(`${key}: missing`); return false; }
  if (!ok(o[key])) { errs.push(`${key}: ${why}`); return false; }
  return true;
}
const only = (o, keys, errs) => { for (const k of Object.keys(o)) if (!keys.includes(k)) errs.push(`${k}: not a field here`); };
const PARTS = {
  guard: ['outcome', 'wait_ms', 'write_ms', 'held_ms', 'lines', 'long'],
  decision: ['path', 'reason', 'read_ms', 'check_ms', 'rounds'],
  action: ['spare', 'start_ms', 'reply_ms'],
};
const SHAPES = {
  // §2
  hold(o, errs) {
    need(o, 'v', (v) => v === 1, 'not 1', errs);
    need(o, 'pid', (v) => Number.isSafeInteger(v) && v > 0, 'not a process id', errs);
    need(o, 'start', (v) => v === null || isText(v), 'not text or null', errs);
    need(o, 'boot', isText, 'not text', errs);
    need(o, 'up', isSeconds, 'not seconds since boot', errs);
    need(o, 'ns', isText, 'not text', errs);
    need(o, 'token', (v) => typeof v === 'string' && /^[0-9a-f]{16,64}$/.test(v), 'not 16 to 64 hex digits', errs);
    need(o, 'at', isTime, 'not a time', errs);
    need(o, 'command', isCommand, "not a command's own words", errs);
    need(o, 'long', isBool, 'not a boolean', errs);
  },
  note(o, errs) {
    need(o, 'v', (v) => v === 1, 'not 1', errs);
    need(o, 'boot', isText, 'not text', errs);
    need(o, 'up', isSeconds, 'not seconds since boot', errs);
  },
  // §8
  receipt(o, errs) {
    const flags = ['ok', 'saved', 'repeated', 'current'].map((k) => need(o, k, isBool, 'not a boolean', errs)).every(Boolean);
    need(o, 'client', (v) => typeof v === 'string' && /^c-[0-9a-f]{16,32}$/.test(v), 'not c- and 16 to 32 hex digits', errs);
    need(o, 'id', (v) => typeof v === 'string' && /^q-/.test(v), "not a question's id", errs);
    const at = need(o, 'at', (v) => v === null || isTime(v), 'not a time or null', errs);
    const missing = need(o, 'missing', (v) => Array.isArray(v) && v.every((s) => STEPS.includes(s)), `not a list of ${STEPS.join(', ')}`, errs);
    const code = need(o, 'code', (v) => v === null || CODES.includes(v), `not null or one of ${CODES.join(', ')}`, errs);
    const stands = need(o, 'stands', (v) => v === null || (isObj(v) && isText(v.answer) && (v.choice === null || isText(v.choice)) && isText(v.by) && isTime(v.at)), 'not null or an answer', errs);
    need(o, 'out', (v) => typeof v === 'string', 'not text', errs);
    if (!flags) return;
    if (o.saved && !o.ok) errs.push('ok: false though it is saved');
    if (code && o.ok !== (o.code === null)) errs.push('code: null exactly when ok');
    if (at && o.saved !== (o.at !== null)) errs.push('at: null exactly when nothing is saved');
    if (o.repeated && !o.saved) errs.push('repeated: though nothing is saved');
    if (o.current && !o.saved) errs.push('current: though nothing is saved');
    if (missing && o.missing.length && !o.saved) errs.push('missing: steps, though nothing is saved');
    if (code && stands && ['answered', 'mismatch'].includes(o.code) !== (o.stands !== null)) errs.push('stands: set exactly when the code is answered or mismatch');
  },
  // §9: strict, so a field that could hold words is refused
  timing(o, errs) {
    need(o, 'v', (v) => v === 1, 'not 1', errs);
    need(o, 'at', isTime, 'not a time', errs);
    need(o, 'save', (v) => typeof v === 'string' && /^s-[0-9a-f]{16}$/.test(v), 'not s- and 16 hex digits', errs);
    need(o, 'command', isCommand, "not a command's own words", errs);
    if (Buffer.byteLength(JSON.stringify(o)) > LIMITS.timingBytes) errs.push(`line: over ${LIMITS.timingBytes} bytes`);
    if (!need(o, 'part', (v) => Object.hasOwn(PARTS, v), `not one of ${Object.keys(PARTS).join(', ')}`, errs)) return;
    only(o, ['v', 'at', 'save', 'part', 'command', ...PARTS[o.part]], errs);
    for (const k of PARTS[o.part].filter((x) => x.endsWith('_ms') || x === 'lines' || x === 'rounds')) need(o, k, isCount, 'not a whole number 0 or more', errs);
    if (o.part === 'guard') {
      need(o, 'outcome', (v) => ['saved', 'nothing', 'timeout', 'failed'].includes(v), 'not saved, nothing, timeout or failed', errs);
      need(o, 'long', isBool, 'not a boolean', errs);
    }
    if (o.part === 'decision') {
      const p = need(o, 'path', (v) => v === 'index' || v === 'full', 'not index or full', errs);
      const r = need(o, 'reason', (v) => v === null || REASONS.includes(v), `not null or one of ${REASONS.join(', ')}`, errs);
      if (p && r && (o.path === 'index') !== (o.reason === null)) errs.push('reason: null exactly when the path is index');
    }
    if (o.part === 'action') need(o, 'spare', isBool, 'not a boolean', errs);
  },
  // §6: one module's list. Whether its functions are there, and save, is the contract test's to read.
  list(o, errs) {
    only(o, ['module', 'functions'], errs);
    need(o, 'module', (v) => typeof v === 'string' && /^[\w/-]+\.mjs$/.test(v), "not a module's path under lib/", errs);
    if (!need(o, 'functions', (v) => isObj(v) && Object.keys(v).length > 0, 'not an object naming at least one function', errs)) return;
    for (const [name, f] of Object.entries(o.functions)) {
      const say = (why) => errs.push(`${name}: ${why}`);
      if (!isObj(f) || !LIST_KINDS.includes(f.kind)) { say(`its kind is not one of ${LIST_KINDS.join(', ')}`); continue; }
      const allowed = ['kind', 'lock', 'own_lock', 'no_line_under_lock', ...(f.kind === 'decides' ? ['reads', 'tickets', 'reason'] : f.kind === 'passes' ? ['why', 'method'] : ['why'])];
      for (const k of Object.keys(f)) if (!allowed.includes(k)) say(`${k} is not a field of one that ${f.kind === 'decides' ? 'decides' : `is ${f.kind}`}`);
      if (f.kind === 'decides' && !isText(f.reads)) say('it decides, and reads does not say on what');
      if (f.kind !== 'decides' && !isText(f.why)) say(`it is ${f.kind}, and why does not say so`);
      if (Object.hasOwn(f, 'tickets') && !(Array.isArray(f.tickets) && f.tickets.length && f.tickets.every((t) => CONVERTING.includes(t)))) say(`tickets is not a list of ${CONVERTING.join(', ')}`);
      if (Object.hasOwn(f, 'method') && !/^[A-Za-z_$][\w$]*$/.test(f.method)) say('method is not a name');
      if (Object.hasOwn(f, 'reason') && !isText(f.reason)) say('reason is empty');
      if (Object.hasOwn(f, 'lock') && !OUTER_LOCKS.includes(f.lock)) say(`lock ${JSON.stringify(f.lock)} is not one of §3's`);
      if (Object.hasOwn(f, 'own_lock') && !isText(f.own_lock)) say('own_lock is empty');
      if (Object.hasOwn(f, 'no_line_under_lock') && !isText(f.no_line_under_lock)) say('no_line_under_lock is empty');
    }
  },
};
// Every way a value breaks its kind's shape, each `<field>: <why>`; none for a good one.
export function shapeErrors(kind, value) {
  if (!Object.hasOwn(SHAPES, kind)) throw new Error(`log-engine@1 has no kind ${kind}`);
  if (!isObj(value)) return [`${kind}: not an object`];
  const errs = [];
  SHAPES[kind](value, errs);
  return errs;
}

// §2, Gone. hold: the hold as read, or null for one that can't be read (then note is what its .seen holds:
// null for an empty or unreadable one). me: who asks, { boot, up, ns }. processOf(pid): what me sees of that
// process: null when there is none, else { state, start } (start null when it can't be read).
export function gone(hold, { me, processOf, note = null, unseenS = null } = {}) {
  const past = (from, limit) => { const age = me.up - from; return age < 0 || age >= limit; };
  if (!hold) return !note || note.boot !== me.boot || past(note.up, unseenS ?? LIMITS.unseenS);
  if (hold.boot !== me.boot) return true;
  if (hold.ns === me.ns) {
    const p = processOf(hold.pid);
    if (!p || p.state === 'Z') return true;
    if (hold.start !== null && p.start !== null) return p.start !== hold.start;
  }
  return past(hold.up, unseenS ?? (hold.long ? LIMITS.unseenLongS : LIMITS.unseenS));
}
// §4: whether a line is the goal's own line on that question. A reading's refs don't make it one.
export const watchesGoalMet = (line, qid) => line?.type === 'goal' && line.decision?.question === qid;

// The project's first lines, valid by the kit's own checks: a goal, an open question with a default, its
// thread, and an owner's turn there.
export const SEED = Object.freeze({
  'supervisor-2026-12.jsonl': [
    { v: 1, id: 'g-20261201-090000000-supervisor', type: 'goal', op: 'new', at: '2026-12-01T09:00:00.000Z', by: 'supervisor', status: 'draft', title: 'A shop page that loads fast' },
    { v: 1, id: 'q-20261201-100000000-supervisor', type: 'question', op: 'new', at: '2026-12-01T10:00:00.000Z', by: 'supervisor', kind: 'owner-decision', class: 'scope-cut', question: 'Leave the reviews tab out of the first release?', context: 'It adds a week.', options: ['Yes', 'No'], recommendation: 'Yes', default: 'Yes', deadline: '2026-12-02T10:00:00.000Z', blocks: [] },
    { v: 1, id: 't-20261201-110000000-supervisor', type: 'thread', op: 'new', at: '2026-12-01T11:00:00.000Z', by: 'supervisor', title: 'The reviews tab', subject: { kind: 'item', ref: 'question:q-20261201-100000000-supervisor' } },
  ],
  'owner-2026-12.jsonl': [
    { v: 1, id: 'u-20261201-120000000-owner', type: 'turn', op: 'new', at: '2026-12-01T12:00:00.000Z', by: 'owner', channel: 'dashboard', thread: 't-20261201-110000000-supervisor', text: 'How long would it take later?' },
  ],
});
export const QUESTION = 'q-20261201-100000000-supervisor';

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

export function makeLogEngineFake({ dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-engine-fake-')), seed = SEED } = {}) {
  const logDir = path.join(dir, 'run', 'log'), guardDir = path.join(dir, 'run', 'log-guard');
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(guardDir, { recursive: true });
  for (const [f, lines] of Object.entries(seed)) fs.writeFileSync(path.join(logDir, f), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));

  const now = { up: 1000, wall: Date.parse('2026-12-01T13:00:00.000Z'), boot: 'boot-1' };
  const processes = new Map(); // pid -> { state, start, ns }, as the machine has them
  const actors = [];
  const counts = { folds: 0, foldsUnderGuard: 0, mostInside: 0 };
  let outsideMark = 'main-1', nextPid = 100, starts = 0;

  // ---- the log ----
  const files = () => fs.readdirSync(logDir).filter((f) => f.endsWith('.jsonl')).sort();
  const linesOf = (f) => (readText(path.join(logDir, f)) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const lines = () => files().flatMap(linesOf);
  const lengths = () => new Map(files().map((f) => [f, linesOf(f).length]));
  const addedSince = (was) => files().flatMap((f) => linesOf(f).slice(was.get(f) ?? 0));
  // one full replay, counted: every line of an id laid over the first
  const fold = () => {
    counts.folds++;
    if (actors.some((a) => a.inside)) counts.foldsUnderGuard++;
    const out = new Map();
    for (const l of lines().sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) out.set(l.id, { ...(out.get(l.id) ?? {}), ...l });
    return out;
  };
  const append = (fields, by) => {
    const at = new Date(now.wall).toISOString();
    const line = { v: 1, op: 'set', at, by, ...(by === 'owner' ? { channel: 'cli' } : {}), ...fields };
    fs.appendFileSync(path.join(logDir, `${by}-2026-12.jsonl`), `${JSON.stringify(line)}\n`);
    return line;
  };

  // ---- the holds (§2) ----
  const at = (name) => path.join(guardDir, name);
  const numbers = () => fs.readdirSync(guardDir).filter((f) => /^[1-9]\d*$/.test(f)).map(Number);
  const highest = () => Math.max(0, ...numbers());
  const holdAt = (n) => { const h = parsed(readText(at(String(n))) ?? ''); return isObj(h) && !shapeErrors('hold', h).length ? h : null; };
  const isFree = (n) => fs.existsSync(at(`${n}.free`));
  const seenBy = (p) => ({ me: { boot: now.boot, up: now.up, ns: p.ns }, processOf: (pid) => { const x = processes.get(pid); return x && x.ns === p.ns ? { state: x.state, start: x.unreadable ? null : x.start } : null; } });
  // Whether the hold n is out of the way for p: freed, or its holder gone. The first to see one it can't
  // read leaves the note its age runs from; a note there is never rewritten.
  const outOfTheWay = (n, p) => {
    if (n === 0 || isFree(n)) return true;
    const hold = holdAt(n);
    if (hold) return gone(hold, seenBy(p));
    try { fs.writeFileSync(at(`${n}.seen`), JSON.stringify({ v: 1, boot: now.boot, up: now.up }), { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const note = parsed(readText(at(`${n}.seen`)) ?? '');
    return gone(null, { ...seenBy(p), note: isObj(note) && !shapeErrors('note', note).length ? note : null });
  };
  // Linked whole into place: false when the number is taken.
  const link = (n, hold) => {
    const tmp = at(`tmp-${hold.token}`);
    fs.writeFileSync(tmp, JSON.stringify(hold));
    try { fs.linkSync(tmp, at(String(n))); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } finally { fs.rmSync(tmp, { force: true }); }
  };
  const clearOld = (n) => { for (const f of fs.readdirSync(guardDir)) { const m = /^([1-9]\d*)(\.free|\.seen)?$/.exec(f); if (m && Number(m[1]) <= n - LIMITS.keepHolds) fs.rmSync(at(f), { force: true }); } };
  const noteInside = () => { counts.mostInside = Math.max(counts.mostInside, actors.filter((a) => a.inside).length); };

  // ---- the actors ----
  function* saving(a, { fields, decide, by, keepWaiting }) {
    yield 'ready';
    let round = 0, decided;
    for (;;) {
      round++;
      // §4: three rounds outside the guard, then one that reads under a long hold
      const rest = a.wrote.length > 0; // §2: its deciding line is on disk, and the others follow from it
      const long = !!decide && !rest && round === LIMITS.rounds + 1;
      // §4, step 6: one that has acted, past its fourth round, writes what it did without another read
      const unchecked = !!decide && round > LIMITS.rounds + 1;
      let was, before, state;
      const mark = () => { was = lengths(); before = decide.outside(); };
      const readAll = () => { state = decide.read().state; a.reads++; decided = decide.check(state); };
      if (decide && !long && !unchecked && !rest) {
        mark();
        yield 'marked';
        try { readAll(); } catch (e) { a.why = e.message; return 'refused'; }
        yield 'read';
      }
      let n;
      const from = now.up;
      for (;;) {
        const top = highest();
        const clear = outOfTheWay(top, a);
        yield 'looked';
        if (!clear) {
          const limit = holdAt(top)?.long ? LIMITS.waitLongS : LIMITS.waitS;
          if (!keepWaiting && now.up - from >= limit) { a.why = 'waited too long: nothing was saved'; return 'gave-up'; }
          continue;
        }
        n = top + 1;
        const hold = { v: 1, pid: a.pid, start: a.unreadable ? null : a.start, boot: now.boot, up: now.up, ns: a.ns, token: crypto.randomBytes(8).toString('hex'), at: new Date(now.wall).toISOString(), command: decide ? 'answer' : 'observe', long };
        if (!link(n, hold)) continue;
        a.hold = { n, up: hold.up, long };
        yield 'linked';
        if (highest() === n) break;
        fs.rmSync(at(String(n)), { force: true });
        a.hold = null;
      }
      a.inside = true;
      noteInside();
      clearOld(n);
      yield 'held';
      const free = () => { a.inside = false; fs.writeFileSync(at(`${n}.free`), ''); };
      if (long) {
        mark();
        yield 'marked';
        a.readUnderGuard = true;
        try { readAll(); } catch (e) { a.why = e.message; free(); return 'refused'; }
        yield 'read';
        const failed = now.up - a.hold.up >= LIMITS.longReadS ? 'the log is too large to save this way' : decide.outside() !== before ? 'main or the settings changed while it was read' : null;
        if (failed) {
          free();
          if (keepWaiting) { yield 'freed'; continue; }
          a.why = `${failed}: nothing was saved`;
          return 'gave-up';
        }
      } else if (decide && !unchecked && !rest && (decide.outside() !== before || addedSince(was).some((l) => decide.watch(l, state)))) {
        free();
        yield 'freed';
        continue;
      }
      if (!rest) try { a.missing = decide ? [...decide.lines(decided, now.wall, unchecked)] : [fields]; } catch (e) { a.why = e.message; free(); return 'refused'; }
      let lost = false;
      while (a.missing.length) {
        // right before each write: still the highest, and within half the limit
        const half = (long ? LIMITS.unseenLongS : LIMITS.unseenS) / 2;
        if (highest() !== n || now.up - a.hold.up > half || now.up < a.hold.up) { lost = true; break; }
        yield 'checked';
        a.wrote.push(append(a.missing.shift(), by));
        yield 'wrote';
      }
      free();
      if (!lost) return 'freed';
      if (!keepWaiting) {
        a.why = `the hold was lost: ${a.wrote.length ? 'saved, with lines missing' : 'nothing was saved'}`;
        return a.wrote.length ? 'cut-short' : 'gave-up';
      }
      yield 'freed';
    }
  }
  function actor({ fields = { id: QUESTION, type: 'question', status: 'withdrawn' }, decide = null, by = 'supervisor', ns = 'main', keepWaiting = false, unreadable = false, pid = nextPid++ } = {}) {
    const parts = decide && { outside: () => outsideMark, read: () => ({ state: fold(), path: 'full', reason: 'no-index-yet' }), check: (state) => state, watch: () => false, ...decide };
    const a = { pid, ns, unreadable, start: `start-${++starts}`, state: 'R', at: null, done: false, inside: false, hold: null, reads: 0, readUnderGuard: false, wrote: [], missing: null, why: null };
    const live = { state: 'R', start: a.start, ns, unreadable };
    processes.set(pid, live);
    const run = saving(a, { fields, decide: parts, by, keepWaiting });
    const leave = () => { a.done = true; if (processes.get(pid) === live) processes.delete(pid); };
    Object.assign(a, {
      // one step on: the name of the step it is now at, where it stays until stepped again
      step() {
        if (a.done) throw new Error(`actor ${pid} has ended (${a.at})`);
        const r = run.next();
        a.at = r.value;
        if (r.done) leave();
        return a.at;
      },
      // on to the step named; fails when it ends, or takes 1,000 steps, without reaching it
      runTo(step) { for (let i = 0; i < 1000; i++) if (a.step() === step) return a; else if (a.done) break; throw new Error(`actor ${pid} is at ${a.at}, and never reached ${step}`); },
      // to its end, or to its limit of steps (it is waiting): the step it is at
      run(most = 1000) { for (let i = 0; i < most && !a.done; i++) a.step(); return a.at; },
      // ended where it is, writing nothing more; collected: false leaves it exited and not yet collected
      kill({ collected = true } = {}) { a.done = true; a.inside = false; a.at = 'killed'; live.state = 'Z'; if (collected && processes.get(pid) === live) processes.delete(pid); return a; },
    });
    a.step();
    actors.push(a);
    return a;
  }

  return {
    dir, logDir, guardDir, processes, counts, actor, fold, lines, append, highest, holdAt, isFree,
    clock: {
      get up() { return now.up; }, get boot() { return now.boot; }, get now() { return now.wall; },
      tick(seconds) { now.up += seconds; now.wall += seconds * 1000; },
      wall(ms) { now.wall = ms; },
    },
    // what a decision reads beside the log (§4): its fingerprint, as a new commit on main changes it
    setOutside(mark) { outsideMark = mark; },
    reboot() { for (const a of actors) if (!a.done) a.kill(); processes.clear(); now.boot = `boot-${Number(now.boot.slice(5)) + 1}`; now.up = 5; },
    remove() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

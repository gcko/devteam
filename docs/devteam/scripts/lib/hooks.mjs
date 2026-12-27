/* imports start */
import fs from 'node:fs';
import { spawn } from 'node:child_process';
/* imports end */
// hooks start
// Lifecycle events and hooks (kit-1618; the behaviors-lifecycle-hooks design). lifecycle-events@1: the
// events the kit fires, and which may block. hook@1: a hook's definition, checked by hookProblems.
// hook-run@1: the records a run leaves, built by hookRecord, as ordinary observations (no schema change).
// fireEvent is a stub with two test seams until the runner (kit-1619) replaces its body.
// The events, in the design's order. block: it may refuse what is about to happen (a stop, a review
// request, a merge); inline: it runs before that happens, within HOOK_EVENT_BUDGET_MS (the four that may
// block, and before-ask, which warns at most so a question to the owner is never held back); reserved:
// named, never fired yet (pr-opened waits until the kit can see a ticket's PR open). Every other event
// is queued and run later.
export const HOOK_EVENTS = {
  'session-start': { block: false, inline: false },
  'before-stop': { block: true, inline: true },
  'subagent-stop': { block: true, inline: true },
  'before-review-request': { block: true, inline: true },
  'spec-ready': { block: false, inline: false },
  'plan-ready': { block: false, inline: false },
  'build-done': { block: false, inline: false },
  'before-merge': { block: true, inline: true },
  'after-merge': { block: false, inline: false },
  'goal-proposed': { block: false, inline: false },
  'goal-approved': { block: false, inline: false },
  'goal-judged': { block: false, inline: false },
  'work-start': { block: false, inline: false },
  'observation-recorded': { block: false, inline: false },
  'before-ask': { block: false, inline: true },
  'pr-opened': { block: false, inline: false, reserved: true },
};
// one event's hooks, all together, run within 20 s: a constant, not a setting
export const HOOK_EVENT_BUDGET_MS = 20000;
export const HOOK_TIMEOUT_MS = 10000;
export const HOOK_RETRIES = 2;
export const HOOK_EFFECTS = ['record', 'warn', 'block'];
export const HOOK_ACTIONS = ['check', 'critic', 'inject', 'follow-up'];
export const HOOK_FIELDS = ['name', 'on', 'when', 'do', 'else', 'effect', 'spawn', 'timeout_ms', 'retries', 'source', 'version'];
export const HOOK_WHEN = ['paths', 'kind', 'component', 'role', 'model_tier'];
export const HOOK_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HOOK_NAME_MAX = 64;
export const HOOK_ELSE_MAX = 1000;
// hook-run@1's kinds: a failure's, one line each (domain process), and the daily tally's (telemetry)
export const HOOK_KINDS = ['hook-failed', 'hook-warned', 'hook-blocked', 'hook-error', 'hook-capped', 'hook-tally'];
export const HOOK_TALLY_UNITS = ['fires', 'passes', 'fails', 'errors', 'blocks', 'capped'];
export const hookPlain = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// a value as a problem shows it: JSON where it can be (never throwing: a BigInt or a circular value is shown by String)
export const hookShown = (v) => { let s; try { s = JSON.stringify(v) ?? String(v); } catch { s = typeof v === 'object' ? Object.prototype.toString.call(v) : String(v); } return s.length > 60 ? `${s.slice(0, 59)}…` : s; };
// hook@1: what is wrong with a hook's definition, each problem named in plain words; [] when it is
// good. It never throws. The order: a field the hook doesn't have, then name, on, when, do, effect
// (and block on an event that can't), else, spawn, timeout_ms, retries, source, version.
export function hookProblems(def) {
  if (!hookPlain(def)) return [`a hook is an object, not ${hookShown(def)}`];
  const p = [];
  for (const k of Object.keys(def)) if (!HOOK_FIELDS.includes(k)) p.push(`${hookShown(k)} is not a field of a hook (${HOOK_FIELDS.join(', ')})`);
  const { name, on, when, else: message, effect = 'record', spawn, timeout_ms: timeout, retries, source, version } = def;
  if (name === undefined || name === null) p.push('name is required');
  else if (typeof name !== 'string' || !HOOK_NAME.test(name) || name.length > HOOK_NAME_MAX) p.push(`name ${hookShown(name)} is not a slug (lowercase letters, digits and single dashes, at most ${HOOK_NAME_MAX} characters)`);
  const events = typeof on === 'string' ? [on] : Array.isArray(on) ? on : null;
  if (on === undefined || on === null) p.push('on is required: the event or events the hook runs on');
  else if (!events || !events.length) p.push(`on ${hookShown(on)} is not an event or a list of events`);
  else {
    for (const e of events) if (typeof e !== 'string' || !Object.hasOwn(HOOK_EVENTS, e)) p.push(`on: unknown event ${hookShown(e)}`);
    if (new Set(events).size !== events.length) p.push('on names an event twice');
  }
  if (when !== undefined) {
    if (!hookPlain(when)) p.push(`when ${hookShown(when)} is not an object`);
    else for (const [k, v] of Object.entries(when)) {
      if (!HOOK_WHEN.includes(k)) p.push(`when.${k} is not a condition (${HOOK_WHEN.join(', ')})`);
      else if (k === 'paths' ? !(Array.isArray(v) && v.length && v.every((g) => typeof g === 'string' && g)) : !((typeof v === 'string' && v) || (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string' && x)))) p.push(`when.${k} ${hookShown(v)} is not ${k === 'paths' ? 'a list of globs' : 'a word or a list of words'}`);
    }
  }
  const act = def.do;
  if (act === undefined || act === null) p.push(`do is required: one of ${HOOK_ACTIONS.join(', ')}`);
  else if (!hookPlain(act)) p.push(`do ${hookShown(act)} is not an object`);
  else {
    const named = Object.keys(act).filter((k) => HOOK_ACTIONS.includes(k));
    for (const k of Object.keys(act)) if (!HOOK_ACTIONS.includes(k)) p.push(`do.${k} is not an action (${HOOK_ACTIONS.join(', ')})`);
    if (!named.length) p.push(`do has none of ${HOOK_ACTIONS.join(', ')}`);
    else if (named.length > 1) p.push(`do has ${named.join(' and ')}: one action per hook`);
    if (named.includes('check') && !((typeof act.check === 'string' && act.check.trim()) || typeof act.check === 'function')) p.push(`do.check ${hookShown(act.check)} is not a command`);
    // the shapes milestones 2 and 3 fill in: a critic is an object (its rubric and tier), an inject
    // text or an object (a skill), a follow-up an object (the follow-up record's fields)
    if (named.includes('critic') && !hookPlain(act.critic)) p.push(`do.critic ${hookShown(act.critic)} is not an object`);
    if (named.includes('inject') && !((typeof act.inject === 'string' && act.inject.trim()) || hookPlain(act.inject))) p.push(`do.inject ${hookShown(act.inject)} is not text or an object`);
    if (named.includes('follow-up') && !hookPlain(act['follow-up'])) p.push(`do.follow-up ${hookShown(act['follow-up'])} is not an object`);
  }
  if (!HOOK_EFFECTS.includes(effect)) p.push(`effect ${hookShown(effect)} is not record, warn or block`);
  else if (effect === 'block' && events) for (const e of events) if (Object.hasOwn(HOOK_EVENTS, e) && !HOOK_EVENTS[e].block) p.push(`effect block on ${e}, which cannot block (only ${Object.keys(HOOK_EVENTS).filter((x) => HOOK_EVENTS[x].block).join(', ')} can)`);
  if (message !== undefined && (typeof message !== 'string' || !message.trim())) p.push(`else ${hookShown(message)} is not a message`);
  else if (typeof message === 'string' && message.length > HOOK_ELSE_MAX) p.push(`else is over ${HOOK_ELSE_MAX} characters`);
  if (message === undefined && (effect === 'warn' || effect === 'block')) p.push(`effect ${effect} needs an else: the message shown when the hook fails`);
  if (spawn !== undefined && typeof spawn !== 'boolean') p.push(`spawn ${hookShown(spawn)} is not true or false`);
  if (timeout !== undefined && !(Number.isInteger(timeout) && timeout > 0)) p.push(`timeout_ms ${hookShown(timeout)} is not a whole number of milliseconds above 0`);
  else if (timeout > HOOK_EVENT_BUDGET_MS) p.push(`timeout_ms ${timeout} is over ${HOOK_EVENT_BUDGET_MS}, the event's budget`);
  if (retries !== undefined && retries !== null && !(Number.isInteger(retries) && retries >= 0)) p.push(`retries ${hookShown(retries)} is not a whole number 0 or more (or null, uncapped)`);
  if (source !== undefined && !(source === 'project' || (typeof source === 'string' && /^kit:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source)))) p.push(`source ${hookShown(source)} is not project or kit:<pack>`);
  if (version !== undefined && !(Number.isInteger(version) && version >= 1)) p.push(`version ${hookShown(version)} is not a whole number 1 or more`);
  return p;
}
// lifecycle-events@1: fire an event, synchronously, and return what it decided: { blocked: false }, or
// { blocked: true, message } on an event that may block. A stub: it runs no hook. While DEVTEAM_TEST is
// set, DEVTEAM_TEST_HOOK_TRACE (a file) gets one JSON line { event, ctx } per call, and
// DEVTEAM_TEST_HOOK_BLOCK=<event>:<message> blocks that event. Inside a hook (DEVTEAM_HOOK_DEPTH set) it
// does nothing at all. An event the table doesn't name is a bug in the caller: it throws. A block seam
// with no message after the colon blocks nothing.
export function fireEvent(name, ctx = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(HOOK_EVENTS, name)) throw new Error(`fireEvent: unknown event ${hookShown(name)}`);
  if (ctx === null) ctx = {};
  if (!hookPlain(ctx)) throw new Error(`fireEvent ${name}: ctx is an object, not ${hookShown(ctx)}`);
  if (process.env.DEVTEAM_HOOK_DEPTH) return { blocked: false };
  if (process.env.DEVTEAM_TEST) {
    const trace = process.env.DEVTEAM_TEST_HOOK_TRACE;
    if (trace) fs.appendFileSync(trace, `${JSON.stringify({ event: name, ctx })}\n`);
    const m = /^([a-z-]+):([\s\S]+)$/.exec(process.env.DEVTEAM_TEST_HOOK_BLOCK ?? '');
    if (m && m[1] === name) return { blocked: true, message: m[2] };
  }
  return { blocked: false };
}
// hook-run@1: the observation a hook's run leaves, as appendLog takes it (no envelope). A failure
// (hook-failed, -warned, -blocked, -error, -capped) is one line per hook, kind, ref and writer per UTC
// day (hookDuplicate): f is { name, event, ref, ms, detail }. Its source_key,
// hook:<name>:<kind>, is also its signal key, so one hook's failures of one kind recur as one signal
// across refs, writers and days (kit-1618's design-change, ruled d-20261215-150043778-supervisor). A
// tally (hook-tally) is one line per hook, count and day: f is { name, event (the hook's events, joined by commas), day, n, unit }. Its domain
// comes from DOMAIN_OF_KIND. A missing or bad field is the caller's bug: it throws. The writer passes
// the fields through fitObservation, which fits the line to LINE_MAX by bytes.
export function hookRecord(kind, f = {}) {
  const need = (k, ok) => { if (!ok(f[k])) throw new Error(`hookRecord ${kind}: ${k} ${hookShown(f[k])} is missing or bad`); return f[k]; };
  if (!HOOK_KINDS.includes(kind)) throw new Error(`hookRecord: ${hookShown(kind)} is not one of ${HOOK_KINDS.join(', ')}`);
  const word = (v) => typeof v === 'string' && v.length > 0;
  const name = need('name', (v) => word(v) && HOOK_NAME.test(v));
  const event = need('event', (v) => word(v) && v.split(',').every((e) => Object.hasOwn(HOOK_EVENTS, e)));
  // at most HOOK_ELSE_MAX characters, never cutting a surrogate pair; the line's bytes are the writer's
  // to fit (fitObservation), since an escaped character takes more than one
  const cap = (s) => { if (s.length <= HOOK_ELSE_MAX) return s; const c = s.slice(0, HOOK_ELSE_MAX - 1); return `${/[\ud800-\udbff]$/.test(c) ? c.slice(0, -1) : c}…`; };
  const base = { source: 'hook', subject: `hook:${name}`, detector: `hook:${event}` };
  if (kind === 'hook-tally') {
    const day = need('day', (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v));
    const n = need('n', (v) => Number.isInteger(v) && v >= 0), unit = need('unit', (v) => HOOK_TALLY_UNITS.includes(v));
    return { ...base, kind, source_ref: day, refs: [], measure: { value: n, unit }, detail: `${name}: ${n} ${unit} on ${day}`, source_key: `hook:${name}:${kind}:${unit}:${day}` };
  }
  const ref = need('ref', word);
  const ms = need('ms', (v) => Number.isFinite(v) && v >= 0), detail = need('detail', word);
  return { ...base, kind, source_ref: ref, refs: [ref], measure: { value: Math.round(ms), unit: 'ms' }, detail: cap(detail), source_key: `hook:${name}:${kind}` };
}
// The runner's dedupe (hook-run@1): the key a record has for a writer on a UTC day, every part on the
// line it writes (source_key, source_ref, by, the day of at), and so the key of run/hooks/written.json
export const hookDedupeKey = (record, writer, day) => [record.source_key, record.source_ref, writer, day].join('\n');
// Whether a record is already written that day by that writer: lines are the log's observations, raw
// (by, at) or folded (created_by, created_at). A repeat writes no line; the tallies count it.
export function hookDuplicate(record, writer, day, lines) {
  const key = hookDedupeKey(record, writer, day);
  return (lines ?? []).some((o) => !!o && (o.type ?? 'observation') === 'observation' && hookDedupeKey(o, o.by ?? o.created_by, String(o.at ?? o.created_at ?? '').slice(0, 10)) === key);
}
// hooks end
// hook-queue start
// The queue's seam (kit-1618), as stubs until kit-1626 fills them in: the runner hands a queued event to
// hookEnqueue and every outcome to hookTally; hook list reads hookTallies; hook run --due is hookRunDue;
// the dispatcher starts the drain with hookDrainStart after a supervisor command. While DEVTEAM_TEST is
// set, DEVTEAM_TEST_HOOK_TRACE (a file) gets { stub: "enqueue", event } and { stub: "drain" } lines.
export const hookQueueTrace = (o) => { const f = process.env.DEVTEAM_TEST ? process.env.DEVTEAM_TEST_HOOK_TRACE : ''; if (f) fs.appendFileSync(f, `${JSON.stringify(o)}\n`); };
export function hookEnqueue(event, ctx) { hookQueueTrace({ stub: 'enqueue', event }); }
export function hookTally(name, outcome) {}
export function hookTallies(days) { return {}; }
export function hookRunDue() {}
export function hookDrainStart() { hookQueueTrace({ stub: 'drain' }); }
// hook-queue end

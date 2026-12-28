// log-engine@1 (test/contracts/log-engine.md): the document says what the design settled (L1 to L6, its own
// words); every shape takes a good value and refuses each broken one (S1 to S4); every function of the kit's
// that saves a line is in its module's list (W1 to W4); and the fake keeps the guard's rules, whoever runs
// when, on lines the kit itself takes (G1 to G16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIMITS, OUTER_LOCKS, STEPS, CODES, REASONS, LIST_KINDS, CONVERTING, KINDS, SEED, QUESTION, shapeErrors, gone, watchesGoalMet, makeLogEngineFake,
} from './lib/log-engine-fake.mjs';
import { kitProbe } from './lib/kit-code.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.join(here, '..', 'docs', 'devteam', 'scripts', 'lib');
const contract = () => fs.readFileSync(path.join(here, 'contracts', 'log-engine.md'), 'utf8');
const has = (text, needle) => assert.ok(text.includes(needle), `the contract says ${JSON.stringify(needle)}`);
// The text from the `## ` heading that starts with `head` to the next one.
function section(head) {
  const hit = contract().split(/^## /m).filter((p) => p.startsWith(head));
  assert.equal(hit.length, 1, `one ## section starts ${head}`);
  return hit[0];
}
const all = (head, needles) => { const s = section(head); for (const n of needles) has(s, n); };

// ---- the document ----
test('L1: the guard: its holds, who is gone, the wait, and what never runs inside', () => {
  all('2. The guard', [
    'One guard per project covers every write', '`run/log-guard/`', '`{ v, pid, start, boot, up, ns, token, at, command, long }`', 'The link fails if that name exists', 'It is `null` when the holder can\'t read its own', 'written whole and linked into place as a hold is',
    'If `n+1` is not the highest number, remove it and start over', 'A hold ends when `<n>.free` appears', '**A number is never used again**', 'Files 100 or more behind', 'the highest is never cleared',
    'another `boot`: gone', 'state `Z`', 'has another start time: gone', '**not gone, however old the hold is**', `**${LIMITS.unseenS} s** old, or **${LIMITS.unseenLongS} s** for a \`long\` hold`,
    'never by the wall clock', 'An age below zero counts as past the limit', '`<n>.seen`', '**an empty or unreadable note, counts as past the limit**',
    'its number is still the highest and that its hold is no older than half its limit (30 s, or 90 s for a `long` hold)', 'One gap is accepted', 'with its deciding line written, it has saved, and names what is missing', 'it starts again at step 1 of §4, reading the log anew', 'takes the guard again and writes the rest as they stand', 'A lost hold counts as one of §4\'s rounds', 'the hold of its step 6 is taken again as it was',
    `at most **${LIMITS.waitS} s**, or **${LIMITS.waitLongS} s** behind a \`long\` hold`, 'A timeout never becomes a write without the guard', '**Keep waiting** (`keepWaiting: true`) is an option for a command that has already acted',
    'A promise returned from it is an error', 'is counted, not waited for', 'A refusal is thrown', 'No network, `git fetch`, tmux or dashboard build', 'A hold over **2 s** is recorded',
  ]);
});

test('L2: the outer locks: the table is the fake\'s list, their order and their limits', () => {
  const s = section('3. The outer locks');
  assert.deepEqual([...s.matchAll(/^\| `([\w-]+)` \| `/gm)].map((m) => m[1]).sort(), [...OUTER_LOCKS].sort());
  all('3. The outer locks', ['`run/log-holds/`', '`answer` and `decision` first, then the rest, then the guard, then the file lock', 'are taken in the byte order of their folder names', 'and a hold that can\'t be read (by its note, §2), is gone after the lock\'s own limit', `${LIMITS.outerUnseenS} s if that is less; for \`answer\` and \`decision\`, ${LIMITS.answerUnseenS / 60} minutes`, `A waiter waits at least ${LIMITS.outerWaitS} s`, "makes that kit's lock folder too", 'keep `sopsQuestionLock`']);
});

test('L3: saving: one append, a decision made again when the log moved, and what is watched', () => {
  all('4. Saving', [
    '**Every line goes through `appendLog`**', 'syncs the file before it returns', '`fleetUndo`', '`decideAndAppend({ read, watch, outside, check, lines, keepWaiting })`', 'Look at every line added since that note, in every log file,', 'any line on the question, on what it settles, or on the ticket or goal a planner\'s question names, and any new thread on the question',
    'After **three** rounds', 'the fourth takes a `long` hold and does its read under it', `within **${LIMITS.longReadS} s**`, 'A full replay never runs under the guard but in that fourth round',
    'any owner turn anywhere', "**A goal's own line is matched to its question by `decision.question`.**", "The `refs` of a reading that names the question don't make its goal met",
    '**Once the deciding line is on disk the command has saved.**', 'only its lines are written in the hold',
    'returns `{ state, path, reason }`', 'returns `decided`, what `lines` needs', '`lines(decided, now, unchecked)`', 'an empty list when there is nothing left to write', 'It speaks only of its own lines', 'For a retry, the later steps\' own lines too, by what each names (§8)', '**One that has acted** (`keepWaiting`) isn\'t stopped by step 5', 'nothing that would replace what someone else saved: no `answer`, no status', 'a decision that rests on a deadline compares it here', 'It returns `{ written, missing, path, reason, rounds }`', 'It also returns `why`: what stopped the first missing line, as a file error\'s code (`ENOSPC`), else the error\'s words, or that the hold was lost', 'It is for the message that names the step, and no code reads it', 'It is null when nothing is missing', 'whose `code` is `busy`', '`outside()` must be the same after it as before it, or nothing is written',
  ]);
});

test('L4: one answer, one use: a wait and never a new refusal, two locks in order, the check before acting', () => {
  all('5. One owner answer, one use', [
    'one given `--approved`, and one given a decision that carries an approval', 'A command that only reads (`check-pr --approved`, `merge --dry-run`) takes none',
    '**Given both an answer and a decision resting on another**, it takes the two locks in the byte order of their folder names', '**It reads the log again once it holds them.**',
    '**The lock only makes a command wait. It decides nothing.**', "keep today's result", 'only waiting for another command that uses the same answer, and can be run again',
    '**Right before it acts outside the log**', 'is still the highest in its folder', `A waiter gives up after ${LIMITS.outerWaitS} s with nothing done`, 'they may add a warning to the line and never drop it', 'It takes the guard with "keep waiting", and its line is always written', '`merge --landed`',
    'until its promise settles', 'it is released when the command refuses and exits', 'records `secrets_posted` with a warning and no `answer`',
    '**`remediate` is an exception to `decideAndAppend`**, because it runs a production script between its check and its line',
  ]);
});

test('L5: the index and its fallback; the operation ID, its search and what a retry finishes', () => {
  all('7. The index', ['`run/cache/engine/<generation>/index.db`', 'mode 0700, its files 0600, never committed', "running the kit's own `fold`", '3.51.3', "**It is checked against the log's bytes before a decision rests on it.**", '**The fallback.**', 'the full replay, outside the guard, with the same result, and records why', 'It can approve, answer or refuse nothing']);
  all('8. The operation ID', [
    '`c-` and 16 to 32 hex digits', 'the first 16 hex digits of the sha256', 'only the last line carries them', "whose writer may write that answer or default", 'made at the press, and kept for every retry', '`--client`',
    "derived from the turn's id", 'derived from the question, its version and its deadline', 'the same words said twice count twice', 'the first save is found, and the answer is not written again', 'is the first thing `check` does', 'and the later steps\' own lines', '`lines` returns only the missing ones, or an empty list when none is', 'with another `client_hash`: refused',
    '**only while that answer still stands**', "a goal's own line by `decision.question`", 'even if it was undone since', '**`saved: false` is said only after looking.**',
  ]);
  has(section('8. The operation ID'), `${STEPS.slice(0, -1).map((s) => `\`${s}\``).join(', ')} and \`${STEPS.at(-1)}\``);
  for (const c of CODES) has(section('8. The operation ID'), `\`${c}\``);
});

test('L6: the timing record: its fields, who writes each part, and never words', () => {
  const s = section('9. Timings');
  all('9. Timings', ['`run/cache/saves.jsonl`', 'at most 1 KB', '**It holds a save\'s steps, its path and the reason for that path, and never words**', 'can\'t be written never fails a save', `A \`held_ms\` over ${LIMITS.slowHoldMs}, and a \`read_ms\` over ${LIMITS.slowReadMs}`, `at most ${LIMITS.timingBytes / 1024} KB each`, `over ${LIMITS.timingFileBytes / 1024 / 1024} MB`, 'A writer writes no field that isn\'t in the table below; a reader ignores one it doesn\'t know (§1)', 'a reader adds up those with one `save`', 'never from what was typed', '`nothing`, it was held and let go with nothing to write', '`timeout`, it was never held', '| `part` | Fields | Written by |', '`DEVTEAM_SAVE_ID`']);
  for (const [part, by] of [['guard', '`lib/engine/guard.mjs`'], ['decision', '`lib/engine/guard.mjs`, from `decideAndAppend`'], ['action', 'the dashboard server']]) {
    const row = s.split('\n').find((l) => l.startsWith(`| \`${part}\` |`));
    assert.ok(row, `a row for ${part}`);
    has(row, by);
    for (const k of Object.keys(TIMINGS[part]).filter((x) => !['v', 'at', 'save', 'part', 'command'].includes(x))) has(row, `\`${k}\``);
  }
  for (const r of REASONS) has(s, `\`${r}\``);
});

// ---- the shapes ----
const AT = '2026-12-01T13:00:00.000Z';
const HOLD = { v: 1, pid: 41, start: '900', boot: 'b', up: 12.5, ns: 'n', token: 'ab'.repeat(8), at: AT, command: 'goal set', long: false };
const RECEIPT = { ok: true, saved: true, client: `c-${'0f'.repeat(8)}`, id: QUESTION, at: AT, repeated: false, current: true, missing: [], code: null, stands: null, out: 'answered' };
const line = (part, more) => ({ v: 1, at: AT, save: `s-${'0f'.repeat(8)}`, part, command: 'answer', ...more });
const TIMINGS = {
  guard: line('guard', { outcome: 'saved', wait_ms: 3, write_ms: 9, held_ms: 14, lines: 2, long: false }),
  decision: line('decision', { path: 'full', reason: 'no-sqlite', read_ms: 12000, check_ms: 4, rounds: 1 }),
  action: line('action', { spare: false, start_ms: 30, reply_ms: 220 }),
};
const good = (kind, v) => assert.deepEqual(shapeErrors(kind, v), [], `a good ${kind}`);
// every field taken away is named; every broken copy is refused, by a message that starts with its field
function refuses(kind, value, broken) {
  good(kind, value);
  for (const k of Object.keys(value)) { const { [k]: gone1, ...rest } = value; assert.ok(shapeErrors(kind, rest).includes(`${k}: missing`), `${kind} without ${k}`); }
  for (const [k, more] of broken) assert.ok(shapeErrors(kind, { ...value, ...more }).some((e) => e.startsWith(`${k}:`)), `${kind} with ${JSON.stringify(more)} is refused at ${k}`);
  for (const v of [null, [], 'x']) assert.equal(shapeErrors(kind, v).length, 1);
}

test('S1: a hold and a note', () => {
  refuses('hold', HOLD, [['v', { v: 2 }], ['pid', { pid: 0 }], ['start', { start: 900 }], ['up', { up: -1 }], ['token', { token: 'xyz' }], ['at', { at: 'today' }], ['command', { command: 'answer Yes, ship it' }], ['long', { long: 'no' }]]);
  good('hold', { ...HOLD, start: null, later: 'a field a later version adds' });
  refuses('note', { v: 1, boot: 'b', up: 0 }, [['up', { up: null }], ['boot', { boot: '' }]]);
});

test('S2: a receipt: what its fields say together', () => {
  refuses('receipt', RECEIPT, [
    ['client', { client: 'c-12' }], ['id', { id: 'g-1' }], ['missing', { missing: ['lunch'] }], ['code', { code: 'odd', ok: false }], ['ok', { ok: false, code: 'failed' }], ['code', { code: 'busy' }],
    ['at', { at: null }], ['stands', { stands: { answer: 'Yes', choice: null, by: 'owner', at: AT } }],
  ]);
  const no = { ...RECEIPT, ok: false, saved: false, at: null, current: false, code: 'busy' };
  good('receipt', no);
  for (const code of ['answered', 'mismatch']) good('receipt', { ...no, code, stands: { answer: 'Yes', choice: 'Yes', by: 'owner', at: AT } });
  good('receipt', { ...RECEIPT, repeated: true, current: false, missing: ['thread-resolve'] });
  for (const [k, more] of [['stands', { code: 'answered' }], ['stands', { code: 'mismatch' }], ['repeated', { repeated: true }], ['current', { current: true }], ['missing', { missing: ['rule'] }]]) assert.ok(shapeErrors('receipt', { ...no, ...more }).some((e) => e.startsWith(`${k}:`)), `not saved, with ${JSON.stringify(more)}`);
});

test('S3: a timing line holds its own fields and no words', () => {
  refuses('timing', TIMINGS.guard, [['outcome', { outcome: 'Yes' }], ['wait_ms', { wait_ms: 1.5 }], ['save', { save: 's-1' }], ['part', { part: 'lunch' }], ['command', { command: 'Ship the shop' }]]);
  refuses('timing', TIMINGS.decision, [['path', { path: '/home/x' }], ['reason', { reason: 'the file was locked' }], ['reason', { path: 'index' }], ['reason', { reason: null }]]);
  refuses('timing', TIMINGS.action, [['spare', { spare: 1 }], ['reply_ms', { reply_ms: -1 }]]);
  good('timing', { ...TIMINGS.decision, path: 'index', reason: null });
  for (const v of Object.values(TIMINGS)) assert.deepEqual(shapeErrors('timing', { ...v, answer: 'Yes' }), ['answer: not a field here']);
});

test('S4: a kind it has not is refused by name', () => {
  assert.deepEqual([...KINDS], ['hold', 'note', 'receipt', 'timing', 'list']);
  assert.throws(() => shapeErrors('lunch', {}), /no kind lunch/);
});

// ---- the lists of what saves ----
const LISTS = path.join(here, 'fixtures', 'log-writers');

// A script's code alone, line for line: what is in a comment, a string, a regex or a template's text is blanked,
// and the code in a template's ${} kept. It throws on what it can't follow, so a function is never missed quietly.
function codeOnly(src) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  const BEFORE_REGEX = /^(return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield|instanceof)$/;
  const lost = (what) => { throw new Error(`${what} at line ${src.slice(0, i).split('\n').length}`); };
  const braces = [], parens = [];
  let out = '', i = 0, last = '', word = '', afterHead = false;
  const template = () => {
    for (;;) {
      if (i >= src.length) lost('a template that never ends');
      if (src[i] === '\\') { out += blank(src.slice(i, i + 2)); i += 2; } else if (src[i] === '`') { out += '`'; i++; last = '`'; word = ''; return; } else if (src.startsWith('${', i)) { out += '${'; i += 2; braces.push('${'); last = '{'; word = ''; return; } else out += blank(src[i++]);
    }
  };
  while (i < src.length) {
    const c = src[i];
    if (src.startsWith('//', i)) { const end = src.indexOf('\n', i); const j = end < 0 ? src.length : end; out += blank(src.slice(i, j)); i = j; continue; }
    if (src.startsWith('/*', i)) { const end = src.indexOf('*/', i + 2); if (end < 0) lost('a comment that never ends'); out += blank(src.slice(i, end + 2)); i = end + 2; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (; src[j] !== c; j++) { if (src[j] === '\\') j++; if (j >= src.length || (src[j] === '\n' && src[j - 1] !== '\\')) lost('a string that never ends'); }
      out += c + blank(src.slice(i + 1, j)) + c; i = j + 1; last = c; word = '';
      continue;
    }
    if (c === '`') { out += c; i++; template(); continue; }
    if (c === '/' && (word ? BEFORE_REGEX.test(word) : last === ')' ? afterHead : !(last && ']}\'"`/'.includes(last)))) {
      let j = i + 1;
      for (let set = false; set || src[j] !== '/'; j++) { if (j >= src.length || src[j] === '\n') lost('a regex that never ends'); if (src[j] === '\\') j++; else if (src[j] === '[') set = true; else if (src[j] === ']') set = false; }
      out += `/${blank(src.slice(i + 1, j))}/`; i = j + 1; last = '/'; word = '';
      while (/[a-z]/.test(src[i] ?? '')) { out += ' '; i++; }
      continue;
    }
    if (/[\w$]/.test(c)) { const w = /^[\w$]+/.exec(src.slice(i, i + 200))[0]; word = last === '.' ? 'x' : w; out += w; i += w.length; last = 'w'; continue; }
    if (/\s/.test(c)) { out += c; i++; continue; }
    if (c === '(') parens.push(/^(if|while|for|with)$/.test(word));
    if (c === ')') { if (!parens.length) lost('a ) too many'); afterHead = parens.pop(); }
    if (c === '{') braces.push('{');
    if (c === '}') { const open = braces.pop(); if (!open) lost('a } too many'); if (open === '${') { out += c; i++; template(); continue; } }
    out += c; last = c; word = ''; i++;
  }
  if (braces.length || parens.length) lost('an open bracket left');
  return out;
}
const DECL = /^(?:export\s+(?:default\s+)?)?(?:(?:async\s+)?function(?:\s*\*\s*|\s+)([\w$]+)|(?:class|const|let|var)\s+([\w$]+)|([\w$]+)\s*=(?![=>]))/;
// A module's top-level declarations, and names given their value there: name -> its code, without the module's imports.
function declarations(src) {
  const out = new Map([['(top)', '']]);
  let name = '(top)';
  for (const l of codeOnly(src).replace(/^import\b[^;]*;/gm, (s) => s.replace(/[^\n]/g, ' ')).split('\n')) {
    const m = DECL.exec(l);
    // code at the margin that starts no declaration read here (`const { a } = …`, a bare statement) is no part of the one above
    if (!m && /^[\w$([{+!-]/.test(l)) name = '(top)';
    if (m) { name = m[1] ?? m[2] ?? m[3]; if (!out.has(name)) out.set(name, ''); }
    out.set(name, `${out.get(name)}${l}\n`);
  }
  return out;
}
const names = (code, id) => new RegExp(`(?<![\\w$])${id.replaceAll('$', '\\$')}(?![\\w$])`).test(code);
const walk = (dir, under = '') => fs.readdirSync(path.join(dir, under), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(dir, path.posix.join(under, e.name)) : e.name.endsWith('.mjs') ? [path.posix.join(under, e.name)] : []));
const fileFor = (module) => `${module.replace(/\.mjs$/, '').replaceAll('/', '-')}.json`;

// The names a text uses that aren't a property's, and those it declares itself.
const used = (text) => new Set(text.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []);
const local = (text) => { const t = text.replace(DECL, '').replace(/\b(?:const|let|var)\s+\{[^}]*\}\s*=\s*await\s+import\b/g, ''); return new Set([...[...t.matchAll(/\b(?:const|let|var|function)\s+([\w$]+)/g)].map((m) => m[1]), ...[...t.matchAll(/\b(?:const|let|var)\s+([{[][^=]*)=/g)].flatMap((m) => m[1].match(/[A-Za-z_$][\w$]*/g) ?? [])]); };
// ... and the parameters of the functions written in it.
const handedIn = (text) => [...text.matchAll(/(?:\(([^()]*)\)|([\w$]+))\s*=>/g)].flatMap((m) => (m[1] ?? m[2]).match(/[A-Za-z_$][\w$]*/g) ?? []);
// What a function run by die on its way out saves (a message held for a closed pane) is no part of what called it.
const WAY_OUT = new Set(['die', 'deliverNudges', 'flushHeld']);
// The kit's locks that run a function (§3), and which of their arguments that is.
const LOCKS = new Map([['withLock', 1], ['tryLock', 1], ['typeLock.run', 1], ['typeLockAsync', 1], ['outsideLock', 0], ['sopsQuestionLock', 1], ['hubLock', 1], ['browserStartLock', 1]]);
// Every function that takes a lock and reaches a save in it, by any number of calls: '<module> <function>' ->
// { via, unsure }. unsure: what runs in the lock is handed over by a local name, so all of the function counts.
function locksThatSave(code) {
  const all = new Map(); // name -> the top-level names it uses, over every module that declares it
  for (const decls of code.values()) for (const [fn, text] of decls) { const own = local(text); const to = all.get(fn) ?? all.set(fn, new Set()).get(fn); for (const n of used(text)) if (n !== fn && !own.has(n)) to.add(n); }
  const from = new Map();
  for (const [fn, to] of all) for (const n of to) (from.get(n) ?? from.set(n, []).get(n)).push(fn);
  const next = new Map([['appendLog', null], ['decideAndAppend', 'appendLog']]);
  for (const queue = [...next.keys()]; queue.length;) { const n = queue.shift(); for (const fn of from.get(n) ?? []) if (!next.has(fn) && !WAY_OUT.has(fn)) { next.set(fn, n); queue.push(fn); } }
  const chain = (n) => { const out = []; for (let x = n; x; x = next.get(x)) out.push(x); return out.join(' > '); };
  // each call of a lock in a text: its arguments, and the one that runs in the lock. locks: name -> which that is
  const taken = (text) => [...text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*(?:\.run)?)\(/g)].filter((m) => locks.has(m[1])).map((m) => {
    const args = [''];
    for (let i = m.index + m[0].length, depth = 1; ; i++) {
      if ('([{'.includes(text[i])) depth++;
      if (')]}'.includes(text[i]) && --depth === 0) break;
      if (text[i] === ',' && depth === 1) args.push(''); else args[args.length - 1] += text[i];
    }
    return (args[locks.get(m[1])] ?? '').trim();
  });
  const paramText = (text) => /^[^(]*\(([^)]*)\)/.exec(text)?.[1] ?? '';
  // by place, one that is taken apart (`{ a, b }`) a blank: it isn't handed on whole
  const params = (text) => { let t = paramText(text); for (let was; was !== t;) { was = t; t = t.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, ''); } return t.split(',').map((p) => /[A-Za-z_$][\w$]*/.exec(p)?.[0] ?? ''); };
  // a function that runs one of its own parameters in a lock is a lock itself
  const locks = new Map(LOCKS);
  for (let grew = true; grew;) {
    grew = false;
    for (const decls of code.values()) for (const [fn, text] of decls) if (!locks.has(fn)) {
      const ps = params(text);
      const at = taken(text).map((run) => ps.findIndex((p) => p && (run === p || new RegExp(`(?<![\\w$.])${p.replaceAll('$', '\\$')}\\s*\\(`).test(run)))).find((i) => i >= 0);
      if (at !== undefined) { locks.set(fn, at); grew = true; }
    }
  }
  const out = new Map();
  for (const [module, decls] of code) for (const [fn, text] of decls) {
    if (locks.has(fn)) continue;
    const own = new Set([...local(text), ...used(paramText(text)), ...handedIn(text)]);
    for (const args of taken(text)) {
      const calls = [...args.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]).filter((n) => own.has(n));
      const handed = /=>|\bfunction\b/.test(args) ? [] : [...used(args)].filter((n) => own.has(n));
      const unsure = calls.length + handed.length > 0;
      const via = [...used(unsure ? text : args)].find((n) => n !== fn && !own.has(n) && next.has(n));
      if (via && !(out.has(`${module} ${fn}`) && unsure)) out.set(`${module} ${fn}`, { via: chain(via), unsure });
    }
  }
  return out;
}

// Everything wrong between the kit's modules (path -> source) and the lists (file -> list), each named.
function problems(modules, lists) {
  const bad = [];
  const listOf = new Map(), passes = [];
  for (const [file, list] of Object.entries(lists)) {
    for (const e of shapeErrors('list', list)) bad.push(`${file}: ${e}`);
    if (file !== fileFor(String(list?.module))) bad.push(`${file}: it lists ${list?.module}, whose list is ${fileFor(String(list?.module))}`);
    if (!Object.hasOwn(modules, list?.module)) bad.push(`${file}: the kit has no module ${list?.module}`);
    listOf.set(list?.module, list?.functions ?? {});
    for (const [fn, f] of Object.entries(list?.functions ?? {})) if (f?.kind === 'passes') passes.push({ fn, id: f.method ?? fn });
  }
  const code = new Map(Object.entries(modules).map(([m, src]) => [m, declarations(src)]));
  const under = locksThatSave(code);
  for (const [module, src] of Object.entries(modules)) {
    if (new RegExp(`\\b(appendLog|decideAndAppend|${[...LOCKS.keys()].filter((n) => !n.includes('.')).join('|')}|typeLock)\\s+as\\b`).test(src)) bad.push(`${module}: it gives appendLog, decideAndAppend or a lock another name, so what saves can't be read here`);
    const listed = listOf.get(module) ?? {};
    const decls = code.get(module);
    for (const [fn, text] of decls) {
      if (fn === 'appendLog') continue;
      const by = ['appendLog', 'decideAndAppend', ...passes.filter((p) => p.fn !== fn).map((p) => p.id)].filter((id) => id !== fn && names(text, id));
      const lock = under.get(`${module} ${fn}`) ?? null;
      const f = Object.hasOwn(listed, fn) ? listed[fn] : null;
      if (!f) {
        if (by.length) bad.push(`${module}: ${fn} saves (${by.join(', ')}) and is not in ${fileFor(module)}`);
        else if (lock) bad.push(`${module}: ${fn} holds a lock around a save (${lock.via}) and is not in ${fileFor(module)}`);
        continue;
      }
      if (f.kind === 'holds' ? !lock || by.length : !by.length) { bad.push(`${module}: ${fn} is listed ${f.kind}, and ${by.length ? 'saves by its own hand' : f.kind === 'holds' ? 'holds no lock around a save' : 'saves nothing'}`); continue; }
      const again = names(text, 'decideAndAppend');
      if (f.kind === 'decides' && !again && !f.tickets && !f.reason) bad.push(`${module}: ${fn} decides, with no decideAndAppend in it, no ticket that converts it and no reason`);
      if (f.kind !== 'decides' && again && fn !== 'decideAndAppend') bad.push(`${module}: ${fn} calls decideAndAppend, and is listed ${f.kind}`);
      if (lock && !f.lock && !f.own_lock && !(lock.unsure && f.no_line_under_lock)) bad.push(`${module}: ${fn} holds a lock around a save (${lock.via}), and its list names no lock of §3 and does not say why`);
      if (!lock?.unsure && f.no_line_under_lock) bad.push(`${module}: ${fn} says why no line is saved under its lock, and the code shows it`);
      if (!lock && f.own_lock) bad.push(`${module}: ${fn} holds no lock around a save, and its list says why it needs none of §3's`);
    }
    for (const fn of Object.keys(listed)) if (!decls.has(fn)) bad.push(`${module}: it has no ${fn}, which its list names`);
  }
  return bad;
}
const kit = () => Object.fromEntries(walk(LIB).map((m) => [m, fs.readFileSync(path.join(LIB, m), 'utf8')]));
const lists = () => Object.fromEntries(fs.readdirSync(LISTS).sort().map((f) => [f, JSON.parse(fs.readFileSync(path.join(LISTS, f), 'utf8'))]));

test('W1: every function of the kit that saves is in its module\'s list, and every list is true', () => {
  assert.deepEqual(problems(kit(), lists()), []);
});

test('W2: a name that saves, taken out of any list, is missed by module and name', () => {
  const modules = kit(), whole = lists();
  // one module at a time, so only a name that saves by its own hand: one that holds a lock is W1's and W3's
  let tried = 0;
  for (const [file, list] of Object.entries(whole)) {
    const [fn] = Object.entries(list.functions).find(([, f]) => ['decides', 'plain'].includes(f.kind)) ?? [];
    if (!fn) continue;
    const { [fn]: out, ...functions } = list.functions;
    const said = problems({ [list.module]: modules[list.module] }, Object.fromEntries([...Object.entries(whole).filter(([f]) => f === file || Object.values(whole[f].functions).some((x) => x.kind === 'passes'))].map(([f, l]) => [f, f === file ? { ...l, functions } : l])))
      .filter((p) => p.startsWith(`${list.module}: ${fn} `));
    assert.equal(said.length, 1, `${file} without ${fn}`);
    assert.match(said[0], /saves \(.+\) and is not in /);
    tried++;
  }
  assert.ok(tried > 30, `${tried} lists tried`);
});

test('W3: each way a list can be wrong is said', () => {
  const mod = (body, head = '') => ({ 'a/b.mjs': `${head}import { appendLog } from '../log-sync.mjs';\nexport function f() {\n  ${body}\n}\n` });
  const list = (f, more = {}) => ({ 'a-b.json': { module: 'a/b.mjs', functions: { f, ...more } } });
  const D = { kind: 'decides', reads: 'whether it is open' }, P = { kind: 'plain', why: 'it happened' };
  const said = (m, l) => problems(m, l).join('\n');
  const save = 'appendLog({});';
  assert.equal(said(mod(save), list(P)), '');
  assert.equal(said(mod(save), list({ ...D, reason: 'one at a time' })), '');
  for (const t of CONVERTING) assert.equal(said(mod(save), list({ ...D, tickets: [t] })), '');
  assert.equal(said(mod('decideAndAppend({});'), list(D)), '');
  assert.match(said(mod(save), list(D)), /f decides, with no decideAndAppend in it, no ticket that converts it and no reason/);
  assert.match(said(mod(save), list({ ...D, tickets: ['kit-1'] })), /tickets is not a list of kit-1557/);
  assert.match(said(mod(save), list({ ...D, reason: ' ' })), /reason is empty/);
  assert.match(said(mod('decideAndAppend({});'), list(P)), /calls decideAndAppend, and is listed plain/);
  assert.match(said(mod(save), {}), /f saves \(appendLog\) and is not in a-b\.json/);
  assert.match(said(mod('return 1;'), list(P)), /f is listed plain, and saves nothing/);
  assert.match(said(mod(save), list(P, { g: P })), /it has no g, which its list names/);
  assert.match(said({}, list(P)), /the kit has no module a\/b\.mjs/);
  assert.match(said(mod(save), { 'b.json': list(P)['a-b.json'] }), /whose list is a-b\.json/);
  const locked = `withLock(x, () => { ${save} });`;
  assert.match(said(mod(locked), list(P)), /f holds a lock around a save \(appendLog\), and its list names no lock/);
  assert.equal(said(mod(locked), list({ ...P, lock: 'claims' })), '');
  assert.equal(said(mod(locked), list({ ...P, own_lock: 'it does no harm' })), '');
  assert.match(said(mod(locked), list({ ...P, no_line_under_lock: 'none' })), /names no lock[^]*the code shows it/);
  assert.equal(said(mod(`withLock(x, () => { read(); });\n  ${save}`), list(P)), '');
  assert.match(said(mod(save), list({ ...P, own_lock: 'x' })), /holds no lock around a save/);
  // a lock around a function that saves, two calls away, or by a lock of its own making, or handed over by name
  const far = (body, more = '') => ({ 'a/b.mjs': `function f() {\n  appendLog({});\n}\nfunction mid() {\n  f();\n}\n${more}function g() {\n  ${body}\n}\n` });
  assert.match(said(far('withLock(x, () => mid());'), list(P)), /g holds a lock around a save \(mid > f > appendLog\) and is not in a-b\.json/);
  assert.match(said(far('withLock(x, mid);'), list(P)), /g holds a lock around a save/);
  assert.match(said(far('mine(() => mid());', 'function mine(fn) {\n  return withLock(x, fn);\n}\n'), list(P)), /g holds a lock around a save/);
  assert.equal(said(far('withLock(x, () => mid());'), list(P, { g: { kind: 'holds', why: 'it calls mid', own_lock: 'no harm' } })), '');
  assert.match(said(far('mid();'), list(P, { g: { kind: 'holds', why: 'it calls mid', own_lock: 'no harm' } })), /g is listed holds, and holds no lock/);
  // a wrapper that calls what it is given, another of the kit's locks, a saver imported where it is used
  assert.match(said(far('mine(() => mid());', 'function mine(fn) {\n  return withLock(x, () => fn());\n}\n'), list(P)), /g holds a lock around a save/);
  for (const [lock, at] of LOCKS) assert.match(said(far(`${lock}(${'x, '.repeat(at)}() => mid());`), list(P)), /g holds a lock around a save/, lock);
  const told = /other locks that run a function are (.+?), and a new one joins/.exec(contract())?.[1] ?? '';
  assert.deepEqual([...told.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort(), [...LOCKS.keys()].sort(), 'the locks §3 names are those known here');
  assert.match(said(far("const { mid } = await import('./c.mjs');\n  withLock(x, () => mid());"), list(P)), /g holds a lock around a save/);
  // a name taken out of an object handed in is not a function run in the lock
  assert.equal(said(far('mine({ log: () => mid() });', 'function mine({ port, log }) {\n  return withLock(x, () => { log(); });\n}\n'), list(P)), '');
  const handed = far('const go = () => mid();\n  withLock(x, go);');
  assert.match(said(handed, list(P)), /g holds a lock around a save/);
  assert.equal(said(handed, list(P, { g: { kind: 'holds', why: 'it calls mid', no_line_under_lock: 'go saves nothing' } })), '');
  // code at the margin after a listed function is not that function's
  assert.match(said({ 'a/b.mjs': `${mod(save)['a/b.mjs']}export const { h } = { h: () => appendLog({}) };\n` }, list(P)), /\(top\) saves \(appendLog\) and is not in/);
  assert.match(said(mod(save), list({ ...P, lock: 'lunch' })), /lock "lunch" is not one of §3's/);
  assert.match(said(mod(save, "import { appendLog as put } from '../log-sync.mjs';\n"), list(P)), /another name/);
  // what passes a line on is a save of its caller's
  const two = { 'a/b.mjs': `function f(l) {\n  appendLog(l);\n}\nconst g = () => f({});\n` };
  assert.match(said(two, list({ kind: 'passes', why: "its caller's line" })), /g saves \(f\) and is not in/);
  const method = { 'a/b.mjs': `const f = {
  put(l) { appendLog(l); },
  read() {},
};
const g = () => f.read();
const h = () => f.put({});
` };
  assert.equal(said(method, list({ kind: 'passes', why: "its caller's line", method: 'put' })), 'a/b.mjs: h saves (put) and is not in a-b.json');
  assert.deepEqual([...LIST_KINDS], ['decides', 'plain', 'passes', 'holds']);
});

test('W4: only code counts as a save, and what can\'t be followed is refused', () => {
  const saves = (body) => names(declarations(`function f() {\n  ${body}\n}\n`).get('f'), 'appendLog');
  for (const body of ['// appendLog()', '/* appendLog() */', "'appendLog()'", '`appendLog()`', '/appendLog()/.test(x)', 'if (x) /appendLog()/.test(y)', 'myappendLog()']) assert.equal(saves(body), false, body);
  for (const body of ['appendLog()', '`${appendLog()}`', '`${`${appendLog()}`}`', 'a / 2; appendLog(); b / 2', "x['/'] / 2; appendLog() / 1", 'log.appendLog()', 'list.map(appendLog)', "'//'; appendLog()"]) assert.equal(saves(body), true, body);
  for (const src of ["'open", '`open', '/* open', 'f(', '{', ')']) assert.throws(() => codeOnly(src), /at line 1/, src);
});

// ---- the guard, by the fake ----
const withFake = (fn) => { const F = makeLogEngineFake(); try { return fn(F); } finally { F.remove(); } };
const written = (F) => F.lines().length - Object.values(SEED).flat().length;

test('G1: two breakers of one dead hold: one is ever inside, whichever runs when, and both save', () => {
  // the case by name: both judge the dead hold before either takes the next number
  withFake((F) => {
    F.actor().runTo('held').kill();
    const a = F.actor(), b = F.actor();
    a.runTo('looked'); b.runTo('looked');
    a.runTo('held');
    assert.equal(b.step(), 'looked', 'b found the number taken, and looks again');
    assert.equal(b.inside, false);
    assert.equal(b.run(20), 'looked', 'b waits while a is inside');
    assert.equal(a.run(), 'freed');
    assert.equal(b.run(), 'freed');
    assert.equal(F.counts.mostInside, 1);
    assert.equal(written(F), 2);
  });
  // and every order of the first ten steps
  for (let order = 0; order < 1024; order++) withFake((F) => {
    F.actor().runTo('held').kill();
    const two = [F.actor(), F.actor()];
    for (let i = 0; i < 10; i++) { const x = two[(order >> i) & 1]; if (!x.done) x.step(); }
    for (let i = 0; i < 200 && two.some((x) => !x.done); i++) for (const x of two) if (!x.done) x.step();
    assert.deepEqual(two.map((x) => x.at), ['freed', 'freed'], `order ${order}`);
    assert.equal(F.counts.mostInside, 1, `order ${order}: one inside`);
    assert.equal(written(F), 2, `order ${order}: both saved`);
  });
});

test('G2: killed at any step, it leaves a whole line or none, and the next one saves', () => {
  for (const [step, saved] of [['ready', 0], ['looked', 0], ['linked', 0], ['held', 0], ['checked', 0], ['wrote', 1]]) for (const collected of [true, false]) withFake((F) => {
    const a = F.actor();
    if (step !== 'ready') a.runTo(step);
    a.kill({ collected });
    assert.equal(written(F), saved, `killed at ${step}`);
    assert.equal(F.actor().run(), 'freed', `after one killed at ${step}`);
    assert.equal(written(F), saved + 1);
  });
});

test('G3: a holder that can be seen is waited for however old it is; the waiter stops with nothing saved', () => withFake((F) => {
  const a = F.actor().runTo('held');
  F.clock.tick(100000);
  const b = F.actor().runTo('looked');
  F.clock.tick(LIMITS.waitS - 1);
  assert.equal(b.run(5), 'looked');
  F.clock.tick(1);
  assert.equal(b.run(), 'gave-up');
  const c = F.actor({ keepWaiting: true }).runTo('looked');
  F.clock.tick(LIMITS.waitS * 100);
  assert.equal(c.run(5), 'looked', 'one that has acted keeps waiting');
  assert.equal(a.run(), 'gave-up', 'a, back after so long, writes nothing');
  assert.equal(written(F), 0);
  assert.equal(F.counts.mostInside, 1);
}));

test('G4: a holder that can\'t be seen is gone at its limit, by the time since boot alone', () => {
  for (const [who, limit] of [[{ ns: 'other' }, LIMITS.unseenS], [{ unreadable: true }, LIMITS.unseenS]]) withFake((F) => {
    F.actor(who).runTo('held');
    F.clock.wall(F.clock.now + 86400000);
    F.clock.tick(limit - 1);
    const b = F.actor().runTo('looked');
    assert.equal(b.run(3), 'looked', 'not yet, whatever the wall clock says');
    F.clock.tick(1);
    assert.equal(b.run(), 'freed');
  });
  const me = { boot: 'b', up: 1000, ns: 'n' }, seen = (p) => ({ me, processOf: () => p });
  const hold = { ...HOLD, boot: 'b', ns: 'other', up: 1000 - LIMITS.unseenS };
  assert.equal(gone(hold, seen(null)), true);
  assert.equal(gone({ ...hold, long: true }, seen(null)), false);
  assert.equal(gone({ ...hold, long: true, up: 1000 - LIMITS.unseenLongS }, seen(null)), true);
  assert.equal(gone({ ...hold, up: 400 }, { ...seen(null), unseenS: LIMITS.answerUnseenS }), true, 'an outer lock has a limit of its own');
  assert.equal(gone({ ...hold, up: 401 }, { ...seen(null), unseenS: LIMITS.answerUnseenS }), false);
  for (const [up, past] of [[400, true], [401, false]]) assert.equal(gone(null, { ...seen(null), note: { v: 1, boot: 'b', up }, unseenS: LIMITS.answerUnseenS }), past, 'and so has one with only its note');
  assert.equal(gone({ ...hold, up: 1001 }, seen(null)), true, 'an age below zero');
  assert.equal(gone({ ...hold, up: 1000, boot: 'before' }, seen(null)), true, 'another boot');
  const mine = { ...hold, ns: 'n', up: 0 };
  assert.equal(gone(mine, seen({ state: 'S', start: '900' })), false, 'seen, and as old as the boot');
  assert.equal(gone(mine, seen({ state: 'Z', start: '900' })), true, 'exited');
  assert.equal(gone(mine, seen({ state: 'S', start: '901' })), true, 'its id used again');
  assert.equal(gone({ ...mine, up: 990 }, seen({ state: 'S', start: null })), false, "a start that can't be read is aged");
});

test('G5: a hold that can\'t be read is aged from the first waiter\'s note, and a bad note is past the limit', () => {
  for (const text of ['', '{"v":1,"pid"', '{}']) withFake((F) => {
    fs.writeFileSync(path.join(F.guardDir, '1'), text);
    const b = F.actor().runTo('looked');
    assert.deepEqual(shapeErrors('note', JSON.parse(fs.readFileSync(path.join(F.guardDir, '1.seen'), 'utf8'))), []);
    assert.equal(b.run(3), 'looked');
    F.clock.tick(LIMITS.unseenS);
    assert.equal(F.actor().run(), 'freed', 'a later waiter counts from the same note');
  });
  for (const note of ['', 'x', JSON.stringify({ v: 1, boot: 'boot-0', up: 1000 }), JSON.stringify({ v: 1, boot: 'boot-1', up: 5000 })]) withFake((F) => {
    fs.writeFileSync(path.join(F.guardDir, '1'), '');
    fs.writeFileSync(path.join(F.guardDir, '1.seen'), note);
    assert.equal(F.actor().run(), 'freed', `a note of ${JSON.stringify(note)}`);
  });
});

test('G6: a number is never used again, and old holds are cleared', () => withFake((F) => {
  const slow = F.actor().runTo('looked');
  for (let i = 0; i < LIMITS.keepHolds + 5; i++) F.actor().run();
  const top = F.highest();
  assert.equal(top, LIMITS.keepHolds + 5);
  for (const [behind, there] of [[LIMITS.keepHolds, false], [LIMITS.keepHolds - 1, true], [0, true]]) assert.equal(fs.existsSync(path.join(F.guardDir, String(top - behind))), there, `the hold ${behind} behind the highest`);
  assert.equal(slow.step(), 'linked', 'its number was free to link again');
  assert.equal(slow.step(), 'looked', 'and not the highest, so it was dropped');
  assert.equal(slow.run(), 'freed');
  assert.equal(F.highest(), top + 1);
  assert.equal(F.counts.mostInside, 1);
}));

test('G7: after a restart of the machine every hold is gone', () => withFake((F) => {
  F.actor({ ns: 'other' }).runTo('held');
  F.reboot();
  F.clock.tick(1000); // the new boot's seconds pass the old hold's, so only its boot says it is gone
  assert.equal(F.actor().run(), 'freed');
}));

test('G8: a decision is made again when a watched line or something outside moved; the fourth reads under the guard', () => {
  const open = Date.parse('2026-12-31T00:00:00.000Z');
  const lines = (decided, now) => { if (now > open) throw new Error('too late'); return [{ id: QUESTION, type: 'question', status: 'answered', answer: 'Yes', reason: decided?.words }]; };
  const watch = (l) => l.id === QUESTION;
  // a line it watches lands in each of its rounds, up to the end of the last
  const moving = (F, a) => { for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); } };
  const check = (all) => { if (all.get(QUESTION).status) throw new Error('it is closed'); return { words: 'as asked' }; };
  withFake((F) => { // nothing it watches moved: one read, none under the guard
    const a = F.actor({ decide: { watch, check, lines } }).runTo('read');
    F.actor({ fields: { id: 'g-20261201-090000000-supervisor', type: 'goal', note: 'x' } }).run();
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, F.counts.folds, F.counts.foldsUnderGuard, a.wrote.length], [1, 1, 0, 1]);
    assert.equal(a.wrote[0].reason, 'as asked', 'lines is given what check returned');
  });
  withFake((F) => { // a deadline that passes while it waits: lines sees the clock under the guard
    const a = F.actor({ decide: { watch, check, lines } }).runTo('read');
    F.clock.wall(open + 1);
    assert.equal(a.run(), 'refused');
    assert.deepEqual([a.why, written(F), F.isFree(F.highest())], ['too late', 0, true]);
  });
  for (const step of ['marked', 'read']) withFake((F) => { // what lands during the read, or after it, is seen
    const a = F.actor({ decide: { watch, check, lines } }).runTo(step);
    F.setOutside('main-2');
    assert.equal(a.run(), 'freed');
    assert.equal(a.reads, 2, `main moved at ${step}`);
  });
  for (const [by, where] of [['supervisor', 'the file it read'], ['owner', "another writer's file"], ['worker', 'a file made since']]) withFake((F) => {
    const a = F.actor({ decide: { watch, lines } }).runTo('read');
    F.append({ id: QUESTION, type: 'question', note: 'x' }, by);
    assert.equal(a.run(), 'freed');
    assert.equal(a.reads, 2, `a watched line in ${where}`);
  });
  withFake((F) => { // watch is given what was read
    const a = F.actor({ decide: { watch: (l, state) => l.type === 'goal' && state.has(QUESTION), lines } }).runTo('read');
    F.append({ id: 'g-20261201-090000000-supervisor', type: 'goal', note: 'x' }, 'supervisor');
    assert.equal(a.run(), 'freed');
    assert.equal(a.reads, 2);
  });
  withFake((F) => { // refused in the fourth round: the long hold is let go
    const a = F.actor({ decide: { watch, check, lines } });
    moving(F, a);
    a.runTo('held');
    F.append({ id: QUESTION, type: 'question', status: 'withdrawn' }, 'supervisor');
    assert.equal(a.run(), 'refused');
    assert.deepEqual([a.why, a.readUnderGuard, F.isFree(F.highest())], ['it is closed', true, true]);
  });
  withFake((F) => { // two answers from one read of the log: the second sees the first and is refused
    const a = F.actor({ decide: { watch, check, lines } }).runTo('read'), b = F.actor({ decide: { watch, check, lines } }).runTo('read');
    assert.equal(a.run(), 'freed');
    assert.equal(b.run(), 'refused');
    assert.equal(b.why, 'it is closed');
    assert.equal(written(F), 1);
  });
  withFake((F) => { // a log that never stops moving: it saves on the fourth, reading under a long hold
    const a = F.actor({ decide: { watch, lines } });
    moving(F, a);
    a.runTo('held');
    assert.equal(F.holdAt(F.highest()).long, true);
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, F.counts.foldsUnderGuard, a.readUnderGuard], [LIMITS.rounds + 1, 1, true]);
  });
  withFake((F) => { // what lies outside moved while it read there: nothing is saved
    const a = F.actor({ decide: { watch, lines } });
    moving(F, a);
    a.runTo('held'); a.runTo('marked');
    F.setOutside('main-2');
    const before = written(F);
    assert.equal(a.run(), 'gave-up');
    assert.equal(written(F), before);
  });
  withFake((F) => { // and one that takes too long there saves nothing
    const a = F.actor({ decide: { watch, lines } });
    moving(F, a);
    a.runTo('held'); a.runTo('read');
    F.clock.tick(LIMITS.longReadS);
    const before = written(F);
    assert.equal(a.run(), 'gave-up');
    assert.equal(written(F), before);
  });
});

test('G9: a goal\'s own line is known by decision.question, and a reading\'s refs are not it', () => {
  assert.equal(watchesGoalMet({ type: 'goal', id: 'g-1', status: 'met', decision: { question: QUESTION } }, QUESTION), true);
  assert.equal(watchesGoalMet({ type: 'goal', id: 'g-1', reading: 4, refs: [QUESTION] }, QUESTION), false);
  assert.equal(watchesGoalMet({ type: 'observation', decision: { question: QUESTION } }, QUESTION), false);
});

test('G10: the fake\'s lines, and one an actor writes, are lines the kit takes', () => withFake((F) => {
  F.actor({ fields: { id: QUESTION, type: 'question', status: 'withdrawn', reason: 'asked twice' } }).run();
  const all = fs.readdirSync(F.logDir).flatMap((f) => fs.readFileSync(path.join(F.logDir, f), 'utf8').trim().split('\n').map((l) => [f, JSON.parse(l)]));
  assert.equal(all.length, Object.values(SEED).flat().length + 1);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'log-engine-kit-'));
  try {
    const kitDir = path.join(base, 'docs', 'devteam');
    fs.cpSync(path.join(LIB, '..', '..'), kitDir, { recursive: true, filter: (p) => !/^[\\/](project|run)([\\/]|$)/.test(p.slice(path.join(LIB, '..', '..').length)) });
    const script = kitProbe(kitDir, 'log-engine-probe.mjs', { names: ['out', 'checkLine', 'integrity'], body: `  out(JSON.stringify(${JSON.stringify(all)}.map(([f, l]) => [checkLine(l, f), integrity(l, f) ?? null])));` });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DEVTEAM_')));
    const r = spawnSync(process.execPath, [script], { cwd: base, env: { ...env, HOME: base, DEVTEAM_OWN_KIT: '1' }, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL' });
    assert.equal(r.status, 0, r.stderr);
    for (const [i, [errs, why]] of JSON.parse(r.stdout).entries()) assert.deepEqual([errs, why], [[], null], JSON.stringify(all[i][1]));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}));

test('G11: a hold lost: before the first line nothing is saved, after it the rest is named, and one that has acted reads again', () => {
  const two = { lines: () => [{ id: QUESTION, type: 'question', status: 'answered', answer: 'Yes' }, { id: 't-20261201-110000000-supervisor', type: 'thread', status: 'resolved' }] };
  const half = LIMITS.unseenS / 2;
  withFake((F) => { // at half the limit it still writes, past it not
    const a = F.actor().runTo('held');
    F.clock.tick(half);
    assert.equal(a.run(), 'freed');
    const b = F.actor().runTo('held');
    F.clock.tick(half + 1);
    assert.equal(b.run(), 'gave-up');
    assert.deepEqual([written(F), F.isFree(F.highest())], [1, true]);
  });
  withFake((F) => { // another took the next number
    const a = F.actor().runTo('held');
    fs.writeFileSync(path.join(F.guardDir, '2'), JSON.stringify(HOLD));
    assert.equal(a.run(), 'gave-up');
    assert.equal(written(F), 0);
  });
  withFake((F) => {
    const a = F.actor({ decide: two }).runTo('wrote');
    F.clock.tick(half + 1);
    assert.equal(a.run(), 'cut-short');
    assert.deepEqual([a.wrote.length, a.missing.map((l) => l.type), written(F)], [1, ['thread'], 1]);
  });
  withFake((F) => { // one that has acted, its hold lost before its first line: the owner answered meanwhile, and that is read
    const seen = (log) => ({ closed: log.get(QUESTION).status === 'answered' });
    const lines = (d) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(d.closed ? { warning: 'answered meanwhile' } : { status: 'answered', answer: 'posted' }) }];
    const a = F.actor({ keepWaiting: true, decide: { watch: (l) => l.id === QUESTION, check: seen, lines } }).runTo('held');
    F.clock.tick(half + 1);
    a.runTo('freed');
    assert.equal(written(F), 0);
    F.append({ id: QUESTION, type: 'question', status: 'answered', answer: "Can't right now" }, 'owner');
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, a.wrote.length, a.wrote[0].warning, F.fold().get(QUESTION).answer], [2, 1, 'answered meanwhile', "Can't right now"]);
  });
  withFake((F) => { // ... and after it: the rest as they stand, in a second hold, though the question has moved again
    const watch = (l) => l.id === QUESTION;
    const a = F.actor({ decide: { ...two, watch }, keepWaiting: true }).runTo('wrote');
    F.clock.tick(half + 1);
    a.runTo('freed');
    F.append({ id: QUESTION, type: 'question', note: 'seen' }, 'supervisor');
    assert.equal(a.run(), 'freed');
    assert.deepEqual([a.reads, a.wrote.map((l) => l.type), a.missing, written(F), F.highest()], [1, ['question', 'thread'], [], 3, 2], 'each line once');
  });
});

test('G13: one that has acted is always recorded: a fourth round that fails is followed by its lines, marked unchecked', () => {
  for (const [name, spoil] of [['main moved', (F) => F.setOutside('main-2')], ['the read took too long', (F) => F.clock.tick(LIMITS.longReadS)]]) for (const keepWaiting of [true, false]) withFake((F) => {
    const lines = (decided, now, unchecked) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(unchecked ? { warning: 'the log may have moved' } : { answer: 'posted' }) }];
    const a = F.actor({ keepWaiting, decide: { watch: (l) => l.id === QUESTION, lines } });
    for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); }
    a.runTo('held'); a.runTo('marked');
    spoil(F);
    assert.equal(a.run(), keepWaiting ? 'freed' : 'gave-up', name);
    assert.deepEqual(a.wrote.map((l) => [l.warning, l.answer]), keepWaiting ? [['the log may have moved', undefined]] : [], name);
    assert.equal(F.counts.foldsUnderGuard, 1, `${name}: it reads no more`);
  });
});

test('G15: an unchecked hold lost before its line is taken again as it was: no more reads, and one line', () => withFake((F) => {
  const lines = (decided, now, unchecked) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(unchecked ? { warning: 'the log may have moved' } : { answer: 'posted' }) }];
  const a = F.actor({ keepWaiting: true, decide: { watch: (l) => l.id === QUESTION, lines } });
  for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); }
  a.runTo('held'); a.runTo('marked');
  F.setOutside('main-2');
  a.runTo('freed'); a.runTo('held');
  F.clock.tick(LIMITS.unseenS / 2 + 1);
  a.runTo('freed');
  assert.equal(a.run(), 'freed');
  assert.deepEqual([a.reads, a.wrote.map((l) => [l.warning, l.answer])], [LIMITS.rounds + 1, [['the log may have moved', undefined]]]);
}));

test('G16: a lost hold is a round: after three, the next reads under a long hold', () => withFake((F) => {
  const a = F.actor({ keepWaiting: true, decide: { lines: () => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'] }] } });
  for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('held'); F.clock.tick(LIMITS.unseenS / 2 + 1); a.runTo('freed'); }
  assert.deepEqual([a.reads, a.readUnderGuard, written(F)], [LIMITS.rounds, false, 0]);
  assert.equal(a.run(), 'freed');
  assert.deepEqual([a.reads, a.readUnderGuard, a.hold.long, a.wrote.length], [LIMITS.rounds + 1, true, true, 1]);
  // that long hold lost after its read (another has the next number): then an ordinary one, no more reads, unchecked
  const lines = (decided, now, unchecked) => [{ id: QUESTION, type: 'question', secrets_posted: ['KEY'], ...(unchecked ? { warning: 'the log may have moved' } : {}) }];
  const b = F.actor({ keepWaiting: true, decide: { lines } });
  for (let i = 0; i < LIMITS.rounds; i++) { b.runTo('held'); F.clock.tick(LIMITS.unseenS / 2 + 1); b.runTo('freed'); }
  b.runTo('held'); b.runTo('read');
  fs.writeFileSync(path.join(F.guardDir, String(F.highest() + 1)), JSON.stringify(HOLD));
  b.runTo('freed');
  assert.equal(b.run(), 'freed');
  assert.deepEqual([b.reads, b.hold.long, b.wrote.map((l) => l.warning)], [LIMITS.rounds + 1, false, ['the log may have moved']]);
}));

test('G14: with nothing left to write, a decision ends well with nothing written', () => withFake((F) => {
  const a = F.actor({ decide: { lines: () => [] } });
  assert.equal(a.run(), 'freed');
  assert.deepEqual([a.wrote, a.missing, written(F), F.isFree(1)], [[], [], 0, true]);
}));

test('G12: a long hold is waited for up to 180 s, and may write up to 90 s', () => {
  const watch = (l) => l.id === QUESTION;
  const longHold = (F, lines) => {
    const a = F.actor({ decide: { watch, lines } });
    for (let i = 0; i < LIMITS.rounds; i++) { a.runTo('read'); F.append({ id: QUESTION, type: 'question', note: `${i}` }, 'supervisor'); a.runTo('freed'); }
    return a.runTo('held');
  };
  const line = { id: QUESTION, type: 'question', note: 'x' };
  withFake((F) => {
    longHold(F, () => [line]);
    const b = F.actor().runTo('looked');
    F.clock.tick(LIMITS.waitLongS - 1);
    assert.equal(b.run(5), 'looked');
    F.clock.tick(1);
    assert.equal(b.run(), 'gave-up');
  });
  withFake((F) => {
    const a = longHold(F, () => [line, line, line]).runTo('wrote');
    F.clock.tick(LIMITS.unseenLongS / 2);
    a.runTo('wrote');
    F.clock.tick(1);
    assert.equal(a.run(), 'cut-short');
    assert.equal(a.missing.length, 1);
  });
});

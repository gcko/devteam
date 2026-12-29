// What the acts-concurrent test files share (kit-2087): the kit's commands as real processes, stopped and let go by
// files, never by a sleep. Each importer is its own process and gets its own copy.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { line, until, write } from './kit.mjs';
import { kitProbe } from './kit-code.mjs';

export const SUP = { DEVTEAM_ROLE: 'supervisor' };
export const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
export const runOf = (F) => path.join(F.old, 'docs/devteam/run');
export const logOf = (F) => path.join(runOf(F), 'log');
export const lines = (F) => fs.readdirSync(logOf(F)).filter((f) => f.endsWith('.jsonl')).flatMap((f) => read(path.join(logOf(F), f)).split('\n')).filter(Boolean).map((l) => JSON.parse(l));
export const stamp = (d) => `${d.toISOString().slice(0, 10).replace(/-/g, '')}-${d.toISOString().slice(11, 23).replace(/[:.]/g, '')}`;
let n = 0;
export const next = () => ++n;
// a line as the kit writes it, an hour ago, in its writer's own file
export const hand = (F, o, by = 'supervisor') => {
  const d = new Date(Date.now() - 3600e3 + next() * 10), id = o.id ?? `${{ question: 'q', decision: 'd', goal: 'g', act: 'a' }[o.type]}-${stamp(d)}-${by}`;
  fs.mkdirSync(logOf(F), { recursive: true });
  fs.appendFileSync(path.join(logOf(F), `${by}-${d.toISOString().slice(0, 7)}.jsonl`), line({ op: 'new', ...(by === 'owner' ? { channel: 'cli' } : {}), ...o, id, at: d.toISOString(), by }));
  return id;
};
export const asked = (F, cls, more = {}) => hand(F, { type: 'question', kind: 'owner-decision', class: cls, question: 'May I?', context: 'c', options: ['Yes', 'No'], recommendation: 'Yes', stake: 1, urgency: 1, why_asked: { rung: 2, ceiling: 3, reasons: ['below-rung'] }, ...more });
export const answered = (F, cls, more = {}, answer = 'Yes') => {
  const id = asked(F, cls, more);
  hand(F, { type: 'question', op: 'set', id, answer }, 'owner');
  return id;
};
// Loaded first in each command. WAITS: marks a process that waits for a hold (those waits are under 50 ms, its own test
// pause polls at 50; ANY_WAIT marks both), and, with -long, one that has waited 25 s by its clock. FAST: the time since
// boot runs 60 times as fast, once that file is there; with EASE only until that -long mark, or on a slow machine each
// hold it takes after its wait looks lost. STEP: each wait for a hold also counts as a second, however slow
// the machine. UPMORE: the machine has been up that many seconds longer, for a hold older than a new machine is. OLD: once that file is there, the next hold of the guard this
// process takes is found 40 s old at its first write, as after the machine slept. SETTLE: the command's promise, put off
// by DEVTEAM_TEST_HOOK_DEFER, settles once that file is there. FOLDS: each read of the whole log
// (DEVTEAM_TEST_FOLD_TRACE) is noted there with whether this process held the guard. BUSY: once that file is there, a
// line (BUSY_LINE) lands in the log (BUSY_TO) at each of this process's next three holds, and the fourth is found too
// old, so a decision that has acted gives up checking again. NOROOM: a line with
// these words can't be saved, as on a full disk. BETWEEN: once that file is there, it stops after it lets
// go of the guard, marks BETWEEN-let, and goes on when BETWEEN-go is there.
const PRE = `import fs from 'node:fs';
import os from 'node:os';
const E = process.env;
const up = os.uptime, guard = E.GUARD;
let t0 = null, slept = +(E.UPMORE ?? 0), since = null, eased = null;
os.uptime = () => { if (E.FAST && t0 === null && fs.existsSync(E.FAST)) t0 = Date.now(); return up() + slept + (eased ?? (t0 === null ? 0 : ((Date.now() - t0) / 1000) * 59)); };
const w = Atomics.wait;
Atomics.wait = (a, i, v, t) => { if (E.STEP && t < 50) slept += 1; if (E.WAITS && (t < 50 || E.ANY_WAIT)) { fs.writeFileSync(E.WAITS, ''); since ??= os.uptime(); if (os.uptime() - since > 25) { if (E.EASE && t0 !== null) eased ??= ((Date.now() - t0) / 1000) * 59; fs.writeFileSync(E.WAITS + '-long', ''); } } return w(a, i, v, t); };
if (E.OLD) { const link = fs.linkSync; fs.linkSync = (a, b) => { link(a, b); if (!slept && String(b).startsWith(guard) && /\\/\\d+$/.test(String(b)) && fs.existsSync(E.OLD)) slept = 40; }; }
if (E.BUSY || E.BETWEEN) { const link = fs.linkSync; let k = 0, stopped = false; fs.linkSync = (a, b) => {
  link(a, b); if (!String(b).startsWith(guard)) return;
  if (E.BUSY && /\\/\\d+$/.test(String(b)) && fs.existsSync(E.BUSY) && ++k <= 4) { if (k < 4) fs.appendFileSync(E.BUSY_TO, E.BUSY_LINE + '\\n'); else slept += 100; }
  if (E.BETWEEN && !stopped && /\\.free$/.test(String(b)) && fs.existsSync(E.BETWEEN)) { stopped = true; fs.writeFileSync(E.BETWEEN + '-let', ''); for (let i = 0; i < 2000 && !fs.existsSync(E.BETWEEN + '-go'); i++) w(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }
}; }
if (E.NOROOM) { const put = fs.writeFileSync; fs.writeFileSync = (f, t, ...a) => { if (typeof f === 'number' && String(t).includes(E.NOROOM)) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); return put(f, t, ...a); }; }
const mine = () => fs.readdirSync(guard).some((f) => /^\\d+$/.test(f) && !fs.existsSync(guard + '/' + f + '.free') && fs.readFileSync(guard + '/' + f, 'utf8').includes('"pid":' + process.pid + ','));
if (E.FOLDS) { const add = fs.appendFileSync; fs.appendFileSync = (f, ...a) => { add(f, ...a); if (f === E.DEVTEAM_TEST_FOLD_TRACE) add(E.FOLDS, (mine() ? 'held' : 'free') + '\\n'); }; }
if (E.SETTLE) { const st = globalThis.setTimeout; globalThis.setTimeout = (fn, ms, ...a) => { if (ms !== 77777) return st(fn, ms, ...a); const go = () => (fs.existsSync(E.SETTLE) ? fn() : st(go, 50)); return st(go, 50); }; }
`;
const kids = new Set();
export const own = (child) => { kids.add(child); child.on('close', () => kids.delete(child)); return child; };
after(() => { for (const c of kids) c.kill('SIGKILL'); });
// One command as a process of its own. hold: it stops once it has begun, until go(). late: it returns, and its
// promise settles only at settle().
export function start(F, args, { hold = false, late = false, role = SUP, env = {}, input, file } = {}) {
  const dir = fs.mkdtempSync(path.join(F.base, 'cmd-')), at = (f) => path.join(dir, f);
  write(at('pre.mjs'), PRE);
  if (!hold) write(at('go'), '');
  const child = own(spawn(process.execPath, [file ?? path.join(F.old, 'docs/devteam/scripts/devteam.mjs'), ...args], { cwd: F.old, stdio: ['pipe', 'pipe', 'pipe'], env: { ...F.env(role), DEVTEAM_TEST: '1', DEVTEAM_TEST_HOOK_PAUSE: at('go'), DEVTEAM_TEST_HOOK_TRACE: at('trace'), ...(late ? { DEVTEAM_TEST_HOOK_DEFER: '77777', SETTLE: at('settle') } : {}), WAITS: at('waits'), GUARD: path.join(runOf(F), 'log-guard'), NODE_OPTIONS: `--import=${at('pre.mjs')}`, ...env } }));
  child.stdin.end(input ?? '');
  const j = { out: '', err: '', code: null, go: () => write(at('go'), ''), settle: () => write(at('settle'), ''), begun: () => /"paused"/.test(read(at('trace'))), waits: () => fs.existsSync(at('waits')), waitedLong: () => fs.existsSync(at('waits-long')) };
  child.stdout.on('data', (d) => { j.out += d; });
  child.stderr.on('data', (d) => { j.err += d; });
  j.done = new Promise((r) => child.on('close', (code) => { j.code = code; r(j); }));
  return j;
}
// a, held once it has begun, then b, which must wait for it (waits: false: must not); then both go on. What each said, and the new lines.
export async function pair(F, a, b, { waits = true, env = {} } = {}) {
  const was = lines(F).length, x = start(F, a, { hold: true, env });
  await until(() => x.begun() || x.code !== null, `${a[0]} to begin`);
  assert.equal(x.code, null, `${a.join(' ')}: ${x.err}`);
  const y = start(F, b, { env });
  await until(() => y.waits() || y.begun() || y.code !== null, `${b[0]} to wait`);
  const ahead = y.begun() || y.code !== null;
  if (!waits) await y.done;
  x.go();
  await Promise.all([x.done, y.done]);
  assert.equal(ahead, !waits, waits ? `${b[0]} went ahead while ${a[0]} was using the same answer` : `${b[0]} waited for ${a[0]}, which uses another answer`);
  return { x, y, added: lines(F).slice(was) };
}
// Another command of the kit's that holds the log's guard: for ms, or until let() is called.
export async function guardHeld(F, { ms = null } = {}) {
  const dir = fs.mkdtempSync(path.join(F.base, 'guard-')), held = path.join(dir, 'held'), go = path.join(dir, 'go');
  const wait = (t) => `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${t});`;
  const file = kitProbe(path.join(F.old, 'docs/devteam'), `hold-${next()}.mjs`, { names: ['underGuard'], body: `underGuard(() => { fs.writeFileSync(${JSON.stringify(held)}, ''); ${ms ? wait(ms) : `for (let i = 0; i < 2000 && !fs.existsSync(${JSON.stringify(go)}); i++) ${wait(50)}`} });` });
  own(spawn(process.execPath, [file], { cwd: F.old, env: F.env(SUP), stdio: 'ignore' }));
  await until(() => fs.existsSync(held), 'the guard to be held');
  return { let: () => write(go, '') };
}
// Another command takes the answer (or decision) over while a command runs, as after ten minutes unseen.
export const takeOver = (F, name) => { const dir = path.join(runOf(F), 'log-holds', name); fs.mkdirSync(dir, { recursive: true }); write(path.join(dir, '99'), '{}'); };
// a command stopped once it has begun, until another has taken its answer over; and what it says then
export const TAKEN = /another command took over \S+ while this one ran, so nothing more was done: run it again/;
export const heldThen = async (F, args, name, env = {}) => {
  const x = start(F, args, { hold: true, env });
  await until(() => x.begun() || x.code !== null, `${args[0]} to begin`);
  assert.equal(x.code, null, x.err);
  takeOver(F, name);
  x.go();
  return x.done;
};
// the last decision's timing line: how often it looked
export const lastDecision = (F) => read(path.join(runOf(F), 'cache/saves.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.part === 'decision').at(-1);

// the log file by writes to now; and a line for the log to move by, on a question that settles nothing here
export const fileOf = (F, by) => path.join(logOf(F), `${by}-${new Date().toISOString().slice(0, 7)}.jsonl`);
export const moving = (F, mark, o) => ({ BUSY: mark, BUSY_TO: fileOf(F, 'supervisor'), BUSY_LINE: line({ op: 'set', at: new Date().toISOString(), by: 'supervisor', ...o }).trim() });
// a file nothing can be added to while fn runs
export const sealed = async (file, fn, mode = 0o444) => { fs.chmodSync(file, mode); try { return await fn(); } finally { fs.chmodSync(file, 0o644); } };
// A project with the remediation restart-web, whose script marks ran and waits for held; then (shell) runs first.
export function remediable(F, then = '') {
  const project = path.join(F.old, 'docs/devteam/project'), ran = path.join(F.base, 'ran'), held = path.join(F.base, 'busy'), sf = path.join(project, 'settings.md');
  write(path.join(project, 'remediations/restart.mjs'), `import fs from 'node:fs';\nimport { execSync } from 'node:child_process';\nconst p = JSON.parse(process.env.DEVTEAM_PARAMS);\nfs.appendFileSync(p.ran, 'x');\nif (p.then) execSync(p.then);\nfor (let i = 0; i < 1200 && !fs.existsSync(p.held); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);\n`);
  F.g(['add', '-A'], F.old);
  const sha = F.g(['rev-parse', ':docs/devteam/project/remediations/restart.mjs'], F.old);
  write(sf, read(sf).replace('"forge": "git",', () => `"forge": "git", "remediations": ${JSON.stringify({ 'restart-web': { kind: 'restart', script: 'project/remediations/restart.mjs', sha, params: { ran, held, then }, timeout_s: 120, valid_minutes: 60 } })},`));
  F.g(['add', '-A'], F.old); F.g(['commit', '-qm', 'a remediation'], F.old); F.g(['push', '-q', 'origin', 'HEAD:main'], F.old); F.g(['fetch', '-q', 'origin'], F.old);
  const decided = () => {
    const q = F.ok(F.old, ['ask', '--class', 'production-remediation', '--blocks', 'remediation:restart-web', '--question', 'Restart it?', '--recommendation', 'restart it'], SUP).split('\n')[0];
    F.ok(F.old, ['answer', q, 'restart it'], {});
    return [q, F.ok(F.old, ['decide', '--class', 'production-remediation', '--approved', q, '--refs', 'remediation:restart-web', '--', 'restart it'], SUP).split('\n')[0]];
  };
  const saved = () => [lines(F).filter((l) => l.type === 'act' && l.class === 'production-remediation').map((l) => l.decision), lines(F).filter((l) => l.type === 'observation' && l.kind === 'remediation').length];
  return { ran, held, decided, saved, args: (d) => ['remediate', 'restart-web', '--decision', d] };
}

// gh, git and tmux first on PATH: each call says whether the process that made it holds the log's guard. MOVE: a git
// call also writes a line by hand, so a decision finds the log moved until its reading round under the guard. taking:
// another command takes the hold over at the first call that has these words, once the file after is there.
export function shims(F) {
  const dir = fs.mkdtempSync(path.join(F.base, 'shims-')), log = path.join(dir, 'calls'), js = path.join(dir, 'held.sh');
  write(js, `d='${runOf(F)}/log-guard'\nh=no\nfor f in "$d"/*; do case "\${f##*/}" in *[!0-9]*) continue;; esac; [ -e "$f.free" ] || { grep -q "\\"pid\\":$PPID[,}]" "$f" 2>/dev/null && h=yes; }; done\nprintf '%s %s %s\\n' "$h" "\${0##*/}" "$*" >> '${log}'\n`);
  // then the next of its name on PATH: the real git, or a stand-in gh
  for (const name of ['git', 'gh', 'tmux']) {
    write(path.join(dir, name), `#!/bin/sh\n. '${js}'\n${name === 'git' ? '[ -z "$MOVE" ] || [ "$h" = yes ] || printf \'%s\\n\' "$MOVE" >> "$MOVE_TO"\n' : ''}PATH="\${PATH#*:}"\nexport PATH\n[ -z "$TAKE" ] || [ ! -e "$TAKE_AFTER" ] || case "$*" in *"$TAKE_ON"*) mkdir -p "$TAKE"; printf '{}' > "$TAKE/99";; esac\nexec ${name} "$@"\n`);
    fs.chmodSync(path.join(dir, name), 0o755);
  }
  const OUTSIDE = /^yes (gh|tmux) |^yes git (?:-\S+ (?:\S+ )?)*(fetch|push|pull|ls-remote|clone)\b/;
  const calls = () => read(log).split('\n').filter(Boolean);
  const taking = (name, on, after = '/') => ({ TAKE: path.join(runOf(F), 'log-holds', name), TAKE_ON: on, TAKE_AFTER: after });
  return { taking, on: (PATH = process.env.PATH) => ({ PATH: `${dir}${path.delimiter}${PATH}` }), calls, underGuard: () => calls().filter((c) => OUTSIDE.test(c)) };
}

// ---- pairs ----
// Two commands of act, decide, merge, link, goal and chore drop on one answer that suits the first, in a multiFixture.
export function pairs(F) {
  const from = F.okIn(F.old, ['observe', '--subject', 'project', '--kind', 'note', '--detail', 'where the goals came from'], SUP).split('\n')[0].trim();
  F.g(['fetch', '-q', 'origin'], F.old);
  // chore-<slug> on origin with one commit made five days ago
  const branch = (slug, change) => {
    const wt = path.join(F.old, '.worktrees', `chore-${slug}`), at = new Date(Date.now() - 5 * 864e5).toISOString();
    F.g(['worktree', 'add', '-q', '-b', `chore-${slug}`, wt, 'origin/main'], F.old);
    change(wt);
    F.g(['add', '-A'], wt);
    const was = { a: process.env.GIT_AUTHOR_DATE, c: process.env.GIT_COMMITTER_DATE };
    Object.assign(process.env, { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at });
    try { F.g(['commit', '-qm', `chore-${slug}: work`], wt); } finally { for (const [k, v] of [['GIT_AUTHOR_DATE', was.a], ['GIT_COMMITTER_DATE', was.c]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    F.g(['push', '-q', 'origin', `chore-${slug}`], wt);
  };
  const mergeable = (k, change) => {
    branch(`m-${k}`, change ?? ((wt) => write(path.join(wt, `docs/devteam/project/m-${k}.md`), 'x\n')));
    write(path.join(runOf(F), `pr/chore-m-${k}.md`), `# chore-m-${k}: work\n\n## One-way doors\n\nNone.\n`);
    return `chore-m-${k}`;
  };
  // [the first, the second] as typed with --approved
  const onAnswer = (a, b) => {
    const k = next(), has = (c) => a === c || b === c, title = `Console ${k}`;
    const goal = has('goal') ? F.okIn(F.old, ['goal', 'add', '--title', `Goal ${k}`, '--outcome', 'holds', '--measure', 'gaps', '--target', '0', '--unit', 'gaps', '--direction', 'down', '--source', 'repo', '--check', 'echo 3', '--from', from], SUP).split('\n')[0].trim() : null;
    if (has('chore')) branch(`idle-${k}`, (wt) => write(path.join(wt, `docs/devteam/project/idle-${k}.md`), 'x\n'));
    // the merge that lands a link changes the link's title in settings
    if (has('merge')) mergeable(k, a !== 'link' ? undefined : (wt) => { const f = path.join(wt, 'docs/devteam/project/settings.md'), was = read(f), now = was.replace(/"title": ?"(Electron console|Console \d+)"/, `"title": "${title}"`); assert.notEqual(now, was); fs.writeFileSync(f, now); });
    let q;
    if (a === 'link') { q = /q-[0-9]+-[0-9]+-supervisor/.exec(F.okIn(F.old, ['link', 'set', 'console', 'title', title], SUP))[0]; F.okIn(F.old, ['answer', q, 'Yes']); }
    else if (a === 'goal') q = answered(F, 'goal-change', { goal, change: { title: `Renamed ${k}` } });
    else if (a === 'chore') q = answered(F, 'chore-idle', { options: [], choices: ['Land it', 'Keep it', 'Drop it'].map((label) => ({ label })), recommendation: 'Drop it', default: 'Drop it', blocks: [`chore-idle-${k}`] }, 'Drop it');
    else q = answered(F, a === 'merge' ? 'merge-word' : 'scope-cut');
    const cls = { goal: 'goal-change', chore: 'chore-drop', link: 'governance-edit', merge: 'merge-word' }[a] ?? 'scope-cut';
    const typed = {
      act: ['act', '--class', cls, '--approved', q, '--', 'do it'], decide: ['decide', '--class', cls, '--approved', q, '--', 'do it'],
      merge: ['merge', '--chore', `m-${k}`, '--approved', q], link: ['link', 'set', 'console', 'title', title, '--approved', q],
      goal: ['goal', 'set', goal, '--approved', q], chore: ['chore', 'drop', `idle-${k}`, '--approved', q],
    };
    return [typed[a], typed[b]];
  };
  // the same two carrying out one decision, which rests on an answer
  const onDecision = (a, b) => {
    const k = next(), ref = mergeable(k), q = answered(F, 'merge-word');
    const d = F.okIn(F.old, ['decide', '--class', 'merge-word', '--approved', q, '--refs', ref, '--', 'land it'], SUP).split('\n')[0].trim();
    const typed = { act: ['act', '--decision', d, '--', 'landed it'], merge: ['merge', '--chore', `m-${k}`, '--decision', d] };
    return [typed[a], typed[b]];
  };
  return { onAnswer, onDecision, mergeable };
}
// a test for each row: [first, second, what the second is refused with, or null: both go through]
export async function sameAsToday(F, [one, two], refused, env) {
  const { x, y } = await pair(F, one, two, { env });
  assert.equal(x.code, 0, x.out + x.err);
  if (refused) { assert.equal(y.code, 1, y.out + y.err); assert.match(y.out + y.err, refused); } else assert.equal(y.code, 0, y.out + y.err);
}

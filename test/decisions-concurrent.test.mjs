// Decisions on a goal, a thread and a detail question are checked and saved in one step (kit-1561, log-engine@1 §4).
// Each command here is a real process of the kit, stopped by a hook in it (NODE_OPTIONS) as it is about to take the
// log's guard, or an outer lock, which is after its checks and before its first line.
// Run with TMUX unset (the fixture's own tmux server).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FEAT, fixture, item } from './lib/planner-asks-fixture.mjs';
import { write } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { ownerTurnSignature } from '../cloud/gateway.mjs';

// RACE (JSON): at, the holds it stops before linking the first of (guard, or an outer lock's name), until
// <dir>/<name>.go is there (skip: after that many of them), or 'look', its second read of the log; fail, a text whose first line is refused by a full disk. Every hold it links, and each measure check (and, with ps, each ps and each read of the log) it starts, is noted in <dir>/<name>.order.
const HOOK = `
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
const R = JSON.parse(process.env.RACE), at = (what) => path.join(R.dir, R.name + '.' + what);
const { linkSync, appendFileSync, writeFileSync } = fs, { spawnSync } = cp;
let stopped = false, failed = false, skip = R.skip ?? 0, spoiled = 0;
const note = (what) => appendFileSync(at('order'), what + '\\n');
const stop = () => {
  stopped = true;
  writeFileSync(at('at'), '');
  for (let i = 0; !fs.existsSync(at('go')); i++) { if (i > 3000) throw new Error('nobody let ' + R.name + ' go'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
};
let reads = 0;
fs.appendFileSync = (f, ...more) => { if (f === process.env.DEVTEAM_TEST_FOLD_TRACE) { if (R.ps) note('read'); if (++reads === 2 && R.at === 'look') stop(); } return appendFileSync(f, ...more); };
// fast: the clock a lock's wait goes by runs thirty times as fast, for one that is to run out
if (R.fast) { const real = os.uptime, from = real(); os.uptime = () => from + (real() - from) * 30; }
fs.linkSync = (a, b) => {
  const m = /(?:log-(guard)|log-holds.([a-z-]+)[^/]*).[0-9]+$/.exec(String(b)), what = m && (m[1] ?? m[2]);
  if (what === R.at && !stopped && skip-- <= 0) stop();
  // busy: a line it watches lands before each of its first three holds, so the fourth decides under the guard (third: a shell command run before the last of them)
  if (what === 'guard' && R.third && spoiled === 2) spawnSync('sh', ['-c', R.third]);
  if (what === 'guard' && R.busy && spoiled < 3) appendFileSync(R.busy, JSON.stringify({ v: 1, id: 'm-20260101-00000000' + ++spoiled + '-supervisor', type: 'message', op: 'new', at: new Date().toISOString(), by: 'supervisor', to: 'supervisor', kind: 'info', text: 'busy', re: 'm-20260101-000000009-supervisor' }) + '\\n');
  linkSync(a, b);
  if (what) note(what);
};
fs.writeFileSync = (f, text, ...more) => {
  if (R.fail && !failed && typeof f === 'number' && String(text).includes(R.fail)) { failed = true; throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); }
  return writeFileSync(f, text, ...more);
};
Error.stackTraceLimit = 60;
const { execFileSync } = cp, outside = (cmd, args) => { const what = cmd === 'tmux' ? cmd : cmd === 'git' && args?.includes('fetch') ? 'fetch' : null; if (R.busy && what) note(/underGuard/.test(new Error().stack) ? what + ' under the guard' : what); };
cp.execFileSync = (cmd, ...more) => { outside(cmd, more[0]); return execFileSync(cmd, ...more); };
cp.spawnSync = (cmd, args, ...more) => { outside(cmd, args); if (cmd === 'sh' && String(args?.[1]).includes('gaps.txt')) note('check'); if (cmd === 'ps' && R.ps) note('ps'); return spawnSync(cmd, args, ...more); };
syncBuiltinESMExports();
`;
const SUP = { DEVTEAM_ROLE: 'supervisor' };
let F, RACES, nth = 0;
const DT = () => path.join(F.old, 'docs/devteam/scripts/devteam.mjs');
const lines = () => fs.readdirSync(F.logDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(F.logDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const sets = (id, field) => lines().filter((l) => l.id === id && l.op === 'set' && l[field] !== undefined);
// 45 s, as long as a hold may be waited for: a command that never gets there is named by its test
const soon = async (f, what) => { for (const by = Date.now() + 45000; !await f();) { assert.ok(Date.now() < by, `timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 20)); } };
const first = (s) => s.split('\n')[0].trim();

function command(args, role = {}, { at = 'guard', stdin = null, ...race } = {}) {
  const name = `d${++nth}`, order = path.join(RACES, `${name}.order`);
  const env = { ...F.env(role), NODE_OPTIONS: `--import=${path.join(RACES, 'hook.mjs')}`, RACE: JSON.stringify({ dir: RACES, name, at, ...race }), DEVTEAM_TEST_FOLD_TRACE: path.join(RACES, `${name}.folds`) };
  if (!('DEVTEAM_SUPERVISOR' in role)) delete env.DEVTEAM_SUPERVISOR;
  const p = spawn(process.execPath, [DT(), ...args], { cwd: F.old, env, stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  if (stdin !== null) p.stdin.end(stdin);
  let out = '', err = '', over = false;
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  const end = new Promise((resolve) => { p.on('close', (status) => { over = true; resolve({ status, out: out.trim(), err: err.trim(), order: fs.existsSync(order) ? fs.readFileSync(order, 'utf8').trim().split('\n') : [] }); }); });
  return {
    end,
    paused: async () => { await soon(() => over || fs.existsSync(path.join(RACES, `${name}.at`)), `${args.join(' ')}: at ${at}`); assert.ok(!over, `${args.join(' ')} ended before it reached ${at}: ${err || out}`); },
    go: () => fs.writeFileSync(path.join(RACES, `${name}.go`), ''),
  };
}
// both stopped after their checks, then let go together: [the one saved, the one refused]
async function together(a, b, more) {
  const both = [a, b].map(([args, role = {}]) => command(args, role, more));
  for (const c of both) await c.paused();
  for (const c of both) c.go();
  const ends = await Promise.all(both.map((c) => c.end));
  assert.deepEqual(ends.map((r) => r.status).sort(), [0, 1], `one saved and one refused: ${ends.map((r) => `${r.status} ${r.out} ${r.err}`).join(' | ')}`);
  return ends.sort((x, y) => x.status - y.status);
}
// args, with meanwhile run once it has checked and before it writes
async function between(args, role, meanwhile, more) {
  const c = command(args, role, more);
  await c.paused();
  let r;
  try { r = await meanwhile(); } finally { c.go(); }
  return { ...await c.end, meanwhile: r };
}
const refused = (r, re) => { assert.equal(r.status, 1, `refused: ${r.out}${r.err}`); assert.match(r.err, re); assert.doesNotMatch(r.err, /\n\s+at /, 'one plain refusal'); };
const saved = (r, re) => { assert.equal(r.status, 0, r.err || r.out); if (re) assert.match(r.out, re); };
const newGoal = (title, more = []) => first(F.sup(['goal', 'add', '--title', title, '--outcome', 'it holds', '--measure', 'gaps', '--target', '0', '--unit', 'gaps', '--direction', 'down', '--source', 'repo', '--check', 'cat gaps.txt', '--from', F.goal, ...more]));
const ready = (title) => { const g = newGoal(title); F.owner(['goal', 'decide', g, 'approve', '--force']); return g; };

before(() => { F = fixture('decisions-concurrent'); RACES = path.join(F.base, 'races'); write(path.join(RACES, 'hook.mjs'), HOOK); });
after(() => F?.done());

test('two goal decide commands released together: one decision, and one refusal that says what stands', async () => {
  const g = newGoal('Two verdicts');
  const [won, lost] = await together([['goal', 'decide', g, 'refine', '--notes', 'say it shorter']], [['goal', 'decide', g, 'let-go']]);
  assert.equal(sets(g, 'decision').length, 1, 'one decision in the log');
  const verdict = sets(g, 'decision')[0].decision.verdict;
  assert.ok(won.out.includes(`${g}: ${verdict}`), won.out);
  refused(lost, new RegExp(`${g} was decided while this ran: ${verdict}.*the owner, 20`));
});

test('two thread resolves released together: one resolves it, and the other says it is resolved', async () => {
  const t = first(F.owner(['thread', 'new', 'Shall we?', '--subject', item(`goal:${F.goal}`)]));
  const [won, lost] = await together([['thread', 'resolve', t, '--outcome', 'done']], [['thread', 'resolve', t, '--outcome', 'never mind']]);
  assert.equal(sets(t, 'status').length, 1, 'one end in the log');
  assert.equal(lines().filter((l) => l.kind === 'thread-resolved' && l.subject === `thread:${t}`).length, 1);
  assert.ok(won.out.includes(`resolved ${t}: ${sets(t, 'status')[0].outcome}`));
  refused(lost, new RegExp(`${t} is resolved`));
});

test('two openings of one subject released together: one thread with its first turn, and the other names it', async () => {
  const g = newGoal('One subject');
  const open = (words) => [['thread', 'new', words, '--subject', item(`goal:${g}`)]];
  const [won, lost] = await together(open('First'), open('Second'), { at: 'thread-subject' });
  const t = first(won.out);
  assert.equal(lines().filter((l) => l.type === 'thread' && l.op === 'new' && l.subject?.ref === `goal:${g}`).length, 1);
  assert.equal(lines().filter((l) => l.type === 'turn' && l.op === 'new' && l.thread === t).length, 1);
  refused(lost, new RegExp(`${t} is already open on this subject`));
  assert.deepEqual(won.order.slice(0, 2), ['thread-subject', 'guard']);
});

// ---- a goal marked met ----
// a ready repo goal at its target, with one Library item on main drawn for it
function atTarget(title, slug, scope = null) {
  const g = ready(title), dir = path.join(F.old, 'docs/devteam/project/artifacts', slug);
  write(path.join(F.old, 'gaps.txt'), '0\n');
  write(path.join(dir, 'artifact.json'), JSON.stringify({ v: 1, title, summary: 'A page to point at', by: 'supervisor', for: [scope ?? `goal:${g}`] }));
  write(path.join(dir, 'index.html'), `<!doctype html><title>${title}</title><p>${slug}</p>\n`);
  F.g(['add', '-A', 'gaps.txt', 'docs/devteam/project/artifacts'], F.old); F.g(['commit', '-qm', title], F.old); F.g(['push', '-q', 'origin', 'main'], F.old);
  F.sup(['goal', 'reading', g, '--run']);
  return g;
}
const busyLog = () => path.join(F.logDir, `supervisor-${new Date().toISOString().slice(0, 7)}.jsonl`);
const askMet = (g) => first(F.sup(['ask', '--class', 'goal-met', '--goal', g, '--recommendation', 'yes']));
// the lines that name the goal, its question or its item, in the order of their writing
const since = (n) => lines().slice().sort((a, b) => a.at.localeCompare(b.at)).filter((l) => l.at > n);
const now = () => lines().map((l) => l.at).sort().at(-1);

test("the owner's Yes marks a goal met: its check, then the Library's lock, then one hold with every line in it", async () => {
  const g = atTarget('Met by a Yes', 'met-by-yes'), q = askMet(g), t = first(F.owner(['thread', 'new', 'Is it?', '--subject', item(`question:${q}`)])), from = now();
  // a line on the goal lands while it waits: it is decided again, and the check is not run again
  const r = await between(['answer', q, 'Yes'], {}, () => F.owner(['goal', 'set', g, '--horizon', '2027-06-01', '--owner']));
  saved(r, new RegExp(`${g} is met \\(its check reads 0 gaps[^)]*\\); archived 1 Library item drawn for it: met-by-yes`));
  assert.deepEqual(r.order, ['check', 'artifact-archive', 'guard', 'guard'], 'the check, the lock, a look that found the new line, then the one save');
  const mine = since(from).filter((l) => l.horizon === undefined);
  assert.deepEqual(mine.map((l) => `${l.type} ${l.status ?? l.kind ?? (l.archived ? 'archived' : l.answer)}`).sort(), ['artifact archived', 'goal met', 'observation reading', 'observation thread-resolved', 'question Yes', 'thread resolved']);
  assert.equal(sets(t, 'status').at(-1).outcome, 'Answered: Yes');
});

test('goal status met: the same order, and the question it answers, its thread and the Library in the same hold', async () => {
  const g = atTarget('Met by hand', 'met-by-hand'), q = askMet(g), c = command(['goal', 'status', g, 'met'], {}, { at: 'nothing' });
  const r = await c.end;
  saved(r, new RegExp(`${g} is met \\(and ${q} is answered Yes\\)`));
  assert.match(r.out, /archived 1 Library item drawn for it: met-by-hand/);
  assert.deepEqual(r.order, ['check', 'artifact-archive', 'guard']);
});

test('a goal changed, or decided, while its Yes waits to be saved is not marked met, and nothing is answered', async () => {
  const g = atTarget('Changed', 'changed'), q = askMet(g);
  refused(await between(['answer', q, 'Yes'], {}, () => F.owner(['goal', 'set', g, '--title', 'Changed again', '--owner'])), new RegExp(`${g} changed while its check ran; nothing was answered`));
  refused(await between(['goal', 'status', g, 'met'], {}, () => F.owner(['goal', 'decide', g, 'let-go'])), /was decided while this ran: let-go \(the owner, 20/);
  assert.deepEqual([sets(q, 'answer').length, sets(g, 'status').filter((l) => l.status === 'met').length], [0, 0]);
  const h = atTarget('Changed by hand', 'changed-by-hand');
  refused(await between(['goal', 'status', h, 'met'], {}, () => F.owner(['goal', 'set', h, '--title', 'Changed again by hand', '--owner'])), new RegExp(`${h} changed while its check ran; nothing was saved`));
});

test('a goal set met by force, changed meanwhile, is refused without a word of a check it never ran', async () => {
  const g = ready('Met by force');
  const r = await between(['goal', 'status', g, 'met', '--force'], {}, () => F.owner(['goal', 'set', g, '--title', 'Met by force, renamed', '--owner']));
  refused(r, new RegExp(`${g} changed while this ran; nothing was saved`));
  assert.ok(!r.order.includes('check'));
});
test('a feature that serves the met goal alone by the time it is saved has its Library item archived too', async () => {
  const other = newGoal('Runs on'), g = atTarget('Met with a feature', 'of-a-feature', 'feature:both'), q = askMet(g);
  const feature = (sub, goals) => F.sup(['feature', sub, 'both', '--json', JSON.stringify({ title: 'Both', goals, stories: [{ id: 'BOTH-S1', text: 'it works', release: 'v1.0.0' }] })]);
  feature('add', [g, other]);
  saved(await between(['answer', q, 'Yes'], {}, () => feature('set', [g])), /archived 1 Library item drawn for it: of-a-feature/);
  // by hand too, seen between the two saves of a feature set: its line is there, and its act not yet
  const h = atTarget('Met by hand with a feature', 'of-a-feature-by-hand', `feature:${FEAT}`);
  const alone = () => { const at = new Date().toISOString(); fs.appendFileSync(path.join(F.logDir, `supervisor-${at.slice(0, 7)}.jsonl`), `${JSON.stringify({ v: 1, id: FEAT, type: 'feature', op: 'set', at, by: 'supervisor', goals: [h] })}\n`); };
  saved(await between(['goal', 'status', h, 'met'], {}, alone), /archived 1 Library item drawn for it: of-a-feature-by-hand/);
  F.sup(['feature', 'set', FEAT, '--json', JSON.stringify({ goals: [F.goal] })]);
});

// ---- the goals' other decisions ----
// a goal with its design up for approval: [goal, question]
let places = 40;
function asked(title) {
  write(path.join(F.old, 'gaps.txt'), '3\n');
  F.g(['add', 'gaps.txt'], F.old); F.g(['commit', '--allow-empty', '-qm', 'gaps'], F.old); F.g(['push', '-q', 'origin', 'main'], F.old);
  const g = newGoal(title, ['--horizon', '2027-03-31', '--non-goals', 'none of the rest', '--preconditions', 'it opens', '--priority', String(++places)]);
  F.sup(['goal', 'reading', g, '--run']);
  F.sup(['goal', 'set', g, '--milestones', JSON.stringify([{ title: 'No gap', target: 0, preconditions: [1], tickets: 1 }])]);
  return [g, first(F.sup(['ask', '--kind', 'goal-approval', '--goal', g, '--question', 'Approve?', '--recommendation', 'Approve', '--links', JSON.stringify([{ title: 'design', path: 'docs/devteam/project/designs/x.md', ref: 'main' }])]))];
}
test('a goal decided on its question: the decision, the answer and the thread are saved in one hold', async () => {
  const [g, q] = asked('Asked');
  const t = first(F.owner(['thread', 'new', 'Why?', '--subject', item(`question:${q}`)]));
  const r = await command(['goal', 'decide', g, 'refine', '--notes', 'shorter'], {}, { at: 'nothing' }).end;
  saved(r, new RegExp(`resolved ${t}: Answered: Refine — shorter`));
  assert.deepEqual(r.order, ['guard']);
  assert.equal(sets(q, 'answer')[0].answer, 'Refine — shorter');
});

test('one answer applied by two goal set commands released together changes the goal once', async () => {
  const g = ready('One use'), q = first(F.sup(['ask', '--class', 'goal-change', '--goal', g, '--change', '{"priority":9}', '--question', 'Move it to 9?', '--recommendation', 'Yes', '--stake', '1', '--urgency', '1']));
  F.owner(['answer', q, 'Yes']);
  // the first holds the answer's own lock until it ends, so the other is let go only once it has it
  const one = ['goal', 'set', g, '--approved', q], c = command(one, SUP), d = command(one, SUP);
  await Promise.race([c.paused(), d.paused()]);
  c.go(); d.go();
  const ends = (await Promise.all([c.end, d.end])).sort((x, y) => x.status - y.status);
  saved(ends[0]);
  refused(ends[1], /already authorised a change/);
  assert.equal(sets(g, 'priority').length, 1);
});

test('an order that lands while another waits is counted from: no two goals end in one place', async () => {
  const [a, b, c] = ['Order A', 'Order B', 'Order C'].map((x) => newGoal(x));
  F.owner(['goal', 'order', a, b, c]);
  saved(await between(['goal', 'order', a], {}, () => F.owner(['goal', 'order', c, b, a])));
  const place = (g) => sets(g, 'priority').at(-1).priority;
  assert.deepEqual([a, c, b].map(place), [1, 2, 3], "the later order on top, the rest in the other's");
  // one it names is let go meanwhile
  const n = sets(a, 'priority').length;
  refused(await between(['goal', 'order', a, b], {}, () => F.owner(['goal', 'decide', b, 'let-go'])), new RegExp(`goal order: .*${b}`));
  assert.equal(sets(a, 'priority').length, n);
});

test("the owner's park that lands first is not lifted by the supervisor's drain", async () => {
  const g = ready('Held');
  refused(await between(['goal', 'hold', g, 'drain', '--reason', 'later', '--for', 'external:them', '--until', new Date(Date.now() + 86400000).toISOString().slice(0, 10)], SUP, () => F.owner(['goal', 'hold', g, 'park', '--owner'])), /goal hold: /);
  assert.deepEqual(sets(g, 'hold').map((l) => l.hold.mode), ['park']);
});

test('a hand check is refused once the goal-met question that would not list it is open', async () => {
  const g = atTarget('By hand', 'by-hand');
  refused(await between(['goal', 'hand-check', g, '--what', 'the page opens', '--steps', 'open it'], SUP, () => askMet(g)), /is open and won't list it/);
  assert.equal(lines().filter((l) => l.kind === 'hand-check' && l.subject === g).length, 0);
});

// ---- a detail question, a rating, a reading ----
let details = 0;
const detail = () => first(F.sup(['ask', '--detail', '--ticket', 'web-01-price', '--question', ['Is the price bold on the plan card?', 'Does the header stay when the page scrolls?', 'Are the icons round in the side menu?'][details++], '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes']));

test("a new answer to a detail question that lands first is the one its record names", async () => {
  const q = detail();
  F.owner(['answer', q, 'Yes']);
  F.sup(['send', 'web-01-price', `the owner answered ${q}`]);
  const r = await between(['detail', q, '--applied-in', 'web-01-price'], SUP, () => F.owner(['answer', q, 'No, leave it']));
  // its worker was told of the first answer, not of this one
  refused(r, /tell its worker the owner's answer first/);
  assert.equal(lines().filter((l) => l.class === 'carry-answer' && l.detail?.q === q).length, 0);
});

test('one turn recorded as a new answer to two detail questions at the same moment settles one', async () => {
  const [a, b] = [detail(), detail()];
  for (const q of [a, b]) F.owner(['answer', q, 'Yes']);
  const t = first(F.owner(['thread', 'new', 'Two details', '--title', 'Two details']));
  F.sup(['thread', 'reply', t, 'These two.', '--refs', `question:${a}`, `question:${b}`, '--off-subject', 'both are about the card']);
  const u = first(F.owner(['thread', 'say', t, 'No to that']));
  const again = (q) => [['answer', q, 'No to that', '--from-turn', u], SUP];
  const [, lost] = await together(again(a), again(b));
  refused(lost, /already (settled|corrected)|one turn/);
  assert.equal([a, b].flatMap((q) => sets(q, 'corrected')).length, 1);
});

test('a rating of a question answered meanwhile is refused; so is a second reading of one answer', async () => {
  const ask = (w) => first(F.sup(['ask', '--reasons', 'missing-info', '--question', w, '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes', '--stake', '1', '--urgency', '1']));
  const q = ask('Do we show the yearly price first on the page?');
  refused(await between(['rate', q, '--stake', '2'], SUP, () => F.owner(['answer', q, 'yes please', '--in-words'])), new RegExp(`${q} is already answered`));
  assert.equal(sets(q, 'stake').length, 0);
  const read = [['answer', q, '--read', 'Yes', '--cite', 'yes please', '--class', 'owner-decision'], SUP];
  const [won, lost] = await together(read, read);
  refused(lost, new RegExp(`${q} is already read as "Yes"`));
  assert.deepEqual(won.order, ['guard'], 'the act and the reading in one hold');
  assert.equal(sets(q, 'reading')[0].reading.act, lines().filter((l) => l.type === 'act' && l.refs?.includes(q) && /^read the owner/.test(l.what))[0].id);
});

// ---- threads ----
const thread = (words) => first(F.owner(['thread', 'new', words, '--title', words]));

test("a reply, a proposal and the owner's words to a thread they resolved meanwhile are refused, and write nothing", async () => {
  for (const [args, role] of [[['reply', '--no-ask', 'x', '--', 'On it']], [['ready', '--outcome', 'done']], [['say', '--', 'And one more'], {}]].map(([a, r = SUP]) => [a, r])) {
    const t = thread(`About ${args[0]}`);
    const [sub, ...more] = args;
    refused(await between(['thread', sub, t, ...more], role, () => F.owner(['thread', 'resolve', t, '--outcome', 'never mind'])), new RegExp(`${t} is resolved`));
    assert.equal(lines().filter((l) => l.type === 'turn' && l.thread === t && l.op === 'new').length, 1, `${sub}: the first turn alone`);
    assert.equal(sets(t, 'ready').length, 0);
  }
});

test('two reopens of one thread, and one Send twice: each is taken once', async () => {
  const t = thread('Again'), send = 'c-0123456789abcdef';
  F.owner(['thread', 'resolve', t]);
  const [, lost] = await together([['thread', 'reopen', t]], [['thread', 'reopen', t]], { at: 'guard' });
  refused(lost, new RegExp(`${t} is open`));
  assert.equal(sets(t, 'status').filter((l) => l.status === 'open').length, 1);
  const both = [0, 1].map(() => command(['thread', 'say', t, `--client=${send}`, '--', 'Once'], {}));
  for (const c of both) await c.paused();
  for (const c of both) c.go();
  const ends = await Promise.all(both.map((c) => c.end));
  assert.deepEqual(ends.map((r) => r.status), [0, 0]);
  assert.equal(ends.filter((r) => /already taken: this Send/.test(r.out)).length, 1);
  assert.equal(lines().filter((l) => l.type === 'turn' && l.client === send).length, 1);
});

test("a supervisor's thread opens with its first words in one hold", async () => {
  const g = newGoal('Told');
  const r = await command(['thread', 'new', '--subject', item(`goal:${g}`), '--no-ask', 'news', '--', 'It is drafted.'], SUP, { at: 'nothing' }).end;
  saved(r);
  assert.deepEqual(r.order, ['thread-subject', 'guard']);
  assert.equal(lines().filter((l) => l.type === 'turn' && l.thread === first(r.out)).length, 1);
});

// ---- a later line that can't be written ----
const full = (args, role, fail) => command(args, role, { at: 'nothing', fail }).end;

test('a goal decided whose act or answer the disk refuses: it says what is saved, and what is not', async () => {
  const g = ready('Half held');
  const r = await full(['goal', 'hold', g, 'drain', '--reason', 'later', '--for', 'external:them', '--until', new Date(Date.now() + 86400000).toISOString().slice(0, 10)], SUP, '"class":"goal-hold"');
  saved(r, new RegExp(`${g} is draining`));
  assert.match(r.err, new RegExp(`${g}'s hold is saved \\(draining\\), but not the act that records it \\(ENOSPC\\)`));
  const m = atTarget('Half met', 'half-met'), q = askMet(m), s = await full(['goal', 'status', m, 'met'], {}, '"answer":"Yes"');
  saved(s, new RegExp(`^${m} is met$`, 'm'));
  assert.match(s.err, new RegExp(`${m} is met, but ${q} is still open: answer it Yes \\(ENOSPC\\)`));
});

test("a thread whose first words the disk refuses: the command fails, and says the thread is there and how to say them", async () => {
  const g = newGoal('Half opened');
  refused(await full(['thread', 'new', 'Lost words', '--subject', item(`goal:${g}`)], {}, '"text":"Lost words"'), /t-[\w-]+ is started, but your words were not written \(ENOSPC\): say them there/);
  const t = thread('Half reopened');
  F.owner(['thread', 'resolve', t]);
  refused(await full(['thread', 'reopen', t, 'More words'], {}, 'More words'), new RegExp(`${t} is reopened, but your words were not written \\(ENOSPC\\)`));
});
test("a supervisor's half-saved thread, and a half-saved move, name a command that finishes them", async () => {
  const g = newGoal('Asked in passing'), words = 'Which one do you prefer, round or square?';
  const r = await full(['thread', 'new', '--subject', item(`goal:${g}`), '--title', 'In passing', '--no-ask', 'rhetorical', '--', words], SUP, `"text":"${words}`);
  refused(r, new RegExp(`its first words were not written \\(ENOSPC\\): say them there \\(thread reply t-[\\w-]+ "<words>" --refs goal:${g} --no-ask "<why>"\\)`));
  const t = /t-[\w-]+/.exec(r.err)[0];
  F.sup(['thread', 'reply', t, words, '--refs', `goal:${g}`, '--no-ask', 'rhetorical']);
  const m = thread('Becomes a goal'), made = newGoal('Made of it');
  refused(await full(['thread', 'reply', m, 'Made it a goal.', '--made', `goal:${made}`], SUP, '"subject_was"'), new RegExp(`${m} was not moved to goal:${made} \\(ENOSPC\\): move it with another short reply \\(thread reply ${m} "<words>" --made goal:${made}\\)`));
  F.sup(['thread', 'reply', m, 'It is moved.', '--made', `goal:${made}`]);
  assert.equal(sets(m, 'subject').at(-1).subject.ref, `goal:${made}`);
});
test("a supervisor's thread on a subject already talked about names that thread first, whatever its words ask", async () => {
  const g = newGoal('Talked about'), t = first(F.owner(['thread', 'new', 'About it', '--subject', item(`goal:${g}`)]));
  refused(await command(['thread', 'new', '--subject', item(`goal:${g}`), '--title', 'Again', '--', 'Which one do you prefer, round or square?'], SUP, { at: 'nothing' }).end, new RegExp(`${t} is already open on this subject`));
  // and so does the most it may keep open: 20, written by hand and resolved again
  const many = (by, more) => { const at = new Date().toISOString(); fs.appendFileSync(path.join(F.logDir, `${by}-${at.slice(0, 7)}.jsonl`), Array.from({ length: 20 }, (_, i) => `${JSON.stringify({ v: 1, id: `t-20260101-0000001${10 + i}-supervisor`, type: 'thread', at, by, ...more })}\n`).join('')); };
  many('supervisor', { op: 'new', title: 'One of many', subject: { kind: 'item', ref: `goal:${F.goal}` } });
  try { refused(await command(['thread', 'new', '--subject', item(`goal:${newGoal('One too many')}`), '--title', 'Too many', '--', 'Which one do you prefer, round or square?'], SUP, { at: 'nothing' }).end, /\d+ threads you started are open/); } finally { many('owner', { op: 'set', status: 'resolved', outcome: 'done' }); }
});
test("the owner's words on a busy log are saved in the fourth round, and no terminal is asked under the guard", async () => {
  // with the responder on, where the owner's words go rests on whether its terminal is up
  const t = thread('On a busy log'), over = thread('Over for now'), busy = busyLog();
  const route = (text) => { const [l, ...more] = lines().filter((x) => x.type === 'turn' && x.text === text); assert.deepEqual(more, []); return [l.routed_to, l.delivered, l.routed_session]; };
  F.owner(['thread', 'say', thread('On a quiet log'), 'Words on a quiet log']);
  const quiet = route('Words on a quiet log');
  F.owner(['thread', 'resolve', over]);
  for (const args of [['say', t, 'Words on a busy log'], ['new', 'A thread on a busy log'], ['reopen', over, 'Back on a busy log']]) {
    const r = await command(['thread', ...args], {}, { at: 'nothing', busy }).end;
    saved(r);
    const holds = r.order.filter((x) => x === 'guard').length;
    assert.ok(holds >= 4, `${args[0]}: ${r.order.join(', ')}`);
    assert.ok(r.order.slice(0, r.order.indexOf('guard')).includes('tmux'), `${args[0]} asks a terminal before the guard: ${r.order.join(', ')}`);
    assert.ok(!r.order.includes('tmux under the guard'), `${args[0]}: ${r.order.join(', ')}`);
    assert.deepEqual(route(args.at(-1)), quiet, `${args[0]} goes where it would on a quiet log`);
  }
});
test('a note on an artifact is proposed on a busy log, and nothing is fetched under the guard', async () => {
  atTarget('A noted page', 'a-noted-page');
  const page = path.join(F.old, 'docs/devteam/project/artifacts/a-noted-page/index.html'), noted = F.g(['rev-parse', 'HEAD'], F.old).trim();
  // the noted copy's fingerprint, as the page sends it: each file's path and blob id
  const files = F.g(['ls-tree', '-r', 'HEAD:docs/devteam/project/artifacts/a-noted-page'], F.old).trim().split('\n').map((l) => l.split(/\s+/)).map(([, , oid, name]) => `${name}\0${oid}\n`);
  const fp = crypto.createHash('sha256').update(files.join('')).digest('hex');
  const t = first(F.owner(['thread', 'new', '--subject', JSON.stringify({ kind: 'artifact', slug: 'a-noted-page', fp, at: 'main', path: 'index.html', anchor: { selector: 'p', text: 'a-noted-page' } }), '--', 'Make it rounder']));
  assert.match(F.run(F.old, ['thread', 'ready', t, '--outcome', 'Rounder'], SUP).err, /main's copy is still the one the owner noted/);
  fs.appendFileSync(page, '<p>rounder</p>\n');
  F.g(['commit', '-qam', 'rounder'], F.old); F.g(['push', '-q', 'origin', 'main'], F.old);
  // no browser here, so its picture is a fixed one
  const shot = { stamp: '20260101-000000001', w: 10, h: 10, src: 'main', sha: noted, dirty: false, anchor: 'found', dark: false, sum: { light: 'a'.repeat(64) } };
  const lib = path.join(F.old, 'docs/devteam/scripts/lib/artifacts.mjs'), was = cliRead(fs.readFileSync, fs, lib, 'utf8'), pic = 'export const markShot = ';
  assert.equal(was.split(pic).length, 2);
  try {
    fs.writeFileSync(lib, was.replace(pic, `${pic}async () => ({ shot: ${JSON.stringify(shot)}, files: [], lines: [] }); export const realShot = `));
    // main goes back to the copy the owner noted once the third round has looked
    const r = await command(['thread', 'ready', t, '--outcome', 'Rounder'], SUP, { at: 'nothing', busy: busyLog(), third: `git -C ${F.old} push -qf origin ${noted}:main` }).end;
    assert.ok(r.order.filter((x) => x === 'guard').length >= 4, r.order.join(', '));
    assert.ok(!r.order.includes('fetch under the guard'), r.order.join(', '));
    saved(r);
    assert.equal(sets(t, 'ready').length, 1);
  } finally { fs.writeFileSync(lib, was); F.g(['push', '-qf', 'origin', 'HEAD:main'], F.old); }
});
test('one signed press used twice at once opens one thread', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'), port = 45161, home = path.join(F.base, 'press'), pub = path.join(home, 'key.pub');
  write(pub, publicKey.export({ type: 'spki', format: 'pem' })); write(path.join(F.old, 'docs/devteam/run/dashboard-port'), `${port}\n`);
  const body = Buffer.from(JSON.stringify({ title: 'Pressed', text: 'Pressed words' }));
  const h = ownerTurnSignature(privateKey.export({ type: 'pkcs8', format: 'pem' }), port, body, Date.now(), undefined, ['route:thread-new']);
  const stdin = JSON.stringify({ proof: { port, ts: h['x-devteam-gateway-ts'], nonce: h['x-devteam-gateway-nonce'], sig: h['x-devteam-gateway-sig'], body: body.toString('base64'), route: 'thread-new' } });
  const press = [['thread', 'new', '--title=Pressed', '--', 'Pressed words'], { HOME: home, DEVTEAM_BOX: 'off', DEVTEAM_PUBLIC_URL: 'https://box.example.com', DEVTEAM_GATEWAY_THREAD_KEY: pub, DEVTEAM_TURN_PROOF: 'stdin' }];
  const [, no] = await together(press, press, { stdin });
  refused(no, /that press was taken already; nothing was written/);
  assert.equal(lines().filter((l) => l.type === 'thread' && l.title === 'Pressed').length, 1);
});
test("the owner's no that lands while a lift of an earlier one is asked stops it", async () => {
  const settings = path.join(F.old, 'docs/devteam/project/settings.md');
  write(settings, cliRead(fs.readFileSync, fs, settings, 'utf8').replace('"resume_command":', `"remediations": { "restart-web": { "kind": "restart", "script": "project/remediations/restart.mjs", "sha": "${'a'.repeat(40)}" } }, "resume_command":`));
  F.g(['commit', '-qam', 'a remediation'], F.old); F.g(['push', '-q', 'origin', 'main'], F.old);
  const rem = ['--class', 'production-remediation', '--blocks', 'remediation:restart-web', '--recommendation', 'restart it'], t = thread('Restart it');
  const [q, later] = ['Restart web?', 'Restart web tonight?'].map((x) => first(F.sup(['ask', '--reasons', 'missing-info', '--question', x, ...rem])));
  F.owner(['answer', q, 'no']);
  const words = 'Restart it now, the fix is in.', u = F.say(t, words);
  refused(await between(['thread', 'ask', t, '--turn', u, '--question', 'Restart web again?', ...rem, '--owner-said', words], SUP, () => F.owner(['answer', later, 'no'])), new RegExp(`the turn is older than the owner's no \\(${later}`));
  assert.equal(lines().filter((l) => l.type === 'question' && l.thread === t).length, 0);
});

test('nothing is saved when the first line is refused, and the command says so', async () => {
  const g = newGoal('Not saved'), n = lines().length;
  refused(await full(['goal', 'decide', g, 'let-go'], {}, '"verdict":"let-go"'), /nothing was saved: ENOSPC/);
  assert.equal(lines().length, n);
});

// ---- the lists of what saves (log-engine@1 §6) ----
test('no list of what saves names a function that still waits for this ticket, or an exception made for it', () => {
  const dir = new URL('./fixtures/log-writers/', import.meta.url);
  const waiting = fs.readdirSync(dir).flatMap((f) => Object.entries(JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')).functions).filter(([, e]) => JSON.stringify(e).includes('kit-1561')).map(([name]) => `${f} ${name}`));
  assert.deepEqual(waiting, []);
});

// ---- found by the spec's review ----
test('a verdict that lands after a goal decide first read the goal, and before it looks again, stands', async () => {
  for (const [args, first1] of [[['refine', '--notes', 'shorter'], 'let-go'], [['approve', '--force'], 'let-go']]) {
    const g = newGoal(`Early ${args[0]}`);
    refused(await between(['goal', 'decide', g, ...args], {}, () => F.owner(['goal', 'decide', g, first1]), { at: 'look' }), new RegExp(`${g} was decided while this ran: ${first1}`));
    assert.deepEqual(sets(g, 'decision').map((l) => l.decision.verdict), [first1]);
  }
});

test('a goal restored twice is restored once', async () => {
  const g = newGoal('Restored');
  F.owner(['goal', 'decide', g, 'let-go']);
  const [, lost] = await together([['goal', 'decide', g, 'restore']], [['goal', 'decide', g, 'restore']]);
  refused(lost, /was decided while this ran: restore/);
});

test('a question asked in a thread: it and its turn in one hold, and none in a thread the owner resolved meanwhile', async () => {
  const ask = (t) => ['thread', 'ask', t, '--reasons', 'missing-info', '--question', 'Shall the header stay on every page?', '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes', '--stake', '1', '--urgency', '1'];
  const t = thread('Which header?');
  refused(await between(ask(t), SUP, () => F.owner(['thread', 'resolve', t, '--outcome', 'never mind'])), new RegExp(`${t} is resolved`));
  assert.equal(lines().filter((l) => l.type === 'question' && l.thread === t).length, 0);
  const u = thread('Which footer?'), r = await command(ask(u), SUP, { at: 'nothing' }).end;
  saved(r);
  assert.deepEqual(r.order, ['guard']);
  assert.equal(lines().filter((l) => l.type === 'turn' && l.thread === u && l.question === first(r.out)).length, 1);
});

test("a streamed reply's parts are taken under the guard: no process and no read of the log there, and a short wait", async () => {
  const t = thread('In parts');
  F.sup(['thread', 'reply', t, '--part', '1', 'One.']);
  const r = await command(['thread', 'reply', t, '--after-parts', 'Two.', '--no-ask', 'x'], SUP, { at: 'nothing', ps: true }).end;
  saved(r);
  assert.ok(r.order.includes('ps'), 'the pid is looked for');
  assert.equal(r.order.at(-1), 'guard', 'and before the guard');
  // the parts' own lock taken by another once the reply waits for the guard, and kept fresh, so it never counts as left
  // behind: the guard is held for the 3 s the wait may last and what the command does there, never the 15 s of any other
  F.owner(['thread', 'say', t, 'And then?']);
  F.sup(['thread', 'reply', t, '--part', '1', 'Three.']);
  const lock = path.join(F.old, 'docs/devteam/run/thread-working.json.lock'), n = lines().length;
  const c = command(['thread', 'reply', t, '--after-parts', 'Four.', '--no-ask', 'x'], SUP);
  await c.paused();
  fs.mkdirSync(lock);
  const fresh = setInterval(() => { try { fs.utimesSync(lock, new Date(), new Date()); } catch {} }, 500);
  try { c.go(); refused(await c.end, /could not be taken .*nothing was written, and they are kept; send it again/); } finally { clearInterval(fresh); fs.rmSync(lock, { recursive: true, force: true }); }
  const held = cliRead(fs.readFileSync, fs, path.join(F.old, 'docs/devteam/run/cache/saves.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.part === 'guard').at(-1).held_ms;
  assert.ok(held >= 3000 && held < 5000, `the guard was held for ${held} ms`);
  assert.equal(lines().length, n);
  F.sup(['thread', 'reply', t, '--after-parts', 'Four.', '--no-ask', 'x']);
  assert.match(lines().filter((l) => l.type === 'turn' && l.thread === t).at(-1).text, /Three\.[^]*Four\./);
});

test("the owner's newer words stop a question about the turn before them, and a reply written in parts for it", async () => {
  const t = thread('Which menu?'), u = lines().find((l) => l.type === 'turn' && l.thread === t).id;
  const about = ['thread', 'ask', t, '--turn', u, '--reasons', 'missing-info', '--question', 'Shall the menu stay?', '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes', '--stake', '1', '--urgency', '1'];
  refused(await between(about, SUP, () => F.owner(['thread', 'say', t, 'No wait, forget that'])), new RegExp(`the owner wrote in ${t} after ${u}`));
  F.sup(['thread', 'reply', t, '--part', '1', 'One.']);
  refused(await between(['thread', 'reply', t, '--after-parts', 'Two.', '--no-ask', 'x'], SUP, () => F.owner(['thread', 'say', t, 'Something new: please stop'])), new RegExp(`no parts of yours in ${t} for the owner's newest turn`));
  assert.equal(lines().filter((l) => l.type === 'question' && l.thread === t).length, 0);
  assert.equal(lines().filter((l) => l.type === 'turn' && l.thread === t && l.created_by !== 'owner' && l.by !== 'owner').length, 0);
});
test("two decisions asked about one turn of the owner's at the same moment: one is asked", async () => {
  const t = F.start(`planner:${FEAT}`, 'Keep it to two tiers'), q = first(F.pask('Should prices include tax?').out);
  const u = F.say(t, 'Yes, and drop the legacy table');
  F.sup(['withdraw', q, '--reason', 'test']);
  const ask = (...more) => [['thread', 'ask', t, '--turn', u, '--recommendation', 'Yes', ...more], SUP];
  const [r, no] = await together(ask('--kind', 'one-way-door', '--question', 'Drop the legacy table?'), ask('--kind', 'owner-decision', '--class', 'new-dependency', '--question', 'Add stripe-node as a dependency?'));
  refused(no, new RegExp(`${u} is already the source of ${first(r.out)}, and one owner turn is the source of at most one decision record`));
});
test("a supervisor's thread whose question the owner answers meanwhile is not started, when its words ask it again", async () => {
  const q = first(F.sup(['ask', '--goal', F.goal, '--reasons', 'missing-info', '--question', 'Round icons?', '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes', '--stake', '1', '--urgency', '1']));
  const args = ['thread', 'new', '--subject', item(`question:${q}`), '--title', 'Icons', '--', 'Which one do you prefer, round or square?'];
  refused(await between(args, SUP, () => F.owner(['answer', q, 'Yes'])), /these first words ask the owner something no Inbox question holds/);
  assert.equal(lines().filter((l) => l.type === 'thread' && l.subject?.ref === `question:${q}`).length, 0);
});
test("a worker's reply to a thread moved off its ticket meanwhile is refused", async () => {
  const t = first(F.owner(['thread', 'new', 'Is it on its way?', '--title', 'About the ticket', '--subject', item('ticket:web-01-price')]));
  const r = await between(['thread', 'reply', t, '--anyway', '--refs', 'ticket:web-01-price', '--', 'From the worker'], { DEVTEAM_ROLE: 'worker', DEVTEAM_TICKET: 'web-01-price' }, () => F.sup(['thread', 'reply', t, 'Made it a goal.', '--made', `goal:${newGoal('Made of it')}`, '--no-ask', 'x']));
  refused(r, /this thread isn't about your work/);
  assert.equal(lines().filter((l) => l.type === 'turn' && l.thread === t && l.text === 'From the worker').length, 0);
});
test("words a computer posts meanwhile are not recorded as the owner's from chat, on a question open or answered", async () => {
  const GRANT = { DEVTEAM_GRANT: JSON.stringify({ id: 'g-x', label: "Alex's laptop", owner_act: false }) };
  const open = first(F.sup(['ask', '--goal', F.goal, '--reasons', 'missing-info', '--question', 'Keep the price light?', '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes', '--stake', '1', '--urgency', '1'])), answered = first(F.sup(['ask', '--detail', '--ticket', 'web-01-price', '--question', 'Is the price light on the plan card?', '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes']));
  F.owner(['answer', answered, 'Yes']);
  // the last is stopped at the new answer's own save, which follows the look that finds the question answered
  for (const [q, words, skip] of [[open, 'No, keep the price dark on every plan card', 0], [answered, 'No, keep the price light on every plan card', 0], [answered, 'No, make the price larger on every plan card', 1]]) {
    refused(await between(['answer', q, words, '--from-chat', '--said', words], SUP, () => F.owner(['thread', 'new', words, '--title', `From the laptop, ${words}`], GRANT), { skip }), /a post from a computer is not the owner's ruling/);
    assert.equal(lines().filter((l) => l.id === q && l.op === 'set' && (l.said === words || l.corrected?.said === words)).length, 0);
  }
});
test('a reply that rests on an open handoff is refused once the handoff is settled', async () => {
  const t = thread('Handed over');
  F.sup(['thread', 'reply', t, 'Noted.', '--no-ask', 'x']);
  const h = first(F.run(F.old, ['send', 'supervisor', 'there is more to say here', '--kind', 'handoff', '--thread', t], { DEVTEAM_ROLE: 'responder' }).out);
  refused(await between(['thread', 'reply', t, 'Here is more on it.', '--no-ask', 'x'], SUP, () => F.sup(['send', 'web-01-price', 'taken care of', '--re', h])), new RegExp(`nothing in ${t} is waiting on you`));
});
test('a hand check of a goal let go meanwhile is not dropped', async () => {
  const g = ready('Let go with a check owed'), o = first(F.sup(['goal', 'hand-check', g, '--what', 'It opens', '--steps', 'Open it']));
  refused(await between(['goal', 'hand-check', g, '--drop', o, '--reason', 'no longer'], SUP, () => F.owner(['goal', 'decide', g, 'let-go'])), /recorded against a running goal/);
  assert.equal(lines().filter((l) => l.kind === 'hand-check-dropped' && l.subject === g).length, 0);
});
test('an order whose act the disk refuses is saved, and says so', async () => {
  const [a, b] = ['Act A', 'Act B'].map((x) => newGoal(x));
  const r = await full(['goal', 'order', b, a], {}, '"class":"goal-order"');
  saved(r);
  assert.match(r.err, /the order is saved, but not the act that records it \(ENOSPC\)/);
});

test("a Yes that can't have the Library's lock is refused in plain words, and can be given again", async () => {
  const h = atTarget('Holds the lock', 'holds-the-lock'), g = atTarget('Waits for it', 'waits-for-it'), q = askMet(g);
  const c = command(['goal', 'status', h, 'met']);
  await c.paused();
  const r = await command(['answer', q, 'Yes'], {}, { at: 'nothing', fast: true }).end;
  c.go();
  saved(await c.end);
  refused(r, /nothing was saved: another goal is being marked met, or Library items are being archived.*Send this again/);
  assert.equal(sets(q, 'answer').length, 0);
  // a lock that can't be made at all is not somebody else's, and its own words are said
  const holds = path.join(F.old, 'docs/devteam/run/log-holds');
  fs.renameSync(holds, `${holds}-kept`);
  fs.writeFileSync(holds, '');
  let bad;
  try { bad = F.run(F.old, ['goal', 'status', g, 'met']); } finally { fs.rmSync(holds); fs.renameSync(`${holds}-kept`, holds); }
  assert.equal(bad.status, 1);
  assert.match(bad.err, /nothing was saved: /);
  assert.doesNotMatch(bad.err, /another goal is being marked met/);
  F.owner(['answer', q, 'Yes']);
});

test("the owner's own impact for a goal that lands first is not replaced by the supervisor's", async () => {
  const g = ready('Impact'), d = first(F.sup(['goal', 'impact', g, '3', '--rationale', 'moves the number the strategy watches']));
  refused(await between(['goal', 'impact', g, '4', '--rationale', 'the project depends on it'], SUP, () => F.owner(['correct', d, '--reason', 'it is less', '--impact', '2'])), new RegExp(`the owner set ${g}'s impact to 2`));
  // with nobody else: each is refused before anything is warned of, and a goal let go before its rationale is asked for
  const alone = (...more) => command(['goal', 'impact', g, '4', ...more], SUP, { at: 'nothing' }).end;
  const owners = await alone('--rationale', 'the project depends on it');
  refused(owners, new RegExp(`the owner set ${g}'s impact to 2`));
  assert.doesNotMatch(owners.err, /warning/);
  refused(await alone(), /goal impact needs --rationale/);
  F.owner(['goal', 'decide', g, 'let-go']);
  refused(await alone(), new RegExp(`${g} is let go; its impact orders nothing now`));
  // let go meanwhile
  const h = ready('Impact, let go');
  refused(await between(['goal', 'impact', h, '3', '--rationale', 'moves a number'], SUP, () => F.owner(['goal', 'decide', h, 'let-go'])), new RegExp(`${h} is let go; its impact orders nothing now`));
  assert.equal(lines().filter((l) => l.type === 'decision' && l.refs?.includes(h)).length, 0);
});

test('a goal decided whose answer the disk refuses says how to answer it, and that works', async () => {
  const [g, q] = asked('Refined, not answered'), r = await full(['goal', 'decide', g, 'refine', '--notes', 'shorter'], {}, '"answer":"Refine');
  saved(r, new RegExp(`${g}: refine`));
  assert.match(r.err, new RegExp(`${q} is still open: .*running this same goal decide again, with every flag you gave it`));
  F.owner(['goal', 'decide', g, 'refine', '--notes', 'shorter']);
  assert.equal(sets(q, 'answer').length, 1);
});
test('a goal decided from chat on words a computer posts meanwhile is not decided', async () => {
  const [g, q] = asked('Decided from chat'), words = 'Refine it, the goal is far too wide for one month', GRANT = { DEVTEAM_GRANT: JSON.stringify({ id: 'g-x', label: "Alex's laptop", owner_act: false }) };
  refused(await between(['goal', 'decide', g, 'refine', '--notes', 'too wide', '--from-chat', '--said', words], SUP, () => F.owner(['thread', 'new', words, '--title', 'From the laptop, a goal'], GRANT)), /a post from a computer is not the owner's ruling/);
  assert.deepEqual([sets(g, 'decision').length, sets(q, 'answer').length], [0, 0]);
});

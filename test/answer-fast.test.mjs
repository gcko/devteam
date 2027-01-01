// A plain answer reads the log's index and never replays the log (kit-1560, log-engine@1 §7 and §8). Every case here is
// the kit's own cmdAnswer run twice from the same log, once with the index and once with this Node's SQLite hidden, and
// must do the same both times: the lines saved but for their ids and times, the words said, and the refusal. Most run
// in this process, which counts each full replay (readLog.reads); the reply's order is a real command's, at the end.
import { privateTmp } from './lib/private-tmp.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'devteam', 'scripts', 'lib');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'answer-fast-')));
const home = path.join(base, 'shop'), bin = path.join(base, 'bin');
for (const k of Object.keys(process.env)) if (/^(DEVTEAM_|GIT_|TMUX)/.test(k)) delete process.env[k];
fs.mkdirSync(bin);
// a stand-in for tmux, so no pane of anyone's is typed into: it has the supervisor's, %9, and notes what is typed there,
// and whether the index was there by then (0) or not (1)
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
case "$*" in
  *'#{pane_dead} '*) echo '0 node';;
  send-keys*Enter) test -e '${path.join(home, 'docs', 'devteam', 'run', 'cache', 'engine')}'; echo "$?" >> '${path.join(base, 'typed-when')}';;
  send-keys*) printf '%s\\n' "$*" >> '${path.join(base, 'typed')}';;
  load-buffer*) cat >> '${path.join(base, 'typed')}';;
  paste-buffer*) ;;
  *) exit 1;;
esac
`, { mode: 0o755 });
const typed = () => { try { return fs.readFileSync(path.join(base, 'typed'), 'utf8'); } catch { return ''; } };
const FOLDS = path.join(base, 'folds');
Object.assign(process.env, { HOME: base, PATH: `${bin}${path.delimiter}${process.env.PATH}`, DEVTEAM_BOX: 'off', DEVTEAM_HOME: home, DEVTEAM_PROJECT: path.join(home, 'docs', 'devteam', 'project'), DEVTEAM_OWN_KIT: '1', DEVTEAM_HUB_PORT: '4999', DEVTEAM_SUPERVISOR: '%9' });
const kitDir = path.join(home, 'docs', 'devteam'), committed = path.join(kitDir, 'project', 'log'), live = path.join(kitDir, 'run', 'log');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
put(path.join(committed, '.gitkeep'), '');
put(path.join(kitDir, 'project', 'settings.md'), '# Settings\n\n```json devteam\n{ "project": "shop", "components": {}, "gates": {} }\n```\n');
put(path.join(home, '.gitignore'), 'docs/devteam/run/\n');
fs.cpSync(path.resolve(lib, '..', '..', 'governance'), path.join(kitDir, 'governance'), { recursive: true });
fs.mkdirSync(live, { recursive: true });
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'a project');
after(() => { for (const d of [base, privateTmp]) if (d) fs.rmSync(d, { recursive: true, force: true }); });
process.chdir(home);
process.argv = [process.execPath, path.join(lib, '..', 'cli.mjs'), 'answer'];
const state = await import(path.join(lib, 'state.mjs'));
await state.init();
const mod = (f) => import(path.join(lib, f));
const { cmdAnswer, resolveQuestionThreads } = await mod('answers.mjs');
const { dropLogCache, logGet, notePlannerSeen, questionView, readLog, plannerDeadline, setLogCache: setPart } = await mod('log-sync.mjs');
const { setDieThrows } = await mod('base.mjs');
const { uploadsRoot } = await mod('hub/operator.mjs');
const { liveLogDir } = await mod('log.mjs');
const { engineRead, indexDir, loadSqlite, sqliteHasFix } = await mod('engine/index.mjs');
const { decideAndAppend } = await mod('engine/guard.mjs');
const { answerNotPlain, decideOnRead, partOfLog } = await mod('engine/answer.mjs');
assert.equal(liveLogDir(), live, 'the kit reads this project and no other');

// CI promises the index on Node 22.5 and later, the first with node:sqlite; an older one can't have it
const [MAJOR, MINOR] = process.versions.node.split('.').map(Number);
const PROMISED = !!process.env.CI && (MAJOR > 22 || (MAJOR === 22 && MINOR >= 5));
const NO_INDEX = loadSqlite() && sqliteHasFix(process.versions.sqlite) ? false : 'this Node has no node:sqlite with the fix the index needs';
const YN = [{ label: 'Yes' }, { label: 'No' }];
const SUP = 'supervisor', PLAN = 'plan-pricing';

// ---- the log, written by hand ----
let clock = Date.parse('2026-12-01T09:00:00.000Z');
const newId = (p, by) => { const at = new Date((clock += 1000)).toISOString(); return { id: `${p}-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-${by}`, at }; };
const append = (by, o) => fs.appendFileSync(path.join(live, `${by}-2026-12.jsonl`), `${JSON.stringify({ v: 1, ...o, by, ...(by === 'owner' ? { channel: 'cli' } : {}) })}\n`);
const add = (type, prefix, by, o) => { const { id, at } = newId(prefix, by); append(by, { id, type, op: 'new', at, ...o }); return id; };
const set = (id, type, by, o) => append(by, { id, type, op: 'set', at: newId('x', by).at, ...o });
let n = 0;
const ask = (o = {}, by = SUP) => add('question', 'q', by, { kind: 'owner-decision', question: `Question ${++n}, which way?`, choices: YN, recommendation: 'Yes', stake: 1, urgency: 1, ...o });
const askPlanner = () => ask({ kind: 'clarification', ticket: 'web-01-price', default: 'Yes', deadline: '2027-01-01T00:00:00.000Z' }, PLAN);
append(SUP, { id: 'pricing', type: 'feature', op: 'new', at: newId('x', SUP).at, title: 'Pricing', goals: [], stories: [] });
append(SUP, { id: 'web-01-price', type: 'ticket', op: 'new', at: newId('x', SUP).at, title: 'Price', feature: 'pricing' });
const thread = (ref, o = {}) => { const t = add('thread', 't', 'owner', { title: 'about it', subject: { kind: 'item', ref }, ...o }); add('turn', 'u', 'owner', { thread: t, text: 'Tell me more' }); return t; };

// ---- one answer, in this process ----
const snap = () => new Map(fs.readdirSync(live).filter((f) => f.endsWith('.jsonl')).map((f) => [f, fs.readFileSync(path.join(live, f))]));
const restore = (was) => { for (const f of fs.readdirSync(live)) if (f.endsWith('.jsonl') && !was.has(f)) fs.rmSync(path.join(live, f)); for (const [f, b] of was) fs.writeFileSync(path.join(live, f), b); };
const added = (was) => [...snap()].flatMap(([f, b]) => b.subarray(was.get(f)?.length ?? 0).toString('utf8').split('\n').filter(Boolean).map((l) => ({ file: f, ...JSON.parse(l) })));
const saves = () => { try { return fs.readFileSync(path.join(kitDir, 'run', 'cache', 'saves.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const real = process.getBuiltinModule;
const hideSqlite = (hidden) => { process.getBuiltinModule = hidden ? (m) => (m === 'node:sqlite' ? undefined : real.call(process, m)) : real; };
// The command as typed: words and flags. What it said, what it threw, the lines it saved, its timing line, and the
// full replays made before it returned, which is before its reply is sent
async function run(words, flags = {}, { index = true, role = null, fn = cmdAnswer } = {}) {
  const was = snap(), timed = saves().length, keys = typed().length;
  state.positional.splice(0, Infinity, ...words);
  for (const k of Object.keys(state.flags)) delete state.flags[k];
  Object.assign(state.flags, flags);
  if (role) process.env.DEVTEAM_ROLE = role;
  hideSqlite(!index);
  dropLogCache();
  setDieThrows(true);
  const said = [], write = [process.stdout.write, process.stderr.write], reads = readLog.reads ?? 0;
  let threw = null, folds;
  // the kit writes strings; the test runner's own reports are bytes, and go on
  [process.stdout, process.stderr].forEach((to, i) => { to.write = (t, ...more) => (typeof t === 'string' ? (said.push(t), true) : write[i].call(to, t, ...more)); });
  try { fn(); } catch (e) { threw = e.message; } finally { folds = (readLog.reads ?? 0) - reads; }
  const upTo = said.length;
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  [process.stdout.write, process.stderr.write] = write;
  setDieThrows(false);
  hideSqlite(false);
  delete process.env.DEVTEAM_ROLE;
  const decided = saves().slice(timed).filter((l) => l.part === 'decision');
  return { was, said: said.slice(0, upTo).join(''), later: said.slice(upTo).join(''), typed: typed().slice(keys), threw, folds, lines: added(was), decided, last: decided.at(-1) ?? null };
}
// Lines as they compare between two runs: no times, and each new id by its order
function plain(lines) {
  const ids = [...new Set(lines.filter((l) => l.op === 'new').map((l) => l.id))];
  const text = JSON.stringify(lines.map(({ at, ...l }) => (l.ready ? { ...l, ready: { ...l.ready, at: 0 } } : l)));
  return JSON.parse(ids.reduce((t, id, i) => t.replaceAll(id, `new-${i}`), text));
}
// One answer by both paths from the same log, which is left as the index's run made it; same in all they do
async function both(what, words, flags, more = {}) {
  const off = await run(words, flags, { ...more, index: false });
  restore(off.was);
  const on = await run(words, flags, more);
  assert.deepEqual(plain(on.lines), plain(off.lines), `${what}: the same lines`);
  assert.deepEqual([on.threw, on.said, on.typed], [off.threw, off.said, off.typed], `${what}: the same words, to the owner and to the supervisor`);
  assert.equal(off.last?.path, 'full', `${what}: the full replay without SQLite`);
  return { on, off };
}
const warm = () => { if (!NO_INDEX) assert.equal(engineRead({ ids: ['q-none'] }).path, 'index'); };
const fast = ({ on, off }, what) => {
  assert.equal(on.threw, null, `${what}: ${on.threw}`);
  if (NO_INDEX) return;
  assert.deepEqual([on.last.path, on.last.reason, on.folds], ['index', null, 0], `${what}: by the index, with no full replay`);
  assert.deepEqual([off.last.reason, off.folds], ['no-sqlite', 1], `${what}: the full replay reads the log once`);
  for (const k of ['read_ms', 'check_ms']) assert.ok(Number.isInteger(on.last[k]) && Number.isInteger(off.last[k]), `${what}: ${k} is recorded`);
};
const file = path.join(uploadsRoot(), '2026-12-01-0123456789abcdef01234567', 'plan.txt');
put(file, 'a file');
const now = (id) => { dropLogCache(); return readLog().objects.get(id); };

test('CI runs the tests below by the index, and not only without it', { skip: PROMISED ? false : 'only CI, on Node 22.5 or later, promises the index' }, () => assert.equal(NO_INDEX, false));

test('a plain answer: no full replay before its reply, and the same lines as with one', async (t) => {
  warm();
  const cases = {
    'a pick': [{}, [], { choice: 'Yes' }],
    'words': [{}, ['Neither, wait a week'], { 'in-words': true }],
    'words from the terminal': [{}, ['No'], {}],
    'a pick with words': [{}, ['but slowly'], { choice: 'No' }],
    'a standing rule': [{ rule_scope: 'project' }, [], { choice: 'Yes', rule: 'Always ask first' }],
    'files': [{}, ['see these'], { files: JSON.stringify([{ name: 'plan.txt', path: file, bytes: 6 }]) }],
    'words too long for one line': [{}, ['a long story '.repeat(900)], { 'in-words': true }],
    'an autonomy direction': [{ class: 'new-feature' }, [], { choice: 'Yes', autonomy: '1' }],
    'an owner action': [{ kind: 'owner-action', choices: undefined, recommendation: undefined }, [], { choice: 'Done' }],
    'an open detail question': [{ detail: true }, [], { choice: 'No' }],
  };
  for (const [what, [o, words, flags]] of Object.entries(cases)) await t.test(what, async () => {
    const q = ask(JSON.parse(JSON.stringify(o)));
    const r = await both(what, [q, ...words], flags);
    fast(r, what);
    assert.equal(questionView(now(q)).status, 'answered');
  });
  await t.test('its threads', async () => {
    const q = ask(), open = thread(`question:${q}`), done = thread(`question:${q}`), other = thread(`question:${ask()}`);
    set(done, 'thread', 'owner', { status: 'resolved', outcome: 'settled' });
    const r = await both('its threads', [q], { choice: 'Yes' });
    fast(r, 'its threads');
    assert.deepEqual(r.on.lines.filter((l) => l.type === 'thread').map((l) => [l.id, l.status, l.outcome]), [[open, 'resolved', 'Answered: Yes']], `only the open one, and never ${other}`);
  });
  await t.test('what it settles', async () => {
    const a = ask(), b = ask(), q = ask({ stake: 3, settles: [a, b], settles_if: 'Yes' });
    set(b, 'question', SUP, { status: 'withdrawn', reason: 'moot' });
    const r = await both('what it settles', [q], { choice: 'Yes' });
    fast(r, 'what it settles');
    assert.match(r.on.typed, new RegExp(`it settles 1 open question \\(${a}\\)`));
  });
  await t.test('one its default had answered', async () => {
    const q = ask({ default: 'Yes', deadline: '2026-12-01T09:30:00.000Z' });
    set(q, 'question', SUP, { status: 'defaulted' });
    fast(await both('defaulted', [q], { choice: 'No' }), 'defaulted');
  });
  await t.test("a planner's: whether it is at work is looked up after the reply", async () => {
    const q = askPlanner();
    assert.ok(now(q), 'the log has it');
    const r = await both("a planner's", [q], { choice: 'Yes' });
    fast(r, "a planner's");
    assert.match(r.on.typed, new RegExp(`answer ${q} from owner\\] .*; ${PLAN} asked it and isn't at work`), 'told after the reply');
    // and one the supervisor's kit has seen, as it has nearly all of them: its default's deadline runs from then
    const seen = askPlanner();
    dropLogCache();
    process.env.DEVTEAM_ROLE = SUP;
    try { assert.ok(notePlannerSeen().q[seen], 'seen'); } finally { delete process.env.DEVTEAM_ROLE; }
    fast(await both("a planner's, seen", [seen], { choice: 'Yes' }), "a planner's, seen");
    // and one let go by an answer to another, which moves that deadline and nothing else
    const held = askPlanner(), other = ask(), th = thread(`question:${held}`);
    dropLogCache();
    process.env.DEVTEAM_ROLE = SUP;
    try { notePlannerSeen(); } finally { delete process.env.DEVTEAM_ROLE; }
    const u = add('turn', 'u', 'owner', { thread: th, text: 'Yes' });
    // a minute from now: after it was first seen, or its deadline would stay as it was
    append('owner', { id: other, type: 'question', op: 'set', at: new Date(Date.now() + 60000).toISOString(), answer: 'Yes', said: 'Yes', turn: u, rebind: 'it was about the other' });
    const whole = [now(held), plannerDeadline(held)][1];
    setPart(partOfLog([held], [[held, readLog().objects.get(held)]]));
    assert.notEqual(plannerDeadline(held), whole, 'the index gives it another deadline');
    fast(await both("a planner's, let go", [held], { choice: 'Yes' }), "a planner's, let go");
  });
});

test('each kind that keeps the full path is answered by it, as today', async (t) => {
  warm();
  const sup = { role: SUP };
  const secrets = [{ name: 'API_KEY', sink: 'env:.env.local' }];
  const kinds = {
    'a review': [{ kind: 'review', review: { page: 'p.html', sha256: '0'.repeat(64), at: 'main' } }, ['too short'], { decline: true }],
    'a goal approval': [{ kind: 'goal-approval', goal: 'g-20261201-090000000-supervisor' }, ['Yes'], {}],
    'a goal met': [{ class: 'goal-met' }, [], { choice: 'No' }],
    'a secret': [{ kind: 'owner-action', secrets, choices: undefined, recommendation: undefined }, [], { choice: "Can't right now" }],
    "a sensor's token": [{ kind: 'owner-action', sensor: 'errors', choices: undefined, recommendation: undefined }, ["Don't use this sensor"], {}],
    'a recurring edit': [{ class: 'recurring-edit' }, [], { choice: 'No' }],
    'findings to set aside': [{ acks: { kind: 'stale-worker', subject: 'kit-1' } }, [], { choice: 'No' }],
  };
  for (const [what, [o, words, flags]] of Object.entries(kinds)) await t.test(what, async () => {
    const q = ask(JSON.parse(JSON.stringify(o)));
    assert.ok(now(q), 'the log has it');
    assert.equal(answerNotPlain(now(q)), true);
    const { on, off } = await both(what, [q, ...words], flags);
    if (!NO_INDEX) assert.deepEqual([on.last.path, on.last.reason, on.folds >= 1, off.last.reason], ['full', 'not-plain', true, 'no-sqlite'], what);
  });
  await t.test('a new answer to an answered detail question', async () => {
    const q = ask({ detail: true });
    await run([q], { choice: 'Yes' });
    const { on } = await both('again', [q, 'No, after all'], {});
    assert.match(on.said, /again/);
    if (!NO_INDEX) assert.equal(on.last.reason, 'not-plain');
  });
  await t.test('words from chat, and from a turn', async () => {
    const chat = ask(), turn = ask(), th = thread(`question:${turn}`);
    add('turn', 'u', SUP, { thread: th, text: 'Shall we?', refs: [`question:${turn}`] });
    const u = add('turn', 'u', 'owner', { thread: th, text: 'Yes' });
    for (const [what, words, flags] of [['chat', [chat, 'Yes'], { 'from-chat': true, said: 'yes please' }], ['a turn', [turn, 'Yes'], { 'from-turn': u }]]) {
      const { on, off } = await both(what, words, flags, sup);
      assert.equal(on.threw, null, on.threw);
      assert.deepEqual([on.last.reason, off.last.reason], ['not-plain', 'not-plain'], `${what}: the index isn't asked`);
    }
  });
});

test('every refusal of a plain answer is made on both paths, in the same words', async (t) => {
  warm();
  const long = 'x'.repeat(200001);
  const linked = { links: [{ artifact: 'gone-page', at: 'main', sha256: '0'.repeat(64) }] };
  const cases = {
    'no such question': [null, ['Yes'], {}, /^no question q-20260101-000000000-supervisor$/],
    'already answered': [{}, ['Yes'], {}, /is already answered: "No" \(the owner, /, (q) => set(q, 'question', 'owner', { answer: 'No' })],
    'already withdrawn': [{}, ['Yes'], {}, /is already withdrawn: "moot" \(the supervisor, /, (q) => set(q, 'question', SUP, { status: 'withdrawn', reason: 'moot' })],
    'a pick it has not': [{}, [], { choice: 'Maybe' }, /is not one of .*'s choices \(Yes, No\)/],
    'changed since it was seen': [{}, ['Yes'], { seen: '0123456789abcdef' }, /changed since you saw it/],
    'a linked page that is gone': [linked, ['Yes'], {}, /no longer available; ask again/],
    'a result for no review': [{}, [], { 'review-result': 'r.json' }, /answer a review question; .* is owner-decision/],
    'sent back, and no review': [{}, ['why'], { decline: true }, /answer a review question; .* is owner-decision/],
    'autonomy with no class': [{}, ['Yes'], { autonomy: '1' }, /has no ladder class/],
    'autonomy that is no rung': [{ class: 'production-remediation' }, ['Yes'], { autonomy: '7' }, /--autonomy is 1 \(ask\)/],
    'autonomy over the ceiling': [{ class: 'production-remediation' }, ['Yes'], { autonomy: '3' }, /has a ceiling of rung/],
    'words too long to keep': [{}, [long], { 'in-words': true }, /^That is too long to keep: 200,001 bytes/],
    'a rule too long beside it': [{}, ['Yes'], { rule: 'r'.repeat(5000) }, /standing rule is too long to keep beside this answer/],
    'a rule the log refuses': [{}, ['Yes'], { rule: 'Ask first', 'rule-scope': 'class:nonsense class' }, /could not be answered with that standing rule/],
  };
  for (const [what, [o, words, flags, re, then]] of Object.entries(cases)) await t.test(what, async () => {
    const q = o ? ask(o) : 'q-20260101-000000000-supervisor';
    then?.(q);
    if (o) assert.ok(now(q), 'the log has it');
    const { on } = await both(what, [q, ...words], flags);
    assert.match(on.threw ?? `answered: ${on.said}`, re);
    assert.deepEqual(on.lines, [], 'and nothing is saved');
    if (!NO_INDEX) assert.deepEqual([on.last.path, on.folds], ['index', 0], 'refused by the index alone');
  });
});

test('the thread of a question another command answered is resolved by the index too', async () => {
  warm();
  const q = ask(), th = thread(`question:${q}`);
  const r = await both('its thread', [q], {}, { fn: () => resolveQuestionThreads(q, 'Yes', 'owner') });
  fast(r, 'its thread');
  assert.deepEqual(r.on.lines.map((l) => [l.type, l.op, l.status ?? l.kind]), [['thread', 'set', 'resolved'], ['observation', 'new', 'thread-resolved']]);
  assert.equal(r.on.lines[0].id, th);
  // the kinds that commands other than answer do answer, none of them a plain answer's
  for (const [what, o] of Object.entries({ 'a goal met': { class: 'goal-met' }, 'a goal approved': { kind: 'goal-approval' }, 'secrets posted': { kind: 'owner-action', secrets: ['API_KEY'] } })) {
    const id = ask(o), on = thread(`question:${id}`);
    assert.ok(answerNotPlain(now(id)), what);
    const k = await both(what, [id], {}, { fn: () => resolveQuestionThreads(id, 'Yes', 'owner') });
    fast(k, what);
    assert.equal(k.on.lines[0].id, on, what);
  }
});

test("a thread the supervisor proposes to resolve is read in the whole log, whose last line of the supervisor's marks what the owner wrote since", async () => {
  warm();
  const q = ask(), th = thread(`question:${q}`), u = add('turn', 'u', 'owner', { thread: th, text: 'Yes' }), cursor = path.join(kitDir, 'run', 'owner-cursor.json');
  const marks = [];
  const fn = () => { fs.rmSync(cursor, { force: true }); resolveQuestionThreads(q, null, 'supervisor', { turn: { id: u, thread: th, said: 'Yes' } }); marks.push(JSON.parse(fs.readFileSync(cursor, 'utf8')).floor); };
  const { on } = await both('proposed', [q], {}, { fn, role: SUP });
  assert.equal(on.threw, null, on.threw);
  assert.deepEqual([on.last.path, on.last.reason], ['full', 'not-plain']);
  assert.equal(marks[0], marks[1], 'the same mark by both');
});

test('what a read left out is never taken for not there: the answer is decided again on the whole log', () => {
  const a = ask(), b = ask();
  const part = partOfLog([a, 'q-none'], [[a, { id: a, type: 'question' }]]);
  assert.deepEqual([part.objects.get(a).id, part.objects.get('q-none'), part.objects.has('q-none')], [a, undefined, false]);
  for (const f of [() => part.objects.get(b), () => part.objects.has(b), () => part.objects.size, () => [...part.objects], () => part.objects.values(), () => part.objects.keys(), () => part.objects.entries(), () => part.objects.forEach(() => {}), () => part.lines, () => part.byType]) assert.throws(f, { code: 'NOT_READ' });
  const seen = [], was = saves().length;
  const parts = (load) => ({ outside: () => '', watch: () => false, by: 'owner', read: () => { const { path: p, reason } = load(); return { state: p, path: p, reason }; }, check: (p) => { seen.push([p, logGet(b)?.id]); }, lines: () => [] });
  hideSqlite(false);
  dropLogCache();
  const got = decideOnRead((load) => decideAndAppend(parts(load)), () => { setPart(part); return { objects: part.objects, path: 'index', reason: null }; });
  assert.deepEqual([seen, got.path, got.reason], [[['full', b]], 'full', 'error']);
  assert.deepEqual(saves().slice(was).filter((l) => l.part === 'decision').map((l) => [l.path, l.reason]), [['index', null], ['full', 'error']]);
});

// ---- the command itself ----
const HOOK = path.join(base, 'hook.mjs');
// notes the reply in the file each full replay is noted in, and whether the index was there by then
fs.writeFileSync(HOOK, `import fs from 'node:fs'; import path from 'node:path';
const { writeSync } = fs, dir = ${JSON.stringify(path.join(kitDir, 'run', 'cache', 'engine'))};
const { readFileSync } = fs; let gone = false;
fs.readFileSync = (f, ...a) => { if (gone && /[.]jsonl$/.test(String(f))) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); return readFileSync(f, ...a); };
fs.writeSync = (fd, ...a) => { if (fd === 3) gone = !!process.env.BLIND; if (fd === 3) fs.appendFileSync(process.env.DEVTEAM_TEST_FOLD_TRACE, JSON.stringify({ fold: 'reply', index: fs.existsSync(dir) }) + '\\n'); return writeSync(fd, ...a); };`);
// page: started as the dashboard starts it
const command = (args, { page = true, blind = false } = {}) => new Promise((resolve) => {
  fs.rmSync(FOLDS, { force: true });
  const p = spawn(process.execPath, [path.join(lib, '..', 'devteam.mjs'), ...args], { cwd: home, env: { ...process.env, DEVTEAM_HOME: home, ...(blind ? { BLIND: '1' } : {}), ...(page ? { DEVTEAM_CHANNEL: 'dashboard', DEVTEAM_REPLY_FD: '3' } : {}), DEVTEAM_TEST_FOLD_TRACE: FOLDS, NODE_OPTIONS: `--import=${HOOK}` }, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
  let reply = '', err = '';
  p.stdio[3].on('data', (d) => { reply += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.stdout.resume();
  p.on('close', (code) => resolve({ code, err, reply: reply && JSON.parse(reply).out, trace: (fs.existsSync(FOLDS) ? fs.readFileSync(FOLDS, 'utf8') : '').split('\n').filter(Boolean).map((l) => JSON.parse(l)) }));
});

test('an answer that finds no index replays the log as before, and builds the index once its reply is sent', { skip: NO_INDEX }, async () => {
  fs.rmSync(path.join(kitDir, 'run', 'cache', 'engine'), { recursive: true, force: true });
  const q0 = ask(), q = ask(), q2 = ask();
  let r = await command(['answer', q0, '--choice', 'Yes'], { page: false });
  assert.deepEqual([r.code, r.trace.map((x) => x.fold), indexDir()], [0, ['read'], null], 'at a terminal: as before, and the prompt is back with no index built');
  r = await command(['answer', q, '--choice', 'Yes']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.reply, new RegExp(`answered ${q}`));
  assert.deepEqual(r.trace.map((x) => [x.fold, x.index]), [['read', undefined], ['reply', false]], 'one full replay, the reply, and no index until then');
  assert.deepEqual([saves().at(-1).path, saves().at(-1).reason], ['full', 'no-index-yet']);
  assert.ok(indexDir(), 'built');
  r = await command(['answer', q2, '--choice', 'Yes']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.trace.map((x) => x.fold), ['reply'], 'the next one replays nothing');
  assert.deepEqual([saves().at(-1).path, saves().at(-1).command], ['index', 'answer']);
  // a planner's: who is told is looked up in the whole log, once the reply is sent, and they are told
  const q3 = askPlanner(), keys = typed().length;
  r = await command(['answer', q3, '--choice', 'Yes']);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.trace[0].fold, 'reply', 'the reply first');
  const q4 = askPlanner(), sent = typed().slice(keys);
  r = await command(['answer', q4, '--choice', 'Yes'], { blind: true });
  assert.deepEqual([r.code, r.reply?.trim()], [0, `answered ${q4}`], 'the log unreadable once the reply is sent');
  assert.match(r.err, new RegExp(`${q4}'s answer is saved\\. Not done after it: tell-asker \\(telling who waits on it: .*\\)`));
  assert.match(sent, new RegExp(`answer ${q3} from owner\\] .*; ${PLAN} asked it and isn't at work`));
  // and with no index: they are told before one is built, which takes longer than the answer did
  fs.rmSync(path.join(kitDir, 'run', 'cache', 'engine'), { recursive: true });
  const q5 = askPlanner(), when = path.join(base, 'typed-when');
  fs.rmSync(when, { force: true });
  r = await command(['answer', q5, '--choice', 'Yes']);
  assert.equal(r.code, 0, r.err);
  assert.match(typed(), new RegExp(`answer ${q5} from owner`));
  assert.deepEqual([[...new Set(fs.readFileSync(when, 'utf8').trim().split('\n'))], !!indexDir()], [['1'], true], 'told first, then built');
});

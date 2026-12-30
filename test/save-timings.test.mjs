// metrics reads the timing lines each save leaves (log-engine@1 §9): how long saves took by step, the path their
// decisions read by and why, and a finding for a hold over 2 s and for a full replay over 45 s. The lines are
// written by hand in the contract's shape, but for the last test's, which real commands leave.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture, json } from './lib/kit.mjs';
import { REASONS, shapeErrors } from './lib/log-engine-fake.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' }, H = 3600000;
const F = fleetFixture('save-timings', { home: true });
after(() => F.done());
const RUN = path.join(F.old, 'docs/devteam/run'), CACHE = path.join(RUN, 'cache');
const NOW = path.join(CACHE, 'saves.jsonl'), OLD = path.join(CACHE, 'saves.old.jsonl');
const clear = () => { for (const f of [NOW, OLD]) fs.rmSync(f, { recursive: true, force: true }); };
beforeEach(clear);
const metrics = (...args) => json(F.ok(F.old, ['metrics', '--json', ...args], SUP));
const found = (m) => m.findings.filter((f) => /^save-/.test(f.kind)).map((f) => [f.severity, f.kind, f.subject]).sort();

let n = 0;
const id = () => `s-${(++n).toString(16).padStart(16, '0')}`;
const put = (lines, file = NOW) => { fs.mkdirSync(CACHE, { recursive: true }); fs.appendFileSync(file, lines.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join('')); };
// a line of each part, as the contract has it
const made = (l) => { assert.deepEqual(shapeErrors('timing', l), [], JSON.stringify(l)); return l; };
const base = (save, part, o, ago) => ({ v: 1, at: new Date(Date.now() - ago).toISOString(), command: 'answer', save, part, ...o });
const guard = (save, o = {}, ago = H) => made(base(save, 'guard', { outcome: 'saved', wait_ms: 1, write_ms: 1, held_ms: 2, lines: 1, long: false, ...o }, ago));
const decision = (save, o = {}, ago = H) => made(base(save, 'decision', { path: 'index', reason: null, read_ms: 1, check_ms: 1, rounds: 1, ...o }, ago));
const action = (save, o = {}, ago = H) => made(base(save, 'action', { spare: true, start_ms: 1, reply_ms: 1, ...o }, ago));
const full = (reason) => ({ path: 'full', reason });
const none = { outcome: 'nothing', lines: 0 };

test('T1 p50 and p95 of each step, over saves', () => {
  // 20 saves, the nth taking n times each step's own unit; the last asked for the guard twice
  for (let i = 1; i <= 20; i++) {
    const s = id();
    put([...(i === 20 ? [guard(s, { ...none, wait_ms: 150, write_ms: 0 })] : []), guard(s, { wait_ms: 10 * i - (i === 20 ? 150 : 0), write_ms: 2 * i }), decision(s, { read_ms: 100 * i, check_ms: 3 * i }), action(s, { start_ms: 5 * i, reply_ms: 200 * i })]);
  }
  const { saves } = metrics();
  assert.equal(saves?.count, 20, 'metrics --json has saves');
  const step = (unit) => ({ p50_ms: 10 * unit, p95_ms: 19 * unit, saves: 20 });
  assert.deepEqual(saves.steps, { start: step(5), wait: step(10), read: step(100), check: step(3), write: step(2), reply: step(200) });
});

test('T2 a step is counted over the saves that had it', () => {
  put([guard(id(), { wait_ms: 7 })]);
  const { saves } = metrics();
  const without = { p50_ms: null, p95_ms: null, saves: 0 };
  assert.deepEqual(saves.steps, { start: without, wait: { p50_ms: 7, p95_ms: 7, saves: 1 }, read: without, check: without, write: { p50_ms: 1, p95_ms: 1, saves: 1 }, reply: without });
  assert.deepEqual([saves.count, saves.paths, saves.by_command], [1, { index: 0, full: 0 }, []]);
});

test('T3 the path taken, and the reason for each full one, by command', () => {
  const save = (o, command = 'answer') => { const s = id(); put([guard(s), { ...decision(s, o), command }]); };
  // every reason the contract has is said as it is
  for (const r of REASONS) save(full(r));
  assert.deepEqual(metrics().saves.by_command.map((x) => x.reason).sort(), [...REASONS].sort(), 'each of the contract\'s reasons');
  clear();
  save({}); save({}); save({}); save(full('not-plain')); save(full('no-index-yet')); save(full('no-index-yet')); save(full('no-index-yet'), 'thread reply');
  const { saves } = metrics();
  assert.deepEqual(saves.paths, { index: 3, full: 4 });
  assert.deepEqual(saves.by_command, [
    { command: 'answer', path: 'index', reason: null, saves: 3 },
    { command: 'answer', path: 'full', reason: 'no-index-yet', saves: 2 },
    { command: 'answer', path: 'full', reason: 'not-plain', saves: 1 },
    { command: 'thread reply', path: 'full', reason: 'no-index-yet', saves: 1 },
  ], 'the reason for each full one');
});

test('T4 a decision made again on the whole log is one save, and one that saved nothing is none', () => {
  const page = id();
  put([decision(page, { read_ms: 5 }), guard(page), decision(page, { ...full('error'), read_ms: 400 }), action(page)]); // from the page: one id
  const again = id();
  put([decision(id()), guard(again), decision(again, full('error'))]); // from a terminal: two
  const moved = id();
  put([guard(moved, none), decision(moved)]); // refused under the guard
  put([guard(id(), { outcome: 'timeout', lines: 0, wait_ms: 20000 })]);
  put([action(id())]);
  const part = id();
  put([guard(part, { outcome: 'failed', lines: 1 })]); // cut short, with its deciding line on disk
  const { saves } = metrics();
  assert.equal(saves.count, 3, 'only what saved a line counts');
  assert.deepEqual(saves.by_command, [{ command: 'answer', path: 'full', reason: 'error', saves: 2 }], 'a decision made again is one save, and full');
  assert.equal(saves.steps.read.p95_ms, 405, 'both reads of the page\'s save');
  assert.equal(saves.steps.wait.p95_ms, 1);
});

test('T4b a save that read the whole log for two reasons gives the last, whichever file it is in', () => {
  const s = id();
  put([decision(s, full('error'), H), guard(s)]);
  put([decision(s, full('not-plain'), 2 * H)], OLD);
  assert.deepEqual(metrics().saves.by_command, [{ command: 'answer', path: 'full', reason: 'error', saves: 1 }]);
});

test('T5 no lines, or none that can be read: metrics reads as before', () => {
  assert.equal('saves' in metrics(), false, 'no file');
  fs.mkdirSync(NOW, { recursive: true });
  assert.equal('saves' in metrics(), false, 'a folder in its place');
  put([guard(id())], OLD);
  assert.equal(metrics().saves.count, 1, 'and the other file is still read');
});

test('T6 both files are read, a line in both once, and a line that is no timing line is skipped', () => {
  const twice = guard(id());
  put([twice, guard(id())], OLD);
  const odd = { ...guard(id()), later: 'field' };
  put([twice, '', '{"v":1,"at":"20', 'null', '[]', { ...guard(id()), v: 2 }, { ...guard(id()), at: 'soon' }, { ...guard(id()), save: 7 }, odd, { ...guard(id()), wait_ms: '9000' }]);
  const { saves } = metrics();
  assert.equal(saves.count, 4);
  assert.deepEqual(saves.steps.wait, { p50_ms: 1, p95_ms: 1, saves: 3 }, 'a time that is no number is left out');
});

test('T6b a field that is no text, and throws when it is read as one, is passed over', () => {
  const bad = { toString: 1 }, s = id();
  put([{ ...guard(id()), at: bad }, { ...guard(s, { held_ms: 2500 }), command: bad }, { ...decision(s), path: bad }, { ...guard(id()), lines: bad }]);
  const m = metrics();
  assert.equal(m.saves.count, 1);
  assert.deepEqual(found(m).map((f) => f[2]), ['kit']);
  assert.deepEqual(m.saves.paths, { index: 0, full: 0 });
});

test('T7 --since counts the saves from then on', () => {
  put([guard(id(), {}, 72 * H), guard(id(), {}, H)]);
  assert.equal(metrics().saves.count, 2);
  assert.equal(metrics('--since', new Date(Date.now() - 48 * H).toISOString().slice(0, 10)).saves.count, 1);
  // a save across the moment is counted whole when it wrote after it, and not at all when it wrote before
  const at = new Date(Date.now() - 48 * H), day = Date.now() - Date.parse(at.toISOString().slice(0, 10)), s = id(), before = id();
  put([decision(s, { read_ms: 70 }, day + 1000), guard(s, {}, day - 1000), guard(before, {}, day + 1000), decision(before, { read_ms: 90 }, day - 1000)]);
  const { saves } = metrics('--since', at.toISOString().slice(0, 10));
  assert.deepEqual([saves.count, saves.steps.read], [2, { p50_ms: 70, p95_ms: 70, saves: 1 }], 'a save is cut whole');
});

test('T8 a hold over 2 s raises save-held-long, one a command, for a day', () => {
  put([guard(id(), { held_ms: 2000 }), guard(id(), { held_ms: 60000 }, 25 * H)]);
  assert.deepEqual(found(metrics()), [], 'at 2 s, and a day ago');
  put([guard(id(), { held_ms: 2001 }), guard(id(), { held_ms: 3200, ...none }), { ...guard(id(), { held_ms: 9000 }), command: 'thread reply' }]);
  const m = metrics();
  assert.deepEqual(found(m), [['medium', 'save-held-long', 'answer'], ['medium', 'save-held-long', 'thread reply']], 'each hold over 2 s raises a finding');
  assert.equal(m.findings.find((f) => f.subject === 'answer').detail, "answer held the log's guard for over 2 s, 2 times in the last day; the longest 3.2 s");
});

test('T8b the findings are the last day\'s whatever --since says, and none is of a line dated ahead', () => {
  put([guard(id(), { held_ms: 3000 }, -H)]);
  assert.deepEqual(found(metrics()), [], 'dated ahead');
  put([guard(id(), { held_ms: 3000 }, 2 * H)]);
  const m = metrics('--since', new Date(Date.now() + 24 * H).toISOString().slice(0, 10));
  assert.deepEqual(found(m), [['medium', 'save-held-long', 'answer']], 'before --since');
});

test('T9 a full replay over 45 s raises save-replay-slow, and a read of the index never does', () => {
  put([decision(id(), { ...full('mismatch'), read_ms: 45000 }), decision(id(), { read_ms: 50000 }), decision(id(), { ...full('mismatch'), read_ms: 50000 }, 25 * H)]);
  assert.deepEqual(found(metrics()), []);
  put([decision(id(), { ...full('mismatch'), read_ms: 45001 })]);
  const m = metrics();
  assert.deepEqual(found(m), [['medium', 'save-replay-slow', 'answer']], 'a full replay over 45 s raises a finding');
  assert.equal(m.findings.find((f) => f.kind === 'save-replay-slow').detail, 'answer read the whole log for over 45 s, 1 time in the last day; the longest 45.0 s');
});

test('T10 both are the kit\'s own kinds, which telemetry_kinds may not name', () => {
  const file = path.join(F.old, 'docs/devteam/project/settings.md'), was = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, was.replace('"gates": {}', '"gates": {}, "telemetry_kinds": ["save-held-long", "save-replay-slow"]'));
  try {
    const { out } = F.run(F.old, ['validate']);
    for (const k of ['save-held-long', 'save-replay-slow']) assert.match(out, new RegExp(`telemetry_kinds: "${k}" is a kind the kit writes`));
  } finally { fs.writeFileSync(file, was); }
});

test('T11 a real answer is counted, and neither its lines nor what metrics says of them hold the owner\'s words', () => {
  const q = /q-\S+/.exec(F.ok(F.old, ['ask', '--kind', 'clarification', '--question', 'Paint the zebra?', '--recommendation', 'Ochre stripes', '--no-default', 'the paint is the owner\'s to pick', '--choices', JSON.stringify([{ label: 'Ochre stripes' }, { label: 'Plain' }])], SUP))[0];
  clear();
  F.ok(F.old, ['answer', q, 'Marigold on Tuesday', '--in-words']);
  const WORDS = /marigold|tuesday|zebra|ochre|stripes/i;
  const text = fs.readFileSync(NOW, 'utf8'), lines = text.trim().split('\n').map((l) => JSON.parse(l));
  assert.doesNotMatch(text, WORDS, 'no timing line holds the owner\'s words');
  for (const l of lines) assert.deepEqual(shapeErrors('timing', l), [], JSON.stringify(l));
  put(lines.map((l) => ({ ...l, save: id(), ...(l.part === 'guard' ? { held_ms: 2500 } : { ...full('no-index-yet'), read_ms: 46000 }) })));
  const m = metrics();
  assert.deepEqual(m.saves.by_command.map((r) => [r.command, r.path]), [['answer', 'full']]);
  assert.deepEqual(found(m).map((f) => f.slice(1)), [['save-held-long', 'answer'], ['save-replay-slow', 'answer']]);
  // a line someone wrote words into: they are not said again
  const s = id(), odd = { command: 'marigold tuesday' };
  put([{ ...guard(s, { held_ms: 2500 }), ...odd }, { ...decision(s, { ...full('error'), read_ms: 46000 }), ...odd, reason: 'marigold' }]);
  const after = metrics();
  assert.deepEqual(after.saves.by_command.find((r) => r.reason === 'unknown'), { command: 'kit', path: 'full', reason: 'unknown', saves: 1 });
  const said = JSON.stringify([after.saves, after.findings.filter((f) => /^save-/.test(f.kind))]);
  for (const t of [JSON.stringify([m.saves, m.findings.filter((f) => /^save-/.test(f.kind))]), said]) assert.doesNotMatch(t, WORDS);
  // nor a word the table has not, one every object has among them
  clear();
  const t = id();
  put([{ ...guard(t, { held_ms: 2500 }), command: 'constructor' }, { ...decision(t), command: 'answer tuesday' }]);
  const last = metrics();
  assert.deepEqual(found(last).map((f) => f[2]), ['kit']);
  assert.deepEqual(last.saves.by_command, [{ command: 'answer', path: 'index', reason: null, saves: 1 }]);
});

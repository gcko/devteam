import { privateTmp } from './lib/private-tmp.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { makeLogEngineFake, QUESTION } from './lib/log-engine-fake.mjs';

// One small project for this file, with the kit's own modules running in it: a git repo whose live log is the
// contract's fake (run/log), and whose project/log is this checkout's committed copy of it.
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'devteam', 'scripts', 'lib');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'log-index-')));
for (const k of Object.keys(process.env)) if (/^(DEVTEAM_|GIT_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: home, DEVTEAM_BOX: 'off', DEVTEAM_HOME: home, DEVTEAM_PROJECT: path.join(home, 'docs', 'devteam', 'project'), DEVTEAM_OWN_KIT: '1', DEVTEAM_HUB_PORT: '4999' });
const kitDir = path.join(home, 'docs', 'devteam'), committed = path.join(kitDir, 'project', 'log');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
fs.mkdirSync(committed, { recursive: true });
fs.writeFileSync(path.join(kitDir, 'project', 'settings.md'), '# Settings\n\n```json devteam\n{ "project": "shop", "components": {}, "gates": {} }\n```\n');
fs.writeFileSync(path.join(home, '.gitignore'), 'docs/devteam/run/\n');
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'a project');
const fake = makeLogEngineFake({ dir: kitDir });
after(() => { for (const d of [home, privateTmp]) if (d) fs.rmSync(d, { recursive: true, force: true }); });
process.chdir(home);
process.argv = [process.execPath, path.join(lib, '..', 'cli.mjs'), 'answer']; // a command that writes, so git is asked each time
await (await import(path.join(lib, 'state.mjs'))).init();
const { engineRead, indexDir, loadSqlite, sqliteHasFix } = await import(path.join(lib, 'engine', 'index.mjs'));
const { dropLogCache, readLog } = await import(path.join(lib, 'log-sync.mjs'));
const { durableLogDir, liveLogDir, mainSha, setMainRefCache } = await import(path.join(lib, 'log.mjs'));
const { subjectKey } = await import(path.join(lib, 'threads.mjs'));
const { sha256 } = await import(path.join(lib, 'lens.mjs'));
assert.deepEqual([liveLogDir(), durableLogDir()], [fake.logDir, committed], 'the kit reads this project and no other');

const live = (f) => path.join(fake.logDir, f);
const line = (o) => `${JSON.stringify({ v: 1, ...o })}\n`;
const text = (f) => fs.readFileSync(f, 'utf8');
// main's copy of these files, as a new commit has them; this checkout's stay as they were, or as main's
const land = (files, { pulled = true } = {}) => {
  const was = new Map(Object.keys(files).map((f) => [f, fs.existsSync(path.join(committed, f)) ? text(path.join(committed, f)) : null]));
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(committed, f), t);
  git('add', '-A'); git('commit', '-q', '-m', 'log');
  if (!pulled) for (const [f, t] of was) if (t === null) fs.rmSync(path.join(committed, f)); else fs.writeFileSync(path.join(committed, f), t);
  setMainRefCache(undefined);
  assert.equal(mainSha(), git('rev-parse', 'HEAD').trim(), 'the kit reads the new commit');
};
const replay = () => { dropLogCache(); return readLog(); };
// Fails with a short word, not a diff: these objects can hold much of the log
const same = (got, want, what) => { if (!isDeepStrictEqual(got, want)) assert.fail(`${what}: not the full replay's\n got ${JSON.stringify(got)?.slice(0, 600)}\nwant ${JSON.stringify(want)?.slice(0, 600)}`); };
// an object with what its JSON and a plain compare leave out (__duplicate)
const whole = (o) => (o === undefined ? undefined : { ...o, hidden: Object.fromEntries(Object.getOwnPropertyNames(o).filter((k) => !Object.keys(o).includes(k)).map((k) => [k, o[k]])) });

// CI promises the index on Node 22.5 and later, the first with node:sqlite; an older one can't have it
const [MAJOR, MINOR] = process.versions.node.split('.').map(Number);
const PROMISED = !!process.env.CI && (MAJOR > 22 || (MAJOR === 22 && MINOR >= 5));
const NO_INDEX = sqliteHasFix(process.versions.sqlite ?? '0.0.0') && loadSqlite() ? false : 'this Node has no node:sqlite with the fix the index needs';
// Every question and thread of the log (a refused question and an id nobody wrote too), each read alone, so a
// record whose dependencies the index missed can't be saved by another's; and every subject a thread is on.
function sameAsReplay(what) {
  const full = replay();
  const ids = new Set([...full.lines, ...full.ignored.map((i) => i.line)].filter((l) => ['question', 'thread'].includes(l.type)).map((l) => l.id));
  for (const id of [...ids, 'q-20260101-000000000-nobody']) {
    const r = engineRead({ ids: [id] });
    assert.equal(r.path, 'index', `${what}: ${id} by the full replay (${r.reason})`);
    same(whole(r.records.get(id)), whole(full.objects.get(id)), `${what}: ${id}`);
  }
  const threads = [...full.objects.values()].filter((o) => o.type === 'thread');
  for (const k of new Set([...full.lines.filter((l) => l.type === 'thread' && l.subject).map((l) => subjectKey(l.subject)), 'item:goal:none'])) {
    const r = engineRead({ subjects: [k] });
    assert.equal(r.path, 'index', `${what}: the threads on ${k} by the full replay (${r.reason})`);
    same(r.threads.get(k).map(whole), threads.filter((t) => subjectKey(t.subject) === k).map(whole), `${what}: the threads on ${k}`);
  }
  return full;
}

test('CI runs the tests below, not skips them', { skip: PROMISED ? false : 'only CI, on Node 22.5 or later, promises the index' }, () => assert.equal(NO_INDEX, false));

test('the fake log: every record is the full replay\'s, and a line saved since is in the next read', { skip: NO_INDEX }, () => {
  sameAsReplay('as made');
  fake.append({ id: QUESTION, type: 'question', status: 'withdrawn', reason: 'not now' }, 'supervisor');
  sameAsReplay('withdrawn');
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).status, 'withdrawn');
});

test('100 lines appended are 100 lines parsed, and a deleted index gives the same answers', { skip: NO_INDEX }, () => {
  const many = Array.from({ length: 500 }, (_, i) => line({ id: `o-20261130-${String(i).padStart(9, '0')}-supervisor`, type: 'observation', op: 'new', at: `2026-11-30T00:00:00.${String(i).padStart(3, '0')}Z`, by: 'supervisor', source: 'supervisor', subject: 'api', kind: 'slow-test', detail: `${i}` }));
  fs.writeFileSync(live('supervisor-2026-11.jsonl'), many.join(''));
  assert.ok(engineRead({ ids: [QUESTION] }).stats.parsed >= 500, 'the first read takes them in');
  assert.equal(engineRead({ ids: [QUESTION] }).stats.parsed, 0, 'nothing new, nothing parsed');
  for (let i = 0; i < 100; i++) fake.append({ id: QUESTION, type: 'question', reason: `reason ${i}` }, 'supervisor');
  const r = engineRead({ ids: [QUESTION] });
  assert.equal(r.path, 'index');
  assert.equal(r.stats.parsed, 100);
  assert.equal(r.records.get(QUESTION).reason, 'reason 99');
  fs.rmSync(path.join(kitDir, 'run', 'cache', 'engine'), { recursive: true });
  const again = engineRead({ ids: [QUESTION] });
  assert.equal(again.path, 'index');
  assert.ok(again.stats.parsed >= 600, `built again from the whole log (${again.stats.parsed} lines)`);
  assert.deepEqual(again.records, r.records);
  sameAsReplay('built again');
});

test('a torn tail, a file rewritten in place, one cut short and one removed', { skip: NO_INDEX }, () => {
  const f = live('supervisor-2026-12.jsonl');
  const l = line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-02T00:00:00.000Z', by: 'supervisor', reason: 'whole at last' });
  fs.appendFileSync(f, l.slice(0, 60));
  sameAsReplay('half a line');
  fs.appendFileSync(f, l.slice(60, -1));
  sameAsReplay('a whole line with no newline');
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).reason, 'whole at last');
  fs.appendFileSync(f, '\n');
  sameAsReplay('and its newline');
  const { mtime, atime } = fs.statSync(f);
  fs.writeFileSync(f, text(f).replace('It adds a week.', 'It adds a year.'));
  fs.utimesSync(f, atime, mtime);
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).context, 'It adds a year.', 'the same size and time, and other words');
  sameAsReplay('rewritten');
  fs.writeFileSync(f, text(f).split('\n').filter((x) => !x.includes('"reason 50"')).join('\n'));
  sameAsReplay('a line taken out of the middle');
  fs.rmSync(live('owner-2026-12.jsonl'));
  sameAsReplay('the owner\'s file removed');
});

test('a file changed again within a clock tick of the read, its size and times the same', { skip: NO_INDEX }, () => {
  const f = 'supervisor-2026-12.jsonl';
  const set = (reason) => line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-02T01:00:00.000Z', by: 'supervisor', reason });
  const before = text(live(f));
  const db = () => new (loadSqlite().DatabaseSync)(path.join(indexDir(), 'index.db'));
  const row = () => { const d = db(); try { return d.prepare('SELECT * FROM files WHERE name = ?').get(f); } finally { d.close(); } };
  for (let i = 0; i < 20; i++) {
    fs.writeFileSync(live(f), before + set('tick'));
    engineRead({ ids: [QUESTION] });
    if (row().young) break;
  }
  assert.ok(row().young, 'read within two seconds of its last change');
  fs.writeFileSync(live(f), before + set('tock'));
  // the times can't be made to tie from here, so the index is told they do
  const s = fs.statSync(live(f)), d = db();
  d.prepare('UPDATE files SET stat = ? WHERE name = ?').run([s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':'), f);
  d.close();
  const r = engineRead({ ids: [QUESTION] });
  assert.deepEqual([r.path, r.records.get(QUESTION).reason], ['index', 'tock']);
  sameAsReplay('changed within a tick');
  const until = Date.now() + 60000;
  while (row().young && Date.now() < until) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); engineRead({ ids: [QUESTION] }); }
  assert.equal(row().young, '', 'once it is old its times are enough');
});

test('main\'s copy: one that extends a live file, one that parts from it, and a file only main has', { skip: NO_INDEX }, () => {
  const f = 'supervisor-2026-12.jsonl';
  const set = (reason, s) => line({ id: QUESTION, type: 'question', op: 'set', at: `2026-12-03T00:00:0${s}.000Z`, by: 'supervisor', reason });
  engineRead({ ids: [QUESTION] });
  land({ [f]: text(live(f)) });
  assert.equal(engineRead({ ids: [QUESTION] }).stats.parsed, 0, 'main caught up with the live file: nothing to read');
  sameAsReplay('main has what the live file has');
  land({ [f]: text(live(f)) + set('from main', 1) }, { pulled: false });
  const r = engineRead({ ids: [QUESTION] });
  assert.equal(r.records.get(QUESTION).reason, 'from main');
  assert.equal(r.stats.parsed, 1, 'only main\'s new line');
  sameAsReplay('main extends the live file, and this checkout is behind');
  fs.appendFileSync(live(f), set('from here', 2));
  sameAsReplay('the live file parts from main\'s');
  land({ 'supervisor-2026-10.jsonl': set('only on main', 3) }, { pulled: false });
  sameAsReplay('a file only main has waits for the pull');
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).reason, 'from here');
  git('checkout', '-q', '--', '.');
  sameAsReplay('and is read after it');
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).reason, 'only on main');
});

test('a live file that catches up with main and then grows, as a save writes it: only the new line is read', { skip: NO_INDEX }, () => {
  const f = 'supervisor-2026-09.jsonl';
  const set = (reason, s) => line({ id: QUESTION, type: 'question', op: 'set', at: `2026-12-04T00:00:0${s}.000Z`, by: 'supervisor', reason });
  fs.writeFileSync(live(f), set('here', 1));
  land({ [f]: set('here', 1) + set('from main', 2) }, { pulled: false });
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).reason, 'from main');
  fs.writeFileSync(live(f), set('here', 1) + set('from main', 2) + set('saved here', 3));
  const r = engineRead({ ids: [QUESTION] });
  assert.deepEqual([r.path, r.reason, r.stats.parsed, r.records.get(QUESTION).reason], ['index', null, 1, 'saved here']);
  sameAsReplay('caught up');
  land({ [f]: text(live(f)) });
  sameAsReplay('main has them all');
  fs.rmSync(live(f));
  sameAsReplay('and the live file is gone');
});

test('main\'s copy with no newline at its end, and a live file that parts from it', { skip: NO_INDEX }, () => {
  const f = 'supervisor-2026-08.jsonl';
  const set = (reason, s) => line({ id: QUESTION, type: 'question', op: 'set', at: `2026-12-04T01:00:0${s}.000Z`, by: 'supervisor', reason });
  land({ [f]: set('main, no newline', 1).trimEnd() }, { pulled: false });
  fs.writeFileSync(live(f), set('and here', 2));
  sameAsReplay('no newline');
  assert.equal(engineRead({ ids: [QUESTION] }).records.get(QUESTION).reason, 'and here');
});

test('a plan file in the live folder gives its name and none of its lines', { skip: NO_INDEX }, () => {
  const by = 'plan-gamma', q = 'q-20261204-000000001-plan-delta', other = 'shop-20-other', stray = 'shop-21-stray';
  const ticket = (id) => line({ id, type: 'ticket', op: 'new', at: '2026-12-01T00:00:01.000Z', by, title: id, feature: 'gamma' });
  fs.writeFileSync(live('plan-delta-2026-12.jsonl'), line({ id: q, type: 'question', op: 'new', at: '2026-12-04T00:00:00.000Z', by: 'plan-delta', kind: 'clarification', question: 'Which?', context: '', options: ['a', 'b'], default: 'a', deadline: '2026-12-04T01:00:00.000Z', blocks: [], ticket: other }));
  land({ 'plan-gamma.jsonl': ticket(other) }, { pulled: false });
  assert.ok(sameAsReplay('the file is only on main').objects.has(q), 'a ticket this checkout has not read yet refuses nothing');
  fs.writeFileSync(live('plan-gamma.jsonl'), ticket(stray));
  assert.ok(!sameAsReplay('its name is in the live folder').objects.has(q), 'now it is another feature\'s ticket');
  const r = engineRead({ ids: [other, stray] });
  assert.deepEqual([r.path, [...r.records.keys()]], ['index', [other]], 'the live copy\'s line is not read');
  assert.ok(!replay().objects.has(stray));
  fs.rmSync(live('plan-gamma.jsonl'));
  git('checkout', '-q', '--', '.');
});

test('a goal written twice, the second time as Upkeep, is not the Upkeep goal', { skip: NO_INDEX }, () => {
  const [a, b, q] = ['g-20261101-000000001-supervisor', 'g-20261101-000000002-supervisor', 'q-20261204-000000002-plan-delta'];
  const goal = (id, s, more) => line({ id, type: 'goal', op: 'new', at: `2026-11-01T00:00:0${s}.000Z`, by: 'supervisor', title: `Goal ${s}`, ...more });
  fs.writeFileSync(live('supervisor-2026-07.jsonl'), goal(a, 1) + goal(a, 2, { kind: 'upkeep' }) + goal(b, 3, { kind: 'upkeep' }));
  fs.appendFileSync(live('plan-delta-2026-12.jsonl'), line({ id: q, type: 'question', op: 'new', at: '2026-12-04T00:00:01.000Z', by: 'plan-delta', kind: 'clarification', question: 'Which goal?', context: '', options: ['a', 'b'], default: 'a', deadline: '2026-12-04T01:00:00.000Z', blocks: [], goal: b }));
  assert.ok(sameAsReplay('a goal written twice').objects.has(q), 'the second goal is the Upkeep goal');
});

// ---- a seeded random log ----
function random(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, int: (n) => Math.floor(next() * n), of: (a) => a[Math.floor(next() * a.length)], maybe: (p) => next() < p };
}
// Lines of every kind a question's or a thread's record rests on, in no good order: times that tie or run
// backwards, sets before their record, ids written twice, a subject moved by a turn that comes later, planner's
// questions on tickets of their own feature, of another's and of none, the owner's words in parts, lines no reader takes.
function randomLines(R, n, world) {
  const out = [];
  const at = () => new Date(Date.parse('2026-12-05T00:00:00.000Z') + R.int(400) * 1000).toISOString();
  const id = (p, by) => `${p}-20261205-${String(world.seq++).padStart(9, '0')}-${by}`;
  const put = (f, o) => out.push([f, o]);
  const sup = 'supervisor-2026-12.jsonl', own = 'owner-2026-12.jsonl', plan = 'plan-alpha-2026-12.jsonl';
  const said = (o) => ({ ...o, by: 'owner', channel: 'dashboard' });
  const subject = () => ({ kind: 'item', ref: `question:${R.of(world.q)}` });
  for (let i = 0; i < n; i++) {
    const t = at();
    switch (R.int(16)) {
      case 0: case 1: { const q = id('q', 'supervisor'); world.q.push(q); put(sup, { id: q, type: 'question', op: 'new', at: t, by: 'supervisor', kind: 'owner-decision', question: `Which ${i}?`, options: ['Yes', 'No'], recommendation: 'Yes', ...(R.maybe(0.5) ? { default: 'Yes' } : {}) }); break; }
      case 2: case 3: {
        const again = world.pq.length && R.maybe(0.3), q = again ? R.of(world.pq) : id('q', 'plan-alpha');
        if (!again) { world.q.push(q); world.pq.push(q); }
        put(plan, { id: q, type: 'question', op: 'new', at: t, by: 'plan-alpha', kind: 'clarification', question: `Asked ${i}?`, context: '', options: ['a', 'b'], default: 'a', deadline: new Date(Date.parse(t) + 3600000).toISOString(), blocks: R.maybe(0.5) ? [R.of([...world.tickets, ...world.pq])] : [], ...(R.maybe(0.4) ? { ticket: R.of(world.tickets) } : {}), ...(R.maybe(0.3) ? { goal: R.of(world.goals) } : {}) });
        break;
      }
      case 4: case 5: { const by = R.of(['owner', 'supervisor']), x = id('t', by); world.t.push(x); put(by === 'owner' ? own : sup, { id: x, type: 'thread', op: 'new', at: t, by, ...(by === 'owner' ? { channel: 'cli' } : {}), title: `Thread ${i}`, ...(by === 'owner' && R.maybe(0.5) ? {} : { subject: subject() }) }); break; }
      case 6: case 7: case 8: {
        if (!world.t.length) break;
        // a move and the reply that allows it, on lines of any order
        const x = R.of(world.t), u = id('u', 'supervisor'), to = subject(), was = R.maybe(0.8) ? world.on.get(x) ?? null : subject();
        const move = { id: x, type: 'thread', op: 'set', at: at(), by: 'supervisor', subject: to, subject_was: was, made_in: u }, reply = { id: u, type: 'turn', op: 'new', at: t, by: 'supervisor', thread: R.maybe(0.9) ? x : R.of(world.t), text: 'moved', refs: [to.ref] };
        world.later.push([sup, reply]);
        put(sup, move);
        world.on.set(x, to);
        break;
      }
      case 9: if (world.t.length) put(own, said({ id: R.of(world.t), type: 'thread', op: 'set', at: t, status: R.of(['resolved', 'open']), outcome: `Out ${i}` })); break;
      case 10: put(own, said({ id: R.of(world.q), type: 'question', op: 'set', at: t, answer: `Yes — ${i}`, choice: 'Yes' })); break;
      case 11: put(sup, { id: R.of(world.q), type: 'question', op: 'set', at: t, by: 'supervisor', status: R.of(['defaulted', 'withdrawn']) }); break;
      case 12: {
        const q = R.of(world.q), words = [`long ${i} `.repeat(30), 'and the rest'], full = words.join(''), sha = sha256(Buffer.from(full));
        words.forEach((w, k) => { if (k === 0 || R.maybe(0.7)) put(own, said({ id: q, type: 'question', op: 'set', at: at(), words_part: { sha256: sha, n: k + 1, of: 2, text: w } })); });
        put(own, said({ id: q, type: 'question', op: 'set', at: t, answer: full.slice(0, 20), words_whole: { field: 'answer', sha256: sha, parts: 2, bytes: Buffer.byteLength(full) } }));
        break;
      }
      case 13: put(R.of([sup, own]), { id: R.of([...world.q, ...world.t]), type: R.of(['question', 'thread', 'learning']), op: R.of(['new', 'set']), at: t, by: 'supervisor', figures: i }); break;
      case 14: { const q = R.of(world.q); put(sup, { id: q, type: 'question', op: 'new', at: t, by: 'supervisor', kind: 'owner-decision', question: `Twice ${i}?`, options: [] }); break; }
      default: if (world.later.length) put(...world.later.shift());
    }
  }
  return out;
}

test('a thread on no subject is on none, and two subjects that differ in half a letter are two', { skip: NO_INDEX }, () => {
  const thread = (i, rest) => line({ id: `t-20261211-00000000${i}-owner`, type: 'thread', op: 'new', at: '2026-12-11T00:00:00.000Z', by: 'owner', channel: 'cli', title: 'one', ...rest });
  const on = (half) => ({ subject: { kind: 'artifact', slug: 'a', anchor: { selector: 'p', text: `x${half}` } } });
  fs.appendFileSync(live('owner-2026-12.jsonl'), thread(1, {}) + thread(2, on('\ud83d')) + thread(3, on('\ud83c')));
  const read = (k, options) => { const r = engineRead({ subjects: [k] }, options); dropLogCache(); return [r.path, r.reason, r.threads.get(k).map((t) => t.id.slice(11, 20))]; };
  assert.deepEqual(read(null, { sqlite: null }), ['full', 'no-sqlite', []], 'no subject, by the full replay');
  assert.deepEqual(read(null), ['index', null, []], 'no subject, by the index');
  for (const [half, id] of [['\ud83d', '000000002'], ['\ud83c', '000000003'], ['\ud83d', '000000002']]) assert.deepEqual(read(subjectKey(on(half).subject)), ['index', null, [id]], `half a letter: ${id}`);
});

test('a seeded random log: every record is the full replay\'s after each kind of change', { skip: NO_INDEX, timeout: 280e3 }, () => {
  const seen = { moved: 0, refused: 0, twice: 0, parts: 0 };
  for (const seed of [1, 2, 3]) {
    const R = random(seed);
    for (const f of fs.readdirSync(fake.logDir)) fs.rmSync(live(f));
    const other = 'shop-10-other', mine = 'shop-11-mine', goal = 'g-20261201-000000001-supervisor';
    // the plan's graph is committed; the goal, and the second Upkeep that is no goal, are the supervisor's
    const graph = (by, t, feature) => line({ id: feature, type: 'feature', op: 'new', at: '2026-12-01T00:00:00.000Z', by, title: feature }) + line({ id: t, type: 'ticket', op: 'new', at: '2026-12-01T00:00:01.000Z', by, title: t, feature });
    for (const f of fs.readdirSync(committed)) fs.rmSync(path.join(committed, f));
    land({ 'plan-alpha.jsonl': graph('plan-alpha', mine, 'alpha'), 'plan-beta.jsonl': graph('plan-beta', other, 'beta') });
    const upkeep = (n) => ({ id: `g-20261201-00000000${n}-supervisor`, type: 'goal', op: 'new', at: `2026-12-01T00:00:0${n}.000Z`, by: 'supervisor', kind: 'upkeep', title: 'Upkeep' });
    fs.writeFileSync(live('supervisor-2026-12.jsonl'), line({ id: goal, type: 'goal', op: 'new', at: '2026-12-01T00:00:00.000Z', by: 'supervisor', title: 'A goal' }) + line(upkeep(2)) + line(upkeep(3)));
    const world = { seq: seed * 1000, q: [QUESTION], pq: [], t: [], tickets: [mine, mine, other, 'shop-12-nowhere'], goals: [goal, upkeep(2).id, upkeep(3).id], on: new Map(), later: [] };
    const append = (k) => { for (const [f, o] of randomLines(R, k, world)) fs.appendFileSync(live(f), line(o)); };
    const count = (full) => {
      seen.moved += [...full.objects.values()].filter((o) => o.type === 'thread' && o.updates.some((u) => u.made_in)).length;
      seen.refused += full.ignored.filter((i) => /own feature/.test(i.why)).length;
      seen.twice += [...full.objects.values()].filter((o) => o.type === 'question' && o.__duplicate).length;
      seen.parts += [...full.objects.values()].filter((o) => o.type === 'question' && /and the rest$/.test(o.answer ?? '')).length;
    };
    append(60);
    count(sameAsReplay(`seed ${seed}, made`));
    append(25);
    const f = R.of(['supervisor-2026-12.jsonl', 'owner-2026-12.jsonl']);
    const tail = line({ id: R.of(world.q), type: 'question', op: 'set', at: '2026-12-06T00:00:00.000Z', by: 'supervisor', status: 'withdrawn' });
    fs.appendFileSync(live(f), tail.slice(0, 1 + R.int(tail.length - 2)));
    count(sameAsReplay(`seed ${seed}, more lines and a torn one in ${f}`));
    fs.writeFileSync(live(f), text(live(f)).split('\n').slice(0, -1).filter(() => !R.maybe(0.15)).map((l) => `${l}\n`).join(''));
    count(sameAsReplay(`seed ${seed}, ${f} rewritten`));
    const more = randomLines(R, 25, world).filter(([g]) => g === f).map(([, o]) => line(o)).join('');
    land({ [f]: text(live(f)) + more }, { pulled: R.maybe(0.5) });
    count(sameAsReplay(`seed ${seed}, main extends ${f}`));
    append(20);
    count(sameAsReplay(`seed ${seed}, and more lines here`));
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n > 0, `the random logs held no question or thread ${k}: they prove nothing about it`);
});

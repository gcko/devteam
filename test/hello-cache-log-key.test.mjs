// hello keeps the part of the log it reads in run/cache/hello-log.json (kit-1386): while the log and the kit's
// code are as they were, the next hello folds nothing and says what a fold would; a log line, another kit or
// five minutes make it fold again. The folds are counted by DEVTEAM_TEST_FOLD_TRACE, one line each, and the
// clock is pinned (freeze-clock.mjs), so two hellos can be compared whole.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { fleetFixture, hasTmux, json, line, testDir } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const FREEZE = `--import=${pathToFileURL(path.join(testDir, 'lib', 'freeze-clock.mjs'))}`;
const T0 = Date.now();
const [Q1, Q2, Q3, Q4] = [1, 2, 3, 6].map((i) => `q-20260101-00000010${i}-supervisor`);
const [Q5, T5] = ['q-20260101-000000107-plan-feat-one', 'u-20260101-000000108-plan-feat-one'];
const GOAL = 'g-20260101-000000104-supervisor';
const iso = (ms) => new Date(ms).toISOString();
let F, live, store, n = 0;

before(() => {
  F = fleetFixture('hello-kept', { home: true });
  live = path.join(F.old, 'docs/devteam/run/log');
  store = path.join(F.old, 'docs/devteam/run/cache/hello-log.json');
  fs.mkdirSync(live, { recursive: true });
});
after(() => F?.done());

// a line as `by` would have written it, ago ms before T0
const put = (by, ago, o) => {
  const at = iso(T0 - ago);
  fs.appendFileSync(path.join(live, ['supervisor', 'owner'].includes(by) || by.startsWith('plan-') ? `${by}-${at.slice(0, 7)}.jsonl` : `${by}.jsonl`), line({ op: 'new', ...o, at, by }));
};
const id = (kind, by) => `${kind}-20260101-${String(++n).padStart(9, '0')}-${by}`;
// one hello, `ahead` ms after T0 → what it says, and the folds it made (a thread's own too). An input, even an
// empty one, has it started afresh: a process started ahead of time has no pinned clock
const hello = ({ ahead = 0, role = {} } = {}) => {
  const trace = path.join(F.base, `folds-${++n}`);
  const says = json(F.ok(F.old, ['hello', '--json', '--no-kit', '--pane'], { NODE_OPTIONS: FREEZE, DEVTEAM_TEST_FREEZE_AT: iso(T0 + ahead), DEVTEAM_TEST_FOLD_TRACE: trace, ...role }, ''));
  return { says, folds: fs.existsSync(trace) ? cliRead(fs.readFileSync, fs, trace, 'utf8').split('\n').filter(Boolean).length : 0 };
};
// a hello that folds, then one from what it kept: the second folds nothing and says the same
const both = (how) => {
  fs.rmSync(store, { force: true });
  const a = hello(how), b = hello(how);
  assert.deepEqual([a.folds, b.folds], [1, 0], 'folds');
  assert.deepEqual(b.says, a.says, 'the kept part says what the fold says');
  return b.says;
};
const until = (ok) => { for (let i = 0; i < 600; i++) { if (ok()) return; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } assert.fail('not within a minute'); };
const phase = (by, ago, from, to) => put(by, ago, { id: id('h', by), type: 'phase', from, to });
const ticket = (tid, ago, more = {}) => put('supervisor', ago, { id: tid, type: 'ticket', kind: 'chore', title: tid, feature: 'chores', component: 'ops', size: 'S', risk: 'normal', serves: [], notes: 'n', depends_on: [], touches: [`x/${tid}`], done_when: ['done'], ...more });
const question = (qid, ago, more = {}) => put('supervisor', ago, { id: qid, type: 'question', kind: 'owner-decision', question: `Is ${qid} right?`, recommendation: 'Yes', ...more });
const thread = (tid, ago, more = {}) => {
  put('owner', ago, { id: tid, type: 'thread', title: tid, subject: { kind: 'project' }, ...more });
  put('owner', ago, { id: id('u', 'owner'), type: 'turn', thread: tid, text: 'look at this', routed_to: 'supervisor' });
};

test('a second hello folds nothing while the log is as it was, and one after a line folds again', () => {
  phase('ops-01-a', 3 * HOUR, null, 'starting');
  assert.equal(hello().folds, 1, 'the first hello folds');
  const second = hello();
  assert.equal(second.folds, 0, 'an unchanged log makes no fold');
  assert.equal(second.says.inbox, 0);
  question(Q1, 2 * HOUR);
  const third = hello();
  assert.equal(third.folds, 1, 'a log line makes it fold');
  assert.equal(third.says.inbox, 1, 'and what it says is worked out again');
  assert.equal(hello().folds, 0, 'and kept again');
});

test('with no work yet, the quiet time counts from the first line that is not the owner\'s', () => {
  const all = fs.readdirSync(live);
  const aside = path.join(F.base, 'aside');
  fs.renameSync(live, aside);
  fs.mkdirSync(live);
  put('owner', 9 * HOUR, { id: id('d', 'owner'), type: 'decision', title: 'a', decision: 'a' });
  put('supervisor', 8 * HOUR, { id: id('o', 'supervisor'), type: 'observation', source: 'supervisor', kind: 'note', subject: 'project', detail: 'a' });
  put('supervisor', 7 * HOUR, { id: id('o', 'supervisor'), type: 'observation', source: 'supervisor', kind: 'note', subject: 'project', detail: 'b' });
  assert.equal(both().pulse.last_activity, iso(T0 - 8 * HOUR));
  fs.rmSync(live, { recursive: true, force: true });
  fs.renameSync(aside, live);
  assert.deepEqual(fs.readdirSync(live), all);
});

test('tickets: the open, the working and the silent, each by its worker\'s newest lines', () => {
  ticket('ops-01-a', 5 * HOUR);
  ticket('ops-02-b', 5 * HOUR);
  ticket('ops-03-c', 5 * HOUR);
  ticket('ops-04-d', 5 * HOUR);
  phase('ops-02-b', 4 * HOUR, null, 'build');
  phase('ops-02-b', 3 * HOUR, 'build', 'done');
  phase('ops-03-c', 4 * HOUR, null, 'build');
  put('ops-03-c', 10 * MIN, { id: id('m', 'ops-03-c'), type: 'message', to: 'supervisor', kind: 'info', text: 'hi' });
  put('supervisor', 5 * MIN, { id: id('d', 'supervisor'), type: 'decision', title: 'a', decision: 'a' });
  const { pulse } = both();
  assert.equal(pulse.open_tickets, 4);
  assert.equal(pulse.working, 2, 'ops-01-a and ops-03-c; ops-02-b is done');
  assert.ok(pulse.attention.includes('1 worker has been silent for over an hour'), JSON.stringify(pulse.attention));
  assert.equal(pulse.last_activity, iso(T0 - 10 * MIN), 'a worker\'s line, not the supervisor\'s');
});

test('a working ticket\'s session stopped at a permission prompt is counted, a finished one\'s is not', { skip: !hasTmux }, () => {
  const session = 'hello-kept', env = F.env();
  const tmux = (...args) => { const r = spawnSync('tmux', args, { env, encoding: 'utf8' }); assert.equal(r.status, 0, `tmux ${args[0]}: ${r.stderr}`); return r.stdout; };
  const named = path.join(F.old, 'docs/devteam/run/tmux-session');
  fs.writeFileSync(named, `${session}\n`);
  const screen = path.join(F.base, 'screen');
  fs.writeFileSync(screen, `${'─'.repeat(80)}\n Bash command\n\n   make build\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel\n`);
  try {
    ['ops-02-b', 'ops-03-c'].forEach((w, i) => {
      const at = path.join(F.old, '.worktrees', w);
      fs.mkdirSync(at, { recursive: true });
      tmux(...(i ? ['new-window', '-d', '-t', `=${session}:`] : ['new-session', '-d', '-x', '120', '-y', '40', '-s', session]), '-n', w, '-c', at, `cat ${screen}; exec sleep 600`);
      until(() => /Esc to cancel/.test(tmux('-u', 'capture-pane', '-p', '-t', `=${session}:${w}`)) && /sleep/.test(tmux('display-message', '-p', '-t', `=${session}:${w}`, '#{pane_current_command}')));
    });
    assert.deepEqual(both().prompt_sessions.map((x) => x.window), ['ops-03-c']);
  } finally {
    spawnSync('tmux', ['kill-session', '-t', `=${session}`], { env });
    fs.rmSync(named);
  }
});

test('a detail question on a superseded ticket is out of the Inbox a day after', () => {
  const was = hello().says.inbox;
  question(Q2, 3 * DAY, { ticket: 'ops-04-d', detail: true });
  assert.equal(both().inbox, was + 1);
  put('supervisor', 2 * DAY, { id: 'ops-04-d', type: 'ticket', op: 'set', superseded_by: 'ops-03-c' });
  const h = both();
  assert.equal(h.inbox, was);
  assert.equal(h.pulse.open_tickets, 3);
});

test('an old answer to a question asked twice doesn\'t count: it is open', () => {
  const was = hello().says.inbox;
  question(Q3, 2 * HOUR);
  put('owner', HOUR, { id: Q3, type: 'question', op: 'set', answer: 'Yes' });
  assert.equal(both().inbox, was, 'answered');
  question(Q3, 30 * MIN, { question: 'Is it something else?' });
  assert.equal(both().inbox, was + 1, 'asked twice');
});

test('threads: a note its session marked addressed is ready', () => {
  thread('t-20260101-000000001-owner', HOUR);
  assert.deepEqual(both().threads, { you: 0, waiting: 1, ready: 0 });
  fs.mkdirSync(path.join(F.old, '.worktrees/ops-03-c'), { recursive: true });
  thread('t-20260101-000000002-owner', HOUR, { subject: { kind: 'artifact', slug: 'mock', at: 'main' } });
  put('owner', 50 * MIN, { id: 't-20260101-000000002-owner', type: 'thread', op: 'set', handed: { to: 'ops-03-c' } });
  put('ops-03-c', 40 * MIN, { id: id('m', 'ops-03-c'), type: 'message', to: 'owner', kind: 'addressed', thread: 't-20260101-000000002-owner', text: 'the button is blue' });
  assert.equal(both().threads.ready, 1);
});

test('the retro is overdue by the last one, and with none by when work began', () => {
  const retro = () => both().duties.find((d) => d.name === 'retro')?.overdue_days ?? null;
  phase('ops-09-z', 40 * DAY, null, 'build');
  phase('ops-09-z', 39 * DAY, 'build', 'done');
  const began = retro();
  assert.ok(began > 0, 'work began 40 days ago');
  put('supervisor', HOUR, { id: id('o', 'supervisor'), type: 'observation', source: 'supervisor', kind: 'retro', subject: 'project', detail: 'a retro' });
  assert.equal(retro(), null, 'one was an hour ago');
});

test('lessons, incidents and a goal on hold', () => {
  const was = hello().says;
  put('supervisor', HOUR, { id: id('k', 'supervisor'), type: 'knowledge', kind: 'lesson', statement: 'a', status: 'candidate', for_owner: true, scope: 'all' });
  put('supervisor', HOUR, { id: id('p', 'supervisor'), type: 'problem', title: 'it fails', status: 'open', fingerprints: ['fake:exception:A'] });
  put('supervisor', HOUR, { id: GOAL, type: 'goal', title: 'Goal one', status: 'draft', outcome: 'a' });
  put('owner', HOUR, { id: GOAL, type: 'goal', op: 'set', status: 'ready' });
  put('supervisor', HOUR, { id: 'feat-one', type: 'feature', title: 'Feature one', goals: [GOAL], component: 'ops', stories: [] });
  ticket('ops-05-e', HOUR, { feature: 'feat-one' });
  const h = both();
  assert.equal(h.inbox, was.inbox + 1, 'the lesson');
  assert.ok(h.pulse.attention.includes('1 open production incident'), JSON.stringify(h.pulse.attention));
  assert.deepEqual([h.pulse.goal.title, h.pulse.goal.total], ['Goal one', 1]);
});

test('a goal\'s move the metrics run kept is shown until a line says something moved', () => {
  const moves = path.join(F.old, 'docs/devteam/run/cache/next-moves.json');
  fs.writeFileSync(moves, JSON.stringify({ next_move: 1, at: iso(T0 - MIN), moves: [{ subject: `goal:${GOAL}`, words: 'Plan it', flag: 'owed', since: iso(T0 - HOUR) }] }));
  assert.equal(both().pulse.next?.words, 'Plan it');
  put('supervisor', 0, { id: id('d', 'supervisor'), type: 'decision', title: 'a', decision: 'a' });
  put('supervisor', 0, { id: id('o', 'supervisor'), type: 'observation', source: 'supervisor', kind: 'note', subject: 'project', detail: 'quiet' });
  assert.equal(both().pulse.next, null);
  fs.rmSync(moves);
});

test('the clock and other files are read now, from the kept part too; five minutes on, it folds', () => {
  both();
  const alert = path.join(F.env().HOME, '.box', 'alert');
  fs.mkdirSync(path.dirname(alert), { recursive: true });
  fs.writeFileSync(alert, 'the disk is full');
  fs.utimesSync(alert, T0 / 1000, T0 / 1000);
  const soon = hello({ ahead: 4 * MIN });
  assert.equal(soon.folds, 0);
  assert.equal(soon.says.box_alert, 'the disk is full');
  assert.equal(hello({ ahead: 5 * MIN }).folds, 1, 'five minutes on');
  assert.equal(hello({ ahead: -HOUR }).folds, 1, 'kept by a clock ahead of this one');
});

test('another kit\'s code, a damaged file or none that can be written: it folds, and answers', () => {
  both();
  const mod = path.join(F.old, 'docs/devteam/scripts/lib/lineage.mjs');
  const code = fs.readFileSync(mod);
  fs.appendFileSync(mod, '// another kit\n');
  assert.equal(hello().folds, 1, 'another kit');
  fs.writeFileSync(mod, code);
  const want = both();
  const good = JSON.parse(cliRead(fs.readFileSync, fs, store, 'utf8'));
  for (const bad of ['{"v":1,', 'null', JSON.stringify({ ...good, objects: 1 }), JSON.stringify({ ...good, lines: 1 })]) {
    fs.writeFileSync(store, bad);
    assert.deepEqual(hello(), { says: want, folds: 1 }, bad.slice(0, 20));
  }
  fs.rmSync(store);
  fs.mkdirSync(store);
  assert.deepEqual(hello(), { says: want, folds: 1 }, 'a folder is in its place');
  assert.deepEqual(fs.readdirSync(path.dirname(store)).filter((f) => f.startsWith('hello-log.json.')), [], 'and leaves nothing beside it');
  fs.rmdirSync(store);
});

test('the box operator keeps nothing, and reads what is kept', () => {
  fs.rmSync(store, { force: true });
  assert.equal(hello({ role: { DEVTEAM_ROLE: 'operator' } }).folds, 1);
  assert.equal(fs.existsSync(store), false);
  hello();
  assert.equal(hello({ role: { DEVTEAM_ROLE: 'operator' } }).folds, 0);
});

test('a ticket closed as done elsewhere: its detail question goes a day after the close, and its feature is due a retro', () => {
  const how = { ahead: 5 * DAY };
  put('supervisor', 0, { id: 'feat-two', type: 'feature', title: 'Feature two', goals: [GOAL], component: 'ops', stories: [] });
  ticket('ops-06-f', 0, { feature: 'feat-two' });
  question(Q4, -DAY, { ticket: 'ops-06-f', detail: true });
  const open = hello(how).says;
  assert.equal(open.duties.find((d) => d.name === 'retro'), undefined);
  put('supervisor', -2 * DAY, { id: 'ops-06-f', type: 'ticket', op: 'set', done_elsewhere: { commit: F.g(['rev-parse', 'origin/main'], F.old), pr: null, why: 'landed by hand', landed_at: iso(T0) } });
  const h = both(how);
  assert.equal(h.inbox, open.inbox - 1, 'the question');
  assert.ok(h.duties.some((d) => d.name === 'retro'), 'the retro is overdue');
});

test('with sessions on the owner\'s threads, each open thread has its badge and a resolved one none', () => {
  const settings = path.join(F.old, 'docs/devteam/project/settings.md');
  fs.writeFileSync(settings, cliRead(fs.readFileSync, fs, settings, 'utf8').replace('"owner_sessions": false', '"owner_sessions": true'));
  F.g(['commit', '-qam', 'sessions on'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
  thread('t-20260101-000000003-owner', HOUR);
  put('owner', 30 * MIN, { id: 't-20260101-000000003-owner', type: 'thread', op: 'set', status: 'resolved' });
  assert.deepEqual(Object.keys(both().thread_sessions).sort(), ['t-20260101-000000001-owner', 't-20260101-000000002-owner']);
});

test('the supervisor\'s hello notes a planner\'s question and turns as first seen, the same either way', () => {
  const seen = path.join(F.old, 'docs/devteam/run/planner-questions-seen.json');
  const role = { DEVTEAM_ROLE: 'supervisor' };
  put('plan-feat-one', 20 * MIN, { id: Q5, type: 'question', kind: 'clarification', question: 'Drop the audit log?', context: 'c', options: [], goal: GOAL, default: 'No', deadline: iso(T0 + DAY), why_asked: {} });
  put('owner', 19 * MIN, { id: 't-20260101-000000004-owner', type: 'thread', title: 'plan', subject: { kind: 'item', ref: 'planner:feat-one' } });
  put('plan-feat-one', 18 * MIN, { id: T5, type: 'turn', thread: 't-20260101-000000004-owner', text: 'one thing' });
  const noted = (folds) => { fs.rmSync(seen, { force: true }); assert.equal(hello({ role }).folds, folds); return json(cliRead(fs.readFileSync, fs, seen, 'utf8')); };
  fs.rmSync(store, { force: true });
  const a = noted(1), b = noted(0);
  assert.deepEqual(b, a);
  assert.deepEqual([Object.keys(a.q), Object.keys(a.t)], [[Q5], [T5]]);
});

test('a line written while a hello folds is the next hello\'s to read', () => {
  // the fold's trace is written once hello has the log's key and before the fold reads the files: a line goes in then
  const late = path.join(F.base, 'late.mjs');
  const at = iso(T0 - MIN), to = path.join(live, `supervisor-${at.slice(0, 7)}.jsonl`);
  const o = line({ op: 'new', id: id('o', 'supervisor'), type: 'observation', source: 'supervisor', kind: 'note', subject: 'project', detail: 'late', at, by: 'supervisor' });
  fs.writeFileSync(late, `import fs from 'node:fs';
const append = fs.appendFileSync;
fs.appendFileSync = (file, ...rest) => {
  if (file === process.env.DEVTEAM_TEST_FOLD_TRACE) append(${JSON.stringify(to)}, ${JSON.stringify(o)});
  return append(file, ...rest);
};
`);
  fs.rmSync(store, { force: true });
  assert.equal(hello({ role: { NODE_OPTIONS: `${FREEZE} --import=${pathToFileURL(late)}` } }).folds, 1);
  assert.ok(cliRead(fs.readFileSync, fs, to, 'utf8').endsWith(o), 'the line went in');
  assert.equal(hello().folds, 1, 'the kept part has the key from before the line');
  assert.equal(hello().folds, 0);
});

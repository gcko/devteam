// Two answers to one question never both land (kit-1557, log-engine@1 §4): answer, answer --defaulted and withdraw read
// and check before the log's guard, and look again under it at what was added since. Each command here is a real process
// of the kit, stopped by a hook in it (NODE_OPTIONS) at the moment it is about to take the guard, which is after its
// checks and before its first line: so what lands meanwhile lands between its read and its write, every time.
// Run with TMUX unset (the fixture's own tmux server).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { P, fixture } from './lib/planner-asks-fixture.mjs';
import { pastDeadline, until, write } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

// What the hook does in the process it is loaded in, by RACE (JSON):
//   pause   how many times it stops before linking a hold of the guard, each until <dir>/<name>.go.<n> is there
//   land    { times, file, line }: at each of the first so many, a line another process saved is put in file
//   back    ms this machine's clock is set back by while it waits at the guard
//   blind   once it has let the guard go, no log file can be read (a disk that went away)
//   fail    the first log line that has this text can't be written (a full disk)
// and it notes each fold of the log in <dir>/<name>.folds, as made under the guard or not (DEVTEAM_TEST_FOLD_TRACE).
const HOOK = `
import fs from 'node:fs';
import path from 'node:path';
const R = JSON.parse(process.env.RACE), at = (what) => path.join(R.dir, R.name + '.' + what);
const { linkSync, writeFileSync, appendFileSync, readFileSync } = fs;
let held = false, gone = false, n = 0, failed = false;
const wait = (f) => { for (let i = 0; !fs.existsSync(f); i++) { if (i > 6000) throw new Error('nobody let ' + R.name + ' go'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
fs.linkSync = (a, b) => {
  const hold = /log-guard.[0-9]+$/.test(String(b)), end = /log-guard.[0-9]+[.]free$/.test(String(b));
  if (hold) {
    n++;
    if (n <= (R.land?.times ?? 0)) appendFileSync(R.land.file, JSON.stringify({ ...R.land.line, id: R.land.line.id.replace('NNN', String(100 + n)), at: new Date().toISOString() }) + '\\n');
    if (n <= (R.pause ?? 0)) { writeFileSync(at('at.' + n), ''); wait(at('go.' + n)); if (R.back) { const now = Date.now; Date.now = () => now() - R.back; } }
  }
  linkSync(a, b);
  if (hold) held = true;
  if (end) { held = false; gone = !!R.blind; }
};
fs.writeFileSync = (f, text, ...more) => {
  if (R.fail && !failed && typeof f === 'number' && String(text).includes(R.fail)) { failed = true; throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); }
  return writeFileSync(f, text, ...more);
};
fs.readFileSync = (f, ...more) => {
  if (gone && /[.]jsonl$/.test(String(f))) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
  return readFileSync(f, ...more);
};
fs.appendFileSync = (f, ...more) => (f === process.env.DEVTEAM_TEST_FOLD_TRACE ? appendFileSync(f, (held ? 'under' : 'before') + '\\n') : appendFileSync(f, ...more));
`;
const SUP = { DEVTEAM_ROLE: 'supervisor' };
const RATE = ['--stake', '1', '--urgency', '1'];
const YN = JSON.stringify([{ label: 'Yes' }, { label: 'No' }]);
const WORDS = ['Should checkout move to the new pricing page before launch?', 'Do invoices go out on the first business day of each month?', 'Can refunds skip the manual review queue under fifty dollars?', 'Will the mobile app share the website sign-in?', 'Does the archive keep attachments older than a year?', 'Is the weekly digest sent on Mondays or Fridays?', 'May support staff see full card numbers?', 'Should the map load before the list on slow phones?', 'Do trial accounts expire after two weeks of silence?', 'Can suppliers upload their own photographs?', 'Is dark mode the default for new visitors?', 'Should exports include deleted rows?', 'Does the kiosk print receipts without asking?', 'Will translators edit strings in the app itself?', 'Should alarms ring through quiet hours?', 'Are gift vouchers refundable in cash?', 'Does the forecast use last winter as its baseline?', 'Should the robot vacuum map be shared between floors?', 'Can guests rename a shared album?', 'Do penalties apply to late library books?', 'Is the garden sensor worth a paid data plan?', 'Should couriers photograph every doorstep?', 'Is the lift out of service on Sundays?', 'May apprentices sign for deliveries?', 'Does the choir rehearse in the main hall?', 'Should parking be free after eight?', 'Does the tram stop outside the library?', 'Are the cellar lights on a timer?', 'May members borrow the projector overnight?', 'Is the ferry timetable printed or online?', 'Should the oven preheat before the dough rests?', 'Do pilots file plans by telephone?', 'Should the clock tower chime at night?', 'Is the museum shop part of the ticket?', 'Must couriers photograph a parcel at the door?', 'Is the staff canteen menu shown on the lobby screen?'];
let F, RACES, nth = 0, asks = 0;
const DT = () => path.join(F.old, 'docs/devteam/scripts/devteam.mjs');
const lines = () => ['', 'outside'].flatMap((d) => { const dir = path.join(F.logDir, d); return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))) : []; });
const sets = (q) => lines().filter((l) => l.id === q && l.op === 'set');
const answers = (q) => sets(q).filter((l) => l.answer !== undefined).map((l) => l.answer);
const statuses = (q) => sets(q).filter((l) => l.status !== undefined).map((l) => l.status);
const view = (q) => JSON.parse(F.owner(['questions', '--id', q, '--json']))[0];
const first = (s) => s.split('\n')[0].trim();
const ask = (more = []) => first(F.sup(['ask', '--question', WORDS[asks++], '--choices', YN, '--recommendation', 'Yes', ...RATE, ...more]));
const withDefault = () => { const q = ask(['--default', 'Yes']); pastDeadline(F.old, q); return q; };
// what the owner writes in the planner's own thread, which is there from the first time
let talk = null;
const toPlanner = (words, q = null) => (talk ? F.say(talk, words, {}, { answering: q }) : (talk = F.start(`planner:${P.slice('plan-'.length)}`, words, {}, { answering: q })));
const about = (q) => first(F.owner(['thread', 'new', 'Tell me more about this', '--subject', JSON.stringify({ kind: 'item', ref: `question:${q}` })]));

// one command of the kit, with the hook in it: paused() once it is at the guard, go() lets it on, end: { status, out, err, folds }
function command(args, role = {}, { pause = 0, input = null, ...race } = {}) {
  const name = `c${++nth}`, folds = path.join(RACES, `${name}.folds`);
  const env = { ...F.env(role), NODE_OPTIONS: `--import=${path.join(RACES, 'hook.mjs')}`, RACE: JSON.stringify({ dir: RACES, name, pause, ...race }), DEVTEAM_TEST_FOLD_TRACE: folds };
  if (!('DEVTEAM_SUPERVISOR' in role)) delete env.DEVTEAM_SUPERVISOR;
  const p = spawn(process.execPath, [DT(), ...args], { cwd: F.old, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '', over = false;
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.stdin.on('error', () => {});
  p.stdin.end(input ?? '');
  const run = new Promise((resolve) => { p.on('close', (status) => { over = true; resolve({ status, out: out.trim(), err: err.trim(), folds: fs.existsSync(folds) ? fs.readFileSync(folds, 'utf8').trim().split('\n') : [] }); }); });
  // the log is never folded under the guard, by any command here, but in a fourth round
  const end = run.then((r) => { assert.equal(r.folds.filter((x) => x === 'under').length, race.land ? 1 : 0, `${args.join(' ')}: folds of the log under the guard`); return r; });
  return {
    end,
    paused: async (n = 1) => { await until(() => over || fs.existsSync(path.join(RACES, `${name}.at.${n}`)), `${args.join(' ')}: at the guard`); assert.ok(!over, `${args.join(' ')} ended before it reached the guard: ${err || out}`); },
    go: (n = 1) => fs.writeFileSync(path.join(RACES, `${name}.go.${n}`), ''),
  };
}
// command, with meanwhile run once it has checked and before it writes
async function between(args, role, meanwhile, more = {}) {
  const c = command(args, role, { pause: 1, ...more });
  await c.paused();
  try { await meanwhile(); } finally { c.go(); }
  return c.end;
}
const refused = (r, re) => { assert.equal(r.status, 1, `refused: ${r.out}${r.err}`); assert.match(r.err, re); };
const saved = (r, re) => { assert.equal(r.status, 0, r.err || r.out); if (re) assert.match(r.out, re); };

before(() => {
  F = fixture('answer-concurrent');
  RACES = path.join(F.base, 'races');
  write(path.join(RACES, 'hook.mjs'), HOOK);
});
after(() => F?.done());

test('two answers at the same moment: one is saved, and the other says it is already answered, by whom and with what', async () => {
  const q = ask();
  const both = [command(['answer', q, 'Yes'], {}, { pause: 1 }), command(['answer', q, 'No'], {}, { pause: 1 })];
  for (const c of both) await c.paused();
  for (const c of both) c.go();
  const ends = await Promise.all(both.map((c) => c.end));
  assert.equal(answers(q).length, 1, `one answer in the log: ${answers(q).join(', ')}`);
  assert.deepEqual(ends.map((r) => r.status).sort(), [0, 1]);
  const won = ends[0].status === 0 ? 0 : 1;
  assert.equal(view(q).answer, ['Yes', 'No'][won]);
  refused(ends[1 - won], new RegExp(`${q} is already answered: "${['Yes', 'No'][won]}" \\(the owner, 20[^)]*\\)`));
  assert.deepEqual(ends[won].folds, ['before'], 'the one saved read the log once, before the guard');
});

test('two answers to a detail question at the same moment: the second is refused, and not taken for a new answer', async () => {
  const q = first(F.sup(['ask', '--detail', '--ticket', 'web-01-price', '--question', WORDS[asks++], '--choices', YN, '--recommendation', 'Yes']));
  const r = await between(['answer', q, 'Yes'], {}, () => F.owner(['answer', q, 'No']));
  refused(r, new RegExp(`${q} is already answered: "No"`));
  assert.equal(sets(q).filter((l) => l.corrected !== undefined).length, 0);
  // one given once it is answered is their new answer, as before, though something lands meanwhile
  saved(await between(['answer', q, 'Yes after all'], {}, () => about(q)), /answered \S+ again/);
});

test('an answer that lands first stops a default: no default, and no act for one', async () => {
  const q = withDefault();
  const r = await between(['answer', q, '--defaulted'], SUP, () => F.owner(['answer', q, 'No']));
  refused(r, new RegExp(`${q} is already answered: "No" \\(the owner, `));
  assert.deepEqual([statuses(q), view(q).status, view(q).answer], [[], 'answered', 'No']);
  assert.equal(lines().filter((l) => l.type === 'act' && l.class === 'apply-default' && l.refs?.includes(q)).length, 0);
});

test("a default that lands first is replaced by the owner's answer, never the other way round", async () => {
  const q = withDefault();
  const r = await between(['answer', q, 'No'], {}, () => F.sup(['answer', q, '--defaulted']));
  saved(r, new RegExp(`answered ${q}`));
  assert.deepEqual([view(q).status, view(q).answer], ['answered', 'No']);
});

test('an answer and a withdrawal: whichever lands first stands, and the other says so', async () => {
  const q = ask();
  let r = await between(['withdraw', q, '--reason', 'moot'], SUP, () => F.owner(['answer', q, 'No']));
  refused(r, new RegExp(`${q} is already answered: "No" \\(the owner, `));
  assert.deepEqual([statuses(q), view(q).status], [[], 'answered']);
  assert.equal(lines().filter((l) => l.type === 'act' && l.class === 'withdraw-question' && l.refs?.includes(q)).length, 0);
  const q2 = ask();
  r = await between(['answer', q2, 'Yes'], {}, () => F.sup(['withdraw', q2, '--reason', 'moot']));
  refused(r, new RegExp(`${q2} is already withdrawn: "moot" \\(the supervisor, `));
  assert.deepEqual([answers(q2), view(q2).status], [[], 'withdrawn']);
});

test("the owner's turn that lands between a default's read and its write stops it", async () => {
  const a = F.pask(WORDS[asks++]);
  assert.equal(a.status, 0, a.err);
  const q = first(a.out);
  view(q);
  F.past(q);
  view(q);
  const r = await between(['answer', q, '--defaulted'], SUP, () => { toPlanner('Hold on, yearly might be better'); });
  refused(r, /the owner wrote in t-/);
  assert.deepEqual([statuses(q), view(q).status], [[], 'open'], 'their words are read first');
});

test("a \"Wait, no\" that lands before a job change's Yes is recorded from its turn stops it", async () => {
  const t = first(F.owner(['thread', 'new', 'Jobs', '--title', 'Jobs']));
  const change = JSON.stringify({ recurring: { nightly: { kind: 'check', title: 'Nightly', what: 'main is green', every: '6h', run: 'echo ok' } } });
  const q = /q-[0-9]+-[0-9]+-supervisor/.exec(F.sup(['thread', 'ask', t, '--class', 'recurring-edit', '--question', 'Add the nightly job?', '--recommendation', 'Yes', '--change', change]))[0];
  const yes = first(F.owner(['thread', 'say', t, 'Yes']));
  let no;
  const r = await between(['answer', q, 'Yes', '--from-turn', yes], SUP, () => { no = first(F.owner(['thread', 'say', t, 'Wait, no'])); });
  refused(r, new RegExp(`the owner wrote again after that turn \\(${no}\\)`));
  assert.deepEqual([answers(q), view(q).status], [[], 'open']);
});

test("the owner's resolve of the thread, with an outcome, stops that Yes as a turn would", async () => {
  const t = first(F.owner(['thread', 'new', 'More jobs', '--title', 'More jobs']));
  const change = JSON.stringify({ recurring: { weekly: { kind: 'check', title: 'Weekly', what: 'main is green', every: '7d', run: 'echo ok' } } });
  const q = /q-[0-9]+-[0-9]+-supervisor/.exec(F.sup(['thread', 'ask', t, '--class', 'recurring-edit', '--question', 'Add the weekly job?', '--recommendation', 'Yes', '--change', change]))[0];
  const yes = first(F.owner(['thread', 'say', t, 'Yes']));
  const r = await between(['answer', q, 'Yes', '--from-turn', yes], SUP, () => F.owner(['thread', 'resolve', t, '--outcome', 'leave the jobs alone']));
  refused(r, /the owner wrote again after that turn \(their resolve of/);
  assert.deepEqual(answers(q), []);
});

test("a withdrawal names what the owner wrote to the question while it was being withdrawn", async () => {
  toPlanner('Something else');
  const q = first(F.pask(WORDS[asks++]).out);
  let u;
  const r = await between(['withdraw', q, '--reason', 'moot'], SUP, () => { u = toPlanner('Yearly, please', q); });
  saved(r, new RegExp(`withdrew ${q} over what the owner wrote with its chip, never recorded`));
  const act = lines().find((l) => l.type === 'act' && l.class === 'withdraw-question' && l.refs?.includes(q));
  assert.ok(act.refs.includes(u) && act.what.includes('Yearly, please'), act.what);
});

test('one turn recorded as the answer to two questions at the same moment settles one', async () => {
  const t = first(F.owner(['thread', 'new', 'Two things', '--title', 'Two things']));
  const [a, b] = [0, 1].map(() => /q-[0-9]+-[0-9]+-supervisor/.exec(F.sup(['thread', 'ask', t, '--question', WORDS[asks++], '--recommendation', 'Yes']))[0]);
  const u = first(F.owner(['thread', 'say', t, 'Yes']));
  const r = await between(['answer', a, 'Yes', '--from-turn', u], SUP, () => F.sup(['answer', b, 'Yes', '--from-turn', u]));
  refused(r, new RegExp(`that turn already settled ${b}`));
  assert.deepEqual([answers(a).length, answers(b).length], [0, 1]);
});

test("the owner's no to the same remediation, given on another question, stops a default for it", async () => {
  // two questions of that class with a default, which ask only takes for a remediation set up on main
  const [q, other] = [withDefault(), withDefault()];
  for (const f of fs.readdirSync(F.logDir).filter((x) => x.startsWith('supervisor-')).map((x) => path.join(F.logDir, x))) {
    const was = cliRead(fs.readFileSync, fs, f, 'utf8');
    fs.writeFileSync(f, was.split('\n').map((l) => ([q, other].some((x) => l.includes(`"id":"${x}"`)) && l.includes('"question":') ? JSON.stringify({ ...JSON.parse(l), class: 'production-remediation', blocks: ['remediation:restart-web'] }) : l)).join('\n'));
  }
  const r = await between(['answer', q, '--defaulted'], SUP, () => F.owner(['answer', other, 'No']));
  refused(r, /the owner said no to restart-web/);
  assert.deepEqual([statuses(q), view(q).status], [[], 'open']);
});

test('a question it settles, closed meanwhile, is not said to be settled by it', async () => {
  const other = ask(['--ticket', 'web-01-price']), q = ask(['--ticket', 'web-01-price', '--stake', '3', '--settles', other, '--settles-if', 'Yes']);
  const t = about(q);
  F.sup(['thread', 'reply', t, 'Shall we?', '--refs', `question:${q}`]);
  const u = first(F.owner(['thread', 'say', t, 'Yes']));
  const r = await between(['answer', q, 'Yes', '--from-turn', u], SUP, () => F.sup(['withdraw', other, '--reason', 'moot']));
  saved(r, new RegExp(`answered ${q}`));
  assert.doesNotMatch(r.out, /it settles/);
});

test('nor is a turn whose words corrected a call of the supervisor meanwhile', async () => {
  const act = first(F.sup(['act', '--class', 'edit-text', '--what', 'reworded the footer']));
  const t = first(F.owner(['thread', 'new', 'About the footer', '--subject', JSON.stringify({ kind: 'item', ref: `act:${act}` })]));
  const q = /q-[0-9]+-[0-9]+-supervisor/.exec(F.sup(['thread', 'ask', t, '--question', WORDS[asks++], '--recommendation', 'Yes']))[0];
  const u = first(F.owner(['thread', 'say', t, 'No, put it back']));
  const r = await between(['answer', q, 'No', '--from-turn', u], SUP, () => F.sup(['correct', act, '--from-turn', u, '--said', 'No, put it back']));
  refused(r, new RegExp(`that turn already settled ${act}`));
  assert.deepEqual(answers(q), []);
});

test("a default is decided again when what the kit saw of a planner's question changes, and its deadline is asked of the clock as it is written", async () => {
  const planned = () => { const a = F.pask(WORDS[asks++]); assert.equal(a.status, 0, a.err); const q = first(a.out); view(q); F.past(q); view(q); return q; };
  const q = planned(), seen = path.join(F.old, 'docs/devteam/run/planner-questions-seen.json');
  let r = await between(['answer', q, '--defaulted'], SUP, () => { const m = JSON.parse(cliRead(fs.readFileSync, fs, seen, 'utf8')); m.q[q].hash = 'f'.repeat(32); fs.writeFileSync(seen, JSON.stringify(m)); });
  refused(r, new RegExp(`${q}'s words changed after this kit first saw them`));
  assert.deepEqual(statuses(q), []);
  const q2 = withDefault();
  r = await between(['answer', q2, '--defaulted'], SUP, () => {}, { back: 3600000 });
  refused(r, new RegExp(`${q2}'s default fires at `));
  assert.deepEqual(statuses(q2), []);
});

test('main and the settings file, each alone, are looked at again', async () => {
  const f = path.join(F.old, 'docs/devteam/project/settings.md'), was = cliRead(fs.readFileSync, fs, f, 'utf8');
  let r = await between(['answer', ask(), 'Yes'], {}, () => { F.g(['commit', '-q', '--allow-empty', '-m', 'main moves'], F.old); F.g(['push', '-q', 'origin', 'main'], F.old); });
  saved(r);
  assert.equal(r.folds.length, 2, 'decided again on the new main');
  try { r = await between(['answer', ask(), 'Yes'], {}, () => fs.writeFileSync(f, was.replace('"gates": {}', '"gates": {}, "stale_after_minutes": 47'))); } finally { fs.writeFileSync(f, was); }
  saved(r);
  assert.equal(r.folds.length, 2, 'decided again on the new settings');
});

test('a linked page that changed meanwhile stops the answer', async () => {
  const dir = path.join(F.old, '.worktrees/demo-01-draft/docs/devteam/project/artifacts/moved-mock');
  write(path.join(dir, 'artifact.json'), JSON.stringify({ v: 1, title: 'The mock', summary: 'A page to ask about', by: 'supervisor', for: [] }));
  write(path.join(dir, 'index.html'), '<!doctype html><title>The mock</title><p>first</p>\n');
  const q = ask(['--links', JSON.stringify([{ name: 'mock', title: 'The mock', artifact: 'moved-mock' }])]);
  const c = command(['answer', q, 'Yes'], {}, { pause: 2 });
  // it reads twice: what the question links is known only once it is read
  await c.paused();
  c.go();
  await c.paused(2);
  fs.appendFileSync(path.join(dir, 'index.html'), '<p>changed</p>\n');
  c.go(2);
  refused(await c.end, /links the artifact moved-mock, which changed since it was asked/);
  assert.deepEqual(answers(q), []);
});

test("a thread opened on the question meanwhile is resolved with the answer, and one the owner resolved meanwhile is left as they left it", async () => {
  const q = ask();
  let t;
  let r = await between(['answer', q, 'Yes'], {}, () => { t = about(q); });
  saved(r, new RegExp(`resolved ${t}: Answered: Yes`));
  const q2 = ask(), t2 = about(q2);
  r = await between(['answer', q2, 'Yes'], {}, () => F.owner(['thread', 'resolve', t2, '--outcome', 'never mind']));
  saved(r);
  assert.deepEqual(sets(t2).filter((l) => l.status !== undefined).map((l) => l.outcome), ['never mind']);
});

test("a trust ceiling lowered meanwhile stops an answer that sets more than it", async () => {
  const q = ask(['--class', 'new-feature', '--no-default', 'the owner decides this one']);
  const f = path.join(F.old, 'docs/devteam/project/settings.md'), was = cliRead(fs.readFileSync, fs, f, 'utf8');
  // an owner setting counts as main has it
  const land = (text) => { fs.writeFileSync(f, text); F.g(['commit', '-qam', 'settings'], F.old); F.g(['push', '-q', 'origin', 'main'], F.old); F.g(['fetch', '-q', 'origin'], F.old); };
  try {
    const r = await between(['answer', q, 'Yes', '--autonomy', '2'], {}, () => land(was.replace('"gates": {}', '"gates": {}, "autonomy_ceilings": { "new-feature": 1 }')));
    refused(r, /new-feature has a ceiling of rung 1/);
    assert.deepEqual(answers(q), []);
  } finally { land(was); }
});

test("a review's result: the one saved is the one on disk, though another was checked at the same moment, and what came on stdin is read once", async () => {
  write(path.join(F.old, 'review/page.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Check it</title></head><body><p>Look.</p></body></html>\n');
  F.g(['add', '-A'], F.old);
  F.g(['commit', '-qm', 'review page'], F.old);
  const review = () => { const q = first(F.sup(['ask', '--kind', 'review', '--question', WORDS[asks++], '--ref', 'main', '--page', 'review/page.html', ...RATE])); return { q, sha: view(q).review.page.sha256 }; };
  const result = ({ q, sha }, more) => JSON.stringify({ v: 1, question: q, review_sha256: sha, ...more });
  const give = (R, more) => [['answer', R.q, '--review-result', '-'], {}, { pause: 1, input: result(R, more) }];
  const A = review();
  const slow = command(...give(A, { pick: 'slow' }));
  await slow.paused();
  // the other one checks while the first waits, and is saved first
  saved(await command(give(A)[0], {}, { input: result(A, { pick: 'quick' }) }).end);
  slow.go();
  refused(await slow.end, new RegExp(`${A.q} is already answered`));
  assert.equal(view(A.q).result_status, 'verified');
  assert.equal(JSON.parse(F.owner(['review', 'result', A.q, '--json'])).pick, 'quick');
  // a draft that can't be removed is a step after the answer, like any other
  const C = review();
  fs.mkdirSync(path.join(F.old, 'docs/devteam/run/questions', C.q, 'draft.json'), { recursive: true });
  const back = await command(['answer', C.q, 'not good', '--decline']).end;
  saved(back, new RegExp(`sent back ${C.q}`));
  assert.match(back.err, new RegExp(`${C.q}'s answer is saved\\. Not done after it: draft \\(removing its saved draft: `));
  // and one that has to decide again still has its result
  const B = review();
  const [args, role, more] = give(B, { pick: 'again' });
  saved(await between(args, role, () => F.sup(['rate', B.q, '--urgency', '2']), more));
  assert.equal(view(B.q).result_status, 'verified');
});

test('a step that fails after the answer: it exits 0, says the answer is saved, and names what is missing', async () => {
  const q = ask(), t = about(q);
  let r = await command(['answer', q, 'Yes', '--rule', 'Always ask first'], {}, { fail: '"type":"knowledge"' }).end;
  saved(r, new RegExp(`answered ${q}`));
  assert.match(r.err, new RegExp(`${q}'s answer is saved\\. Not done after it: rule \\(its standing rule: ENOSPC\\); thread-resolve \\(its thread: ENOSPC\\)`));
  assert.deepEqual([answers(q), lines().filter((l) => l.type === 'knowledge' && l.evidence?.includes(q)).length, sets(t).length], [['Yes'], 0, 0]);
  // the thread alone
  const q2 = ask(), t2 = about(q2);
  r = await command(['answer', q2, 'Yes'], {}, { fail: `"id":"${t2}"` }).end;
  saved(r);
  assert.match(r.err, new RegExp(`${t2}: its lines were not all written \\(ENOSPC\\); ${q2} is answered`));
  assert.match(r.err, new RegExp(`${q2}'s answer is saved\\. Not done after it: thread-resolve \\(its thread: ENOSPC\\)`));
  // a default's act, and a withdrawal's
  const q3 = withDefault();
  r = await command(['answer', q3, '--defaulted'], SUP, { fail: '"type":"act"' }).end;
  saved(r, new RegExp(`defaulted ${q3}`));
  assert.match(r.err, new RegExp(`${q3}'s default is saved\\. Not done after it: act \\(the act that records it: ENOSPC\\)`));
  const q4 = ask();
  r = await command(['withdraw', q4, '--reason', 'moot'], SUP, { fail: '"type":"act"' }).end;
  saved(r, new RegExp(`withdrew ${q4}`));
  assert.match(r.err, new RegExp(`${q4}'s withdrawal is saved\\. Not done after it: act \\(the act that records it: ENOSPC\\)`));
  assert.deepEqual([view(q3).status, view(q4).status], ['defaulted', 'withdrawn']);
});

// a goal ready to be met, its check read once, and the question that asks the owner
function goalMet() {
  write(path.join(F.old, 'gaps.txt'), '0\n');
  write(path.join(F.old, 'runs.sh'), `echo run >> ${path.join(RACES, 'runs')}\ncat gaps.txt\n`);
  F.g(['add', '-A'], F.old);
  F.g(['commit', '-q', '--allow-empty', '-m', 'gaps'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
  const from = first(F.sup(['observe', '--subject', 'project', '--kind', 'note', '--detail', 'where the goal came from']));
  const g = F.sup(['goal', 'add', '--title', 'Floor repo', '--outcome', 'the floor holds', '--measure', 'floor gaps', '--target', '0', '--unit', 'gaps', '--direction', 'down', '--source', 'repo', '--check', 'sh runs.sh', '--non-goals', 'none', '--preconditions', 'a', 'b', '--from', from]);
  F.owner(['goal', 'decide', g, 'approve', '--force']);
  F.sup(['goal', 'reading', g, '--run']);
  const q = first(F.sup(['ask', '--class', 'goal-met', '--goal', g, '--recommendation', 'yes']));
  return { g, q };
}
test('the log unreadable once the answer is saved: the steps that read it are named, and the answer stands', async () => {
  const q = ask(), t = about(q);
  F.sup(['thread', 'reply', t, 'Shall we?', '--refs', `question:${q}`]);
  const u = first(F.owner(['thread', 'say', t, 'Yes']));
  const r = await command(['answer', q, 'Yes', '--from-turn', u], SUP, { blind: true }).end;
  saved(r, new RegExp(`answered ${q}`));
  assert.match(r.err, new RegExp(`${q}'s answer is saved\\. Not done after it: tell-asker \\(telling who waits on it: .*\\); held \\(saying which other question its turn holds: `));
  assert.deepEqual(answers(q), ['Yes']);
  // and after a default, and after a withdrawal
  const missed = (id, what) => new RegExp(`${id}'s ${what} is saved\\. Not done after it: tell-asker \\(telling who waits on it: `);
  const q2 = withDefault(), q3 = ask();
  const d = await command(['answer', q2, '--defaulted'], SUP, { blind: true }).end;
  saved(d, new RegExp(`defaulted ${q2}`));
  assert.match(d.err, missed(q2, 'default'));
  const w = await command(['withdraw', q3, '--reason', 'moot'], SUP, { blind: true }).end;
  saved(w, new RegExp(`withdrew ${q3}`));
  assert.match(w.err, missed(q3, 'withdrawal'));
  assert.deepEqual([view(q2).status, view(q3).status], ['defaulted', 'withdrawn']);
});

test("a step outside the log's guard that is refused after the answer is named the same way: a goal's own line", async () => {
  const { q } = goalMet();
  const runs = () => fs.readFileSync(path.join(RACES, 'runs'), 'utf8').trim().split('\n').length, had = runs();
  const r = await between(['answer', q, 'Yes'], {}, () => F.sup(['rate', q, '--urgency', '2']), { fail: '"status":"met"' });
  saved(r, new RegExp(`answered ${q}`));
  assert.match(r.err, new RegExp(`${q}'s answer is saved\\. Not done after it: goal-met \\(the goal's own lines: `));
  assert.equal(runs() - had, 1, "the goal's check ran once, though the answer was decided twice");
});

test("a goal the owner lets go while their Yes to it waits is not marked met", async () => {
  const { g, q } = goalMet();
  const r = await between(['answer', q, 'Yes'], {}, () => F.owner(['goal', 'status', g, 'abandoned', '--reason', 'moot']));
  refused(r, new RegExp(`${g} changed while its check ran; nothing was answered`));
  assert.deepEqual([answers(q), lines().filter((l) => l.id === g && l.status === 'met').length], [[], 0]);
});

test('setting a finding aside is named too when it fails after the Yes', async () => {
  const f = path.join(F.old, 'docs/devteam/project/settings.md');
  fs.writeFileSync(f, cliRead(fs.readFileSync, fs, f, 'utf8').replace('"worktree_files": ["config/dev.key"]', '"worktree_files": ["config/dev.key", "config/master.key"]'));
  write(path.join(F.old, 'config/credentials.yml.enc'), 'not real\n');
  F.g(['add', '-A'], F.old);
  F.g(['commit', '-qm', 'a key'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
  const q = F.sup(['ask', '--acks', 'production-key-in-worktrees config/master.key', '--question', WORDS[asks++], '--recommendation', 'Yes', ...RATE]).split('\n').pop().trim();
  const r = await command(['answer', q, '--choice', 'Yes'], {}, { fail: '"kind":"finding-ack"' }).end;
  saved(r, new RegExp(`answered ${q}`));
  assert.match(r.err, new RegExp(`${q}'s answer is saved\\. Not done after it: acks \\(setting its finding aside, which the owner can still do with ack --owner: `));
});

test('an answer whose own line fails is not saved, and says so', async () => {
  const q = ask();
  refused(await command(['answer', q, 'Yes'], {}, { fail: `"id":"${q}"` }).end, /nothing was saved: ENOSPC/);
  // a long one, whose parts were written
  const long = `Yes ${crypto.randomBytes(30000).toString('hex')}`;
  const r = await command(['answer', q, '--words-stdin'], {}, { fail: '"words_whole"', input: long }).end;
  refused(r, new RegExp(`${q} could not be answered: only a part of your words was written \\(ENOSPC\\)`));
  assert.equal(view(q).status, 'open');
  // and given again it is kept whole
  saved(await command(['answer', q, '--words-stdin'], {}, { input: long }).end);
  assert.equal(view(q).answer, long);
});

test('a question that keeps changing: the fourth round reads the log under the guard, once, and saves', async () => {
  const q = ask();
  const file = path.join(F.logDir, `supervisor-${new Date().toISOString().slice(0, 7)}.jsonl`);
  const r = await command(['answer', q, 'Yes'], {}, { land: { times: 3, file, line: { v: 1, id: q, type: 'question', op: 'set', by: 'supervisor', urgency: 2 } } }).end;
  saved(r, new RegExp(`answered ${q}`));
  assert.deepEqual(r.folds, ['before', 'before', 'before', 'under']);
  assert.deepEqual(answers(q), ['Yes']);
});

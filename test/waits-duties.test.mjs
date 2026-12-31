// Duties and loop records (kit-579; design every-wait-names-its-cause-and-every-put, "Duties and loop
// records"): a retro fallen due is the supervisor's move duty:retro (D1) from retroDue()'s due_since,
// until a retro is closed; an act or decision the owner corrected with no repair since is the
// supervisor's move record:<id> (L1) from the correction, until `repair` records one; an
// improvement-trial act no outcome observation names, older than retro_every_days, is the supervisor's
// move record:<a-id> (L2) from the trial plus retro_every_days, until an outcome names it. A trial the
// supervisor or the owner extended (a trial-extended observation) stays open, and its L2 is timed from
// the newest extension (kit-2332). Fixture
// projects drive the real CLI; lines the test needs at a time it picks are written by hand, as the
// kit writes them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fleetFixture, line } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const stamp = (at) => `${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}`;

function setup(name) {
  const F = fleetFixture(name);
  const { old } = F;
  const sup = (args) => F.ok(old, args, SUP);
  const owner = (args) => F.ok(old, args);
  let n = 0;
  // a line as `by` would have written it at ms, in its writer's file; returns its id and time
  const hand = (o, ms, by = 'supervisor') => {
    const at = iso(ms + (n++ % 1000));
    const id = o.id ?? `${{ observation: 'o', act: 'a', decision: 'd' }[o.type]}-${stamp(at)}-${by}`;
    const dir = path.join(old, 'docs/devteam/run/log');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, /^(supervisor|owner|plan-.+)$/.test(by) ? `${by}-${at.slice(0, 7)}.jsonl` : `${by}.jsonl`), line({ op: 'new', ...o, id, at, by }));
    return { id, at };
  };
  // a closed retro, as `retro close` writes it
  const retroAt = (ms) => hand({ type: 'observation', source: 'supervisor', subject: 'project', kind: 'retro', detail: 'a retro', source_ref: `project/retros/${iso(ms).slice(0, 10)}.md`, refs: [] }, ms);
  // a feature's only ticket, landed on main at ms: a commit whose subject starts with its id
  const landed = (id, feature, ms) => {
    hand({ type: 'ticket', id, title: id, feature, component: 'kit', kind: 'build', size: 'S', risk: 'normal', serves: [], notes: 'a ticket', depends_on: [], touches: ['README.md'], done_when: ['it works'] }, ms - DAY);
    const e = { ...process.env, GIT_COMMITTER_DATE: iso(ms), GIT_AUTHOR_DATE: iso(ms) };
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', `${id}: merged`], { cwd: old, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    F.g(['push', '-q', 'origin', 'main'], old);
    F.g(['fetch', '-q', 'origin'], old);
  };
  // the time of the latest line that set field on id, read from the live log
  const setAt = (id, field) => {
    const dir = path.join(old, 'docs/devteam/run/log');
    const ls = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    return ls.filter((l) => l.op === 'set' && l.id === id && l[field] !== undefined).map((l) => l.at).sort().at(-1) ?? assert.fail(`a line set ${field} on ${id}`);
  };
  const moves = () => JSON.parse(sup(['moves', '--json'])).moves;
  const move = (subject) => { const ms = moves().filter((m) => m.subject === subject); assert.ok(ms.length <= 1, `one move per subject: ${JSON.stringify(ms)}`); return ms[0] ?? null; };
  return { ...F, sup, owner, hand, retroAt, landed, setAt, moves, move };
}

test('waits A22: a retro fallen due is duty:retro, D1, the supervisor\'s, since retroDue()\'s due_since; a feature finished since the last retro makes it too; closing a retro ends it', async (t) => {
  const F = setup('waits-a22');
  after(() => F.done());
  await t.test('no retro in retro_every_days (7): D1, since the last retro plus 7 days', () => {
    const last = F.retroAt(Date.now() - 8 * DAY);
    const m = F.move('duty:retro');
    assert.ok(m, 'a due retro is a move');
    assert.equal(m.move, 'hold-retro');
    assert.equal(m.holder, 'supervisor');
    assert.match(m.words, /^Hold the retro: 7 days since the last retro/);
    assert.equal(m.command, 'retro');
    assert.equal(m.since, iso(Date.parse(last.at) + 7 * DAY), 'since is due_since: 7 days after the last retro');
  });
  await t.test('a retro 2 days old: not due', () => {
    F.retroAt(Date.now() - 2 * DAY);
    assert.equal(F.move('duty:retro'), null, 'not due: no move');
  });
  await t.test('a feature finished since the last retro: D1, since it finished, naming it', () => {
    const at = Date.now() - 12 * HOUR;
    F.landed('kit-901-export', 'export', at);
    const m = F.move('duty:retro');
    assert.ok(m, 'a finished feature brings the retro forward');
    assert.equal(m.holder, 'supervisor');
    assert.match(m.words, /^Hold the retro: feature export finished /);
    assert.equal(m.since, new Date(Math.floor(at / 1000) * 1000).toISOString(), 'since the commit that finished it');
  });
  await t.test('closing a retro ends it', () => {
    const r = F.sup(['retro']);
    const date = /retros\/(\d{4}-\d{2}-\d{2})\.md/.exec(r)?.[1];
    assert.ok(date, r);
    F.sup(['retro', 'close', date, '--summary', 'went fine']);
    assert.equal(F.move('duty:retro'), null, 'no duty once the retro is closed');
  });
});

test('waits A23: an act the owner corrected with no repair is L1 on record:<id> until repair; an improvement-trial older than retro_every_days with no outcome naming it is L2 until one does', async (t) => {
  const F = setup('waits-a23');
  after(() => F.done());
  await t.test('L1: an act the owner corrected is the supervisor\'s move from the correction, until repair', () => {
    const a = F.hand({ type: 'act', class: 'merge', what: 'merged kit-11 before its review', refs: ['kit-11'], reversible: false }, Date.now() - 3 * HOUR);
    assert.equal(F.move(`record:${a.id}`), null, 'not corrected: no move');
    F.owner(['correct', a.id, '--reason', 'it skipped its review']);
    const at = F.setAt(a.id, 'corrected');
    const m = F.move(`record:${a.id}`);
    assert.ok(m, 'a corrected act with no repair is a move');
    assert.equal(m.move, 'repair-correction');
    assert.equal(m.words, 'Repair what was corrected: merged kit-11 before its review');
    assert.equal(m.holder, 'supervisor');
    assert.deepEqual(m.ref, { kind: 'a', id: a.id });
    assert.equal(m.title, 'merged kit-11 before its review');
    assert.equal(m.since, at, 'since the correction');
    assert.equal(m.command, `repair ${a.id} --how undo|fix-ticket|none`);
    F.sup(['repair', a.id, '--how', 'fix-ticket']);
    assert.equal(F.move(`record:${a.id}`), null, 'repaired: no move');
  });
  await t.test('L1: a decision the owner corrected is one too, with no ref (its id is in the subject)', () => {
    const d = F.hand({ type: 'decision', class: 'approve-spec', what: 'approve kit-12 spec', refs: ['kit-12'], rationale: 'it reads well' }, Date.now() - 2 * HOUR);
    F.owner(['correct', d.id, '--reason', 'its review was stale']);
    const m = F.move(`record:${d.id}`);
    assert.ok(m, 'a corrected decision with no repair is a move');
    assert.equal(m.move, 'repair-correction');
    assert.equal(m.ref, null);
    F.sup(['repair', d.id, '--how', 'none']);
    assert.equal(F.move(`record:${d.id}`), null, 'repaired: no move');
  });
  await t.test('L1: the supervisor\'s own correction at a retro is no move', () => {
    const d = F.hand({ type: 'decision', class: 'approve-spec', what: 'approve kit-13 spec', refs: ['kit-13'], rationale: 'it reads well' }, Date.now() - HOUR);
    F.sup(['correct', d.id, '--retro', '--reason', 'wrong refs']);
    assert.equal(F.move(`record:${d.id}`), null, 'a supervisor\'s own correction: no move');
  });
  await t.test('L2: a trial 8 days old with no outcome is the supervisor\'s move from the trial plus 7 days; one 3 days old is none; an outcome naming it ends it', () => {
    const old = F.hand({ type: 'act', class: 'improvement-trial', what: 'try task reviews on fast', refs: [], reversible: true }, Date.now() - 8 * DAY);
    const young = F.hand({ type: 'act', class: 'improvement-trial', what: 'try shorter briefs', refs: [], reversible: true }, Date.now() - 3 * DAY);
    const m = F.move(`record:${old.id}`);
    assert.ok(m, 'a trial past retro_every_days with no outcome is a move');
    assert.equal(m.move, 'record-outcome');
    assert.equal(m.words, 'Record the trial\'s outcome: try task reviews on fast');
    assert.equal(m.holder, 'supervisor');
    assert.deepEqual(m.ref, { kind: 'a', id: old.id });
    assert.equal(m.since, iso(Date.parse(old.at) + 7 * DAY), 'since the trial plus retro_every_days');
    assert.match(m.command, new RegExp(`^observe --kind outcome .*--refs ${old.id}`));
    assert.equal(F.move(`record:${young.id}`), null, 'younger than retro_every_days: no move');
    F.sup(['observe', '--kind', 'outcome', '--subject', 'process', '--refs', old.id, '--valence', '1', '--detail', 'first-pass rejection fell']);
    assert.equal(F.move(`record:${old.id}`), null, 'an outcome naming it ends it');
  });
  await t.test('one move per record: a trial the owner corrected, unrepaired and with no outcome, is L1 alone', () => {
    const tr = F.hand({ type: 'act', class: 'improvement-trial', what: 'try no plan review', refs: [], reversible: true }, Date.now() - 9 * DAY);
    F.owner(['correct', tr.id, '--reason', 'it lowered review depth']);
    const ms = F.moves().filter((m) => m.subject === `record:${tr.id}`);
    assert.deepEqual(ms.map((m) => m.move), ['repair-correction'], 'L1 before L2, one move on the subject');
  });
  await t.test('quiet as D1 is: while a fleet move holds Upkeep, L1 and L2 are shown, quiet, with no flag; pressed again once it runs', () => {
    const a = F.hand({ type: 'act', class: 'merge', what: 'merged kit-14 early', refs: ['kit-14'], reversible: false }, Date.now() - 3 * HOUR);
    F.owner(['correct', a.id, '--reason', 'too early']);
    const tr = F.hand({ type: 'act', class: 'improvement-trial', what: 'try one reviewer', refs: [], reversible: true }, Date.now() - 10 * DAY);
    F.owner(['fleet', 'park', '--move', '--owner', '--reason', 'a test']);
    for (const id of [a.id, tr.id]) {
      const m = F.move(`record:${id}`);
      assert.equal(m?.quiet, 'hold', `quiet while a move holds Upkeep: ${id}`);
      assert.equal(m.flag, null);
    }
    F.owner(['fleet', 'unpark', '--owner']);
    for (const id of [a.id, tr.id]) assert.equal(F.move(`record:${id}`)?.quiet, null, `pressed again once Upkeep runs: ${id}`);
  });
  await t.test('the retro draft lists the same open trials: one with no outcome, not one an outcome names', () => {
    const open = F.hand({ type: 'act', class: 'improvement-trial', what: 'try a lighter plan', refs: [], reversible: true }, Date.now() - DAY);
    const done = F.hand({ type: 'act', class: 'improvement-trial', what: 'try a second reader', refs: [], reversible: true }, Date.now() - DAY);
    F.sup(['observe', '--kind', 'outcome', '--subject', 'process', '--refs', done.id, '--valence', '0', '--detail', 'no change']);
    const line = F.sup(['retro', '--print']).split('\n').find((l) => l.startsWith('- **Trials without an outcome:** ')) ?? assert.fail('the draft has its trials line');
    assert.ok(line.includes(`${open.id} try a lighter plan`), `the draft lists the open trial: ${line}`);
    assert.ok(!line.includes(done.id), `the draft leaves out a trial an outcome names: ${line}`);
  });
});

// kit-2332: a trial that goes on stays open, and says so
const TRIALS = '- **Trials without an outcome:** ';
const trialsOf = (F) => {
  const ls = F.sup(['retro', '--print']).split('\n');
  const i = ls.findIndex((l) => l.startsWith(TRIALS));
  assert.ok(i >= 0, 'the draft has its trials line');
  return { line: ls[i], under: ls[i + 1] };
};
const trialAt = (F, what, ms) => F.hand({ type: 'act', class: 'improvement-trial', what, refs: [], reversible: true }, ms);
const extendAt = (F, id, ms, by = 'supervisor') => F.hand({ type: 'observation', source: by.startsWith('kit-') ? 'worker' : by.startsWith('session-') ? 'session' : by.startsWith('plan-') ? 'planner' : by, subject: id, kind: 'trial-extended', detail: 'too few tickets yet', refs: [id], ...(by === 'owner' ? { channel: 'cli' } : {}) }, ms, by);
const outcomeAt = (F, id, ms) => F.hand({ type: 'observation', source: 'supervisor', subject: 'process', kind: 'outcome', detail: 'no change', valence: 0, refs: [id] }, ms);

test('waits A23: a trial the supervisor or the owner extended stays open until an outcome, its move timed from the newest extension; anyone else\'s extension is ignored', async (t) => {
  const F = setup('waits-extended');
  after(() => F.done());
  const now = Date.now();
  const due = (id) => { const m = F.move(`record:${id}`); return m && [m.move, m.since]; };
  const from = (at) => ['record-outcome', iso(Date.parse(at) + 7 * DAY)];
  await t.test('the draft lists an extended trial with its newest extension\'s day, the supervisor\'s or the owner\'s, and what ends or extends one', () => {
    const none = trialsOf(F);
    assert.equal(none.line, `${TRIALS}none`);
    assert.match(none.under, /^- \*\*Problems:/, 'no trial open: nothing said under the line');
    const sup = trialAt(F, 'try one', now - 30 * DAY), own = trialAt(F, 'try two', now - 30 * DAY), plain = trialAt(F, 'try three', now - 30 * DAY);
    const e = extendAt(F, sup.id, now - 3 * DAY); extendAt(F, sup.id, now - 12 * DAY);
    const o = extendAt(F, own.id, now - 4 * DAY, 'owner');
    const { line, under } = trialsOf(F);
    assert.equal(line, `${TRIALS}${sup.id} try one (last extended ${e.at.slice(0, 10)}); ${own.id} try two (last extended ${o.at.slice(0, 10)}); ${plain.id} try three`);
    assert.equal(under, '  - An outcome naming a trial ends it. A trial-extended observation keeps it open, and says why: `observe --kind trial-extended --subject <trial id> --refs <trial id> --detail "<why it goes on>"`');
  });
  await t.test('an outcome ends an extended trial, whichever came last', () => {
    const a = trialAt(F, 'try four', now - 30 * DAY), b = trialAt(F, 'try five', now - 30 * DAY);
    extendAt(F, a.id, now - 9 * DAY); extendAt(F, b.id, now - 8 * DAY);
    const before = trialsOf(F).line;
    for (const x of [a, b]) assert.ok(before.includes(x.id), 'open until its outcome');
    outcomeAt(F, a.id, now - 2 * DAY); outcomeAt(F, b.id, now - 10 * DAY);
    const line = trialsOf(F).line;
    assert.ok(!line.includes(a.id), 'the outcome came last: ended');
    assert.ok(!line.includes(b.id), 'the extension came last: ended all the same');
    for (const x of [a, b]) assert.equal(due(x.id), null, 'and no move');
  });
  await t.test('its move falls due retro_every_days after the newest extension', () => {
    const late = trialAt(F, 'try six', now - 30 * DAY), soon = trialAt(F, 'try seven', now - 30 * DAY), plain = trialAt(F, 'try eight', now - 30 * DAY);
    const e = extendAt(F, late.id, now - 8 * DAY); extendAt(F, late.id, now - 20 * DAY);
    extendAt(F, soon.id, now - 6 * DAY);
    const own = trialAt(F, 'try owned', now - 30 * DAY), o = extendAt(F, own.id, now - 8 * DAY, 'owner');
    // one line extending two trials, about neither: the refs name them, as an outcome's do
    const [r1, r2] = ['try ref one', 'try ref two'].map((what) => trialAt(F, what, now - 30 * DAY));
    const both = F.hand({ type: 'observation', source: 'supervisor', subject: 'process', kind: 'trial-extended', detail: 'both go on', refs: [r1.id, r2.id] }, now - 9 * DAY);
    assert.deepEqual(due(late.id), from(e.at), 'extended 8 days ago: due since a day ago');
    assert.equal(due(soon.id), null, 'extended 6 days ago: not due');
    assert.deepEqual(due(own.id), from(o.at), 'the owner\'s moves it too');
    for (const x of [r1, r2]) assert.deepEqual(due(x.id), from(both.at), 'every trial in the refs, whatever the subject');
    assert.deepEqual(due(plain.id), from(plain.at), 'never extended: due from its start');
  });
  await t.test('a worker\'s, a planner\'s, a session\'s or the responder\'s extension changes nothing', () => {
    const tr = trialAt(F, 'try nine', now - 30 * DAY);
    for (const by of ['kit-901-export', 'plan-export', 'session-t-20261201-101500000-owner', 'responder']) {
      const e = extendAt(F, tr.id, now - DAY, by);
      assert.ok(JSON.parse(F.sup(['log', '--type', 'observation', '--json'])).some((x) => x.id === e.id), `the log reads the line by ${by}`);
      assert.deepEqual(due(tr.id), from(tr.at), `${by}: due from its start`);
    }
    assert.ok(trialsOf(F).line.endsWith(`${tr.id} try nine`), 'the draft gives it no extension');
  });
});

test('waits A23: three trials extended on three days, with the draft\'s own command, are no recurring signal and owe no explanation', () => {
  // the kit's commit is dated before the lines: signals older than the kit are set aside
  process.env.GIT_COMMITTER_DATE = iso(Date.now() - 90 * DAY);
  let F;
  try { F = setup('waits-extended-signals'); } finally { delete process.env.GIT_COMMITTER_DATE; }
  after(() => F.done());
  const now = Date.now();
  const ids = [1, 2, 3].map((n) => trialAt(F, `try ${n}`, now - 10 * DAY).id);
  const cmd = /`(observe --kind trial-extended [^`]+)`/.exec(trialsOf(F).under)?.[1] ?? assert.fail('the draft gives the command');
  const dir = path.join(F.old, 'docs/devteam/run/log');
  ids.forEach((id, i) => {
    const o = F.sup(cmd.replaceAll('<trial id>', id).match(/"[^"]*"|\S+/g).map((a) => a.replace(/^"|"$/g, ''))).split('\n')[0].trim();
    // the line it wrote, moved to 4, 3 and 2 days ago
    const moved = fs.readdirSync(dir).filter((f) => f.startsWith('supervisor-')).some((f) => {
      const file = path.join(dir, f), ls = cliRead(fs.readFileSync, fs, file, 'utf8').split('\n').filter(Boolean), at = ls.findIndex((l) => JSON.parse(l).id === o);
      if (at < 0) return false;
      const { id: _i, at: _a, by: _b, op: _o, ...said } = JSON.parse(ls[at]);
      fs.writeFileSync(file, `${ls.filter((_, k) => k !== at).join('\n')}\n`);
      F.hand(said, now - (4 - i) * DAY);
      return true;
    });
    assert.ok(moved, `the command wrote ${o}`);
  });
  assert.equal(trialsOf(F).line.match(/last extended/g)?.length, 3, 'all three are extended');
  const kinds = () => JSON.parse(F.sup(['metrics', '--json'])).findings.filter((f) => f.kind === 'salient-unexplained').map((f) => f.detail);
  const recurring = () => F.sup(['retro', '--print']).split('\n').find((l) => l.startsWith('- **Recurring, unexplained:** '));
  assert.deepEqual([recurring(), kinds()], ['- **Recurring, unexplained:** none', []]);
  // the same check does see one: a single trial extended on three days
  for (const d of [4, 3, 2]) extendAt(F, ids[0], now - d * DAY);
  assert.match(recurring(), new RegExp(`trial-extended:${ids[0]} x4`));
  assert.match(kinds().join(), new RegExp(`trial-extended:${ids[0]}`));
});

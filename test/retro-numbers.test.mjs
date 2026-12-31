// The retro and metrics show what their numbers leave out (kit-2330): all spend per merge and the merged
// tickets with no spend beside usd per merged ticket, recorded incidents beside escaped defects, the gates
// that flipped beside flaky tests, and the review rate since the last retro beside the one of all time.
// Fixture projects drive the real CLI; times are hand-dated log lines and reviews' own Date lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fleetFixture, json, line, testDir, write } from './lib/kit.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const H = 3600000;
const DAY = 24 * H;
const PREFIX = { phase: 'h', spend: 's', observation: 'o', problem: 'p', gate: 'r' };
const FREEZE = pathToFileURL(path.join(testDir, 'lib', 'freeze-clock.mjs')).href;
const iso = (ms) => new Date(ms).toISOString();
const NEW_KEYS = ['usd_all', 'usd_all_per_merged', 'merged_without_cost', 'incidents', 'flaky_gates'];

function project(name) {
  const F = fleetFixture(name);
  const { old, ok, g } = F;
  const logDir = path.join(old, 'docs/devteam/run/log');
  const T0 = Date.now();
  let n = 0;
  // a line as the kit writes it, dated agoMs back, each at a ms of its own
  const hand = (by, o, agoMs) => {
    const at = iso(T0 - agoMs + n++);
    const id = `${PREFIX[o.type]}-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-${by}`;
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, by === 'supervisor' ? `${by}-${at.slice(0, 7)}.jsonl` : `${by}.jsonl`), line({ op: 'new', ...o, id, at, by }));
    return id;
  };
  const add = (id) => ok(old, ['ticket', 'add', id, '--json', JSON.stringify({ title: id, feature: 'chores', component: 'app', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: [`${id}/**`], done_when: ['the tidy check passes'], notes: 'n' })], SUP);
  return {
    ...F, hand, T0,
    metrics: () => json(ok(old, ['metrics', '--json'], SUP)),
    // a command with its clock stopped at `at`, so two of them give an open ticket the same hours
    frozen: (args, at) => {
      const r = spawnSync(process.execPath, ['--import', FREEZE, path.join(old, 'docs/devteam/scripts/devteam.mjs'), ...args], { cwd: old, env: F.env({ ...SUP, DEVTEAM_TEST_FREEZE_AT: at }), encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    },
    retro: () => ok(old, ['retro', '--print'], SUP),
    // a ticket at work since agoMs back
    start: (id, agoMs = 5 * H) => { add(id); hand(id, { type: 'phase', from: null, to: 'build' }, agoMs); },
    merge: (id) => { g(['commit', '-qm', `${id}: done`, '--allow-empty'], old); g(['push', '-q', 'origin', 'main'], old); },
    spend: (who, role, phase, usd, agoMs = 2 * H) => hand('supervisor', { type: 'spend', who, role, phase, through: iso(T0 - agoMs), usd, input_tokens: 0, output_tokens: 1000, cache_read_tokens: 0, cache_write_tokens: 0, by_model: { 'claude-opus-5-5': { usd, output_tokens: 1000 } } }, agoMs),
    problem: (title, agoMs, more) => hand('supervisor', { type: 'problem', title, severity: 3, realized: true, status: 'open', ...more }, agoMs),
    incident: (detail, agoMs) => hand('supervisor', { type: 'observation', source: 'supervisor', subject: 'box', kind: 'incident', detail, severity: 3, valence: -1 }, agoMs),
    // the last retro, closed agoMs back, its file holding nums
    closed: (agoMs, nums) => {
      write(path.join(old, 'docs/devteam/project/retros/2026-01-01.md'), `# Retro\n\n\`\`\`json devteam-retro\n${JSON.stringify(nums)}\n\`\`\`\n`);
      return hand('supervisor', { type: 'observation', source: 'supervisor', subject: 'project', kind: 'retro', detail: 'went well', source_ref: 'project/retros/2026-01-01.md' }, agoMs);
    },
    review: (id, file, verdict, date) => write(path.join(old, `docs/devteam/project/tickets/${id}/reviews/${file}`), `# Review\n\n- Reviewer: r\n${date ? `- Date: ${date}\n` : ''}\nVerdict: ${verdict} ${'a'.repeat(40)}\n`),
    land: () => { g(['add', '-A'], old); g(['commit', '-qm', 'records', '--allow-empty'], old); g(['push', '-q', 'origin', 'main'], old); },
  };
}
// the Numbers table as [label, now, previous] rows, and the JSON block under it
const table = (text) => text.split('\n').filter((l) => /^\| [a-z]/.test(l)).map((l) => l.slice(2, -2).split(/ (?<!\\)\| /));
const block = (text) => JSON.parse(text.match(/```json devteam-retro\n(.*)\n```/)[1]);

test('scoreboard: all spend per merge', () => {
  const P = project('sb-spend');
  try {
    const none = P.metrics().efficiency;
    for (const k of ['usd_all_per_merged', 'merged_without_cost', 'incidents']) assert.ok(!(k in none), `an empty project has no ${k}`);
    P.start('sb-01-paid'); P.start('sb-02-free'); P.start('sb-03-open');
    P.merge('sb-01-paid'); P.merge('sb-02-free');
    const unspent = P.metrics();
    assert.equal(unspent.tickets_merged, 2);
    assert.strictEqual(unspent.efficiency.usd_all_per_merged, null, 'merges and no spend recorded: null, not 0');
    assert.equal(unspent.efficiency.merged_without_cost, 2);
    P.spend('sb-01-paid', 'worker', 'build', 10);
    P.spend('sb-03-open', 'worker', 'build', 4);
    P.spend('supervisor', 'supervisor', 'supervisor', 5.5);
    P.spend('plan-sb', 'planner', 'planning', 3);
    const m = P.metrics();
    assert.equal(m.cost.usd_per_merged_ticket, 10, 'as before: the one merged ticket with spend');
    // 10 + 4 + 5.5 + 3 = 22.5, over 2 merges
    assert.equal(m.efficiency.usd_all_per_merged, 11.25);
    assert.equal(m.efficiency.merged_without_cost, 1);
  } finally { P.done(); }
});

test('scoreboard: incidents', () => {
  const P = project('sb-inc');
  try {
    P.problem('Too old', 9 * DAY, { fingerprints: ['web:down:a'] });
    P.incident('an old one', 9 * DAY);
    P.problem('A risk nobody saw in production', 2 * DAY, {});
    const alone = P.incident('the box ran out of memory', 3 * DAY);
    const same = P.incident('checkout was down', 4 * DAY);
    const mid = P.problem('Checkout down', 2 * DAY, { fingerprints: ['web:down:b'], refs: [same] });
    // named by an incident problem made before the window
    const early = P.incident('the mail bounce, again', DAY);
    P.problem('Mail bounces', 8 * DAY, { fingerprints: ['web:down:c'], refs: [early] });
    // a problem that is no incident names it: still counted
    const noted = P.incident('the queue stuck', H);
    P.problem('Queues are fragile', H / 2, { refs: [noted] });
    const got = json(P.ok(P.old, ['metrics', '--json', '--since', iso(P.T0 - 7 * DAY)], SUP)).efficiency;
    assert.deepEqual(got.incidents, { count: 3, ids: [alone, mid, noted] });
    assert.strictEqual(got.usd_all_per_merged, null, 'no merge: null');

    // incidentsSince itself, as a week's figures ask it, in the fixture's own kit started as its CLI starts:
    // a window that ends before the problem naming the observation was made doesn't count that observation,
    // so the next week, with the problem in it, counts the incident once
    const lib = (f) => JSON.stringify(pathToFileURL(path.join(P.old, 'docs/devteam/scripts/lib', f)).href);
    // the last two end and begin at a record's own ms: from it, up to but not at it
    const at = (id) => Date.parse(id.replace(/^.-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)(\d{3})-.*$/, '$1-$2-$3T$4:$5:$6.$7Z'));
    const weeks = [[P.T0 - 5 * DAY, P.T0 - 2.5 * DAY], [P.T0 - 2.5 * DAY, P.T0 - 1.5 * DAY], [P.T0 - 2 * DAY + 2 * H, P.T0], [P.T0 - 5 * DAY, at(alone)], [at(alone), at(mid)]];
    const code = `process.argv.splice(1, 0, ${JSON.stringify(path.join(P.old, 'docs/devteam/scripts/cli.mjs'))}, 'metrics');
      const { init } = await import(${lib('state.mjs')}); await import(${lib('dispatch.mjs')}); await init();
      const { incidentsSince } = await import(${lib('orient.mjs')});
      console.log(JSON.stringify(${JSON.stringify(weeks)}.map(([since, until]) => incidentsSince(since, until))));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: P.old, env: P.env(SUP), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(json(r.stdout), [{ count: 1, ids: [alone] }, { count: 1, ids: [mid] }, { count: 1, ids: [noted] }, { count: 0, ids: [] }, { count: 1, ids: [alone] }]);
  } finally { P.done(); }
});

test('retro: each number has what it leaves out right after it, and the review rate since the last retro is its own', () => {
  const P = project('sb-retro');
  try {
    // no earlier retro, nothing merged, spent or recorded
    const first = P.retro();
    assert.ok(!table(first).some(([k]) => /since the last retro/.test(k)), 'no earlier retro: no row since it');
    assert.deepEqual(NEW_KEYS.map((k) => block(first)[k]), [0, null, 0, { count: 0, ids: [] }, {}]);
    assert.ok(!('first_pass_rejection_since_last_retro' in block(first)));

    // one ticket merged before the last retro, two after it, one still open
    for (const id of ['sb-10-before', 'sb-11-after', 'sb-12-after', 'sb-13-open']) P.start(id, 4 * DAY);
    const then = iso(P.T0 - 3 * DAY);
    spawnSync('git', ['commit', '-qm', 'sb-10-before: done', '--allow-empty'], { cwd: P.old, env: { ...process.env, GIT_COMMITTER_DATE: then, GIT_AUTHOR_DATE: then } });
    P.review('sb-10-before', 'spec-1.md', 'CHANGES', iso(P.T0 - 3 * DAY).slice(0, 16) + 'Z');
    P.review('sb-10-before', 'plan-1.md', 'APPROVE', iso(P.T0 - 3 * DAY).slice(0, 16) + 'Z');
    P.review('sb-10-before', 'final-1.md', 'CHANGES', null);
    P.review('sb-11-after', 'spec-1.md', 'APPROVE', iso(P.T0 - DAY).slice(0, 16) + 'Z');
    P.review('sb-11-after', 'final-1.md', 'APPROVE', 'some time on Tuesday');
    P.review('sb-11-after', 'final-2.md', 'APPROVE', null);
    P.review('sb-11-after', 'final-1b.md', 'APPROVE', null);
    P.review('sb-13-open', 'final-1.md', 'CHANGES', null);
    // a feature's own reviews, dated
    const from = P.ok(P.old, ['observe', '--subject', 'project', '--kind', 'note', '--detail', 'where the goal came from'], SUP).split('\n')[0].trim();
    const goal = P.ok(P.old, ['goal', 'add', '--title', 'Launch checkout', '--outcome', 'admins pay alone', '--from', from], SUP);
    P.ok(P.old, ['feature', 'add', 'pay', '--json', JSON.stringify({ title: 'Pay', goals: [goal], stories: [{ id: 'PAY-S1', text: 'admin adds a card', release: 'v0.2.0' }] })], SUP);
    for (const [f, v] of [['graph-1', 'CHANGES'], ['design-1', 'APPROVE']]) write(path.join(P.old, `docs/devteam/project/reviews/pay/${f}.md`), `# Review\n\n- Date: ${iso(P.T0 - DAY).slice(0, 16)}Z\n\nVerdict: ${v} ${'a'.repeat(40)}\n`);
    // the owner answered a question, so both answer figures have a value
    const q = P.ok(P.old, ['ask', '--kind', 'one-way-door', '--goal', goal, '--question', 'Who may see card details?', '--recommendation', 'admins only'], SUP);
    P.ok(P.old, ['answer', q, 'admins only']);
    P.land();
    P.merge('sb-11-after'); P.merge('sb-12-after');
    const closed = P.closed(2 * DAY, { tickets_merged: 7, usd_total: 70, usd_per_merged_ticket: 10, escaped_defects: 1, flaky_tests: 2, first_pass_rejection: { spec: 0.5 } });
    P.hand('sb-13-open', { type: 'phase', from: 'build', to: 'awaiting-word' }, 5 * H);
    P.spend('sb-11-after', 'worker', 'build', 10);
    P.spend('supervisor', 'supervisor', 'supervisor', 6);
    const inc = P.problem('Checkout | card form down', DAY, { fingerprints: ['web:down:a'] });
    const seen = P.incident(`the box ran\nout of memory | ${'x'.repeat(100)}`, H);
    // ci flipped at one commit, lint at two
    for (const [gate, sha] of [['ci', 'b'.repeat(40)], ['lint', 'c'.repeat(40)], ['lint', 'd'.repeat(40)]]) for (const good of [false, true]) P.hand('supervisor', { type: 'gate', gate, ok: good, ms: 1000, sha, tests_total: 0, tests: [] }, good ? H : 2 * H);

    const now = iso(Date.now() + 60000);
    const text = P.frozen(['retro', '--print'], now);
    const rows = table(text);
    const labels = rows.map(([k]) => k);
    const after = (a, b) => assert.equal(labels[labels.indexOf(a) + 1], b, `${b} is right after ${a}: ${labels.join(', ')}`);
    after('usd per merged ticket', 'all usd per merge');
    after('usd total', 'all usd');
    after('all usd', 'merged with no spend recorded');
    after('escaped defects', 'incidents recorded');
    after('flaky tests', 'flaky gates');
    after('first pass rejection, all time', 'first pass rejection since the last retro');
    const row = (k) => rows.find(([x]) => x === k).slice(1);
    assert.deepEqual(row('usd per merged ticket'), ['10', '10']);
    assert.deepEqual(row('all usd per merge'), ['8', '-']);
    assert.deepEqual(row('all usd'), ['16', '-']);
    assert.deepEqual(row('merged with no spend recorded'), ['1', '-']);
    assert.deepEqual(row('incidents recorded'), [`2: ${inc} Checkout \\| card form down; ${seen} the box ran out of memory \\| ${'x'.repeat(52)}…`, '-']);
    assert.deepEqual(row('flaky tests'), ['0', '2']);
    assert.deepEqual(row('flaky gates'), ['ci at 1 commit, lint at 2 commits', '-']);
    // all time: spec 1 of 2 rejected, final 2 of 3. Since the retro: the one approved spec, and no plan, so no word of plans
    const rates = (s) => s.split(/, (?=[a-z]+ )/).sort();
    assert.deepEqual(rates(row('first pass rejection, all time')[0]), ['design 0', 'final 0.67', 'graph 1', 'plan 0', 'spec 0.5']);
    assert.deepEqual(rates(row('first pass rejection since the last retro')[0]), ['design 0 of 1', 'final - of 0 (1 undated on merged tickets)', 'graph 1 of 1', 'spec 0 of 1 (0 undated on merged tickets)']);

    // the JSON block: every key it had, as metrics still says it, then the new ones
    const nums = block(text);
    const since = closed.replace(/^o-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)(\d{3})-.*$/, '$1-$2-$3T$4:$5:$6.$7Z');
    const m = json(P.frozen(['metrics', '--json', '--since', since], now)), ever = json(P.frozen(['metrics', '--json'], now));
    const OLD_KEYS = ['tickets_merged', 'median_cycle_hours', 'usd_total', 'usd_per_merged_ticket', 'phase_hours', 'phase_usd', 'first_pass_rejection', 'escaped_defects', 'owner_answer_rate_14d', 'median_answer_hours', 'flaky_tests', 'slowest_gate'];
    assert.deepEqual(Object.keys(nums), [...OLD_KEYS, ...NEW_KEYS, 'first_pass_rejection_since_last_retro']);
    const want = {
      tickets_merged: m.tickets_merged, median_cycle_hours: m.cycle_hours.median, usd_total: m.cost.usd_total, usd_per_merged_ticket: m.cost.usd_per_merged_ticket, phase_hours: m.phase_hours, phase_usd: m.phase_usd,
      first_pass_rejection: Object.fromEntries(Object.entries(ever.reviews.by_stage).map(([k, v]) => [k, v.rejection_rate])),
      escaped_defects: m.escaped_defects, owner_answer_rate_14d: m.owner_questions.answer_rate_14d, median_answer_hours: m.owner_questions.median_answer_hours, flaky_tests: m.gates.flaky_tests.length, slowest_gate: `${m.gates.gates[0].gate} 1s`,
    };
    assert.deepEqual(Object.fromEntries(OLD_KEYS.map((k) => [k, nums[k]])), want);
    for (const k of ['median_cycle_hours', 'owner_answer_rate_14d', 'median_answer_hours']) assert.equal(typeof nums[k], 'number', `${k} has a value to compare`);
    assert.ok(Object.keys(nums.phase_hours).length, 'and so have the hours');
    assert.deepEqual(NEW_KEYS.map((k) => nums[k]), [16, 8, 1, { count: 2, ids: [inc, seen] }, { ci: 1, lint: 2 }]);

    // a previous retro that has the new numbers: its column reads as this one's does, an incident gone from the log by its id
    write(path.join(P.old, 'docs/devteam/project/retros/2026-01-01.md'), `\`\`\`json devteam-retro\n${JSON.stringify({ usd_all_per_merged: 9, incidents: { count: 2, ids: [inc, 'p-20260101-000000000-supervisor'] }, flaky_gates: {}, first_pass_rejection_since_last_retro: { spec: { rate: 0.25, of: 4, undated: 1 } } })}\n\`\`\`\n`);
    const before = Object.fromEntries(table(P.retro()).map(([k, , prev]) => [k, prev]));
    assert.deepEqual([before['all usd per merge'], before['incidents recorded'], before['flaky gates'], before['first pass rejection since the last retro']],
      ['9', `2: ${inc} Checkout \\| card form down; p-20260101-000000000-supervisor`, '0', 'spec 0.25 of 4 (1 undated on merged tickets)']);
  } finally { P.done(); }
});

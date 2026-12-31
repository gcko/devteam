// Hours a ticket spent on hold are counted apart from hours waiting for a word (kit-2331): m.efficiency.held_hours
// by phase, out of both sides of wait_hours_pct, and shown beside each phase's hours in the retro. Each fixture's
// log is dated by hand in whole hours before a clock stopped at NOW, so every figure below is worked out by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cliRead } from './lib/cli-source.mjs';
import { fleetFixture, json, line, testDir, write } from './lib/kit.mjs';

const H = 3600000;
const SUP = { DEVTEAM_ROLE: 'supervisor' };
const FREEZE = pathToFileURL(path.join(testDir, 'lib', 'freeze-clock.mjs')).href;
const PREFIX = { act: 'a', observation: 'o', phase: 'h', spend: 's' };

function project(name) {
  const F = fleetFixture(name);
  const { old, g } = F;
  const logDir = path.join(old, 'docs/devteam/run/log');
  const NOW = Date.now();
  const iso = (ago) => new Date(NOW - ago * H).toISOString();
  fs.mkdirSync(logDir, { recursive: true });
  const put = (by, at, o) => fs.appendFileSync(path.join(logDir, ['supervisor', 'owner'].includes(by) ? `${by}-${at.slice(0, 7)}.jsonl` : `${by}.jsonl`), line({ at, by, ...o }));
  let n = 0;
  // a new line, ago hours back, each at a ms of its own
  const made = (by, ago, o) => {
    const at = new Date(NOW - ago * H + n++).toISOString();
    const id = `${PREFIX[o.type]}-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-${by}`;
    put(by, at, { op: 'new', id, ...o });
    return id;
  };
  const node = (args, env = {}) => {
    const r = spawnSync(process.execPath, ['--import', FREEZE, ...args], { cwd: old, env: F.env({ ...SUP, DEVTEAM_TEST_FREEZE_AT: new Date(NOW).toISOString(), ...env }), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const cli = path.join(old, 'docs/devteam/scripts/devteam.mjs');
  return {
    ...F, iso, made, node,
    // a ticket and its phase lines, [phase, hours ago] each
    ticket: (id, phases, more = {}, ago = 300) => {
      put('supervisor', iso(ago), { type: 'ticket', op: 'new', id, title: id, feature: 'chores', component: 'app', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: [`${id}/**`], done_when: ['the tidy check passes'], ...more });
      phases.forEach(([to, ago], i) => made(id, ago, { type: 'phase', from: phases[i - 1]?.[0] ?? null, to }));
    },
    hold: (id, ago) => put('supervisor', iso(ago), { type: 'ticket', op: 'set', id, held: 'waits for the freeze', held_for: null, held_until: null }),
    release: (id, ago) => put('supervisor', iso(ago), { type: 'ticket', op: 'set', id, held: null, held_for: null, held_until: null }),
    // a merge hold set ago hours back, to end until hours back; with no until, its release
    mergeHold: (ago, until, { repo } = {}) => made('supervisor', ago, { type: 'act', class: 'merge-hold', what: 'merges held', refs: [], reversible: true, ...(repo ? { repo } : {}), merge_hold: until === undefined ? null : { reason: 'main is frozen', until: iso(until) } }),
    correct: (id, ago) => put('owner', iso(ago), { type: 'act', op: 'set', id, corrected: { reason: 'not that one' } }),
    spend: (who, phase, usd, ago) => made('supervisor', ago, { type: 'spend', who, role: 'worker', phase, through: iso(ago), usd, input_tokens: 0, output_tokens: 1000, cache_read_tokens: 0, cache_write_tokens: 0, by_model: { 'claude-opus-5-5': { usd, output_tokens: 1000 } } }),
    // a ticket's merge: a commit on main that names it, ago hours back
    merge: (id, ago) => {
      const r = spawnSync('git', ['commit', '-qm', `${id}: done`, '--allow-empty'], { cwd: old, env: { ...process.env, GIT_COMMITTER_DATE: iso(ago), GIT_AUTHOR_DATE: iso(ago) }, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      g(['push', '-q', 'origin', 'main'], old);
    },
    metrics: (since = 200, env = {}) => json(node([cli, 'metrics', '--json', '--since', iso(since)], env)),
    retro: () => node([cli, 'retro', '--print']),
  };
}

test('scoreboard: hours on hold', () => {
  const P = project('hh-hold');
  try {
    // a hold inside one phase: 35 to 30
    P.ticket('hh-01-inside', [['build', 50], ['awaiting-word', 40], ['verify', 20], ['done', 10]]);
    P.hold('hh-01-inside', 35); P.release('hh-01-inside', 30);
    // across two: 47 to 44 in spec, 44 to 42 in plan
    P.ticket('hh-02-across', [['spec', 50], ['plan', 44], ['verify', 40], ['done', 10]]);
    P.hold('hh-02-across', 47); P.release('hh-02-across', 42);
    // open now: 4 to now
    P.ticket('hh-03-open', [['blocked', 6]]);
    P.hold('hh-03-open', 4);
    // set twice before it is lifted: 28 to 20
    P.ticket('hh-04-twice', [['build', 30], ['done', 10]]);
    P.hold('hh-04-twice', 28); P.hold('hh-04-twice', 25); P.release('hh-04-twice', 20);
    // before the window (100), and in a phase that began before it, whose hours phase_hours leaves out too
    P.ticket('hh-05-before', [['build', 120], ['awaiting-word', 90], ['done', 80]]);
    P.hold('hh-05-before', 118); P.release('hh-05-before', 110); P.hold('hh-05-before', 99); P.release('hh-05-before', 95);
    // set before the window, over a phase that began in it: its own hold 90 to 85, a merge hold 98 to 94
    P.ticket('hh-05-still', [['plan', 90], ['done', 80]]);
    P.hold('hh-05-still', 110); P.release('hh-05-still', 85);
    P.ticket('hh-05-frozen', [['merging', 98], ['done', 90]]);
    P.mergeHold(104, 94);
    // its own hold, 18 to 14, over a merge hold, 16 to 12: 18 to 12
    P.ticket('hh-06-both', [['merging', 20], ['done', 10]]);
    P.hold('hh-06-both', 18); P.release('hh-06-both', 14); P.mergeHold(16, 12);
    // and the merge hold first, 68 to 64, then its own, 66 to 62: 68 to 62
    P.ticket('hh-06-first', [['merging', 70], ['done', 60]]);
    P.mergeHold(68, 64); P.hold('hh-06-first', 66); P.release('hh-06-first', 62);
    // made on hold: 50 to 45
    P.ticket('hh-07-made', [['contract', 50], ['done', 40]], { held: 'waits for the freeze' });
    P.release('hh-07-made', 45);
    // a second new line for a ticket, which the log ignores, holds nothing
    P.ticket('hh-07-double', [['contract', 50], ['done', 40]]);
    P.ticket('hh-07-double', [], { held: 'waits for the freeze' }, 290);
    // merged at 25 with its hold still set: 28 to 25
    P.ticket('hh-08-landed', [['starting', 30]]);
    P.hold('hh-08-landed', 28); P.merge('hh-08-landed', 25);
    // parked, its last phase: no hours in either count, though another ticket has 3 there with no hold
    P.ticket('hh-09-parked', [['parked', 15]]);
    P.hold('hh-09-parked', 12);
    P.ticket('hh-09-resumed', [['parked', 40], ['verify', 37], ['done', 36]]);
    // held for a minute: nothing to show
    P.ticket('hh-10-minute', [['final-review', 9], ['done', 8]]);
    P.hold('hh-10-minute', 8.5); P.release('hh-10-minute', 8.5 - 1 / 60);
    const m = P.metrics(100);
    assert.deepEqual(m.efficiency.held_hours, { merging: 16, build: 8, plan: 7, contract: 5, 'awaiting-word': 5, blocked: 4, spec: 3, starting: 3 });
    assert.equal(m.phase_hours['awaiting-word'], 30, 'phase_hours still has the held hours');
  } finally { P.done(); }
});

test('a merge hold counts only where it is what stops the ticket, in the repo it holds', () => {
  const P = project('hh-merge');
  try {
    const sf = path.join(P.old, 'docs/devteam/project/settings.md');
    const text = cliRead(fs.readFileSync, fs, sf, 'utf8');
    const s = JSON.parse(text.match(/```json[^\n]*\n([\s\S]*?)\n```/)[1]);
    s.components = { app: {}, ops: { link: 'other' } };
    s.links = { other: { kind: 'repo', title: 'Another repo', remote: P.org } };
    fs.writeFileSync(sf, text.replace(/(```json[^\n]*\n)[\s\S]*?(\n```)/, (_, a, b) => `${a}${JSON.stringify(s, null, 2)}${b}`));
    P.g(['commit', '-qam', 'lines'], P.old); P.g(['push', '-q', 'origin', 'main'], P.old);
    P.mergeHold(40, 30); // home: 10 hours
    P.mergeHold(44, 42, { repo: 'other' }); // the other repo: 2 hours
    P.ticket('hh-11-merging', [['merging', 45], ['done', 25]]);
    P.ticket('hh-12-reviewed', [['final-review', 50], ['awaiting-word', 45], ['done', 25]]);
    // back in build after its final review, then waiting again
    P.ticket('hh-12-again', [['final-review', 60], ['build', 50], ['awaiting-word', 45], ['done', 25]]);
    P.ticket('hh-13-other', [['merging', 45], ['done', 25]], { component: 'ops' });
    assert.deepEqual(P.metrics().efficiency.held_hours, { 'awaiting-word': 20, merging: 12 });
    for (const phase of ['spec', 'plan', 'build', 'final-review']) P.ticket(`hh-14-${phase}`, [[phase, 45], ['done', 25]]);
    P.ticket('hh-15-before', [['awaiting-word', 45], ['final-review', 25], ['done', 20]]);
    assert.deepEqual(P.metrics().efficiency.held_hours, { 'awaiting-word': 20, merging: 12 }, 'nothing more from the other phases');
  } finally { P.done(); }
});

test('a merge hold runs to its end, its release, its renewal or its correction', () => {
  const P = project('hh-span');
  try {
    P.ticket('hh-21-merging', [['merging', 195]]);
    P.mergeHold(190, 189); // its end: 1
    P.mergeHold(180, 170); P.mergeHold(178); // released: 2
    P.mergeHold(160, 150); P.mergeHold(158, 156); // a renewal that ends sooner: 4
    P.mergeHold(140, 80); // past the 48 hours a hold may last: 48
    P.correct(P.mergeHold(60, 50), 52); // corrected: 8
    P.mergeHold(40, 20); P.correct(P.mergeHold(38), 36); // released, and the release corrected: 2 + 16
    P.mergeHold(3, -9); // still in force: 3
    assert.deepEqual(P.metrics().efficiency.held_hours, { merging: 84 });
  } finally { P.done(); }
});

test('held hours are out of both sides of wait_hours_pct, and the retro shows them beside their phase', () => {
  const P = project('hh-wait');
  try {
    const ONE = { DEVTEAM_EFFICIENCY_MIN_MERGED: '1' };
    const heavy = (m) => m.findings.some((f) => f.kind === 'waiting-heavy');
    const row = (text) => text.split('\n').find((l) => l.startsWith('| phase hours |')).slice(2, -2).split(' | ').slice(1);
    const block = (text) => JSON.parse(text.match(/```json devteam-retro\n(.*)\n```/)[1]);
    const ID = 'hh-31-waits';
    P.ticket(ID, [['build', 20], ['awaiting-word', 16]]);
    P.merge(ID, 6);
    P.spend(ID, 'build', 3, 17); P.spend(ID, 'awaiting-word', 1, 10);
    // the last retro, closed 50 hours back
    write(path.join(P.old, 'docs/devteam/project/retros/2026-01-01.md'), `# Retro\n\n\`\`\`json devteam-retro\n${JSON.stringify({ phase_hours: { 'awaiting-word': 9, build: 3 }, held_hours: { 'awaiting-word': 4 } })}\n\`\`\`\n`);
    P.made('supervisor', 50, { type: 'observation', source: 'supervisor', subject: 'project', kind: 'retro', detail: 'went well', source_ref: 'project/retros/2026-01-01.md' });
    // no hold: 10 of 14 hours waited
    const free = P.metrics(50, ONE);
    assert.deepEqual(free.phase_hours, { 'awaiting-word': 10, build: 4 });
    assert.equal(free.efficiency.wait_hours_pct, 71);
    assert.ok(heavy(free), 'waiting-heavy fires');
    assert.ok(!('held_hours' in free.efficiency), 'nothing held: no held_hours');
    const before = P.retro();
    assert.ok(!('held_hours' in block(before)));
    assert.deepEqual(row(before), ['awaiting-word 10, build 4', 'awaiting-word 9 (4 on hold), build 3']);
    // on hold for 1 of the 4 and 8 of the 10: 2 of 5 hours waited
    P.hold(ID, 19); P.release(ID, 18); P.hold(ID, 15); P.release(ID, 7);
    const held = P.metrics(50, ONE);
    assert.deepEqual(held.efficiency.held_hours, { 'awaiting-word': 8, build: 1 });
    assert.equal(held.efficiency.wait_hours_pct, 40);
    assert.ok(!heavy(held), 'waiting-heavy is quiet');
    assert.deepEqual(held.phase_hours, free.phase_hours);
    assert.equal(free.efficiency.wait_usd_pct, 25);
    assert.equal(held.efficiency.wait_usd_pct, 25);
    const text = P.retro();
    assert.deepEqual(row(text), ['awaiting-word 10 (8 on hold), build 4 (1 on hold)', 'awaiting-word 9 (4 on hold), build 3']);
    assert.deepEqual(block(text).held_hours, { 'awaiting-word': 8, build: 1 });
    assert.deepEqual(block(text).phase_hours, { 'awaiting-word': 10, build: 4 });

    // phase hours read a moment before the holds: a phase never has more on hold than it has, and with
    // every hour on hold there is no share to give
    const lib = (f) => JSON.stringify(pathToFileURL(path.join(P.old, 'docs/devteam/scripts/lib', f)).href);
    const code = `process.argv.splice(1, 0, ${JSON.stringify(path.join(P.old, 'docs/devteam/scripts/cli.mjs'))}, 'metrics');
      const { init } = await import(${lib('state.mjs')}); await import(${lib('dispatch.mjs')}); await init();
      const { efficiencyOf } = await import(${lib('orient.mjs')}); const { METRICS_INTERNALS } = await import(${lib('metrics.mjs')});
      console.log(JSON.stringify(efficiencyOf({ since: null, phase_hours: { 'awaiting-word': 7.9, build: 0.9 }, phase_usd: {}, cost: {}, [METRICS_INTERNALS]: { cycles: [], ticketUsd: {} } })));`;
    const all = json(P.node(['--input-type=module', '-e', code]));
    assert.deepEqual(all.held_hours, { 'awaiting-word': 7.9, build: 0.9 });
    assert.strictEqual(all.wait_hours_pct, null);
  } finally { P.done(); }
});

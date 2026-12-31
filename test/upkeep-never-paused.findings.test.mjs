// Upkeep is never paused: moves dated ahead, the retired drain act, and moves too many or too long in a day
// (split from upkeep-never-paused.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { json, line } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { SUP, setup } from './lib/kit-2299-upkeep.mjs';

// A move line from the future (a wrong clock, a hand edit) holds nothing, and says so (review 6 F3).
test('a move dated in the future holds nothing and is a finding', () => {
  const F = setup('future');
  const { old, ok, run, G } = F;
  try {
    ok(old, ['goal', 'hold', 'upkeep', 'run', '--owner']);
    const U = F.upkeep().id;
    const later = new Date(Date.now() + 2 * 3600000).toISOString();
    const ownerFile = path.join(F.logDir, fs.readdirSync(F.logDir).find((f) => /^owner/.test(f)));
    for (const id of [U, G]) fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: later, by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: 'f-20261201-000000005', move: true, prior: { mode: 'run' } } }));
    assert.equal(F.mode('upkeep'), 'run', 'a move dated two hours ahead holds nothing');
    assert.match(ok(old, ['log-check']), /the move f-20261201-000000005 starts \S+, ahead of this machine's clock: a wrong clock or a hand edit, so it holds nothing \(upkeep-move-future\)/);
    const f = json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-future');
    assert.equal(f.length, 1, JSON.stringify(f));
    assert.equal(f[0].severity, 'high');
  } finally { F.done(); }
});

// The old fleet drain act is retired (reviews 6 and 8): no path writes one, the reviewer's
// answer --read route included, and one an old kit wrote reads as a move with a move's 6-hour bound,
// then counts for nothing.
test('the drain class is retired on every path that writes it', () => {
  const F = setup('drain-retired');
  const { old, run } = F;
  try {
    const RETIRED = /class drain is the old fleet drain act, retired so nothing holds Upkeep outside a bounded move/;
    const before = F.lines().length;
    for (const [args, pre] of [
      [['act', '--class', 'drain', '--what', 'draining for a move'], 'act --class drain: '],
      [['ask', '--class', 'drain', '--question', 'Drain the fleet for the night?', '--choices', '[{"label":"Yes"},{"label":"No"}]', '--no-default', 'waits'], 'ask --class drain: '],
      [['decide', '--class', 'drain', '--what', 'drain the fleet'], 'decide --class drain: '],
    ]) {
      const r = run(old, args, SUP);
      assert.notEqual(r.status, 0, args.join(' '));
      assert.match(r.err, new RegExp(pre.replace(/[-]/g, '\\-') + RETIRED.source), `${args[0]}: ${r.err}`);
    }
    assert.equal(F.lines().length, before, 'nothing written');
    // answer --read on a question an old kit asked in class drain, the owner having answered in words
    const Q = F.ok(old, ['ask', '--reasons', 'missing-info', '--question', 'Pause for the night?', '--choices', '[{"label":"Yes"},{"label":"No"}]', '--no-default', 'waits'], SUP).split('\n')[0].trim();
    const file = fs.readdirSync(F.logDir).map((f) => path.join(F.logDir, f)).find((f) => cliRead(fs.readFileSync, fs, f, 'utf8').includes(`"id":"${Q}"`));
    const qLine = JSON.parse(cliRead(fs.readFileSync, fs, file, 'utf8').split('\n').find((l) => l.includes(`"id":"${Q}"`) && l.includes('"op":"new"')));
    const D = Q.replace(/^q-(\d{8})-\d{9}/, 'q-$1-000000001');
    fs.appendFileSync(file, line({ ...qLine, id: D, class: 'drain', question: 'Drain the fleet for the night?' }));
    F.owner(['answer', D, 'yes, drain it for the night', '--in-words']);
    const n = F.lines().length;
    const r = run(old, ['answer', D, '--read', 'Yes', '--cite', 'yes, drain it for the night', '--class', 'drain'], SUP);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.err, RETIRED);
    assert.equal(F.lines().length, n, 'no act and no reading written');
    assert.equal(json(F.ok(old, ['hello', '--json'])).fleet.moving ?? false, false);
  } finally { F.done(); }
});

test('a drain act in the log counts for nothing, however it is dated', () => {
  for (const hours of [0, 7, -1, 24 * 30]) {
    const F = setup(`old-drain-${hours}`);
    const { old, run } = F;
    try {
      const at = new Date(Date.now() - hours * 3600000).toISOString();
      // as an old kit wrote it, or a supervisor by hand today: the two can't be told apart
      fs.appendFileSync(path.join(F.logDir, `supervisor-${at.slice(0, 7)}.jsonl`), line({ id: `a-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-supervisor`, op: 'new', at, by: 'supervisor', type: 'act', class: 'drain', what: 'drained the fleet on host: moving', refs: [], reversible: true }));
      const h = json(F.ok(old, ['hello', '--json'])).fleet;
      assert.equal(h.moving ?? false, false, `${hours}h: ${JSON.stringify(h)}`);
      assert.equal(json(F.ok(old, ['duties', '--json'])).upkeep, 'run');
      assert.doesNotMatch(F.ok(old, ['prompt', 'supervisor']), /drained by an old drain/);
      const f = json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-stale');
      assert.equal(f.length, 1, `${hours}h: ${JSON.stringify(f)}`);
      assert.equal(f[0].severity, 'medium');
      assert.match(f[0].detail, /a fleet drain act \(a-\S+, \S+\) is in the log: the class is retired, so it holds nothing/);
      // undrain clears it, changing nothing else (the supervisor's, as on main)
      assert.match(F.ok(old, ['undrain'], SUP), /^cleared a-\S+: a retired drain act, which held nothing/);
      assert.deepEqual(json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-stale'), []);
    } finally { F.done(); }
  }
});

// A move from the future on a fleet with no goal of its own: the finding's advice names no undo that
// would find nothing (review 8, minor).
test("a future move on a goal-less fleet: the finding's advice fits", () => {
  const F = setup('future-empty');
  const { old, ok, run, G } = F;
  try {
    F.owner(['goal', 'decide', G, 'let-go']);
    ok(old, ['goal', 'hold', 'upkeep', 'run', '--owner']);
    const U = F.upkeep().id;
    const ownerFile = path.join(F.logDir, fs.readdirSync(F.logDir).find((f) => /^owner/.test(f)));
    fs.appendFileSync(ownerFile, line({ id: U, type: 'goal', op: 'set', at: new Date(Date.now() + 2 * 3600000).toISOString(), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: 'f-20261202-000000007', move: true, prior: { mode: 'run' } } }));
    assert.equal(F.mode('upkeep'), 'run');
    const [f] = json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-future');
    assert.ok(f, 'upkeep-move-future');
    assert.match(f.suggestion, /no goal is on that move here, so there is nothing to undo/);
    assert.doesNotMatch(f.suggestion, /fleet unpark\|undrain \(it undoes/);
    assert.notEqual(run(old, ['fleet', 'unpark', '--owner']).status, 0, 'and indeed unpark finds nothing');
  } finally { F.done(); }
});

// Moves one after another each hold Upkeep afresh: three in a day is a finding (review 6, minor).
test('three fleet moves in a day are a finding', () => {
  const F = setup('cycled');
  const { old, run } = F;
  try {
    const cycled = () => json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-moves-cycled');
    F.owner(['fleet', 'park', '--move']); F.owner(['fleet', 'unpark']);
    F.owner(['fleet', 'drain', '--move']); F.owner(['fleet', 'undrain']);
    assert.deepEqual(cycled(), [], 'two moves: no finding');
    F.owner(['fleet', 'park', '--move']);
    const [f] = cycled();
    assert.ok(f, 'upkeep-moves-cycled');
    assert.match(f.detail, /^3 fleet moves in the last day/);
  } finally { F.done(); }
});

// Review 11 N8: moves that could hold Upkeep more than 12 of the last 24 hours are high.
test('moves holding Upkeep more than 12 hours in a day are a high finding', () => {
  const F = setup('cycled-hours');
  const { old, run, G } = F;
  try {
    const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const ownerFile = path.join(F.logDir, `owner-${ago(0).slice(0, 7)}.jsonl`);
    for (const [i, from, to] of [[1, 23, 17], [2, 16, 10], [3, 9, 3]]) {
      const op = `f-20261101-00000002${i}`;
      fs.appendFileSync(ownerFile, line({ id: G, type: 'goal', op: 'set', at: ago(from), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: op, move: true, prior: { mode: 'run' } } }));
      fs.appendFileSync(ownerFile, line({ id: G, type: 'goal', op: 'set', at: ago(to), by: 'owner', channel: 'cli', hold: { mode: 'run', undoes: op } }));
    }
    const [f] = json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-moves-cycled');
    assert.ok(f, 'upkeep-moves-cycled');
    assert.equal(f.severity, 'high');
    assert.match(f.detail, /^3 fleet moves in the last day \(.*\), which could hold Upkeep 1[78]\.\d hours of it/);
  } finally { F.done(); }
});

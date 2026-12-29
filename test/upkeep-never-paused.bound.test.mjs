// Upkeep is never paused: a move holds it only within the bound, and a stale one releases it and is a finding
// (split from upkeep-never-paused.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { json, line } from './lib/kit.mjs';
import { SUP, setup } from './lib/kit-2299-upkeep.mjs';

test('a move holds Upkeep only with the rest of the fleet, and only while the fleet is being moved: a stale one releases it and is a finding', () => {
  const F = setup('move-alone');
  const { old, ok, G } = F;
  try {
    ok(old, ['goal', 'hold', 'upkeep', 'run', '--owner']);
    const U = F.upkeep().id;
    const at = (ms) => new Date(Date.now() + ms).toISOString();
    const ownerFile = path.join(F.logDir, fs.readdirSync(F.logDir).find((f) => /^owner/.test(f)));
    const put = (id, ms, hold) => fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: at(ms), by: 'owner', channel: 'cli', hold }));
    const M = 'f-20261103-000000000';
    const stale = () => json(F.run(old, ['metrics', '--json'], SUP).out).findings.filter((f) => f.kind === 'upkeep-move-stale');
    // a move line on Upkeep alone, while the goal still runs: a pause by another name, so it counts for nothing
    put(U, 100, { mode: 'park', reason: 'moving', fleet: M, move: true, prior: { mode: 'run' } });
    assert.equal(F.mode('upkeep'), 'run', 'Upkeep is not held on its own');
    const ignored = ok(old, ['log-check']).split('\n').filter((l) => l.startsWith('ignored:') && l.includes(U));
    assert.equal(ignored.length, 1, ignored.join('\n'));
    assert.match(ignored[0], /a move holds Upkeep only with the rest of the fleet, and 1 goal\(s\) are not on it \(\S+: running, or held by another op\)/);
    assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving ?? false, false);
    // with the goal held by the same move, it holds Upkeep: fresh, no finding
    put(G, 200, { mode: 'park', reason: 'moving', fleet: M, move: true, prior: { mode: 'run' } });
    assert.equal(F.mode('upkeep'), 'park');
    assert.deepEqual(stale(), []);
    // the same move left standing past its hours (here any time at all): the fleet never moved, so it no
    // longer holds Upkeep (it is held only while a move is in progress), and the move is a finding
    const STALE = { ...SUP, DEVTEAM_UPKEEP_MOVE_STALE_HOURS: '-1' };
    assert.equal(json(F.run(old, ['goal', 'show', 'upkeep', '--json'], STALE).out).hold_view.mode, 'run', 'a stale move no longer holds Upkeep');
    assert.equal(json(F.run(old, ['duties', '--json'], STALE).out).upkeep, 'run');
    assert.match(F.run(old, ['log-check'], STALE).out, /a move holds Upkeep only while the fleet is being moved, and f-20261103-000000000 has stood -?\d+ hours \(upkeep-move-stale\)/);
    const [f] = json(F.run(old, ['metrics', '--json'], STALE).out).findings.filter((x) => x.kind === 'upkeep-move-stale');
    assert.ok(f, 'upkeep-move-stale');
    assert.equal(f.severity, 'high');
    assert.match(f.detail, /the fleet move f-20261103-000000000 has stood -?\d+ hours and the fleet hasn't moved: past the kit's bound it no longer holds Upkeep, which runs again, while the move itself stands/);
    assert.match(f.suggestion, new RegExp(`fleet unpark \\(it undoes ${M}, the move\\)`), 'it names the undo that ends the move');
    // and once the move is undone, none
    ok(old, ['fleet', 'unpark', '--owner']);
    assert.equal(F.mode('upkeep'), 'run');
    assert.deepEqual(json(F.run(old, ['metrics', '--json'], STALE).out).findings.filter((x) => x.kind === 'upkeep-move-stale'), []);
  } finally { F.done(); }
});

// Past the bound a move no longer holds Upkeep, but the move itself stands: the fleet still reads as
// moving (its claim, fleet status, the prefaces), so a slow, real move still works (F2), and another
// --move over it restarts nothing (F1): it refuses; only an undo and a new move do.
test('a stale move releases Upkeep and stays a move; another --move over it refuses', () => {
  const F = setup('stale-move');
  const { old, ok, run, G } = F;
  try {
    const STALE = { DEVTEAM_UPKEEP_MOVE_STALE_HOURS: '0.001' }; // 3.6 seconds
    const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const r = (args, env = {}) => run(old, args, { ...STALE, ...env });
    const upMode = () => json(r(['goal', 'show', 'upkeep', '--json']).out).hold_view.mode;
    assert.equal(r(['fleet', 'park', '--move', '--owner']).status, 0);
    assert.equal(upMode(), 'park', 'a fresh move holds Upkeep');
    wait(4000);
    // F2: Upkeep runs again, the move stands
    assert.equal(upMode(), 'run', 'past the bound the move no longer holds Upkeep');
    assert.equal(json(r(['duties', '--json']).out).upkeep, 'run');
    const h = json(r(['hello', '--json']).out).fleet;
    assert.equal(h.mode, 'park', `still a parked fleet: ${JSON.stringify(h)}`);
    assert.equal(h.moving, true, 'still moving');
    const st = r(['fleet', 'status', '--no-fetch'], SUP).out;
    assert.doesNotMatch(st, /neither parked nor drained|Upkeep runs through a pause/, 'fleet status still reads the move');
    assert.match(st, /Upkeep runs again: the move f-\S+ is past the kit's 6-hour bound/, 'not ready to move while Upkeep runs');
    assert.match(st, /ready to move: no/);
    assert.match(r(['prompt', 'supervisor']).out, /This is the machine it was parked on/, 'the preface still says a move is under way');
    const ra = r(['retro', '--auto'], SUP);
    assert.doesNotMatch(`${ra.out}\n${ra.err}`, /no draft: the fleet is moving/, 'Upkeep running, its retro is drafted as due');
    assert.equal(F.mode(G), 'park');
    // F1: another --move restarts nothing: it refuses (a --move that exits 0 holds Upkeep, review 19 N1),
    // writes nothing and names the way out (an undo and a new move); the finding stays
    const before = F.lines().length;
    const again = r(['fleet', 'park', '--move', '--owner']);
    assert.notEqual(again.status, 0, again.out);
    assert.match(again.err, /has stood past the kit's 0\.001-hour bound .*run fleet resume first, then fleet park --move/);
    assert.equal(F.lines().length, before, 'no new op written');
    assert.equal(upMode(), 'run');
    // and so with a goal added past the bound: the move isn't extended over it
    const late = F.owner(['goal', 'add', '--title', 'Late']).split('\n')[0].trim();
    assert.notEqual(r(['fleet', 'park', '--move', '--owner']).status, 0);
    assert.equal(F.lines().length, before + 1, 'only the goal was written');
    assert.equal(F.mode(late), 'run');
    assert.equal(upMode(), 'run', 'the re-move restarts nothing');
    F.owner(['goal', 'hold', late, 'park', '--reason', 'late']);
    // and a move line on Upkeep alone over the stale move (an older kit, or by hand) is as stale as the move
    const U = F.upkeep().id;
    const ownerFile = path.join(F.logDir, fs.readdirSync(F.logDir).find((f) => /^owner/.test(f)));
    fs.appendFileSync(ownerFile, line({ id: U, type: 'goal', op: 'set', at: new Date().toISOString(), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'again', fleet: 'f-20261201-000000001', move: true, prior: { mode: 'run' } } }));
    assert.equal(upMode(), 'run', 'its age is the move\'s oldest standing hold');
    const h2 = json(r(['hello', '--json']).out).fleet;
    assert.deepEqual([h2.mode, h2.moving], ['park', true], `the stale move still stands under it: ${JSON.stringify(h2)}`);
    assert.equal(json(r(['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-stale').length, 1, 'still upkeep-move-stale');
  } finally { F.done(); }
});

test('the bound is the kit\'s 6 hours, and the test setting can only lower it', () => {
  const F = setup('stale-bound');
  const { old, run, G } = F;
  try {
    // a move made 7 hours ago, as the log has it: Upkeep's line and the goal's
    const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const U = 'g-20261101-000000000-owner';
    const ownerFile = path.join(F.logDir, `owner-${ago(0).slice(0, 7)}.jsonl`);
    fs.appendFileSync(ownerFile, line({ id: U, type: 'goal', op: 'new', at: ago(8), by: 'owner', channel: 'cli', kind: 'upkeep', title: 'Upkeep' }));
    for (const id of [U, G]) fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: ago(7), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: 'f-20261101-000000002', move: true, prior: { mode: 'run' } } }));
    for (const env of [{}, { DEVTEAM_UPKEEP_MOVE_STALE_HOURS: '99999' }]) {
      const up = json(run(old, ['goal', 'show', 'upkeep', '--json'], env).out);
      assert.equal(up.hold_view.mode, 'run', `7 hours past the move, it no longer holds Upkeep (${JSON.stringify(env)})`);
      assert.equal(json(run(old, ['hello', '--json'], env).out).fleet.moving, true, 'the move stands');
      assert.equal(json(run(old, ['metrics', '--json'], { ...SUP, ...env }).out).findings.filter((x) => x.kind === 'upkeep-move-stale').length, 1);
    }
  } finally { F.done(); }
});

test('the bound runs from the first move, not from a re-move that extends it', () => {
  const F = setup('extend-bound');
  const { old, run } = F;
  try {
    const STALE = { DEVTEAM_UPKEEP_MOVE_STALE_HOURS: '0.004' }; // 14.4 seconds (room for a loaded box)
    const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
    const upMode = () => json(run(old, ['goal', 'show', 'upkeep', '--json'], STALE).out).hold_view.mode;
    const B = F.owner(['goal', 'add', '--title', 'Beta']).split('\n')[0].trim();
    assert.equal(run(old, ['fleet', 'park', '--move', '--owner'], STALE).status, 0);
    const t0 = Date.now();
    wait(3500);
    // the owner runs one goal mid-move, which releases Upkeep, then parks it by hand: the re-move's
    // line on Upkeep is taken, and that line's own date must not restart the bound
    F.owner(['goal', 'hold', B, 'run']);
    assert.equal(upMode(), 'run');
    // and parks it again by hand (a hold of its own, which a move leaves as it is)
    F.owner(['goal', 'hold', B, 'park', '--reason', 'later']);
    assert.match(run(old, ['fleet', 'park', '--move', '--owner'], STALE).out, /^extended the move/m);
    const t1 = Date.now();
    assert.equal(upMode(), 'park', 'within the bound the re-move puts Upkeep back on the move');
    // past the bound from the first move, well within it from the re-move
    wait(t0 + 15000 - Date.now());
    assert.ok(Date.now() - t1 < 14000, 'the box was too slow for this check');
    assert.equal(upMode(), 'run', 'the move is past its bound, from its first hold, not the re-move\'s line');
    assert.equal(json(run(old, ['hello', '--json'], STALE).out).fleet.moving, true, 'the move stands');
    // and a --move over it now refuses (review 19 N1), writing nothing
    const n = F.lines().length;
    assert.notEqual(run(old, ['fleet', 'park', '--move', '--owner'], STALE).status, 0);
    assert.equal(F.lines().length, n);
  } finally { F.done(); }
});

// B-F4: a fleet with no live goal of its own: past the bound Upkeep runs, and the move still stands.
test("a goal-less fleet's move past the bound stays a move", () => {
  const F = setup('empty-move');
  const { old, run, G } = F;
  try {
    F.owner(['goal', 'decide', G, 'let-go']);
    const STALE = { DEVTEAM_UPKEEP_MOVE_STALE_HOURS: '0.001' };
    const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    assert.equal(run(old, ['fleet', 'park', '--move', '--owner'], STALE).status, 0);
    assert.equal(json(run(old, ['goal', 'show', 'upkeep', '--json'], STALE).out).hold_view.mode, 'park');
    wait(4000);
    assert.equal(json(run(old, ['goal', 'show', 'upkeep', '--json'], STALE).out).hold_view.mode, 'run', 'Upkeep runs');
    const h = json(run(old, ['hello', '--json'], STALE).out).fleet;
    assert.deepEqual([h.mode, h.moving], ['park', true], JSON.stringify(h));
    assert.doesNotMatch(run(old, ['fleet', 'status', '--no-fetch'], { ...SUP, ...STALE }).out, /neither parked nor drained/);
    assert.equal(json(run(old, ['metrics', '--json'], { ...SUP, ...STALE }).out).findings.filter((x) => x.kind === 'upkeep-move-stale').length, 1);
    const u = run(old, ['fleet', 'unpark', '--owner'], STALE);
    assert.equal(u.status, 0, u.err);
    assert.equal(json(run(old, ['hello', '--json'], STALE).out).fleet.moving, false);
  } finally { F.done(); }
});

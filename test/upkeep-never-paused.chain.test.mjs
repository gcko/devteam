// Upkeep is never paused: goals run or added mid-move, moves over moves, and forged lines on a move
// (split from upkeep-never-paused.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { json, line } from './lib/kit.mjs';
import { SUP, setup } from './lib/kit-2299-upkeep.mjs';

// A goal run again (S-A) or made (S-B) during a move ends the move for Upkeep as the log is read, so the
// unpark that follows and a later pause meet the state fleet ops see: the old move never comes back.
for (const [name, mid] of [['S-A: a goal run again mid-move', (F) => F.owner(['goal', 'hold', F.G, 'run'])], ['S-B: a goal added mid-move', (F) => F.owner(['goal', 'add', '--title', 'Beta'])]]) {
  test(`${name}, then unpark and a supervisor's pause: Upkeep runs through the pause`, () => {
    const F = setup(name.slice(0, 3).toLowerCase());
    const { old, ok, run } = F;
    try {
      F.owner(['fleet', 'park', '--move']);
      assert.equal(F.mode('upkeep'), 'park');
      mid(F);
      assert.equal(F.mode('upkeep'), 'run', 'a goal runs, so the move no longer holds Upkeep');
      run(old, ['fleet', 'unpark', '--owner']);
      assert.match(ok(old, ['fleet', 'park', '--reason', 'quiet'], SUP), /Upkeep keeps running/);
      const u = F.upkeep();
      assert.equal(u.hold_view.mode, 'run', `the old move doesn't come back: ${JSON.stringify(u.hold)}`);
      assert.equal(u.hold.pause, 'park', 'the pause is marked on it');
      assert.equal(json(ok(old, ['duties', '--json'])).upkeep, 'run');
      assert.equal(json(ok(old, ['hello', '--json'])).fleet.mode, 'park');
      // the move stood while the goal ran, so the unpark undid it on Upkeep too: no line is ignored
      const ignored = ok(old, ['log-check']).split('\n').filter((l) => l.startsWith('ignored:'));
      assert.equal(ignored.length, 0, ignored.join('\n'));
    } finally { F.done(); }
  });
}

// A goal added mid-move: fleet status says to extend the move, and fleet park --move puts the new goal
// and Upkeep on the move's own op, so the move finishes as one (review 6 F1); its bound still runs from
// the first move.
test('a goal added mid-move: the re-move extends the same op, and the move finishes as one', () => {
  const F = setup('extend');
  const { old, ok, run, G } = F;
  try {
    const said = F.owner(['fleet', 'park', '--move']);
    const M = /\((f-\d{8}-\d{9})\)/.exec(said)[1];
    const B = F.owner(['goal', 'add', '--title', 'Beta']).split('\n')[0].trim();
    assert.equal(F.mode('upkeep'), 'run', 'a goal runs: the move no longer holds Upkeep');
    assert.match(run(old, ['fleet', 'status', '--no-fetch'], SUP).out, new RegExp(`run fleet park --move \\(it extends ${M} to the goals not on it\\)`));
    assert.match(F.owner(['fleet', 'park', '--move']), new RegExp(`^extended the move \\(${M}\\): 2 goal\\(s\\) set to park, Upkeep included`, 'm'));
    for (const id of [B, 'upkeep']) assert.equal(json(ok(old, ['goal', 'show', id, '--json'])).hold?.fleet, M, `${id} joins ${M}`);
    assert.equal(F.mode('upkeep'), 'park', 'the whole fleet is on one move: it holds Upkeep');
    const h = json(ok(old, ['hello', '--json'])).fleet;
    assert.deepEqual([h.mode, h.moving], ['park', true]);
    assert.doesNotMatch(run(old, ['fleet', 'status', '--no-fetch'], SUP).out, /neither parked nor drained|Upkeep runs through a pause/);
    // one unpark ends it all
    F.owner(['fleet', 'unpark']);
    for (const id of [G, B, 'upkeep']) assert.equal(F.mode(id), 'run', `${id} runs`);
    assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, false);
  } finally { F.done(); }
});

// B-F1 (review 9): a move made over a move of the other kind (drain, then park) is bounded from the
// first move of the chain, on a fleet with goals.
test('a drain move then a park move: the bound runs from the drain move', () => {
  for (const how of ['drain at 0h, park at 5h, read at 6.5h', 'drain 7h ago, park now']) {
    const F = setup(`chain-${how.length}`);
    const { old, run, G } = F;
    try {
      const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
      const U = 'g-20261101-000000000-owner';
      const D = 'f-20261101-000000011', P = 'f-20261101-000000012';
      const ownerFile = path.join(F.logDir, `owner-${ago(0).slice(0, 7)}.jsonl`);
      fs.appendFileSync(ownerFile, line({ id: U, type: 'goal', op: 'new', at: ago(9), by: 'owner', channel: 'cli', kind: 'upkeep', title: 'Upkeep' }));
      const start = how.startsWith('drain at 0h') ? 6.5 : 7;
      for (const id of [U, G]) fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: ago(start), by: 'owner', channel: 'cli', hold: { mode: 'drain', reason: 'moving', fleet: D, move: true, prior: { mode: 'run' } } }));
      if (how.startsWith('drain at 0h')) {
        for (const id of [U, G]) fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: ago(1.5), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: P, move: true, prior: { mode: 'drain', fleet: D } } }));
      } else {
        assert.equal(F.mode('upkeep'), 'run', 'the drain move is past its bound');
        // the command refuses a park move chained to a move past its bound (review 19 N1), writing nothing
        const n = F.lines().length;
        const r = run(old, ['fleet', 'park', '--move', '--owner']);
        assert.notEqual(r.status, 0, r.out);
        assert.match(r.err, new RegExp(`the move ${D} has stood past the kit's 6-hour bound`));
        assert.equal(F.lines().length, n);
        // and the same park move written by hand (an older kit) is bounded from the drain move
        for (const id of [U, G]) fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: ago(0), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: P, move: true, prior: { mode: 'drain', fleet: D } } }));
        assert.equal(F.mode(G), 'park');
      }
      assert.equal(F.mode('upkeep'), 'run', `${how}: Upkeep runs`);
      const h = json(F.ok(old, ['hello', '--json'])).fleet;
      assert.deepEqual([h.mode, h.moving], ['park', true], `${how}: the move stands`);
      const f = json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-stale');
      assert.equal(f.length, 1, `${how}: still stale ${JSON.stringify(f)}`);
      assert.equal(f[0].severity, 'high');
    } finally { F.done(); }
  }
});

// A chain of moves (a drain move tightened to a park move) is bounded from its first move, and once
// the park move is undone, the drain under it can be marked a move again (review 8, minors).
test('a chain of moves is bounded from its first move, and a pause put back by an undo can be marked a move', () => {
  const F = setup('chain');
  const { old, run, G } = F;
  try {
    const STALE = { DEVTEAM_UPKEEP_MOVE_STALE_HOURS: '0.002' }; // 7.2 seconds
    const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
    const up = () => json(run(old, ['goal', 'show', 'upkeep', '--json'], STALE).out);
    // a goal the owner parked by hand rides through every step untouched (review 13: the self-held rule)
    const H = F.owner(['goal', 'add', '--title', 'Held']).split('\n')[0].trim();
    F.owner(['goal', 'hold', H, 'park', '--reason', 'later']);
    const own = () => { const h = json(F.ok(old, ['goal', 'show', H, '--json'])).hold; return [h.mode, h.reason, h.fleet ?? null, h.move ?? null]; };
    const said = run(old, ['fleet', 'drain', '--move', '--owner'], STALE).out;
    assert.deepEqual(own(), ['park', 'later', null, null], 'the drain move leaves the owner\'s park');
    const D = /\((f-\d{8}-\d{9})\)/.exec(said)[1];
    const t0 = Date.now();
    wait(3500);
    const p = run(old, ['fleet', 'park', '--move', '--owner'], STALE);
    assert.equal(p.status, 0, p.err);
    const t1 = Date.now();
    const P = /\((f-\d{8}-\d{9})\)/.exec(p.out)[1];
    assert.notEqual(P, D, 'a park move over a drain move is an op of its own');
    assert.equal(up().hold_view.mode, 'park', 'within the bound it holds Upkeep');
    // past the bound from the drain move, well within it from the park move
    wait(t0 + 7700 - Date.now());
    assert.ok(Date.now() - t1 < 6500, 'the box was too slow for this check');
    assert.equal(up().hold_view.mode, 'run', 'its bound runs from the drain move it tightened');
    assert.equal(json(run(old, ['hello', '--json'], STALE).out).fleet.moving, true, 'the move stands');
    assert.deepEqual(own(), ['park', 'later', null, null], 'and so does the park move');
    // undo the park move: the goal is back on the drain op as a pause, no move in force, and the
    // supervisor's drain --move marks it again, Upkeep included (no undo mark copied, so the fold takes
    // the marking), a new move that holds Upkeep afresh: its bound restarts after the undo
    run(old, ['fleet', 'unpark', '--owner'], STALE);
    assert.equal(json(run(old, ['hello', '--json'], STALE).out).fleet.moving, false, 'after the undo nothing is moving');
    assert.equal(up().hold_view.mode, 'run');
    assert.deepEqual(own(), ['park', 'later', null, null], 'the undo leaves the owner\'s park');
    assert.match(run(old, ['fleet', 'drain', '--move'], { ...SUP, ...STALE }).out, /marked the held fleet a move/);
    const u = up();
    assert.equal(u.hold.fleet, D, JSON.stringify(u.hold));
    assert.equal(u.hold.move, true, `Upkeep is on the move again: ${JSON.stringify(u.hold)}`);
    assert.equal(u.hold_view.mode, 'drain', 'the new move holds Upkeep afresh, not from the undone chain');
    assert.equal(json(run(old, ['hello', '--json'], STALE).out).fleet.moving, true);
    assert.deepEqual(own(), ['park', 'later', null, null]);
    assert.equal(json(F.ok(old, ['goal', 'show', G, '--json'])).hold.move, true);
    assert.doesNotMatch(F.ok(old, ['log-check']), /ignored: .*doesn't undo it/);
  } finally { F.done(); }
});

// Upkeep's hold is derived from the fleet's own move (review 7): a line on Upkeep alone carrying the
// move's own op id, dated now or far ahead, changes nothing, and the bound still runs from the move's
// first line (B-F1).
test("a hand line on Upkeep with the move's own op holds nothing and restarts no clock", () => {
  for (const when of ['now', '2099']) {
    const F = setup(`own-op-${when}`);
    const { old, run, G } = F;
    try {
      const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
      const U = 'g-20261101-000000000-owner';
      const M = 'f-20261101-000000009';
      const supFile = path.join(F.logDir, `supervisor-${ago(0).slice(0, 7)}.jsonl`);
      const ownerFile = path.join(F.logDir, `owner-${ago(0).slice(0, 7)}.jsonl`);
      fs.appendFileSync(ownerFile, line({ id: U, type: 'goal', op: 'new', at: ago(9), by: 'owner', channel: 'cli', kind: 'upkeep', title: 'Upkeep' }));
      // a drain move made 7 hours ago, on both
      for (const id of [U, G]) fs.appendFileSync(supFile, line({ id, type: 'goal', op: 'set', at: ago(7), by: 'supervisor', hold: { mode: 'drain', reason: 'moving', fleet: M, move: true, host: 'h', prior: { mode: 'run' } } }));
      assert.equal(F.mode('upkeep'), 'run', 'past the bound');
      // the forged line: park over the drain, on the move's own op, on Upkeep alone
      const at = when === 'now' ? new Date().toISOString() : '2099-01-01T00:00:00.000Z';
      fs.appendFileSync(supFile, line({ id: U, type: 'goal', op: 'set', at, by: 'supervisor', hold: { mode: 'park', reason: 'again', fleet: M, move: true, host: 'h', prior: { mode: 'drain', fleet: M } } }));
      assert.equal(F.mode('upkeep'), 'run', `${when}: the line holds nothing`);
      assert.equal(json(F.ok(old, ['duties', '--json'])).upkeep, 'run');
      assert.match(F.ok(old, ['log-check']), new RegExp(`the move ${M} already holds Upkeep: its hold follows the fleet's move, not a line on it`));
      const h = json(F.ok(old, ['hello', '--json'])).fleet;
      assert.deepEqual([h.mode, h.moving], ['drain', true], 'the move stands');
      assert.equal(json(run(old, ['metrics', '--json'], SUP).out).findings.filter((x) => x.kind === 'upkeep-move-stale').length, 1, 'still stale');
    } finally { F.done(); }
  }
});

// Review 10 F2: on a fleet with no goal of its own, a goal added or restored mid-move doesn't wipe the
// move: Upkeep runs, the move stands, and extending the move puts both back on it.
test("a goal added or restored mid-move on a goal-less fleet: the move stands", () => {
  for (const how of ['added', 'restored']) {
    const F = setup(`empty-${how}`);
    const { old, ok, G } = F;
    try {
      F.owner(['goal', 'decide', G, 'let-go']);
      const M = /\((f-\d{8}-\d{9})\)/.exec(F.owner(['fleet', 'park', '--move']))[1];
      assert.equal(F.mode('upkeep'), 'park');
      const B = how === 'added' ? F.owner(['goal', 'add', '--title', 'Beta']).split('\n')[0].trim() : (F.owner(['goal', 'decide', G, 'restore']), G);
      if (how === 'restored') {
        // a restore brings the goal back parked by its own hold: it holds itself, so the move still
        // holds Upkeep, and a re-move has nothing to write (the self-held rule)
        assert.equal(F.mode('upkeep'), 'park', `${how}: the move still holds Upkeep`);
        assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, true);
        assert.match(F.owner(['fleet', 'park', '--move']), /every goal is already held as a move; nothing to do/);
        assert.equal(json(ok(old, ['goal', 'show', B, '--json'])).hold.fleet ?? null, null, 'the restored goal keeps its own park');
        continue;
      }
      assert.equal(F.mode('upkeep'), 'run', `${how}: Upkeep runs`);
      const h = json(ok(old, ['hello', '--json'])).fleet;
      assert.equal(h.moving, true, `${how}: the move stands ${JSON.stringify(h)}`);
      assert.match(F.run(old, ['fleet', 'status', '--no-fetch'], SUP).out, new RegExp(`run fleet park --move \\(it extends ${M} to the goals not on it\\)`));
      assert.match(F.owner(['fleet', 'park', '--move']), new RegExp(`^extended the move \\(${M}\\): 2 goal\\(s\\) set to park, Upkeep included`, 'm'));
      assert.equal(F.mode('upkeep'), 'park');
      assert.equal(json(ok(old, ['goal', 'show', B, '--json'])).hold.fleet, M);
    } finally { F.done(); }
  }
});

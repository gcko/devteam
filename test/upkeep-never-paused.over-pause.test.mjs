// Upkeep is never paused: a move made over a pause, or over goals held by another op
// (split from upkeep-never-paused.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { json, line } from './lib/kit.mjs';
import { SUP, setup } from './lib/kit-2299-upkeep.mjs';

// A-F1: the rest of the fleet must be held by the same move, not merely held: a move line on Upkeep
// alone over goals the owner parked by hand, or under a drain pause, holds nothing
test('a move line on Upkeep alone over goals held by another op counts for nothing; over goals that hold themselves it is a real move', () => {
  for (const how of ['by hand', 'a pause', 'another op']) {
    const F = setup(`alone-${how.replace(' ', '-')}`);
    const { old, ok, G } = F;
    try {
      ok(old, ['goal', 'hold', 'upkeep', 'run', '--owner']); // makes Upkeep's line
      if (how === 'by hand') F.owner(['goal', 'hold', G, 'park', '--reason', 'later']);
      else F.owner(['fleet', 'drain']);
      const U = F.upkeep().id;
      const ownerFile = path.join(F.logDir, fs.readdirSync(F.logDir).find((f) => /^owner/.test(f)));
      const moveLine = (id, ms) => fs.appendFileSync(ownerFile, line({ id, type: 'goal', op: 'set', at: new Date(Date.now() + ms).toISOString(), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'moving', fleet: 'f-20261201-000000003', move: true, prior: { mode: 'run' } } }));
      if (how === 'another op') {
        // one goal on the move, the other held by an older park op: still not the whole fleet's move
        const B = F.owner(['goal', 'add', '--title', 'Beta']).split('\n')[0].trim();
        fs.appendFileSync(ownerFile, line({ id: G, type: 'goal', op: 'set', at: new Date(Date.now() + 50).toISOString(), by: 'owner', channel: 'cli', hold: { mode: 'park', reason: 'quiet', fleet: 'f-20261201-000000002', prior: { mode: 'run' } } }));
        moveLine(B, 60);
      }
      moveLine(U, 100);
      if (how === 'by hand') {
        // the goal holds itself, so it is not running: the move holds Upkeep alone (the self-held rule)
        assert.equal(F.mode('upkeep'), 'park', `${how}: the move holds Upkeep`);
        assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, true);
        assert.equal(ok(old, ['log-check']).split('\n').filter((l) => l.startsWith('ignored:')).length, 0);
        continue;
      }
      assert.equal(F.mode('upkeep'), 'run', `${how}: Upkeep is not held`);
      if (how === 'a pause') assert.equal(F.upkeep().hold.pause, 'drain', 'it reads as the pause marked on it, as before the line');
      assert.equal(json(ok(old, ['duties', '--json'])).upkeep, 'run');
      if (how === 'a pause') assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, false, `${how}: no move`);
      assert.match(ok(old, ['log-check']), /a move holds Upkeep only with the rest of the fleet, and 1 goal\(s\) are not on it/);
    } finally { F.done(); }
  }
});

// B-F3: a --move over a pause the owner ran Upkeep through makes that pause the move, Upkeep with it,
// rather than an op on Upkeep alone; one of another mode says the way out and writes nothing.
test('a --move over a pause makes the pause the move, Upkeep included', () => {
  const F = setup('over-pause');
  const { old, ok, run, G } = F;
  try {
    F.owner(['fleet', 'park']);
    F.owner(['goal', 'hold', 'upkeep', 'run']);
    const before = F.lines().length;
    const d = run(old, ['fleet', 'drain', '--move', '--owner']);
    assert.notEqual(d.status, 0);
    assert.match(d.err, /a drain --move over it can't cover the goals that op parks .*run fleet park --move \(it makes f-\S+ the move\), or run fleet resume first, then fleet drain --move/);
    assert.equal(F.lines().length, before, 'nothing written');
    const said = F.owner(['fleet', 'park', '--move']);
    assert.match(said, /^made the pause a move \(f-\S+\): 2 goal\(s\) set to park, Upkeep included/m);
    assert.equal(F.mode('upkeep'), 'park', 'the move holds Upkeep');
    assert.equal(F.mode(G), 'park');
    assert.equal(json(ok(old, ['goal', 'show', G, '--json'])).hold.reason, 'moving the fleet to another machine', 'the move\'s reason, not the pause\'s');
    assert.deepEqual(json(ok(old, ['hello', '--json'])).fleet.moving, true);
    assert.equal(ok(old, ['log-check']).split('\n').filter((l) => l.startsWith('ignored:')).length, 0);
    F.owner(['fleet', 'unpark']);
    assert.equal(F.mode('upkeep'), 'run');
    assert.equal(F.mode(G), 'run');
  } finally { F.done(); }
});

// B-F2 (review 9): a pause made a move after a goal ran (or was added) mid-pause: Upkeep, under its
// pause marker, is marked too, and the output says so only when it is.
test('a pause made a move after a goal ran mid-pause holds Upkeep too', () => {
  const F = setup('over-pause-run');
  const { old, ok, G } = F;
  try {
    const B = F.owner(['goal', 'add', '--title', 'Beta']).split('\n')[0].trim();
    F.owner(['fleet', 'park']);
    F.owner(['goal', 'hold', G, 'run']);
    assert.equal(F.upkeep().hold.pause, 'park', 'Upkeep runs under the pause marked on it');
    assert.match(F.owner(['fleet', 'park', '--move']), /^made the pause a move \(f-\S+\): 3 goal\(s\) set to park, Upkeep included/m);
    assert.equal(F.mode('upkeep'), 'park', `the move holds Upkeep: ${JSON.stringify(F.upkeep().hold)}`);
    for (const id of [G, B]) assert.equal(F.mode(id), 'park');
    assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, true);
    assert.equal(ok(old, ['log-check']).split('\n').filter((l) => l.startsWith('ignored:')).length, 0);
    // the owner drains one by hand mid-move (a hold of its own, which leaves the move holding Upkeep):
    // the re-move never changes a goal that holds itself, so it has nothing to write
    F.owner(['goal', 'hold', B, 'drain']);
    assert.equal(F.mode('upkeep'), 'park');
    const o = F.owner(['fleet', 'park', '--move']);
    assert.match(o, new RegExp(`every goal is already held as a move; nothing to do; left as they were, holding themselves: 1 goal\\(s\\) drained by hand \\(${B}\\), which keep draining`), o);
    assert.equal(F.mode(B), 'drain');
    F.owner(['fleet', 'unpark']);
    assert.deepEqual([F.mode('upkeep'), F.mode(G), F.mode(B)], ['run', 'run', 'drain'], 'the undo puts back what the move wrote; B keeps its own drain');
    assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, false);
  } finally { F.done(); }
});

// Review 11 B-F1: a --move over a pause only Upkeep carries, its goals parked by the owner by hand, is a
// real move: the goals are taken onto the op as they are, and the undo puts the owner's parks back. By
// the pause route (each goal parked by hand, then fleet park) and by the owner parking each goal by hand
// during a pause.
test('a --move over a pause that only Upkeep carries, its goals parked by hand, is a real move', () => {
  for (const route of ['parked by hand, then a pause', 'a pause, then parked by hand']) {
    const F = setup(route.startsWith('parked') ? 'own-pause-a' : 'own-pause-b');
    const { old, ok, G } = F;
    try {
      if (route.startsWith('parked')) { F.owner(['goal', 'hold', G, 'park', '--reason', 'later']); F.owner(['fleet', 'park']); }
      else { F.owner(['fleet', 'park']); F.owner(['goal', 'hold', G, 'run']); F.owner(['goal', 'hold', G, 'park', '--reason', 'later']); }
      assert.equal(F.upkeep().hold.pause, 'park', `${route}: the pause is marked on Upkeep`);
      const said = ok(old, ['fleet', 'park', '--move'], SUP);
      assert.match(said, /marked the held fleet a move: 1 goal\(s\), Upkeep included/, said);
      assert.equal(F.mode('upkeep'), 'park', `${route}: the move holds Upkeep: ${JSON.stringify(F.upkeep().hold)}`);
      // the move never takes a goal that holds itself: G keeps the owner's park, untouched
      const own = () => { const h = json(ok(old, ['goal', 'show', G, '--json'])).hold; return [h.mode, h.reason, h.fleet ?? null, h.move ?? null]; };
      assert.deepEqual(own(), ['park', 'later', null, null]);
      assert.equal(F.upkeep().hold.reason, 'moving the fleet to another machine');
      assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, true);
      assert.equal(ok(old, ['log-check']).split('\n').filter((l) => l.startsWith('ignored:')).length, 0, ok(old, ['log-check']));
      assert.match(ok(old, ['fleet', 'park', '--move'], SUP), /already held as a move; nothing to do/, 'a repeat writes nothing');
      // the undo removes what the move wrote: Upkeep runs, G keeps its own park
      F.owner(['fleet', 'unpark']);
      assert.deepEqual(own(), ['park', 'later', null, null]);
      assert.equal(F.mode('upkeep'), 'run');
      assert.equal(json(ok(old, ['hello', '--json'])).fleet.moving, false);
    } finally { F.done(); }
  }
});

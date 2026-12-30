// The --move guard (reviews 15 and 17): across the ops in force (none, a pause, a move), goals run
// mid-op, goals holding themselves, park and drain, the supervisor and the owner, a --move that exits 0 is
// always a real move holding Upkeep; one that can't be refuses and writes nothing. Cases 1-24 of the one matrix
// (test/lib/kit-2299-upkeep-matrix.mjs), with no op or a park pause in force; a drain pause is 25-36,
// upkeep-move-matrix.over-drain.test.mjs, a move in force 37-60, upkeep-move-matrix.over-move.test.mjs (kit-2299),
// and the pause issued again after a goal ran 61-108, upkeep-move-matrix-ops.test.mjs and
// upkeep-move-matrix-ops-2.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SUP, moveMatrix } from './lib/kit-2299-upkeep-matrix.mjs';

// Review 15 F2: a drain --move over a park op (a pause, or a move) can't be one move of the fleet, so it
// is refused, writing nothing, and names the way out. And the guard: across the mix of ops in force,
// goals run mid-op and goals holding themselves, a --move that exits 0 always leaves a real move,
// moving and holding Upkeep; one that refuses writes nothing.
test('every --move that succeeds is a real move holding Upkeep; one that cannot be refuses and writes nothing', () => {
  moveMatrix('move-matrix', { priors: ['none', 'park'], from: 0 }, ({ F, B, reset, refused, moved, aged, undone }) => {
    const { old, run, ok, G } = F;
    assert.ok(undone > 0 && aged > 0, `${undone} undone, ${aged} aged`);
    assert.ok(moved > 0 && refused > 0, `${moved} moved, ${refused} refused`);
    // the reviewed case, named: a park pause, the owner runs a goal, then drain --move
    reset();
    ok(old, ['fleet', 'park'], SUP);
    F.owner(['goal', 'hold', G, 'run']);
    const r = run(old, ['fleet', 'drain', '--move'], SUP);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /a drain --move over it can't cover the goals that op parks .*run fleet park --move \(it makes f-\S+ the move\), or run fleet resume first, then fleet drain --move/);
    // two ops in force: a park pause holds Beta, a newer drain pause holds Alpha (run mid-park, then
    // drained): a park --move would tighten Alpha alone and leave Beta on the older op, so it refuses
    reset();
    ok(old, ['fleet', 'park'], SUP);
    F.owner(['goal', 'hold', G, 'run']);
    ok(old, ['fleet', 'drain'], SUP);
    const before = F.lines().length;
    const t = run(old, ['fleet', 'park', '--move'], SUP);
    assert.notEqual(t.status, 0, t.out);
    assert.match(t.err, new RegExp(`a park --move would leave \\d goal\\(s\\) held by f-\\S+ off the move \\(.*${B}.*\\), and a move holds Upkeep only with the rest of the fleet: run fleet resume first \\(again until fleet status shows no fleet op in force`));
    assert.doesNotMatch(t.err, /run fleet (park|drain) --move \(/, 'with two ops in force it names no command that would refuse too');
    assert.equal(F.lines().length, before, 'nothing written');
  });
});

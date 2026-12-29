// The --move guard from a drain move let go mid-move and a park over it (review 18 F2): cases 37-48 of
// the 48 that begin in upkeep-move-matrix-moves.test.mjs (kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveMatrix } from './lib/kit-2299-upkeep-matrix.mjs';

test('from a drain move let go mid-move and a park over it, every --move that succeeds holds Upkeep; one that cannot refuses and writes nothing', () => {
  moveMatrix('move-matrix-moves-park-over-drain', { priors: ['drain --move/run/park'], from: 36 }, ({ refused, moved, aged, undone, staleHeld }) => {
    assert.ok(undone > 0 && aged > 0 && staleHeld > 0, `${undone} undone, ${aged} aged, ${staleHeld} past the bound with the move still held`);
    assert.ok(moved > 0, `${moved} moved, ${refused} refused`);
  });
});

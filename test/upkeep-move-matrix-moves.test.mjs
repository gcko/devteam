// The --move guard from a move (review 18 F2): a move, a goal run mid-move (Upkeep let go, the move's
// mark kept on it), the fleet paused again, then goals run mid-op, goals holding themselves, park and
// drain, the supervisor and the owner: a --move that exits 0 is always a real move holding Upkeep; one
// that can't be refuses and writes nothing. A park move and a park again, cases 1-12 of 48; the rest, by the ops in
// force, are upkeep-move-matrix-moves.{drain-again,drain-over-park,park-over-drain}.test.mjs (kit-2299). The matrix:
// test/lib/kit-2299-upkeep-matrix.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveMatrix } from './lib/kit-2299-upkeep-matrix.mjs';

test('from a move let go mid-move and a pause again, every --move that succeeds holds Upkeep; one that cannot refuses and writes nothing', () => {
  moveMatrix('move-matrix-moves', { priors: ['park --move/run/park'], from: 0 }, ({ refused, moved, aged, undone, staleHeld }) => {
    assert.ok(undone > 0 && aged > 0 && staleHeld > 0, `${undone} undone, ${aged} aged, ${staleHeld} past the bound with the move still held`);
    assert.ok(moved > 0, `${moved} moved, ${refused} refused`);
  });
});

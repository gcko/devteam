// The --move guard (reviews 15 and 17) with a move in force: cases 37-60 of the one matrix
// (test/lib/kit-2299-upkeep-matrix.mjs); cases 1-36 are upkeep-move-matrix.test.mjs and
// upkeep-move-matrix.over-drain.test.mjs (kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveMatrix } from './lib/kit-2299-upkeep-matrix.mjs';

test('with a move in force, every --move that succeeds is a real move holding Upkeep; one that cannot be refuses and writes nothing', () => {
  moveMatrix('move-matrix-over-move', { priors: ['park --move', 'drain --move'], from: 36 }, ({ refused, moved, aged, undone, staleHeld }) => {
    assert.ok(undone > 0 && aged > 0 && staleHeld > 0, `${undone} undone, ${aged} aged, ${staleHeld} past the bound with the move still held`);
    assert.ok(moved > 0 && refused > 0, `${moved} moved, ${refused} refused`);
  });
});

// The --move guard (reviews 15 and 17) over a drain pause: cases 25-36 of the one matrix
// (test/lib/kit-2299-upkeep-matrix.mjs); cases 1-24 are upkeep-move-matrix.test.mjs (kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveMatrix } from './lib/kit-2299-upkeep-matrix.mjs';

test('over a drain pause, every --move that succeeds is a real move holding Upkeep; one that cannot be refuses and writes nothing', () => {
  moveMatrix('move-matrix-over-drain', { priors: ['drain'], from: 24 }, ({ refused, moved, aged, undone }) => {
    assert.ok(undone > 0 && aged > 0, `${undone} undone, ${aged} aged`);
    assert.ok(moved > 0, `${moved} moved, ${refused} refused`);
  });
});

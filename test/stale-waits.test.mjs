// kit-1703: the waits that old files and whole-folder claims make (wait-class@1's stale-edge, stale-path and
// wide-claim), the real wait an unowned file makes, and what stands beside the count. A repo whose main
// moves on named days (lib/moving-repo.mjs), and the tickets beside it. Nothing here starts a session.
// Run: env -u TMUX node --test --test-concurrency=1 test/stale-waits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('S1: the contract names the three kinds, who clears each and its since, the repo wait, and stays version 1 with every field it had', () => {
  const text = fs.readFileSync(path.join(root, 'test/contracts/wait-class.md'), 'utf8');
  assert.match(text, /^# wait-class@1$/m);
  const rows = new Map(text.split('\n').filter((l) => /^\| (real|artificial) \| `/.test(l)).map((l) => l.split('|').map((c) => c.trim())).map((c) => [c[2].replace(/`/g, ''), { cls: c[1], clear: c[5], since: c[6] }]));
  assert.deepEqual(['stale-edge', 'stale-path', 'wide-claim', 'repo'].map((k) => [rows.get(k)?.cls, rows.get(k)?.clear.replace(/`/g, '')]), [['artificial', 'supervisor'], ['artificial', 'kit for added and moved, else supervisor'], ['artificial', 'supervisor'], ['real', 'null']]);
  for (const k of ['stale-edge', 'stale-path', 'wide-claim']) assert.ok(rows.get(k).since.length > 20, `${k}'s since is said`);
  for (const k of ['dependency', 'claim', 'owner', 'hold', 'stack-base', 'order-edge', 'superseded-edge', 'missing-edge', 'footprint-guess', 'resolved-hold']) assert.ok(rows.has(k), `${k} is still there`);
  assert.match(text, /^\{ class, kind, ref, clear, since, words, inverted\?, paused\?/m);
  const fake = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)[1]).tickets.flatMap((t) => t.waits);
  for (const w of fake) assert.deepEqual(Object.keys(w).slice(0, 6), ['class', 'kind', 'ref', 'clear', 'since', 'words']);
  assert.deepEqual(fake.slice(-5).map((w) => [w.kind, w.clear, w.entry, w.state, w.planned]), [
    ['stale-path', 'supervisor', 'src/big.js', 'split', undefined], ['stale-edge', 'supervisor', undefined, undefined, true], ['wide-claim', 'supervisor', 'src/pages', undefined, undefined],
    ['wide-claim', 'supervisor', undefined, undefined, undefined], ['repo', null, undefined, undefined, undefined]]);
});

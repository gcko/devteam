// kit-1703: the waits that old files and whole-folder claims make (wait-class@1's stale-edge, stale-path and
// wide-claim), the real wait an unowned file makes, and what stands beside the count. A repo whose main
// moves on named days, and the tickets beside it (lib/stale-waits.mjs). When a wait began is mostly in
// stale-waits.since.test.mjs. Nothing here starts a session.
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
  const rows = new Map(text.split('\n').filter((l) => /^\| (real|artificial) \| `/.test(l)).map((l) => l.split('|').map((c) => c.trim())).map((c) => [c[2].replace(/`/g, ''), { cls: c[1], clear: c[5].replace(/`/g, ''), since: c[6] }]));
  assert.deepEqual(['stale-edge', 'stale-path', 'wide-claim', 'repo'].map((k) => [rows.get(k)?.cls, rows.get(k)?.clear]), [['artificial', 'supervisor'], ['artificial', 'kit for added and moved, else supervisor'], ['artificial', 'supervisor'], ['real', 'null']]);
  // what each since is, by the words a reader goes by
  for (const [k, re] of Object.entries({ 'stale-edge': /^the last line after which their claims no longer overlapped.* or the edge's own; or the later landing of its other dependencies$/, 'stale-path': /^the landing at which the entry stopped fitting, or the line that wrote or judged it/, 'wide-claim': /^the later of the line that wrote the entry .* and the start of the wait it stands for$/, repo: /^null$/ })) assert.match(rows.get(k).since, re, k);
  // the kinds it had: class, who clears each, and its since
  const had = {
    dependency: ['real', 'null', 'the later of the line that added the edge and'], claim: ['real', 'null', 'the latest of the holder\'s last `starting` line'], owner: ['real', 'null', 'the question\'s `created_at`'],
    hold: ['real', 'null', 'the goal\'s last hold update'], 'stack-base': ['real', 'null', ''], 'order-edge': ['artificial', 'supervisor', 'as `dependency`'],
    'superseded-edge': ['artificial', 'supervisor', 'the later of the edge\'s line and the `superseded_by` update'], 'missing-edge': ['artificial', 'supervisor', 'the line that added the edge'],
    'footprint-guess': ['artificial', 'kit (gone with kit-1688)', 'as `claim`'], 'resolved-hold': ['artificial', 'kit (kit-1691 releases it)', '`holdEnd`\'s since'],
  };
  for (const [k, [cls, clear, since]] of Object.entries(had)) { const r = rows.get(k); assert.deepEqual([r?.cls, r?.clear, r?.since.slice(0, since.length)], [cls, clear, since], `${k} is what it was`); }
  assert.match(text, /^\{ class, kind, ref, clear, since, words, inverted\?, paused\?, planned\?, entry\?, state\? \}$/m);
  const fields = text.split('\n').map((l) => /^\| `(\w+)` \|/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(fields, ['class', 'kind', 'ref', 'clear', 'since', 'words', 'inverted', 'paused', 'planned', 'entry', 'state']);
  const fake = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)[1]).tickets.flatMap((t) => t.waits);
  for (const w of fake) {
    assert.deepEqual(Object.keys(w).slice(0, 6), ['class', 'kind', 'ref', 'clear', 'since', 'words']);
    assert.deepEqual([w.class, w.since === null], [rows.get(w.kind).cls, rows.get(w.kind).since === 'null'], `the fake's ${w.kind}`);
  }
  assert.deepEqual(fake.slice(-5).map((w) => [w.kind, w.clear, w.entry, w.state, w.planned]), [
    ['stale-path', 'supervisor', 'src/big.js', 'split', undefined], ['stale-edge', 'supervisor', undefined, undefined, true], ['wide-claim', 'supervisor', 'src/pages', undefined, undefined],
    ['wide-claim', 'supervisor', undefined, undefined, undefined], ['repo', null, undefined, undefined, undefined]]);
});

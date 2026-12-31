// The lineage's approval edges where one act rests on several of the owner's rules: approved_by names
// the first and approved_by_also the rest (a merge that moves several gates' limits, one gate:<name>
// rule each). Each rule gets its own edge, "approved" only when that rule is itself an approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture, json, line } from './lib/kit.mjs';

const H = 3600000;
const stamp = (d) => `${d.toISOString().slice(0, 10).replace(/-/g, '')}-${d.toISOString().slice(11, 23).replace(/[:.]/g, '')}`;
// A line as the kit would have written it agoMs ago, in its writer's file (each with its own agoMs, so its own id).
const handFor = (F) => (by, o, agoMs) => {
  const dir = path.join(F.old, 'docs/devteam/run/log');
  const d = new Date(Date.now() - agoMs);
  const id = `${{ decision: 'd', act: 'a', knowledge: 'k' }[o.type]}-${stamp(d)}-${by}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${by}-${d.toISOString().slice(0, 7)}.jsonl`), line({ op: 'new', ...(by === 'owner' ? { channel: 'cli' } : {}), ...o, id, at: d.toISOString(), by }));
  return id;
};
const rule = (gate) => ({ type: 'knowledge', kind: 'preference', scope: `gate:${gate}`, status: 'accepted', statement: `small moves of ${gate} are fine`, evidence: [] });
const merge = (o) => ({ type: 'act', class: 'merge-word', what: 'merged it', refs: [], reversible: false, ...o });
// the edges into one act, as [from, why]
const into = (F, id) => json(F.ok(F.old, ['peek', 'act', id, '--json'])).lineage.edges.filter((e) => e.to === id).map((e) => [e.from, e.why]).sort();

test('an act approved by several rules has an approval edge from each', () => {
  const F = fleetFixture('lineage-also');
  try {
    const hand = handFor(F);
    const [lint, unit, e2e] = ['lint', 'unit', 'e2e'].map((g, i) => hand('owner', rule(g), (20 - i) * H));
    const a = hand('supervisor', merge({ approved_by: lint, approved_by_also: [unit, e2e] }), 5 * H);
    assert.deepEqual(into(F, a), [[lint, 'approved'], [unit, 'approved'], [e2e, 'approved']].sort(), 'an approval edge from each of the three rules');
  } finally { F.done(); }
});

test('each rule is judged by itself: one that is no approval only cites, an unknown one draws nothing', () => {
  const F = fleetFixture('lineage-also-each');
  try {
    const hand = handFor(F);
    const yours = hand('owner', rule('lint'), 20 * H);
    const mine = hand('supervisor', { ...rule('unit'), kind: 'lesson' }, 19 * H);
    const gone = 'k-20200101-000000000-owner';
    const good = hand('supervisor', merge({ approved_by: yours, approved_by_also: [mine, gone] }), 5 * H);
    assert.deepEqual(into(F, good), [[yours, 'approved'], [mine, 'cites']].sort(), 'the first holds, the second does not');
    const bad = hand('supervisor', merge({ approved_by: mine, approved_by_also: [yours] }), 4 * H);
    assert.deepEqual(into(F, bad), [[yours, 'approved'], [mine, 'cites']].sort(), 'the second holds, the first does not');
  } finally { F.done(); }
});

test('an act carrying out a decision: the decision\'s authority is not lent to the other rules', () => {
  const F = fleetFixture('lineage-also-decision');
  try {
    const hand = handFor(F);
    const yours = hand('owner', { ...rule('lint'), scope: 'class:merge-word' }, 20 * H);
    const mine = hand('supervisor', { ...rule('unit'), kind: 'lesson' }, 19 * H);
    const d = hand('supervisor', { type: 'decision', class: 'merge-word', what: 'merge it', authority: 'standing-rule', approved_by: yours, refs: [] }, 6 * H);
    const a = hand('supervisor', merge({ decision: d, approved_by: yours, approved_by_also: [mine] }), 5 * H);
    assert.deepEqual(into(F, a), [[d, 'carried out'], [yours, 'approved'], [mine, 'cites']].sort(), 'the decision holds, the second rule does not');
  } finally { F.done(); }
});

test('an act with approved_by alone draws the one edge it always did', () => {
  const F = fleetFixture('lineage-also-none');
  try {
    const hand = handFor(F);
    const yours = hand('owner', rule('lint'), 20 * H);
    const mine = hand('supervisor', { ...rule('unit'), kind: 'lesson' }, 19 * H);
    const a = hand('supervisor', merge({ approved_by: yours }), 5 * H);
    const b = hand('supervisor', merge({ approved_by: mine }), 4 * H);
    assert.deepEqual(into(F, a), [[yours, 'approved']], 'the owner\'s rule alone');
    assert.deepEqual(into(F, b), [[mine, 'cites']], 'the supervisor\'s lesson alone');
  } finally { F.done(); }
});

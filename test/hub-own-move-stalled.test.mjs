// hello's pulse.next and its pulse.goal_moves read one cached move the same way (kit-2358). A goal whose own
// move (a copy of its ticket's, with no chain of tickets behind it) is merge-held past its until, or merge-line
// past the time a merge line may stand still, is stalled in both, by moveFlag. A merge hold still in force, and
// a merge line still moving, wait in both; so does a worker's confirm of its fixes, however long it takes. A chain of tickets whose root's merge hold has ended is
// test/acked-move-waits.test.mjs's (C36). The cache is written by hand and held to next-move@1's checker; the
// real hello reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { moveErrors, project } from './lib/kit-1202-next-moves-goal-rows.mjs';
import { json } from './lib/kit.mjs';

const H = 3600000;
const ago = (h) => new Date(Date.now() - h * H).toISOString();
const ahead = (h) => ago(-h);

test('a goal\'s own merge hold or merge line, read back from the hub\'s cache: pulse.next says what goal_moves counts', async (t) => {
  const P = project('hub-own');
  const G = P.ready('The first goal');
  const G2 = P.ready('The second goal');
  const file = path.join(P.F.old, 'docs/devteam/run/cache/next-moves.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // a goal's copy of its ticket's move, waiting when cached
  const own = (o, goal = G) => ({ subject: `goal:${goal}`, words: 'As cached', holder: 'supervisor', ref: null, title: 'The goal', command: null, covered_by: [], quiet: null, via: 'ticket:ch-01-a', flag: 'waiting', rung: 0, ...o });
  const held = (until, since = ago(5)) => ({ move: 'merge-held', words: 'Held from merging in home: frozen', since, ...(until ? { until } : {}) });
  const line = (since) => ({ move: 'merge-line', words: 'Waiting to merge: 2 of 3 approved in home', since, command: 'merge ch-01-a' });
  const pulse = (...moves) => {
    for (const m of moves) assert.deepEqual(moveErrors(m), [], 'the cached move fits next-move@1');
    fs.writeFileSync(file, JSON.stringify({ next_move: 1, at: new Date().toISOString(), moves }));
    return json(P.F.ok(P.F.old, ['hello', '--json', '--no-kit'], { DEVTEAM_ROLE: '' })).pulse;
  };
  // pulse.next's flag beside the counts, for one move: they say the same, and nothing else of the move changes
  const reads = (o, flag, why) => {
    const m = own(o);
    const p = pulse(m);
    assert.deepEqual([p.next.flag, p.goal_moves.stalled, p.goal_moves.waiting], flag === 'stalled' ? ['stalled', 1, 0] : ['waiting', 0, 1], why);
    assert.deepEqual(p.next, { ...m, flag, rung: flag === 'stalled' ? 2 : 0 }, `${why}: the rest as cached`);
  };

  await t.test('C1 merge-held past its until: stalled', () => {
    reads(held(ago(1)), 'stalled', 'its until has passed');
  });

  await t.test('C2 merge-held with no until, longer than a merge hold may last: stalled', () => {
    reads(held(null, ago(49)), 'stalled', 'over 48 h from its start');
  });

  await t.test('C3 merge-line, its clock over 3 h old: stalled', () => {
    reads(line(ago(4)), 'stalled', 'nothing merged for over 3 h');
  });

  await t.test('C4 a merge hold still in force: waiting', () => {
    reads(held(ahead(1)), 'waiting', 'its until is ahead');
    reads(held(null), 'waiting', 'no until, 5 h from its start');
  });

  await t.test('C5 a merge line still moving: waiting', () => {
    reads(line(ago(2)), 'waiting', 'its clock 2 h old');
  });

  await t.test('C6 behind a ticket in a merge line, however old: waiting', () => {
    reads({ ...line(ago(4)), move: 'waits-for-ticket', chain: { ahead: 1, depth: 1, roots: [{ id: 'ch-01-a', move: 'merge-line', words: 'Waiting to merge', holder: 'supervisor', stuck: false }] } }, 'waiting', 'a chain of tickets');
  });

  await t.test('C7 the goal whose merge hold has ended is the one pulse.next names, over one that waits', () => {
    for (const [stuck, calm] of [[G, G2], [G2, G]]) assert.equal(pulse(own(held(ahead(1)), calm), own(held(ago(1)), stuck)).next.subject, `goal:${stuck}`);
  });

  await t.test('C8 its worker confirming its fixes, a merge-line move the worker holds, however long: waiting', () => {
    reads({ ...line(ago(4)), holder: 'worker', words: 'Confirming its fixes since its final reviews approved it', command: null }, 'waiting', 'the confirm asked for 4 h ago');
  });

  await t.test('C9 a move cached with no flag keeps it, though old enough by now to be owed', () => {
    const m = own({ move: 'merge-it', words: 'Merge it', since: ago(2), flag: null });
    assert.deepEqual(pulse(m).next, m);
  });
});

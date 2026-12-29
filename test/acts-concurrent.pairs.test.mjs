// Every order of act, decide, link, goal and chore drop, and a merge after each, on one owner answer that suits the
// first (test/contracts/log-engine.md §5): the second waits for the first, and then says and does what it does today
// when it is run after it. TODAY was recorded by running each pair one after the other on main at 7a82d8642. The
// pairs a merge begins, and those on one decision, are in acts-concurrent.merges.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { multiFixture } from './lib/kit.mjs';
import { pairs, sameAsToday } from './lib/acts-concurrent.mjs';

const ACT = /already approved an act/, DECISION = /already approved a decision/, CLASS = /was asked in class/, DROP = /approves only dropping that chore|asked about chore-idle-\d+, not nothing/;
// [first, second, what the second is refused with; null: both go through]
const TODAY = [
  ['act', 'act', ACT], ['act', 'decide', ACT], ['act', 'merge', ACT], ['act', 'link', CLASS], ['act', 'goal', CLASS], ['act', 'chore', CLASS],
  ['decide', 'decide', DECISION], ['decide', 'act', DECISION], ['decide', 'merge', ACT], ['decide', 'link', CLASS], ['decide', 'goal', CLASS], ['decide', 'chore', CLASS],
  ['link', 'link', null], ['link', 'merge', null], ['link', 'act', ACT], ['link', 'decide', ACT], ['link', 'goal', CLASS], ['link', 'chore', CLASS],
  ['goal', 'goal', /already authorised a change/], ['goal', 'act', null], ['goal', 'decide', null], ['goal', 'merge', null], ['goal', 'link', CLASS], ['goal', 'chore', CLASS],
  ['chore', 'chore', DECISION], ['chore', 'act', DROP], ['chore', 'decide', DROP], ['chore', 'merge', DROP], ['chore', 'link', DROP], ['chore', 'goal', CLASS],
];
let F, P;
before(() => { F = multiFixture('acts-pairs'); P = pairs(F); });
after(() => F.done());

test('the table has every order a command other than merge begins', () => {
  const six = ['act', 'decide', 'merge', 'link', 'goal', 'chore'];
  assert.deepEqual(TODAY.map(([a, b]) => `${a}+${b}`).sort(), six.filter((a) => a !== 'merge').flatMap((a) => six.map((b) => `${a}+${b}`)).sort());
});
for (const [a, b, refused] of TODAY) {
  test(`${a}, then ${b}, on one answer: the second waits, ${refused ? "and is refused with today's words" : 'and both go through as today'}`, () => sameAsToday(F, P.onAnswer(a, b), refused));
}

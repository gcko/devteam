// Pairs a merge begins on one owner answer, and act and merge on one decision (test/contracts/log-engine.md §5), as
// acts-concurrent.pairs has the rest: the second waits, then does what it does today. Then a merge whose answer or
// decision another command took over before its push.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { multiFixture, until } from './lib/kit.mjs';
import { answered, lines, pairs, sameAsToday, start, SUP } from './lib/acts-concurrent.mjs';

const ACT = /already approved an act/, CLASS = /was asked in class/;
const ON_ANSWER = [['merge', 'merge', null], ['merge', 'act', ACT], ['merge', 'decide', ACT], ['merge', 'link', CLASS], ['merge', 'goal', CLASS], ['merge', 'chore', CLASS]];
// an act and its merge: with a decision, the merge first and then the act, both go through
const ON_DECISION = [['act', 'act', null], ['act', 'merge', /was already carried out/], ['merge', 'act', null], ['merge', 'merge', null]];
let F, P;
before(() => { F = multiFixture('acts-merges'); P = pairs(F); });
after(() => F.done());

for (const [a, b, refused] of ON_ANSWER) test(`${a}, then ${b}, on one answer: the second waits, ${refused ? "and is refused with today's words" : 'and both go through as today'}`, () => sameAsToday(F, P.onAnswer(a, b), refused));
for (const [a, b, refused] of ON_DECISION) test(`${a}, then ${b}, carrying out one decision: the second waits, ${refused ? "and is refused with today's words" : 'and both go through as today'}`, () => sameAsToday(F, P.onDecision(a, b), refused));

test('a command that waited reads the log again: under a decision the owner corrected meanwhile it does nothing', async () => {
  const t = 'console-09-wait', q = answered(F, 'scope-cut'), held = () => lines(F).filter((l) => l.type === 'ticket' && l.id === t && l.held);
  F.ticket(t, { touches: ['src/**'] });
  const d = F.okIn(F.old, ['decide', '--class', 'scope-cut', '--approved', q, '--refs', t, '--', 'hold it'], SUP).split('\n')[0].trim();
  const x = start(F, ['act', '--decision', d, '--', 'said so'], { hold: true });
  await until(() => x.begun() || x.code !== null, 'act to begin');
  const y = start(F, ['ticket', 'hold', t, '--reason', 'waits on the vendor', '--for', 'external:the-vendor', '--until', new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), '--decision', d]);
  await until(() => y.waits() || y.begun() || y.code !== null, 'ticket hold to wait');
  assert.equal(y.begun() || y.code !== null, false, 'ticket hold went ahead while act was using the same decision');
  F.okIn(F.old, ['correct', d, '--reason', 'not this one']);
  x.go();
  await Promise.all([x.done, y.done]);
  assert.deepEqual(held(), [], 'the ticket is held under a corrected decision');
  assert.equal(y.code, 1, y.out);
  assert.match(y.err, new RegExp(`${d} was corrected \\(not this one\\); decide again`));
});

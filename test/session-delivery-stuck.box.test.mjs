// kit-2285: how the kit reads a thread session's input box: whole, however tall; its busy marker above it;
// a line it took, and a dialog over it, never read as a line still unsent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTmux } from './lib/kit.mjs';
import { linux, until } from './fixtures/sleep-races/harness.mjs';
import { bare, box, stuckSession } from './fixtures/sleep-races/stuck.mjs';

const only = { skip: !hasTmux || !linux ? 'needs tmux and /proc' : false, timeout: 280000 };

test('kit-2285: a thread session\'s input box is read whole, and only while its words are the kit\'s unsent line', only, async (t) => {
  const { T, sent, age, drawn, enters, tick, unsent, keys, sayWith, ok, status } = stuckSession(t, 'stuck-box');

  await t.test('P9: ten files at once, a box over 13 lines tall: read to its end, and one Enter', () => {
    drawn(box(), true);
    const files = sayWith('words with ten files', ...Array.from({ length: 10 }, (_, i) => `${String(i).repeat(100)}.pdf`));
    assert.ok(until(() => keys().includes(files), 60000), 'typed with its paths');
    const tall = box(`${sent().text} ${files}`);
    assert.ok(tall.length > 20, `a tall box: ${tall.length} lines`);
    drawn(tall);
    age();
    const e = enters();
    tick();
    assert.ok(until(() => enters() > e, 10000), 'P9: the lost Enter is pressed again');
    assert.equal(enters(), e + 1, 'one Enter');
    age();
    assert.equal(unsent().length, 1, 'P9: and raised when that is lost too');
  });

  await t.test('P12: an agent at work, its spinner over a box taller than 15 lines: no Enter until it is quiet', () => {
    drawn(box(), true);
    const files = sayWith('words while it works', ...Array.from({ length: 10 }, (_, i) => `${String(i).repeat(99)}w.pdf`));
    assert.ok(until(() => keys().includes(files), 60000), 'typed with its paths');
    const line = `${sent().text} ${files}`;
    drawn(box(line, ['✶ Working… (12s · esc to interrupt)', ...[1, 2, 3, 4, 5, 6].map((n) => `  ☐ step ${n}`)]), true);
    age();
    const e = enters();
    tick();
    assert.equal(until(() => enters() > e, 4000), false, 'P12: no Enter while it works');
    drawn(box(line), true);
    age();
    tick();
    assert.ok(until(() => enters() > e, 10000), 'P12: pressed once it is quiet');
  });

  await t.test('P13: an agent at work, a long task list between its spinner and a short box: no Enter until it is quiet', () => {
    drawn(box(), true);
    ok(['thread', 'say', T, 'short words while it works']);
    assert.ok(until(() => keys().includes('short words while it works'), 60000), 'typed');
    const line = sent().text;
    drawn(box(line, ['✶ Working… (12s · esc to interrupt)', ...Array.from({ length: 14 }, (_, n) => `  ☐ step ${n}`)]), true);
    age();
    const e = enters();
    tick();
    assert.equal(until(() => enters() > e, 4000), false, 'P13: no Enter while it works');
    drawn(box(line), true);
    age();
    tick();
    assert.ok(until(() => enters() > e, 10000), 'P13: pressed once it is quiet');
  });

  await t.test('P10: a line seen taken is no lost line when its words are in the box again', () => {
    drawn(box(), true);
    ok(['thread', 'say', T, 'words it takes']);
    assert.ok(until(() => keys().includes('words it takes'), 60000), 'typed');
    const line = sent().text;
    drawn(box(), true);
    age(400);
    tick();
    age(400);
    drawn(box(line), true);
    const e = enters();
    tick();
    assert.equal(until(() => enters() > e, 4000), false, 'P10: no Enter on words someone put back');
    assert.deepEqual(unsent(), [], 'P10: and nothing raised');
    assert.match(status(), /NOT RECEIVING: someone's words/);
  });

  await t.test('P11: a dialog up, the turn it took under a rule in the conversation: not read as its box', () => {
    drawn(box(), true);
    ok(['thread', 'say', T, 'words before a dialog']);
    assert.ok(until(() => keys().includes('words before a dialog'), 60000), 'typed');
    age(400);
    const words = box(sent().text).filter((l) => /^(❯|  \S)/.test(l) && !/bypass/.test(l));
    const rule = '─'.repeat(100);
    drawn(bare(['● Summary', rule, '', ...words, '', '● Running it.', '', rule, ' Bash command', '   ls', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend']), true);
    assert.deepEqual(unsent(), [], 'P11: nothing raised');
    assert.doesNotMatch(status(), /unsent since/, 'P11: status');
  });
});

// kit-2285: a delivery whose Enter was lost in a thread session's input box. The accounts tick presses
// Enter again; still unsent after that, delivery-unsent names the session and the turn; status says the
// session is not receiving, never idle; and session restart gives the thread a fresh window and types the
// turns it never took. The stand-in agent (fixtures/sleep-races/harness.mjs) draws the screen the test
// gives it and logs every key, so a lost Enter is a screen that still shows the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hasTmux } from './lib/kit.mjs';
import { linux, until } from './fixtures/sleep-races/harness.mjs';
import { bare, box, stuckSession } from './fixtures/sleep-races/stuck.mjs';

const only = { skip: !hasTmux || !linux ? 'needs tmux and /proc' : false, timeout: 280000 };

test('kit-2285: a turn left unsent in a thread session\'s input box is submitted once more, and raised when that fails', only, async (t) => {
  const { T, name, sent, sentFile, age, drawn, enters, tick, unsent, keys, sayWith, tmux, windowOf, ok, noTmux, status } = stuckSession(t, 'stuck-press');
  drawn(box(), true);
  sayWith('words with two pictures', 'one.png', 'two.png');
  assert.ok(until(() => keys().includes('two.png'), 60000), 'typed, its pictures pasted');
  const turn = / turn (u-\S+) /.exec(sent().text)[1];
  // the pane of 2026-12-28: the kit's line and the chips of the pictures pasted with it, never sent
  const stuck = box(`${sent().text} [Image #2] [Image #3]`);

  await t.test('P1: typed a moment ago, nothing is pressed; past 30 s one Enter is, and nothing typed again', () => {
    drawn(stuck);
    const [e, words] = [enters(), keys().split('words with two pictures').length];
    age(5);
    tick();
    assert.equal(enters(), e, 'a line typed 5 s ago is left alone');
    age();
    assert.deepEqual(unsent(), [], 'P1: nothing raised before a press');
    tick();
    assert.ok(until(() => enters() > e, 10000), 'P1: the lost Enter is pressed again');
    assert.equal(enters(), e + 1, 'one Enter');
    assert.equal(keys().split('words with two pictures').length, words, 'the line is never typed again');
  });

  await t.test('P2: that Enter lost too: delivery-unsent (high) names the session and the turn', () => {
    assert.deepEqual(unsent(), [], 'not in the same half minute as the press');
    age();
    const f = unsent();
    assert.equal(f.length, 1, 'P2: one delivery-unsent finding');
    assert.equal(f[0].severity, 'high');
    assert.equal(f[0].subject, name);
    assert.ok(f[0].detail.includes(turn), f[0].detail);
    assert.ok(f[0].suggestion.includes(`session restart --thread ${T}`), f[0].suggestion);
  });

  await t.test('P3: every press spent, the finding stays while the line does, and goes once it was sent', () => {
    const e = enters();
    for (let i = 0; i < 3; i++) { age(); tick(); }
    assert.ok(until(() => enters() === e + 2, 10000), `two more presses, three in all: ${enters() - e}`);
    age();
    assert.equal(unsent().length, 1, 'P3: still raised after the last press');
    // sent: the line is in the conversation, the box empty
    drawn(box('', [`❯ ${sent().text.slice(0, 96)}`, `  ${sent().text.slice(96)}`, '', '● On it.']));
    assert.deepEqual(unsent(), [], 'gone once the box is empty');
  });

  await t.test('P4: words after the kit\'s line, or someone else\'s alone: no Enter sends them', () => {
    for (const words of [`${sent().text} and one more thing`, 'a note to self', `${sent().text} [Image #2] [Image #3] [Image #4]`]) {
      drawn(box(words));
      fs.writeFileSync(sentFile, JSON.stringify({ text: sent().text, at: new Date(Date.now() - 60000).toISOString() }));
      const e = enters();
      tick();
      assert.equal(until(() => enters() > e, 2000), false, `P4: nothing pressed on "${words.slice(-20)}"`);
    }
  });

  await t.test('P7: a line the kit may not press Enter for is raised after 5 minutes', () => {
    drawn(stuck);
    const old = (min) => fs.writeFileSync(sentFile, JSON.stringify({ text: sent().text, at: new Date(Date.now() - min * 60000).toISOString() }));
    const pane = windowOf(T);
    tmux(['set-option', '-p', '-t', pane, '@devteam-owner-floor', `${Date.now()} open`]);
    old(3);
    const e = enters();
    tick();
    assert.deepEqual(unsent(), [], 'not at 3 minutes');
    old(6);
    tick();
    assert.equal(enters(), e, 'the owner is at its terminal: nothing pressed');
    const f = unsent();
    assert.equal(f.length, 1, 'P7: raised with no press made');
    assert.ok(f[0].detail.includes(turn) && /could not press Enter/.test(f[0].detail), f[0].detail);
    tmux(['set-option', '-p', '-u', '-t', pane, '@devteam-owner-floor']);
  });

  await t.test('P8: a file that is no picture shows as its path after the line, and is the kit\'s: one Enter', () => {
    drawn(box(), true);
    const file = sayWith('words with a file', 'report.pdf');
    assert.ok(until(() => keys().includes(file), 60000), 'typed with its path');
    const e = enters();
    drawn(box(`${sent().text} ${file} [Image #5]`));
    age();
    tick();
    assert.equal(until(() => enters() > e, 2000), false, 'P8: a picture more than the turn had is someone\'s: no Enter');
    drawn(box(`${sent().text} ${file}`));
    age();
    // an Enter tmux didn't take is no press: the line's record stays, uncounted, for the next look
    ok(['accounts-tick'], noTmux('send-keys'));
    assert.equal(enters(), e, 'no key got through');
    assert.ok(fs.existsSync(sentFile) && sent().tries === undefined, 'P8: the record is kept after a key that failed');
    tick();
    assert.ok(until(() => enters() > e, 10000), 'P8: the lost Enter is pressed again');
    assert.equal(enters(), e + 1, 'one Enter');
  });

  await t.test('P10: a line seen taken is no lost line when its words are in the box again', () => {
    drawn(box(), true);
    ok(['thread', 'say', T, 'words it takes']);
    assert.ok(until(() => keys().includes('words it takes'), 60000), 'typed');
    const line = sent().text;
    // typed 5 s ago, its keys not drawn yet: an empty box is not taken for a line sent
    drawn(box(), true);
    age(5);
    tick();
    drawn(box(line), true);
    assert.match(status(), /unsent since/, 'P10: still the kit\'s line');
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

  await t.test('P14: a box of 13 lines, one footer line under it: the kit\'s line, not a dialog', () => {
    // a supervisor's message: an owner's turn is typed only to its first 300 bytes
    const start = '[devteam info m-20261229-000000002-supervisor from supervisor] ';
    fs.writeFileSync(sentFile, JSON.stringify({ text: start + 'x'.repeat(12 * 96 + 40 - start.length), at: new Date().toISOString() }));
    const tall = box(sent().text);
    assert.equal(tall.length - 5, 13, `lines in the box: ${tall.length - 5}`);
    drawn(bare(tall), true); // no "> " of the stand-in's under it, which would read as the input box
    assert.match(status(), /unsent since/, 'P14: status');
    age();
    const e = enters();
    tick();
    assert.ok(until(() => enters() > e, 10000), 'P14: the lost Enter is pressed again');
  });
});

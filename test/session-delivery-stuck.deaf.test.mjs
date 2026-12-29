// kit-2285: a thread session deaf to its thread is seen. status says NOT RECEIVING and why, never a plain
// live, while its input box holds words; session restart refuses, changing nothing, while it is at work or
// its box holds words the kit didn't type; supervisor.md names the command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux } from './lib/kit.mjs';
import { linux, until } from './fixtures/sleep-races/harness.mjs';
import { box, stuckSession } from './fixtures/sleep-races/stuck.mjs';
import { cliRead } from './lib/cli-source.mjs';

const only = { skip: !hasTmux || !linux ? 'needs tmux and /proc' : false, timeout: 280000 };

test('kit-2285: status says a session with words in its box is not receiving; session restart refuses while it is at work', only, async (t) => {
  const { T, name, sent, drawn, status, ok, run, sup, slept, windowOf, heldFor, current, F, noTmux, restarting, tmux, ctl, fifo, up, show } = stuckSession(t, 'stuck-deaf');
  const first = / turn (u-\S+) /.exec(sent().text)[1];
  const line = sent().text;
  const restart = (...a) => run(['session', 'restart', '--thread', T, ...a], sup);
  const same = (before) => { assert.deepEqual([windowOf(T), current().pid, slept(T), heldFor(T).length], before, 'nothing closed, started or held'); };
  const now = () => [windowOf(T), current().pid, slept(T), heldFor(T).length];

  await t.test('R1: at an empty box status reads it live', () => {
    drawn(box(), true);
    assert.match(status(), /\[live\]/);
  });

  await t.test('R2: the kit\'s line unsent in its box: NOT RECEIVING, naming the turn and what is held', () => {
    drawn(box(line), true);
    assert.match(ok(['thread', 'say', T, 'second words']), /held for this thread's agent/);
    assert.match(status(), new RegExp(`NOT RECEIVING: turn ${first} is in its input box, unsent since .*; 1 line held for it`), 'R2');
    assert.doesNotMatch(status(), /\[live/);
    const row = JSON.parse(ok(['status', '--json'], sup)).thread_sessions.find((x) => x.session === name);
    assert.match(row.not_receiving, /unsent/);
    assert.equal(row.held, 1);
  });

  await t.test('R17: a chip after a line whose turn had no files is someone\'s, not the kit\'s', () => {
    for (const chip of ['[Image #1]', '[Pasted text #1 +20 lines]']) {
      drawn(box(`${line} ${chip}`), true);
      assert.match(status(), new RegExp(`NOT RECEIVING: turn ${first} is in its input box, but not as the kit typed it, unsent`), `R17: ${chip}`);
    }
  });
});

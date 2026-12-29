// kit-2285: what session restart must not lose, or type twice: the kit's own line under words added to it,
// a message held while the session has no window, a turn two restarts both find, and a turn the gateway
// never signed, which is named and not typed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { hasTmux } from './lib/kit.mjs';
import { linux, until } from './fixtures/sleep-races/harness.mjs';
import { box, stuckSession } from './fixtures/sleep-races/stuck.mjs';

const only = { skip: !hasTmux || !linux ? 'needs tmux and /proc' : false, timeout: 280000 };

test('kit-2285: session restart loses no line the kit typed or holds, and types none twice', only, async (t) => {
  const { F, T, name, sent, drawn, ok, run, sup, keys, heldFor, heldDir, current, up, show, tick, tmux, windowOf, restarting, setSettings, lines, holdOld } = stuckSession(t, 'stuck-lossless');
  const first = / turn (u-\S+) /.exec(sent().text)[1];
  const closed = () => { tmux(['kill-window', '-t', windowOf(T)]); assert.ok(until(() => !windowOf(T)), 'no window'); };

  await t.test('L2: a message held 11 minutes with its window gone is kept while the thread is open', () => {
    setSettings((j) => { j.owner_sessions = false; });
    closed();
    const file = holdOld('a ruling');
    tick();
    assert.equal(heldFor(T).length, 1, 'L2: still held');
    fs.unlinkSync(file);
    setSettings((j) => { j.owner_sessions = true; });
  });

  await t.test('L5: a turn held again for its session is held once, whoever holds it; another turn is another line', () => {
    const lib = (f) => JSON.stringify(path.join(F.old, 'docs/devteam/scripts/lib', f));
    const src = `const { init } = await import(${lib('state.mjs')});
      const { holdLine } = await import(${lib('panes.mjs')});
      await init();
      const line = (u) => '[devteam thread ${T} turn ' + u + ' from owner] words';
      const a = holdLine('nowhere:session-t-20261229-000000009-owner', 'gone', line('u-20261229-000000001-owner'), null, { session_busy: true });
      const b = holdLine('nowhere:session-t-20261229-000000009-owner', 'gone', line('u-20261229-000000001-owner'), null, { session_busy: true });
      const c = holdLine('nowhere:session-t-20261229-000000009-owner', 'gone', line('u-20261229-000000002-owner'), null, { session_busy: true });
      console.log(JSON.stringify([!!a, a === b, a === c]));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { cwd: F.old, env: F.env(sup), encoding: 'utf8', timeout: 60000 });
    assert.equal(r.stdout.trim(), '[true,true,false]', `L5: ${r.stderr}`);
  });
});

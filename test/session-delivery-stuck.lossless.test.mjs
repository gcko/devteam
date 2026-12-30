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

  await t.test('L1: --drop-draft drops the words added to the kit\'s line, never its turn, answered since or not', () => {
    ok(['thread', 'reply', T, 'an answer to something later'], { DEVTEAM_ROLE: 'supervisor' });
    drawn(box(`${sent().text} and one more thing`), true);
    const [pid, from] = [current().pid, keys().length];
    const no = run(['session', 'restart', '--thread', T], sup);
    assert.notEqual(no.status, 0, 'refused without the flag');
    const r = run(['session', 'restart', '--thread', T, '--drop-draft'], sup);
    assert.equal(r.status, 0, `L1: ${r.err}`);
    show(box());
    up(T, pid);
    assert.ok(until(() => keys().slice(from).includes(` turn ${first} `), 60000), `L1: its turn typed again: ${keys().slice(from)}`);
    assert.ok(!keys().slice(from).includes('one more thing'), 'the added words are gone');
  });

  await t.test('L2: a message held 11 minutes with its window gone is kept while the thread is open', () => {
    setSettings((j) => { j.owner_sessions = false; });
    closed();
    const file = holdOld('a ruling');
    tick();
    assert.equal(heldFor(T).length, 1, 'L2: still held');
    fs.unlinkSync(file);
    setSettings((j) => { j.owner_sessions = true; });
  });

  await t.test('L3: a turn the gateway never signed is named, and not typed', () => {
    ok(['session', 'start', '--thread', T], sup);
    up(T);
    ok(['thread', 'say', T, 'unsigned words']);
    assert.ok(until(() => keys().includes('unsigned words') && heldFor(T).length === 0, 60000), 'typed while nothing signs');
    drawn(box(), true);
    const [pid, from] = [current().pid, keys().length];
    const r = run(['session', 'restart', '--thread', T], { ...sup, DEVTEAM_PUBLIC_URL: 'https://box.example' });
    assert.equal(r.status, 0, `L3: ${r.err}`);
    assert.match(r.err, /not typed again: u-/);
    up(T, pid);
    assert.equal(keys().slice(from).includes('unsigned words'), false, 'L3: not typed');
  });

  await t.test('L4: a restart waits for the one before it; two at once, no window: the owed turn is typed once', async () => {
    // a turn under a minute old may still be on its way from its Send, and is refused for
    const said = lines().find((l) => l.type === 'turn' && l.text === 'unsigned words');
    assert.ok(until(() => Date.now() - Date.parse(said.at) > 61000, 70000), 'over a minute old');
    closed();
    const from = keys().length;
    // the restart before it, at work on this session
    const lock = path.join(F.old, 'docs/devteam/run', `restart-${name}.lock`);
    fs.mkdirSync(lock);
    let done = false;
    const both = [restarting(), restarting()];
    for (const p of both) p.then(() => { done = true; });
    for (const end = Date.now() + 12000; Date.now() < end && !done && !heldFor(T).length && !windowOf(T);) await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual([done, heldFor(T).length, windowOf(T)], [false, 0, null], 'L4: it waits, and has held and started nothing');
    fs.rmdirSync(lock);
    const rs = await Promise.all(both);
    assert.ok(rs.some((r) => r.status === 0), `L4: ${rs.map((r) => r.err).join(' / ')}`);
    assert.ok(until(() => keys().slice(from).includes('unsigned words') && heldFor(T).length === 0, 60000), 'typed');
    assert.equal(until(() => keys().slice(from).split('unsigned words').length > 2, 15000), false, 'L4: once');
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

  await t.test('L9: a turn a flusher has claimed is not held again; a resolved thread\'s line is not kept', () => {
    setSettings((j) => { j.owner_sessions = false; });
    const gone = ok(['thread', 'new', '--title', 'Over', '--', 'done soon']).split('\n')[0];
    ok(['thread', 'resolve', gone, '--outcome', 'done']);
    setSettings((j) => { j.owner_sessions = true; });
    const lib = (f) => JSON.stringify(path.join(F.old, 'docs/devteam/scripts/lib', f));
    const src = `import fs from 'node:fs';
      const { init } = await import(${lib('state.mjs')});
      const { heldDir, holdLine, sessionLineKept } = await import(${lib('panes.mjs')});
      await init();
      const key = 'nowhere:session-t-20261229-000000008-owner';
      const line = '[devteam thread ${T} turn u-20261229-000000003-owner from owner] words';
      const hold = () => holdLine(key, 'gone', line, null, { session_busy: true });
      hold();
      const claim = heldDir(key) + '.claim-' + process.pid + '-' + Date.now();
      fs.renameSync(heldDir(key), claim);
      console.log(JSON.stringify([hold().startsWith(claim), fs.existsSync(heldDir(key)), sessionLineKept('nowhere:session-${T}'), sessionLineKept('nowhere:session-${gone}')]));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { cwd: F.old, env: F.env(sup), encoding: 'utf8', timeout: 60000 });
    assert.equal(r.stdout.trim(), '[true,false,true,false]', `L9: ${r.stderr}`);
  });
});

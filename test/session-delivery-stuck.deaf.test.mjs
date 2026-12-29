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
  const { T, name, sent, drawn, status, ok, run, sup, slept, windowOf, heldFor, current, F, noTmux, restarting, tmux, ctl, fifo, up, show, lines, heldDir } = stuckSession(t, 'stuck-deaf');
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

  await t.test('R3: refused while it is at work, nothing changed', () => {
    drawn([...box(line).slice(0, -1), '  esc to interrupt'], true);
    const before = now();
    const r = restart();
    assert.notEqual(r.status, 0, 'R3: refused');
    assert.match(r.err, /is at work/);
    same(before);
  });

  await t.test('R4: refused while its box holds words the kit didn\'t type, nothing changed; status says whose', () => {
    drawn(box('a note to self'), true);
    assert.match(status(), /NOT RECEIVING: someone's words are in its input box/);
    const before = now();
    const r = restart();
    assert.notEqual(r.status, 0, 'R4: refused');
    assert.match(r.err, /words the kit didn't type.*--drop-draft/s);
    same(before);
  });

  await t.test('R8: refused, nothing changed, when tmux doesn\'t answer or the window can\'t be closed', () => {
    drawn(box(line), true);
    const before = now();
    for (const [command, says] of [['list-windows', /tmux didn't answer/], ['kill-window', /could not be closed/]]) {
      const r = run(['session', 'restart', '--thread', T], noTmux(command));
      assert.notEqual(r.status, 0, `R8: refused with no ${command}: ${r.out}`);
      assert.match(r.err, says);
      same(before);
    }
  });

  await t.test('R9: at work by the time it has the pane: refused, nothing changed', async () => {
    drawn(box(line), true);
    const before = now();
    const pane = tmux(['display-message', '-p', '-t', windowOf(T), '#{pane_id}']).stdout.trim();
    const lock = path.join(F.old, 'docs/devteam/run', `type-lock-${pane}`);
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'test' }));
    const going = restarting();
    const mine = path.join(F.old, 'docs/devteam/run', `restart-${name}.lock`);
    for (let i = 0; i < 300 && !fs.existsSync(mine); i++) await new Promise((r) => setTimeout(r, 100));
    await new Promise((r) => setTimeout(r, 2500));
    drawn([...box(line).slice(0, -1), '  esc to interrupt']);
    fs.unlinkSync(lock);
    const r = await going;
    assert.notEqual(r.status, 0, `R9: refused: ${r.out}`);
    assert.match(r.err, /is at work/);
    same(before);
  });

  await t.test('R11: refused, nothing changed, while it runs something of its own, quiet on screen', () => {
    drawn(['✻ Waiting for 1 background agent to finish', ...box(line)], true);
    const before = now();
    const r = restart();
    assert.notEqual(r.status, 0, `R11: refused: ${r.out}`);
    assert.match(r.err, /running something of its own/);
    same(before);
  });

  await t.test('R12: refused, nothing changed, while the fleet is parked', () => {
    drawn(box(line), true);
    ok(['fleet', 'park', '--move', '--reason', 'moving', '--owner']);
    const before = now();
    const r = restart();
    assert.notEqual(r.status, 0, `R12: refused: ${r.out}`);
    assert.match(r.err, /no session may start now/);
    same(before);
    ok(['fleet', 'unpark', '--owner']);
  });

  await t.test('R16: a turn another process held as this one looked, its window then not closed: that copy stays', () => {
    drawn(box(line), true);
    const said = lines().find((l) => l.type === 'turn' && l.text === 'second words');
    assert.ok(until(() => Date.now() - Date.parse(said.at) > 61000, 70000), 'over a minute old');
    // a claim of this test's, so the session's watcher, which moves the folder to claim it, leaves it where it is
    const claim = `${heldDir}.claim-${process.pid}-${Date.now()}`;
    fs.mkdirSync(claim);
    assert.ok(until(() => fs.existsSync(heldDir) && fs.readdirSync(heldDir).filter((n) => n.endsWith('.json')).length === 1, 20000), 'second words are held');
    const before = now();
    // the held lines, unseen until holdLine looks: what a hold between the two reads leaves
    const hide = path.join(F.base, 'hide.mjs');
    fs.writeFileSync(hide, `import fs from 'node:fs'; const read = fs.readdirSync; fs.readdirSync = (d, ...a) => { if (d === ${JSON.stringify(heldDir)} && !/ holdLine /.test(new Error().stack)) return []; return read(d, ...a); };`);
    const r = run(['session', 'restart', '--thread', T], { ...noTmux('kill-window'), NODE_OPTIONS: `--import ${hide}` });
    assert.notEqual(r.status, 0, `R16: refused: ${r.out}`);
    assert.match(r.err, /could not be closed/);
    same(before);
    fs.rmdirSync(claim);
  });

  await t.test('R15: refused, nothing changed, while it is starting', () => {
    tmux(['kill-window', '-t', windowOf(T)]);
    assert.ok(until(() => !windowOf(T)), 'no window');
    const pid = current().pid;
    show(box());
    fs.writeFileSync(path.join(ctl, 'hold'), '');
    ok(['session', 'start', '--thread', T], sup);
    const before = now();
    const r = restart();
    assert.notEqual(r.status, 0, `R15: refused: ${r.out}`);
    assert.match(r.err, /is starting/);
    same(before);
    fs.rmSync(path.join(ctl, 'hold'));
    const fd = fs.openSync(fifo, 'r+');
    fs.writeSync(fd, '\n');
    up(T, pid);
    fs.closeSync(fd);
  });

  await t.test('R10: a turn just logged and not yet typed or held is left to its own Send', () => {
    drawn(box(sent().text), true);
    const at = new Date();
    const dir = path.join(F.old, 'docs/devteam/run/log');
    // in the owner's own log file, whose name says who wrote its lines
    const [file, said] = fs.readdirSync(dir).map((n) => [path.join(dir, n), cliRead(fs.readFileSync, fs, path.join(dir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.type === 'turn' && l.text === 'second words')]).find(([, l]) => l);
    const id = `u-${at.toISOString().replace(/[-:.Z]/g, '').replace('T', '-')}-owner`;
    fs.appendFileSync(file, `${JSON.stringify({ ...said, id, text: 'on its way', at: at.toISOString() })}\n`);
    const before = now();
    const r = restart();
    assert.notEqual(r.status, 0, `R10: refused: ${r.out}`);
    assert.match(r.err, new RegExp(`${id} came in just now`));
    same(before);
  });
});

test('kit-2285: supervisor.md names session restart where it lists how to unstick sessions', () => {
  const doc = cliRead(fs.readFileSync, fs, new URL('../docs/devteam/process/supervisor.md', import.meta.url), 'utf8');
  const step = doc.split('\n').find((l) => l.startsWith('9. Unstick every session'));
  assert.match(step, /`delivery-unsent`[^]*NOT RECEIVING[^]*`session restart --thread <t-id>/);
});

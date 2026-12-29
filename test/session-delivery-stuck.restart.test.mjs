// kit-2285: session restart gives a deaf thread session a fresh window and types there every turn it never
// took or never answered, once each and in order, however old. What it refuses is in
// session-delivery-stuck.deaf.test.mjs, the lost Enter's rescue in session-delivery-stuck.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux } from './lib/kit.mjs';
import { linux, until } from './fixtures/sleep-races/harness.mjs';
import { bare, box, stuckSession } from './fixtures/sleep-races/stuck.mjs';
import { cliRead } from './lib/cli-source.mjs';

const only = { skip: !hasTmux || !linux ? 'needs tmux and /proc' : false, timeout: 280000 };

test('kit-2285: session restart starts the thread\'s session in a fresh window and types what it never took', only, async (t) => {
  const { F, T, key, sent, drawn, ok, run, sup, keys, launches, heldFor, current, up, show, sayWith, sentFile, ctl, lines, status } = stuckSession(t, 'stuck-restart');
  const first = / turn (u-\S+) /.exec(sent().text)[1];
  const line = sent().text;
  const restart = (...a) => run(['session', 'restart', '--thread', T, ...a], sup);

  await t.test('R5: a fresh window, and every turn typed there once, in the order they were written, one held over a day', () => {
    drawn(box(line), true);
    assert.match(ok(['thread', 'say', T, 'second words']), /held for this thread's agent/);
    // the second turn held 25 hours ago, past the day a held line is kept
    // (the turn's watcher takes the folder for a moment at each look, so the rename is tried until it holds)
    const dir = path.join(F.old, 'docs/devteam/run/held', encodeURIComponent(key));
    const old = String(Date.now() - 25 * 3600000).padStart(15, '0');
    assert.ok(until(() => { try { const [n] = fs.readdirSync(dir).filter((x) => x.endsWith('.json')); if (n && !n.startsWith(old)) fs.renameSync(path.join(dir, n), path.join(dir, `${old}${n.slice(15)}`)); return fs.readdirSync(dir).some((x) => x.startsWith(old)); } catch { return false; } }), 'the held turn aged');
    assert.match(ok(['thread', 'say', T, 'later words']), /held for this thread's agent/);
    const [pid, from, starts] = [current().pid, keys().length, launches(T)];
    const r = restart('--reason', 'deaf since yesterday');
    assert.equal(r.status, 0, `R5: ${r.err}`);
    show(box());
    assert.match(r.out, /3 lines to type there/);
    assert.ok(lines().some((l) => l.type === 'act' && String(l.what).includes(`session-${T}: restarted, deaf since yesterday; 3 lines to type again`)), 'R5: its act is logged');
    up(T, pid);
    assert.equal(launches(T), starts + 1, 'started once');
    assert.match(cliRead(fs.readFileSync, fs, path.join(ctl, 'args.txt'), 'utf8').trim().split('\n').pop(), /"--continue"/, 'R5: on the same conversation');
    const typed = () => keys().slice(from);
    assert.ok(until(() => typed().includes('later words') && typed().includes(first), 60000), `all typed: ${typed()}`);
    assert.equal(typed().split(` turn ${first} `).length, 2, 'the stuck turn once');
    assert.equal(typed().split('second words').length, 2, 'the held turn once');
    const order = ['second words', ` turn ${first} `, 'later words'].map((w) => typed().indexOf(w));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), `R5: in the order of their own times: ${order}`);
    assert.equal(heldFor(T).length, 0, 'nothing left held');
  });

  await t.test('R6: a turn it took and never answered is typed again with its file; one it answered is not', () => {
    drawn(box(), true);
    ok(['thread', 'reply', T, 'done'], { DEVTEAM_ROLE: 'supervisor' });
    const file = sayWith('third words', 'report.pdf');
    assert.ok(until(() => keys().includes(file) && heldFor(T).length === 0, 60000), 'third typed');
    drawn(box(), true);
    const [pid, from] = [current().pid, keys().length];
    const r = restart();
    assert.equal(r.status, 0, `R6: ${r.err}`);
    up(T, pid);
    const typed = () => keys().slice(from);
    assert.ok(until(() => typed().includes('third words'), 60000), `typed again: ${typed()}`);
    assert.ok(until(() => typed().includes(file), 10000), `R6: its file with it: ${typed()}`);
    assert.ok(!typed().includes('second words') && !typed().includes('first words'), `only the owed one: ${typed()}`);
  });

  await t.test('R13: a supervisor\'s message stuck in its box is typed in the fresh window', () => {
    const ruling = '[devteam info m-20261229-000000001-supervisor from supervisor] a ruling it never took';
    fs.writeFileSync(sentFile, JSON.stringify({ text: ruling, at: new Date(Date.now() - 400000).toISOString() }));
    drawn(box(ruling), true);
    const [pid, from] = [current().pid, keys().length];
    const r = restart();
    assert.equal(r.status, 0, `R13: ${r.err}`);
    show(box());
    up(T, pid);
    assert.ok(until(() => keys().slice(from).includes('a ruling it never took'), 60000), `R13: typed again: ${keys().slice(from)}`);
  });

  await t.test('R18: --drop-draft drops the words after a message, and types the message again', () => {
    const ruling = '[devteam info m-20261229-000000003-supervisor from supervisor] a ruling with words after it';
    fs.writeFileSync(sentFile, JSON.stringify({ text: ruling, at: new Date(Date.now() - 400000).toISOString() }));
    drawn(box(`${ruling} and someone's own`), true);
    assert.notEqual(restart().status, 0, 'R18: refused without the flag');
    const [pid, from] = [current().pid, keys().length];
    const r = restart('--drop-draft');
    assert.equal(r.status, 0, `R18: ${r.err}`);
    show(box());
    up(T, pid);
    assert.ok(until(() => keys().slice(from).includes('a ruling with words after it'), 60000), `R18: typed again: ${keys().slice(from)}`);
    assert.ok(!keys().slice(from).includes("someone's own"), 'R18: without their words');
  });

  await t.test('R14: --drop-draft on a screen with no box the kit can read names the last line it typed there', () => {
    ok(['thread', 'reply', T, 'done again'], { DEVTEAM_ROLE: 'supervisor' });
    fs.writeFileSync(sentFile, JSON.stringify({ text: line, at: new Date(Date.now() - 400000).toISOString() }));
    drawn(bare(['● Some notes', 'one', 'two', 'three']), true);
    const pid = current().pid;
    assert.match(status(), /NOT RECEIVING: its terminal shows no input box the kit can read/, 'R14: not live');
    assert.notEqual(restart().status, 0, 'refused without the flag');
    const r = restart('--drop-draft');
    assert.equal(r.status, 0, `R14: ${r.err}`);
    assert.match(r.err, new RegExp(`turn ${first}, the last line the kit typed there`), 'R14: named');
    show(box());
    up(T, pid);
  });

  await t.test('R19: a resolved thread\'s session is not restarted', () => {
    ok(['thread', 'resolve', T, '--outcome', 'settled']);
    const r = restart();
    assert.notEqual(r.status, 0, 'R19: refused');
    assert.match(r.err, /is resolved/, 'R19: why');
  });
});

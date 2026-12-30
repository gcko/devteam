// kit-2285: a line held for a thread's session starts it when its agent is gone; a start that fails, or an
// agent that ends as it starts, is said once in the thread and again after the owner writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux } from './lib/kit.mjs';
import { linux, until } from './fixtures/sleep-races/harness.mjs';
import { box, stuckSession } from './fixtures/sleep-races/stuck.mjs';

const only = { skip: !hasTmux || !linux ? 'needs tmux and /proc' : false, timeout: 280000 };

test('kit-2285: a held line starts its session once, and a start that fails is said once', only, async (t) => {
  const { F, T, name, ok, sup, keys, heldFor, heldDir, holdOld, current, up, show, tick, tmux, windowOf, lines, launches, ctl } = stuckSession(t, 'stuck-start');
  const closed = () => { tmux(['kill-window', '-t', windowOf(T)]); assert.ok(until(() => !windowOf(T)), 'no window'); };

  await t.test('L6: a message held for a session whose agent is gone, its window still there, starts it', () => {
    show(box());
    const [pid, from] = [current().pid, keys().length];
    process.kill(pid);
    assert.ok(until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }), 'its agent gone');
    assert.ok(windowOf(T), 'its window still there');
    holdOld('for the one that left');
    assert.ok(until(() => { tick(); return current().pid !== pid; }, 30000), 'L6: started again');
    up(T, pid);
    assert.ok(until(() => { tick(); return keys().slice(from).includes('for the one that left'); }, 60000), 'L6: typed');
  });

  await t.test('L7: a start that fails each time is said once in the thread, and the line stays held', () => {
    closed();
    const wt = path.join(F.old, '.worktrees', name);
    fs.renameSync(wt, `${wt}-moved`);
    fs.writeFileSync(wt, 'a file where its worktree goes');
    holdOld('for later');
    for (let i = 0; i < 3; i++) tick();
    const said = () => lines().filter((l) => l.type === 'turn' && l.thread === T && /couldn't start for your waiting message/.test(l.text ?? '')).length;
    assert.equal(said(), 1, 'L7: said once');
    assert.equal(heldFor(T).length, 1, 'still held');
    // the owner writes while no session may start, so their Send only waits; the start that fails after is said, once
    ok(['fleet', 'park', '--move', '--reason', 'moving', '--owner']);
    ok(['thread', 'say', T, 'still there?']);
    ok(['fleet', 'unpark', '--owner']);
    const after = said();
    for (let i = 0; i < 3; i++) tick();
    assert.equal(said(), after + 1, 'L7: said again once the owner wrote');
    // and when they write as a start is running: that Send writes no notice at all
    const starting = path.join(F.old, 'docs/devteam/run/session-start', `${name}.json`);
    fs.writeFileSync(starting, '{}');
    ok(['thread', 'say', T, 'anyone?']);
    fs.unlinkSync(starting);
    for (let i = 0; i < 3; i++) tick();
    assert.equal(said(), after + 2, 'L7: said again to an owner who wrote as it was starting');
    fs.unlinkSync(wt);
    fs.renameSync(`${wt}-moved`, wt);
    const pid = current().pid;
    assert.ok(until(() => { tick(); return current().pid !== pid; }, 30000), 'started once it can be');
    up(T, pid);
  });

  await t.test('L8: an agent that ends as it starts is started once for a held line, said once, and again when the owner writes', () => {
    const could = () => lines().filter((l) => l.type === 'turn' && l.thread === T && /couldn't start for your waiting message/.test(l.text ?? '')).length;
    fs.writeFileSync(path.join(ctl, 'crash'), '');
    const pid = current().pid;
    process.kill(pid);
    assert.ok(until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }), 'its agent gone');
    holdOld('for one that quits');
    const [starts, said] = [launches(T), could()];
    // in a flusher's claim it is still a line held for it: started for, not said to have ended unread
    const claim = `${heldDir}.claim-${process.pid}-${Date.now()}`;
    until(() => false, 1500); // its exit marked
    const moved = (a, b) => assert.ok(until(() => { try { fs.renameSync(a, b); return true; } catch { return false; } }), `${b} in place`);
    moved(heldDir, claim);
    tick();
    assert.deepEqual([launches(T) - starts, could() - said], [1, 0], 'L8: started for a claimed line');
    moved(claim, heldDir);
    assert.ok(until(() => { tick(); return could() > said; }, 40000), 'L8: said in the thread');
    for (let i = 0; i < 3; i++) tick();
    assert.deepEqual([launches(T) - starts, could() - said], [1, 1], 'L8: one start, one notice');
    // one held since is started for, the old one beside it
    holdOld('one more for it');
    assert.ok(until(() => { tick(); return launches(T) - starts === 2; }, 20000), 'L8: started for the new line');
    assert.ok(until(() => { tick(); return could() > said + 1; }, 40000), 'L8: and said');
    ok(['thread', 'say', T, 'are you there']);
    assert.ok(until(() => { tick(); return could() > said + 2; }, 40000), 'L8: said again once the owner wrote');
    assert.ok(launches(T) - starts <= 4, `L8: a start for each line, no more: ${launches(T) - starts}`);
    // up again, its lines taken: nothing is left watching them as the test ends
    fs.rmSync(path.join(ctl, 'crash'));
    ok(['session', 'start', '--thread', T], sup);
    up(T, pid);
  });
});

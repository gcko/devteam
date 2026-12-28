// The guard of log-engine@1 (lib/engine/guard.mjs), its own code run a step at a time: made-up processes and a
// made-up clock over real hold files, so a test decides who runs when. Never two inside, and never stuck past
// the stated limit (test/contracts/log-engine.md §2). The guard with real processes is log-guard.test.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GUARD_LIMITS, freeHold, guardMachine, holderGone, processSeen, stillHeld, takingHold, whoHolds } from '../docs/devteam/scripts/lib/engine/guard.mjs';
import { LIMITS, gone, shapeErrors } from './lib/log-engine-fake.mjs';

// A folder of holds, a clock and the processes there are. An actor takes a hold a step at a time.
function world(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-guard-'));
  const w = { dir, up: 1000, wall: Date.parse('2026-12-01T13:00:00.000Z'), boot: 'boot-1', processes: new Map(), actors: [], most: 0 };
  w.io = ({ pid, ns = 'main', start = `start-${pid}`, boot = null }) => ({
    me: () => ({ pid, start, boot: boot ?? w.boot, ns }), up: () => w.up, now: () => w.wall,
    processOf: (p) => { const x = w.processes.get(p); return x && x.ns === ns ? { state: x.state, start: x.start } : null; }, wait: () => assert.fail('a stepped guard never sleeps'),
  });
  w.actor = (pid, { ns = 'main', start = `start-${pid}`, boot = null, ...opts } = {}) => {
    w.processes.set(pid, { state: 'R', start, ns });
    const io = w.io({ pid, ns, start, boot }), steps = takingHold(dir, opts, io);
    const a = { pid, io, at: null, hold: null, done: false, inside: false };
    a.step = () => {
      const r = steps.next();
      if (!r.done) return (a.at = r.value);
      a.done = true; a.hold = r.value; a.inside = !!r.value;
      w.most = Math.max(w.most, w.actors.filter((x) => x.inside).length);
      return (a.at = r.value ? 'held' : 'gave-up');
    };
    a.runTo = (at) => { for (let i = 0; i < 1000 && !a.done; i++) if (a.step() === at) return a; assert.equal(a.at, at, `actor ${pid}`); return a; };
    a.free = () => { a.inside = false; freeHold(a.hold); return a; };
    a.kill = (collected = true) => { a.done = true; a.inside = false; if (collected) w.processes.delete(pid); else w.processes.get(pid).state = 'Z'; return a; };
    w.actors.push(a);
    return a;
  };
  w.names = () => fs.readdirSync(dir).sort();
  try { return fn(w); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('two breakers of one dead hold: one is ever inside, in every order of their steps, and both get in', () => {
  // four steps each (looked, written, linked, held): the 70 ways to run them between one another
  const orders = Array.from({ length: 256 }, (_, i) => i).filter((o) => o.toString(2).replaceAll('0', '').length === 4);
  assert.equal(orders.length, 70);
  for (const order of orders) world((w) => {
    w.actor(1).runTo('held').kill();
    const two = [w.actor(2), w.actor(3)];
    for (let i = 0; i < 8; i++) { const a = two[(order >> i) & 1]; if (a.inside) a.free(); else if (!a.done) a.step(); }
    for (let i = 0; i < 100 && two.some((a) => !a.done || a.inside); i++) for (const a of two) if (a.inside) a.free(); else if (!a.done) a.step();
    assert.ok(two.every((a) => a.hold), `order ${order}: both got in`);
    assert.equal(w.most, 1, `order ${order}: one at a time`);
  });
});

test('a breaker paused while others take 130 holds and clear the old ones takes no number twice', () => world((w) => {
  w.actor(1).runTo('held').kill();
  const slow = w.actor(2).runTo('looked');
  for (let i = 0; i < 130; i++) w.actor(10 + i).runTo('held').free();
  assert.ok(!fs.existsSync(path.join(w.dir, '2')), 'the number it is about to take was cleared');
  const now = w.actor(500).runTo('held');
  assert.equal(slow.step(), 'written');
  assert.equal(slow.step(), 'linked');
  assert.equal(slow.step(), 'looked', 'it saw a higher number, and started over');
  assert.equal(slow.step(), 'wait');
  assert.ok(!fs.existsSync(path.join(w.dir, '2')), 'and took its own away');
  now.free();
  assert.equal(slow.runTo('held').hold.n, now.hold.n + 1);
  assert.equal(w.most, 1);
  assert.ok(w.names().length < 220, `${w.names().length} files left`);
  const kept = slow.hold.n - GUARD_LIMITS.keepHolds + 1;
  assert.deepEqual([kept - 1, kept].map((n) => w.names().includes(String(n))), [false, true], 'the last hundred numbers stay');
}));

test('a taker paused with its hold written and not linked, while a clean-up takes that away, starts over', () => world((w) => {
  const slow = w.actor(2, { keepWaiting: true }).runTo('written');
  assert.equal(w.names().filter((f) => f.includes('.tmp-')).length, 1);
  for (let i = 0; i < 130; i++) w.actor(10 + i).runTo('held').free();
  assert.deepEqual(w.names().filter((f) => f.includes('.tmp-')), [], 'cleared');
  assert.equal(slow.step(), 'looked');
  assert.equal(slow.runTo('held').hold.n, 131);
  assert.equal(w.most, 1);
}));

test('a boot that can\'t be read is never taken for another boot: a live holder keeps its hold, seen or not', () => {
  for (const [holder, waiter] of [['unknown', null], [null, 'unknown'], ['unknown', 'unknown']]) {
    world((w) => {
      w.actor(1, { boot: holder }).runTo('held');
      w.up += 86400;
      assert.equal(w.actor(2, { boot: waiter }).runTo('wait').at, 'wait', 'it can be seen, and lives');
    });
    world((w) => {
      w.actor(1, { boot: holder }).runTo('held').kill();
      assert.equal(w.actor(2, { boot: waiter }).runTo('held').hold.n, 2, 'its process is gone');
    });
    world((w) => {
      w.actor(1, { boot: holder, ns: 'elsewhere' }).runTo('held');
      w.up += GUARD_LIMITS.unseen - 1;
      const a = w.actor(2, { boot: waiter }).runTo('wait');
      w.up += 1;
      assert.equal(a.runTo('held').hold.n, 2, 'one that can\'t be seen goes by its age');
    });
    world((w) => {
      fs.writeFileSync(path.join(w.dir, '7'), '');
      w.actor(1, { boot: holder }).runTo('wait');
      w.up += GUARD_LIMITS.unseen - 1;
      const a = w.actor(2, { boot: waiter }).runTo('wait');
      w.up += 1;
      assert.equal(a.runTo('held').hold.n, 8, 'and so does the note beside a hold that can\'t be read');
    });
  }
});

test('a hold that can\'t be let go says nothing, and goes the next time it is tried', () => world((w) => {
  const a = w.actor(1).runTo('held');
  const block = path.join(w.dir, `${a.hold.n}.free`);
  const link = fs.linkSync;
  fs.linkSync = (from, to) => { if (to === block) throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); return link(from, to); };
  try { a.free(); } finally { fs.linkSync = link; }
  assert.ok(!fs.existsSync(block));
  assert.equal(a.hold.dir, w.dir);
  freeHold(a.hold);
  assert.equal(w.actor(2).runTo('held').hold.n, 2);
}));

// One of fs's functions replaced while fn runs.
const withFs = (name, make, fn) => { const real = fs[name]; fs[name] = make(real); try { return fn(); } finally { fs[name] = real; } };

test('a step that fails once the hold is linked lets it go, and a clean-up that fails is no error', () => {
  world((w) => {
    const a = w.actor(1).runTo('linked');
    withFs('readdirSync', () => () => { throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }); }, () => assert.throws(a.step, { code: 'EMFILE' }));
    assert.equal(w.actor(2).runTo('held').hold.n, 2, 'though the process of the first lives');
  });
  world((w) => {
    fs.mkdirSync(path.join(w.dir, '5.x'));
    for (let i = 0; i < 110; i++) w.actor(10 + i).runTo('held').free();
    assert.ok(w.names().includes('5.x') && !w.names().includes('5'), 'one old file can\'t go, and the others do');
  });
  world((w) => {
    const a = w.actor(1).runTo('written');
    withFs('rmSync', (rm) => (f, ...more) => { if (String(f).includes('.tmp-')) throw Object.assign(new Error('not now'), { code: 'EACCES' }); return rm(f, ...more); }, () => assert.equal(a.step(), 'linked'));
    assert.equal(a.runTo('held').hold.n, 1);
  });
});

test('a hold is on disk before it has its name, and its age runs from when it was made', () => world((w) => {
  const did = [], says = (what) => (real) => (...a) => { did.push(what); return real(...a); };
  const a = withFs('fsyncSync', says('synced'), () => withFs('linkSync', says('linked'), () => { const b = w.actor(1).runTo('written'); w.up += 7; return b.runTo('held'); }));
  assert.deepEqual(did, ['synced', 'linked']);
  assert.equal(a.hold.up, JSON.parse(fs.readFileSync(path.join(w.dir, '1'), 'utf8')).up);
  assert.equal(a.hold.up, w.up - 7);
}));

test('a taker killed between link and check is passed at once', () => world((w) => {
  w.actor(1).runTo('linked').kill();
  assert.equal(w.actor(2).runTo('held').hold.n, 2);
}));

test('a hold that can\'t be read is aged from the first waiter\'s note, and a bad note is past the limit', () => {
  for (const text of ['', '{"v":1,"pid":', '[]', '{"v":1}']) world((w) => {
    fs.writeFileSync(path.join(w.dir, '7'), text);
    const first = w.actor(1).runTo('wait');
    withFs('fsyncSync', () => () => assert.fail('a note that is there is not written again'), () => { for (let i = 0; i < 9; i++) first.step(); });
    const note = fs.readFileSync(path.join(w.dir, '7.seen'), 'utf8');
    assert.deepEqual(shapeErrors('note', JSON.parse(note)), []);
    w.up += GUARD_LIMITS.wait;
    assert.equal(first.runTo('gave-up').hold, null, 'it waits no longer than the limit');
    w.up += GUARD_LIMITS.unseen - GUARD_LIMITS.wait - 1;
    const second = w.actor(2).runTo('wait');
    assert.equal(fs.readFileSync(path.join(w.dir, '7.seen'), 'utf8'), note, 'the note is never rewritten');
    w.up += 1;
    assert.equal(second.runTo('held').hold.n, 8, 'gone 60 s after it was first seen');
  });
  for (const note of ['', 'x', '{"v":1,"boot":"boot-0","up":1000}', '{"v":1,"boot":"boot-1","up":5000}']) world((w) => {
    fs.writeFileSync(path.join(w.dir, '7'), '');
    fs.writeFileSync(path.join(w.dir, '7.seen'), note);
    assert.equal(w.actor(1).runTo('held').hold.n, 8, JSON.stringify(note));
  });
});

test('an exited holder not yet collected, a reused pid and another boot are gone at once', () => {
  world((w) => { w.actor(1).runTo('held').kill(false); assert.equal(w.actor(2).runTo('held').hold.n, 2, 'exited, not collected'); });
  world((w) => { w.actor(1).runTo('held'); w.processes.get(1).start = 'later'; assert.equal(w.actor(2).runTo('held').hold.n, 2, 'a reused pid'); });
  world((w) => { w.actor(1).runTo('held'); w.boot = 'boot-2'; w.up = 5; assert.equal(w.actor(2).runTo('held').hold.n, 2, 'another boot'); });
});

test('a holder that can\'t be seen is gone at its limit by the time since boot, wherever the wall clock is', () => {
  for (const moved of [0, 3600e3, -3600e3]) for (const long of [false, true]) world((w) => {
    const limit = long ? GUARD_LIMITS.unseenLong : GUARD_LIMITS.unseen;
    w.actor(1, { ns: 'elsewhere', long }).runTo('held');
    w.wall += moved;
    w.up += limit - 1;
    const a = w.actor(2).runTo('wait');
    w.up += 1;
    assert.equal(a.runTo('held').hold.n, 2, `${long ? 'long' : 'short'}, the clock moved ${moved}`);
  });
  world((w) => { w.actor(1, { ns: 'elsewhere' }).runTo('held'); w.up -= 10; assert.equal(w.actor(2).runTo('held').hold.n, 2, 'an age below zero is past the limit'); });
});

test('a holder that can be seen is waited for however old its hold is, and the waiter gives up at 20 s, or 180 s behind a long one', () => {
  for (const long of [false, true]) world((w) => {
    const limit = long ? GUARD_LIMITS.waitLong : GUARD_LIMITS.wait;
    w.actor(1, { long }).runTo('held');
    w.up += 86400;
    const a = w.actor(2).runTo('wait');
    w.up += limit - 1;
    assert.equal(a.runTo('wait').at, 'wait');
    w.up += 1;
    assert.equal(a.runTo('gave-up').hold, null);
    assert.deepEqual(w.names(), ['1'], 'and leaves nothing behind');
    const keeps = w.actor(3, { keepWaiting: true }).runTo('wait');
    w.up += 10 * limit;
    assert.equal(keeps.runTo('wait').at, 'wait', 'one that keeps waiting has no limit');
  });
});

test('a holder may write while its number is the highest and its hold is inside half its limit', () => world((w) => {
  const a = w.actor(1, { ns: 'elsewhere' }).runTo('held');
  w.up += GUARD_LIMITS.unseen / 2;
  assert.equal(stillHeld(a.hold, a.io), true);
  w.up += 0.01;
  assert.equal(stillHeld(a.hold, a.io), false, 'past half');
  w.up -= GUARD_LIMITS.unseen;
  assert.equal(stillHeld(a.hold, a.io), false, 'an age below zero says nothing');
  w.up += GUARD_LIMITS.unseen;
  const b = w.actor(2, { ns: 'another', long: true });
  w.up += GUARD_LIMITS.unseen;
  b.runTo('held');
  w.up += GUARD_LIMITS.unseenLong / 2;
  assert.equal(stillHeld(b.hold, b.io), true, 'a long one, to 90 s');
  w.up -= GUARD_LIMITS.unseenLong / 2;
  w.up += GUARD_LIMITS.unseenLong;
  w.actor(3).runTo('held');
  w.up -= GUARD_LIMITS.unseenLong;
  assert.equal(stillHeld(b.hold, b.io), false, 'another number is higher');
}));

test('who is gone and the limits are the contract\'s own, for every kind of hold and viewer', () => {
  for (const [mine, theirs] of [['unseen', 'unseenS'], ['unseenLong', 'unseenLongS'], ['wait', 'waitS'], ['waitLong', 'waitLongS'], ['keepHolds', 'keepHolds'], ['rounds', 'rounds'], ['longRead', 'longReadS'], ['outerWait', 'outerWaitS'], ['outerUnseen', 'outerUnseenS'], ['timingBytes', 'timingBytes'], ['timingFileBytes', 'timingFileBytes']]) assert.equal(GUARD_LIMITS[mine], LIMITS[theirs], mine);
  const me = { pid: 9, start: 's9', boot: 'b', ns: 'n' };
  let tried = 0;
  for (const boot of ['b', 'c']) for (const ns of ['n', 'm']) for (const start of ['s1', null]) for (const long of [false, true]) for (const up of [100, 939.5, 940, 940.5, 820, 1000, 1001])
    for (const p of [null, { state: 'S', start: 's1' }, { state: 'Z', start: 's1' }, { state: 'S', start: 's2' }, { state: null, start: null }]) {
      const hold = { boot, ns, start, long, up, pid: 1 };
      const io = { me: () => me, up: () => 1000, processOf: () => p };
      assert.equal(holderGone(hold, { unseen: long ? GUARD_LIMITS.unseenLong : GUARD_LIMITS.unseen }, io), gone(hold, { me: { ...me, up: 1000 }, processOf: () => p }), JSON.stringify([hold, p]));
      tried++;
    }
  assert.equal(tried, 560);
});

test('this machine: a live process, a reused pid, one exited and not collected, and none', async () => {
  const me = whoHolds();
  assert.deepEqual(shapeErrors('hold', { v: 1, ...me, up: guardMachine.up(), token: '0'.repeat(16), at: new Date().toISOString(), command: 'kit', long: false }), []);
  assert.deepEqual(processSeen(process.pid).start, me.start);
  assert.ok(me.start && me.boot !== 'unknown' && !me.ns.startsWith('unknown'), JSON.stringify(me));
  const hold = { ...me, up: guardMachine.up() - 1e6, long: false };
  const isGone = (h) => holderGone(h, { unseen: GUARD_LIMITS.unseen });
  assert.equal(isGone(hold), false, 'this process, however old its hold');
  assert.equal(isGone({ ...hold, start: `${me.start}0` }), true, 'the pid is another process\'s now');
  // sh starts a child, then becomes a sleep, which never collects it. The child is ended only when sh has let go of
  // its output on the way: a shell that is still one collects a child that has ended
  const parent = spawn('sh', ['-c', 'sleep 60 >/dev/null & echo $!; exec sleep 60 >/dev/null'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const past = new Promise((r) => parent.stdout.once('end', r));
  try {
    const pid = await new Promise((resolve) => parent.stdout.once('data', (d) => resolve(Number(String(d)))));
    await past;
    process.kill(pid, 'SIGKILL');
    for (let i = 0; i < 1200 && processSeen(pid)?.state !== 'Z'; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(processSeen(pid)?.state, 'Z');
    assert.equal(isGone({ ...hold, pid, start: processSeen(pid).start }), true, 'exited, and not collected');
  } finally { const ended = new Promise((r) => parent.once('close', r)); parent.kill('SIGKILL'); await ended; }
  assert.equal(processSeen(parent.pid), null);
  assert.equal(isGone({ ...hold, pid: parent.pid }), true, 'no such process');
});

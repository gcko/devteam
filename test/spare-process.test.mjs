// The dashboard's spare process (kit-2083): one `cli.mjs --spare` that has loaded the kit and waits for a command.
// A1-A6 drive a spare by its own pipe, beside a fresh process given the same command. K1-K13 hold the keeper and
// runOwnerAction to their rules with real processes. D1-D8 are about a real dashboard: most post to one, with a page open and with none.
// Run: node --test --test-concurrency=2 test/spare-process.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { firstId, RATE, TEXTS, YN } from './lib/answer-words-fixture.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { dashboardOnFreePort, kit, threadsFixture } from './lib/kit.mjs';
import { shapeErrors } from './lib/log-engine-fake.mjs';
import { openPresence } from './lib/presence-fake.mjs';

const LABEL = "Alex's laptop";
const GRANT = JSON.stringify({ id: 'g-x', label: LABEL, owner_act: false });
const PERSON = JSON.stringify({ id: 'p-alex', name: 'Alex' });
const MARK = 'g-x;owner-act=0;label=Alex%27s%20laptop';
const entryOf = (F) => path.join(F.old, 'docs/devteam/scripts/cli.mjs');
const linesOf = (F) => fs.readdirSync(F.logDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(F.logDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).sort((a, b) => a.at.localeCompare(b.at));
const savesOf = (F) => { try { return cliRead(fs.readFileSync, fs, path.join(F.logDir, '..', 'cache/saves.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
// what two runs of one command may differ in: the ids and times they make
const plain = (v) => JSON.parse(JSON.stringify(v).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<at>').replace(/\b(\w{1,2})-\d{8}-\d{9}-/g, '$1-<id>-').replace(/\bc-[0-9a-f]{16,32}\b/g, 'c-<id>').replace(/"client_hash":"[0-9a-f]+"/g, '"client_hash":"<h>"'));

// a child's four answers, once it has gone: { code, out, err, reply, word }
const ended = (c) => new Promise((resolve) => {
  const r = { out: '', err: '', reply: '', word: '' };
  for (const [s, k] of [[c.stdout, 'out'], [c.stderr, 'err'], [c.stdio[3], 'reply'], [c.stdio[4], 'word']]) { s.setEncoding('utf8'); s.on('data', (b) => { r[k] += b; }); s.on('error', () => {}); }
  c.stdin.on('error', () => {});
  c.on('close', (code, signal) => resolve({ code: code ?? signal, ...r }));
});
// waits for f, and says what never came: 20 s, far past what any of it takes on a loaded machine
async function until(f, what) {
  for (const end = Date.now() + 20000; ;) {
    if (await f()) return;
    if (Date.now() > end) assert.fail(`never came: ${what}`);
    await new Promise((w) => setTimeout(w, 25));
  }
}
const PIPES = ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'];
const live = new Set();
after(() => { for (const c of live) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); });
// its own environment holds nothing of the command's, and a role that would refuse the owner's: only what it is handed may count
const spareOf = (F, extra = {}) => { const c = spawn(process.execPath, [entryOf(F), '--spare'], { cwd: F.old, env: { PATH: process.env.PATH, HOME: F.env({}).HOME, DEVTEAM_ROLE: 'worker', DEVTEAM_START_FD: '4', ...extra }, stdio: PIPES }); live.add(c); return c; };
const envFor = (F) => ({ ...F.env({}), DEVTEAM_CHANNEL: 'dashboard', DEVTEAM_REPLY_FD: '3' });
function fresh(F, args, input = null, who = {}) {
  const c = spawn(process.execPath, [entryOf(F), ...args], { cwd: F.old, env: { ...envFor(F), DEVTEAM_START_FD: '4', ...who }, stdio: PIPES });
  live.add(c);
  c.stdin.end(input ?? undefined);
  return ended(c);
}
// a spare handed msg as it is
function handed(F, msg, input = null, own = {}) {
  const c = spareOf(F, own);
  const r = ended(c);
  c.stdio[4].write(`${JSON.stringify(msg)}\n`);
  c.stdin.end(input ?? undefined);
  return r;
}

test('A1: a spare gives the output, errors, reply and exit code a fresh process gives', { timeout: 120000 }, async (t) => {
  const F = threadsFixture('spare-same');
  t.after(() => F.done());
  const T = firstId(F.owner(['thread', 'new', 'Opened first']));
  for (const [what, args, input] of [
    ['a read', ['thread', 'show', T], null],
    ['an unknown command', ['no-such-command'], null],
    ['a refusal', ['answer', 'q-20260101-000000000-supervisor', 'Yes'], null],
    ['words on stdin, refused', ['answer', 'q-20260101-000000000-supervisor', '--words-stdin'], 'Yes, go ahead'],
    ['a save', ['thread', 'say', T, '--', 'Words with "quotes",\nlines and é'], null],
  ]) {
    const before = linesOf(F).length;
    const f = await fresh(F, args, input);
    const mid = linesOf(F).length;
    const s = await handed(F, { args, env: envFor(F), person: null, grant: null }, input);
    const all = linesOf(F);
    assert.deepEqual(plain(s), plain(f), what);
    assert.deepEqual(plain(all.slice(mid)), plain(all.slice(before, mid)), `${what}: the lines it wrote`);
    assert.equal(s.word, 'run\n', `${what}: it said its command began`);
  }
  assert.ok(linesOf(F).filter((l) => l.type === 'turn' && l.text?.startsWith('Words with')).length === 2, 'the save wrote a line each time');
});

test('A6: a command over many reads of the pipe reaches a spare whole', { timeout: 60000 }, async (t) => {
  const F = threadsFixture('spare-long');
  t.after(() => F.done());
  const long = `xx${'\u00e9\u20ac\u{1f600}'.repeat(12000)}`; // 108 KB; the two letters put a character across the first 64 KB
  const [a, b] = await Promise.all([fresh(F, [long]), handed(F, { args: [long], env: envFor(F), person: null, grant: null })]);
  // the first line alone: the help after it is more than a pipe holds, and either process may exit before it is all read
  for (const [what, r] of [['a start', a], ['a spare', b]]) {
    assert.deepEqual([r.code, r.word], [1, 'run\n'], what);
    assert.ok(r.err.split('\n')[0].includes(`unknown command "${long}"`), `${what} says back other words: ${r.err.slice(0, 200)}`);
  }
});

test('A2: a spare runs one command and exits, whatever else is on its pipe', { timeout: 60000 }, async (t) => {
  const F = threadsFixture('spare-one');
  t.after(() => F.done());
  const T = firstId(F.owner(['thread', 'new', 'Opened first']));
  const c = spareOf(F);
  const r = ended(c);
  const say = (w) => `${JSON.stringify({ args: ['thread', 'say', T, '--', w], env: envFor(F), person: null, grant: null })}\n`;
  c.stdio[4].write(say('The first'));
  await until(() => linesOf(F).some((l) => l.text === 'The first'), 'the first command');
  try { c.stdio[4].write(say('The second')); } catch {}
  c.stdin.end();
  assert.equal((await r).code, 0);
  assert.deepEqual(linesOf(F).filter((l) => l.type === 'turn').map((l) => l.text), ['Opened first', 'The first']);
});

test("A3: a computer's sign-in is held to the same limits through a spare", { timeout: 120000 }, async (t) => {
  const F = threadsFixture('spare-grant');
  t.after(() => F.done());
  const T = firstId(F.owner(['thread', 'new', 'Opened first']));
  const both = async (args) => [await fresh(F, args, null, { DEVTEAM_GRANT: GRANT, DEVTEAM_PERSON: PERSON }), await handed(F, { args, env: envFor(F), person: PERSON, grant: GRANT })];
  const said = await both(['thread', 'say', T, '--', 'From the laptop']);
  assert.deepEqual(plain(said[1]), plain(said[0]));
  const turns = linesOf(F).filter((l) => l.text === 'From the laptop');
  assert.equal(turns.length, 2);
  for (const l of turns) assert.deepEqual([l.by, l.via, l.via_label, l.owner_act, l.person], ['owner', 'grant:g-x', LABEL, false, { id: 'p-alex', name: 'Alex' }]);
  const n = linesOf(F).length;
  for (const args of [['thread', 'resolve', T], ['observe', '--subject', 'project', '--kind', 'note', '--detail', 'x', '--owner']]) {
    const [f, s] = await both(args);
    assert.equal(f.code, 1);
    assert.match(s.err, /a computer's sign-in only posts to a thread; nothing was done/);
    assert.deepEqual([s.code, s.out, s.err, s.reply], [f.code, f.out, f.err, f.reply]);
  }
  assert.equal(linesOf(F).length, n, 'nothing written');
});

test('A4: a spare not told both who and through what, or told two ways, refuses and writes nothing', { timeout: 120000 }, async (t) => {
  const F = threadsFixture('spare-left-out');
  t.after(() => F.done());
  const T = firstId(F.owner(['thread', 'new', 'Opened first']));
  const n = linesOf(F).length;
  const m = { args: ['thread', 'say', T, '--', 'Whose words?'], env: envFor(F), person: null, grant: null };
  const without = (k) => { const { [k]: _, ...o } = m; return o; };
  for (const [what, msg, re] of [
    ['no person', without('person'), /was not told the person acting; nothing was saved/],
    ['no grant', without('grant'), /was not told the computer acting; nothing was saved/],
    ['a grant in the environment too', { ...m, env: { ...m.env, DEVTEAM_GRANT: GRANT } }, /was not told the computer acting; nothing was saved/],
    ['a person read back otherwise', { ...m, person: JSON.stringify({ name: 'Alex', id: 'p-alex' }) }, /read back another person than it was handed; nothing was saved/],
    ['no command', without('args'), /was handed no command; nothing was saved/],
  ]) {
    const r = await handed(F, msg);
    assert.deepEqual([r.code, r.word, r.reply, r.out], [1, 'refused\n', '', ''], what);
    assert.match(r.err, re, what);
  }
  assert.equal(linesOf(F).length, n, 'nothing written');
});

test("A5: a command takes its save's id out of its environment before it begins, so nothing it starts keeps it", { timeout: 60000 }, async (t) => {
  const F = threadsFixture('spare-save-id');
  t.after(() => F.done());
  // looked at as the command says it begins
  const says = "import fs from 'node:fs';const w=fs.writeSync;fs.writeSync=(...a)=>{if(a[1]==='run\\n')process.stderr.write('left:'+process.env.DEVTEAM_SAVE_ID);return w(...a)}";
  const id = { DEVTEAM_SAVE_ID: 's-0123456789abcdef' };
  const look = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(says)}` };
  for (const [what, r] of [
    ['a fresh process', await fresh(F, ['help'], null, { ...id, ...look })],
    ['a spare', await handed(F, { args: ['help'], env: { ...envFor(F), ...id }, person: null, grant: null }, null, look)],
  ]) {
    assert.equal(r.code, 0, what);
    assert.match(r.err, /left:undefined$/, what);
  }
});

// ---- the keeper and runOwnerAction, in this process, on real spares of this kit ----
const lib = await import(pathToFileURL(path.join(kit, 'scripts/lib/dashboard/data.mjs')).href);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DEVTEAM_|TMUX)/.test(k)));
const socket = () => { const on = []; return { destroyed: false, writableEnded: false, once: (_, f) => on.push(f), close: () => on.forEach((f) => f()) }; };
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
const spares = () => spawnSync('ps', ['-o', 'pid=,args=', '--ppid', String(process.pid)], { encoding: 'utf8' }).stdout.split('\n').filter((l) => / --spare$/.test(l)).map((l) => Number(l.trim().split(' ')[0]));
const linux = process.platform === 'linux';

test('K1: at most one waits, none before a page or after the last one has been closed for the idle time', { skip: linux ? false : 'reads ps as Linux has it', timeout: 60000 }, async () => {
  const k = lib.spareKeeper({ env, cwd: kit, idleMs: 300, print: () => 'a' });
  try {
    k.tick();
    assert.deepEqual(spares(), [], 'no page: none');
    const [a, b] = [socket(), socket()];
    k.page(a); k.page(b); k.tick(); k.tick();
    assert.equal(spares().length, 1, 'two pages: one');
    assert.equal(lib.liveChildren.size, 0, 'and a hand-over never waits for one that waits');
    const [pid] = spares();
    a.close();
    await new Promise((r) => setTimeout(r, 600));
    assert.deepEqual(spares(), [pid], 'a page still open: kept past the idle time');
    b.close();
    const c = socket();
    k.page(c);
    await new Promise((r) => setTimeout(r, 600));
    assert.deepEqual(spares(), [pid], 'a page opened within the idle time keeps it');
    c.close();
    assert.deepEqual(spares(), [pid], 'kept for the idle time');
    await until(() => gone(pid), 'the spare gone');
    k.tick();
    assert.deepEqual(spares(), [], 'and none is started again');
    const refused = Object.assign(socket(), { writableEnded: true });
    k.page(refused); k.tick();
    assert.deepEqual(spares(), [], 'a socket turned away is no page');
    k.page(socket());
    assert.equal(spares().length, 1);
    k.stop(); // a dashboard handing over to a new kit
    k.page(socket()); k.tick();
    await until(() => spares().length === 0, 'none once stopped');
    k.resume(); // the hand-over failed
    assert.equal(spares().length, 1);
    assert.equal(lib.SPARE_IDLE_MS, 5 * 60 * 1000, 'five minutes, but in a test');
  } finally { k.stop(); }
});

test('K2: a changed kit file replaces the spare, and one loaded before the change is never handed a command', { skip: linux ? false : 'reads ps as Linux has it', timeout: 60000 }, async () => {
  let now = 'a';
  const k = lib.spareKeeper({ env, cwd: kit, print: () => now });
  try {
    k.page(socket());
    const [first] = spares();
    now = 'b';
    k.tick();
    await until(() => gone(first), 'the old one gone');
    const [second] = spares();
    assert.ok(second && second !== first, 'a new one');
    now = 'c';
    assert.equal(k.take(), null, 'changed since: not handed over');
    k.tick();
    const c = k.take();
    assert.ok(c, 'the one from the kit as it is now');
    assert.equal(k.take(), null, 'handed over once');
    c.kill('SIGKILL');
  } finally { k.stop(); }
});

test('K5: a kit that no spare can load is tried three times, then again once it changes', { timeout: 60000 }, async () => {
  let now = 'a';
  const said = [];
  const k = lib.spareKeeper({ env: { ...env, NODE_OPTIONS: '--import=data:text/javascript,process.exit(9)' }, cwd: kit, print: () => now, log: (l) => said.push(l) });
  try {
    k.page(socket());
    for (let i = 1; i <= 3; i++) { await until(() => said.length === i, `the end of spare ${i}`); k.tick(); }
    assert.equal(k.take(), null);
    assert.match(said[2], /ended while it waited \(exit 9\); none is kept until the kit changes/);
    now = 'b';
    k.tick();
    await until(() => said.length === 4, 'one more');
  } finally { k.stop(); }
});

test('K13: only spares lost in a row count: one that is handed over starts the count again', { skip: linux ? false : 'reads ps as Linux has it', timeout: 60000 }, async () => {
  const said = [];
  const k = lib.spareKeeper({ env, cwd: kit, print: () => 'a', log: (l) => said.push(l) });
  const lose = async () => { const n = said.length; assert.equal(spares().length, 1, `one waits after ${n} lost`); process.kill(spares()[0], 'SIGKILL'); await until(() => said.length === n + 1, 'its end'); k.tick(); }; // this test's own child
  try {
    k.page(socket());
    await lose(); await lose();
    const c = k.take();
    c.kill('SIGKILL');
    await until(() => spares().length === 0, 'the one handed over gone');
    k.tick();
    await lose(); await lose();
    assert.equal(spares().length, 1, 'four lost, never three in a row');
  } finally { k.stop(); }
});

const act = (args, o) => lib.runOwnerAction(args, { env, cwd: kit, person: null, grant: null, ...o });
test('K3: a spare killed as it is handed the command costs one ordinary start: the action runs once', { timeout: 60000 }, async () => {
  const k = lib.spareKeeper({ env, cwd: kit, print: () => 'a' });
  try {
    k.page(socket());
    const c = k.take();
    c.kill('SIGSTOP'); // it can't read what it is handed
    const times = [];
    const r = act(['help'], { spare: { take: () => c }, timed: (t) => times.push(t) });
    setTimeout(() => c.kill('SIGKILL'), 50);
    const got = await r;
    assert.equal(got.ok, true, got.stderr);
    assert.equal(got.stdout, (await act(['help'])).stdout);
    assert.deepEqual(times.map((t) => t.spare), [false], 'an ordinary start served it, once');
  } finally { k.stop(); }
});

// a stand-in for a spare: it reads what it is handed, then does what body says
const standIn = (body) => { const c = spawn(process.execPath, ['-e', `const fs = require('fs'); fs.readSync(4, Buffer.alloc(65536)); ${body}`], { stdio: PIPES }); live.add(c); return { take: () => c }; };
test('K6: a spare that dies after its command began is a failed action, never run a second time', { timeout: 60000 }, async () => {
  const times = [];
  const r = await act(['help'], { spare: standIn("fs.writeSync(4, 'run\\n'); process.kill(process.pid, 'SIGKILL');"), timed: (t) => times.push(t) });
  assert.deepEqual([r.ok, r.stdout], [false, ''], 'no second start answered it');
  assert.deepEqual(times.map((t) => t.spare), [true]);
});

test('K10: start_ms is when the command says it began; a command a spare runs is one a hand-over waits for', { timeout: 60000 }, async () => {
  const times = [];
  const spare = standIn("setTimeout(() => { fs.writeSync(4, 'run\\n'); setTimeout(() => process.exit(0), 1000); }, 1000);");
  const r = act(['help'], { spare, timed: (t) => times.push(t) });
  assert.ok(lib.liveChildren.has(spare.take()), 'counted while it runs');
  assert.equal((await r).ok, true);
  const [{ start_ms, reply_ms }] = times;
  assert.ok(start_ms >= 990, `start_ms ${start_ms} holds the second before it began`);
  assert.ok(reply_ms - start_ms >= 500, `start_ms ${start_ms} leaves out the second it ran, of reply_ms ${reply_ms}`);
  assert.ok(!lib.liveChildren.has(spare.take()), 'and no longer');
});

test('K11: with no descriptor left, neither a spare nor the start after one ends the server', { skip: linux ? false : 'counts on Linux limits', timeout: 60000 }, () => {
  const body = `
    import fs from 'node:fs';
    import { spawn } from 'node:child_process';
    const lib = await import(process.argv[1]);
    const env = { ...process.env }, page = { destroyed: false, writableEnded: false, once: () => {} };
    const dies = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
    try { for (;;) fs.openSync('/dev/null'); } catch (e) { if (e.code !== 'EMFILE') throw e; }
    const said = [];
    const k = lib.spareKeeper({ env, cwd: '/', print: () => 'a', log: (l) => said.push(l) });
    k.page(page);
    await new Promise((r) => setTimeout(r, 100));
    const times = [], o = { env, cwd: '/', person: null, grant: null, timed: (t) => times.push(t.spare) };
    const after = await lib.runOwnerAction(['help'], { ...o, spare: { take: () => dies } });
    const cold = await lib.runOwnerAction(['help'], { ...o, spare: { take: () => null } });
    k.stop();
    process.stdout.write(JSON.stringify([said[0], after.stderr, cold.stderr, times]));
    process.exit(0);`;
  const r = spawnSync('sh', ['-c', 'ulimit -n 200 && exec "$0" --input-type=module -e "$1" "$2"', process.execPath, body, pathToFileURL(path.join(kit, 'scripts/lib/dashboard/data.mjs')).href], { env, encoding: 'utf8', timeout: 50000 });
  assert.equal(r.status, 0, r.stderr);
  const no = 'devteam: help could not start (EMFILE); nothing was saved';
  assert.deepEqual(JSON.parse(r.stdout), ['the spare process ended while it waited (EMFILE)', no, no, [false, false]], 'said, and no spare is named as serving either');
});

test('K12: half a character is saved through a spare as through a start', { timeout: 60000 }, async (t) => {
  const F = threadsFixture('spare-words');
  t.after(() => F.done());
  const T = firstId(F.owner(['thread', 'new', 'Opened first']));
  const own = await import(pathToFileURL(path.join(F.old, 'docs/devteam/scripts/lib/dashboard/data.mjs')).href); // which starts its own project's kit
  const o = { env: { ...F.env({}), DEVTEAM_CHANNEL: 'dashboard' }, cwd: F.old, person: null, grant: null };
  const k = own.spareKeeper({ env: o.env, cwd: F.old, print: () => 'a' });
  try {
    k.page(socket());
    for (const spare of [null, k]) {
      const by = `by a ${spare ? 'spare' : 'start'}`;
      const times = [];
      const r = await own.runOwnerAction(['thread', 'say', T, '--', 'cut \ud83d here'], { ...o, spare, timed: (x) => times.push(x.spare) });
      assert.equal(r.ok, true, `${by}: ${r.stderr}`);
      assert.deepEqual(times, [!!spare], by);
      assert.equal(linesOf(F).at(-1).text, 'cut \ufffd here', by);
    }
  } finally { k.stop(); }
});

test('K9: a spare that refuses is the answer, and no start follows it', { timeout: 60000 }, async () => {
  const times = [];
  const r = await act(['help'], { spare: standIn("fs.writeSync(2, 'devteam: refused; nothing was saved\\n'); fs.writeSync(4, 'refused\\n'); process.exit(1);"), timed: (t) => times.push(t) });
  assert.deepEqual([r.ok, r.stdout, r.stderr], [false, '', 'devteam: refused; nothing was saved\n']);
  assert.deepEqual(times.map((t) => t.spare), [true]);
});

test('K7: the time limit covers a spare that died and the start after it; a spare past it is not followed by one', { timeout: 60000 }, async () => {
  const stuck = { ...env, NODE_OPTIONS: '--import=data:text/javascript,Atomics.wait(new%20Int32Array(new%20SharedArrayBuffer(4)),0,0,15000)' };
  const over = /^devteam: help took over 1.5 s and was stopped$/;
  const t0 = Date.now();
  const second = await act(['help'], { env: stuck, timeout: 1500, spare: standIn('process.exit(1);') });
  assert.match(second.stderr, over);
  const times = [];
  const first = await act(['help'], { timeout: 1500, spare: standIn('setTimeout(() => {}, 15000);'), timed: (t) => times.push(t) });
  assert.match(first.stderr, over);
  assert.deepEqual(times.map((t) => t.spare), [true], 'stopped, and nothing started after it');
  assert.ok(Date.now() - t0 < 14000, 'neither ran to its end');
});

test('K8: an argument a start would refuse is left to a start', { timeout: 60000 }, async () => {
  const spare = { take: () => assert.fail('a spare was asked for') };
  assert.match((await act(['help', 'a\0b'], { spare })).stderr, /^devteam: help a\0b could not start \(ERR_INVALID_ARG_VALUE\); nothing was saved$/);
  assert.equal((await act(['help', 'x'.repeat(125 * 1024)], { spare })).ok, true);
});

test('K4: an action whose caller leaves out the person or the grant, or says one in the environment too, is refused and starts nothing', { timeout: 60000 }, async () => {
  const spare = { take: () => assert.fail('a spare was asked for') };
  for (const who of [{ person: undefined }, { grant: undefined }, { env: { ...env, DEVTEAM_GRANT: GRANT } }, { env: { ...env, DEVTEAM_PERSON: PERSON } }]) {
    const r = await act(['help'], { spare, ...who });
    assert.deepEqual([r.ok, r.stdout, r.stderr], [false, '', 'devteam: help: the dashboard did not say who is acting; nothing was saved']);
  }
});

// ---- a real dashboard ----
async function dashboard(t, name, extra = {}, edit = () => {}) {
  const F = threadsFixture(name);
  edit(F);
  const { dash, port } = await dashboardOnFreePort(F.old, F.env(extra));
  t.after(async () => { await dash.stop(); F.done(); });
  const B = `http://127.0.0.1:${port}`;
  const post = (what, body, headers = {}, late = 0) => new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: `/api/${what}`, headers: { host: `127.0.0.1:${port}`, origin: B, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'content-length': data.length, ...(late ? { expect: '100-continue' } : {}), ...headers } }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(b) }));
    });
    r.on('error', reject);
    if (!late) return void r.end(data);
    r.on('continue', () => setTimeout(() => r.end(data), late)); // the server says it has taken the request
    r.flushHeaders();
  });
  const kids = () => spawnSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' }).stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((w) => w.at(-1) === '--spare' && w.some((x) => x.startsWith(F.old))).map((w) => Number(w[0]));
  const page = async () => {
    const c = await openPresence(B);
    await until(() => kids().length === 1, 'the spare');
    return c;
  };
  const actions = () => savesOf(F).filter((l) => l.part === 'action');
  // one more action line than n, with the post's answer
  const posted = async (...a) => { const n = actions().length; const r = await post(...a); await until(() => actions().length === n + 1, 'the action\'s line'); return { ...r, action: actions().at(-1) }; };
  return { F, dash, posted, kids, page, actions };
}

test('D1: each send is served the same with a page open as with none, and leaves its times', { timeout: 200000 }, async (t) => {
  const { F, posted, kids, page, actions } = await dashboard(t, 'spare-dash');
  const T = firstId((await posted('thread-new', { title: 'From the box', text: 'Opened first' })).json.out);
  const Q = [0, 1].map((i) => firstId(F.sup(['ask', '--reasons', 'missing-info', '--question', TEXTS[i], '--choices', YN, ...RATE])));
  const hash = (q) => JSON.parse(F.owner(['questions', '--id', q, '--json']))[0].hash;
  const seen = Q.map(hash);
  const sends = (i) => [
    ['thread-say', { id: T, text: 'A turn' }],
    ['thread-say', { id: T, text: 'From the laptop' }, { 'x-devteam-grant': MARK, 'x-devteam-person': 'p-alex;name=Alex' }],
    ['answer', { id: Q[i], answer: 'Long words. '.repeat(600), choice: null, seen: seen[i] }],
    ['answer', { id: 'q-20260101-000000000-supervisor', answer: 'Yes', choice: 'Yes', seen: 'x' }],
  ];
  const run = async (i, spare) => {
    const got = [];
    for (const s of sends(i)) {
      const n = linesOf(F).length;
      if (spare) await until(() => kids().length === 1, 'the next spare');
      const { action, ...r } = await posted(...s);
      assert.equal(action.spare, spare, `${s[0]}: served by ${spare ? 'a spare' : 'a fresh process'}`);
      got.push({ r, lines: linesOf(F).slice(n) });
    }
    return JSON.parse(JSON.stringify(plain(got)).replaceAll(TEXTS[i], '<q>').replace(/"(hash|seen|question_hash|base)":"[^"]*"/g, '"$1":"<h>"'));
  };
  const cold = await run(0, false);
  const c = await page();
  const warm = await run(1, true);
  assert.deepEqual(warm, cold);
  c.close(1000);
  const grants = linesOf(F).filter((l) => l.text === 'From the laptop');
  assert.deepEqual(grants.map((l) => [l.via, l.owner_act]), [['grant:g-x', false], ['grant:g-x', false]]);
  for (const a of actions()) {
    assert.deepEqual(shapeErrors('timing', a), []);
    assert.ok(a.start_ms <= a.reply_ms, 'it began before it answered');
  }
  assert.equal(new Set(actions().map((a) => a.save)).size, actions().length, 'an id for each action');
  assert.deepEqual([...new Set(actions().map((a) => a.command))].sort(), ['answer', 'thread', 'thread new'], "the kit's own names, never what was typed");
  for (const spare of [false, true]) assert.ok(savesOf(F).some((l) => l.part === 'guard' && actions().some((a) => a.spare === spare && a.save === l.save)), `a save's own lines carry its action's id, served by ${spare ? 'a spare' : 'a fresh process'}`);
});

test('D5: a route that forgets the person or the computer is refused, and a computer is refused what it may not do', { timeout: 200000 }, async (t) => {
  // this fixture's own copy of the kit, its thread route made to forget what the request asks it to
  const forget = (F) => {
    const f = path.join(F.old, 'docs/devteam/scripts/lib/dashboard/routes.mjs');
    const was = cliRead(fs.readFileSync, fs, f, 'utf8');
    const now = was.replace('req, person, grant, env,', "req, ...(req.headers['x-forget'] === 'person' ? {} : { person }), ...(req.headers['x-forget'] === 'grant' ? {} : { grant }), env,");
    assert.notEqual(now, was, 'the route as this test knows it');
    fs.writeFileSync(f, now);
  };
  const { F, posted } = await dashboard(t, 'spare-forgets', {}, forget);
  const T = firstId((await posted('thread-new', { title: 'From the box', text: 'Opened first' })).json.out);
  const n = linesOf(F).length;
  for (const what of ['person', 'grant']) {
    const r = await posted('thread-say', { id: T, text: 'Whose words?' }, { 'x-devteam-grant': MARK, 'x-forget': what });
    assert.equal(r.status, 400, `${what} forgotten`);
    assert.match(r.json.error, /the dashboard did not say who is acting; nothing was saved/);
  }
  assert.equal(linesOf(F).length, n, 'nothing written');
  // no canvas is on this fixture's main, which the command says with no computer's mark, as 404
  assert.equal((await posted('canvas/edit?slug=demo', {})).status, 404);
  assert.notEqual((await posted('canvas/edit?slug=demo', {}, { 'x-devteam-grant': MARK })).status, 404, "refused as a computer's");
});

test('D8: a dashboard handing over stops its spare first, and keeps one again when the hand-over fails', () => {
  const src = cliRead(fs.readFileSync, fs, path.join(kit, 'scripts/lib/dashboard/server.mjs'), 'utf8');
  const restart = src.slice(src.indexOf('  const restart = async ('), src.indexOf('  // ----- the package (kit-958'));
  assert.match(restart, /stopTimers\(\);\n    spare\.stop\(\);[\s\S]*await drained\(\)/, 'stopped before the wait');
  assert.match(restart, /server\.listen\(port, host\);[\s\S]*spare\.resume\(\);\n  \};/, 'kept again');
});

test('D7: every place that runs an action passes the request, the person and the computer', () => {
  const calls = ['server', 'routes', 'hub'].flatMap((f) => cliRead(fs.readFileSync, fs, path.join(kit, `scripts/lib/dashboard/${f}.mjs`), 'utf8').split('\n').filter((l) => /\brunAction\((\[|args)/.test(l)));
  assert.equal(calls.length, 5, 'the calls this test knows');
  const pane = ['server', 'routes'].flatMap((f) => cliRead(fs.readFileSync, fs, path.join(kit, `scripts/lib/dashboard/${f}.mjs`), 'utf8').split('\n').filter((l) => /\bpaneAnswer\(\{/.test(l)));
  assert.equal(pane.length, 2, 'the pane answer and its one caller');
  for (const l of pane) assert.match(l, /paneAnswer\(\{ req, /, 'the pane answer is given the request');
  for (const l of calls) for (const k of ['req', 'person(?!: null)', 'grant']) assert.match(l.slice(l.indexOf('runAction(')), new RegExp(`[{,] ${k}\\b`), `${k}: ${l.trim().slice(0, 120)}`);
});

test("D6: an action's times count from the server taking the request", { timeout: 200000 }, async (t) => {
  const { posted } = await dashboard(t, 'spare-times');
  const r = await posted('thread-new', { title: 'Slow', text: 'A slow network' }, {}, 1500);
  assert.equal(r.status, 200);
  assert.ok(r.action.start_ms >= 1490, `start_ms ${r.action.start_ms} holds the 1.5 s its body took`);
  assert.ok(r.action.reply_ms >= r.action.start_ms, `reply_ms ${r.action.reply_ms} holds it too, after start_ms ${r.action.start_ms}`);
});

test('D2: a kit file changed since the spare loaded: the send takes an ordinary start, and the next spare is a new one', { timeout: 200000 }, async (t) => {
  const { F, posted, kids, page } = await dashboard(t, 'spare-changed', { DEVTEAM_KIT_WATCH_MS: '3600000' });
  const c = await page();
  const [first] = kids();
  fs.appendFileSync(path.join(F.old, 'docs/devteam/scripts/lib/dispatch.mjs'), '// changed\n');
  const r = await posted('thread-new', { title: 'After', text: 'After the change' });
  assert.deepEqual([r.status, r.action.spare], [200, false]);
  await until(() => kids().length === 1 && kids()[0] !== first, 'a spare from the changed kit');
  assert.equal((await posted('thread-new', { title: 'Then', text: 'And then' })).action.spare, true);
  c.close(1000);
});

test('D3: a spare killed while it waits: the send is saved once, and another spare follows', { timeout: 200000 }, async (t) => {
  const { F, posted, kids, page } = await dashboard(t, 'spare-killed', { DEVTEAM_KIT_WATCH_MS: '3600000' }); // so only the send can bring the next one
  const c = await page();
  const [pid] = kids();
  process.kill(pid, 'SIGKILL'); // this test's own dashboard's child
  const r = await posted('thread-new', { title: 'Kept', text: 'Not lost' });
  assert.deepEqual([r.status, r.action.spare], [200, false]);
  assert.equal(linesOf(F).filter((l) => l.text === 'Not lost').length, 1);
  await until(() => kids().length === 1 && kids()[0] !== pid, 'the next spare');
  c.close(1000);
});

test('D4: a spare gone with no send is replaced; the last page closed for the idle time leaves none, nor does a dashboard that is killed', { timeout: 200000 }, async (t) => {
  const { dash, kids, page } = await dashboard(t, 'spare-idle', { DEVTEAM_SPARE_IDLE_MS: '300', DEVTEAM_KIT_WATCH_MS: '500' });
  const c = await page();
  const [pid] = kids();
  process.kill(pid, 'SIGKILL'); // this test's own dashboard's child
  await until(() => kids().length === 1 && kids()[0] !== pid, 'another spare');
  c.close(1000);
  await until(() => kids().length === 0, 'none with no page open');
  const again = await page();
  dash.p.kill('SIGKILL'); // no word to the spare: its pipe closes
  await until(() => kids().length === 0, 'none after the dashboard is gone');
  again.destroy();
});

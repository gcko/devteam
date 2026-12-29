// errors@1 in a server (the errors-server region of lib/failures.mjs, processLog and trackRequests), on a project of
// its own that is on release v0.0.1.
//   K1        the version its lines carry
//   I1 to I5  a page's report: the limits, the body, an old tab, a gateway error, a 5xx the server told of itself
//   T1 to T5  what confirms a timeout, and what doesn't
//   W1        who writes the dashboard's start line, and when
//   S1        what a server's process begins: the tick that sees a stall, and the kit's names
//   F1        a stack as the kit's frames
//   R1 to R8  a started dashboard: a crash, a rejection, three signals, a hand-over, a kill and a throw of no text, by the lines it leaves
//   H1, H2    a started hub by itself: a crash and a rejection
import { bareProject, dashboardOnFreePort, PORTS } from './lib/kit.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'errors-server-')));
after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const root = bareProject(base, 'errsrv');
fs.rmSync(path.join(root, 'docs/devteam/apps'), { recursive: true, force: true }); // the pages a checkout has built (CI's has): I3 makes its own
const settings = path.join(root, 'docs/devteam/project/settings.md');
fs.writeFileSync(settings, fs.readFileSync(settings, 'utf8').replace('"upstream_base": null', '"upstream_base": "v0.0.1"'));
execFileSync('git', ['add', '-A'], { cwd: root });
execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'v0.0.1'], { cwd: root });
const home = path.join(base, 'home');
fs.mkdirSync(home);
process.env.HOME = home;
process.env.DEVTEAM_HUB_PORT = String(PORTS + 40);
process.env.DEVTEAM_PORT_BASE = String(PORTS + 41);
process.chdir(root);
const lib = (f) => import(pathToFileURL(path.join(root, 'docs/devteam/scripts/lib', f)).href);
await (await lib('state.mjs')).init();
const E = await lib('failures.mjs');
const { trackRequests } = await lib('dashboard/data.mjs');

const DASH = path.join(root, 'docs/devteam/run/sensors/.errors.jsonl');
const HUB = path.join(home, '.devteam', `hub-${PORTS + 40}-errors.jsonl`);
const fileOf = { dashboard: DASH, hub: HUB };
const lines = (f) => E.readErrors(f);
// a clock the test moves
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const MIN = 60000;
const fresh = () => { Object.assign(E.errorServer, { name: null, kit: undefined, tracked: false, tick: 0, stalls: [], apps: {} }); clearInterval(E.errorServer.timer); E.errorServer.timer = null; E.failureTimes.clear(); ahead = 0; for (const f of [DASH, HUB, `${DASH}.1`, `${HUB}.1`]) fs.rmSync(f, { force: true }); };
const from = (remoteAddress) => ({ headers: {}, socket: { remoteAddress } });
const take = (app, b, req = from('10.0.0.1')) => E.errorTake(app, req, typeof b === 'string' ? b : JSON.stringify(b));
const crash = { kind: 'page-error', view: 'other', class: 'TypeError', message: 'title is not a function' };
const late = (route = '/api/recent', age = 0) => ({ kind: 'failed-read', view: 'overview', route, why: 'timeout', age });
// what a timeout is kept as
const why = async (b, app = 'dashboard') => { assert.deepEqual(await take(app, b), { status: 204 }); return lines(fileOf[app]).at(-1).why; };

test('K1 the version is an installed package\'s own; a kit in the repo has its release, +local when a file differs', () => {
  assert.equal(E.errorKit(), 'v0.0.1');
  const f = path.join(root, 'docs/devteam/scripts/lib/base.mjs');
  const text = fs.readFileSync(f);
  fs.appendFileSync(f, '\n');
  assert.equal(E.errorKit(), 'v0.0.1+local', 'a file changed');
  fs.writeFileSync(f, text);
  const extra = path.join(root, 'docs/devteam/scripts/lib/extra.mjs');
  fs.writeFileSync(extra, '');
  assert.equal(E.errorKit(), 'v0.0.1+local', 'a file added');
  fs.rmSync(extra);
  fs.writeFileSync(path.join(root, 'docs/devteam/project/note.md'), 'x');
  assert.equal(E.errorKit(), 'v0.0.1', 'the project\'s own files are not the kit\'s');
  const pack = path.join(root, 'docs/devteam/.kit/1.2.3-abc/node_modules/@x/devteam');
  fs.mkdirSync(path.join(pack, 'docs/devteam'), { recursive: true });
  fs.writeFileSync(path.join(pack, 'package.json'), '{"version":"1.2.3"}');
  assert.equal(E.errorKit(path.join(pack, 'docs/devteam')), 'v1.2.3', 'an installed package');
  assert.equal(E.errorKit('/opt/devteam'), null, 'a kit of no project');
});

test('I1 at most 30 reports a minute from one sender and 120 in all, on each server', async () => {
  for (const app of ['dashboard', 'hub']) {
    fresh();
    for (let i = 0; i < 30; i++) assert.equal((await take(app, crash)).status, 204, `${app}: report ${i + 1}`);
    assert.equal((await take(app, crash)).status, 429, `${app}: the 31st of a sender`);
    assert.equal(lines(fileOf[app]).length, 30, `${app}: and it is not kept`);
    for (let s = 2; s <= 4; s++) for (let i = 0; i < 30; i++) assert.equal((await take(app, crash, from(`10.0.0.${s}`))).status, 204);
    assert.equal((await take(app, crash, from('10.0.0.5'))).status, 429, `${app}: the 121st in all`);
    assert.equal(lines(fileOf[app]).length, 120);
    assert.equal((await take(app === 'hub' ? 'dashboard' : 'hub', crash)).status, 204, 'the other server in the process counts its own');
    ahead = MIN + 1;
    assert.equal((await take(app, crash)).status, 204, `${app}: a minute later`);
  }
});

test('I2 a body over 64 KB is refused and not kept, read already or not; one of 64 KB is taken', async () => {
  fresh();
  const of = (n) => { const s = JSON.stringify({ ...crash, pad: '' }); return s.replace('"pad":""', `"pad":"${'é'.repeat((n - s.length) >> 1)}${'x'.repeat((n - s.length) % 2)}"`); };
  assert.equal(Buffer.byteLength(of(E.ERROR_BODY_MAX)), 65536);
  let answered = 0;
  const srv = http.createServer(async (req, res) => { const r = await E.errorTake('dashboard', req); answered = r.status; res.writeHead(r.status).end(); });
  await once(srv.listen(0, '127.0.0.1'), 'listening');
  const post = async (body) => (await fetch(`http://127.0.0.1:${srv.address().port}/`, { method: 'POST', body })).status;
  try {
    for (const [what, send] of [['read already', async (b) => (await take('dashboard', b)).status], ['read here', post]]) {
      const n = lines(DASH).length;
      assert.equal(await send(of(65536)), 204, `${what}: 64 KB`);
      assert.equal(lines(DASH).length, n + 1);
      assert.equal(await send(of(65537)), 413, `${what}: a byte more`);
      assert.equal(lines(DASH).length, n + 1);
    }
    // one past it that never ends is refused as it passes it, not kept in memory until it does
    const status = await new Promise((resolve) => {
      const r = http.request({ host: '127.0.0.1', port: srv.address().port, method: 'POST' }, (res) => resolve(res.statusCode));
      r.on('error', (e) => resolve(e.code));
      setTimeout(() => resolve('no answer in 10 s'), 10000).unref();
      r.write('x'.repeat(70000));
    });
    assert.equal(status, 413, 'a body that goes on');
    const s = net.connect(srv.address().port, '127.0.0.1');
    s.on('error', () => {});
    s.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 9000000\r\n\r\n${'x'.repeat(70000)}`);
    assert.match(String((await once(s, 'data'))[0]), /^HTTP\/1\.1 413 /);
    const ended = new Promise((resolve) => { s.on('close', () => resolve('ended')); setTimeout(() => resolve('open after 5 s'), 5000).unref(); });
    s.write('x'.repeat(300000));
    const how = await ended;
    s.destroy();
    assert.equal(how, 'ended', 'one that goes on past four times the limit');
    answered = 0;
    const cut = net.connect(srv.address().port, '127.0.0.1');
    const begun = once(srv, 'request');
    cut.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 9000\r\n\r\n${JSON.stringify(crash)}`);
    await begun;
    cut.destroy();
    for (let i = 0; i < 100 && !answered; i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
    assert.equal(answered, 400, 'one cut off halfway is no report');
  } finally { srv.closeAllConnections(); srv.close(); }
  for (const bad of ['', 'no', 'null', '[]', '{}', '{"kind":"start"}', '{"kind":"server-error"}', '{"kind":["gateway"]}']) assert.equal((await take('dashboard', bad)).status, 400, bad);
  assert.equal(lines(DASH).length, 2, 'a bad one is not kept');
  fs.rmSync(DASH);
  fs.mkdirSync(DASH);
  try { assert.equal((await take('dashboard', crash)).status, 500, 'one that can\'t be written is not said to be kept'); } finally { fs.rmdirSync(DASH); }
});

test('I3 a report naming a script the server no longer has is an old tab\'s, and the names are not kept', async (t) => {
  fresh();
  for (const app of ['dashboard', 'hub']) {
    const at = path.join(root, 'docs/devteam/apps', app, '_next/static/chunks');
    const old = async (scripts) => { E.failureTimes.clear(); await take(app, { ...crash, scripts }); return lines(fileOf[app]).at(-1).old_tab; };
    assert.equal(await old(['gone.js']), undefined, 'no built pages here: nothing to tell by');
    fs.mkdirSync(at, { recursive: true });
    assert.equal(await old(['gone.js']), undefined, 'nor in a folder of them with no script');
    fs.writeFileSync(path.join(at, `${app}-now.js`), '');
    assert.equal(await old([`${app}-now.js`]), undefined, 'every one is here');
    assert.equal(await old([`${app}-now.js`, 'zqgone.js']), true, 'one is gone');
    for (const none of [undefined, null, 'zqgone.js', {}, [], [7, null]]) assert.equal(await old(none), undefined, JSON.stringify(none));
    assert.equal(await old([...Array(100).fill(`${app}-now.js`), 'zqgone.js']), undefined, 'the first 100 alone are looked at');
    assert.doesNotMatch(fs.readFileSync(fileOf[app], 'utf8'), /zqgone|-now\.js|scripts/);
  }
  assert.equal(E.errorOldTab('hub', ['dashboard-now.js']), true, 'each server by its own pages');
  const { readdirSync } = fs;
  fs.mkdirSync(path.join(root, 'docs/devteam/apps/hub/_next/static/chunks/zz'));
  t.mock.method(fs, 'readdirSync', (d, ...a) => { if (path.basename(d) === 'zz') throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return readdirSync(d, ...a); });
  assert.equal(E.errorOldTab('hub', ['hub-now.js', 'zqgone.js']), false, 'pages being replaced, a folder gone halfway: nothing to tell by');
  t.mock.restoreAll();
  fs.rmSync(path.join(root, 'docs/devteam/apps'), { recursive: true });
});

test('I4 a gateway report has app gateway and its code, whichever server took it', async () => {
  fresh();
  for (const app of ['dashboard', 'hub']) {
    await take(app, { kind: 'gateway', view: 'overview', route: '/', status: 502, why: 'instance-down', for_s: 130 });
    assert.equal(lines(fileOf[app]).length, 1, `${app}: in its own file`);
    const { app: whose, why: code, for_s } = lines(fileOf[app]).at(-1);
    assert.deepEqual({ whose, code, for_s }, { whose: 'gateway', code: 'instance-down', for_s: 130 }, app);
    await take(app, crash);
    assert.equal(lines(fileOf[app]).at(-1).app, app, 'any other is the server\'s that took it');
  }
});

test('I5 a page\'s 5xx is dropped when the same server wrote a server-error for that route in the last 5 minutes', async () => {
  fresh();
  const read = (route, status = 500) => ({ kind: 'failed-read', view: 'overview', route, status });
  const kept = async (app, b) => { const n = lines(fileOf[app]).length; assert.equal((await take(app, b)).status, 204); return lines(fileOf[app]).length - n; };
  assert.equal(await kept('dashboard', read('/api/file')), 1, 'before it');
  assert.equal(E.errorThrew('dashboard', new RangeError('Invalid array length'), '/api/file?path=zqsecret'), true);
  const { kind, route, class: name, message } = lines(DASH).at(-1);
  assert.deepEqual({ kind, route, name, message }, { kind: 'server-error', route: '/api/file', name: 'RangeError', message: 'Invalid array length' });
  assert.equal(await kept('dashboard', read('/api/file')), 0, 'the server told of it');
  assert.equal(await kept('dashboard', read('/api/file', 503)), 0, 'any 5xx');
  assert.equal(await kept('dashboard', read('/api/file', 400)), 1, 'a 400 is another thing');
  assert.equal(await kept('dashboard', read('/api/recent')), 1, 'another route');
  assert.equal(await kept('hub', read('/operator/threads')), 1, 'another server');
  ahead = 5 * MIN - 1000;
  assert.equal(await kept('dashboard', read('/api/file')), 0, 'just under 5 minutes');
  ahead = 5 * MIN + 1000;
  assert.equal(await kept('dashboard', read('/api/file')), 1, 'just over');
  assert.doesNotMatch(fs.readFileSync(DASH, 'utf8'), /zqsecret/);
  for (let i = 0; i < 40; i++) E.errorThrew('dashboard', new Error('x'), '/api/data');
  assert.equal(lines(DASH).filter((l) => l.route === '/api/data').length, 30, 'a route that fails at every poll: 30 a minute');
  for (let i = 0; i < 40; i++) E.errorThrew('dashboard', new Error('x'));
  assert.equal(lines(DASH).filter((l) => l.kind === 'server-error' && l.route === 'other').length, 40, 'a crash is always kept');
  for (const odd of [undefined, null, 'zq', 7, { get message() { throw new Error('no'); }, get stack() { throw new Error('no'); } }]) assert.equal(E.errorThrew('dashboard', odd), true, 'whatever was thrown');
});

// a server on trackRequests whose answers the test gives
async function waits(t, name = 'dashboard') {
  fresh();
  E.errorServer.name = name;
  const held = [];
  const srv = trackRequests(http.createServer((req, res) => { held.push(res); srv.emit('held'); }));
  await once(srv.listen(0, '127.0.0.1'), 'listening');
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const ask = async (p, method = 'GET') => {
    const c = new AbortController();
    const got = once(srv, 'held');
    const answer = fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method, signal: c.signal }).then((r) => r.text(), () => null);
    await got;
    const res = held.at(-1);
    return { res, end: async () => { res.end('x'); await answer; }, abort: async () => { const gone = once(res, 'close'); c.abort(); await gone; await answer; } };
  };
  return { ask };
}

test('T1 a timeout is confirmed by a read of its route that took 4.5 s to 2 minutes, at its time', async (t) => {
  const W = await waits(t);
  assert.equal(await why(late()), 'net', 'nothing was slow');
  const slow = async (ms, p = '/api/recent?x=1', method) => { const r = await W.ask(p, method); ahead += ms; await r.end(); };
  await slow(4000);
  assert.equal(await why(late()), 'net', '4 s is quick');
  await slow(130000);
  assert.equal(await why(late()), 'net', 'over 2 minutes is a laptop\'s sleep');
  await slow(6000, '/api/recent', 'POST');
  assert.equal(await why(late()), 'net', 'a send is no read');
  await slow(6000);
  assert.equal(await why(late()), 'timeout', 'the server was slow');
  assert.equal(await why(late('/api/fleet')), 'net', 'on another route');
  assert.equal(await why(late('/api/recent', 8000)), 'net', 'before it');
  ahead += 7000;
  assert.equal(await why(late()), 'net', 'after it');
  assert.equal(await why(late('/api/recent', 7000)), 'timeout', 'told of later, by its age');
  ahead += 11 * MIN;
  assert.equal(await why(late('/api/recent', 11 * MIN + 7000)), 'timeout', 'still there while no newer wait came');
  await slow(6000, '/api/fleet');
  assert.equal(await why(late('/api/recent', 11 * MIN + 13000)), 'net', 'kept for 10 minutes');
  const many = [];
  for (let i = 0; i < 600; i++) E.errorWaited(many, i, i + 5000);
  assert.deepEqual([many.length, many[0].from], [500, 100], 'the newest 500 at most');
});

test('T2 so does a read never answered, open still or given up; not one whose body alone was slow', async (t) => {
  const W = await waits(t);
  const open = await W.ask('/api/recent');
  assert.equal(await why(late()), 'net', 'open for no time');
  ahead += 6000;
  assert.equal(await why(late()), 'timeout', 'open still');
  await open.abort();
  assert.equal(await why(late()), 'timeout', 'given up by the page');
  const body = await W.ask('/api/threads');
  body.res.writeHead(200);
  ahead += 6000;
  await body.end();
  assert.equal(await why(late('/api/threads')), 'net', 'a slow line');
  // a handler that answers in its first step is timed from before it
  let sent;
  const srv = trackRequests(http.createServer((req, res) => { res.writeHead(200); res.write('x'); sent = res; }));
  await once(srv.listen(0, '127.0.0.1'), 'listening');
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const answer = await fetch(`http://127.0.0.1:${srv.address().port}/instances.json`);
  ahead += 6000;
  const gone = once(sent, 'close');
  sent.end();
  await answer.text();
  await gone;
  assert.equal(await why(late('/instances.json'), 'hub'), 'net', 'a slow line, its head sent at once');
});

test('T3 a stall of the server\'s loop of 4.5 s to 2 minutes confirms a timeout of any route at its time', async (t) => {
  await waits(t);
  E.errorServer.timer = setInterval(() => {}, 1e6);
  E.errorTick();
  ahead += 4000;
  assert.equal(await why(late()), 'net', '4 s');
  ahead += 130000;
  assert.equal(await why(late()), 'net', 'a laptop\'s sleep');
  ahead += 6000;
  assert.equal(await why(late()), 'timeout', 'asked before the tick that would see it');
  assert.equal(await why(late('/api/fleet')), 'timeout', 'any route');
  assert.equal(await why(late('/api/recent', 8000)), 'net', 'before it');
  E.errorTick();
  assert.equal(E.errorServer.stalls.length, 1);
});

const at = (ms) => new Date(realNow() + ms).toISOString();
const wrote = (app, ...rows) => { for (const [kind, ms] of rows) assert.ok(E.appendError(fileOf[app], E.errorLine({ kind, app, kit: 'v0.0.1', at: at(ms) }))); };
test('T4 a start with no stop before it confirms the timeouts of the 10 minutes before; an ordinary restart none', async () => {
  for (const app of ['dashboard', 'hub']) {
    const route = app === 'hub' ? '/instances.json' : '/api/recent';
    const kept = (age) => why(late(route, age), app);
    fresh();
    E.errorStarted(app);
    assert.equal(await kept(MIN), 'net', 'the first start of all');
    fresh();
    wrote(app, ['start', -60 * MIN], ['stop', -1000]);
    E.errorStarted(app);
    assert.equal(await kept(MIN), 'net', 'an ordinary restart');
    fresh();
    wrote(app, ['start', -60 * MIN]);
    E.errorStarted(app);
    ahead = 2000;
    assert.equal(await kept(MIN), 'timeout', 'it hung');
    assert.equal(await kept(9 * MIN), 'timeout', '9 minutes before the start');
    assert.equal(await kept(11 * MIN), 'net', '11 minutes before it');
    assert.equal(await kept(0), 'net', 'since the start');
    fresh();
    wrote(app, ['start', -60 * MIN], ['start', -30 * MIN], ['stop', -1000]);
    E.errorStarted(app);
    assert.equal(await kept(MIN), 'net', 'an ordinary restart since');
    assert.equal(await kept(35 * MIN), 'timeout', 'a report kept since before the hang');
    assert.deepEqual(lines(fileOf[app]).filter((l) => l.kind === 'start').length, 3);
  }
});

test('T5 another server\'s starts, a torn line and the file moved aside are read right', () => {
  fresh();
  wrote('dashboard', ['start', -9000]);
  fs.appendFileSync(DASH, `${JSON.stringify(E.errorLine({ kind: 'stop', app: 'hub', kit: 'v0.0.1' }))}\n{"v":1,"at":"2026-12-28T10:00:00.000Z","kind":"stop","app":"dash\n`);
  assert.deepEqual(E.errorDeaths(DASH, 'dashboard'), { died: [], open: true });
  fs.renameSync(DASH, `${DASH}.1`);
  wrote('dashboard', ['start', -3000], ['stop', -2000]);
  const { died, open } = E.errorDeaths(DASH, 'dashboard');
  assert.equal(died.length, 1, 'the start in .1 had no stop');
  assert.equal(open, false);
});

test('W1 the dashboard\'s own server writes one start line, once it listens; a hub\'s server none', (t) => {
  fresh();
  t.after(fresh);
  const srv = () => new EventEmitter();
  E.errorServer.name = 'dashboard';
  E.errorServer.kit = 'v0.0.1';
  const own = trackRequests(srv());
  assert.equal(lines(DASH).length, 0, 'not before it listens');
  own.emit('listening');
  assert.deepEqual(lines(DASH).map(({ kind, app, kit }) => ({ kind, app, kit })), [{ kind: 'start', app: 'dashboard', kit: 'v0.0.1' }]);
  const hub = trackRequests(srv());
  hub.emit('listening');
  own.emit('listening');
  hub.emit('request', { method: 'GET', url: '/box.json' }, new EventEmitter());
  assert.deepEqual([E.errorApp('hub').open.size, E.errorApp('dashboard').open.size], [1, 0], 'and the hub\'s reads are its own');
  assert.equal(lines(DASH).length, 1, 'nor for the hub in its process, nor again after a hand-over that failed');
  assert.equal(lines(HUB).length, 0);
  fresh();
  E.errorServer.name = 'hub';
  trackRequests(srv()).emit('listening');
  assert.equal(lines(DASH).length + lines(HUB).length, 0, 'nor for a hub by itself');
  E.errorStarted('hub', { kit: 'v0.0.2', image: 'v0.0.3' });
  E.errorStarted('hub');
  E.errorStopped('hub');
  E.errorStopped('hub');
  assert.deepEqual(lines(HUB).map(({ kind, kit, image }) => [kind, kit, image]), [['start', 'v0.0.2', 'v0.0.3'], ['stop', 'v0.0.2', undefined]], 'which says its own');
});

test('S1 a server\'s process begins the tick that sees a stall, which keeps no process alive, and reads the kit\'s names', { timeout: 60000 }, async (t) => {
  fresh();
  t.after(fresh);
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((resolve) => { setTimeout(resolve, 50); }); return ok(); };
  E.errorServe('dashboard');
  assert.equal(E.errorServer.kit, 'v0.0.1');
  ahead += 6000;
  assert.ok(await until(() => E.errorServer.stalls.length === 1), 'the tick saw the stall by itself');
  assert.equal(E.errorServer.timer.hasRef(), false, 'the tick alone keeps no process alive');
  let e;
  try { E.failureShape(new Proxy({}, { ownKeys() { throw new TypeError('x'); } })); } catch (x) { e = x; }
  assert.ok(await until(() => { E.errorThrew('dashboard', e); return lines(DASH).at(-1).frames.some((f) => f.file === 'docs/devteam/scripts/lib/failures.mjs'); }), 'the kit\'s names were read');
});

test('F1 a stack is read as frames of the kit\'s files, its message left out', async () => {
  fresh();
  await E.errorKnownLoad();
  let e;
  try { E.errorFrames.call(null, { get length() { return 0; } }); E.failureShape(new Proxy({}, { ownKeys() { throw new TypeError('x\n    at zqword (/etc/zq.js:1:1)'); } })); } catch (x) { e = x; }
  const frames = E.errorStack(e.stack, e.message);
  assert.ok(!frames.some((f) => /zq/.test(f.file)), 'a frame in the message is none');
  assert.deepEqual(E.errorStack(`Error: x\n    at async work (${path.join(root, 'docs/devteam/scripts/lib/base.mjs')}:7:1)`, 'x'), [{ file: 'docs/devteam/scripts/lib/base.mjs', line: 7, fn: 'work' }], 'an async one');
  E.errorThrew('dashboard', e, '/api/file');
  const top = lines(DASH).at(-1).frames.find((f) => f.file !== 'other');
  assert.ok(top, 'one of them is the kit\'s');
  assert.equal(top.file, 'docs/devteam/scripts/lib/failures.mjs');
  assert.equal(top.fn, 'failureShape');
  assert.ok(top.line > 100);
  assert.ok(lines(DASH).at(-1).frames.some((f) => f.file === 'other'), 'this test\'s own frame');
});

// ----- a started dashboard -----
// On SIGUSR2 it does what ERR_CUE says; the probe is in the server's own process alone.
const probe = path.join(base, 'cue.mjs');
fs.writeFileSync(probe, `if (['dashboard', 'hub'].includes(process.argv[2])) process.on('SIGUSR2', () => setTimeout(() => {
  if (process.env.ERR_CUE === 'throw') undefined.title;
  if (process.env.ERR_CUE === 'symbol') throw Symbol('x');
  if (process.env.ERR_CUE === 'reject') Promise.reject(new RangeError('Invalid array length'));
}));\n`);
async function dashboard(t, extra = {}) {
  ahead = 0;
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex'), NODE_OPTIONS: `--import ${pathToFileURL(probe).href}`, ...extra };
  const n = lines(DASH).length;
  const { dash, port } = await dashboardOnFreePort(root, env);
  t.after(() => dash.stop());
  const gone = dash.p.exitCode === null && dash.p.signalCode === null ? once(dash.p, 'exit') : null;
  const mine = () => lines(DASH).slice(n);
  assert.deepEqual(mine().map(({ kind, app, kit }) => ({ kind, app, kit })), [{ kind: 'start', app: 'dashboard', kit: 'v0.0.1' }], 'one start line, with its version, once it listens');
  return { dash, port, gone, mine, kinds: () => mine().map((l) => l.kind) };
}
const logged = () => fs.readFileSync(path.join(root, 'docs/devteam/run/dashboard.log'), 'utf8');

for (const [name, cue, said, name2, message] of [['R1 a crash', 'throw', 'crashed: TypeError', 'TypeError', "Cannot read properties of undefined (reading 'title')"], ['R2 an unhandled rejection', 'reject', 'crashed (unhandled rejection): RangeError', 'RangeError', 'Invalid array length']]) {
  test(`${name} leaves a server-error line, exits 1 with today's log line, and writes no stop`, { timeout: 120000 }, async (t) => {
    const D = await dashboard(t, { ERR_CUE: cue });
    const before = logged().length;
    D.dash.p.kill('SIGUSR2');
    assert.deepEqual(await D.gone, [1, null]);
    assert.deepEqual(D.kinds(), ['start', 'server-error']);
    const { class: c, message: m } = D.mine()[1];
    // the kit's names are read in the background: until then a name in a message is cut
    assert.equal(c, name2);
    assert.ok([message, message.replace("'title'", "'…'")].includes(m), m);
    assert.ok(logged().slice(before).includes(said));
    assert.match(D.dash.out(), /devteam dashboard crashed: /);
  });
}
for (const [i, sig] of ['SIGTERM', 'SIGINT', 'SIGHUP'].entries()) {
  test(`R${i + 3} ${sig} writes one stop, and the dashboard ends`, { timeout: 120000 }, async (t) => {
    const D = await dashboard(t);
    D.dash.p.kill(sig);
    assert.deepEqual(await D.gone, [0, null]);
    assert.deepEqual(D.kinds(), ['start', 'stop']);
    assert.match(logged(), new RegExp(`stopped by ${sig}`));
  });
}
test('R6 SIGKILL writes none, and the next start says so', { timeout: 120000 }, async (t) => {
  const D = await dashboard(t);
  const [before, hub] = [E.errorDeaths(DASH, 'dashboard').died.length, lines(HUB).length];
  D.dash.p.kill('SIGKILL');
  assert.deepEqual(await D.gone, [null, 'SIGKILL']);
  assert.deepEqual(D.kinds(), ['start']);
  await dashboard(t);
  assert.equal(E.errorDeaths(DASH, 'dashboard').died.length, before + 1);
  assert.equal(lines(HUB).length, hub, 'the hub in its process has no line of this dashboard\'s');
});
test('R7 a hand-over to a new kit, its planned exit, writes one stop', { timeout: 120000 }, async (t) => {
  const f = path.join(root, 'docs/devteam/scripts/lib/base.mjs');
  const text = fs.readFileSync(f);
  t.after(() => fs.writeFileSync(f, text));
  const D = await dashboard(t, { DEVTEAM_DASHBOARD_RESTART: 'exit', DEVTEAM_KIT_WATCH_MS: '200' });
  fs.appendFileSync(f, '// a new kit\n');
  assert.deepEqual(await D.gone, [0, null]);
  assert.deepEqual(D.kinds(), ['start', 'stop']);
  assert.match(logged(), /restarting: kit files changed/);
});
test('R8 a thrown value that can\'t be made text, which ends the log line and so the process, still leaves its server-error line', { timeout: 120000 }, async (t) => {
  const D = await dashboard(t, { ERR_CUE: 'symbol' });
  D.dash.p.kill('SIGUSR2');
  const [code] = await D.gone;
  assert.ok(code > 0, `exit ${code}`);
  assert.deepEqual(D.kinds(), ['start', 'server-error']);
});
// ----- a started hub, by itself -----
for (const [name, cue, message] of [['H1 a crash', 'throw', /^Cannot read properties of undefined \(reading '.*'\)$/], ['H2 an unhandled rejection', 'reject', /^Invalid array length$/]]) {
  test(`${name} of a hub by itself is one line in the hub's own file, and none in a dashboard's`, { timeout: 60000 }, async (t) => {
    const port = PORTS + 39;
    const file = path.join(home, '.devteam', `hub-${port}-errors.jsonl`);
    const [ours, theirs] = [lines(file).length, lines(DASH).length];
    const p = spawn(process.execPath, [path.join(root, 'docs/devteam/scripts/devteam.mjs'), 'hub'], { cwd: root, detached: true, stdio: 'ignore', env: { ...process.env, DEVTEAM_HUB_PORT: String(port), DEVTEAM_MEMORY_RECORD: 'off', ERR_CUE: cue, NODE_OPTIONS: `--import ${pathToFileURL(probe).href}` } });
    const gone = once(p, 'exit');
    t.after(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} });
    let up = false;
    for (let i = 0; i < 300 && !up; i++) up = await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => new Promise((resolve) => { setTimeout(() => resolve(false), 100); }));
    assert.ok(up, 'the hub answers');
    p.kill('SIGUSR2');
    assert.deepEqual(await gone, [1, null]);
    const mine = lines(file).slice(ours);
    // its version says that it began as the dashboard does (errorServe)
    assert.deepEqual(mine.map(({ kind, app, kit }) => ({ kind, app, kit })), [{ kind: 'server-error', app: 'hub', kit: 'v0.0.1' }]);
    assert.match(mine[0].message, message);
    assert.equal(lines(DASH).length, theirs, 'no line in a dashboard\'s file');
  });
}

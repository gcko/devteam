// lib/private-tmp.mjs: a test file run on its own gets a private TMPDIR, removed as it exits;
// under test/run.mjs (DEVTEAM_TEST_SHARED_TMP set) the runner's own folder is left as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const probe = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'private-tmp', 'probe.mjs');
const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'private-tmp.mjs');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const hasTmux = spawnSync('tmux', ['-V']).status === 0;
const run = (env) => {
  const r = spawnSync(process.execPath, [probe], { encoding: 'utf8', env, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test('a file run on its own: its own short TMPDIR, the shared one named, and nothing left after it', () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-ptmp-shared-'));
  try {
    const env = { ...process.env, TMPDIR: shared, PROBE_TMUX: '1' };
    delete env.DEVTEAM_TEST_SHARED_TMP;
    const before = fs.readdirSync(shared);
    const o = run(env);
    assert.match(path.basename(o.tmp), /^dtr-/);
    assert.notEqual(o.tmp, shared);
    assert.equal(o.shared, shared);
    if (shared.length <= 48) assert.equal(path.dirname(o.tmp), shared, 'in the shared temp dir, where its sweep finds it');
    assert.ok(o.tmux.startsWith(o.tmp + path.sep), `the tmux folder is inside it: ${o.tmux}`);
    // the shim outlives the file, for a process that outlives it
    assert.equal(path.dirname(o.shim), shared);
    assert.ok(fs.existsSync(path.join(o.shim, 'tmux')), 'the shim is still there');
    if (hasTmux) {
      assert.ok(o.server, 'the probe started its own tmux server');
      const t0 = Date.now();
      while (alive(o.server) && Date.now() - t0 < 5000) spawnSync('sleep', ['0.1']);
      assert.equal(alive(o.server), false, 'its tmux server ended');
    }
    assert.equal(fs.existsSync(o.tmp), false, 'removed as the process exits');
    const after = fs.readdirSync(shared).filter((n) => !before.includes(n) && n !== 'devteam-kit-ports' && !n.startsWith('devteam-test-tmux-shim-'));
    assert.deepEqual(after, [], 'nothing else new in the shared temp dir');
  } finally { fs.rmSync(shared, { recursive: true, force: true }); }
});

test('under the runner: the TMPDIR it was given is kept', () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-ptmp-shared-'));
  const mine = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-ptmp-file-'));
  try {
    const o = run({ ...process.env, TMPDIR: mine, DEVTEAM_TEST_SHARED_TMP: shared });
    assert.equal(o.tmp, mine);
    assert.equal(o.shared, shared);
    assert.ok(fs.existsSync(path.join(mine, 'left-behind')), 'the runner removes its own folder, not the file');
  } finally { for (const d of [shared, mine]) fs.rmSync(d, { recursive: true, force: true }); }
});

// lib/private-tmp.mjs's own functions, imported so that it makes no folder for this process
async function load() {
  const had = process.env.DEVTEAM_TEST_SHARED_TMP;
  process.env.DEVTEAM_TEST_SHARED_TMP = os.tmpdir();
  try { return await import(pathToFileURL(lib)); } finally { if (had === undefined) delete process.env.DEVTEAM_TEST_SHARED_TMP; else process.env.DEVTEAM_TEST_SHARED_TMP = had; }
}

// Where the tests below make their folders: short, though the shell's own TMPDIR may be a long one
const root = os.tmpdir().length <= 35 ? os.tmpdir() : '/tmp';

// A shared temp dir too long for tmux's sockets, as Claude Code's per-session TMPDIR is.
const long = (base) => { const d = path.join(base, 'session-'.padEnd(60, 'x'), 'tmp'); fs.mkdirSync(d, { recursive: true }); return d; };

test('a TMPDIR too long for tmux: the folder goes in its nearest short ancestor, and tmux runs there', { skip: process.platform === 'darwin' ? 'macOS keeps /tmp' : false }, () => {
  const base = fs.mkdtempSync(path.join(root, 'dt-pt-'));
  try {
    const shared = long(base);
    assert.ok(base.length <= 48 && shared.length > 48, `${base} is short and ${shared} is long`);
    const env = { ...process.env, TMPDIR: shared, PROBE_TMUX: '1' };
    delete env.DEVTEAM_TEST_SHARED_TMP;
    const o = run(env);
    assert.equal(path.dirname(o.tmp), base, 'beside the long path, not in /tmp');
    assert.equal(o.shared, shared);
    const socket = path.join(o.tmux, `tmux-${process.getuid()}`, 'default');
    assert.ok(Buffer.byteLength(socket) < 104, `the tmux socket's path is under the limit: ${socket}`);
    if (hasTmux) assert.ok(o.server, 'its tmux server started');
    assert.equal(fs.existsSync(o.tmp), false, 'removed as the process exits');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('where the folder goes when no short ancestor will do: /tmp, as before', async () => {
  const { scratchParent } = await load();
  const deep = `/srv/scratch/${'x'.repeat(60)}/tmp`;
  const on = (writable, o = {}) => scratchParent(deep, { platform: 'linux', home: '/home/me', ok: (d) => writable.includes(d), ...o });
  assert.equal(on(['/srv/scratch', '/srv', '/tmp']), '/srv/scratch', 'the nearest');
  assert.equal(on(['/srv', '/tmp']), '/srv', 'one that can be written to');
  assert.equal(on(['/srv/scratch', '/tmp'], { platform: 'darwin' }), '/tmp', 'macOS');
  assert.equal(on(['/tmp']), '/tmp', 'none can be written to');
  assert.equal(on(['/srv/scratch', '/srv', '/tmp'], { home: '/srv/scratch/me' }), '/tmp', 'each holds the home folder');
  assert.equal(on([]), deep, 'no /tmp either: the shared dir');
  assert.equal(scratchParent('/srv/short', { ok: () => true }), '/srv/short', 'a short one is used itself');
  const repo = fs.mkdtempSync(path.join(root, 'dt-pt-'));
  try {
    fs.mkdirSync(path.join(repo, '.git'));
    assert.equal(scratchParent(long(repo), { platform: 'linux', home: '/home/me', ok: (d) => [repo, path.dirname(repo), '/tmp'].includes(d) }), '/tmp', 'a git checkout, nor what is above it');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('a killed run\'s folder is removed an hour on by the next run; one in use is left', async () => {
  const shared = fs.mkdtempSync(path.join(root, 'dt-pt-'));
  const kids = [];
  let server = null, stale = null;
  const ago = (d, hours) => { const t = Date.now() / 1000 - hours * 3600; fs.utimesSync(d, t, t); };
  const env = { ...process.env, TMPDIR: shared };
  delete env.DEVTEAM_TEST_SHARED_TMP;
  // a run on its own that stays up: its process and its folder
  const start = async () => {
    const k = spawn(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(pathToFileURL(lib).href)}); console.log(m.privateTmp); setInterval(() => {}, 1000);`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    kids.push(k);
    const dir = await new Promise((resolve, reject) => { k.stdout.once('data', (b) => resolve(String(b).trim())); k.once('exit', () => reject(new Error('the run ended early'))); });
    return { k, dir };
  };
  const kill = (k) => new Promise((resolve) => { k.once('exit', resolve); k.kill('SIGKILL'); });
  const made = (name, hours, owner) => { const d = path.join(shared, name); fs.mkdirSync(d); if (owner) fs.writeFileSync(path.join(d, '.dtr-owner'), owner); ago(d, hours); return d; };
  try {
    const live = await start(), dead = await start(), fresh = await start();
    await kill(dead.k); await kill(fresh.k);
    fs.mkdirSync(path.join(dead.dir, 'fixture')); fs.writeFileSync(path.join(dead.dir, 'fixture', 'f'), 'x');
    if (hasTmux) { // the killed run's tmux server, still up
      const e = { ...process.env, TMUX_TMPDIR: path.join(dead.dir, 'dt-tmux-Left01') };
      delete e.TMUX;
      fs.mkdirSync(e.TMUX_TMPDIR);
      const r = spawnSync('tmux', ['-f', '/dev/null', 'new-session', '-d', '-P', '-F', '#{pid}', '-s', 'left', 'sleep 300'], { env: e, encoding: 'utf8' });
      server = Number(r.stdout.trim());
      assert.ok(server, r.stderr);
    }
    const linux = process.platform === 'linux';
    assert.match(fs.readFileSync(path.join(live.dir, '.dtr-owner'), 'utf8'), linux ? new RegExp(`^${live.k.pid} \\d+$`) : new RegExp(`^${live.k.pid}$`), 'its owner: the pid and, on Linux, when it started');
    ago(live.dir, 2); ago(dead.dir, 2);
    const unowned = made('dtr-NoOwn1', 2), old = made('dtr-NoOwn2', 25), named = made('dtr-NoOwn3', 25), reused = made('dtr-Reuse1', 2, `${process.pid} 1`);
    const worked = made('dtr-NoOwn4', 25), theirs = made('dtr-Other1', 2, '1'), unread = made('dtr-Unread', 25);
    fs.mkdirSync(path.join(unread, '.dtr-owner')); ago(unread, 25);
    const other = made('dtr-notes', 48), kept = made('kept', 48);
    const link = path.join(shared, 'dtr-Link01'); fs.symlinkSync(kept, link); fs.lutimesSync(link, 1, 1);
    // a killed owner its parent never reaps: a zombie, whose pid still answers
    const sh = spawn('sh', ['-c', 'sleep 300 & echo $!; exec sleep 300'], { stdio: ['ignore', 'pipe', 'ignore'] }); kids.push(sh);
    const pid = Number(await new Promise((resolve) => sh.stdout.once('data', (b) => resolve(String(b)))));
    const zombie = made('dtr-Zombi1', 2, String(pid));
    process.kill(pid, 'SIGKILL');
    const user = spawn('sleep', ['300'], { env: { ...env, TMPDIR: named }, stdio: 'ignore' }); kids.push(user);
    const worker = spawn('sleep', ['300'], { cwd: worked, env, stdio: 'ignore' }); kids.push(worker);
    await Promise.all([user, worker].map((k) => new Promise((resolve, reject) => { k.once('spawn', resolve); k.once('error', reject); })));
    const there = (d) => fs.existsSync(d);
    // A loaded machine can use up a sweep's 2 s before it is through, and the next run carries on: so up to ten
    const until = (go, gone) => { for (let i = 0; i < 10 && gone.some(there); i++) go(); };
    until(() => run(env), linux ? [dead.dir, old, reused, zombie] : [dead.dir]);
    assert.equal(there(dead.dir), false, 'two hours old and its owner killed: removed');
    if (server) {
      const t0 = Date.now();
      while (alive(server) && Date.now() - t0 < 10000) spawnSync('sleep', ['0.1']);
      assert.equal(alive(server), false, 'its tmux server ended with it');
    }
    assert.equal(there(live.dir), true, 'two hours old and its owner running: left');
    assert.equal(there(fresh.dir), true, 'its owner killed, but under an hour old: left');
    assert.equal(there(unowned), true, 'no owner written, two hours old: left');
    assert.equal(there(old), !linux, 'no owner written, a day old and no process names it: removed where that can be read');
    assert.equal(there(named), true, 'no owner written, a day old, a process\'s TMPDIR: left');
    assert.equal(there(worked), true, 'no owner written, a day old, a process works in it: left');
    assert.equal(there(theirs), true, 'its owner runs as another user: left');
    assert.equal(there(unread), true, 'its owner can\'t be read: left');
    assert.equal(there(reused), !linux, 'its owner\'s pid is another process now: removed');
    assert.equal(there(zombie), !linux, 'its owner is a zombie: removed');
    assert.deepEqual([there(other), there(link), there(kept)], [true, true, true], 'nothing that isn\'t a run\'s folder');
    const { sweep } = await load();
    ago(fresh.dir, 2);
    sweep(shared, { budget: 0 });
    assert.equal(there(fresh.dir), true, 'out of time: left for the next run');
    until(() => sweep(shared), [fresh.dir]);
    assert.equal(there(fresh.dir), false, 'an hour old now: removed');
    const again = path.join(shared, 'again'); fs.symlinkSync(shared, again);
    sweep(again);
    assert.equal(there(worked), true, 'reached by a symlink, a process works in it: left');
    if (hasTmux) { // a tmux server killed outright leaves its socket: tmux refuses, then says no server runs there
      const d = made('dtr-Stale1', 2, String(dead.k.pid));
      const e = { ...process.env, TMUX_TMPDIR: path.join(d, 'dt-tmux-Stale1') };
      delete e.TMUX;
      fs.mkdirSync(e.TMUX_TMPDIR);
      const r = spawnSync('tmux', ['-f', '/dev/null', 'new-session', '-d', '-P', '-F', '#{pid}', '-s', 'stale', 'sleep 300'], { env: e, encoding: 'utf8' });
      stale = Number(r.stdout.trim());
      assert.ok(stale, r.stderr);
      process.kill(stale, 'SIGKILL');
      const t0 = Date.now();
      while (alive(stale) && Date.now() - t0 < 10000) spawnSync('sleep', ['0.1']);
      ago(d, 2);
      const bin = path.join(shared, 'bin'); fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, 'tmux'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const PATH = process.env.PATH;
      process.env.PATH = `${bin}${path.delimiter}${PATH}`;
      try { sweep(shared); } finally { process.env.PATH = PATH; }
      assert.equal(there(d), true, 'tmux wouldn\'t say its server is gone: left');
      until(() => sweep(shared), [d]);
      assert.equal(there(d), false, 'no server runs on its socket: removed');
    }
  } finally {
    for (const k of kids) k.kill('SIGKILL');
    for (const pid of [server, stale]) if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(shared, { recursive: true, force: true });
  }
});

test("the sweep ends only a tmux server whose socket is really in the folder, never one a link leads to", async () => {
  const { sweep } = await load();
  const shared = fs.mkdtempSync(path.join(root, 'dt-pt-'));
  const uid = `tmux-${process.getuid()}`;
  const servers = [];
  const listen = (sock) => new Promise((resolve, reject) => { fs.mkdirSync(path.dirname(sock), { recursive: true }); const v = net.createServer(); servers.push(v); v.once('error', reject); v.listen(sock, () => resolve(sock)); });
  const PATH = process.env.PATH;
  try {
    // a stand-in tmux, which only writes down the socket it is asked to end: no real server is at stake
    const log = path.join(shared, 'log'), bin = path.join(shared, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\necho "$1 $2 $3" >> '${log}'\n`, { mode: 0o755 });
    // other servers, outside the killed run's folder: the hard link has one to itself, since a second name on
    // the symlinks' socket would have the hard-link check pass them over too
    const theirs = await listen(path.join(shared, 'dt-tmux-Theirs', uid, 'default'));
    const linked = await listen(path.join(shared, 'dt-tmux-Linked', uid, 'default'));
    const d = path.join(shared, 'dtr-Links1');
    const own = await listen(path.join(d, 'dt-tmux-Owned1', uid, 'default'));
    fs.writeFileSync(path.join(path.dirname(own), 'notes'), 'x');
    const at = (name, ...rest) => { const f = path.join(d, name, ...rest); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
    fs.symlinkSync(path.dirname(path.dirname(theirs)), at('dt-tmux-LinkA1'));
    fs.symlinkSync(path.dirname(theirs), at('dt-tmux-LinkB1', uid));
    fs.symlinkSync(theirs, at('dt-tmux-LinkC1', uid, 'default'));
    if (process.platform === 'linux') fs.linkSync(linked, at('dt-tmux-LinkD1', uid, 'default'));
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    fs.writeFileSync(path.join(d, '.dtr-owner'), String(gone));
    fs.utimesSync(d, Date.now() / 1000 - 7200, Date.now() / 1000 - 7200);
    process.env.PATH = `${bin}${path.delimiter}${PATH}`;
    for (let i = 0; i < 10 && fs.existsSync(d); i++) sweep(shared);
    const asked = [...new Set(fs.readFileSync(log, 'utf8').trim().split('\n'))];
    assert.deepEqual(asked, [`-S ${own} kill-server`], 'only its own socket');
    assert.equal(fs.existsSync(d), false, 'the folder is removed');
    assert.deepEqual([theirs, linked].map((f) => fs.lstatSync(f).isSocket()), [true, true], 'what the links led to is still there');
  } finally {
    process.env.PATH = PATH;
    await Promise.all(servers.map((v) => new Promise((resolve) => v.close(resolve))));
    fs.rmSync(shared, { recursive: true, force: true });
  }
});

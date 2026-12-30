// A session's own temp folder is <temp>/dt/<8 hex> (session-bounds@1 §8). What the tests of every session on a
// machine must share stays in <temp>: the port locks (lib/ports.mjs, run.mjs's freeLocks) and the
// compile cache (lib/cli-runner.mjs, run.mjs's pruneCompileCache).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cliRead } from './lib/cli-source.mjs';

const R = await import('./run.mjs');
const testDir = path.dirname(fileURLToPath(import.meta.url));
const lib = (name) => pathToFileURL(path.join(testDir, 'lib', name)).href;
const LOCKS = 'devteam-kit-ports';
const CACHE = 'devteam-kit-compile-cache';
const GONE = 9000093;

// a <temp> of the test's own, by its real path: os.tmpdir() may be a link
const base = (t) => { const b = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dtr-test-root-'))); t.after(() => fs.rmSync(b, { recursive: true, force: true })); return b; };
const envOf = (extra) => { const env = { ...process.env, ...extra }; for (const [k, v] of Object.entries(env)) if (v === undefined) delete env[k]; return env; };
// how a session's folder reaches the tests: as the temp dir, or named by the runner that started them
const WAYS = { TMPDIR: (dir) => ({ TMPDIR: dir, DEVTEAM_TEST_SHARED_TMP: undefined }), DEVTEAM_TEST_SHARED_TMP: (dir) => ({ DEVTEAM_TEST_SHARED_TMP: dir }) };
const OWN = ['dt/0a1b2c3d', 'dt/0a1b2c3d/', 'dt/0a1b2c3d/dt/89abcdef'];
const NOT_OWN = ['.', 'dt', 'dt/0A1B2C3D', 'dt/0a1b2c3', 'dt/0a1b2c3d4', 'xdt/0a1b2c3d', 'dt/0a1b2c3d/x'];
const made = (b, sub) => { const d = path.join(b, sub); fs.mkdirSync(d, { recursive: true }); return sub.endsWith('/') ? `${path.resolve(d)}/` : path.resolve(d); };

// A test process as far as its ports: it claims a block at import, says so, and holds it until its stdin ends.
// pid is where its search for a block starts.
const claims = async (t, env, pid) => {
  const code = `Object.defineProperty(process, 'pid', { value: ${pid} });
    const { LOCK_DIR, PORTS } = await import(${JSON.stringify(lib('ports.mjs'))});
    console.log(JSON.stringify({ LOCK_DIR, PORTS }));
    process.stdin.on('end', () => process.exit(0)).resume();`;
  const c = spawn(process.execPath, ['--input-type=module', '-e', code], { env: envOf(env), stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = new Promise((r) => c.on('close', r));
  const end = () => { c.stdin.end(); return closed; };
  t.after(end);
  let out = '', err = '';
  c.stderr.on('data', (d) => { err += d; });
  await Promise.race([closed, new Promise((r) => c.stdout.on('data', (d) => { out += d; if (out.includes('\n')) r(); }))]);
  assert.match(out, /\n/, err);
  return { ...JSON.parse(out), end };
};

test('ports.mjs keeps its locks in <temp> for a session with a temp folder of its own', async (t) => {
  for (const [way, env] of Object.entries(WAYS)) {
    for (const sub of OWN) {
      const b = base(t);
      const c = await claims(t, env(made(b, sub)), process.pid);
      assert.equal(c.LOCK_DIR, path.join(b, LOCKS), `${way}=<temp>/${sub}`);
      await c.end();
    }
  }
});

test('two sessions with temp folders of their own never get the same ports', async (t) => {
  const b = base(t);
  // both look from the same block on, so a lock the second doesn't see gives it the first one's block
  const one = await claims(t, WAYS.TMPDIR(made(b, 'dt/0a1b2c3d')), process.pid);
  const two = await claims(t, WAYS.TMPDIR(made(b, 'dt/89abcdef')), process.pid);
  const plain = await claims(t, WAYS.TMPDIR(b), process.pid);
  assert.equal(new Set([one.PORTS, two.PORTS, plain.PORTS]).size, 3, `the ports of two sessions and of one without a folder: ${one.PORTS}, ${two.PORTS}, ${plain.PORTS}`);
});

test("run.mjs's freeLocks frees a dead owner's lock in <temp>", (t) => {
  for (const sub of OWN) {
    const b = base(t);
    const dir = made(b, sub);
    fs.mkdirSync(path.join(b, LOCKS));
    fs.writeFileSync(path.join(b, LOCKS, '7.lock'), String(GONE));
    assert.deepEqual(R.freeLocks(dir, [GONE]), [GONE], `the lock is found from <temp>/${sub}`);
    assert.deepEqual(fs.readdirSync(path.join(b, LOCKS)), []);
  }
});

const fill = (dir) => { const d = path.join(dir, CACHE, 'v0-x64-test'); fs.mkdirSync(d, { recursive: true }); for (let i = 0; i < 10; i++) { fs.writeFileSync(path.join(d, `e${i}`), Buffer.alloc(100)); fs.utimesSync(path.join(d, `e${i}`), 1000 + i, 1000 + i); } return d; };
test("run.mjs's pruneCompileCache trims the cache in <temp>, by default to at most 512 MB", (t) => {
  for (const sub of OWN) {
    const b = base(t);
    const dir = made(b, sub);
    const d = fill(b);
    assert.equal(R.pruneCompileCache(dir, 800), 6, `the shared cache is trimmed from <temp>/${sub}`);
    assert.deepEqual(fs.readdirSync(d).sort(), ['e6', 'e7', 'e8', 'e9']);
  }
  // the cap itself, with sparse files
  const b = base(t);
  const d = fill(b);
  const oldest = (size) => { fs.truncateSync(path.join(d, 'e0'), size); fs.utimesSync(path.join(d, 'e0'), 1000, 1000); };
  oldest(512 * 1024 * 1024 - 900);
  assert.equal(R.pruneCompileCache(made(b, 'dt/0a1b2c3d')), 0, '512 MB in all: kept');
  oldest(512 * 1024 * 1024 - 899);
  assert.equal(R.pruneCompileCache(made(b, 'dt/0a1b2c3d')), 1, 'a byte more: trimmed, the oldest first');
});

// The warm runner a test's CLI call goes through, given the folder: where its compile cache is.
const cacheAfterCall = (b, env) => {
  const script = path.join(b, 'hello.mjs');
  fs.writeFileSync(script, 'console.log("hello");\n');
  const code = `import { runNode } from ${JSON.stringify(lib('cli.mjs'))};
    console.log(JSON.stringify(runNode(${JSON.stringify(script)}, [], { env: { PATH: process.env.PATH } })));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: envOf({ ...env, DEVTEAM_TEST_COLD: undefined }), encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).stdout, 'hello\n');
};
const noCache = { skip: !module.enableCompileCache && 'no module.enableCompileCache before Node 22.1' };
test('cli-runner keeps its compile cache in <temp> for a session with a temp folder of its own', noCache, (t) => {
  for (const [way, env] of Object.entries(WAYS)) {
    for (const sub of OWN) {
      const b = base(t);
      const dir = made(b, sub);
      cacheAfterCall(b, env(dir));
      assert.equal(fs.existsSync(path.join(b, CACHE)), true, `${way}=<temp>/${sub}: the cache is in <temp>`);
      assert.equal(fs.existsSync(path.join(dir, CACHE)), false, `${way}=<temp>/${sub}: none in the session's own folder`);
    }
  }
});

test('any other temp folder is used as it is', noCache, async (t) => {
  for (const sub of NOT_OWN) {
    const b = base(t);
    const dir = made(b, sub);
    const c = await claims(t, WAYS.TMPDIR(dir), process.pid);
    assert.equal(c.LOCK_DIR, path.join(dir, LOCKS), `ports.mjs: <temp>/${sub}`);
    await c.end();
    fs.writeFileSync(path.join(dir, LOCKS, '7.lock'), String(GONE));
    assert.deepEqual(R.freeLocks(dir, [GONE]), [GONE], `freeLocks: <temp>/${sub}`);
    fill(dir);
    assert.equal(R.pruneCompileCache(dir, 800), 6, `pruneCompileCache: <temp>/${sub}`);
    fs.rmSync(path.join(dir, CACHE), { recursive: true });
    cacheAfterCall(b, WAYS.TMPDIR(dir));
    assert.equal(fs.existsSync(path.join(dir, CACHE)), true, `cli-runner.mjs: <temp>/${sub}`);
  }
});

test('run.mjs, ports.mjs and cli-runner.mjs have the same rule, and it never gives an empty path', () => {
  const rule = (f) => cliRead(fs.readFileSync, fs, path.join(testDir, f), 'utf8').match(/^(?:export )?(const sharedRoot = .*)$/m)?.[1];
  assert.ok(rule('run.mjs'));
  for (const f of ['lib/ports.mjs', 'lib/cli-runner.mjs']) assert.equal(rule(f), rule('run.mjs'), f);
  assert.equal(R.sharedRoot('/dt/0a1b2c3d'), '/', 'the root, not an empty path');
});

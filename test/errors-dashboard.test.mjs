// POST /api/page-error on a started dashboard (dashRoutesApp in lib/dashboard/hub.mjs): a page's report of its
// own error becomes a line of errors@1. What the line holds is test/errors-server.test.mjs's and the contract's.
//   P1  a report is one line in run/sensors/.errors.jsonl, answered 204
//   P2  who and what is refused, each writing nothing, nor as a failed send
//   P3  a report leaves the kept /api/data build as it is and starts no child; an owner action does both
//   P4  every other POST /api/<name> is still dashRoutesOwner's
// Ports: +0 the dashboard's hub (the dashboard is on a free port)
import { PORTS, bareProject, dashboardOnFreePort, until } from './lib/kit.mjs';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'errors-dashboard-')));
const home = path.join(base, 'home');
fs.mkdirSync(home);
const FILE = 'docs/devteam/run/sensors/.errors.jsonl';
const CHILDREN = path.join(base, 'children.txt');
// In the dashboard's own process alone: each child it starts is a line, with the request it was started for
// ('-' for one of its own timers)
const probe = path.join(base, 'children.mjs');
fs.writeFileSync(probe, `if (process.argv[2] === 'dashboard') {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const { subscribe } = await import('node:diagnostics_channel');
  const { appendFileSync } = await import('node:fs');
  const { syncBuiltinESMExports } = await import('node:module');
  const cp = (await import('node:child_process')).default;
  const asked = new AsyncLocalStorage();
  subscribe('http.server.request.start', ({ request }) => {
    const [what, emit] = [request.method + ' ' + request.url, request.emit];
    asked.enterWith(what);
    request.emit = function (...a) { return asked.run(what, () => emit.apply(this, a)); };
  });
  const note = () => appendFileSync(${JSON.stringify(CHILDREN)}, (asked.getStore() ?? '-') + '\\n');
  const of = (o, k) => { const f = o[k]; o[k] = function (...a) { note(); return f.apply(this, a); }; };
  of(cp.ChildProcess.prototype, 'spawn');
  for (const k of ['spawnSync', 'execFileSync', 'execSync']) of(cp, k);
  syncBuiltinESMExports();
}\n`);

let root, dash, port, own, actions;
before(async () => {
  root = bareProject(base, 'errdash');
  const env = { ...process.env, HOME: home, DEVTEAM_HUB_PORT: String(PORTS), DEVTEAM_DATA_REUSE_MS: '600000', DEVTEAM_DATA_QUICK_MS: '600000', DEVTEAM_DATA_WAIT_MS: '100000', CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex'), NODE_OPTIONS: `--import ${pathToFileURL(probe).href}` };
  ({ dash, port } = await dashboardOnFreePort(root, env));
  own = `http://127.0.0.1:${port}`;
}, { timeout: 300000 });
after(async () => { await dash?.stop(); fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const lines = () => { try { return fs.readFileSync(path.join(root, FILE), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const crash = { kind: 'page-error', view: 'board', class: 'TypeError', message: "Cannot read properties of undefined (reading 'title')" };
// a request as the page sends it; a header given as undefined is left out
function ask(p, { method = 'POST', body = crash, ...headers } = {}) {
  const h = { host: `127.0.0.1:${port}`, origin: own, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers };
  for (const k of Object.keys(h)) if (h[k] === undefined) delete h[k];
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: h, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (c) => { text += c; }).on('end', () => resolve({ status: res.statusCode, text }));
    });
    r.setTimeout(120000, () => r.destroy(new Error(`no answer to ${method} ${p} in 2 minutes`)));
    r.on('error', reject);
    r.end(method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}
const report = (o) => ask('/api/page-error', o);

test('P1 a report is one line in run/sensors/.errors.jsonl, answered 204', async () => {
  const n = lines().length;
  assert.deepEqual(await report(), { status: 204, text: '' });
  const mine = lines().slice(n);
  assert.equal(mine.length, 1, 'one line');
  const { kind, app, view, class: name } = mine[0];
  assert.deepEqual({ kind, app, view, name }, { kind: 'page-error', app: 'dashboard', view: 'board', name: 'TypeError' });
  assert.equal(mine[0].kit, lines().find((l) => l.kind === 'start').kit, 'with the version the dashboard started with');
  assert.equal((await report({ 'x-devteam-person': 'ann@example.com;name=Ann', 'x-devteam-level': 'full' })).status, 204, 'a member with full access');
  assert.equal((await report({ 'x-devteam-grant': 'g-1;owner-act=0;label=Laptop' })).status, 204, "a computer's sign-in, as for a failed send's report");
  assert.equal(lines().length, n + 3);
});

const REFUSED = [
  ['another host', 403, { host: 'example.com', origin: 'http://example.com' }],
  ['another origin', 403, { origin: 'http://example.com' }],
  ['no origin', 403, { origin: undefined }],
  ['a sandboxed frame', 403, { origin: 'null' }],
  ['another site, by Sec-Fetch-Site', 403, { 'sec-fetch-site': 'cross-site' }],
  ['a preview relay', 403, { 'x-devteam-relay': '1' }],
  ['a person who may only view', 403, { 'x-devteam-person': 'ann@example.com;name=Ann', 'x-devteam-level': 'view' }],
  ['a person that is malformed', 403, { 'x-devteam-person': 'ann@example.com' }],
  ["a computer's mark that is malformed", 400, { 'x-devteam-grant': 'g-1' }],
  ['a body that says it is no JSON', 415, { 'content-type': 'text/plain' }],
  ['a body that is not JSON', 400, { body: 'zq' }],
  ['a body that is no report', 400, { body: { kind: 'start' } }],
  ['a body over 64 KB', 413, { body: { ...crash, pad: 'x'.repeat(65536) } }],
];
for (const [what, status, o] of REFUSED) {
  test(`P2 refused, and nothing written: ${what}`, async () => {
    const n = lines().length;
    assert.equal((await report(o)).status, status, what);
    assert.equal(lines().length, n, 'nothing is written');
  });
}

test('P2 a refused report is no failed send either', async () => {
  const failed = () => { try { return fs.readFileSync(path.join(root, 'docs/devteam/run/action-failures.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).action); } catch { return []; } };
  for (const [o, status] of [[{ origin: 'http://example.com' }, 403], [{ 'x-devteam-grant': 'g-1' }, 400], [{ body: 'zq' }, 400]]) assert.equal((await report(o)).status, status);
  // those lines are written after the answer, in the order asked: once an owner action's own refusal is there, any before it is too
  assert.equal((await ask('/api/thread-new', { body: {} })).status, 400);
  await until(() => failed().includes('thread-new'), "the owner action's refusal in run/action-failures.jsonl");
  assert.deepEqual(failed(), ['thread-new'], 'the owner action\'s alone');
});

test('P3 a report leaves the kept /api/data build as it is and starts no child; an owner action does both', { timeout: 300000 }, async () => {
  const built = async () => JSON.parse((await ask('/api/data', { method: 'GET' })).text).generated_at;
  const started = (p) => fs.readFileSync(CHILDREN, 'utf8').split('\n').filter((l) => l === `POST ${p}`).length;
  const first = await built();
  assert.ok(first);
  assert.equal(await built(), first, 'a kept build answers the next read');
  assert.equal((await report()).status, 204);
  assert.equal(await built(), first, 'a report changes nothing the data shows: the same build');
  assert.equal(started('/api/page-error'), 0, 'a report starts no child');
  const r = await ask('/api/thread-new', { body: { title: 'Pricing', text: 'Look at the pricing page' } });
  assert.equal(r.status, 200, r.text);
  assert.ok(started('/api/thread-new') > 0, 'an owner action starts one, and the probe sees it');
  assert.notEqual(await built(), first, 'and its answer makes the kept build stale');
});

test('P4 every other POST /api/<name> is still dashRoutesOwner\'s', async () => {
  const { dashboardActions } = await import(pathToFileURL(path.join(root, 'docs/devteam/scripts/lib/dashboard/routes.mjs')).href);
  const n = lines().length;
  const names = [...Object.keys(dashboardActions().ACTIONS), 'action-failure', 'secret', 'review-draft', 'review-answer', 'pane-answer', 'owner-setting', 'fleet-check'];
  assert.ok(names.length > 20 && !names.includes('page-error'));
  for (const name of names) {
    const r = await ask(`/api/${name}`, { body: {}, origin: undefined, 'sec-fetch-site': undefined });
    assert.equal(r.status, 403, name);
    assert.match(r.text, /owner actions only from this dashboard's own page/, `${name}: refused in dashRoutesOwner's words`);
  }
  for (const near of ['nope', 'page-errors', 'page-error/', 'page-error/x', 'Page-Error']) assert.deepEqual(await ask(`/api/${near}`), { status: 404, text: 'not found' }, near);
  assert.equal((await ask('/api/page-error', { method: 'GET' })).status, 404, 'a read of it is none');
  assert.equal(lines().length, n, 'none of them is a report');
});

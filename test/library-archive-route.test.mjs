// POST /api/artifact/archive?slug= (artifact-archive@1, kit-2184): the Library's Archive and Restore, run
// as the owner's own command. One fixture project and one dashboard shared by the file; each case leaves
// a-one and a-two unarchived. The first case holds test/contracts/artifact-archive.md's examples to the
// contract's own words, the log's schema and (below) what the server really answers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { kit, threadsFixture, dashboardOnFreePort, until, write, REAL_GIT } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const ART = 'docs/devteam/project/artifacts';
const MD = cliRead(fs.readFileSync, fs, path.join(kit, '../../test/contracts/artifact-archive.md'), 'utf8');
const EX = Object.fromEntries([...MD.matchAll(/^Example `([a-z-]+)`:\n\n```json\n([\s\S]*?)\n```$/gm)].map(([, name, text]) => [name, JSON.parse(text)]));

let F;
let d;
let base;
let gate;
before(async () => {
  F = threadsFixture('archive-route');
  for (const s of ['a-one', 'a-two']) {
    write(path.join(F.old, ART, s, 'artifact.json'), JSON.stringify({ v: 1, title: `Title ${s}`, summary: 'A page to point at', by: 'supervisor', for: [] }));
    write(path.join(F.old, ART, s, 'index.html'), '<!doctype html><html><body><p>a page</p></body></html>');
  }
  F.g(['add', '-A', ART], F.old);
  F.g(['commit', '-qm', 'artifacts'], F.old);
  F.g(['push', '-q', 'origin', 'HEAD:main'], F.old);
  const wt = path.join(F.old, '.worktrees', 'arch-draft');
  F.g(['worktree', 'add', '-q', '--detach', wt], F.old);
  write(path.join(wt, ART, 'd-new', 'artifact.json'), JSON.stringify({ v: 1, title: 'A draft', summary: 'Not on main', by: 'supervisor', for: [] }));
  write(path.join(wt, ART, 'd-new', 'index.html'), '<!doctype html><html><body><p>a draft</p></body></html>');
  // a git ahead of the real one on the dashboard's PATH, which its owner children inherit: while the
  // file `gate` is there, an owner child's read of main's artifacts says it is waiting (gate.<pid>) and
  // waits for the gate to go, for 60 s at most
  const shim = path.join(F.base, 'git-gate');
  gate = path.join(F.base, 'gate');
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\ncase " $* " in *" ls-tree "*":${ART} "*) if [ -e "${gate}" ]; then : > "${gate}.$$"; i=0; while [ -e "${gate}" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i + 1)); done; fi ;; esac\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
  // every project counts as slow here, so a read is answered from the kept data unless the press marked it
  // stale; on a quick one the log's watch would refresh it too, and hide a press that didn't
  d = await dashboardOnFreePort(F.old, { ...F.env({ DEVTEAM_DATA_QUICK_MS: '0', DEVTEAM_DATA_WAIT_MS: '60000' }), PATH: `${shim}${path.delimiter}${process.env.PATH}` });
  base = `http://127.0.0.1:${d.port}`;
});
after(async () => { await d?.dash.stop(); F?.done(); });

// a request as the page sends it; a header given null is not sent
function ask(route, { method = 'POST', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: d.port, method, path: route, headers: Object.fromEntries(Object.entries({ Origin: base, 'Content-Type': 'application/json', ...headers }).filter(([, v]) => v !== null)) }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json, text }); });
    });
    r.on('error', reject);
    r.end(body ?? undefined);
  });
}
const press = (slug, archived, o = {}) => ask(`/api/artifact/archive?slug=${slug}`, { body: JSON.stringify({ archived }), ...o });
const lines = () => fs.readdirSync(F.logDir).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(F.logDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((l) => l.type === 'artifact');
const inData = async (slug) => (await ask('/api/data', { method: 'GET' })).json.library.artifacts.find((a) => a.slug === slug && a.at === 'main');

test('K1: every example of the contract parses, and says what its tables say', () => {
  assert.deepEqual(Object.keys(EX).sort(), ['busy', 'done', 'failed', 'lists', 'none', 'question', 'request', 'via-cleanup', 'via-goal', 'via-owner', 'via-supervisor']);
  assert.equal(MD.match(/^```json$/gm).length, Object.keys(EX).length, 'every json block is a named example');
  assert.equal(typeof EX.request.archived, 'boolean');
  for (const why of ['none', 'busy', 'failed']) {
    assert.deepEqual(Object.keys(EX[why]), ['why', 'words'], why);
    assert.equal(EX[why].why, why);
  }
  const L = EX.lists;
  assert.deepEqual(Object.keys(L), ['offer', 'unnamed', 'waiting', 'unsettled']);
  for (const [list, keys] of [['offer', ['slug', 'title', 'shipped']], ['unnamed', ['slug', 'title']], ['waiting', ['slug', 'title', 'reason']]]) {
    assert.ok(L[list].length, list);
    for (const r of L[list]) assert.deepEqual(Object.keys(r), keys, list);
  }
  for (const s of L.offer.flatMap((r) => r.shipped)) {
    assert.match(s.ref, /^(goal|feature|ticket):./);
    assert.ok(s.title && (s.ref.startsWith('ticket:') ? ['merged', 'elsewhere'] : ['met']).includes(s.how), JSON.stringify(s));
  }
  assert.deepEqual(Object.keys(L.unsettled), ['id', 'state']);
  assert.ok(['corrected', 'started', 'answered', 'open'].includes(L.unsettled.state));
  if (L.unsettled.state === 'open') assert.ok(L.waiting.some((r) => r.reason === 'a question about it is open'), 'a page the open question names is waiting');
  const slugs = [...L.offer, ...L.unnamed, ...L.waiting].map((r) => r.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'an artifact is in one list');
});

test('K2: the contract\'s cleanup question is a line the log takes, with no default, its artifacts in links and no id in its words', () => {
  const Q = EX.question;
  const r = F.checkWith(['supervisor', Q]);
  assert.equal(r.status, 0, r.said);
  assert.deepEqual([Q.kind, Q.class, Q.recommendation, Q.choices.map((c) => c.label)], ['owner-decision', 'artifact-archive', 'Archive them', ['Archive them', 'Keep them']]);
  assert.ok(Q.no_default && !('default' in Q) && !('deadline' in Q), 'no default');
  assert.ok(Q.links.length && Q.links.length <= 10 && Q.links.every((l) => l.artifact && l.at === 'main' && l.title.length <= 80 && Q.question.includes(l.title)), 'one link for each artifact');
  for (const s of [Q.question, Q.context, Q.no_default]) {
    assert.doesNotMatch(s, /\b[a-z]-\d{8}-|\bdevteam\.mjs\b|--[a-z]|project\//, s);
    for (const l of Q.links) assert.ok(!s.includes(l.artifact), `no slug in: ${s}`);
  }
});

test('P1: archiving a landed artifact answers as the contract says, logs one line by the owner and shows in the next /api/data; restoring it undoes it', async () => {
  const n = lines().length;
  assert.equal((await inData('a-one')).archived, undefined, 'control: not archived');
  const up = await press('a-one', EX.request.archived);
  assert.equal(up.status, 200, up.text);
  assert.deepEqual(up.json, EX.done);
  let l = lines().slice(n);
  assert.deepEqual(l.map((x) => [x.id, x.by, x.channel, x.archived, x.goal]), [['artifact:a-one', 'owner', 'dashboard', true, null]], 'one line, the owner\'s');
  assert.deepEqual((await inData('a-one')).archived, { at: l[0].at, by: 'owner', goal: null, via: 'owner' }, 'the next /api/data shows it');
  const down = await press('a-one', false);
  assert.equal(down.status, 200, down.text);
  assert.deepEqual(down.json, { ok: true, archived: false });
  l = lines().slice(n);
  assert.deepEqual(l.map((x) => [x.by, x.archived]), [['owner', true], ['owner', false]], 'one more line');
  assert.equal((await inData('a-one')).archived, undefined, 'the next /api/data shows it back');
});

test('P2: a person\'s press is the owner\'s line, and the dashboard\'s own log says who pressed', async () => {
  const headers = { 'x-devteam-person': 'p-ana;name=Ana', 'x-devteam-level': 'full' };
  assert.equal((await press('a-one', true, { headers })).status, 200);
  assert.equal(lines().at(-1).by, 'owner');
  const said = cliRead(fs.readFileSync, fs, path.join(F.old, 'docs/devteam/run/dashboard.log'), 'utf8');
  assert.match(said, /artifact archive a-one \(p-ana\): done$/m);
  assert.equal((await press('a-one', false)).status, 200);
});

test('P3: after the owner\'s press, the supervisor\'s restore is refused, and a line of theirs changes nothing', async () => {
  assert.equal((await press('a-two', true)).status, 200);
  const was = (await inData('a-two')).archived;
  const n = lines().length;
  assert.match(F.fails(['artifact', 'restore', 'a-two'], F.SUP), /the owner archived it/);
  assert.equal(lines().length, n, 'the refusal wrote nothing');
  F.hand('supervisor', { type: 'artifact', op: 'set', id: 'artifact:a-two', archived: false, goal: null, reason: null }, 0);
  const row = JSON.parse(F.sup(['artifacts', '--json'])).find((a) => a.slug === 'a-two' && a.at === 'main');
  assert.deepEqual(row.archived, was, 'the owner\'s word stands');
  assert.equal((await press('a-two', false)).status, 200);
});

// each sends a body that would be refused too (400 or 413), so its status shows the guard ran first
for (const [name, status, headers] of [
  ['G1 another origin', 403, { Origin: 'http://127.0.0.1:1' }],
  ['G2 no origin', 403, { Origin: null }],
  ['G3 a view-only person', 403, { 'x-devteam-person': 'p-vic;name=Vic', 'x-devteam-level': 'view' }],
  ['G4 a bad person header', 403, { 'x-devteam-person': 'not a person' }],
  ['G5 a computer\'s sign-in, which posts to threads only', 403, { 'x-devteam-grant': 'g-1;owner-act=1;label=laptop' }],
  ['G6 a wrong content type', 415, { 'Content-Type': 'text/plain' }],
  ['G7 a wrong Host, with an origin that matches it', 403, { Host: 'elsewhere.test', Origin: 'http://elsewhere.test' }],
  ['G8 a cross-site request', 403, { 'Sec-Fetch-Site': 'cross-site' }],
  ['G9 a repeated person header', 403, { 'x-devteam-person': ['p-ana;name=Ana', 'p-ana;name=Ana'], 'x-devteam-level': 'full' }],
]) {
  test(`${name} is ${status} before the body is read, and logs no line`, async () => {
    const n = lines().length;
    for (const body of ['{"archived":true}', 'not json', JSON.stringify({ archived: true, pad: 'x'.repeat(2048) })]) {
      const r = await press('a-one', true, { headers, body });
      assert.equal(r.status, status, `${name}: ${body.slice(0, 20)}`);
    }
    assert.equal(lines().length, n, `${name}: no line`);
  });
}

// the server refuses a wrong Host before any route runs, so G7 holds even if the route skips the guard:
// this hands the route such a request itself, with a right Host as the control
test('G10 the route asks the guard about the Host itself, and a wrong one is 403 with nothing run', async () => {
  const { canvasLibraryRoutes } = await import(pathToFileURL(path.join(kit, 'scripts/lib/dashboard/hub.mjs')).href);
  const at = async (okHost) => {
    const got = { status: null, ran: 0 };
    const D = {
      canvasPost: (_, q) => (q.okHost ? null : 403),
      send: (_, status) => { got.status = status; },
      runAction: async () => { got.ran += 1; return { ok: true, stderr: '' }; },
      log: () => {},
    };
    const req = Object.assign(Readable.from([Buffer.from('{"archived":true}')]), { method: 'POST', headers: {}, rawHeaders: [] });
    await canvasLibraryRoutes(D, req, {}, { okHost, u: new URL('http://x/api/artifact/archive?slug=a-one') });
    return got;
  };
  assert.deepEqual(await at(true), { status: 200, ran: 1 }, 'control: a right Host goes through');
  assert.deepEqual(await at(false), { status: 403, ran: 0 });
});

test('B1: a body over 1,024 bytes is 413, one of 1,024 is read', async () => {
  const n = lines().length;
  const sized = (bytes) => { const b = JSON.stringify({ archived: true, pad: '' }); return b.replace('""', `"${'x'.repeat(bytes - b.length)}"`); };
  assert.equal(sized(1024).length, 1024);
  assert.equal((await press('a-one', true, { body: sized(1025) })).status, 413);
  // the same with no length given, and never finished: answered at once, not when the client ends
  const status = await new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: d.port, method: 'POST', path: '/api/artifact/archive?slug=a-one', headers: { Origin: base, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, (res) => { res.resume(); resolve(res.statusCode); r.destroy(); });
    const t = setTimeout(() => { r.destroy(); resolve('no answer in 20 s'); }, 20000);
    r.on('close', () => clearTimeout(t));
    r.on('error', (e) => (e.code === 'ECONNRESET' ? null : reject(e)));
    r.write(sized(1025).slice(0, -2) + 'xx');
  });
  assert.equal(status, 413, 'with no length');
  assert.equal(lines().length, n, 'no line');
  assert.equal((await press('no-such', true, { body: sized(1024) })).status, 404, '1,024 bytes pass the cap');
});

test('B2: a body that isn\'t JSON, or has no boolean archived, is 400', async () => {
  const n = lines().length;
  for (const body of ['', 'not json', 'null', '[]', '"x"', '{}', '{"archived":"true"}', '{"archived":1}', '{"archived":null}']) assert.equal((await press('a-one', true, { body })).status, 400, body);
  assert.equal(lines().length, n, 'no line');
});

test('B3: any method but POST is 404', async () => {
  for (const method of ['GET', 'PUT', 'PATCH']) assert.equal((await press('a-one', true, { method, body: method === 'GET' ? null : '{"archived":true}' })).status, 404, method);
});

test('B4: a request cut off before its stated length is not a press', async () => {
  const n = lines().length;
  const r = http.request({ host: '127.0.0.1', port: d.port, method: 'POST', path: '/api/artifact/archive?slug=a-one', headers: { Origin: base, 'Content-Type': 'application/json', 'Content-Length': 400 } });
  r.on('error', () => {});
  await new Promise((resolve) => { r.write(JSON.stringify({ archived: true }), resolve); });
  // an answer to a later request says the server has read what came before it: the part, then the cut
  assert.equal((await inData('a-one')).archived, undefined);
  r.destroy();
  assert.equal((await inData('a-one')).archived, undefined);
  // taken as a press, the cut request would hold the slug now (409 busy) or have its line in the log
  const real = await press('a-one', true);
  assert.equal(real.status, 200, real.text);
  assert.equal(lines().length, n + 1, 'one line, the real press\'s');
  assert.equal((await press('a-one', false)).status, 200);
});

test('N1: a slug that isn\'t on main is 404 none, a draft\'s and a malformed one too', async () => {
  const n = lines().length;
  for (const slug of ['no-such', 'd-new', 'Bad_slug', '', '..', '--owner', 'a%2Fb']) {
    const r = await press(slug, true);
    assert.equal(r.status, 404, `${slug}: ${r.text}`);
    assert.deepEqual(r.json, EX.none, slug);
  }
  assert.deepEqual((await ask('/api/artifact/archive', { body: '{"archived":true}' })).json, EX.none, 'no slug');
  assert.equal(lines().length, n, 'no line');
});

test('N2: a press while one on that slug runs is 409 busy, and another slug\'s isn\'t', async () => {
  const n = lines().length;
  fs.writeFileSync(gate, '');
  let one, two;
  try {
    one = press('a-one', true);
    await until(() => fs.readdirSync(F.base).some((f) => f.startsWith('gate.')), 'the first press to be running');
    const r = await press('a-one', false);
    assert.equal(r.status, 409, r.text);
    assert.deepEqual(r.json, EX.busy);
    two = press('a-two', true);
  } finally { fs.rmSync(gate, { force: true }); }
  assert.deepEqual([(await one).status, (await two).status], [200, 200], 'both slugs\' own presses go through');
  assert.equal(lines().length, n + 2, 'the busy press wrote nothing');
  for (const s of ['a-one', 'a-two']) assert.equal((await press(s, false)).status, 200, `${s}: no longer busy`);
});

test('N3: a press the command refuses is 409 failed, in plain words, and logs no line', async () => {
  const n = lines().length;
  const r = await press('a-one', false);
  assert.equal(r.status, 409, r.text);
  assert.deepEqual(r.json, EX.failed);
  for (const why of ['none', 'busy', 'failed']) assert.doesNotMatch(EX[why].words, /devteam|--|\bslug\b|artifact (archive|restore)|exit|a-one/, why);
  assert.equal(lines().length, n, 'no line');
});

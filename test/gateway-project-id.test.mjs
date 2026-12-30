// A project's address on a box is https://<box>/<id>/<view> (project-ids@1 in cloud/gateway.mjs): the id is the
// gateway's own, kept in its state file against the project's folder, so a rename keeps it. A real gateway on
// box.localhost, a stand-in hub that lists the projects, and test/fixtures/dashboard-frame-fake.html as each
// project's dashboard; the later tests drive the built hub in headless Chrome, and the last asks its own module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { testDir } from './lib/kit.mjs';
import { canDrive, openChrome } from './lib/chrome.mjs';
import { HUB, P, authenticator, gateway, kit, listenSoon } from './lib/kit-1211-gateway.mjs';
import { cliRead } from './lib/cli-source.mjs';

const G = await import('../cloud/gateway.mjs');
const ID = /^p-[a-z2-7]{8}$/;
const A = 'p-aaaaaaaa';
const B = 'p-bbbbbbbb';
const CHROME = { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 };
const FAKE = cliRead(fs.readFileSync, fs, path.join(testDir, 'fixtures', 'dashboard-frame-fake.html'), 'utf8');
const row = (name, port, over = {}) => ({ devteam: 1, name, root: `/srv/${name}`, port, kit: 'v0.70.0', viewer: 1, inbox: 0, threads: { you: 0, waiting: 0, ready: 0 }, fleet: { mode: 'run', workers: 1 }, pulse: { state: 'moving', blocking: null, working: 1, last_activity: new Date().toISOString(), activity: Array(84).fill(0), activity_of: 'commits', attention: [], open_tickets: 2, done_tickets: 1, blocked_tickets: 0, goals_open: 1, goal: null }, ...over });

async function until(f, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) assert.fail(`timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 100)); }
}

// A claimed gateway, with the ids given already in its state file, and a stand-in hub listing F.list.
async function box(t, name, { list, projects = null, extra = {} }) {
  const F = { list, raw: null, hold: null, threads: [] };
  const hub = http.createServer(async (q, s) => {
    const at = q.url.split('?')[0];
    if (at === '/instances.json') await F.hold;
    const body = at === '/instances.json' ? { hub: 1, kit: 'v0.70.0', instances: F.list } : at === '/operator/threads' ? { threads: F.threads, operator: { state: 'running', can_start: false, box: true } } : null;
    s.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    s.end(at === '/instances.json' && F.raw ? F.raw : JSON.stringify(body ?? {}));
  });
  await listenSoon(hub, HUB);
  t.after(() => new Promise((r) => { hub.closeAllConnections?.(); hub.close(() => r()); }));
  F.gw = await gateway(name, extra);
  t.after(() => new Promise((r) => { F.gw.g.server.closeAllConnections?.(); F.gw.close().then(r); }));
  assert.equal((await F.gw.claim(authenticator())).status, 200);
  F.state = () => JSON.parse(cliRead(fs.readFileSync, fs, path.join(F.gw.dir, 'state.json'), 'utf8'));
  if (projects) fs.writeFileSync(path.join(F.gw.dir, 'state.json'), JSON.stringify({ ...F.state(), projects }));
  F.rows = async () => Object.fromEntries((await F.gw.req('GET', '/instances.json')).json.instances.map((x) => [x.root, x]));
  F.nav = (route) => F.gw.req('GET', route, { headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } });
  return F;
}
// a stand-in for the built hub, for the tests that read only which page answered
function hubDir(t) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'devteam-hub-page-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>devteam</title>the hub page');
  fs.writeFileSync(path.join(dir, 'csp-hashes.json'), JSON.stringify({ v: 1, pages: { '/': [] } }));
  return dir;
}
const seeded = { [A]: { root: '/srv/alpha', names: ['old-alpha', 'alpha'] }, [B]: { root: '/srv/beta', names: ['beta'] } };

test('each project has an id of the box\'s own, which a rename and a restart keep', async (t) => {
  const F = await box(t, 'ids', { list: [row('alpha', P, { id: 'p-forged22', was: ['beta'] }), row('beta', P + 1)] });
  const one = await F.rows();
  assert.match(String(one['/srv/beta'].id), ID, 'every row carries an id');
  assert.match(String(one['/srv/alpha'].id), ID);
  assert.notEqual(one['/srv/alpha'].id, 'p-forged22', 'the gateway\'s id, never the one the row came with');
  assert.deepEqual(one['/srv/alpha'].was, [], 'no former name yet, and not the ones it came with');
  assert.notEqual(one['/srv/alpha'].id, one['/srv/beta'].id, 'two projects never share an id');
  F.list = [row('renamed', P, { root: '/srv/alpha' }), row('beta', P + 1)];
  const two = await F.rows();
  assert.equal(two['/srv/alpha'].id, one['/srv/alpha'].id, 'a rename keeps the id');
  assert.deepEqual(two['/srv/alpha'].was, ['alpha'], 'and the former name is remembered');
  // a restart: another gateway on the same disk
  const again = G.createGateway({ publicUrl: F.gw.publicUrl, dir: F.gw.dir, log: () => {} });
  await new Promise((r) => again.server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { again.server.closeAllConnections?.(); again.server.close(r); }));
  const said = await new Promise((ok, no) => {
    http.get({ host: '127.0.0.1', port: again.server.address().port, path: '/instances.json', headers: { host: new URL(F.gw.publicUrl).host, cookie: F.gw.jar() } }, (r) => {
      let b = '';
      r.on('data', (x) => { b += x; }).on('end', () => ok({ status: r.statusCode, body: b }));
    }).on('error', no);
  });
  assert.equal(said.status, 200, 'the second gateway answers');
  const three = Object.fromEntries(JSON.parse(said.body).instances.map((x) => [x.root, x.id]));
  assert.deepEqual(three, { '/srv/alpha': one['/srv/alpha'].id, '/srv/beta': one['/srv/beta'].id }, 'after a restart, the same ids');
  assert.deepEqual(Object.keys(F.state().projects).sort(), [one['/srv/alpha'].id, one['/srv/beta'].id].sort(), 'a restart makes no new id');
});

test('ids are bounded: at most 500 kept, the first given goes first and never a listed one; a root on two ports has one id', async (t) => {
  const old = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`p-${[...String(i).padStart(8, '0')].map((c) => 'abcdefghij'[c]).join('')}`, { root: `/old/${i}`, names: [`old-${i}`] }]));
  const first = Object.keys(old)[0];
  const F = await box(t, 'bound', { list: [row('old-0', P, { root: '/old/0' }), row('fresh', P + 1), row('low', P + 2, { root: '/srv/two' }), row('high', P + 3, { root: '/srv/two' }), row('off', 1, { id: 'p-forged22' })], projects: old });
  const list = (await F.gw.req('GET', '/instances.json')).json.instances;
  const at = Object.fromEntries(list.map((x) => [x.port, x]));
  assert.match(String(at[P + 1].id), ID, 'a new project has an id with the store full');
  assert.equal(at[P].id, first, 'a listed project keeps its id, however old');
  assert.equal(at[P + 2].id, at[P + 3].id, 'one folder on two ports has one id');
  assert.equal(Object.hasOwn(at[1], 'id'), false, 'a row off the port block has none, and not the one it came with');
  const kept = F.state().projects;
  assert.equal(Object.keys(kept).length, 500, 'at most 500 kept');
  assert.deepEqual([kept[Object.keys(old)[1]], kept[Object.keys(old)[2]]], [undefined, undefined], 'the first given, not listed, went first');
  assert.deepEqual(Object.values(kept).find((x) => x.root === '/srv/two').names, ['low'], 'named as the lowest port names it');
});

test('/<id> and /<id>/<view> are the hub page; an id the box never gave is not found', async (t) => {
  const F = await box(t, 'id-page', { list: [row('alpha', P)], projects: seeded, extra: { hubApp: hubDir(t) } });
  for (const at of [`/${A}`, `/${A}/`, `/${A}/goals`, `/${A}/progress/changelog?th=open&p=goal%2Fg-1`]) {
    const r = await F.nav(at);
    assert.equal(r.status, 200, `${at} answers`);
    assert.match(r.body, /the hub page/, `${at} is the hub page`);
  }
  assert.equal((await F.nav(`/${B}/goals`)).status, 200, 'a project not running now keeps its address');
  assert.equal((await F.nav('/p-cccccccc/goals')).status, 404, 'an id the box never gave');
  // signed out: sign-in, and back to the whole address
  const out = await F.gw.req('GET', `/${A}/goals?p=goal%2Fg-1`, { cookie: '', headers: { 'sec-fetch-mode': 'navigate' } });
  assert.equal(out.headers.location, `${F.gw.publicUrl}/auth/login?next=${encodeURIComponent(`${F.gw.publicUrl}/${A}/goals?p=goal%2Fg-1`)}`);
});

// the gateway's own first segments that a project may be named after (a sample of each list they come from)
const OWN = ['mcp', 'healthz', 'sw.js', 'w', 'auth', 'index.html'];
test('/<name>/<view>, by a current or a former name, redirects to the id\'s address with the rest kept', async (t) => {
  const F = await box(t, 'names', { list: [row('alpha', P), row('twin', P + 1, { root: '/srv/t1' }), row('twin', P + 2, { root: '/srv/t2' }), row('dev', P + 3), row('My App', P + 4), row('reborn', P + 5), ...OWN.map((n, i) => row(n, P + 6 + i))], projects: { ...seeded, 'p-ffffffff': { root: '/srv/gone', names: ['reborn', 'gone'] }, 'p-gggggggg': { root: '/srv/reborn', names: ['reborn'] }, 'p-dddddddd': { root: '/srv/dev', names: ['dev'] }, 'p-eeeeeeee': { root: '/srv/My App', names: ['My App'] } }, extra: { hubApp: hubDir(t) } });
  for (const [from, to] of [
    ['/alpha/goals/met?th=open&p=goal%2Fg-1', `/${A}/goals/met?th=open&p=goal%2Fg-1`],
    ['/alpha', `/${A}`],
    ['/old-alpha/board?q=a%2Fb', `/${A}/board?q=a%2Fb`],
    ['/My%20App/goals', '/p-eeeeeeee/goals'],
    ['/reborn/goals', '/p-gggggggg/goals'],
  ]) {
    const r = await F.nav(from);
    assert.deepEqual([r.status, r.headers.location], [302, to], from);
  }
  const head = await F.gw.req('HEAD', '/alpha/goals');
  assert.deepEqual([head.status, head.headers.location], [302, `/${A}/goals`], 'a HEAD too');
  for (const n of [...OWN, 'dev']) for (const at of [`/${n}`, `/${n}/goals`]) {
    assert.doesNotMatch(String((await F.nav(at)).headers.location), /^\/p-/, `${at} is the gateway's own`);
  }
  assert.equal((await F.nav('/twin/goals')).status, 404, 'a name two projects share goes nowhere');
  assert.equal((await F.nav('/%E0%A4%A/goals')).status, 404, 'a segment that does not decode');
  assert.equal((await F.gw.req('GET', '/alpha/goals', { cookie: '' })).status, 401, 'signed out, a name says nothing');
});

// the service worker's two handlers as they were before ids: it runs until the browser takes the new one
const OLD_WORKER = `self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'devteam: new in the Inbox', { body: d.body, tag: d.tag, data: { url: d.url || '/' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, self.location.origin);
  e.waitUntil((async () => {
    const hub = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => ['/', '/index.html'].includes(new URL(c.url).pathname));
    if (!hub) return self.clients.openWindow(url.href);
    try { await hub.focus(); } catch {}
    hub.postMessage({ hash: url.hash });
  })());
});`;
test('a click on a notification opens the project\'s address in the hub tab already open', async (t) => {
  const F = await box(t, 'click', { list: [] });
  const code = (await F.gw.req('GET', '/sw.js')).body;
  const payload = G.inboxNews({}, [{ ...row('beta', P), inbox: 1, id: B }], [P]).messages[0];
  const hears = { hash: '#beta', url: `/${B}` };
  for (const [open, worker, posted, opened] of [[`/${A}/goals`, code, hears, null], ['/', code, hears, null], [null, code, null, `/${B}`], ['/', OLD_WORKER, { hash: '#beta' }, null]]) {
    const did = { opened: [], posted: [], focused: 0 };
    const on = {};
    const origin = 'https://box.example';
    const client = (at) => ({ url: `${origin}${at}`, focus: async () => { did.focused++; }, postMessage: (m) => did.posted.push({ at, m }) });
    const self = { location: { origin }, addEventListener: (n, f) => { on[n] = f; }, skipWaiting() {}, registration: { showNotification: async (title, o) => { did.shown = o; } }, clients: { claim: async () => {}, matchAll: async () => [client('/dev/'), ...(open ? [client(open)] : [])], openWindow: async (x) => { did.opened.push(x); } } };
    vm.runInNewContext(worker, { self, URL });
    let done = null;
    on.push({ data: { json: () => payload }, waitUntil: (x) => { done = x; } });
    await done;
    on.notificationclick({ notification: { close() {}, data: did.shown.data }, waitUntil: (x) => { done = x; } });
    await done;
    assert.deepEqual(did.opened, opened ? [`${origin}${opened}`] : [], open ? `no second window beside the hub at ${open}` : 'with no hub open, one window at the address');
    assert.deepEqual(did.posted.map((x) => ({ at: x.at, ...x.m })), posted ? [{ at: open, ...posted }] : [], `the hub tab, and no other page, hears where to go${worker === code ? '' : ', from the old worker as before'}`);
  }
});

// ----- the built hub, in Chrome -----
async function rig(t, name) {
  const F = await box(t, name, { list: [row('alpha', P + 5), row('beta', P + 6)], projects: seeded, extra: { hubApp: path.join(kit, 'apps', 'hub') } });
  // framed by the hub on loopback, as a dashboard says it; the gateway names the box there instead
  for (const port of [P + 5, P + 6]) {
    const s = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': `frame-ancestors http://127.0.0.1:${HUB}` }); r.end(FAKE); });
    await listenSoon(s, port);
    t.after(() => new Promise((r) => { s.closeAllConnections?.(); s.close(() => r()); }));
  }
  // a browser of its own each time: another device, signed in
  F.device = async (at) => {
    const chrome = await openChrome();
    let shut = false;
    const close = async () => { if (!shut) { shut = true; await chrome.close(); } };
    t.after(close);
    const p = await chrome.newPage();
    await p.send('Page.enable');
    await p.send('Runtime.enable');
    await p.send('Network.enable');
    const [k, v] = F.gw.jar().split(/=(.*)/s);
    for (const at_ of [F.gw.publicUrl, F.gw.term, F.gw.inst('alpha'), F.gw.inst('beta'), F.gw.inst('renamed')]) await p.send('Network.setCookie', { name: k, value: v, url: `${at_}/` });
    p.until = (what, expr) => until(() => p.ev(expr).catch(() => false), what, 30000);
    p.at = () => p.ev('location.pathname + location.search + location.hash');
    p.shuts = close;
    await p.send('Page.navigate', { url: `${F.gw.publicUrl}${at}` });
    await p.until('the hub, loaded', `document.title === 'devteam' && typeof select === 'function' && document.querySelectorAll('#tabs [role=tab]').length >= 3`);
    return p;
  };
  F.alpha = F.gw.inst('alpha');
  F.beta = F.gw.inst('beta');
  // the frame's own hash; until it can be read, why not
  F.view = (p, origin) => p.evIn(origin, 'location.hash').catch((e) => { p.why = e.message; return null; });
  return F;
}
const tab = (name) => `[...document.querySelectorAll('#tabs [role=tab]')].find((x) => x.textContent.startsWith(${JSON.stringify(name)}))`;
const VIEW = 'goals?th=open&p=goal%2Fg-1';

test('an old /#<name>/<view> opens that view, and the address becomes /<id>/<view>', CHROME, async (t) => {
  const F = await rig(t, 'old-hash');
  const p = await F.device(`/#alpha/${VIEW}`);
  await until(async () => (await F.view(p, F.alpha)) === `#${VIEW}`, 'alpha at the view the old link names');
  await until(async () => (await p.at()) === `/${A}/${VIEW}`, `the address /${A}/${VIEW}`);
  // by a former name too, typed over the page
  await p.ev(`location.hash = '#old-alpha/board', true`);
  await until(async () => (await p.at()) === `/${A}/board`, 'a former name, rewritten');
  await p.ev(`location.hash = '#nobody/goals', true`);
  await until(async () => (await p.at()) === `/${A}/board`, 'a hash that names nothing is dropped');
  await p.send('Page.navigate', { url: `${F.gw.publicUrl}/${B}#alpha/goals` });
  await until(async () => (await p.at()) === `/${A}/goals`, "a path and a project's hash, loaded: the hash wins");
});

test('a project chosen in the hub is at /<id>/<view>; that address opens the same view on another device; Back keeps the hub', CHROME, async (t) => {
  const F = await rig(t, 'chosen');
  const p = await F.device('/');
  await p.ev(`${tab('alpha')}.click(), window.__same = true`);
  await until(async () => (await F.view(p, F.alpha)) !== null, "alpha's frame");
  await p.evIn(F.alpha, `location.hash = '#${VIEW}', true`);
  await until(async () => (await p.at()) === `/${A}/${VIEW}`, `the address /${A}/${VIEW}`);
  await p.ev(`${tab('beta')}.click(), true`);
  await until(async () => (await p.at()).startsWith(`/${B}/`), "beta's address");
  await p.ev('history.back(), true');
  await until(async () => (await p.at()) === `/${A}/${VIEW}`, "Back, at alpha's address");
  assert.equal(await p.ev(`${tab('alpha')}.getAttribute('aria-selected')`), 'true', "Back, on alpha's tab");
  await p.ev(`${tab('Overview')}.click(), true`);
  await until(async () => (await p.at()) === '/#overview', 'the Overview keeps its address');
  assert.equal(await p.ev('window.__same'), true, 'one page throughout: no reload');
  // after a reload the frames and their kept views are gone: Back opens the entry's own, read from its path
  await p.send('Page.reload', {});
  await p.until('the hub, reloaded', `window.__same === undefined && typeof select === 'function' && ${tab('alpha')}`);
  await p.ev('history.back(), true');
  await until(async () => (await F.view(p, F.alpha)) === `#${VIEW}`, 'Back after a reload, at the view');
  assert.equal(await p.at(), `/${A}/${VIEW}`, 'at its address');
  await p.shuts();
  const q = await F.device(`/${A}/${VIEW}`);
  await until(async () => (await F.view(q, F.alpha)) === `#${VIEW}`, 'the same view on another device');
  assert.equal(await q.at(), `/${A}/${VIEW}`, 'at the same address');
});

test('Copy link in a framed dashboard copies /<id>/<view>', CHROME, async (t) => {
  const F = await rig(t, 'copied');
  const p = await F.device('/#alpha/goals');
  const base = await until(() => p.evIn(F.alpha, 'window.__base()').catch(() => null), 'the base the hub sends its frame');
  assert.equal(base, `${F.gw.publicUrl}/${A}/`, 'the base Copy link adds the view to');
});

test('the Overview\'s links to a project give its /<id>/<view>; a bare /<id> opens the project', CHROME, async (t) => {
  const F = await rig(t, 'overview');
  F.list[0].fleet = { mode: 'run', workers: 1, goals: { run: 1, drain: 0, park: 1 } };
  const p = await F.device('/#overview');
  const card = `document.querySelector('.ov-card[data-root="/srv/alpha"]')`;
  for (const [what, sel, view] of [['the Inbox count', '[data-k="/srv/alpha:inbox"]', 'overview?th=inbox'], ['the fleet pill', '.held-pill', 'goals'], ['the name', '.ov-name', 'goals']]) {
    await p.ev(`${tab('Overview')}.click(), true`);
    await p.until(`${what} on the card`, `!!${card}?.querySelector(${JSON.stringify(sel)})`);
    await p.ev(`${card}.querySelector(${JSON.stringify(sel)}).click(), true`);
    await until(async () => (await p.at()) === `/${A}/${view}`, `${what}: the address /${A}/${view}`);
    await until(async () => (await F.view(p, F.alpha)) === `#${view}`, `${what}: alpha at ${view}`);
  }
  await p.shuts();
  const q = await F.device(`/${B}`);
  await until(async () => (await F.view(q, F.beta)) !== null, "a bare /<id>: beta's frame");
  assert.equal(await q.ev(`${tab('beta')}.getAttribute('aria-selected')`), 'true', "on beta's tab");
});

test('a notification\'s message opens its project in the open hub, with no reload, and keeps the view of one already open', CHROME, async (t) => {
  const F = await rig(t, 'message');
  const p = await F.device('/#overview');
  // what the service worker posts: the address, and the hash a hub page from before ids knows
  const click = (id, name) => p.ev(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url: '/${id}', hash: '#${name}' } })), window.__same = true`);
  await p.until('the page listening', `document.getElementById('notify')?.textContent !== ''`);
  await click(A, 'alpha');
  await until(async () => (await p.at()).startsWith(`/${A}`), "alpha's address, from the Overview");
  await until(async () => (await F.view(p, F.alpha)) !== null, "alpha's frame");
  await p.evIn(F.alpha, `location.hash = '#${VIEW}', true`);
  await until(async () => (await p.at()) === `/${A}/${VIEW}`, 'alpha at a view');
  await click(A, 'alpha');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await p.at(), `/${A}/${VIEW}`, 'already open: its view is kept');
  await click(B, 'beta');
  await until(async () => (await p.at()).startsWith(`/${B}`), "beta's address, from alpha's");
  assert.equal(await p.ev('window.__same'), true, 'no reload');
  await p.ev('history.back(), true');
  await until(async () => (await p.at()) === `/${A}/${VIEW}`, 'Back after a click: the view that was on screen');
});

test('a view that would leave its project\'s address is not written: the address is the bare /<id>', CHROME, async (t) => {
  const F = await rig(t, 'hostile');
  const p = await F.device('/#alpha/goals');
  await until(() => p.evIn(F.alpha, 'window.__base()').catch(() => null), "alpha's frame, with its base");
  const say = (head) => p.evIn(F.alpha, `parent.postMessage({ devteam: 'hub-route', head: ${JSON.stringify(head)} }, '*'), true`);
  for (const head of ['#../auth/passkeys', `#..\\${B}/goals`, '#%2e%2e/w/x', '#goals/../board', '#a\\b', '#file/a#b', '#goals\tq', '#board?q=100%']) {
    await say('#board');
    await until(async () => (await p.at()) === `/${A}/board`, 'a plain view first');
    await say(head);
    await until(async () => (await p.at()) === `/${A}`, `the bare address for ${JSON.stringify(head)}`);
  }
  // one the parser only encodes further is the same view, and is written
  await say("#board?q=it's");
  await until(async () => (await p.at()) === `/${A}/board?q=it%27s`, 'a quote in a filter');
});

test('Back to a project renamed since, before the list has come, and to one no longer listed', CHROME, async (t) => {
  const F = await rig(t, 'back');
  const p = await F.device('/');
  const on = (name) => p.ev(`${tab(name)}?.getAttribute('aria-selected') === 'true'`);
  await p.ev(`${tab('alpha')}.click(), true`);
  await until(async () => (await p.at()).startsWith(`/${A}`), 'alpha chosen');
  await p.ev(`${tab('beta')}.click(), true`);
  await until(async () => (await p.at()).startsWith(`/${B}`), 'beta chosen');
  // the old name goes to a new project at once: a mark that kept the name would open that one
  F.list = [row('renamed', P + 5, { root: '/srv/alpha' }), row('beta', P + 6), row('alpha', P + 7, { root: '/srv/new' })];
  // a page's policy names the hosts it knew when it loaded: a renamed project's needs a reload
  await p.ev('window.__same = true');
  await p.send('Page.reload', {});
  await p.until('the new name', `window.__same === undefined && ${tab('beta')}?.getAttribute('aria-selected') === 'true' && !!${tab('renamed')}`);
  await p.ev('history.back(), true');
  await until(() => on('renamed'), 'Back, on the renamed project');
  assert.ok((await p.at()).startsWith(`/${A}`), 'at its id');
  await p.ev('history.forward(), true');
  await until(() => on('beta'), 'Forward, on beta');
  let go;
  F.hold = new Promise((r) => { go = r; });
  await p.ev('window.__same = true');
  await p.send('Page.reload', {});
  await p.until('the page again, with no list', "window.__same === undefined && typeof select === 'function'");
  await p.ev('history.back(), true');
  await until(async () => (await p.at()).startsWith(`/${A}`), "Back, at alpha's address");
  await new Promise((r) => setTimeout(r, 800));
  assert.ok((await p.at()).startsWith(`/${A}`), 'the address waits for the list');
  F.hold = null;
  go();
  await until(() => on('renamed'), 'the list came: the project opens');
  await p.ev('history.forward(), true');
  await until(() => on('beta'), 'Forward again');
  F.list = [row('beta', P + 6)];
  await p.ev('window.__same = true');
  await p.send('Page.reload', {});
  await p.until('the page, without alpha', `window.__same === undefined && ${tab('beta')}?.getAttribute('aria-selected') === 'true'`);
  await p.ev('history.back(), true');
  await until(async () => (await p.at()) === '/#overview', 'a project no longer listed: the Overview');
  // and with nothing listed at all, from a tab that isn't a project's
  F.list = [row('renamed', P + 5, { root: '/srv/alpha' })];
  await p.send('Page.navigate', { url: `${F.gw.publicUrl}/${A}/goals` });
  await p.until('the project, listed again', `${tab('renamed')}?.getAttribute('aria-selected') === 'true'`);
  await p.ev(`${tab('Terminal')}.click(), true`);
  await until(async () => (await p.at()) === '/#terminal', 'the Terminal');
  F.list = [];
  await p.ev('window.__same = true');
  await p.send('Page.reload', {});
  await p.until('the page, with nothing listed', `window.__same === undefined && ${tab('Terminal')}?.getAttribute('aria-selected') === 'true' && document.getElementById('notify')?.textContent !== ''`);
  await p.ev('draw().then(() => true)');
  await p.ev('history.back(), true');
  await until(async () => (await p.at()) === '/#overview' && await on('Overview'), 'nothing listed: the Overview');
});

test('until the hub knows its box and its list, a click, a typed address and its own address wait', CHROME, async (t) => {
  const F = await rig(t, 'early');
  const p = await F.device(`/${A}/goals`);
  const again = async () => {
    await p.ev('window.__same = true');
    await p.send('Page.navigate', { url: `${F.gw.publicUrl}/${A}/goals` });
    await p.until('the page again', "window.__same === undefined && typeof select === 'function'");
  };
  for (const [what, act] of [
    ['a click', `navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url: '/${B}', hash: '#beta' } })), true`],
    ['a typed address', "location.hash = '#beta/board', true"],
  ]) {
    let go;
    F.hold = new Promise((r) => { go = r; });
    await again();
    await p.until('the page listening', "document.getElementById('notify')?.textContent !== ''");
    await p.ev(act);
    await new Promise((r) => setTimeout(r, 800));
    F.hold = null;
    go();
    await until(async () => (await p.at()).startsWith(`/${B}`), `${what} before the list: beta's address`);
    assert.equal(await p.ev(`${tab('beta')}.getAttribute('aria-selected')`), 'true', `${what}: beta's tab`);
  }
  // the Overview pressed before the list: the page is settled all the same once the list is there
  let come;
  F.hold = new Promise((r) => { come = r; });
  await again();
  await p.ev(`${tab('Overview')}.click(), true`);
  F.hold = null;
  come();
  await p.until('the list', `!!${tab('alpha')}`);
  await p.ev(`${tab('alpha')}.click(), true`);
  await until(async () => (await F.view(p, F.alpha)) !== null && (await p.at()).startsWith(`/${A}`), 'alpha, after an early Overview');
  await p.ev("location.hash = '#nobody/goals', true");
  await until(async () => !(await p.at()).includes('#'), 'after an early Overview, a hash that names nothing is still dropped');
  // the box's details come late, and the tab is shown first
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: "const f = window.fetch; window.fetch = async (u, o) => { if (String(u?.url ?? u).includes('box.json')) await new Promise((r) => setTimeout(r, 2000)); return f(u, o); };" });
  await again();
  await p.ev("document.dispatchEvent(new Event('visibilitychange')), true");
  await until(async () => (await F.view(p, F.alpha)) === '#goals', 'alpha, once the box is known');
  assert.equal(await p.at(), `/${A}/goals`, 'its address kept');
  // the same for an old link by a former name, which only the ids' rows can place
  await p.ev('window.__same = true');
  await p.send('Page.navigate', { url: `${F.gw.publicUrl}/#old-alpha/board` });
  await p.until('the page again', "window.__same === undefined && typeof select === 'function'");
  await p.ev("document.dispatchEvent(new Event('visibilitychange')), true");
  await until(async () => (await p.at()) === `/${A}/board`, 'a former name, once the box is known');
});

test('the Overview pressed before the list, then Back; and a box that does not answer at first: the address is kept, and opens', CHROME, async (t) => {
  const F = await rig(t, 'early-back');
  const p = await F.device('/#overview');
  // through about:blank, so the page's first entry carries no mark of the hub's
  const fresh = async (at = `/${A}/goals`) => {
    await p.send('Page.navigate', { url: 'about:blank' });
    await p.until('a blank page', "location.href === 'about:blank'");
    await p.send('Page.navigate', { url: `${F.gw.publicUrl}${at}` });
    await p.until('the page', "location.href !== 'about:blank' && typeof select === 'function'");
  };
  const opens = async (what) => {
    await until(async () => (await F.view(p, F.alpha)) === '#goals', `${what}: alpha at goals`);
    assert.equal(await p.at(), `/${A}/goals`, `${what}: its address`);
    assert.equal(await p.ev(`${tab('alpha')}.getAttribute('aria-selected')`), 'true', `${what}: its tab`);
  };
  for (const [what, before] of [['Back after the list', false], ['Back before the list', true]]) {
    let go;
    F.hold = new Promise((r) => { go = r; });
    await fresh();
    await p.ev(`${tab('Overview')}.click(), true`);
    await until(async () => (await p.at()) === '/#overview', `${what}: the Overview first`);
    if (before) {
      await p.ev('history.back(), true');
      await until(async () => (await p.at()) === `/${A}/goals`, `${what}: the step taken with no list yet`);
    }
    F.hold = null;
    go();
    await p.until('the list', `!!${tab('alpha')}`);
    if (!before) await p.ev('history.back(), true');
    await opens(what);
  }
  // an old link, and a notification clicked over it before the list: Back opens the old link's project
  let go;
  F.hold = new Promise((r) => { go = r; });
  await fresh('/#alpha/goals');
  await p.until('the page listening', "document.getElementById('notify')?.textContent !== ''");
  await p.ev(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url: '/${B}', hash: '#beta' } })), true`);
  F.hold = null;
  go();
  await until(async () => (await p.at()).startsWith(`/${B}`), 'the click, once the list is there');
  await p.ev('history.back(), true');
  await opens('Back onto an old link');
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: "{ const f = window.fetch; let n = 0; window.fetch = (u, o) => (String(u?.url ?? u).includes('box.json') && n++ === 0 ? Promise.reject(new Error('down')) : f(u, o)); }" });
  await fresh();
  await p.until('the list, with no box', `!!${tab('alpha')}`);
  assert.equal(await p.at(), `/${A}/goals`, 'a box that did not answer: the address is kept');
  await p.ev('draw().then(() => true)');
  await opens('the box answers the next time');
  // the same failure on the Overview's address, then Back
  await p.ev(`${tab('Overview')}.click(), window.__same = true`);
  await until(async () => (await p.at()) === '/#overview', 'on the Overview');
  await p.send('Page.reload', {});
  await p.until('the list again, with no box', `window.__same === undefined && !!${tab('alpha')}`);
  await p.ev('history.back(), true');
  await until(async () => (await p.at()) === `/${A}/goals`, 'Back, with no box');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await p.at(), `/${A}/goals`, 'Back with no box: the address is kept');
  await p.ev('draw().then(() => true)');
  await opens('Back, once the box answers');
});

const OT = 'ot-20261123-120000000-abc123';
const THREAD = { id: OT, title: 'Why is alpha slow?', created_at: '2026-11-23T12:00:00.000Z', status: 'open', subject: null, turns: [{ id: 'u-1', by: 'owner', at: '2026-11-23T12:00:00.000Z', text: 'Why is alpha slow?' }] };
test('a step that changes the path opens what its address names, and leaves nothing behind for the next one', CHROME, async (t) => {
  const F = await rig(t, 'steps');
  F.threads = [THREAD];
  const p = await F.device('/#overview');
  const card = "!document.getElementById('tl-card').hidden";
  const at = (want, what) => until(async () => (await p.at()) === want, what);
  const views = (origin, want, what) => until(async () => (await F.view(p, origin)) === want, what);
  // a first entry with no mark of the hub's, and a notification for beta clicked over it before the list
  const early = async (from) => {
    let go;
    F.hold = new Promise((r) => { go = r; });
    await p.send('Page.navigate', { url: 'about:blank' });
    await p.until('a blank page', "location.href === 'about:blank'");
    await p.send('Page.navigate', { url: `${F.gw.publicUrl}${from}` });
    await p.until('the page listening', "location.href !== 'about:blank' && typeof select === 'function' && document.getElementById('notify')?.textContent !== ''");
    await p.ev(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url: '/${B}', hash: '#beta' } })), true`);
    F.hold = null;
    go();
    await until(async () => (await F.view(p, F.beta)) !== null && (await p.at()).startsWith(`/${B}`), `${from}: beta, once the list is there`);
  };

  // a project already framed at another view: the entry's own view
  await early('/#alpha/goals');
  await p.ev(`${tab('alpha')}.click(), true`);
  await until(async () => (await F.view(p, F.alpha)) !== null, "alpha's frame");
  await p.evIn(F.alpha, "location.replace('#board'), true");
  await at(`/${A}/board`, 'alpha at its board');
  await p.ev('history.go(-2), true');
  await views(F.alpha, '#goals', 'two back: alpha at goals, not left at its board');
  await at(`/${A}/goals`, 'two back: its address');

  // an operator thread's address: the thread
  await early(`/#overview?ot=${OT}`);
  await p.ev('history.back(), true');
  await p.until('Back: the thread open', card);
  assert.equal(await p.at(), `/#overview?ot=${OT}`, 'Back: its address');

  // the hub's own views, which a project's name can't stand for
  await early('/#terminal');
  await p.ev('history.back(), true');
  await p.until('Back: the Terminal', `${tab('Terminal')}.getAttribute('aria-selected') === 'true'`);
  await early('/#settings');
  await p.ev('history.back(), true');
  await p.until('Back: Settings', "!document.getElementById('settings-view').hidden");
  assert.equal(await p.at(), '/#settings', 'Back: its address too');

  await early(`/#overview?ot=${OT}`);
  await p.ev('history.back(), true');
  await p.until('Back again: the thread open', card);
  // the step leaves nothing for the next hash: the thread closed, then its address opened again
  await p.ev(`${tab('alpha')}.click(), true`);
  await until(async () => (await p.at()).startsWith(`/${A}`), 'alpha chosen');
  await p.ev('history.back(), true');
  await at(`/#overview?ot=${OT}`, 'Back on the thread');
  await p.ev("document.querySelector('#tl-card [data-tl-close]').click(), true");
  await at('/#overview', 'the thread closed');
  await p.ev(`location.hash = '#overview?ot=${OT}', true`);
  await p.until('the thread, its address opened again', card);

  // nor for the project on screen: its next move is followed
  await early('/');
  await p.ev('history.back(), true');
  await at('/', 'Back to the bare hub');
  await p.evIn(F.beta, "location.hash = '#board', true");
  await at(`/${B}/board`, "beta's next view");

  // the rows without their ids for a while: a step onto a project's entry keeps its address
  await p.ev(`${tab('alpha')}.click(), true`);
  const kept = `/${A}/overview`;
  await at(kept, "alpha again, at its frame's view");
  await p.ev(`${tab('beta')}.click(), true`);
  await at(`/${B}/board`, 'beta again');
  await p.ev("window.__f = window.fetch, window.__noids = true, window.fetch = async (u, o) => { const r = await __f(u, o); if (!window.__noids || !String(u?.url ?? u).includes('instances.json')) return r; const j = await r.json(); for (const i of j.instances) { delete i.id; delete i.was; } return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }); }, true");
  await p.ev('draw().then(() => true)');
  await p.ev('history.back(), true');
  await at(kept, 'Back with no ids');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await p.at(), kept, 'Back with no ids: the address is kept');
  // two draws on, not one: the project still opens when its id is back
  for (let i = 0; i < 2; i++) await p.ev('draw().then(() => true)');
  assert.equal(await p.at(), kept, 'still kept, draws later');
  await p.ev('window.__noids = false, true');
  await p.ev('draw().then(() => true)');
  await p.until('the ids are back: alpha', `${tab('alpha')}.getAttribute('aria-selected') === 'true'`);
  assert.equal(await p.at(), kept, 'and at its address');
});

// ----- the gateway's ids and routes, at their edges -----
test('two ports of one folder carry the same former names: all but the lowest port\'s, which is the project\'s', async (t) => {
  const F = await box(t, 'two-ports', { list: [row('high', P + 1, { root: '/srv/two' }), row('low', P, { root: '/srv/two' })], projects: { [A]: { root: '/srv/two', names: ['older', 'high', 'low'] } } });
  const list = (await F.gw.req('GET', '/instances.json')).json.instances;
  assert.deepEqual(list.map((x) => [x.name, x.id, x.was]), [['high', A, ['older', 'high']], ['low', A, ['older', 'high']]]);
});

test('names are bounded: 20 kept, none twice, and none over 200 characters or not text', async (t) => {
  const names = Array.from({ length: 20 }, (_, i) => `n${i}`);
  const F = await box(t, 'name-bounds', { list: [row('n3', P, { root: '/srv/many' })], projects: { [A]: { root: '/srv/many', names } } });
  await F.rows();
  assert.deepEqual(F.state().projects[A].names, [...names.filter((n) => n !== 'n3'), 'n3'], 'a rename back moves the name to the end');
  const long = 'x'.repeat(200);
  F.list = [row(long, P, { root: '/srv/many' })];
  assert.equal((await F.rows())['/srv/many'].was.length, 19);
  assert.deepEqual(F.state().projects[A].names, [...names.filter((n) => n !== 'n3' && n !== 'n0'), 'n3', long], 'the oldest dropped');
  const kept = F.state().projects;
  for (const name of [`${long}x`, '', 7, null, undefined, { toString: 1 }]) {
    F.list = [row('', P, { root: '/srv/many', name })];
    const x = (await F.rows())['/srv/many'];
    assert.deepEqual([x.id, x.was], [A, kept[A].names], `${String(JSON.stringify(name)).slice(0, 20)}: the id stays, and every name kept is a former one`);
    assert.deepEqual(F.state().projects, kept, 'and nothing is stored');
  }
});

test('a poll that changes nothing writes nothing, and one that gives an id keeps the rest of the state', async (t) => {
  const F = await box(t, 'quiet', { list: [row('alpha', P)] });
  const disk = path.join(F.gw.dir, 'state.json');
  const { projects: none, ...before } = F.state();
  assert.equal(none, undefined);
  await F.gw.g.pollPush();
  const { projects, pushSeen, pushAlerts, ...after } = F.state();
  assert.deepEqual([Object.values(projects), after], [[{ root: '/srv/alpha', names: ['alpha'] }], before], 'a poll gives the id, with no page open');
  assert.deepEqual([pushSeen, pushAlerts], [{ '/srv/alpha': 0 }, {}], 'and keeps its own counts beside it');
  const was = fs.statSync(disk);
  await F.gw.g.pollPush();
  await F.rows();
  assert.deepEqual([fs.statSync(disk).ino, fs.statSync(disk).mtimeMs], [was.ino, was.mtimeMs]);
  // a reclaim leaves the box unclaimed: until it is claimed again, a new project waits
  fs.writeFileSync(disk, JSON.stringify({ ...F.state(), passkeys: [] }));
  F.list.push(row('beta', P + 1));
  await F.gw.g.pollPush();
  assert.deepEqual(F.state().projects, projects, 'an unclaimed box gives no id, and keeps those given');
});

test('a list of odd rows is passed on, its ids and former names dropped, and reaches no prototype', async (t) => {
  const odd = [null, 7, 'x', [], {}, { port: P + 1 }, { root: 5, port: P + 2, id: A, was: ['alpha'] }, { root: '/srv/odd', port: { valueOf: 1, toString: 1 }, id: A }, { root: '/srv/huge', port: P + 3, name: 'x'.repeat(5000) }, { root: `/${'r'.repeat(1024)}`, port: P + 4, id: A }];
  const F = await box(t, 'odd', { list: [...odd, row('__proto__', P + 5, { root: 'constructor' }), row('alpha', P + 6), row('x', P + 7, { root: '__proto__', id: A })] });
  const list = (await F.gw.req('GET', '/instances.json')).json.instances;
  assert.deepEqual(list.slice(0, 8), [null, 7, 'x', [], {}, { port: P + 1 }, { root: 5, port: P + 2 }, { root: '/srv/odd', port: { valueOf: 1, toString: 1 } }]);
  assert.match(list[8].id, ID, 'a huge name takes no id away');
  assert.equal(Object.hasOwn(list[9], 'id'), false, 'a root too long to keep has none');
  assert.match(list[10].id, ID);
  assert.match(list[11].id, ID);
  assert.equal(Object.hasOwn(list[12], 'id'), false, 'nor has a root that is a prototype\'s name');
  assert.deepEqual(Object.values(F.state().projects).map((x) => [x.root, x.names]), [['/srv/huge', []], ['constructor', ['__proto__']], ['/srv/alpha', ['alpha']]]);
  assert.equal((await F.gw.req('GET', '/instances.json')).json.instances.length, 13, 'and again');
});

test('an answer too deep to be written again is no list, and the gateway stays up', async (t) => {
  const F = await box(t, 'deep', { list: [] });
  F.raw = `{"hub":1,"instances":[{"id":"${A}","x":${'['.repeat(200000)}${']'.repeat(200000)}}]}`;
  assert.equal((await F.gw.req('GET', '/instances.json')).body, '{"hub":1,"instances":[],"down":true}');
  F.raw = '{"hub":1,"instances":"none"}';
  assert.equal((await F.gw.req('GET', '/instances.json')).body, F.raw, 'one that holds no list goes on as it came');
});

test('with a state file that can\'t be written, the rows carry no id, and the list still goes out', async (t) => {
  const F = await box(t, 'unwritable', { list: [row('alpha', P, { id: B, was: ['beta'] })], projects: {} });
  // the file a save writes first
  const tmp = path.join(F.gw.dir, `state.json.${process.pid}.tmp`);
  fs.mkdirSync(tmp);
  for (let i = 0; i < 2; i++) {
    const x = (await F.rows())['/srv/alpha'];
    assert.deepEqual([x.name, Object.hasOwn(x, 'id'), Object.hasOwn(x, 'was')], ['alpha', false, false]);
  }
  assert.equal(F.gw.logs.filter((m) => /ids can't be kept/.test(m)).length, 1, 'said once');
  fs.rmdirSync(tmp);
  const x = (await F.rows())['/srv/alpha'];
  assert.deepEqual([x.id, x.was], [Object.keys(F.state().projects)[0], []], 'and once it can be, the id is a stored one');
});

test('a name\'s redirect at its edges: a new project at once, the hub\'s own files, a name shaped like an id, two former owners, the hub down', async (t) => {
  const dir = hubDir(t);
  fs.mkdirSync(path.join(dir, '_next'));
  fs.writeFileSync(path.join(dir, '404.html'), 'the hub\'s 404 page');
  const C = 'p-cccccccc';
  const list = [row('fresh', P), row('404', P + 1), row('_next', P + 2), row('Icon-192.png', P + 3), row(C, P + 4), row(A, P + 5), row('a/b', P + 6), row('', P + 7), row('__proto__', P + 8)];
  const F = await box(t, 'edges', { list, projects: { ...seeded, 'p-dddddddd': { root: '/srv/one', names: ['both', 'one'] }, 'p-eeeeeeee': { root: '/srv/other', names: ['both'] } }, extra: { hubApp: dir } });
  const goes = async (from, method = 'GET') => { const r = await F.gw.req(method, from); return [r.status, r.headers.location]; };
  const first = await goes('/fresh/goals');
  const id = (root) => Object.entries(F.state().projects).find(([, x]) => x.root === root)[0];
  assert.deepEqual(first, [302, `/${id('/srv/fresh')}/goals`], 'a project whose list no page has asked for yet');
  for (const own of ['/404', '/_next/goals', '/_NEXT', '/Icon-192.png/goals']) assert.doesNotMatch(String((await goes(own))[1]), /^\/p-/, own);
  assert.deepEqual(await goes(`/${C}/goals`), [302, `/${id(`/srv/${C}`)}/goals`], 'shaped like an id, but none the box keeps: a name');
  assert.match((await F.nav(`/${A}`)).body, /the hub page/, 'an id wins over a project of that name');
  assert.deepEqual(await goes(`/${A}/goals`, 'HEAD'), [404, undefined], 'a HEAD of an id, as of /');
  assert.deepEqual(await goes('/', 'HEAD'), [404, undefined], 'and an empty name is nobody\'s');
  assert.deepEqual(await goes('/a%2Fb//x/../y?z=%zz&/'), [302, `/${id('/srv/a/b')}//x/../y?z=%zz&/`], 'the rest byte for byte');
  assert.deepEqual(await goes('/__proto__'), [302, `/${id('/srv/__proto__')}`]);
  for (const none of ['/both/goals', '/constructor', '/nobody', '/ALPHA']) assert.deepEqual(await goes(none), [404, undefined], none);
  assert.equal((await F.gw.req('POST', '/alpha/goals')).status, 404, 'a POST is no visit');
  F.raw = 'not a list';
  assert.deepEqual(await goes('/alpha/goals'), [302, `/${A}/goals`], 'with no list, the names kept still lead there');
});

test('a push with no id, or about several projects, carries no address; a notification from before ids still opens its project', async (t) => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ ...row(`n${i}`, P + i), inbox: 1, id: `p-${'a'.repeat(7)}${'abcd'[i]}` }));
  const ports = [P, P + 1, P + 2, P + 3];
  assert.deepEqual(G.inboxNews({}, rows(3), ports).messages.map((m) => m.at), ['/p-aaaaaaaa', '/p-aaaaaaab', '/p-aaaaaaac']);
  assert.deepEqual(G.inboxNews({}, rows(4), ports).messages.map((m) => [m.url, Object.hasOwn(m, 'at')]), [['/', false]], 'one push for many projects opens the hub');
  for (const id of [undefined, null, 7, 'p-', '../auth', `${A}/x`, [A]]) assert.equal(Object.hasOwn(G.inboxNews({}, [{ ...rows(1)[0], id }], ports).messages[0], 'at'), false, String(id));
  const F = await box(t, 'before', { list: [] });
  const code = (await F.gw.req('GET', '/sw.js')).body;
  const origin = 'https://box.example';
  for (const [open, hears] of [[`/${A}`, true], ['/index.html', true], [`/${A}x/goals`, false], [`/dev/${A}`, false], [null, false]]) {
    const did = { opened: [], posted: [] };
    const on = {};
    const self = { location: { origin }, addEventListener: (n, f) => { on[n] = f; }, clients: { matchAll: async () => (open ? [{ url: `${origin}${open}`, focus: async () => {}, postMessage: (m) => did.posted.push({ ...m }) }] : []), openWindow: async (x) => { did.opened.push(x); } } };
    vm.runInNewContext(code, { self, URL });
    let done = null;
    on.notificationclick({ notification: { close() {}, data: { url: '/#beta' } }, waitUntil: (x) => { done = x; } });
    await done;
    assert.deepEqual(did, hears ? { opened: [], posted: [{ hash: '#beta' }] } : { opened: [`${origin}/#beta`], posted: [] }, String(open));
  }
});

test('only the one row taken for each port carries the id and the names, however many rows a list repeats', async (t) => {
  const names = Array.from({ length: 20 }, (_, i) => String(i).padStart(3, '0').repeat(66));
  const F = await box(t, 'repeated', { list: [], projects: { [A]: { root: '/a', names } } });
  const one = `{"root":"/a","port":${P}}`;
  const other = `{"root":"/a","port":${P + 1},"id":"${B}","was":["x"]}`;
  F.raw = `{"hub":1,"instances":[${Array(20000).fill(one).join(',')},${other},${other}]}`;
  const r = await F.gw.req('GET', '/instances.json');
  assert.ok(r.body.length <= F.raw.length + 2 * (JSON.stringify({ id: A, was: names }).length), `the hub's ${F.raw.length} bytes came back as ${r.body.length}`);
  const list = r.json.instances;
  assert.equal(list.length, 20002, 'every row is passed on');
  assert.deepEqual(list.flatMap((x, i) => (Object.hasOwn(x, 'id') || Object.hasOwn(x, 'was') ? [[i, x.port, x.id, x.was]] : [])), [[0, P, A, names], [20000, P + 1, A, names]], 'one row a port, and the folder\'s id and names on both');
});

// project-ids@1's own list, written out: taken from the code, a name missing there would be missing here
const OWN_ALL = ['.devteam', 'api', 'auth', 'box-health.json', 'box.json', 'build', 'c', 'dev', 'instances.json', 'manifest.webmanifest', 'memory.json', 'next', 'operator', 'public', 'push', 'sw.js', 'token', 'upload', 'w', 'mcp', '.well-known', 'healthz', 'index.html', 'icon-180.png', 'icon-192.png', 'icon-512.png', '_next', '404', 'csp-hashes.json'];
test('every segment of the gateway\'s own is never a project\'s, alone or with a view after it', async (t) => {
  const dir = hubDir(t);
  fs.mkdirSync(path.join(dir, '_next'));
  fs.writeFileSync(path.join(dir, '404.html'), 'the hub\'s 404 page');
  const F = await box(t, 'own-all', { list: [], extra: { hubApp: dir } });
  const moved = [];
  // the port block holds 25 projects, so a part at a time; an ordinary name in each shows its list was read
  const tried = async (all) => {
    for (let i = 0; i < all.length; i += 20) {
      const part = all.slice(i, i + 20);
      F.list = ['plain', ...part].map((n, k) => row(n, P + k));
      assert.match(String((await F.nav('/plain/goals')).headers.location), /^\/p-[a-z2-7]{8}\/goals$/, 'an ordinary name moves');
      for (const n of part) for (const at of [`/${n}`, `/${n}/goals`]) if (/^\/p-/.test(String((await F.nav(at)).headers.location))) moved.push(at);
    }
  };
  // in capitals too: a route that answers /auth itself doesn't see /AUTH
  await tried([...new Set(OWN_ALL.flatMap((n) => [n, n.toUpperCase()]))]);
  // with no build, its folder no longer holds this one
  fs.rmSync(path.join(dir, 'index.html'));
  await tried(['index.html']);
  assert.deepEqual(moved, []);
});

test('a View person reads both routes, and changes nothing through them', async (t) => {
  const F = await box(t, 'viewer', { list: [row('alpha', P)], projects: seeded, extra: { hubApp: hubDir(t) } });
  const s = F.state();
  const at = Date.now();
  const token = crypto.randomBytes(32);
  const vi = { id: 'p-vvvvvvvvvvvv', name: 'Vi', role: 'member', level: 'view', methods: [{ id: 'm-vvvvvvvvvvvv', type: 'passkey', key: 'vi', label: 'phone', added_at: new Date(at).toISOString(), last_used: null, data: {} }], pushSubs: [], added_at: new Date(at).toISOString(), last_seen: null, notices: [], rev: 1 };
  fs.writeFileSync(path.join(F.gw.dir, 'state.json'), JSON.stringify({ ...s, people: [...s.people, vi], peopleSessions: [{ hash: crypto.createHash('sha256').update(token).digest('base64url'), person: vi.id, method: vi.methods[0].id, at, expires: at + 3600e3 }] }));
  const ask = (method, route) => F.gw.req(method, route, { cookie: `devteam_session=${token.toString('base64url')}` });
  assert.equal((await ask('GET', '/box.json')).json.level, 'view', 'signed in at View');
  const page = await ask('GET', `/${A}/goals`);
  assert.deepEqual([page.status, /the hub page/.test(page.body)], [200, true]);
  for (const method of ['GET', 'HEAD']) {
    const r = await ask(method, '/old-alpha/goals?x=1');
    assert.deepEqual([r.status, r.headers.location], [302, `/${A}/goals?x=1`], method);
  }
  for (const [method, route] of [['POST', `/${A}/goals`], ['POST', '/alpha/goals'], ['GET', '/public'], ['GET', `/${A}/../public`]]) {
    const r = await ask(method, route);
    assert.deepEqual([r.status, /View only/.test(r.body)], [403, true], `${method} ${route}`);
  }
});

// ----- the hub page while an address waits, and a name shaped like an id -----
// rows without their ids while __noids is true: a step onto a project's address then waits for them
const NOIDS = "window.__f = window.fetch, window.__noids = false, window.fetch = async (u, o) => { const r = await __f(u, o); if (!__noids || !String(u?.url ?? u).includes('instances.json')) return r; const j = await r.json(); for (const i of j.instances) { delete i.id; delete i.was; } return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }); }, true";
async function waiting(t, name) {
  const F = await rig(t, name);
  const p = await F.device('/#overview');
  await p.ev(NOIDS);
  p.at_ = (want, what) => until(async () => (await p.at()).startsWith(want), what);
  p.press = (label) => p.ev(`${tab(label)}.click(), true`);
  p.on = (label) => p.ev(`${tab(label)}.getAttribute('aria-selected') === 'true'`);
  p.ids = (there) => p.ev(`window.__noids = ${!there}, draw().then(() => true)`);
  // alpha at its overview, then `label` chosen, the ids lost, and Back: alpha's address waits with `label` on screen
  p.waits = async (label) => {
    await p.press('alpha');
    await p.at_(`/${A}/overview`, 'alpha chosen');
    await p.press(label);
    await until(async () => (await p.on(label)) && !(await p.at()).startsWith(`/${A}`), `${label} chosen`);
    if (label === 'beta') await p.at_(`/${B}/overview`, "beta's frame, heard");
    await p.ids(false);
    await p.ev('history.back(), true');
    await p.at_(`/${A}/overview`, "Back: alpha's address");
    assert.ok(await p.on(label), `${label} still on screen`);
  };
  return { F, p };
}

test('while an address waits, the tab already on screen can be chosen: its address is taken, as a new entry', CHROME, async (t) => {
  const { p } = await waiting(t, 'press-again');
  await p.waits('Overview');
  await p.press('Overview');
  await p.at_('/#overview', 'the Overview pressed again: its address');
  await p.ev('history.back(), true');
  await p.at_(`/${A}/overview`, "Back: alpha's entry is still there");
  await p.press('Overview');
  await p.at_('/#overview', 'and pressed once more');
  await p.ids(true);
  assert.equal(await p.at(), '/#overview', 'the ids are back: the Overview stays');
  assert.ok(await p.on('Overview'), 'and nothing opens over it');
  // a project's tab, by the keyboard
  await p.waits('beta');
  await p.ev(`${tab('beta')}.focus(), true`);
  for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  await p.at_('/#beta/overview', "Enter on beta's tab: its address, by name while there are no ids");
  await p.ids(true);
  assert.ok(await p.on('beta'), 'the ids are back: beta stays');
});

test('while an address waits, a move in the project on screen does not take it, and is kept for later', CHROME, async (t) => {
  const { F, p } = await waiting(t, 'moved');
  await p.waits('beta');
  // the hub answers each move it hears with a hub-base, whether or not it writes the address
  const heard = () => p.evIn(F.beta, 'window.__seen');
  const before = await heard();
  await p.evIn(F.beta, "location.replace('#board'), true");
  await until(async () => (await heard()) > before, "the hub's answer to beta's move");
  assert.equal(await p.at(), `/${A}/overview`, "alpha's address still waits");
  await p.ids(true);
  assert.ok(await p.on('alpha'), 'the ids are back: alpha opens');
  assert.equal(await p.at(), `/${A}/overview`, 'at its address');
  await p.press('beta');
  await p.at_(`/${B}/board`, 'beta chosen: the view it moved to');
  // nothing waits now: a move is followed
  await p.evIn(F.beta, "location.replace('#goals'), true");
  await p.at_(`/${B}/goals`, "beta's next move");
});

test('an id in an address is never taken for a project\'s name; that name still opens its project by its hash', CHROME, async (t) => {
  const { F, p } = await waiting(t, 'named-as-id');
  await p.press('alpha');
  await p.at_(`/${A}/overview`, 'alpha chosen');
  await p.press('Overview');
  await p.at_('/#overview', 'the Overview');
  // another project, on alpha's port and named as alpha's id; its host needs the session too
  F.list = [row(A, P + 5, { root: '/srv/other' }), row('beta', P + 6)];
  const [k, v] = F.gw.jar().split(/=(.*)/s);
  await p.send('Network.setCookie', { name: k, value: v, url: `${F.gw.inst(A)}/` });
  await p.ev('window.__same = true');
  await p.send('Page.reload', {});
  await p.until('the page, without alpha', `window.__same === undefined && !!${tab(A)} && ${tab('Overview')}.getAttribute('aria-selected') === 'true'`);
  await p.ev('history.back(), true');
  await p.at_('/#overview', "Back onto alpha's entry: the Overview");
  assert.ok(await p.on('Overview'), 'not the project of that name');
  await p.ev('window.__same = true');
  await p.send('Page.navigate', { url: `${F.gw.publicUrl}/${A}/goals` });
  await p.until("alpha's address, loaded", `window.__same === undefined && !!${tab(A)} && !!document.querySelector('#tabs [aria-selected=true]')`);
  assert.equal(await p.at(), '/#overview', 'loaded: the Overview');
  await p.ev(NOIDS);
  await p.ids(false);
  await p.ev(`location.hash = '#${A}', true`);
  await until(() => p.on(A), 'its name in the hash, with no ids: that project');
  await p.at_(`/#${A}`, 'at its name');
});

test('a file attached in the Overview\'s thread box goes to /upload, also while the page is at /<id>/<view>', CHROME, async (t) => {
  const { F, p } = await waiting(t, 'attached');
  F.threads = [THREAD];
  // the thread's card open on the Overview, then a step onto alpha's address, which waits under it
  await p.press('alpha');
  await p.at_(`/${A}/overview`, 'alpha chosen');
  await p.press('Overview');
  await p.at_('/#overview', 'the Overview');
  await p.ev(`location.replace('#overview?ot=${OT}'), true`);
  await p.until("the thread's box", "!document.getElementById('tl-card').hidden && !!document.querySelector('#tl-card [data-cb-file]')");
  await p.ids(false);
  await p.ev('history.back(), true');
  await p.at_(`/${A}/overview`, "Back: alpha's address");
  assert.ok(await p.ev("!document.getElementById('tl').hidden && !document.getElementById('tl-card').hidden"), 'the box still on screen');
  // where each POST really went, and what it got
  await p.ev("window.__sent = [], window.__g = window.fetch, window.fetch = async (u, o) => { const r = await __g(u, o); if (o?.method === 'POST') { const x = new URL(r.url); __sent.push(`${x.pathname}${x.search} ${r.status}`); } return r; }, true");
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'devteam-attach-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha');
  const { root } = await p.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#tl-card input[data-cb-file]' });
  await p.send('DOM.setFileInputFiles', { nodeId, files: [path.join(dir, 'a.txt')] });
  await p.until('the upload answered', '__sent.length > 0');
  assert.equal(await p.ev('__sent[0]'), '/upload?name=a.txt 200', 'sent to /upload, and taken');
  await p.until('the file, a pill that is attached', "!!document.querySelector('#tl-card .att-pill[data-pill-state=\"ok\"]')");
  assert.equal(await p.at(), `/${A}/overview`, "alpha's address still waits");
});

test('Back onto an entry the hub wrote for a project only selects it: its frame stays at the view it moved to since', CHROME, async (t) => {
  const { F, p } = await waiting(t, 'marked');
  await p.press('alpha');
  await p.at_(`/${A}/overview`, 'alpha chosen');
  await p.evIn(F.alpha, "location.replace('#goals'), true");
  await p.at_(`/${A}/goals`, "alpha's entry, at its goals");
  await p.press('beta');
  await p.at_(`/${B}/overview`, 'beta chosen');
  // alpha's frame moves on behind beta's tab: the hub hears it, and alpha's entry still says goals
  const heard = () => p.evIn(F.alpha, 'window.__seen');
  let before = await heard();
  await p.evIn(F.alpha, "window.__moves = [], addEventListener('hashchange', () => __moves.push(location.hash)), location.replace('#board'), true");
  await until(async () => (await heard()) > before, "the hub's answer to alpha's move");
  before = await heard();
  await p.ev('history.back(), true');
  await until(() => p.on('alpha'), "Back: alpha's tab");
  assert.equal(await p.at(), `/${A}/board`, 'the address is of the view its frame is at, not the older one of the entry');
  // the base each choice of its tab sends comes after whatever the step did to the frame
  await until(async () => (await heard()) > before, "alpha's frame, told it is on screen");
  assert.deepEqual(await p.evIn(F.alpha, 'window.__moves'), ['#board'], 'its own move and no other: the frame was not opened again');
});

test('a notification clicked for a project no longer listed goes by its hash, never to a project named as its id', CHROME, async (t) => {
  const F = await rig(t, 'click-named-as-id');
  // alpha's folder is gone: another has its name, and a third is named as its id
  F.list = [row('alpha', P + 5, { root: '/srv/new' }), row(A, P + 6, { root: '/srv/other' })];
  const p = await F.device('/#overview');
  // that one's host has the session too: opened, it would show, not be refused
  const [k, v] = F.gw.jar().split(/=(.*)/s);
  await p.send('Network.setCookie', { name: k, value: v, url: `${F.gw.inst(A)}/` });
  await p.until('the page listening', "document.getElementById('notify')?.textContent !== ''");
  await p.ev(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url: '/${A}', hash: '#alpha' } })), true`);
  const shown = "document.querySelector('#tabs [aria-selected=true]')?.textContent ?? ''";
  await p.until('a project on screen', `!['', 'Overview'].some((x) => x === ${shown})`);
  assert.ok((await p.ev(shown)).startsWith('alpha'), `the project the hash names, not ${await p.ev(shown)}`);
  const { id } = (await F.rows())['/srv/new'];
  await until(async () => (await p.at()).startsWith(`/${id}`), "its own id's address");
});

// the tab on screen by its words, '' with none
const SHOWN = "document.querySelector('#tabs [aria-selected=true]')?.textContent ?? ''";
// The hub's own views have no path, so their hash must win over a project's path, or Settings (a plain #settings link)
// could not be opened from one.
test('the hub\'s own views in the hash win over a project\'s path: typed, loaded, and by the Overview\'s Settings link', CHROME, async (t) => {
  const { F, p } = await waiting(t, 'own-views');
  const VIEWS = [['#settings', "!document.getElementById('settings-view').hidden"], ['#terminal', `${SHOWN}.startsWith('Terminal')`], ['#overview', `${SHOWN} === 'Overview'`]];
  // the link, pressed on the Overview while alpha's address waits under it
  await p.waits('Overview');
  await p.ev("document.querySelector('[data-k=\"overview:settings\"]').click(), true");
  await until(async () => (await p.at()) !== `/${A}/overview#settings`, 'the hub to take the press of Settings');
  assert.equal(await p.at(), '/#settings', 'the Settings link, while an address waits');
  await p.until('Settings on screen', VIEWS[0][1]);
  await p.ids(true);
  for (const [hash, on] of VIEWS) {
    await p.press('alpha');
    await p.evIn(F.alpha, "location.replace('#goals'), true");
    await p.at_(`/${A}/goals`, 'alpha at its goals');
    await p.ev(`location.hash = '${hash}', true`);
    await until(async () => (await p.at()) !== `/${A}/goals${hash}`, `the hub to take a typed ${hash}`);
    assert.equal(await p.at(), `/${hash}`, `${hash} typed over the path`);
    assert.ok(await p.ev(on), `${hash} typed: its view`);
  }
  for (const [hash, on] of VIEWS) {
    await p.ev('window.__same = true');
    await p.send('Page.navigate', { url: `${F.gw.publicUrl}/${A}/goals${hash}` });
    await p.until(`the hub to place a loaded ${hash}`, `window.__same === undefined && !!${tab('alpha')} && location.pathname + location.hash !== '/${A}/goals${hash}'`);
    assert.equal(await p.at(), `/${hash}`, `${hash} loaded with the path`);
    assert.ok(await p.ev(on), `${hash} loaded: its view`);
  }
});

// A laptop has no box to wait for: a bookmark of a project that isn't running must still end somewhere.
test('on a laptop, with no box and no ids, a hash that names nothing opens the Overview', CHROME, async (t) => {
  const dir = path.join(kit, 'apps', 'hub');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const hub = http.createServer((q, s) => {
    const at = q.url.split('?')[0];
    const file = at === '/' ? 'index.html' : at.slice(1);
    const said = at === '/instances.json' ? { hub: 1, kit: 'v0.70.0', instances: [row('beta', P + 6)] } : null;
    const held = !said && types[path.extname(file)] && !file.includes('..') && fs.existsSync(path.join(dir, file));
    s.writeHead(said || held ? 200 : 404, { 'content-type': held ? types[path.extname(file)] : 'application/json' });
    s.end(held ? cliRead(fs.readFileSync, fs, path.join(dir, file)) : JSON.stringify(said ?? {}));
  });
  await listenSoon(hub, P + 9);
  t.after(() => new Promise((r) => { hub.closeAllConnections?.(); hub.close(() => r()); }));
  const chrome = await openChrome();
  t.after(() => chrome.close());
  const p = await chrome.newPage();
  await p.send('Page.enable');
  await p.send('Page.navigate', { url: `http://127.0.0.1:${P + 9}/#nosuch/board` });
  // the list is asked for only once box.json has answered, here with a 404
  await until(() => p.ev(`typeof draw === 'function' && !!${tab('beta')}`).catch(() => false), 'the list');
  await p.ev('draw().then(() => true)');
  assert.equal(await p.ev(SHOWN), 'Overview', 'a tab is selected, the Overview');
  assert.equal(await p.ev('location.pathname + location.hash'), '/#overview', 'and its address taken');
});

// Whose the old link was can't be told, and opening the wrong project is worse than opening none.
test('an old link by a former name that two projects had opens neither: the Overview', CHROME, async (t) => {
  const F = await rig(t, 'both-had-it');
  fs.writeFileSync(path.join(F.gw.dir, 'state.json'), JSON.stringify({ ...F.state(), projects: { [A]: { root: '/srv/alpha', names: ['both', 'alpha'] }, [B]: { root: '/srv/beta', names: ['both', 'beta'] } } }));
  const rows = await F.rows();
  assert.deepEqual([rows['/srv/alpha'].was, rows['/srv/beta'].was], [['both'], ['both']], 'the hub hears the name from both');
  const p = await F.device('/#both/goals');
  await p.until('a tab on screen', `${SHOWN} !== ''`);
  assert.equal(await p.ev(SHOWN), 'Overview', 'neither project');
  assert.equal(await p.at(), '/#overview', 'at the Overview\'s address');
});

// the hub's own rule for a row's id (apps/hub/src/lib/hub-shell-box.ts, as its build compiles it for Node)
const HUB_BOX = path.join(testDir, '..', 'apps', 'hub', 'lib-dist', 'lib', 'hub-shell-box.js');
test('a row\'s id counts only on a box: 2 box: under box: 1, and with no box, the project keeps the address it has today', { skip: fs.existsSync(HUB_BOX) || process.env.CI ? false : 'build apps/hub first (npm run build)' }, async () => {
  const { projectId } = await import(pathToFileURL(HUB_BOX).href);
  const alpha = row('alpha', P, { id: A });
  assert.equal(projectId(alpha, 2), A, 'box: 2');
  assert.equal(projectId(alpha, 1), null, 'box: 1');
  assert.equal(projectId(alpha, undefined), null, 'no box, as on a laptop');
});

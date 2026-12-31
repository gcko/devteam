// A computer signs in to a hub, end to end (kit-77; hub-grant@1, SB-S4..S6): headless Chrome and the
// kit's own CLI against a real gateway on *.box.localhost, the image's hub (`devteam.mjs hub`), a real
// dashboard with a stand-in supervisor pane, and an MCP client written here. The owner claims the box
// and allows each sign-in with a real WebAuthn ceremony, on Chrome's virtual authenticator.
//
// The tests are one story, in order, on one rig: E1 signs the computer in, E2, E3 and E5 use what it
// stored, E4 signs a second client in, E6 revokes the first. One that needs the stored sign-in says so
// when it isn't there.
//
// Ports: +0 the hub, +1 the dashboard (the gateway's instance block is +1..+25). The gateway, the MCP
// app's site and its loopback redirect are on ports the kernel picks.
// Run: node --test test/hub-login-e2e.test.mjs (needs Chrome, tmux, openssl and a Node with WebSocket).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PORTS, freePort, hasTmux, kit, startDashboard } from './lib/kit.mjs';
import { fixture as paneFixture } from './lib/responder-routing.mjs';
import { canDrive, openChrome } from './lib/chrome.mjs';
import { warmChrome } from './lib/chrome-warm.mjs';
import { cliRead } from './lib/cli-source.mjs';

// The gateway reads the hub's port and the block once, at import; lib/kit.mjs set both from this file's block.
const HUB = PORTS;
const DASH = PORTS + 1;
assert.equal(process.env.DEVTEAM_HUB_PORT, String(HUB));
assert.equal(process.env.DEVTEAM_PORT_BASE, String(DASH));
process.env.DEVTEAM_HUB_RETRY_MS = '500';
for (const k of ['DEVTEAM_CLAIM_TOKEN', 'DEVTEAM_IMAGE_HUB', 'DEVTEAM_KIT_RELEASE', 'DEVTEAM_BOX_TOOLS']) delete process.env[k];
const G = await import('../cloud/gateway.mjs');

const RUNS = canDrive && hasTmux;
const E2E = { skip: RUNS ? false : 'needs Chrome, a Node with WebSocket, and tmux', timeout: 120000 };
const PROJECT = 'hub-login';
const OWNER = 'Alex Rivera';
const LABEL = "Alex's laptop";
const APP_HOST = 'app.example.com';
const APP_URL = `https://${APP_HOST}/oauth/client.json`;
const PUBLIC_ADDRESS = '93.184.215.14';
const VIRTUAL = { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64u = (b) => Buffer.from(b).toString('base64url');
const read = (f) => cliRead(fs.readFileSync, fs, f, 'utf8');

// f until it is truthy, at most ms: a failure says what was waited for and the last error
async function poll(f, what, ms = 60000) {
  const end = Date.now() + ms;
  for (let last; ;) {
    try { last = await f(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() > end) assert.fail(`timed out waiting for ${typeof what === 'function' ? what() : what}${last instanceof Error ? `: ${last.message}` : ''}`);
    await sleep(100);
  }
}
const listening = (server, port) => new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok(server.address().port); }); });
const closing = (server) => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); });

// --- the rig, built once before the first test ------------------------------------------------------
let R = null;
const stops = [];
async function build() {
  const F = paneFixture(PROJECT); // a project with a HOME of its own and a stand-in supervisor pane (F.P)
  stops.push(() => F.done());
  const r = { F, laptop: path.join(F.base, 'laptop') };

  // the image's hub, and the project's dashboard registering with it (they share the fixture's HOME)
  const env = F.env(F.withSup({ DEVTEAM_IMAGE_HUB: String(HUB), DEVTEAM_MEMORY_RECORD: 'off' }));
  const hub = spawn(process.execPath, [path.join(kit, 'scripts', 'devteam.mjs'), 'hub'], { cwd: F.base, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let hubOut = '';
  for (const s of [hub.stdout, hub.stderr]) s.on('data', (b) => { hubOut += b; });
  const killHub = () => { try { process.kill(-hub.pid, 'SIGKILL'); } catch {} };
  process.once('exit', killHub);
  stops.push(async () => { process.off('exit', killHub); killHub(); if (hub.exitCode === null && hub.signalCode === null) await new Promise((ok) => { hub.once('exit', ok); setTimeout(ok, 5000).unref(); }); hub.stdout.destroy(); hub.stderr.destroy(); });
  const dash = startDashboard(F.old, env, ['--port', String(DASH)]);
  stops.push(() => dash.stop());
  const listed = poll(async () => {
    const l = await (await fetch(`http://127.0.0.1:${HUB}/instances.json`, { signal: AbortSignal.timeout(5000) })).json();
    return l.instances?.some((x) => x.name === PROJECT);
  }, () => `the hub to list the dashboard (hub: ${hubOut.slice(-300)}; dashboard: ${dash.out().slice(-300)})`, 120000);
  // Chrome's cold first start, which can take 20 s on a fresh runner, is spent while they come up
  await Promise.all([listed, warmChrome()]);

  // the MCP app's site: its metadata document, at a public-looking address only the stub resolver knows
  const cert = path.join(F.base, 'cert');
  fs.mkdirSync(cert);
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', path.join(cert, 'key.pem'), '-out', path.join(cert, 'cert.pem'), '-days', '2', '-subj', `/CN=${APP_HOST}`, '-addext', `subjectAltName=DNS:${APP_HOST}`], { encoding: 'utf8', timeout: 30000 });
  assert.equal(made.status, 0, `openssl makes the app's certificate: ${made.stderr}`);
  r.site = { hits: [], resolved: [], dialled: [] };
  const site = https.createServer({ key: read(path.join(cert, 'key.pem')), cert: read(path.join(cert, 'cert.pem')) }, (q, s) => {
    r.site.hits.push(q.url);
    s.writeHead(200, { 'content-type': 'application/json' });
    s.end(JSON.stringify({ client_id: APP_URL, client_name: 'Example App', redirect_uris: ['http://127.0.0.1/callback'] }));
  });
  const sitePort = await listening(site, 0);
  stops.push(() => closing(site));

  // the gateway, in this process. Its port is in its config, so a port lost to another process means a new gateway
  const logs = [];
  const ttydPage = path.join(F.base, 'ttyd.html');
  fs.writeFileSync(ttydPage, 'ttyd');
  const uploadsDir = path.join(F.base, 'uploads');
  fs.mkdirSync(uploadsDir, { mode: 0o750 });
  for (let i = 0; ; i++) {
    r.port = await freePort();
    r.box = `http://box.localhost:${r.port}`;
    r.dir = path.join(F.base, `gateway-${i}`);
    logs.length = 0;
    r.g = G.createGateway({
      publicUrl: r.box, dir: r.dir, ttydPort: await freePort(), ttydPage, uploadsDir, log: (m) => logs.push(m),
      clientMetadataCa: read(path.join(cert, 'cert.pem')),
      clientMetadataResolve: async (host) => { r.site.resolved.push(host); return host === APP_HOST ? [{ address: PUBLIC_ADDRESS, family: 4 }] : []; },
      clientMetadataDial: (address, port) => { r.site.dialled.push([address, port]); return { host: '127.0.0.1', port: sitePort }; },
    });
    try { await listening(r.g.server, r.port); break; } catch (e) { if (e.code !== 'EADDRINUSE' || i >= 4) throw e; }
  }
  stops.push(() => closing(r.g.server));
  r.boxHost = `box.localhost:${r.port}`;
  r.projectHost = `${PROJECT}.${r.boxHost}`;

  // the owner claims the box in Chrome, with a passkey on its virtual authenticator
  const chrome = await openChrome();
  stops.push(() => chrome.close());
  const p = r.page = await chrome.newPage();
  for (const m of ['Page.enable', 'Runtime.enable', 'Network.enable']) await p.send(m);
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await p.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await p.send('WebAuthn.addVirtualAuthenticator', { options: VIRTUAL });
  // how many times the passkey has signed: each assertion adds one
  r.signed = async () => { const { credentials } = await p.send('WebAuthn.getCredentials', { authenticatorId }); assert.equal(credentials.length, 1, 'one passkey'); return credentials[0].signCount; };
  const token = /claim#([\w-]+)/.exec(logs.join('\n'))?.[1];
  assert.ok(token, 'the gateway printed a claim link');
  await go(p, `${r.box}/auth/claim#${token}`);
  await poll(() => p.ev(`document.readyState === 'complete' && !!document.getElementById('go')?.onclick`), 'the claim page');
  await p.click('#go');
  await poll(() => p.ev(`location.href.startsWith(${JSON.stringify(`${r.box}/`)}) && location.pathname === '/'`), 'the hub, after the claim');

  const { cookies } = await p.send('Network.getCookies', { urls: [`${r.box}/`] });
  r.session = `devteam_session=${cookies.find((c) => c.name === 'devteam_session').value}`;

  // the owner's name, as People would show it (a claim calls them "Owner"), written as the gateway's own save would
  const stateFile = path.join(r.dir, 'state.json');
  const state = JSON.parse(read(stateFile));
  assert.equal(state.people.length, 1, 'the owner alone');
  fs.writeFileSync(`${stateFile}.test`, JSON.stringify({ ...state, people: [{ ...state.people[0], name: OWNER }] }), { mode: 0o600 });
  fs.renameSync(`${stateFile}.test`, stateFile);

  // the computer: a HOME of its own, a folder that isn't a devteam project, an opener that only keeps
  // the link (the test opens it in Chrome), and *.localhost found as a browser finds it (Node asks the
  // system, and not every machine's resolver answers for it)
  fs.mkdirSync(path.join(r.laptop, 'bin'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: r.laptop });
  r.opened = path.join(r.laptop, 'opened.txt');
  for (const n of ['xdg-open', 'open']) fs.writeFileSync(path.join(r.laptop, 'bin', n), `#!${process.execPath}\nrequire('fs').writeFileSync(process.env.OPENED + '.tmp', process.argv[2]); require('fs').renameSync(process.env.OPENED + '.tmp', process.env.OPENED);\n`, { mode: 0o755 });
  const dns = path.join(r.laptop, 'localhost-dns.mjs');
  fs.writeFileSync(dns, `import dns from 'node:dns';\nconst real = dns.lookup;\ndns.lookup = (host, o, cb) => real(/\\.localhost$/.test(host) ? '127.0.0.1' : host, o, cb);\n`);
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DEVTEAM_')));
  r.laptopEnv = { ...own, HOME: r.laptop, PATH: `${path.join(r.laptop, 'bin')}${path.delimiter}${process.env.PATH}`, OPENED: r.opened, NODE_OPTIONS: `--import=${pathToFileURL(dns).href}`, DEVTEAM_TEST: '1', DEVTEAM_TEST_HUB_ORIGIN: r.box };
  return r;
}
if (RUNS) before(async () => { R = await build(); }, { timeout: 240000 });
after(async () => { for (const f of stops.reverse()) { try { await f(); } catch (e) { process.stderr.write(`teardown: ${e.message}\n`); } } });

// a new document at url: by about:blank, so no wait after it is met by the page it left
async function go(p, url) {
  await p.send('Page.navigate', { url: 'about:blank' });
  await poll(() => p.ev(`location.href === 'about:blank'`), 'a blank page');
  p.send('Page.navigate', { url }).catch(() => {});
  await poll(() => p.ev(`location.href !== 'about:blank'`), `a page at ${url.split('?')[0]}`);
}
// a request as a program sends it, to a host of the box: no Origin, and no cookie unless given
const send = (host, method, route, { token, cookie, body, form } = {}) => new Promise((ok, no) => {
  const payload = form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body);
  const q = http.request({ host: '127.0.0.1', port: R.port, method, path: route, agent: false, timeout: 60000, headers: { host, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie } : {}), ...(payload === undefined ? {} : { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }) } }, (s) => {
    let b = '';
    s.on('data', (c) => { b += c; });
    s.on('end', () => { let json = null; try { json = JSON.parse(b); } catch {} ok({ status: s.statusCode, headers: s.headers, body: b, json }); });
  });
  q.on('timeout', () => q.destroy(new Error(`${method} ${route}: no answer in 60 s`)));
  q.on('error', no);
  q.end(payload);
});
// the kit on the computer
function laptop(args) {
  const c = spawn(process.execPath, [path.join(kit, 'scripts', 'devteam.mjs'), ...args], { cwd: R.laptop, env: R.laptopEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  const o = { out: '', err: '' };
  c.stdout.on('data', (d) => { o.out += d; });
  c.stderr.on('data', (d) => { o.err += d; });
  const timer = setTimeout(() => c.kill('SIGKILL'), 90000);
  stops.push(() => { clearTimeout(timer); c.kill('SIGKILL'); }); // a login whose test failed is still waiting
  o.done = new Promise((ok) => c.on('close', (status) => { clearTimeout(timer); ok({ status, ...o }); }));
  return o;
}
const storeFile = () => path.join(R.laptop, '.devteam', 'hubs', `${R.boxHost.replace(':', '_')}.json`);
const stored = () => { assert.ok(fs.existsSync(storeFile()), 'the computer holds no sign-in: E1 did not complete'); return JSON.parse(read(storeFile())); };
const lines = () => fs.readdirSync(R.F.logDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => read(path.join(R.F.logDir, f)).split('\n').filter(Boolean).map((l) => JSON.parse(l)));
// the consent page at link in the owner's Chrome, allowed with the passkey; its words, once the passkey signed exactly once more
async function allow(link) {
  const p = R.page;
  // the page authorize answered, whichever it is: a refusal fails here with its own words. The gateway's
  // error page breaks its own policy (an inline script it doesn't allow), so that is held until the page is known
  const broke = [];
  const heldAll = p.spare((v) => { if (!v.document.startsWith(`${R.box}/auth/grant/authorize`)) return false; broke.push(v); return true; });
  await go(p, link);
  await poll(() => p.ev(`document.readyState === 'complete' && !!document.body?.innerText.trim()`), 'authorize to answer');
  const words = await p.ev('document.body.innerText');
  assert.ok(await p.ev(`!!document.getElementById('allow')?.onclick`), `not the consent page: ${words.replace(/\s+/g, ' ')}`);
  assert.deepEqual(broke, [], 'the consent page keeps its own policy');
  heldAll();
  const before = await R.signed();
  await p.click('#allow');
  // sent back to the computer, or told why not on the page
  const back = `location.hostname === '127.0.0.1' && location.pathname === '/callback'`;
  await poll(() => p.ev(`(${back}) || !!document.getElementById('err')?.textContent`), 'the way back to the computer');
  assert.ok(await p.ev(back), `Allow was refused: ${await p.ev(`document.getElementById('err')?.textContent`)}`);
  assert.equal(await R.signed(), before + 1, 'the passkey signed once, for this consent');
  return words;
}
// an initialize as an MCP client sends it
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'a test client', version: '1' } } };
const mcp = (token) => send(R.boxHost, 'POST', '/mcp', { token, body: INIT });
const served = (r) => { assert.equal(r.status, 200, r.body); assert.equal(r.json.result?.serverInfo?.name, 'devteam', r.body); };
const refusedFor = (r, scope, what) => { assert.equal(r.status, 403, `${what}: ${r.status} ${r.body}`); assert.equal(r.headers['www-authenticate'], `Bearer error="insufficient_scope"${scope ? `, scope="${scope}"` : ''}`, what); };
// a document at an address the client was given: on the box's own host, or it isn't followed
const getJson = async (url) => { const u = new URL(url); assert.equal(u.host, R.boxHost, url); const r = await send(u.host, 'GET', u.pathname); assert.equal(r.status, 200, `${url}: ${r.body}`); return r.json; };
// what an MCP client learns from /mcp alone, each address read from the answer before it (RFC 9728, RFC 8414)
async function discover() {
  const r = await mcp();
  assert.equal(r.status, 401, r.body);
  const named = /^Bearer .*resource_metadata="([^"]+)"/.exec(r.headers['www-authenticate'] ?? '')?.[1];
  assert.ok(named, `the 401 names the resource metadata: ${r.headers['www-authenticate']}`);
  const resource = await getJson(named);
  assert.equal(resource.authorization_servers?.length, 1, JSON.stringify(resource));
  const issuer = resource.authorization_servers[0];
  const server = await getJson(`${issuer}/.well-known/oauth-authorization-server`);
  assert.equal(server.issuer, issuer);
  return { resource, server };
}
// the grants as the hub lists them to the owner
const grantsNow = async () => { const r = await send(R.boxHost, 'GET', '/auth/grant/list', { cookie: R.session }); assert.equal(r.status, 200, r.body); return r.json.grants; };
const story = {}; // E2's thread, which E5 and E6 post to

test('E1 SB-S4: devteam login completes through the consent page in Chrome with a fresh passkey assertion, and whoami --hub names the owner', E2E, async (t) => {
  await t.test('E1a login completes, the passkey asked once for this consent', async () => {
    const login = laptop(['login', R.boxHost, '--label', LABEL]);
    await poll(() => fs.existsSync(R.opened), () => `the login to open the browser: ${login.out}${login.err}`);
    const words = await allow(read(R.opened));
    assert.match(words, /Let devteam sign in to your hub as you\?/);
    assert.ok(words.includes(`Computer: ${LABEL}`), `the consent page names the computer: ${words}`);
    const done = await login.done;
    assert.equal(done.status, 0, done.err || done.out);
    assert.deepEqual(stored().scopes, ['hub:read', 'threads:write', 'mcp']);
  });
  await t.test('E1b whoami --hub names the owner', async () => {
    const who = await laptop(['whoami', '--hub']).done;
    assert.equal(who.status, 0, who.err || who.out);
    assert.ok(who.out.includes(`${R.boxHost}: signed in as ${OWNER} (`), `whoami --hub names the owner: ${who.out}`);
  });
  await t.test('E1c the hub takes an Allow only with the passkey\'s answer to that consent', async () => {
    // the login's own link again, three consents of it: each asks for its challenge, the passkey answers the first's
    await go(R.page, read(R.opened));
    await poll(() => R.page.ev(`!!document.getElementById('allow')?.onclick`), 'the consent page');
    const got = await R.page.ev(`(async () => {
      const send = async (path, body) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
      const bytes = (x) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const text = (x) => btoa(String.fromCharCode(...new Uint8Array(x))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
      const consents = [];
      for (let i = 0; i < 3; i++) consents.push(/const consent = "([\\w-]{43})"/.exec(await (await fetch(location.href)).text())[1]);
      const asked = [];
      for (const consent of consents) asked.push(await send('/auth/grant/consent/options', { consent }));
      const o = asked[0];
      const c = await navigator.credentials.get({ publicKey: { challenge: bytes(o.challenge), rpId: o.rpId, userVerification: o.userVerification, allowCredentials: o.allowCredentials.map((k) => ({ ...k, id: bytes(k.id) })) } });
      const assertion = { rawId: text(c.rawId), clientDataJSON: text(c.response.clientDataJSON), authenticatorData: text(c.response.authenticatorData), signature: text(c.response.signature), userHandle: c.response.userHandle ? text(c.response.userHandle) : null };
      const allow = async (consent, more) => { const r = await send('/auth/grant/consent', { consent, decision: 'allow', ...more }); return [r.status, r.redirect ? 'a way back' : r.error]; };
      return { asked: asked.map((a) => a.status), none: await allow(consents[2], {}), another: await allow(consents[1], { assertion }), own: await allow(consents[0], { assertion }) };
    })()`);
    assert.deepEqual(got.asked, [200, 200, 200], 'each consent has its own challenge');
    assert.deepEqual(got.none, [400, 'Your passkey wasn\'t accepted: unknown passkey.'], 'an Allow with no passkey answer');
    assert.deepEqual(got.another, [400, 'Your passkey wasn\'t accepted: unknown or expired challenge.'], 'an Allow with the answer to another consent');
    assert.deepEqual(got.own, [200, 'a way back'], 'the same answer, for its own consent');
  });
});

test('E2 SB-S4: a turn posted with the stored sign-in is the owner\'s words from that computer, never a ruling', E2E, async (t) => {
  const { F } = R;
  const token = stored().tokens['/'].access_token;
  const q = F.sup(['ask', '--reasons', 'missing-info', '--question', 'Ship the pricing page this week?', '--choices', JSON.stringify([{ label: 'Yes' }, { label: 'No' }]), '--recommendation', 'Yes', '--stake', '1', '--urgency', '1']).match(/q-\d{8}-\d{9}-[a-z0-9-]+/)[0];
  const T = story.thread = F.owner(['thread', 'new', 'About the pricing page', '--subject', JSON.stringify({ kind: 'item', ref: `question:${q}` })]).split('\n')[0].trim();
  const r = await send(R.projectHost, 'POST', '/api/thread-say', { token, body: { id: T, text: 'Yes, ship it' } });
  assert.equal(r.status, 200, r.body);
  const U = r.json.out.split('\n')[0].trim();
  await t.test('E2a the turn is marked via the grant', async () => {
    const grants = await grantsNow();
    const g = grants.find((x) => x.label === LABEL);
    assert.ok(g, `the hub lists the computer's grant: ${JSON.stringify(grants)}`);
    const turn = lines().find((l) => l.type === 'turn' && l.id === U);
    assert.deepEqual([turn?.by, turn?.via, turn?.via_label, turn?.owner_act, turn?.proof], ['owner', `grant:${g.id}`, LABEL, false, undefined]);
  });
  await t.test('E2b the supervisor\'s pane is typed "from owner via <computer>", not a ruling', async () => {
    const want = `[devteam thread ${T} from owner via ${LABEL} on question ${q}, not a ruling] Yes, ship it (whole)`;
    await poll(() => F.P.typed().includes('Yes, ship it'), 'the turn in the pane', 30000);
    assert.ok(F.P.typed().includes(want), `the pane was typed ${JSON.stringify(F.P.typed())}, not ${want}`);
  });
  await t.test('E2c the dashboard draws the turn as <name> via <computer>', async () => {
    await go(R.page, `http://${R.projectHost}/#talk/${T}`);
    const meta = await poll(() => R.page.ev(`[...document.querySelectorAll('.tl-turn.owner')].find((x) => x.textContent.includes('Yes, ship it'))?.querySelector('.meta')?.textContent`), 'the turn in the dashboard\'s thread');
    assert.ok(meta.startsWith(`${OWNER} via ${LABEL} · `), `drawn as: ${meta}`);
  });
  await t.test('E2d answer --from-turn refuses it, as a computer\'s post', () => {
    assert.match(F.fails(['answer', q, 'Yes', '--from-turn', U], F.SUP), /a post from a computer is not the owner's ruling/);
  });
});

test('E3 SB-S5: from /mcp alone a client finds where to sign in; the stored /mcp token is served by devteam with no tools, the / token refused', E2E, async (t) => {
  const { tokens } = stored();
  await t.test('E3a the 401 names the resource metadata, which names the authorization server, whose metadata names authorize', async () => {
    const { resource, server } = await discover();
    assert.equal(resource.resource, `${R.box}/mcp`);
    assert.equal(server.authorization_endpoint, `${R.box}/auth/grant/authorize`);
  });
  await t.test('E3b the /mcp token: initialize answers server devteam, and there are no tools', async () => {
    served(await mcp(tokens['/mcp'].access_token));
    const list = await send(R.boxHost, 'POST', '/mcp', { token: tokens['/mcp'].access_token, body: { jsonrpc: '2.0', id: 2, method: 'tools/list' } });
    assert.deepEqual(list.json?.result, { tools: [] }, list.body);
  });
  await t.test('E3c the / token is refused at /mcp', async () => refusedFor(await mcp(tokens['/'].access_token), 'mcp', '/mcp with the / token'));
});

test('E4 SB-S5: a client named by a metadata URL signs itself in through the consent page, and gets only /mcp', E2E, async (t) => {
  const { resource, server } = await discover();
  const answers = [];
  const back = http.createServer((q, s) => { const u = new URL(q.url, 'http://127.0.0.1'); if (u.pathname === '/callback') answers.push(u.searchParams); s.end('ok'); });
  const redirect = `http://127.0.0.1:${await listening(back, 0)}/callback`;
  t.after(() => closing(back));
  const verifier = b64u(crypto.randomBytes(32));
  const link = (over) => `${server.authorization_endpoint}?${new URLSearchParams({ response_type: 'code', client_id: APP_URL, redirect_uri: redirect, code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state: 'st-1', resource: resource.resource, scope: 'mcp', ...over })}`;
  const token = (form) => { const u = new URL(server.token_endpoint); return send(u.host, 'POST', u.pathname, { form: { client_id: APP_URL, ...form } }); };
  let signedIn = null;
  await t.test('E4a it signs in with its document read from the address the resolver gave, and /mcp serves it', async () => {
    const words = await allow(link());
    assert.match(words, /Let Example App sign in to your hub as you\?/);
    assert.ok(words.includes(`from ${APP_HOST}`), words);
    assert.deepEqual(R.site, { hits: ['/oauth/client.json'], resolved: [APP_HOST], dialled: [[PUBLIC_ADDRESS, 443]] });
    assert.deepEqual([answers[0]?.get('state'), answers[0]?.get('iss')], ['st-1', server.issuer]);
    const r = await token({ grant_type: 'authorization_code', code: answers[0].get('code'), code_verifier: verifier, redirect_uri: redirect, resource: resource.resource });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json.scope, 'mcp');
    signedIn = r.json;
    served(await mcp(signedIn.access_token));
  });
  await t.test('E4b its token opens nothing else, and it can get no other', async () => {
    assert.ok(signedIn, 'E4a did not sign it in');
    refusedFor(await send(R.boxHost, 'GET', '/box.json', { token: signedIn.access_token }), 'hub:read', '/box.json');
    refusedFor(await send(R.projectHost, 'POST', '/api/thread-say', { token: signedIn.access_token, body: { id: story.thread, text: 'from the app' } }), 'threads:write', '/api/thread-say');
    const wider = await token({ grant_type: 'refresh_token', refresh_token: signedIn.refresh_token, resource: `${R.box}/` });
    assert.deepEqual([wider.status, wider.json?.error], [400, 'invalid_target'], wider.body);
  });
  await t.test('E4c asking for more is refused at authorize, with no consent page', async () => {
    for (const [over, error] of [[{ resource: `${R.box}/`, scope: 'hub:read' }, 'invalid_target'], [{ scope: 'mcp threads:write' }, 'invalid_scope']]) {
      const n = answers.length;
      await go(R.page, link(over));
      await poll(() => answers.length > n || R.page.ev(`!!document.getElementById('allow')`), 'authorize to answer', 30000);
      assert.deepEqual([answers[n]?.get('error'), answers[n]?.has('code')], [error, false], `${JSON.stringify(over)}: a consent page or another answer`);
    }
  });
});

test('E5 SB-S4: the stored / token, good for a read, is refused on /operator/thread-say and /api/pane-answer', E2E, async (t) => {
  const token = stored().tokens['/'].access_token;
  assert.equal((await send(R.boxHost, 'GET', '/box.json', { token })).status, 200, 'the token is live');
  for (const [name, host, route] of [['E5a', R.boxHost, '/operator/thread-say'], ['E5b', R.projectHost, '/api/pane-answer']]) {
    await t.test(`${name} ${route}`, async () => refusedFor(await send(host, 'POST', route, { token, body: { id: story.thread, text: 'no' } }), null, route));
  }
});

test('E6 SB-S6: revoked under Your computers and apps, the computer\'s next post and its refresh are refused', E2E, async (t) => {
  const p = R.page;
  const s = stored();
  const say = (token, text) => send(R.projectHost, 'POST', '/api/thread-say', { token, body: { id: story.thread, text } });
  const refresh = (refresh_token) => send(R.boxHost, 'POST', '/auth/grant/token', { form: { grant_type: 'refresh_token', refresh_token, client_id: 'devteam', resource: `${R.box}/` } });
  // live until then: it renews, the new token posts, and so do the ones the login stored
  const renewed = await refresh(s.refresh_token);
  assert.equal(renewed.status, 200, renewed.body);
  const { access_token: access, refresh_token: next } = renewed.json;
  const live = await say(access, 'Before the revoke');
  assert.equal(live.status, 200, live.body);
  const held = await say(s.tokens['/'].access_token, 'Before the revoke, with the stored token');
  assert.equal(held.status, 200, held.body);
  served(await mcp(s.tokens['/mcp'].access_token));

  const others = (list) => list.filter((g) => g.label !== LABEL).map((g) => [g.id, g.ended]);
  const was = others(await grantsNow());
  await go(p, `${R.box}/#settings`);
  const row = `[...document.querySelectorAll('#oa-grants .grant')].find((x) => x.querySelector('.nm')?.textContent === ${JSON.stringify(`devteam on ${LABEL}`)})`;
  const id = await poll(() => p.ev(`(${row})?.dataset.grant`), 'the computer under Your computers and apps');
  await p.click(`#oa-grants .grant[data-grant="${id}"] button`);
  await poll(() => p.ev(`!!document.querySelector('#oa-grant-confirm button.danger')`), 'the confirm');
  await p.click('#oa-grant-confirm button.danger');
  await poll(() => p.ev(`!(${row})`), 'the row to go');
  const grants = await grantsNow();
  await t.test('E6a that grant alone is ended, as revoked', () => {
    assert.equal(grants.find((g) => g.id === id)?.ended?.reason, 'revoked');
    assert.ok(was.length, 'no other sign-in to compare with: E4 made none');
    assert.deepEqual(others(grants), was, 'the other client\'s sign-in is as it was');
  });
  await t.test('E6b the next post with its token is refused, and so is every token it holds', async () => {
    for (const [what, r] of [
      ['the renewed token', await say(access, 'After the revoke')],
      ['the stored token', await say(s.tokens['/'].access_token, 'After the revoke, with the stored token')],
      ['the stored /mcp token', await mcp(s.tokens['/mcp'].access_token)],
    ]) {
      assert.equal(r.status, 401, `${what}: ${r.body}`);
      assert.match(r.headers['www-authenticate'], /^Bearer error="invalid_token"/, what);
    }
  });
  await t.test('E6c its refresh is refused', async () => {
    const r = await refresh(next);
    assert.deepEqual([r.status, r.json?.error], [400, 'invalid_grant'], `the refresh was answered ${r.status} ${r.json?.error ?? 'with new tokens'}`);
  });
});

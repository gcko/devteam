// The gateway's grant error page (cloud/gateway/assets.mjs, createHubGrant's words(); hub-grant@1 §4: 400,
// HTML, words only) runs under its own Content-Security-Policy with nothing in it that the policy blocks
// (kit-2071). A real gateway answers a signed-in owner over HTTP; each refusal of authorize that gets the
// page is read as a browser would read it: its scripts against the script sources the answer's policy names.
// Ports: the hub's +0 and the instance base +1 are named and never bound; the gateway +40, its terminal +41 (never bound).
// Run: node --test --test-concurrency=1 test/gateway-grant-error-csp.test.mjs
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PORTS } from './lib/kit.mjs';

process.env.DEVTEAM_HUB_PORT = String(PORTS);
process.env.DEVTEAM_PORT_BASE = String(PORTS + 1);
delete process.env.DEVTEAM_CLAIM_TOKEN;
// imported after the ports are set: the gateway reads them once, at import
const G = await import('../cloud/gateway.mjs');
const PORT = PORTS + 40;
const HOST = `box.localhost:${PORT}`;

// The policy the page had before kit-2071, which it may never be looser than.
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const directives = (csp) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter(([k]) => k).map(([k, ...v]) => [k.toLowerCase(), v]));
const hashOf = (code) => `'sha256-${crypto.createHash('sha256').update(code).digest('base64')}'`;
// Every script of the page that the policy does not allow, as text. An inline script needs its hash, or
// 'unsafe-inline' with no hash or nonce beside it; an inline handler or a javascript: address needs the
// latter; a script file is never allowed here, as the page has no source to name.
function blocked(html, csp) {
  const d = directives(csp);
  const sources = d.get('script-src') ?? d.get('default-src') ?? ["'unsafe-inline'"];
  const inline = sources.includes("'unsafe-inline'") && !sources.some((s) => /^'(sha\d+|nonce)-/.test(s));
  const out = [];
  for (const [tag, attrs, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi)) {
    if (/\bsrc\s*=/i.test(attrs) || !(inline || sources.includes(hashOf(code)))) out.push(tag);
  }
  const markup = html.replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  if (!inline) for (const [tag] of markup.matchAll(/<[a-z][^>]*(?:\son[a-z]+\s*=|=\s*["']?\s*javascript:)[^>]*>/gi)) out.push(tag);
  return out;
}
const words = (html) => html.replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-grant-csp-'));
const token = crypto.randomBytes(32);
let server;
before(async () => {
  const at = Date.now();
  const key = { id: 'k-owner', userId: 'u', jwk: {}, alg: -7, signCount: 0, name: 'passkey 1', rp: 'box.localhost', createdAt: new Date(at).toISOString() };
  fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify({ passkeys: [key], claimHash: null, sessions: [{ hash: crypto.createHash('sha256').update(token).digest('base64url'), method: key.id, at, expires: at + 3600e3 }] }));
  const uploadsDir = path.join(tmp, 'uploads');
  fs.mkdirSync(uploadsDir, { mode: 0o750 });
  const ttydPage = path.join(tmp, 'ttyd.html');
  fs.writeFileSync(ttydPage, 'ttyd');
  ({ server } = G.createGateway({ publicUrl: `http://${HOST}`, dir: tmp, ttydPort: PORTS + 41, ttydPage, uploadsDir, clientMetadata: async () => null, log: () => {} }));
  await new Promise((ok, no) => { server.once('error', no); server.listen(PORT, '127.0.0.1', ok); });
});
after(async () => {
  server?.closeAllConnections();
  if (server?.listening) await new Promise((ok) => server.close(ok));
  fs.rmSync(tmp, { recursive: true, force: true });
});
// GET authorize as the signed-in owner
const authorize = (query) => new Promise((ok, no) => {
  const r = http.get({ host: '127.0.0.1', port: PORT, path: `/auth/grant/authorize?${query}`, headers: { host: HOST, cookie: `devteam_session=${token.toString('base64url')}` }, timeout: 20e3 }, (res) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { body += c; });
    res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body }));
    res.on('error', no);
  });
  r.on('timeout', () => r.destroy(new Error('no answer in 20 s')));
  r.on('error', no);
});

const APP = 'client_id=devteam&redirect_uri=http%3A%2F%2F127.0.0.1%3A53682%2Fcb';
const REFUSALS = [
  ['a bad client_id', 'client_id=not-a-client', "This app can't sign in: couldn't read this app's details."],
  ['no client_id', '', 'This sign-in names no app, or more than one.'],
  ['a redirect_uri the app may not use', 'client_id=devteam&redirect_uri=https%3A%2F%2Felsewhere.example%2F', 'This app may not send you back to that address.'],
  ['no label', APP, "devteam login sends the computer's label; this sign-in has none."],
  ['a query over 8 KB', `x=${'a'.repeat(9000)}`, 'This sign-in request is too long.'],
];
for (const [what, query, said] of REFUSALS) {
  test(`the grant error page, ${what}: its title and words, 400, and no script its policy blocks`, async () => {
    const r = await authorize(query);
    assert.equal(r.status, 400);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.deepEqual(blocked(r.body, r.headers['content-security-policy']), [], 'scripts the policy blocks');
    assert.equal(r.headers['content-security-policy'], POLICY, 'the policy, no looser than it was');
    const [, title] = /<title>([^<]*)<\/title>/.exec(r.body) ?? [];
    assert.equal(words(title ?? ''), "Can't sign in", 'the title');
    const [, main] = /<body><main>([\s\S]*)<\/main><\/body><\/html>$/.exec(r.body) ?? [];
    assert.equal(main && words(main.replace('</h1>', '</h1>\n')), `Can't sign in\n${said}`, 'the words, in a whole page');
    assert.match(r.body, /<style>[^<]*max-width:440px/, 'its style');
  });
}

// The reader above can tell a blocked script from an allowed one, so an empty list means something.
test('the reader finds each kind of script a policy blocks, and passes one it allows', () => {
  const page = '<p>a</p><script>go()</script>';
  assert.deepEqual(blocked(page, POLICY), ['<script>go()</script>'], 'no script-src: default-src rules');
  assert.deepEqual(blocked(page, `${POLICY}; script-src ${hashOf('go()')}`), [], 'its hash');
  assert.deepEqual(blocked(page, `${POLICY}; script-src ${hashOf('stop()')}`), ['<script>go()</script>'], "another script's hash");
  assert.deepEqual(blocked(page, `${POLICY}; script-src 'unsafe-inline'`), [], "'unsafe-inline'");
  for (const x of ['<script src="/a.js"></script>', '<b onclick="go()">', '<a href="javascript:go()">', '<script>go()']) assert.deepEqual(blocked(x, POLICY), [x], x);
});

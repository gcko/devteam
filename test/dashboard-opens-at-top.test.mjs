// kit-1869: where the dashboard's page is scrolled once it has loaded. Its first route writes #overview into the
// address; written before the HTML has been read to its end, Chrome then scrolls to that section as parsing ends. So
// the page draws and routes only once parsing is over (views/data/boot.ts, loadNow). A proxy in front of one dashboard
// holds a file, or the end of the HTML, until the page has done what the case needs, never for a fixed time.
// Ports: +2 the dashboard's hub, +5 the proxy, +50 the instance base (the dashboard is on a free port)
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PORTS, bareProject, dashboardOnFreePort } from './lib/kit.mjs';
import { canDrive, openChrome } from './lib/chrome.mjs';
import { warmChrome } from './lib/chrome-warm.mjs';
import { AT_REST, soonIn } from './lib/dashboard-page.mjs';

const skip = canDrive ? false : 'needs Chrome and a Node with WebSocket';
const HOME_URL = `http://127.0.0.1:${PORTS + 5}/`;
// Back and Forward are tried from an address with a query: to one that is a section's id alone, Chrome's Back goes to
// that section's top whatever the scroll was, however fast the page loads
const UNDER = '#overview?th=open';
const PEEK = '#overview?th=open&p=file%3Fpath%3DAGENTS.md';
// The page's own limit on its wait for the end of parsing, read from its source so the two can't part. NO_LIMIT makes it
// never run out: a slow runner can't end the wait before the test lets the HTML go, and a read that waits when it
// shouldn't never draws
const LIMIT = Number(/const PARSE_WAIT_MS = (\d+);/.exec(fs.readFileSync(new URL('../apps/dashboard/src/views/data/boot.ts', import.meta.url), 'utf8'))?.[1]);
const NO_LIMIT = `(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => (ms === ${LIMIT} ? 0 : st(f, ms, ...a)); })()`;
// An image asked for as parsing ends and never answered (the proxy's /held-image): the document stays at 'interactive'
const HELD_IMAGE = "document.addEventListener('DOMContentLoaded', () => { window.__image = new Image(); window.__image.src = '/held-image'; setTimeout(() => { window.__parsed = true; }, 0); })";
// long enough for a page that routes before parsing ends to have routed: main does it within a few ms of its data
const SETTLE_MS = 1500;
let base, dash, proxy, chrome;
// the hold in force: kind 'chunk' (the script with marked and DOMPurify), 'tail' (the HTML's end), 'cut' (the
// same, then the connection dropped in its place), 'data' (the data, with an image that never comes) or null
let hold = { kind: null };
const holding = (kind) => { let release; const gate = new Promise((r) => { release = r; }); hold = { kind, gate, held: 0, release }; return hold; };

before(async () => {
  if (!canDrive) return;
  await warmChrome();
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-opens-at-top-'));
  const env = { ...process.env, HOME: base, DEVTEAM_HUB_PORT: String(PORTS + 2), DEVTEAM_PORT_BASE: String(PORTS + 50), CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex') };
  for (const k of Object.keys(env)) if (/^DEVTEAM_/.test(k) && !['DEVTEAM_HUB_PORT', 'DEVTEAM_PORT_BASE'].includes(k) && !/^DEVTEAM_TEST_/.test(k)) delete env[k];
  for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
  let port;
  ({ dash, port } = await dashboardOnFreePort(bareProject(base, 'top'), env));
  proxy = http.createServer((q, s) => {
    const mine = hold;
    if (q.url === '/held-image') return;
    const up = http.request({ host: '127.0.0.1', port, path: q.url, method: q.method, headers: { ...q.headers, host: `127.0.0.1:${port}`, 'accept-encoding': 'identity' } }, (a) => {
      const parts = [];
      a.on('data', (d) => parts.push(d));
      a.on('end', async () => {
        const body = Buffer.concat(parts), headers = { ...a.headers };
        delete headers['content-length'];
        delete headers['transfer-encoding'];
        if (mine.kind === 'chunk' && q.url.endsWith('.js') && body.includes('DOMPurify')) { mine.held++; await mine.gate; }
        if (mine.kind === 'data' && q.url === '/api/data') { mine.held++; await mine.gate; }
        const end = q.url === '/' ? body.lastIndexOf('</body>') : -1;
        if (mine.kind === 'cut' && end > 0) headers['content-length'] = String(body.length);
        s.writeHead(a.statusCode, headers);
        if (['tail', 'cut'].includes(mine.kind) && end > 0) {
          mine.held++;
          s.write(body.subarray(0, end));
          await mine.gate;
          return void (mine.kind === 'cut' ? s.destroy() : s.end(body.subarray(end)));
        }
        s.end(body);
      });
    });
    up.on('error', () => s.destroy());
    q.pipe(up);
  });
  await new Promise((r) => proxy.listen(PORTS + 5, '127.0.0.1', r));
  chrome = await openChrome();
});
after(async () => {
  hold.release?.();
  await chrome?.close();
  proxy?.closeAllConnections();
  proxy?.close();
  await dash?.stop();
  if (base) fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

// A new tab at the dashboard with this hash and this hold, loaded, routed and at rest. A window 500 px tall, so
// Overview is taller than it and a scroll down to its section has room.
async function opened(t, hash, kind) {
  const h = holding(kind);
  const p = await chrome.newPage();
  // the tab itself, not only its connection: one left open goes on reading data
  t.after(async () => { await p.send('Page.close').catch(() => {}); p.close(); });
  t.after(() => h.release());
  const soon = soonIn(p);
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  await p.send('Network.enable');
  await p.send('Network.setCacheDisabled', { cacheDisabled: true });
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 500, deviceScaleFactor: 1, mobile: false });
  if (['tail', 'data'].includes(kind)) await p.send('Page.addScriptToEvaluateOnNewDocument', { source: NO_LIMIT });
  if (kind === 'data') await p.send('Page.addScriptToEvaluateOnNewDocument', { source: HELD_IMAGE });
  await p.send('Page.navigate', { url: HOME_URL + hash });
  if (kind === 'chunk') {
    await soon("document.readyState === 'interactive'", 'the HTML read to its end, a script still out');
    // the script is async: parsing can end before the proxy has it
    for (const end = Date.now() + 30000; Date.now() < end && !h.held;) await new Promise((r) => setTimeout(r, 50));
    assert.ok(h.held >= 1, 'the script with marked and DOMPurify is held');
  } else if (kind === 'data') {
    await soon("window.__parsed && document.readyState === 'interactive'", 'the HTML read to its end, an image still out');
    for (const end = Date.now() + 30000; Date.now() < end && !h.held;) await new Promise((r) => setTimeout(r, 50));
    assert.ok(h.held >= 1, 'the first data is held');
  } else if (kind) {
    await soon("typeof DATA !== 'undefined'", 'the page running before its HTML ends');
    await soon("performance.getEntriesByType('resource').some((e) => new URL(e.name).pathname === '/api/data' && e.responseEnd > 0)", "the page's own first data read while the HTML is held");
    assert.ok(h.held >= 1, "the HTML's end is held");
    for (const end = Date.now() + SETTLE_MS; Date.now() < end && !(await p.ev('ROUTED'));) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await p.ev('document.readyState'), 'loading', "the HTML's end is still held");
  }
  h.release();
  // a document whose connection dropped stays at 'loading' for good
  await soon(`document.readyState === '${{ cut: 'loading', data: 'interactive' }[kind] ?? 'complete'}' && typeof DATA !== 'undefined' && !!DATA && ROUTED`, 'the page loaded and routed');
  await p.ev(AT_REST);
  return { p, soon };
}
const WHERE = "(() => { const r = document.getElementById(PAGE_NOW).getBoundingClientRect(); return { page: PAGE_NOW, hash: location.hash, y: scrollY, top: Math.round(r.top), room: document.documentElement.scrollHeight - innerHeight }; })()";

for (const [kind, what] of [['chunk', 'the script with marked and DOMPurify slow'], ['tail', 'the end of its HTML slow'], [null, 'nothing slow']]) {
  test(`opened with no hash, ${what}: the page is at the top of Overview`, { skip, timeout: 120000 }, async (t) => {
    const { p } = await opened(t, '', kind);
    const w = await p.ev(WHERE);
    assert.equal(w.page, 'overview');
    assert.equal(w.hash, '#overview', 'the first route wrote its address');
    assert.ok(w.room > 200, `Overview has room to be scrolled (${w.room} px)`);
    assert.equal(w.y, 0, `scrolled ${w.y} px down`);
  });
}
for (const [kind, what] of [['tail', 'the end of its HTML slow'], [null, 'nothing slow']]) {
  test(`a link that names a section, ${what}: that section is shown, its start in view`, { skip, timeout: 120000 }, async (t) => {
    for (const id of ['goals', 'overview']) {
      const { p } = await opened(t, `#${id}`, kind);
      const w = await p.ev(WHERE);
      assert.equal(w.page, id);
      assert.equal(w.hash, `#${id}`);
      assert.ok(w.top >= 0 && w.top < 250, `#${id} starts ${w.top} px down the window`);
    }
  });
}
for (const [kind, what] of [['tail', 'the end of its HTML slow'], [null, 'nothing slow']]) {
  test(`Back and Forward over a side panel keep the scroll, ${what}`, { skip, timeout: 120000 }, async (t) => {
    const { p, soon } = await opened(t, UNDER, kind);
    await p.ev('(window.scrollTo(0, 150), true)');
    await p.ev(AT_REST);
    await p.ev(`(location.hash = ${JSON.stringify(PEEK)}, true)`);
    await soon('peekIsOpen()', 'the side panel open');
    await p.ev(AT_REST);
    assert.equal(await p.ev('scrollY'), 150, 'the panel opened where the page was');
    await p.ev('(history.back(), true)');
    await soon(`location.hash === ${JSON.stringify(UNDER)} && !peekIsOpen()`, 'Back closed the panel');
    await p.ev(AT_REST);
    assert.equal(await p.ev('scrollY'), 150, 'Back kept the scroll');
    await p.ev('(history.forward(), true)');
    await soon(`location.hash === ${JSON.stringify(PEEK)} && peekIsOpen()`, 'Forward opened it again');
    await p.ev(AT_REST);
    assert.equal(await p.ev('scrollY'), 150, 'Forward kept the scroll');
  });
}
test('the connection drops before the end of the HTML: the page still draws its data, and a later read at once', { skip, timeout: 120000 }, async (t) => {
  assert.ok(LIMIT > 0, "the page's limit is PARSE_WAIT_MS in views/data/boot.ts");
  const { p, soon } = await opened(t, '', 'cut');
  assert.ok(hold.held >= 1, "the HTML's end never came");
  assert.equal((await p.ev(WHERE)).page, 'overview');
  assert.equal(await p.ev("document.getElementById('loading').hidden"), true, 'nothing says it is still loading');
  await p.ev(`(${NO_LIMIT}, load({ force: true }).then(() => { window.__again = true; }), true)`);
  await soon('window.__again', 'a later read drawn without a wait of its own');
});
test('the data comes after the HTML is read but before the page has all its files: it is drawn at once', { skip, timeout: 120000 }, async (t) => {
  const { p } = await opened(t, '', 'data');
  const w = await p.ev(WHERE);
  assert.equal(w.page, 'overview');
  assert.equal(w.y, 0, `scrolled ${w.y} px down`);
});

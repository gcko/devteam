// kit-736: the hub's one-off messages on kit-730's flash bar and toast (flash@1, test/contracts/flash.md). Each
// check is a row of the ticket's acceptance table: the list failing (hub-list), the box alert (box-alert), a
// project the hub doesn't know yet (frame:<host>), a fleet refusal (fleet:<name>), a failed test notification
// (push-test) and "Test sent" as a toast, a failed permission (push-perm), and a refused operator-thread post,
// close or start (op-thread:<id>), each with its Open; the composer's field checks stay in #e-tl and raise none.
// Real headless Chrome over the Overview's fixture hub (test/lib/hub-overview-chrome-fixture.mjs): a stand-in
// dashboard on each project's port answers the hub's fleet asks. Failures come from window.fetch wrapped in the
// page (window.__next: the next request to a path answers that status and body, or rejects), and the operator's
// thread routes are answered there too, by a fake that keeps its threads in the page.
// Run: /usr/local/bin/node --test --test-concurrency=2 test/flash-hub.test.mjs (Node 22: on 18 the Chrome tests skip)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORTS, bareProject, dashboardOnFreePort, until } from './lib/kit.mjs';
import { canDrive, openChrome } from './lib/chrome.mjs';
import { defer, hello } from './lib/hub-overview-fixture.mjs';
import { fixtureHub, freePorts, cardOf, kBtn, textK } from './lib/hub-overview-chrome-fixture.mjs';

const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REFUSED = 'refused for the test';
const OVERVIEW = '\u0000overview'; // state.ts's key for the Overview

// In the page, before its own script: the fetch wrapper and the fake operator.
const INIT = `(() => {
  window.__next = {};
  window.__seen = [];
  const at0 = new Date(Date.now() - 60000).toISOString();
  window.__ops = { n: 1, op: { state: 'ready', can_start: false, box: false, session: 'devteam-operator' }, threads: [
    { id: 't-1', title: 'About alpha', subject: null, status: 'open', turns: [{ id: 'u-1', by: 'owner', at: at0, text: 'hello' }], created_at: at0, activity_at: at0 },
  ] };
  const f0 = window.fetch.bind(window);
  const answer = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
  const now = () => new Date().toISOString();
  const operator = (action, o) => {
    const S = window.__ops;
    let b = {};
    try { b = o && o.body ? JSON.parse(o.body) : {}; } catch {}
    const t = S.threads.find((x) => x.id === b.id);
    if (action === 'threads') return answer(200, { threads: S.threads, operator: S.op });
    if (action === 'thread-say') { if (!t) return answer(404, { error: 'no such thread' }); t.turns.push({ id: 'u-' + (++S.n), by: 'owner', at: now(), text: b.text }); t.activity_at = now(); return answer(200, { out: t.id + "\\nsent to the operator's pane" }); }
    if (action === 'thread-new') { const id = 't-' + (++S.n), at = now(); S.threads.push({ id, title: b.title || 'New', subject: null, status: 'open', turns: [{ id: 'u-' + S.n, by: 'owner', at, text: b.text }], created_at: at, activity_at: at }); return answer(200, { out: id + "\\nsent to the operator's pane" }); }
    if (action === 'thread-close' || action === 'thread-reopen') { if (!t) return answer(404, { error: 'no such thread' }); t.status = action === 'thread-close' ? 'closed' : 'open'; if (t.status === 'closed') t.closed_at = now(); return answer(200, { out: t.id }); }
    if (action === 'start') { S.op = { ...S.op, state: 'starting', can_start: false }; return answer(200, { out: 'started' }); }
    return answer(404, { error: 'no such route' });
  };
  window.fetch = (u, o) => {
    const s = String(u instanceof Request ? u.url : u);
    let path = s;
    try { path = new URL(s, location.href).pathname.replace(/^\\//, ''); } catch {}
    window.__seen.push(path);
    const n = window.__next[path];
    if (n) {
      delete window.__next[path];
      if (n.reject) return Promise.reject(new TypeError(n.reject));
      if (n.hold) return new Promise((res) => { window.__release = () => res(answer(n.status, n.body)); });
      return answer(n.status, n.body);
    }
    if (path.startsWith('operator/')) return operator(path.slice('operator/'.length), o);
    return f0(u, o);
  };
})();`;

// Chrome on the fixture's hub, with INIT in the page before its own script
async function open(t, F, at = '/', init = '') {
  const chrome = await openChrome();
  defer(t, () => chrome.close());
  const p = await chrome.newPage();
  defer(t, () => p.close());
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT + init });
  await p.send('Page.navigate', { url: F.url(at) });
  return p;
}
// Setup waits: a bounded poll that fails saying which setup step never came (never a test's own check).
async function ready(p, what, expr, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await p.ev(expr).catch(() => false)) return; await sleep(100); }
  assert.fail(`setup: ${what} not ready in ${ms / 1000} s`);
}
// After an action: poll until the hub has answered it either way (the new place or the old), bounded, and never
// fail here; the check after it says what was wrong.
async function settle(p, expr, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await p.ev(expr).catch(() => false)) return true; await sleep(100); }
  return false;
}
const hubUp = `document.readyState === 'complete' && typeof flashState === 'function' && typeof draw === 'function' && !!document.getElementById('flashes')`;
const cards = (n) => `${hubUp} && document.querySelectorAll('.ov-card').length === ${n}`;
const threadsUp = `${hubUp} && typeof TL === 'object' && TL.avail === true && TL.threads.some((x) => x.id === 't-1') && !document.getElementById('tl').hidden`;

// The harness. bar(key): the message under key as flashState().list() has it, whether or not the summary folds it.
const bar = (p, key) => p.ev(`(() => { const e = flashState().list().find((x) => x.key === ${J(key)}); return e ? { tone: e.tone, text: e.text, detail: e.detail, action: e.action ? e.action.label : null } : null; })()`);
const barExpr = (key) => `flashState().list().some((x) => x.key === ${J(key)})`;
// a message's words: its lead and its detail, as the bar reads them
const words = (b) => (b ? { tone: b.tone, words: [b.text, b.detail].filter(Boolean).join(' '), action: b.action } : null);
// shown(key): its own [data-key] bar is in #flashes, the summary opened first when two or more fold into it
const shownIn = (key) => `(() => { const s = document.querySelector('#flashes [data-fl=list]'); if (s && s.getAttribute('aria-expanded') !== 'true') s.click(); return !!document.querySelector('#flashes .flash[data-key=' + ${J(J(key))} + ']'); })()`;
const shown = (p, key) => p.ev(shownIn(key));
// press a bar's control: × (x) or its action (run)
const press = async (p, key, fl) => {
  assert.equal(await shown(p, key), true, `${key}'s bar shown, to press its ${fl}`);
  await p.ev(`document.querySelector('#flashes .flash[data-key=' + ${J(J(key))} + '] [data-fl=${fl}]').click()`);
};
const toasts = (p) => p.ev(`[...document.querySelectorAll('#toasts .toast')].map((x) => x.textContent)`);
const keys = (p) => p.ev(`flashState().list().map((x) => x.key)`);
// the next request to a path answers status and body, or (reject) fails as a network error does
const next = (p, path, a) => p.ev(`window.__next[${J(path)}] = ${J(a)}; true`);

// ----- 1: the list and the box alert ---------------------------------------------------------------

test("flash hub A1.1: instances.json failing (500, or a fetch that rejects) is an error flash with Retry; the next good answer clears it", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A] = await freePorts(1);
  const F = await fixtureHub(t, { ports: [A] });
  F.setList([hello('alpha', A)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', cards(1));
  await p.ev(`window.__next['instances.json'] = { status: 500, body: { error: 'down' } }; draw().then(() => true)`);
  const want = { tone: 'error', text: "Could not reach this machine's dashboards.", action: 'Retry' };
  const b = await bar(p, 'hub-list');
  assert.deepEqual(b && { tone: b.tone, text: b.text, action: b.action }, want, '500 with a JSON body: the hub-list flash');
  await p.ev('draw().then(() => true)');
  assert.equal(await bar(p, 'hub-list'), null, 'the next good answer clears it');
  await next(p, 'instances.json', { reject: 'Failed to fetch' });
  await p.ev('draw().then(() => true)');
  const r = await bar(p, 'hub-list');
  assert.deepEqual(r && { tone: r.tone, text: r.text, action: r.action }, want, 'a fetch that rejects: the same flash');
  await p.ev('draw().then(() => true)');
  assert.equal(await bar(p, 'hub-list'), null, 'and the next good answer clears it');
  await p.ev(`select(SETTINGS)`);
  await next(p, 'instances.json', { status: 500, body: { error: 'down' } });
  await p.ev('draw().then(() => true)');
  assert.notEqual(await bar(p, 'hub-list'), null, 'with #settings showing, the list failing still makes the flash');
  // the hub's bars show on its Overview alone (flash@3): Retry is pressed there
  await p.ev(`select(${J(OVERVIEW)})`);
  await next(p, 'instances.json', { status: 500, body: { error: 'down' }, hold: true });
  await press(p, 'hub-list', 'run');
  assert.ok(await settle(p, `flashState().list().some((x) => x.key === 'hub-list' && x.busy)`), "Retry's own read is the one waiting: the flash is busy");
  await p.ev('window.__release(); true');
  assert.ok(await settle(p, `flashState().list().some((x) => x.key === 'hub-list' && !x.busy)`), 'it fails again and the flash stays, no longer busy');
  assert.equal(await p.ev(`flashState().list().filter((x) => x.key === 'hub-list').length`), 1, 'Retry pressed while it still fails: exactly one hub-list message');
});

test("flash hub A1.2: a hello's box_alert is a warning flash, not the Overview's red line; it goes when no hello carries it; dismissed, a changed text shows", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A, B] = await freePorts(2);
  const F = await fixtureHub(t, { ports: [A, B] });
  F.setList([hello('alpha', A), hello('beta', B)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', cards(2));
  F.setList([hello('alpha', A, { box_alert: 'disk nearly full' }), hello('beta', B, { box_alert: 'disk nearly full' })]);
  await p.ev('draw().then(() => true)');
  const b = await bar(p, 'box-alert');
  assert.deepEqual(b && { tone: b.tone, text: b.text }, { tone: 'warning', text: 'disk nearly full' }, 'the box-alert flash');
  assert.equal(await p.ev(`document.querySelector('#ov-body > ul.ov-att')`), null, 'no red line under the head');
  F.setList([hello('alpha', A), hello('beta', B)]);
  await p.ev('draw().then(() => true)');
  assert.equal(await bar(p, 'box-alert'), null, 'no hello carries it: the bar goes');
  F.setList([hello('alpha', A, { box_alert: 'disk nearly full' }), hello('beta', B)]);
  await p.ev('draw().then(() => true)');
  assert.notEqual(await bar(p, 'box-alert'), null, 'back again');
  await press(p, 'box-alert', 'x');
  assert.equal(await bar(p, 'box-alert'), null, 'dismissed');
  F.setList([hello('alpha', A, { box_alert: 'memory high' }), hello('beta', B)]);
  await p.ev('draw().then(() => true)');
  const c = await bar(p, 'box-alert');
  assert.deepEqual(c && { tone: c.tone, text: c.text }, { tone: 'warning', text: 'memory high' }, 'a changed text shows after a dismiss');
});

test("flash hub (kit-1856): the hub's own flashes show only on its Overview: raised on Settings or a project's tab they wait, and show when the Overview opens", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A] = await freePorts(1);
  const F = await fixtureHub(t, { ports: [A] });
  F.setList([hello('alpha', A)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', cards(1));
  const drawn = `[...document.querySelectorAll('#flashes .flash')].map((b) => b.dataset.key ?? 'summary')`;
  for (const [what, key] of [['Settings', '\u0000settings'], ["alpha's tab", '/srv/alpha']]) {
    await p.ev(`(unflash('*'), select(${J(OVERVIEW)}), flash({ key: 'before', tone: 'warning', text: 'On the Overview.' }), true)`);
    assert.ok(await settle(p, `${J(['before'])}.join() === ${drawn}.join()`), `${what}: raised on the Overview, it shows there`);
    await p.ev(`(select(${J(key)}), true)`);
    assert.ok(await settle(p, `document.getElementById('overview').hidden && ${drawn}.length === 0`), `${what}: it goes from sight with the Overview`);
    await p.ev(`(unflash('before'), flash({ key: 'later', tone: 'error', text: 'Raised elsewhere.' }), true)`);
    assert.deepEqual(await p.ev(drawn), [], `${what}: one raised there draws nothing`);
    assert.deepEqual(await keys(p), ['later'], `${what}: it waits`);
    await p.ev(`(select(${J(OVERVIEW)}), true)`);
    assert.ok(await settle(p, `${J(['later'])}.join() === ${drawn}.join()`), `${what}: the Overview opened, it shows`);
  }
});

test("flash hub (kit-1856): opened while its list can't be read, at the Overview's address or Settings', the hub says so with Retry; the list back, Settings shows and what is left waits", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A] = await freePorts(1);
  const F = await fixtureHub(t, { ports: [A] });
  F.setList([hello('alpha', A)]);
  // every read of the list fails until __down is false
  const DOWN = "window.__down = true; Object.defineProperty(window.__next, 'instances.json', { get: () => (window.__down ? { status: 500, body: { error: 'down' } } : undefined) });";
  const drawn = `[...document.querySelectorAll('#flashes .flash[data-key]')].map((b) => b.dataset.key).join()`;
  for (const at of ['/', '/#settings']) {
    const p = await open(t, F, at, DOWN);
    await ready(p, `${at}: the failed read`, `${hubUp} && ${barExpr('hub-list')}`);
    assert.equal(await p.ev(drawn), 'hub-list', `${at}: the failure shows with no view chosen yet`);
    await p.ev(`(flash({ key: 'left', tone: 'error', text: 'Another.' }), window.__down = false, true)`);
    await press(p, 'hub-list', 'run');
    await ready(p, `${at}: the list back`, `!${barExpr('hub-list')} && !document.getElementById(${J(at === '/' ? 'overview' : 'settings-view')}).hidden`);
    assert.equal(await p.ev(drawn), at === '/' ? 'left' : '', `${at}: ${at === '/' ? 'the Overview shows what is left' : 'under Settings what is left waits'}`);
  }
});

test("flash hub (kit-1856): a one-line flash on the Overview covers no control and moves none, and is on top of the page and its pins, under the threads' dock, the people popover and the file-drop hint, at three sizes", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A, B] = await freePorts(2);
  const F = await fixtureHub(t, { ports: [A, B] });
  F.setList([hello('alpha', A), hello('beta', B)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', `${cards(2)} && !!${kBtn('machine:park')}`);
  // every shown control outside the zone: its name and top; and those whose box crosses the bar's
  const at = `(() => {
    const b = document.querySelector('#flashes .flash')?.getBoundingClientRect() ?? null;
    const all = [...document.querySelectorAll('button, a[href], input, [role="tab"]')].filter((e) => !e.closest('#flashes') && e.checkVisibility({ visibilityProperty: true })).map((e) => [e.id || e.textContent.trim().slice(0, 24), e.getBoundingClientRect()]).filter(([, r]) => r.width > 0);
    return { bar: b && [Math.round(b.top), Math.round(b.bottom)], tops: all.map(([n, r]) => n + ' ' + Math.round(r.top)), hit: b ? all.filter(([, r]) => r.top < b.bottom && r.bottom > b.top).map(([n, r]) => n + ' at ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ', the bar ' + Math.round(b.top) + '-' + Math.round(b.bottom)) : [] };
  })()`;
  // what a press lands on at the bar's middle and at its two buttons, with a box of the thread layer's (its pins' or its
  // dock's class) or the people popover's laid over the whole bar, or none
  const onTop = (cls) => `(() => {
    const bar = document.querySelector('#flashes .flash'), b = bar.getBoundingClientRect();
    const layer = ${J(cls)} && document.createElement('div');
    if (layer) {
      layer.className = ${J(cls)};
      const box = document.createElement('div');
      box.style.cssText = 'pointer-events: auto; position: fixed; left: 0; top: 0; width: 100vw; height: ' + b.bottom + 'px';
      layer.append(box);
      document.getElementById('tl').hidden = false;
      // where the page keeps them: the pins in the Overview's own box, the dock in the thread layer, the popover on <body>
      ({ 'tl-pins': document.getElementById('overview'), 'tl-dock': document.getElementById('tl') }[${J(cls)}] ?? document.body).append(layer);
    }
    const at = [bar, ...bar.querySelectorAll('.fl-acts > button')].map((e) => {
      const r = e.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return bar.contains(x) ? 'bar' : layer && layer.contains(x) ? layer.className : x.id || x.className || x.tagName;
    });
    if (layer) layer.remove();
    return at;
  })()`;
  for (const [w, h] of [[1440, 900], [720, 800], [390, 844]]) {
    await p.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await p.ev(`(unflash('*'), true)`);
    await settle(p, `innerWidth === ${w} && !document.querySelector('#flashes .flash')`);
    const none = await p.ev(at);
    assert.ok(none.tops.length > 4, `${w}: there are controls to keep clear`);
    await p.ev(`(flash({ key: 'o1', tone: 'error', text: 'Not saved.', action: { label: 'Retry', run: () => {} } }), true)`);
    const s = await p.ev(at);
    assert.ok(s.bar, `${w}: the bar shows`);
    assert.deepEqual(s.hit, [], `${w}: no control is under the bar`);
    assert.deepEqual(s.tops, none.tops, `${w}: no control moved`);
    assert.deepEqual(await p.ev(onTop('')), ['bar', 'bar', 'bar'], `${w}: the bar, its Retry and its × are on top of the page`);
    assert.deepEqual(await p.ev(onTop('tl-pins')), ['bar', 'bar', 'bar'], `${w}: and of a thread's pin`);
    assert.deepEqual(await p.ev(onTop('tl-dock')), ['tl-dock', 'tl-dock', 'tl-dock'], `${w}: the threads' dock is over it`);
    assert.deepEqual(await p.ev(onTop('pres-pop')), ['pres-pop', 'pres-pop', 'pres-pop'], `${w}: and the people popover`);
    // the hint, which takes no press itself, crosses the bar's lower edge at its middle
    assert.equal(await p.ev(`(() => {
      const hint = document.getElementById('drop-hint'), b = document.querySelector('#flashes .flash').getBoundingClientRect();
      Object.assign(hint, { hidden: false, textContent: 'Drop the files on a thread' });
      hint.style.pointerEvents = 'auto';
      const r = hint.getBoundingClientRect(), x = document.elementFromPoint(b.left + b.width / 2, (r.top + b.bottom) / 2);
      Object.assign(hint, { hidden: true, textContent: '' });
      hint.style.pointerEvents = '';
      return r.top < b.bottom && x === hint;
    })()`), true, `${w}: and the file-drop hint`);
  }
});

test("flash hub (kit-1856): a real dashboard framed in the hub shows its own flashes under its page bar, while the hub's wait for the Overview", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-flash-framed-'));
  defer(t, () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  // the fixture's hub is the dashboard's: a dashboard lets no other page frame it
  const F = await fixtureHub(t, { ports: [] });
  const env = { ...process.env, HOME: base, DEVTEAM_HUB_PORT: String(F.port), DEVTEAM_PORT_BASE: String(PORTS + 3), CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex') };
  for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
  const { dash, port } = await dashboardOnFreePort(bareProject(base, 'framed'), env);
  defer(t, () => dash.stop());
  F.setList([hello('alpha', port)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', cards(1));
  await p.ev(`(select('/srv/alpha'), true)`);
  const at = `http://127.0.0.1:${port}`;
  await until(() => p.evIn(at, `document.readyState === 'complete' && typeof flash === 'function' && typeof DATA !== 'undefined' && !!DATA`).catch(() => false), 'the framed dashboard');
  const drawn = `[...document.querySelectorAll('#flashes .flash')].map((b) => b.dataset.key).join()`;
  await p.ev(`(flash({ key: 'hub-1', tone: 'error', text: 'From the hub.' }), true)`);
  await p.evIn(at, `(flash({ key: 'dash-1', tone: 'error', text: 'From the dashboard.' }), true)`);
  assert.equal(await p.evIn(at, drawn), 'dash-1', "the frame shows the dashboard's own message, and not the hub's");
  assert.deepEqual(await p.evIn(at, `(() => { const b = document.querySelector('#flashes .flash').getBoundingClientRect(), h = document.querySelector('.pagebar').getBoundingClientRect(); return [b.top - h.bottom, b.height]; })()`), [0, 49], 'under its page bar');
  assert.equal(await p.ev(drawn), '', 'the hub draws neither');
});

// ----- 2: a project the hub doesn't know yet, and the fleet's refusals ------------------------------

test("flash hub A2.1: a refused project's frame is a warning flash with its name, the sentence and Reload; leaving the list clears it", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A, B] = await freePorts(2);
  const F = await fixtureHub(t, { ports: [A, B] });
  F.setList([hello('alpha', A), hello('beta', B)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', cards(2));
  // the state frameRefused leaves (S4): it.refused, no frame, the tab selected; select() calls frameFor
  const host = await p.ev(`(() => { const it = items.get('/srv/alpha'); it.refused = true; it.frame?.remove(); it.frame = null; it.loaded = null; select('/srv/alpha'); return new URL(urlOf(it.x)).host; })()`);
  const key = `frame:${host}`;
  const b = await bar(p, key);
  assert.deepEqual(b && { tone: b.tone, text: b.text, sentence: /The hub doesn't know this project yet/.test(b.detail), action: b.action }, { tone: 'warning', text: 'alpha', sentence: true, action: 'Reload' }, `the ${key} flash`);
  // one answer without it (gone, not yet past GONE_MS) keeps the bar: back within GONE_MS, frameFor makes no new
  // flash for an item that has its frame
  F.setList([hello('beta', B)]);
  await p.ev('draw().then(() => true)');
  assert.deepEqual(words(await bar(p, key)), { tone: 'warning', words: "alpha The hub doesn't know this project yet: the box hasn't caught up with it.", action: 'Reload' }, 'a missed answer keeps the bar');
  F.setList([hello('alpha', A), hello('beta', B)]);
  await p.ev('draw().then(() => true)');
  assert.equal(await p.ev(`items.get('/srv/alpha').goneAt`), null, 'alpha back in the list');
  assert.deepEqual(words(await bar(p, key)), { tone: 'warning', words: "alpha The hub doesn't know this project yet: the box hasn't caught up with it.", action: 'Reload' }, 'back within GONE_MS, its panel keeps its explanation');
  // leaving the list: gone past GONE_MS, the item deleted
  F.setList([hello('beta', B)]);
  await p.ev('draw().then(() => true)');
  await p.ev(`(() => { items.get('/srv/alpha').goneAt = Date.now() - GONE_MS - 1; return true; })()`);
  await p.ev('draw().then(() => true)');
  assert.equal(await p.ev(`items.has('/srv/alpha')`), false, 'alpha left the list');
  assert.equal(await bar(p, key), null, 'the project leaving the list clears the bar');
});

test("flash hub (kit-2080): a refused project's own tab says why under its name, with a Reload that loads the hub again; the bar waits for the Overview, and dismissed there the tab still says it", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A] = await freePorts(1);
  const F = await fixtureHub(t, { ports: [A] });
  F.setList([hello('alpha', A)]);
  const p = await open(t, F);
  await ready(p, 'the Overview', cards(1));
  // the state frameRefused leaves, as in A2.1
  const key = `frame:${await p.ev(`(() => { const it = items.get('/srv/alpha'); it.refused = true; it.frame?.remove(); it.frame = null; it.loaded = null; select('/srv/alpha'); return new URL(urlOf(it.x)).host; })()`)}`;
  const drawn = `[...document.querySelectorAll('#flashes .flash')].map((b) => b.dataset.key ?? 'summary').join()`;
  // what the owner sees in the tab: the panel's shown texts, in order
  const panel = `[...document.querySelectorAll('#frames > section.page[role=tabpanel] :is(h2, p, button)')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.textContent)`;
  const WHY = ['alpha', "The hub doesn't know this project yet: the box hasn't caught up with it.", 'Reload'];
  assert.deepEqual(await p.ev(panel), WHY, 'the tab says why, with Reload');
  assert.equal(await p.ev(drawn), '', "no bar on the project's tab");
  await p.ev(`(select(${J(OVERVIEW)}), true)`);
  assert.ok(await settle(p, `${drawn} === ${J(key)}`), 'the Overview opened, its bar shows');
  await press(p, key, 'x');
  await p.ev(`(select('/srv/alpha'), true)`);
  assert.deepEqual(await p.ev(panel), WHY, 'the bar dismissed, the tab still says why');
  await p.ev(`(window.__before = true, [...document.querySelectorAll('#frames > section.page button')].find((b) => b.textContent === 'Reload').click(), true)`);
  assert.ok(await settle(p, `${hubUp} && window.__before === undefined`), 'Reload loads the hub again');
});

test("flash hub A2.2: a refused Park is an error flash per project (fleet:<name>), no switch holds .err; the machine's two refusals both show; a refusal after a dismiss shows again", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const [A, B] = await freePorts(2);
  const F = await fixtureHub(t, { ports: [A, B] });
  F.setList([hello('alpha', A), hello('beta', B)]);
  const p = await open(t, F);
  await ready(p, 'the switches', `${cards(2)} && !!${kBtn('/srv/beta:park')} && !!${kBtn('machine:park')}`);
  const errs = `(document.querySelectorAll('#ov-body .fleet-switch .err').length)`;
  const busy = `!!document.querySelector('#ov-body .fleet-switch .msg')`;
  const cardPark = async (n) => {
    await p.ev(`${kBtn('/srv/beta:park')}.click()`);
    await ready(p, "beta's confirm", `${textK('/srv/beta:park')} === 'Confirm park'`);
    await p.ev(`${kBtn('/srv/beta:park')}.click()`);
    await until(() => F.asks.get(B).length === n, 'beta asked');
    await settle(p, `!${busy} && (${barExpr('fleet:beta')} || ${errs} > 0)`);
  };
  F.fail.set(B, 'it broke');
  await cardPark(1);
  const b = await bar(p, 'fleet:beta');
  assert.deepEqual(b && { tone: b.tone, words: [b.text, b.detail].filter(Boolean).join(' ') }, { tone: 'error', words: 'beta: it broke' }, 'the fleet:beta flash');
  assert.equal(await p.ev(`${cardOf('beta')}.querySelector('.fleet-switch .err')`), null, "the card's switch holds no .err");
  assert.equal(await p.ev(`document.querySelector('#ov-body > .ov-head .fleet-switch[data-scope=machine] .err')`), null, "nor the machine's");
  // a new press of beta's switch unflashes its refusal at once, before any ask; then Escape cancels the armed confirm
  await p.ev(`${kBtn('/srv/beta:park')}.click()`);
  await ready(p, "beta's confirm", `${textK('/srv/beta:park')} === 'Confirm park'`);
  assert.equal(await bar(p, 'fleet:beta'), null, "the press's own unflash, before any ask");
  await p.ev(`${kBtn('/srv/beta:park')}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await ready(p, "beta's confirm cancelled", `${textK('/srv/beta:park')} === 'Park'`);
  // the machine's Park, refused by both. At the tell that first lists each fleet:<name>, its card's Park and
  // Drain are already drawn free (setFleet's last paint comes before its flashes), so a press on what the bar
  // names lands on a live button; recorded in the page, at that tell, not by a later poll
  await p.ev(`(() => { window.__atTell = {}; flashState().on(() => { for (const n of ['alpha', 'beta']) { const k = 'fleet:' + n; if (k in window.__atTell || !flashState().list().some((x) => x.key === k)) continue; const b = (m) => [...document.querySelectorAll('#ov-body [data-k]')].find((x) => x.dataset.k === '/srv/' + n + ':' + m); window.__atTell[k] = { park: b('park')?.disabled ?? null, drain: b('drain')?.disabled ?? null }; } }); return true; })()`);
  F.fail.set(A, 'it broke');
  await p.ev(`${kBtn('machine:park')}.click()`);
  await ready(p, "the machine's confirm", `${textK('machine:park')} === 'Park 2 projects?'`);
  await p.ev(`${kBtn('machine:park')}.click()`);
  await until(() => F.asks.get(A).length === 1 && F.asks.get(B).length === 2, 'both asked');
  await settle(p, `!${busy} && ((${barExpr('fleet:alpha')} && ${barExpr('fleet:beta')}) || ${errs} > 0)`);
  assert.deepEqual([words(await bar(p, 'fleet:alpha')), words(await bar(p, 'fleet:beta'))], [{ tone: 'error', words: 'alpha: it broke', action: null }, { tone: 'error', words: 'beta: it broke', action: null }], 'two bars');
  assert.deepEqual(await p.ev('window.__atTell'), { 'fleet:alpha': { park: false, drain: false }, 'fleet:beta': { park: false, drain: false } }, "each card's Park and Drain enabled at the tell that first lists its fleet:<name>");
  assert.deepEqual([await shown(p, 'fleet:alpha'), await shown(p, 'fleet:beta')], [true, true], 'both shown once the summary opens');
  assert.equal(await p.ev(`document.querySelector('#ov-body > .ov-head .fleet-switch[data-scope=machine] .err')`), null, "the machine's switch holds no .err");
  // dismissed, then refused again: shown again
  await press(p, 'fleet:beta', 'x');
  assert.equal(await bar(p, 'fleet:beta'), null, 'dismissed');
  await cardPark(3);
  assert.deepEqual(words(await bar(p, 'fleet:beta')), { tone: 'error', words: 'beta: it broke', action: null }, 'a second refusal after a dismiss shows again');
});

// ----- 3: notifications ---------------------------------------------------------------------------

// Settings on a hub with push (a box's): the Test row, its button
async function pushSettings(t) {
  const F = await fixtureHub(t, { ports: [] });
  F.setList([]);
  const p = await open(t, F, '/#settings');
  await ready(p, 'Settings', `${hubUp} && !document.getElementById('settings-view').hidden && document.querySelectorAll('#hub-settings .set-row').length >= 2`);
  // a box: 1 whose dashboards are where a laptop's are, with push, and this device subscribed
  await p.ev(`box = { v: 1, instance: 'http://127.0.0.1:{port}/', terminal: null, push: 'AAAA', level: null }; pushSub = { endpoint: 'https://push.example/e' }; paintSettings(); true`);
  const send = `[...document.querySelectorAll('#hub-settings .set-row')].find((r) => r.querySelector('.t')?.firstChild?.textContent.trim() === 'Test')?.querySelector('button')`;
  await ready(p, 'the Test row', `${send}?.textContent === 'Send a test'`);
  return { F, p, send };
}

test('flash hub A3.1: Send a test answered 200 is a toast "Test sent"; the button reads "Send a test", enabled once the answer is in', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p, send } = await pushSettings(t);
  await next(p, 'push/test', { status: 200, body: { ok: true } });
  await p.ev(`${send}.click()`);
  await settle(p, `window.__seen.includes('push/test') && (document.querySelectorAll('#toasts .toast').length > 0 || ${send}.textContent !== 'Send a test')`);
  assert.deepEqual(await toasts(p), ['Test sent'], 'the toast');
  await settle(p, `${send}.disabled === false`);
  assert.deepEqual(await p.ev(`[${send}.textContent, ${send}.disabled]`), ['Send a test', false], 'the label kept, the button enabled');
});

test('flash hub A3.2: Send a test answered 500 is an error flash "Test failed: nope"; the button reads "Send a test"', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p, send } = await pushSettings(t);
  await next(p, 'push/test', { status: 500, body: { error: 'nope' } });
  await p.ev(`${send}.click()`);
  await settle(p, `window.__seen.includes('push/test') && (${barExpr('push-test')} || ${send}.textContent !== 'Send a test')`);
  assert.deepEqual(words(await bar(p, 'push-test')), { tone: 'error', words: 'Test failed: nope', action: null }, 'the push-test flash');
  assert.equal(await p.ev(`${send}.textContent`), 'Send a test', 'the label stays');
});

// what Settings shows under the row named so: the shown texts after it, up to the next row
const under = (name) => `(() => { const r = [...document.querySelectorAll('#hub-settings .set-row')].find((x) => x.querySelector('.t')?.firstChild?.textContent.trim() === ${J(name)}); const out = []; for (let n = r?.nextElementSibling; n && !n.matches('.set-row'); n = n.nextElementSibling) if (n.checkVisibility({ visibilityProperty: true })) out.push(n.textContent); return out; })()`;
const TEST_DESC = 'send one now, to see that this device gets them';
const NOTIFY_DESC = 'a notification on this device when any project asks you something';
const drawnKeys = `[...document.querySelectorAll('#flashes .flash')].map((b) => b.dataset.key ?? 'summary').join()`;

test('flash hub (kit-2080): Send a test failing says why under its row; the next try clears it; the bar waits for the Overview, and dismissed there the row lets it go', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p, send } = await pushSettings(t);
  const FAILED = [TEST_DESC, 'Test failed: nope'];
  const LONG = 'x'.repeat(400);
  assert.deepEqual(await p.ev(under('Test')), [TEST_DESC], 'nothing tried yet: its description alone');
  await next(p, 'push/test', { status: 500, body: { error: 'nope' } });
  await p.ev(`(${send}.focus(), ${send}.click(), true)`);
  await settle(p, `${barExpr('push-test')} && ${send}.disabled === false`);
  assert.deepEqual(await p.ev(under('Test')), FAILED, 'the row says why');
  assert.deepEqual(await p.ev(under('New Inbox items')), [NOTIFY_DESC], "and the other row doesn't");
  assert.equal(await p.ev(drawnKeys), '', 'no bar on Settings');
  await p.ev(`(paintSettings(), true)`);
  assert.deepEqual(await p.ev(under('Test')), FAILED, 'a repaint keeps it');
  // the next try, held: the old reason goes at the press
  await next(p, 'push/test', { status: 500, body: { error: LONG }, hold: true });
  await p.ev(`(${send}.click(), true)`);
  await settle(p, `!!window.__release`);
  assert.deepEqual(await p.ev(under('Test')), [TEST_DESC], 'the next try clears it');
  await p.ev('window.__release(); true');
  await settle(p, barExpr('push-test'));
  assert.deepEqual(await p.ev(under('Test')), [TEST_DESC, `Test failed: ${LONG}`], 'failing again, it says the new reason');
  assert.equal(await p.ev(`(() => { const e = document.querySelector('#hub-settings [role=alert]'); return e.scrollWidth <= e.clientWidth; })()`), true, 'a reason with no space in it wraps');
  await p.ev(`(select(${J(OVERVIEW)}), true)`);
  assert.ok(await settle(p, `${drawnKeys} === 'push-test'`), 'the Overview opened, its bar shows');
  await p.ev(`(select(SETTINGS), true)`);
  assert.deepEqual(await p.ev(under('Test')), [TEST_DESC, `Test failed: ${LONG}`], 'back on Settings, it still says it');
  await p.ev(`(select(${J(OVERVIEW)}), true)`);
  await settle(p, `${drawnKeys} === 'push-test'`);
  await press(p, 'push-test', 'x');
  await p.ev(`(select(SETTINGS), true)`);
  assert.deepEqual(await p.ev(under('Test')), [TEST_DESC], 'dismissed on the Overview, the row lets it go');
});

test("flash hub A3.3: a subscribe that rejects with \"denied\" is an error flash \"Couldn't turn on notifications: denied\"; #notify keeps its button", { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const F = await fixtureHub(t, { ports: [] });
  F.setList([]);
  const p = await open(t, F, '/#settings');
  await ready(p, 'Settings', `${hubUp} && !document.getElementById('settings-view').hidden && document.querySelectorAll('#hub-settings .set-row').length >= 2`);
  // the browser's side stood in: a worker that registers, permission asked and granted, a subscribe that rejects
  await p.ev(`(() => {
    window.__subTried = false;
    const reg = { pushManager: { getSubscription: async () => null, subscribe: async () => { window.__subTried = true; throw new Error('denied'); } } };
    if (!('PushManager' in window)) window.PushManager = function PushManager() {};
    navigator.serviceWorker.register = async () => reg;
    Object.defineProperty(navigator.serviceWorker, 'ready', { configurable: true, get: () => Promise.resolve(reg) });
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' });
    Notification.requestPermission = async () => 'granted';
    box = { v: 1, instance: 'http://127.0.0.1:{port}/', terminal: null, push: 'AAAA', level: null };
    return pushControl().then(() => true);
  })()`);
  await ready(p, "#notify's button", `!!document.querySelector('#notify button')`);
  await p.ev(`document.querySelector('#notify button').click()`);
  await settle(p, `window.__subTried && (${barExpr('push-perm')} || !document.querySelector('#notify button'))`);
  assert.deepEqual(words(await bar(p, 'push-perm')), { tone: 'error', words: "Couldn't turn on notifications: denied", action: null }, 'the push-perm flash');
  assert.equal(await p.ev(`!!document.querySelector('#notify button')`), true, '#notify keeps its button');
  // kit-2080: said under its row, where it was pressed; the bar waits for the Overview
  assert.deepEqual(await p.ev(under('New Inbox items')), [NOTIFY_DESC, "Couldn't turn on notifications: denied"], 'the row says why');
  assert.equal(await p.ev(`document.querySelector('#hub-settings [role=alert]')?.textContent ?? null`), "Couldn't turn on notifications: denied", 'and is read out');
  await p.ev(`(box.level = 'view', paintSettings(), true)`);
  assert.deepEqual(await p.ev(under('New Inbox items')), [NOTIFY_DESC], 'made View only since, no reason is left under the disabled Off');
  await p.ev(`(box.level = null, paintSettings(), true)`);
  assert.equal(await p.ev(drawnKeys), '', 'no bar on Settings');
  await p.ev(`(select(${J(OVERVIEW)}), true)`);
  assert.ok(await settle(p, `${drawnKeys} === 'push-perm'`), 'the Overview opened, its bar shows');
  await p.ev(`(select(SETTINGS), true)`);
  // the next try, held at the browser's question: the old reason goes at the press
  await p.ev(`(Notification.requestPermission = () => new Promise(() => {}), document.querySelector('#notify button').click(), true)`);
  assert.deepEqual(await p.ev(under('New Inbox items')), [NOTIFY_DESC], 'the next try clears it');
});

// ----- 4: threads with the operator ---------------------------------------------------------------

async function threadsHub(t) {
  const [A] = await freePorts(1);
  const F = await fixtureHub(t, { ports: [A] });
  F.setList([hello('alpha', A)]);
  const p = await open(t, F);
  await ready(p, 'the Overview and its threads', `${cards(1)} && ${threadsUp}`);
  return { F, p };
}
const card = (p, id) => p.ev(`(() => { const c = document.getElementById('tl-card'); return { open: TL.open, shown: !c.hidden, key: c.dataset.key || null }; })()`);
const openCard = async (p, id) => {
  await p.ev(`tlOpen(${J(id)}).then(() => true)`);
  await ready(p, `${id}'s card`, `TL.open === ${J(id)} && !document.getElementById('tl-card').hidden && document.getElementById('tl-card').dataset.key === ${J(id)}`);
};
const closeCard = async (p) => {
  await p.ev(`document.querySelector('#tl-card [data-tl-close]').click()`);
  await ready(p, 'the card put away', `document.getElementById('tl-card').hidden`);
};
const setValue = (p, v) => p.ev(`(() => { const f = document.getElementById('tl-c-text'); f.value = ${J(v)}; f.dispatchEvent(new Event('input', { bubbles: true })); f.focus(); return true; })()`);
const sendIt = (p) => p.ev(`document.querySelector('#tl-card [data-tl-send]').click()`);
const TOO_LONG = (n) => `That message is too long to send: shorten it by about ${n} characters (fewer if it has accented letters, emoji, quotation marks or line breaks, which take more room). Your text is still in the box; nothing was sent.`;
const eTl = `(document.getElementById('e-tl')?.textContent ?? '')`;
const dock = async (p, on) => {
  if (await p.ev(`document.getElementById('tl-panel').hidden`) === on) await p.ev(`document.getElementById('tl-pill').click()`);
  await ready(p, `the dock ${on ? 'open' : 'shut'}`, `document.getElementById('tl-panel').hidden === ${!on}`);
};

test('flash hub A4.1: a refused thread-say is an error flash "Not sent: …" with Open; the words are back; Open shows the card; a refusal after a dismiss shows again', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p } = await threadsHub(t);
  const key = 'op-thread:t-1';
  await openCard(p, 't-1');
  await setValue(p, 'try again');
  await next(p, 'operator/thread-say', { status: 400, body: { error: REFUSED } });
  await sendIt(p);
  await settle(p, `window.__seen.includes('operator/thread-say') && TL.pend.length === 0 && (${barExpr(key)} || /${REFUSED}/.test(${eTl}))`);
  assert.deepEqual(words(await bar(p, key)), { tone: 'error', words: `Not sent: ${REFUSED}`, action: 'Open' }, `the ${key} flash`);
  assert.equal(await p.ev(`document.getElementById('tl-c-text').value`), 'try again', 'the words back in the composer');
  await closeCard(p);
  await press(p, key, 'run');
  await settle(p, `TL.open === 't-1' && !document.getElementById('tl-card').hidden`);
  assert.deepEqual(await card(p), { open: 't-1', shown: true, key: 't-1' }, "Open shows t-1's card");
  await press(p, key, 'x');
  assert.equal(await bar(p, key), null, 'dismissed');
  await setValue(p, 'and again');
  await next(p, 'operator/thread-say', { status: 400, body: { error: REFUSED } });
  const n = await p.ev(`window.__seen.filter((x) => x === 'operator/thread-say').length`);
  await sendIt(p);
  await settle(p, `window.__seen.filter((x) => x === 'operator/thread-say').length > ${n} && TL.pend.length === 0 && ${barExpr(key)}`);
  assert.deepEqual(words(await bar(p, key)), { tone: 'error', words: `Not sent: ${REFUSED}`, action: 'Open' }, 'a second refusal after a dismiss shows again');
});

test('flash hub A4.1b: a refused thread-new is an error flash on op-thread:pending-<n> with Open; Open shows the draft card holding the words, its text box focused', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p } = await threadsHub(t);
  await dock(p, true);
  await ready(p, "the dock's New", `document.getElementById('tl-new').disabled === false`);
  await p.ev(`document.getElementById('tl-new').click()`);
  await ready(p, 'a card for a new thread', `!document.getElementById('tl-card').hidden && document.getElementById('tl-card').dataset.key === 'new:none' && document.activeElement?.id === 'tl-c-text'`);
  await setValue(p, 'new words');
  await next(p, 'operator/thread-new', { status: 400, body: { error: REFUSED } });
  await sendIt(p);
  await settle(p, `window.__seen.includes('operator/thread-new') && TL.pend.length === 0 && (flashState().list().some((x) => x.key.startsWith('op-thread:pending-')) || /${REFUSED}/.test(${eTl}))`);
  const key = `op-thread:pending-${await p.ev('tlFresh')}`;
  assert.deepEqual(words(await bar(p, key)), { tone: 'error', words: `Not sent: ${REFUSED}`, action: 'Open' }, `the ${key} flash`);
  await closeCard(p);
  await dock(p, true);
  await press(p, key, 'run');
  await settle(p, `!document.getElementById('tl-card').hidden && document.getElementById('tl-card').dataset.key === 'new:none'`);
  assert.deepEqual(await p.ev(`(() => { const c = document.getElementById('tl-card'); return { shown: !c.hidden, key: c.dataset.key || null, words: document.getElementById('tl-c-text')?.value ?? null, focused: document.activeElement?.id === 'tl-c-text' }; })()`), { shown: true, key: 'new:none', words: 'new words', focused: true }, 'Open shows the draft card with the words, focused');
  // the restored draft re-sent and refused again: the re-send clears the first refusal as it goes, so only
  // its own pending id is listed
  await next(p, 'operator/thread-new', { status: 400, body: { error: REFUSED } });
  await sendIt(p);
  await settle(p, `window.__seen.filter((x) => x === 'operator/thread-new').length === 2 && TL.pend.length === 0 && flashState().list().some((x) => x.key === 'op-thread:pending-' + tlFresh)`);
  const key2 = `op-thread:pending-${await p.ev('tlFresh')}`;
  assert.deepEqual(await p.ev(`flashState().list().filter((x) => x.key.startsWith('op-thread:pending-')).map((x) => x.key)`), [key2], 'refused again: only the re-send\'s own pending id is listed');
  await closeCard(p);
  await dock(p, true);
  await press(p, key2, 'run');
  await settle(p, `!document.getElementById('tl-card').hidden && document.getElementById('tl-card').dataset.key === 'new:none' && document.getElementById('tl-c-text')?.value === 'new words'`);
  // the restored draft re-sent and accepted: the thread is made, and its refusal (under the last send's
  // own pending id) goes with the success, as no new send could clear it under its own fresh id
  await sendIt(p);
  await settle(p, `window.__seen.filter((x) => x === 'operator/thread-new').length === 3 && window.__ops.threads.length === 2 && !TL.pend.some((x) => !x.confirmed)`);
  assert.equal(await p.ev(`window.__ops.threads.length`), 2, 'the re-sent draft made its thread');
  assert.deepEqual(await p.ev(`flashState().list().filter((x) => x.key.startsWith('op-thread:pending-')).map((x) => x.key + ' | ' + x.text)`), [], 'no op-thread:pending-* left once the re-send is accepted');
});

test('flash hub A4.2: a refused thread-close is an error flash "Not saved: …" with Open; Open shows the card', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p } = await threadsHub(t);
  const key = 'op-thread:t-1';
  await openCard(p, 't-1');
  await ready(p, 'Close thread', `!!document.querySelector('#tl-card [data-tl-end]')`);
  await next(p, 'operator/thread-close', { status: 400, body: { error: REFUSED } });
  await p.ev(`document.querySelector('#tl-card [data-tl-end]').click()`);
  await settle(p, `window.__seen.includes('operator/thread-close') && TL.pend.length === 0 && (${barExpr(key)} || /${REFUSED}/.test(${eTl}))`);
  assert.deepEqual(words(await bar(p, key)), { tone: 'error', words: `Not saved: ${REFUSED}`, action: 'Open' }, `the ${key} flash`);
  if (await p.ev(`!document.getElementById('tl-card').hidden`)) await closeCard(p);
  await press(p, key, 'run');
  await settle(p, `TL.open === 't-1' && !document.getElementById('tl-card').hidden`);
  assert.deepEqual(await card(p), { open: 't-1', shown: true, key: 't-1' }, "Open shows t-1's card");
  await press(p, key, 'x');
  assert.equal(await bar(p, key), null, 'dismissed');
  await ready(p, 'Close thread again', `!!document.querySelector('#tl-card [data-tl-end]')`);
  await next(p, 'operator/thread-close', { status: 400, body: { error: REFUSED } });
  await p.ev(`document.querySelector('#tl-card [data-tl-end]').click()`);
  await settle(p, `window.__seen.filter((s) => s === 'operator/thread-close').length === 2 && TL.pend.length === 0 && ${barExpr(key)}`);
  assert.deepEqual(words(await bar(p, key)), { tone: 'error', words: `Not saved: ${REFUSED}`, action: 'Open' }, 'a second refusal after a dismiss shows again');
});

test('flash hub A4.3: a refused start is an error flash "Not started: …" with Open, not in #tl-op; Open shows the dock; a good start clears it', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p } = await threadsHub(t);
  const key = 'op-thread:start';
  await p.ev(`window.__ops.op = { state: 'missing', can_start: true, box: false, session: 'devteam-operator' }; tlRefresh().then(() => true)`);
  await dock(p, true);
  await ready(p, 'Start the operator', `document.querySelector('#tl-op [data-tl-start]')?.disabled === false`);
  await next(p, 'operator/start', { status: 400, body: { error: REFUSED } });
  await p.ev(`document.querySelector('#tl-op [data-tl-start]').click()`);
  await settle(p, `window.__seen.includes('operator/start') && (${barExpr(key)} || /Not started/.test(document.getElementById('tl-op').textContent))`);
  assert.deepEqual(words(await bar(p, key)), { tone: 'error', words: `Not started: ${REFUSED}`, action: 'Open' }, `the ${key} flash`);
  assert.equal(await p.ev(`/Not started/.test(document.getElementById('tl-op').textContent)`), false, "#tl-op doesn't say it");
  assert.equal(await p.ev(`document.querySelector('#tl-op [data-tl-start]')?.disabled`), false, 'the Start button is enabled again');
  await dock(p, false);
  await press(p, key, 'run');
  await settle(p, `!document.getElementById('tl-panel').hidden`);
  assert.deepEqual(await p.ev(`[document.getElementById('tl-panel').hidden, document.getElementById('tl-pill').getAttribute('aria-expanded')]`), [false, 'true'], 'Open shows the dock');
  // a good start: the Start button pressed again
  await p.ev(`document.querySelector('#tl-op [data-tl-start]').click()`);
  await settle(p, `window.__seen.filter((x) => x === 'operator/start').length >= 2`);
  assert.equal(await bar(p, key), null, 'a good start clears it');
});

test('flash hub A4.4: a turn over the byte limit writes tTooLong in #e-tl and raises no flash', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p } = await threadsHub(t);
  await openCard(p, 't-1');
  const text = 'x'.repeat(2001);
  await ready(p, 'a text over the byte limit', `tBytes(${J(text)}) > T_TURN_MAX`, 1000);
  const before = await keys(p);
  await setValue(p, text);
  await sendIt(p);
  await settle(p, `${eTl} !== '' || flashState().list().length !== ${before.length}`);
  assert.deepEqual(await keys(p), before, 'no flash raised');
  // kit-1782: the app keeps tTooLong off the page, so its words are written out: one byte over 2000
  assert.equal(await p.ev(eTl), TOO_LONG(1), "tTooLong's words in #e-tl");
  assert.equal(await p.ev(`window.__seen.some((x) => x.startsWith('operator/thread-'))`), false, 'nothing posted');
});

test('flash hub A4.5: a turn under the byte limit but over the encoded limit (its quotation marks) writes tTooLong in #e-tl and raises no flash', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 }, async (t) => {
  const { p } = await threadsHub(t);
  await openCard(p, 't-1');
  const text = '"'.repeat(1950);
  await ready(p, 'a text under the byte limit, over the encoded one', `tBytes(${J(text)}) <= T_TURN_MAX && tBytes(JSON.stringify(${J(text)})) - 2 > T_ENCODED_MAX`, 1000);
  const before = await keys(p);
  await setValue(p, text);
  await sendIt(p);
  await settle(p, `${eTl} !== '' || flashState().list().length !== ${before.length}`);
  assert.deepEqual(await keys(p), before, 'no flash raised');
  // 1950 quotation marks are 3900 bytes as the record holds them, 100 over its 3800
  assert.equal(await p.ev(eTl), TOO_LONG(100), "tTooLong's words in #e-tl");
  assert.equal(await p.ev(`window.__seen.some((x) => x.startsWith('operator/thread-'))`), false, 'nothing posted');
});

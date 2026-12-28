// kit-2006: a press on the hub's Settings that a redraw falls across still takes effect, and a redraw changes only
// what changed. Real headless Chrome and real mouse events over the Overview's fixture hub: each test presses, forces
// the redraw, waits for it to be done, then lets go, so no result depends on time.
// Run: /usr/local/bin/node --test --test-concurrency=2 test/hub-settings-repaint-press.test.mjs (Node 22 or later)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDrive } from './lib/chrome.mjs';
import { fixtureHub, hubPage } from './lib/hub-overview-chrome-fixture.mjs';

const CHROME = { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 120000 };
const J = JSON.stringify;
const at = '2026-11-10T09:00:00.000Z';
const method = (id, label) => ({ id, type: 'passkey', label, added_at: at, last_used: at });
const person = (id, name, role, actions) => ({ id, name, role, level: 'full', you: role === 'owner', methods: 1, added_at: at, last_seen: at, rev: 1, link: null, actions });
const grant = (id, client_name) => ({ id, client_name, label: '', person: { id: 'p-owner', name: 'Robin Hale' }, scopes: ['hub:read'], created_at: Date.parse(at), last_used: Date.parse(at) });

// A box's Settings, whose answers the test changes under it (B), drawn and at rest: B.loads() what it holds.
async function settings(t, over = {}) {
  const B = { role: 'owner', tools: { 'claude-code': '2.4.1' }, methods: [method('m-a', 'MacBook'), method('m-b', 'Phone')], notices: [], people: null, grants: null, ...over };
  const viewer = { id: 'p-owner', role: 'owner', invite: true };
  let F;
  const host = (h, path = '/') => `http://${h}.localhost:${F.port}${path}`;
  F = await fixtureHub(t, { image: true,
    box: () => ({ box: 2, terminal: host('terminal'), project: host('{project}'), passkeys: host('hub', '/auth/passkeys'), previews: host('previews'), image: { release: 'v0.57.0', tools: B.tools }, ...(B.role ? { role: B.role, people: host('hub', '/auth/people/list'), level: 'full' } : {}) }),
    auth: (_, p) => (p === '/auth/method/list' ? [200, { methods: B.methods, notices: B.notices, fresh_ms: 0 }]
      : p === '/auth/people/list' && B.people ? [200, { viewer, people: B.people }]
      : p === '/auth/grant/list' && B.grants ? [200, { grants: B.grants }] : [404, {}]) });
  F.setList([]);
  const p = await hubPage(t, host('hub', '/#settings'));
  const ready = async (expr) => { for (const end = Date.now() + 30000; Date.now() < end;) { if (await p.ev(expr).catch(() => false)) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail('setup: Settings not drawn in 30 s'); };
  await ready(`!!document.querySelector('#hub-settings [data-k="settings:Previews"]') && ${B.role ? `document.querySelectorAll('#hub-settings .set-row.method').length === ${B.methods.length}` : 'true'}`);
  // every load asked for at the start is in: what follows is only what the test forces
  if (B.role) await p.ev('oaLoad().then(() => true)');
  // each click the page gets, by its control's data-k (or words), kept; none opens a link
  await p.ev(`(() => { window.__clicks = []; window.addEventListener('click', (e) => { const c = e.target.closest?.('a, button'); __clicks.push(c ? (e.ctrlKey ? 'Ctrl+' : '') + (c.dataset.k ?? c.textContent) : null); if (c?.matches('a')) e.preventDefault(); }, true); return true; })()`);
  const mouse = (type, { x, y, modifiers = 0 }) => p.send('Input.dispatchMouseEvent', { type, x, y, modifiers, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  B.p = p;
  B.origin = host('hub', '');
  B.k = (k) => `document.querySelector('#hub-settings [data-k=${J(k)}]')`;
  B.where = async (el) => { await p.ev(`${el}.scrollIntoView({ block: 'center' })`); return p.ev(`(() => { const r = ${el}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`); };
  B.down = (xy) => mouse('mousePressed', xy);
  B.up = (xy) => mouse('mouseReleased', xy);
  B.touch = (type, xy) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [xy] });
  B.space = (type) => p.send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', windowsVirtualKeyCode: 32, ...(type === 'keyDown' ? { text: ' ' } : {}) });
  B.clicks = () => p.ev(`new Promise((r) => setTimeout(() => r(__clicks), 50))`);
  B.paint = () => p.ev('paintSettings(); true');
  B.load = () => p.ev('oaLoad().then(() => true)');
  return B;
}
// presses the control, runs the redraw, lets go at the same place: the clicks the page got
async function pressAcross(B, el, redraw, modifiers = 0) {
  const xy = { ...await B.where(el), modifiers };
  await B.down(xy);
  await redraw();
  await B.up(xy);
  return B.clicks();
}

test('press kept: a link pressed as the 10 s draw repaints opens, once', CHROME, async (t) => {
  const B = await settings(t);
  // draw() is what the 10 s timer runs
  assert.deepEqual(await pressAcross(B, B.k('settings:Previews'), () => B.p.ev('draw().then(() => true)')), ['settings:Previews'], 'the link pressed across the 10 s draw is clicked once');
});

test('press kept: a button in Your sign-in, which a paint moved, and the row link of a gateway with no roles', CHROME, async (t) => {
  const B = await settings(t);
  assert.deepEqual(await pressAcross(B, B.k('settings:add-passkey'), B.paint), ['settings:add-passkey'], 'the button pressed across a paint is clicked once');
  const C = await settings(t, { role: null });
  assert.deepEqual(await pressAcross(C, C.k('settings:Manage'), C.paint), ['settings:Manage'], 'the Manage link pressed across a paint is clicked once');
});

test('press kept: a paint leaves the pressed control and every unchanged row the same nodes, none taken out', CHROME, async (t) => {
  const B = await settings(t);
  await B.p.ev(`(() => { window.__was = [...document.querySelectorAll('#hub-settings *')]; window.__moved = 0; new MutationObserver((l) => { __moved += l.length; }).observe(document.getElementById('hub-settings'), { childList: true, subtree: true }); return true; })()`);
  await B.paint();
  assert.deepEqual(await B.p.ev(`(() => { const now = [...document.querySelectorAll('#hub-settings *')]; return [now.length === __was.length && now.every((x, i) => x === __was[i]), __moved]; })()`), [true, 0], 'a paint with nothing new takes no node out and makes none');
});

test('press kept: a section that loads above a pressed link moves it, and the link still opens', CHROME, async (t) => {
  const B = await settings(t);
  const link = B.k('settings:Previews');
  const y = async () => B.p.ev(`${link}.getBoundingClientRect().top + document.getElementById('settings-view').scrollTop`);
  const before = await y();
  B.people = [person('p-owner', 'Robin Hale', 'owner', ['rename']), person('p-ana', 'Ana Costa', 'member', ['rename', 'remove'])];
  B.grants = [grant('g-1', 'Claude Code')];
  assert.deepEqual((await pressAcross(B, link, B.load)).filter(Boolean), ['settings:Previews'], 'the link moved by a section above it is clicked once');
  const then = await y();
  assert.ok(then > before + 40, 'People and the grants came in above it');
  // Ctrl held, for a new tab, is still held in the click it gets
  B.grants = [grant('g-1', 'Claude Code'), grant('g-2', 'Codex')];
  assert.deepEqual((await pressAcross(B, link, B.load, 2)).filter(Boolean), ['settings:Previews', 'Ctrl+settings:Previews'], 'Ctrl is held in the click');
  assert.ok(await y() > then + 20, 'the second grant came in above it');
});

test("press kept: a button in a section redrawn by its own new data still acts, once, and only the one pressed", CHROME, async (t) => {
  const B = await settings(t);
  const got = await pressAcross(B, B.k('settings:remove-method:m-a'), () => { B.methods = [method('m-a', 'MacBook'), method('m-b', 'Phone'), method('m-c', 'Tablet')]; return B.load(); });
  assert.deepEqual(got.filter(Boolean), ['settings:remove-method:m-a'], 'the button its section made again is clicked once');
  // pressed just above its box, on the part of a pixel the browser gives it
  const xy = await edgeOf(B, 'settings:remove-method:m-b', 0.4, -0.2);
  await B.down(xy);
  B.methods = [...B.methods, method('m-d', 'Desk')];
  await B.load();
  await B.up(xy);
  assert.deepEqual((await B.clicks()).filter(Boolean).slice(1), ['settings:remove-method:m-b'], 'a press on its very edge is carried too');
});

test('press kept: a pressed control that went, or a mouse let go off it, clicks nothing', CHROME, async (t) => {
  const B = await settings(t);
  // m-a goes: m-b's Remove now stands under the mouse, and is not what was pressed
  const gone = await pressAcross(B, B.k('settings:remove-method:m-a'), () => { B.methods = [method('m-b', 'Phone')]; return B.load(); });
  assert.deepEqual(gone.filter(Boolean), [], 'the control now under the mouse is not the one pressed');
  const xy = await B.where(B.k('settings:Previews'));
  await B.down(xy);
  await B.paint();
  await B.up({ x: xy.x - 300, y: xy.y });
  assert.deepEqual((await B.clicks()).filter(Boolean), [], 'let go off it');
  const off = await pressAcross(B, B.k('settings:add-passkey'), () => B.p.ev(`${B.k('settings:add-passkey')}.disabled = true`));
  assert.deepEqual(off.filter(Boolean), [], 'disabled under the press');
  // a mouse let go just past the edge, and one whose press opened a menu: the browser clicks neither
  const none = await B.p.ev(`(async () => { const b = ${B.k('settings:remove-method:m-b')}, r = b.getBoundingClientRect(); __clicks.length = 0;
    const send = (type, y) => b.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: 'mouse', clientX: r.x + 5, clientY: y })), wait = () => new Promise((done) => setTimeout(done, 50));
    send('pointerdown', r.y + 5); send('pointerup', r.bottom + 0.6); await wait(); const past = __clicks.splice(0);
    send('pointerdown', r.y + 5); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); send('pointerup', r.y + 5); await wait(); return [past, __clicks.splice(0)]; })()`);
  assert.deepEqual(none[0], [], 'let go just past its edge');
  assert.deepEqual(none[1], [], 'a menu opened by the press');
  // a pen dragged off to cancel: onto nothing, onto another button, and off a link a section loading above moved
  const pen = (type, { x, y }) => B.p.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'pen', button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  const penAcross = async (to, redraw) => {
    const from = await B.where(B.k('settings:Previews'));
    await B.p.ev('__clicks.length = 0; true');
    await pen('mousePressed', from);
    await redraw?.();
    await pen('mouseReleased', to ? await to(from) : from);
    return (await B.clicks()).filter(Boolean);
  };
  const left = ({ x, y }) => ({ x: x - 200, y });
  assert.deepEqual(await penAcross(), ['settings:Previews'], 'setup: a pen clicks the link');
  assert.deepEqual(await penAcross(left), [], 'a pen let go off it');
  assert.deepEqual(await penAcross(() => B.p.ev(`(() => { const r = ${B.k('settings:remove-method:m-b')}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)), [], 'a pen let go on another button');
  const load = () => { B.people = [person('p-owner', 'Robin Hale', 'owner', ['rename']), person('p-ana', 'Ana Costa', 'member', ['rename', 'remove'])]; B.grants = [grant('g-1', 'Claude Code')]; return B.load(); };
  assert.deepEqual(await penAcross(left, load), [], 'a pen let go off a link that a redraw moved');
  // the wheel turned under the press: the person scrolled it away, no redraw did
  await B.p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 400, deviceScaleFactor: 1, mobile: false });
  const top = () => B.p.ev(`document.getElementById('settings-view').scrollTop`);
  const m = await B.where(B.k('settings:remove-method:m-b'));
  const from = await top();
  await B.down(m);
  await B.p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...m, deltaX: 0, deltaY: 120 });
  await B.p.until('scrolled', `document.getElementById('settings-view').scrollTop > ${from} + 60`);
  await B.up(m);
  assert.deepEqual((await B.clicks()).filter(Boolean), [], 'scrolled away under the press');
});

// a point dy px from the top of the control, once the page is moved so that top falls part of the way between two pixels
async function edgeOf(B, k, part, dy) {
  const at = await B.p.ev(`(() => { const s = document.getElementById('hub-settings'), b = ${B.k(k)}, top = () => b.getBoundingClientRect().top; s.style.marginTop = '0px'; b.scrollIntoView({ block: 'center' }); s.style.marginTop = (1 + ${part} - (top() % 1)) + 'px'; const r = b.getBoundingClientRect(), y = r.top + ${dy}, x = r.x + r.width / 2; return { x, y, part: r.top % 1, on: document.elementFromPoint(x, y)?.closest('button') === b }; })()`);
  assert.ok(Math.abs(at.part - part) < 0.1 && at.on, `setup: the button starts between two pixels and has the point: ${J(at)}`);
  return { x: at.x, y: at.y };
}

// a finger's click comes some time after it lifts: a second tap's own click, on the page's heading, says the first is in
async function tapAcross(B, el, redraw, place = null) {
  const xy = place ?? await B.where(el);
  await B.touch('touchStart', xy);
  await redraw();
  await B.touch('touchEnd');
  await new Promise((r) => setTimeout(r, 400)); // past a double tap
  const h = await B.p.ev(`(() => { window.__head = false; const h = document.querySelector('#hub-settings h2'); h.scrollIntoView({ block: 'center' }); h.addEventListener('click', () => { __head = true; }, { once: true }); const r = h.getBoundingClientRect(); return { x: r.x + 5, y: r.y + r.height / 2 }; })()`);
  await B.touch('touchStart', h);
  await B.touch('touchEnd');
  await B.p.until('the second tap', '__head');
  return (await B.clicks()).filter(Boolean);
}

test("press kept: a finger's tap clicks the control it pressed, once, though a redraw moved it or took it away", CHROME, async (t) => {
  const B = await settings(t);
  assert.deepEqual(await tapAcross(B, B.k('settings:Previews'), B.paint), ['settings:Previews'], 'a tap across a paint is clicked once');
  const more = () => { B.methods = [...B.methods, method('m-c', 'Tablet'), method('m-d', 'Desk')]; return B.load(); };
  assert.deepEqual(await tapAcross(B, B.k('settings:add-passkey'), more), ['settings:Previews', 'settings:add-passkey'], 'the button moved from under the finger is clicked once');
  // m-a goes, and m-b's Remove comes under the finger
  const gone = await tapAcross(B, B.k('settings:remove-method:m-a'), () => { B.methods = B.methods.slice(1); return B.load(); });
  assert.deepEqual(gone, ['settings:Previews', 'settings:add-passkey'], 'what came under the finger is not clicked');
  // the same at the edge of a control that starts between two pixels: just above its box, where the browser still gives
  // it the press, and just inside it, where the click comes in whole pixels and so above it
  for (const [k, part, dy] of [['m-b', 0.4, -0.2], ['m-c', 0.7, 0.1]]) {
    const near = await tapAcross(B, null, () => { B.methods = B.methods.slice(1); return B.load(); }, await edgeOf(B, `settings:remove-method:${k}`, part, dy));
    assert.deepEqual(near, ['settings:Previews', 'settings:add-passkey'], `what came under a tap at the edge is not clicked (${part}, ${dy})`);
  }
  // the rest by made-up events, as other browsers send them: a click with no finger's id, and one from elsewhere
  const made = (k, on, { lift = 0, load = true, wait = 0 } = {}) => B.p.ev(`(async () => { const b = ${B.k(k)}, r = b.getBoundingClientRect(), at = { bubbles: true, isPrimary: true, pointerType: 'touch', clientX: r.x + 5 };
    b.dispatchEvent(new PointerEvent('pointerdown', { ...at, clientY: r.y + 5 })); ${load ? 'await oaLoad();' : ''} __clicks.length = 0;
    window.dispatchEvent(new PointerEvent('pointerup', { ...at, clientY: ${lift ? `r.bottom + ${lift}` : 'r.y + 5'} })); ${wait ? `await new Promise((done) => setTimeout(done, ${wait}));` : ''}
    ${on}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return __clicks; })()`);
  const h2 = `document.querySelector('#hub-settings h2')`;
  B.methods = [method('m-d', 'Desk'), method('m-e', 'Watch')];
  assert.deepEqual(await made('settings:add-passkey', h2), ['settings:add-passkey'], 'a click with no id is carried');
  B.methods = [method('m-e', 'Watch')];
  assert.deepEqual(await made('settings:remove-method:m-d', B.k('settings:remove-method:m-e'), { lift: 5 }), [], 'a click with no id on what came under a finger that wobbled');
  B.methods = [...B.methods, method('m-f', 'Tablet')];
  assert.deepEqual(await made('settings:add-passkey', h2, { wait: 800 }), [null], 'a later click elsewhere stays where it was made');
  B.methods = [...B.methods, method('m-g', 'Spare')];
  assert.deepEqual(await made('settings:add-passkey', h2, { lift: 40 }), [null], 'dragged off across a redraw, the click stays where the browser made it');
  assert.deepEqual(await made('settings:add-passkey', h2, { load: false }), [null], 'with no redraw the click stays where the browser made it');
});

test('press kept: Space on a button clicks it, once, across a paint and across its section made again', CHROME, async (t) => {
  const B = await settings(t);
  const across = async (redraw) => { await B.p.ev(`${B.k('settings:add-passkey')}.focus()`); await B.space('keyDown'); await redraw(); await B.space('keyUp'); return B.clicks(); };
  assert.deepEqual(await across(B.paint), ['settings:add-passkey'], 'Space across a paint clicks once');
  assert.deepEqual(await across(() => { B.methods = B.methods.slice(1); return B.load(); }), ['settings:add-passkey', 'settings:add-passkey'], 'Space across a section made again clicks once');
  // the keyboard moved on before Space came up
  const moved = await across(() => B.p.ev(`${B.k('settings:remove-method:m-b')}.focus()`));
  assert.deepEqual(moved.slice(2), [], 'Space let go on another button clicks neither');
});

test("press kept: OK pressed on one notice never says OK to a newer one that came under the press", CHROME, async (t) => {
  const notice = (label, when) => ({ kind: 'method-added', type: 'passkey', label, at: when });
  const B = await settings(t, { notices: [notice('MacBook', '2026-11-10T09:00:00.000Z')] });
  const got = await pressAcross(B, B.k('settings:notice-ok'), () => { B.notices = [...B.notices, notice('Stranger', '2026-12-24T09:00:00.000Z')]; return B.load(); });
  assert.deepEqual(got.filter(Boolean), [], 'the newer notice is not dismissed');
  assert.match(await B.p.ev(`document.getElementById('oa-notice')?.textContent ?? ''`), /24 Dec|Dec 24/, 'it still shows');
});

test('press kept: a press let go after Settings is left clicks nothing', CHROME, async (t) => {
  const B = await settings(t);
  const got = await pressAcross(B, B.k('settings:Previews'), async () => { await B.p.ev(`location.hash = 'overview'`); await B.p.until('the Overview', `document.getElementById('settings-view').hidden`); });
  assert.deepEqual(got.filter(Boolean), [], 'Settings left under the press');
});

test('press kept: the Notify control and Send a test, one live node each, across a paint; and a link whose address changed', CHROME, async (t) => {
  const B = await settings(t);
  await B.p.send('Browser.grantPermissions', { origin: B.origin, permissions: ['notifications'] });
  const notify = `document.querySelector('#hub-settings #notify button')`;
  assert.deepEqual(await pressAcross(B, notify, B.paint), ['Notify me of new Inbox items'], 'the Notify control is clicked once');
  await B.p.until('the Test row', `!!${B.k('settings:test')}`);
  await B.p.ev(`window.__row = ${B.k('settings:test')}.closest('.set-row'); true`);
  assert.deepEqual((await pressAcross(B, B.k('settings:test'), B.paint)).slice(1), ['settings:test'], 'Send a test is clicked once');
  assert.equal(await B.p.ev(`${B.k('settings:test')}.closest('.set-row') === __row`), true, 'its row is the same node');
  const to = `(() => { __to = null; ${B.k('settings:Previews')}.closest('.sec').addEventListener('click', (e) => { __to = e.target.href; }, { once: true }); return true; })()`;
  await B.p.ev(`window.__to = null; ${to}`);
  await pressAcross(B, B.k('settings:Previews'), () => B.p.ev(`box.previews = box.previews.replace('previews', 'elsewhere'); paintSettings(); true`));
  assert.match(await B.p.ev('__to'), /elsewhere\.localhost/, 'the link opens the address it has now');
});

test('press kept: a press no redraw falls across clicks once', CHROME, async (t) => {
  const B = await settings(t);
  assert.deepEqual(await pressAcross(B, B.k('settings:add-passkey'), async () => {}), ['settings:add-passkey'], 'a plain press is clicked once');
});

test('a repaint shows every value that changed, and keeps the rows that did not', CHROME, async (t) => {
  const B = await settings(t, { people: [person('p-owner', 'Robin Hale', 'owner', ['rename'])], tools: { 'claude-code': '2.4.1', codex: '1.0.0' } });
  const rows = `[...document.querySelectorAll('#hub-settings .set-row')].map((r) => r.textContent)`;
  const was = await B.p.ev(rows);
  await B.p.ev(`(() => { window.__rel = document.querySelector('#hub-settings .set-row'); window.__prev = ${B.k('settings:Previews')}; return true; })()`);
  // the hub's kit changes, as the next draw reads it: its row says so, the others are the same nodes
  await B.p.ev(`(() => { const f = window.fetch; window.fetch = async (u, o) => { const r = await f(u, o); if (!String(u).includes('instances.json')) return r; const b = await r.json(); return new Response(JSON.stringify({ ...b, kit: 'v0.58.0' })); }; return draw().then(() => true); })()`);
  assert.deepEqual(await B.p.ev(rows), was.map((x) => (x.startsWith('Hub') ? x.replace('v0.57.0', 'v0.58.0, box v0.57.0') : x)), 'the hub row says the new version, the others what they said');
  assert.deepEqual(await B.p.ev(`[document.querySelector('#hub-settings .set-row') === __rel, ${B.k('settings:Previews')} === __prev]`), [true, true], 'the rows that did not change are the same nodes');
  // the hub out of reach: its row says so
  await B.p.ev(`window.fetch = () => Promise.reject(new TypeError('down')); draw().then(() => true)`);
  assert.deepEqual(await B.p.ev(rows), was.map((x) => (x.startsWith('Hub') ? 'Hubhubhub not answering' : x)), 'the hub row says the hub is out of reach');
});

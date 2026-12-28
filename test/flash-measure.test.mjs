// The flash bar and the toast in headless Chrome (flash@3, test/contracts/flash.md): on the dashboard
// and the hub, every bar lines up with its header to the pixel (A5); the page's zone holds
// no height, and its bar lies over the page's own top padding and covers no control (flash@3), keeps a focused field in place, caps its list, and the toast
// is the chip the owner chose (A6). One dashboard, with the hub it starts on DEVTEAM_HUB_PORT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORTS, bareProject, dashboardOnFreePort, serverUp, until } from './lib/kit.mjs';
import { canDrive, cleanup, openChrome } from './lib/chrome.mjs';
import { PAGES, SIZES } from './lib/measure.mjs';

const THEMES = ['light', 'dark'];
// what each state flashes: one error with Retry; then a warning with Open and an info with no action
const STATES = [['1 flash', 1, false], ['3 flashes', 3, false], ['3 flashes, list open', 3, true]];
const SHOW = (n, open) => `(() => {
  unflash('t*');
  flash({ key: 't1', tone: 'error', text: 'Could not load the dashboard data.', detail: 'Every section below needs it.', action: { label: 'Retry', run: () => {} } });
  if (${n} > 1) { flash({ key: 't2', tone: 'warning', text: 'Showing data from 14:02.', detail: 'Newer data is taking a while.', action: { label: 'Open', run: () => {} } }); flash({ key: 't3', tone: 'info', text: 'The dashboard was updated since this tab opened.' }); }
  if (${open}) document.querySelector('#flashes [data-fl="list"]').click();
  document.getAnimations().forEach((a) => a.finish());
  return true;
})()`;
// every bar's icon left and last control right, against the header's title (or first tab) and its
// rightmost shown button (or its right padding edge)
const MEASURE = (titleSel) => `(() => {
  const z = document.getElementById('flashes');
  const head = document.querySelector(${JSON.stringify(titleSel.head)});
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const title = document.querySelector(${JSON.stringify(titleSel.title)});
  const btns = ${titleSel.btns ? `[...head.querySelectorAll(${JSON.stringify(titleSel.btns)})].filter(shown)` : '[]'};
  const hr = head.getBoundingClientRect(), cs = getComputedStyle(head);
  const L = Math.round(title.getBoundingClientRect().left);
  const R = Math.round(btns.length ? Math.max(...btns.map((b) => b.getBoundingClientRect().right)) : hr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth));
  const headBtnH = btns.length ? Math.round(btns[btns.length - 1].getBoundingClientRect().height) : null;
  const bars = [...z.querySelectorAll('.flash')].map((b) => {
    const ctl = [...b.querySelectorAll(':scope > .fl-acts > button')];
    const last = ctl[ctl.length - 1];
    return { cls: b.className, l: Math.round(b.querySelector(':scope > svg').getBoundingClientRect().left), r: Math.round(last.getBoundingClientRect().right), h: Math.round(b.getBoundingClientRect().height), bh: ctl.map((c) => Math.round(c.getBoundingClientRect().height)), bw: Math.round(last.getBoundingClientRect().width), x: last.classList.contains('fl-x') };
  });
  return { L, R, headBtnH, headH: Math.round(hr.height), bars };
})()`;
const SETTLE = 'document.fonts.ready.then(() => { document.getAnimations().forEach((a) => a.finish()); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))); })';
// the dashboard routes a hash change only once its first data is in (a click on Inbox before it opens no
// Threads), so it is ready with its zone and its DATA
const DASH_READY = "document.getElementById('flashes') && typeof DATA !== 'undefined' && !!DATA";

async function boot(t) {
  const later = cleanup(t);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-flash-measure-'));
  later(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const HUB = PORTS + 2;
  const env = { ...process.env, HOME: base, DEVTEAM_HUB_PORT: String(HUB), DEVTEAM_PORT_BASE: String(PORTS + 3), CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex') };
  for (const k of Object.keys(env)) if (/^DEVTEAM_/.test(k) && !['DEVTEAM_HUB_PORT', 'DEVTEAM_PORT_BASE'].includes(k) && !/^DEVTEAM_TEST_/.test(k)) delete env[k];
  for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
  const root = bareProject(base, 'flash');
  const { dash, port } = await dashboardOnFreePort(root, env);
  later(() => dash.stop());
  await serverUp(`http://127.0.0.1:${HUB}/`);
  const chrome = await openChrome();
  later(() => chrome.close());
  const p = await chrome.newPage();
  later(() => p.close());
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  // the dashboard without #overview: a load event after the first data scrolls Chrome to the shown section (kit-1464)
  return { p, dashUrl: `http://127.0.0.1:${port}/`, hubUrl: `http://127.0.0.1:${HUB}/#overview` };
}
async function open(p, url, ready) {
  await p.send('Page.navigate', { url });
  await until(() => p.ev(`document.readyState === 'complete' && typeof flash === 'function' && !!(${ready})`).catch(() => false), `${url} ready`);
}
const size = (p, w, h) => p.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const theme = (p, th) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: th }] });

test('flash A5: on both pages, every bar lines up with its header to the pixel, with the header\'s 28 px buttons (1 and 3 flashes, list closed and open, three sizes, Threads open and closed, both themes)', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 280000 }, async (t) => {
  const { p, dashUrl, hubUrl } = await boot(t);
  const off = [];
  let n = 0;
  const check = (where, m, bars) => {
    assert.equal(m.bars.length, bars, `${where}: ${bars} bar(s) drawn`);
    for (const b of m.bars) {
      n++;
      if (b.l !== m.L) off.push(`${where} ${b.cls}: icon left ${b.l}, title left ${m.L}`);
      if (b.r !== m.R) off.push(`${where} ${b.cls}: last control right ${b.r}, header right ${m.R}`);
      for (const h of b.bh) if (h !== 28) off.push(`${where} ${b.cls}: a button ${h}px tall, not 28`);
      if (m.headBtnH !== null && b.bh.some((h) => h !== m.headBtnH)) off.push(`${where} ${b.cls}: buttons ${b.bh} vs the header's ${m.headBtnH}`);
      if (b.x && b.bw !== 28) off.push(`${where} ${b.cls}: × is ${b.bw}px wide, not 28`);
      if (m.hub && b.h !== m.headH) off.push(`${where} ${b.cls}: bar ${b.h}px tall, the hub header ${m.headH}`);
      if (!m.hub && b.h !== 49) off.push(`${where} ${b.cls}: bar ${b.h}px tall, not --bar-h 49`);
    }
  };
  // the dashboard
  await open(p, dashUrl, DASH_READY);
  for (const th of THEMES) {
    await theme(p, th);
    for (const [w, h] of SIZES) {
      await size(p, w, h);
      for (const threads of [false, true]) {
        await p.ev(`(() => { if (document.body.classList.contains('threads-open') !== ${threads}) document.getElementById(${JSON.stringify(threads ? 'inbox-btn' : 'th-close')}).click(); return true; })()`);
        // the class comes with the route, which runs from the click's queued hashchange: waited for, not read at once
        await until(() => p.ev(`document.body.classList.contains('threads-open') === ${threads}`).catch(() => false), `Threads ${threads ? 'open' : 'closed'}`);
        await p.ev(SETTLE);
        for (const [name, k, isOpen] of STATES) {
          await p.ev(SHOW(k, isOpen));
          await p.ev(SETTLE);
          const m = await p.ev(MEASURE({ head: '.pagebar', title: '.pagebar h1', btns: '#inbox-btn' }));
          check(`dashboard ${th} ${w}x${h} threads ${threads ? 'open' : 'closed'} ${name}`, m, k === 1 ? 1 : isOpen ? 4 : 1);
        }
      }
    }
  }
  // the hub, with the project's tab in its strip: first as it loads, with no resize after (its tabs come
  // after bindFlash), then at each size
  await size(p, 1440, 900);
  await open(p, hubUrl, "document.querySelector('#overview:not([hidden])') && document.querySelector('#tabs .tab')");
  await p.ev(SHOW(1, false));
  await p.ev(SETTLE);
  check('hub at load, no resize', { ...(await p.ev(MEASURE({ head: 'body > header', title: '#tabs .tab' }))), hub: true }, 1);
  for (const th of THEMES) {
    await theme(p, th);
    for (const [w, h] of SIZES) {
      await size(p, w, h);
      for (const [name, k, isOpen] of STATES) {
        await p.ev(SHOW(k, isOpen));
        await p.ev(SETTLE);
        const m = { ...(await p.ev(MEASURE({ head: 'body > header', title: '#tabs .tab' }))), hub: true };
        check(`hub ${th} ${w}x${h} ${name}`, m, k === 1 ? 1 : isOpen ? 4 : 1);
      }
    }
  }
  assert.ok(n >= 2 * 3 * 2 * 6 + 2 * 3 * 6, `every state measured (${n} bars)`);
  assert.deepEqual(off, [], 'every bar lines up');
});

test('flash A6: a page flash lies over the top padding and moves nothing, under the nav strip at 720x800 and 390x844, keeps a focused field in place, caps its list at 30vh; the toast is the chip', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 280000 }, async (t) => {
  const { p, dashUrl, hubUrl } = await boot(t);
  const R = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height) }; })()`;
  await open(p, dashUrl, DASH_READY);
  // the page writes #overview into its own URL as it first routes; when its deferred scripts are still loading then,
  // Chrome scrolls to that section as parsing ends (kit-1869, the page's to fix). open returns after that: back to the top
  await p.ev('(window.scrollTo(0, 0), true)');
  await theme(p, 'light');
  // over the padding: the page starts where it does with no flash, and the bar is what's on top of its own box
  for (const [w, h] of [[1440, 900], [720, 800], [390, 844]]) {
    await size(p, w, h);
    await p.ev("(unflash('*'), true)");
    await p.ev(SETTLE);
    const pg0 = await p.ev(R('main.page'));
    for (const [name, k, isOpen] of STATES) {
      await p.ev(SHOW(k, isOpen));
      await p.ev(SETTLE);
      const head = await p.ev(R('.pagebar')), z = await p.ev(R('#flashes')), b = await p.ev(R('#flashes .flash')), pg = await p.ev(R('main.page'));
      const where = `${w}x${h} ${name}`;
      const over = w > 900 ? head : await p.ev(R('.side'));
      if (w <= 900) assert.equal(over.top, head.bottom, `${where}: the nav strip sits right under the page bar`);
      assert.equal(z.h, 0, `${where}: the zone holds no height`);
      assert.equal(b.top, over.bottom, `${where}: the bar starts under ${w > 900 ? 'the page bar' : 'the nav strip'}`);
      assert.equal(pg.top, pg0.top, `${where}: the page has not moved`);
      assert.equal(pg.top, over.bottom, `${where}: the page starts there too, its padding under the bar`);
      const hit = await p.ev(`(() => { const z = document.querySelector('#flashes .flash').getBoundingClientRect(); const e = document.elementFromPoint(z.left + z.width / 2, z.bottom - 3); return !!e && document.getElementById('flashes').contains(e); })()`);
      assert.ok(hit, `${where}: nothing covers the bar`);
    }
  }
  // scrolled down, the bar stays under the page bar (the nav strip, at 900 px and below), and nothing covers it
  await p.ev("(() => { const pad = document.createElement('div'); pad.id = 'fl-tall'; pad.style.height = '4000px'; document.querySelector('main.page').append(pad); return true; })()");
  for (const [w, h] of [[1440, 900], [720, 800]]) {
    await size(p, w, h);
    await p.ev("(unflash('*'), window.scrollTo(0, 0), true)");
    await p.ev(SETTLE);
    // a real open: the bar's slide runs its course, nothing finished by hand
    await p.ev("(flash({ key: 's1', tone: 'error', text: 'Could not load the dashboard data.' }), new Promise((r) => setTimeout(() => r(true), 600)))");
    await p.ev('(window.scrollTo(0, 1500), new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))');
    const bar = await p.ev(R('.pagebar')), z = await p.ev(R('#flashes'));
    const where = `${w}x${h} scrolled`;
    assert.ok(await p.ev('window.scrollY > 0'), `${where}: the page scrolled`);
    assert.equal(z.top, bar.bottom, `${where}: the zone stays under the page bar`);
    assert.equal(z.h, 0, `${where}: the zone holds no height`);
    const over = w > 900 ? bar : await p.ev(R('.side'));
    if (w <= 900) assert.equal(over.top, bar.bottom, `${where}: the nav strip stays under the page bar`);
    assert.equal((await p.ev(R('#flashes .flash'))).top, over.bottom, `${where}: the bar stays under it`);
    const hit = await p.ev(`(() => { const z = document.querySelector('#flashes .flash').getBoundingClientRect(); const e = document.elementFromPoint(z.left + 40, z.top + z.height / 2); return !!e && document.getElementById('flashes').contains(e); })()`);
    assert.ok(hit, `${where}: nothing covers the bar`);
  }
  await p.ev("(document.getElementById('fl-tall').remove(), unflash('*'), window.scrollTo(0, 0), true)");
  // the controls, pressed for real: × on a warning, Dismiss all, the summary by keyboard, Details, the action
  await size(p, 1440, 900);
  let ran = 0;
  await p.ev("(window.__ran = 0, flash({ key: 'c1', tone: 'warning', text: 'Showing data from 14:02.', more: 'the stack', action: { label: 'Retry', run: () => { window.__ran++; } } }), true)");
  await p.ev(SETTLE);
  await p.click('#flashes .flash [data-fl="more"]');
  assert.ok(await p.ev("!!document.querySelector('#flashes pre.fl-more')"), 'Details opens the longer text');
  await p.click('#flashes .flash [data-fl="run"]');
  ran = await p.ev('window.__ran');
  assert.equal(ran, 1, 'the action button runs the action');
  await p.click('#flashes .flash [data-fl="x"]');
  assert.equal(await p.ev("document.querySelectorAll('#flashes .flash').length"), 0, '× takes the warning away');
  assert.equal(await p.ev("flash({ key: 'c1', tone: 'warning', text: 'again' })"), null, 'and its key stays dismissed');
  await p.ev("(unflash('*'), ['a', 'b', 'c'].forEach((k) => flash({ key: 'd' + k, tone: 'info', text: k })), true)");
  await p.ev(SETTLE);
  await p.ev("(document.querySelector('#flashes [data-fl=\"list\"]').focus(), true)");
  await p.key('Enter');
  assert.equal(await p.ev("document.querySelector('#flashes [data-fl=\"list\"]').getAttribute('aria-expanded')"), 'true', 'Enter on the summary opens the list');
  assert.equal(await p.ev("document.activeElement.dataset.fl"), 'list', 'and the summary keeps the focus');
  await p.click('#flashes [data-fl="all"]');
  assert.equal(await p.ev("document.querySelectorAll('#flashes .flash').length"), 0, 'Dismiss all takes them all away');
  await p.ev("(unflash('*'), true)");
  // Undo, pressed for real: its run is called and the toast leaves
  await p.ev("(() => { const q = toastState(); while (q.current()) q.leave(); window.__undone = 0; toast('Thread resolved', { undo: { run: () => { window.__undone++; } } }); return new Promise((r) => setTimeout(() => r(true), 400)); })()");
  await p.click('#toasts .tt-undo');
  await p.ev('new Promise((r) => setTimeout(() => r(true), 400))');
  assert.equal(await p.ev('window.__undone'), 1, 'Undo runs');
  assert.equal(await p.ev("document.querySelectorAll('#toasts .toast').length"), 0, 'and the toast leaves');
  // a focused field below the zone keeps its place on the screen, scrolled or at the top
  await size(p, 1440, 900);
  await p.ev(`(() => { unflash('*'); const pad = document.createElement('div'); pad.id = 'fl-pad'; pad.style.height = '3000px'; const f = document.createElement('textarea'); f.id = 'fl-field'; document.querySelector('main.page').prepend(f); document.querySelector('main.page').append(pad); return true; })()`);
  for (const scrolled of [0, 600]) {
    await p.ev(`(() => { unflash('*'); window.scrollTo(0, ${scrolled}); const f = document.getElementById('fl-field'); f.style.marginTop = '${scrolled ? 900 : 120}px'; f.focus(); return true; })()`);
    await p.ev(SETTLE);
    const y0 = (await p.ev(R('#fl-field'))).top;
    await p.ev("(flash({ key: 'f1', tone: 'error', text: 'Not saved:', detail: 'a reason.' }), true)");
    await p.ev(SETTLE);
    const y1 = (await p.ev(R('#fl-field'))).top;
    assert.equal(await p.ev("document.activeElement.id"), 'fl-field', 'the field keeps its focus');
    assert.equal(y1, y0, `the focused field keeps its viewport y (scrolled ${scrolled}): ${y0} → ${y1}`);
  }
  await p.ev("(() => { unflash('*'); document.getElementById('fl-field').remove(); document.getElementById('fl-pad').remove(); window.scrollTo(0, 0); return true; })()");
  // the list: at most four bars and at most 30vh, scrolling past that
  for (const [w, h] of [[1440, 900], [1440, 500], [390, 844]]) {
    await size(p, w, h);
    await p.ev(`(() => { unflash('*'); for (let i = 0; i < 12; i++) flash({ key: 'l' + i, tone: 'warning', text: 'message ' + i }); document.querySelector('#flashes [data-fl="list"]').click(); return true; })()`);
    await p.ev(SETTLE);
    const l = await p.ev(R('#flashes .fl-list'));
    const cap = Math.min(4 * 49, Math.floor(0.3 * h));
    assert.ok(l.h <= cap + 1 && l.h >= cap - 1, `${w}x${h}: the list is ${l.h}px, at most min(4 bars, 30vh) = ${cap}`);
    assert.ok(await p.ev("document.querySelector('#flashes .fl-list').scrollHeight > document.querySelector('#flashes .fl-list').clientHeight"), 'and scrolls past it');
  }
  await p.ev("(unflash('*'), true)");
  // the toast: bottom centre, 30 px, padding 0 14px, fully round, --fg on --bg in both themes, starting 56 px low; Undo underlined in the chip's colour
  await size(p, 1440, 900);
  for (const th of THEMES) {
    await theme(p, th);
    const got = await p.ev(`(() => {
      const q = toastState(); while (q.current()) q.leave();
      toast('Thread resolved', { undo: { run: () => {} } });
      return new Promise((r) => setTimeout(() => {
        const el = document.querySelector('#toasts .toast');
        const kf = el.getAnimations().map((a) => a.effect.getKeyframes()).find((k) => k.length);
        el.getAnimations().forEach((a) => a.finish());
        const cs = getComputedStyle(el), b = el.getBoundingClientRect();
        const probe = document.createElement('i'); probe.style.cssText = 'color: var(--fg); background-color: var(--bg)'; document.body.append(probe);
        const pc = getComputedStyle(probe), fg = pc.color, bg = pc.backgroundColor; probe.remove();
        const u = getComputedStyle(el.querySelector('.tt-undo'));
        r({ cx: Math.round(b.left + b.width / 2), bottom: Math.round(b.bottom), h: Math.round(b.height), pad: cs.padding, radius: parseFloat(cs.borderTopLeftRadius), bgc: cs.backgroundColor, color: cs.color, fg, bg, from: kf && kf[0].transform, uLine: u.textDecorationLine, uColor: u.color, iw: document.documentElement.clientWidth, ih: document.documentElement.clientHeight });
      }, 50));
    })()`);
    assert.ok(Math.abs(got.cx - got.iw / 2) <= 1, `${th}: the toast is centred in the viewport less any scrollbar (${got.cx} of ${got.iw})`);
    assert.equal(got.bottom, got.ih - 24, `${th}: 24 px above the bottom`);
    assert.equal(got.h, 30, `${th}: 30 px tall`);
    assert.equal(got.pad, '0px 14px', `${th}: padding 0 14px`);
    assert.ok(got.radius >= got.h / 2, `${th}: fully round (${got.radius})`);
    assert.equal(got.bgc, got.fg, `${th}: its background is --fg`);
    assert.equal(got.color, got.bg, `${th}: its text is --bg`);
    assert.equal(got.from, 'translateY(56px)', `${th}: it starts 56 px low`);
    assert.match(got.uLine, /underline/, `${th}: Undo is underlined`);
    assert.equal(got.uColor, got.color, `${th}: in the chip's text colour`);
  }
  // the hub: the bar lies over the Overview, and the frames start under the header, a bar or none
  await open(p, hubUrl, "document.querySelector('#overview:not([hidden])')");
  for (const [w, h] of SIZES) {
    await size(p, w, h);
    await p.ev(SHOW(3, true));
    await p.ev(SETTLE);
    const hd = await p.ev(R('body > header')), z = await p.ev(R('#flashes')), m = await p.ev(R('main#frames'));
    assert.equal(z.top, hd.bottom, `hub ${w}x${h}: the zone starts under the header`);
    assert.equal(m.top, hd.bottom, `hub ${w}x${h}: the frames start under the header, the bar over them`);
  }
});

// every shown control outside the zone, with its top; and those whose box crosses the bar's, when there is one
const COVERS = `(() => {
  const b = document.querySelector('#flashes .flash')?.getBoundingClientRect() ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const all = [...document.querySelectorAll('button, a[href], input, select, textarea, summary, [role="tab"], [tabindex="0"]')].filter((e) => !e.closest('#flashes') && e.checkVisibility({ visibilityProperty: true })).map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width > 0 && r.height > 0);
  const name = (e) => (e.id || e.className || e.tagName) + ' ' + e.textContent.trim().slice(0, 24);
  return { own: all.filter(([e]) => e.closest('main.page')).length, tops: all.map(([e, r]) => name(e) + ' ' + Math.round(r.top)), bars: document.querySelectorAll('#flashes .flash').length, hit: all.filter(([, r]) => r.top < b.bottom && r.bottom > b.top && r.left < b.right && r.right > b.left).map(([e, r]) => name(e) + ' at ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ', the bar ' + Math.round(b.top) + '-' + Math.round(b.bottom)) };
})()`;
// the pages that draw from a read of their own, which DATA being in says nothing of: true once that read is in and drawn
const OWN_READ = {
  '#overview': '!!HELLO && !!(RECENT.events || RECENT.failed)',
  '#library': '!!HELLO',
  '#governance': "!!document.querySelector('#governance .db-t tr[data-row]')",
  '#settings': '!!FLEET.data && !FLEET.busy',
};
test('flash@3: a one-line flash covers no control and moves none, coming or going, on every dashboard page at three sizes', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 280000 }, async (t) => {
  const { p, dashUrl } = await boot(t);
  const covered = [];
  // the pages judged on controls of their own, not on the menu's and the page bar's alone
  const own = new Set();
  // the bar floats, so it is judged with the page at its top
  const atTop = async (where) => {
    const { y, state } = await p.ev('({ y: Math.round(window.scrollY), state: document.readyState })');
    assert.equal(y, 0, `${where}: the page is at its top, not scrolled to ${y} (${state})`);
  };
  const one = async (where) => {
    const pg = where.split(' ')[2];
    // the page's own read in and drawn before the first look: one landing between two looks moves controls, and no flash did (kit-2245)
    if (OWN_READ[pg]) await until(() => p.ev(OWN_READ[pg]).catch(() => false), `${where}: its own data drawn`);
    await p.ev("(window.scrollTo(0, 0), unflash('*'), true)");
    await p.ev(SETTLE);
    await atTop(where);
    const none = await p.ev(COVERS);
    assert.ok(none.tops.length > 0, `${where}: there are controls to keep clear`);
    if (none.own) own.add(pg);
    await p.ev("(flash({ key: 'o1', tone: 'error', text: 'Not saved.', action: { label: 'Retry', run: () => {} } }), true)");
    await p.ev(SETTLE);
    await atTop(`${where}, a flash up`);
    const c = await p.ev(COVERS);
    assert.equal(c.bars, 1, `${where}: the bar shows`);
    assert.deepEqual(c.tops, none.tops, `${where}: the bar coming moved no control`);
    covered.push(...c.hit.map((x) => `${where}: ${x}`));
    await p.ev("(unflash('o1'), true)");
    await p.ev(SETTLE);
    assert.deepEqual((await p.ev(COVERS)).tops, none.tops, `${where}: the bar going moved no control`);
  };
  await open(p, dashUrl, DASH_READY);
  const pages = await p.ev("[...document.querySelectorAll('.side .nav a, .side a.set')].map((a) => a.getAttribute('href'))");
  assert.ok(pages.length >= 7 && pages.includes('#goals') && pages.includes('#settings'), `the dashboard's pages, from its nav: ${pages}`);
  for (const [w, h] of SIZES) {
    await size(p, w, h);
    for (const pg of pages) {
      await p.ev(`(location.hash = ${JSON.stringify(pg)}, true)`);
      // the page asked for, not the one before it: the address changes at once, the section when the change is routed
      await until(() => p.ev(`document.querySelector('main.page > section[data-page].on')?.dataset.page === ${JSON.stringify(pg.slice(1))}`).catch(() => false), `${pg} shown`);
      // before the test scrolls: a page opens at its top, where the bar covers nothing (Chrome's own scroll is a frame late)
      await p.ev(SETTLE);
      await atTop(`opened, dashboard ${w}x${h} ${pg}`);
      await one(`dashboard ${w}x${h} ${pg}`);
    }
  }
  // Board and Library have none on a bare project: again, with test/lib/measure.mjs's data for them
  for (const pg of ['#board', '#library']) {
    const { init, ready } = PAGES.find((x) => x.hash === pg);
    const { identifier } = await p.send('Page.addScriptToEvaluateOnNewDocument', { source: init });
    await p.send('Page.navigate', { url: 'about:blank' });
    await until(() => p.ev("location.href === 'about:blank' && document.readyState === 'complete'").catch(() => false), 'a blank page');
    await open(p, dashUrl + pg, `${DASH_READY} && ${ready}`);
    for (const [w, h] of SIZES) { await size(p, w, h); await one(`dashboard ${w}x${h} ${pg} with data`); }
    await p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  // the first line names them: the parity report keeps no more of a failure than that
  assert.deepEqual(covered, [], `no control is under the bar: ${covered.length} are, first ${covered.slice(0, 2).join('; ')}`);
  // these four have none on a bare project, so they are judged on the menu's and the page bar's alone
  assert.deepEqual(pages.filter((pg) => !own.has(pg)), ['#overview', '#efficiency', '#awareness', '#retros'], 'every other page was judged on its own controls');
});

// flash@3 (kit-1856): the page's zone holds no height, a message or none, and --flash-h stays 0; a live zone in a peek
// or in Threads is still one bar tall with no message (flash@2, kit-1479), a strip in its header's background and blur
// with a line under it; a zone that isn't live holds no height; a system theme flip recolours a strip
test('flash@3: with no flash the dashboard and the hub keep no bar or strip; a live peek or Threads zone is one, in its header\'s background and blur; a theme flip recolours it', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 280000 }, async (t) => {
  const { p, dashUrl, hubUrl } = await boot(t);
  // a zone's height and line, and its background and blur against its header's
  const STRIP = (zone, head) => `(() => {
    const z = document.querySelector(${JSON.stringify(zone)}), h = document.querySelector(${JSON.stringify(head)});
    const zc = getComputedStyle(z), hc = getComputedStyle(h);
    return { h: Math.round(z.getBoundingClientRect().height), line: zc.borderBottomWidth, bars: z.querySelectorAll('.flash').length, bg: zc.backgroundColor, headBg: hc.backgroundColor, blur: zc.backdropFilter, headBlur: hc.backdropFilter };
  })()`;
  const strip = async (where, zone, head) => {
    const s = await p.ev(STRIP(zone, head));
    assert.equal(s.bars, 0, `${where}: no message`);
    assert.equal(s.h, 49, `${where}: the zone is one bar tall with no message (${s.h}px)`);
    assert.equal(s.line, '1px', `${where}: a line under it`);
    assert.equal(s.bg, s.headBg, `${where}: its background is its header's`);
    assert.equal(s.blur, s.headBlur, `${where}: its blur is its header's`);
    return s;
  };
  // the page zone, with no message and then with one: no height, no line, --flash-h 0, and what is under it starts at its place
  const none = async (where, under) => {
    for (const on of [false, true]) {
      await p.ev(on ? "(flash({ key: 'n1', tone: 'error', text: 'Not saved.' }), true)" : "(unflash('*'), true)");
      await p.ev(SETTLE);
      const s = await p.ev(`(() => { const z = document.getElementById('flashes'), r = z.getBoundingClientRect(); return { bars: z.querySelectorAll('.flash').length, h: r.height, line: getComputedStyle(z).borderBottomWidth, flashH: parseFloat(getComputedStyle(document.body).getPropertyValue('--flash-h')) || 0, gap: Math.round(document.querySelector(${JSON.stringify(under)}).getBoundingClientRect().top - r.top) }; })()`);
      assert.deepEqual(s, { bars: on ? 1 : 0, h: 0, line: '0px', flashH: 0, gap: 0 }, `${where}, ${on ? 'a' : 'no'} flash: no bar or strip is kept`);
    }
    await p.ev("(unflash('*'), true)");
  };
  const threads = async (on) => {
    await p.ev(`(() => { if (document.body.classList.contains('threads-open') !== ${on}) document.getElementById(${JSON.stringify(on ? 'inbox-btn' : 'th-close')}).click(); return true; })()`);
    await until(() => p.ev(`document.body.classList.contains('threads-open') === ${on}`).catch(() => false), `Threads ${on ? 'open' : 'closed'}`);
    await p.ev(SETTLE);
  };
  await open(p, dashUrl, DASH_READY);
  await p.ev('(window.scrollTo(0, 0), true)');
  await theme(p, 'light');
  for (const [w, h] of [[1440, 900], [720, 800]]) {
    await size(p, w, h);
    await none(`page zone ${w}x${h}`, w > 900 ? 'main.page' : '.side');
  }
  await size(p, 1440, 900);
  // the peek's zone, under the drawer head; the theme flips: the strip takes the head's new background
  await p.ev("(location.hash = '#file?path=docs/devteam/project/settings.md', true)");
  await until(() => p.ev("document.body.classList.contains('peek-open') && !document.getElementById('drawer').hidden").catch(() => false), 'the peek');
  await p.ev(SETTLE);
  const light = await strip('peek zone, light', '#peek-flashes', '#drawer .drawer-head');
  await theme(p, 'dark');
  await p.ev(SETTLE);
  const dark = await strip('peek zone, dark', '#peek-flashes', '#drawer .drawer-head');
  assert.notEqual(dark.headBg, light.headBg, "the drawer head's background changed with the theme");
  await theme(p, 'light');
  await p.ev("(location.hash = '#overview', true)");
  await until(() => p.ev("!document.body.classList.contains('peek-open')").catch(() => false), 'the peek closed');
  // Threads' zone: live (one bar) at 720 with Threads open, dead (0 tall) at 1440
  await size(p, 720, 800);
  await threads(true);
  await strip('Threads zone 720x800', '#th-flashes', '#threads .threads-head');
  await size(p, 1440, 900);
  await p.ev(SETTLE);
  assert.equal(await p.ev("Math.round(document.getElementById('th-flashes').getBoundingClientRect().height)"), 0, 'Threads zone at 1440: not live, 0 tall');
  await threads(false);
  await open(p, hubUrl, "document.querySelector('#overview:not([hidden])')");
  await none('hub zone', '#frames');
});

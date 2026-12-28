// kit-2179: a thread's message field is as tall as the words in it after a Send too. Pressing Send clears it back to
// one line (34 px), on a thread that is there and on a new one; a refused Send puts the words back, and the field is
// as tall as they need, up to 160 px, then it scrolls inside.
// One scratch dashboard in headless Chrome, at a phone's size and a desktop's. The page's POSTs go through a hook (HOOK)
// that holds them until the test lets them go, or refuses one with a 400, as the server does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORTS, bareProject, dashboardOnFreePort } from './lib/kit.mjs';
import { canDrive, cleanup, openChrome } from './lib/chrome.mjs';
import { FRAMES, soonIn } from './lib/dashboard-page.mjs';

const J = JSON.stringify;
const HOOK = `(() => {
  const f0 = window.fetch;
  const S = window.__hook = { why: null, hold: null, go: null };
  window.fetch = async (u, o) => {
    const m = /^\\/api\\/(thread-new|thread-say)/.exec(String(u && u.url ? u.url : u));
    if (m && String(o?.method).toUpperCase() === 'POST') {
      if (S.hold) await S.hold;
      if (S.why) { const error = S.why; S.why = null; return new Response(JSON.stringify({ error }), { status: 400, headers: { 'content-type': 'application/json' } }); }
    }
    return f0(u, o);
  };
})();`;
const HOLD = '(() => { const S = window.__hook; S.hold = new Promise((r) => { S.go = r; }); return true; })()';
const LET_GO = '(() => { const S = window.__hook, g = S.go; S.hold = null; S.go = null; g?.(); return true; })()';
const FIELD = "document.getElementById('tl-c-text')";
const FOUR = 'one\ntwo\nthree\nfour';
const LONG = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join('\n');

test('field height: after a Send the message field is as tall as its words', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 240000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-field-height-'));
  const later = cleanup(t);
  later(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const env = { ...process.env, HOME: base, DEVTEAM_HUB_PORT: String(PORTS + 27), DEVTEAM_PORT_BASE: String(PORTS + 28), CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex') };
  for (const k of Object.keys(env)) if (k.startsWith('DEVTEAM_') && !['DEVTEAM_HUB_PORT', 'DEVTEAM_PORT_BASE', 'DEVTEAM_BOX'].includes(k)) delete env[k];
  for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
  const root = bareProject(base, 'field-height');
  const { dash, port } = await dashboardOnFreePort(root, env);
  later(() => dash.stop());
  const chrome = await openChrome();
  later(() => chrome.close());
  const p = await chrome.newPage();
  later(() => p.close());
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
  const soon = soonIn(p, 30000, () => dash.out());

  const size = () => p.ev(`(() => { const f = ${FIELD}; return { h: f.getBoundingClientRect().height, scrolls: f.scrollHeight > f.clientHeight + 1, words: f.value }; })()`);
  // the page's own key and input events, so the field grows as it does for a person
  const type = async (words) => {
    await p.ev(`${FIELD}.focus()`);
    await p.send('Input.insertText', { text: words });
    await soon(`${FIELD}.value.endsWith(${J(words)})`, 'the words in the field');
    return size();
  };
  const press = async () => {
    await p.click('[data-tl-send]');
    await soon('TL.pend.some((x) => !x.confirmed)', 'the Send on its way');
    await p.ev(FRAMES);
  };
  const oneLine = (s, when) => { assert.equal(s.words, '', `${when}: empty`); assert.equal(s.h, 34, `${when}: ${s.h} px high, not 34`); };
  // the panel on its list, nothing on its way and no refusal shown
  const list = async () => {
    await p.ev(LET_GO);
    await soon("SAVING === 0 && TH.adopt === null && (TH.t ?? null) === new URLSearchParams(location.hash.split('?')[1] ?? '').get('t')", 'the last Send over');
    await p.ev("unflash('press:*'); thGo({ th: 'threads', t: null }); true");
    await soon("!TH.t && TL.open === null && !!document.querySelector('#threads [data-tl-new]')", 'no thread open');
  };
  const fresh = async () => {
    await list();
    await p.ev("document.querySelector('#threads [data-tl-new]').click(); void 0");
    await soon(`!document.getElementById('tl-card').hidden && !!${FIELD} && TL.open === null`, "a new thread's card");
    // a draft left by the case before goes, as its owner would delete it
    await p.ev(`(() => { const f = ${FIELD}; f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await p.ev(FRAMES);
    oneLine(await size(), 'a new thread, before typing');
  };
  const NAMED = "!!TL.open && !String(TL.open).startsWith('pending-') && TL.threads.some((x) => x.id === TL.open) && !TL.pend.some((x) => !x.confirmed) && TH.adopt === null && SAVING === 0";
  const existing = async () => {
    await fresh();
    await type('a thread to write in');
    await p.ev(HOLD);
    await press();
    await letGo();
  };
  const letGo = async (why = null) => {
    await p.ev(`(() => { window.__hook.why = ${J(why)}; return true; })()`);
    await p.ev(LET_GO);
    await soon(why ? `SAVING === 0 && ${FIELD}.value !== ''` : NAMED, why ? 'the words back' : 'the Send taken');
    await p.ev(FRAMES);
  };

  for (const [at, width, height, mobile] of [['a phone', 390, 844, true], ['a desktop', 1280, 800, false]]) {
    await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    // one page for both sizes, loaded at the first
    if (await p.ev("location.protocol === 'about:'")) await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/#overview?th=threads` });
    await soon(`document.readyState === 'complete' && innerWidth === ${width} && typeof DATA !== 'undefined' && !!DATA && !!document.querySelector('#threads [data-tl-new]')`, `the page at ${at}`);

    for (const [on, open] of [['an existing thread', existing], ['a new thread', fresh]]) {
      await t.test(`field height, ${at}, ${on}: Send leaves the field one line high`, async () => {
        await open();
        const typed = await type(FOUR);
        assert.ok(typed.h > 80 && !typed.scrolls, `four lines typed: ${J(typed)}`);
        await p.ev(HOLD);
        await press();
        oneLine(await size(), 'on its way');
        await letGo();
        oneLine(await size(), 'taken');
      });

      await t.test(`field height, ${at}, ${on}: a refused Send puts the words back, the field as tall as they need`, async () => {
        await open();
        const typed = await type(FOUR);
        await p.ev(HOLD);
        await press();
        oneLine(await size(), 'on its way');
        await letGo('refused for the test');
        assert.deepEqual(await size(), typed, 'the same words, as tall as when they were typed');
      });

      await t.test(`field height, ${at}, ${on}: a refused Send of 14 lines puts them back in 160 px, scrolling inside`, async () => {
        await open();
        await type(LONG);
        await p.ev(HOLD);
        await press();
        oneLine(await size(), 'on its way');
        await letGo('refused for the test');
        assert.deepEqual(await size(), { h: 160, scrolls: true, words: LONG }, 'all fourteen lines, 160 px high');
      });
    }

    await t.test(`field height, ${at}: a Send refused while Resolve hides the field: as tall as its words once it shows`, async () => {
      await existing();
      const typed = await type(FOUR);
      await p.ev(HOLD);
      await press();
      await p.click('#tl-c-acts [data-tl-resolve]');
      await soon(`!${FIELD}.scrollHeight`, 'the field hidden');
      await letGo('refused for the test');
      await p.click('#tl-c-ready [data-tl-resolve-cancel]');
      await soon(`!!${FIELD}.scrollHeight`, 'the field shown again');
      await p.ev(FRAMES);
      assert.deepEqual(await size(), typed, 'shown again, as tall as when they were typed');
    });
  }
});

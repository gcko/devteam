// kit-2180: on a narrow phone the panel's filter bar (All | Questions | Threads | Resolved, inboxFilterHtml) keeps
// each word and its numbers on one line, the four buttons filling the bar, none clipped. Headless Chrome against a
// real dashboard on a project of its own, two-digit counts in every button, at 390 and 320 px wide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { threadsFixture, dashboardOnFreePort } from './lib/kit.mjs';
import { canDrive, cleanup, openChrome } from './lib/chrome.mjs';
import { cliRead } from './lib/cli-source.mjs';

const J = JSON.stringify;
const N = 12;
const WIDTHS = [390, 320];

// N open questions (one asked by the kit, its line copied for the rest), N open threads, N resolved
function seed() {
  const F = threadsFixture('filter-bar-narrow');
  const id = F.sup(['ask', '--reasons', 'missing-info', '--question', 'Which way?', '--choices', '[{"label":"Left"},{"label":"Right"}]', '--goal', F.goal, '--stake', '1', '--urgency', '1']).split('\n')[0].trim();
  const lines = fs.readdirSync(F.logDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(F.logDir, f), 'utf8').split('\n').filter(Boolean)).map((l) => JSON.parse(l));
  const { id: _id, at: _at, by, ...asked } = lines.find((l) => l.id === id);
  for (let i = 1; i < N; i++) F.hand(by, { ...asked, question: `Which way at fork ${i}?` }, 60000 + i * 1000);
  for (let i = 0; i < 2 * N; i++) {
    const t = F.hand('owner', { type: 'thread', title: `Thread ${i}` }, 7200000 + i * 1000);
    F.hand('owner', { type: 'turn', thread: t, text: 'Is it done?' }, 3600000 + i * 1000);
    if (i >= N) F.hand('owner', { type: 'thread', op: 'set', id: t, status: 'resolved', outcome: null }, 1800000 + i * 1000);
  }
  return F;
}

// What the bar looks like: each button's box, its drawn text's boxes (a Range's, so a wrapped word is seen), and what scrolls
const BAR = `(() => {
  const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  const seg = document.querySelector('#th-pane .th-filter .seg'), body = document.getElementById('th-body');
  return {
    seg: { ...box(seg.getBoundingClientRect()), border: seg.clientLeft, over: seg.scrollWidth - seg.clientWidth },
    body: { ...box(body.getBoundingClientRect()), pad: parseFloat(getComputedStyle(body).paddingLeft), over: body.scrollWidth - body.clientWidth },
    page: document.documentElement.scrollWidth - innerWidth,
    buttons: [...seg.querySelectorAll('button[data-thf]')].map((b) => {
      const texts = [], walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        if (!walk.currentNode.data.trim()) continue;
        const r = document.createRange();
        r.selectNodeContents(walk.currentNode);
        texts.push(...[...r.getClientRects()].filter((x) => x.width > 0).map(box));
      }
      return { words: b.textContent.replace(/\\s+/g, ' ').trim(), ...box(b.getBoundingClientRect()), texts };
    }),
  };
})()`;

// each button's words on one line: the middles of its text's boxes agree
const oneLine = (buttons, at) => {
  for (const b of buttons) {
    const mid = b.texts.map((r) => (r.top + r.bottom) / 2);
    assert.ok(Math.max(...mid) - Math.min(...mid) < 4, `${at}: "${b.words}" is on one line (its text's middles: ${mid.map(Math.round).join(', ')})`);
  }
};

test('filter bar on a phone: each label and its numbers on one line, the four buttons filling the bar, none clipped', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 180000 }, async (t) => {
  const later = cleanup(t);
  const F = seed();
  later(() => F.done());
  const { dash, port } = await dashboardOnFreePort(F.old, F.env({}));
  later(() => dash.stop());
  const chrome = await openChrome();
  later(() => chrome.close());
  const p = await chrome.newPage();
  later(() => p.close());
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  const soon = async (expr, what) => {
    const end = Date.now() + 30000;
    for (;;) {
      if (await p.ev(expr).catch(() => false)) return;
      if (Date.now() > end) assert.fail(`timed out: ${what}; the bar reads ${J(await p.ev(`document.querySelector('#th-pane .th-filter')?.textContent ?? null`).catch((e) => e.message))}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const size = (width) => p.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true });
  await size(WIDTHS[0]);
  await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/#overview?th=inbox` });
  const want = [`All ${N} · ${N}`, `Questions ${N}`, `Threads ${N}`, `Resolved ${N}`];
  const said = `[...document.querySelectorAll('#th-pane .th-filter .seg button')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim())`;
  await soon(`JSON.stringify(${said}) === ${J(J(want))}`, `the bar reads ${want.join(' | ')}`);
  for (const width of WIDTHS) {
    await size(width);
    await soon(`innerWidth === ${width} && getComputedStyle(document.getElementById('threads')).transform === 'none' && document.fonts.status === 'loaded' && !document.getAnimations().some((a) => a.playState === 'running')`, `the panel at rest at ${width} px`);
    const { seg, body, page, buttons } = await p.ev(BAR);
    const near = (a, b) => Math.abs(a - b) <= 1;
    assert.deepEqual(buttons.map((b) => b.words), want, `${width}: two-digit counts in every button`);
    oneLine(buttons, width);
    for (const b of buttons) {
      const [left, right] = [Math.min(...b.texts.map((r) => r.left)), Math.max(...b.texts.map((r) => r.right))];
      assert.ok(left >= b.left + 2 && right <= b.right - 2, `${width}: "${b.words}" fits its button (text ${left.toFixed(1)} to ${right.toFixed(1)}, button ${b.left.toFixed(1)} to ${b.right.toFixed(1)})`);
    }
    assert.ok(near(seg.left, body.left + body.pad) && near(seg.right, body.right - body.pad), `${width}: the bar is the panel's width (${J(seg)} in ${J(body)})`);
    assert.ok(near(buttons[0].left, seg.left + seg.border) && near(buttons.at(-1).right, seg.right - seg.border), `${width}: the buttons fill the bar (${buttons[0].left.toFixed(1)} to ${buttons.at(-1).right.toFixed(1)}, the bar ${seg.left} to ${seg.right})`);
    buttons.slice(1).forEach((b, i) => assert.ok(near(b.left, buttons[i].right), `${width}: "${b.words}" starts where "${buttons[i].words}" ends`));
    assert.deepEqual({ bar: seg.over, panel: body.over, page }, { bar: 0, panel: 0, page: 0 }, `${width}: nothing is cut off and nothing scrolls sideways`);
  }
  // more digits than the narrowest bar has room for: a label still never wraps (drawn and read in one go, so no redraw comes between)
  const long = await p.ev(`(() => { for (const n of document.querySelectorAll('#th-pane .th-filter .n')) n.textContent = '1234'; return ${BAR}; })()`);
  assert.deepEqual(long.buttons.map((b) => b.words), ['All 1234 · 1234', 'Questions 1234', 'Threads 1234', 'Resolved 1234'], 'four-digit counts in every button');
  oneLine(long.buttons, `${WIDTHS.at(-1)}, four digits`);
});

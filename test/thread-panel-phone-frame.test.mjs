// kit-2178: a thread open in the side panel is a fixed header (Back, and Resolve or Reopen across from it), the chat,
// the one thing that scrolls, and the bar under it. The owner's phone showed turns in a gap under the bar, Back
// scrolled away with the chat, and Resolve alone in a row of the bar (turn u-20261228-045218201-owner).
// Real headless Chrome over a real dashboard. Run: node --test --test-concurrency=1 test/thread-panel-phone-frame.test.mjs
// (Node 22 or later: on 18 the Chrome tests skip)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDrive } from './lib/chrome.mjs';
import { FRAMES, soonIn } from './lib/dashboard-page.mjs';
import { fixture, open, BAR, J, MIN, SIDE } from './lib/kit-1209-thread-bar.mjs';

const TURNS = 40;
// a thread as the log has it, each a second older than the one before (an id is a time and a hand: two written in one
// millisecond would be one thread), its turns by the owner and the supervisor in turn, the last by the one named
let made = 0;
const long = (F, title, last = 'supervisor') => {
  const older = ++made * 1000;
  const id = F.hand('owner', { type: 'thread', title }, (TURNS + 1) * MIN + older);
  for (let i = 1; i <= TURNS; i++) F.hand(i === TURNS ? last : i % 2 ? 'owner' : 'supervisor', { type: 'turn', thread: id, text: `Turn ${i}: a line of words long enough to take more than one row of a phone's chat.` }, (TURNS + 1 - i) * MIN + older);
  return id;
};
// the panel's scroller for the open thread: the nearest ancestor of a turn that scrolls
const SCROLLER = `(() => { for (let x = document.querySelector('#tl-c-turns .tl-turn'); x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 1) return x; return null; })()`;
// at each scroll position: the scroller's foot against the bar's top, and every turn drawn under the bar's foot. What
// is drawn of a turn is its box cut by each ancestor that clips
const WALK = `(async () => {
  const s = ${SCROLLER}, bar = document.getElementById('tl-c-bar'), out = { steps: 0, gaps: [], under: [] };
  if (!s) return { none: true };
  const max = s.scrollHeight - s.clientHeight, n = Math.ceil(max / 97);
  for (let i = 0; i <= n; i++) {
    s.scrollTop = Math.min(max, i * 97);
    await new Promise((r) => requestAnimationFrame(r));
    out.steps++;
    const b = bar.getBoundingClientRect(), foot = s.getBoundingClientRect().bottom;
    if (Math.abs(foot - b.top) > 1) out.gaps.push(Math.round(foot - b.top));
    for (const t of document.querySelectorAll('#tl-c-turns .tl-turn')) {
      let { top, bottom } = t.getBoundingClientRect();
      for (let x = t.parentElement; x && x !== document.body; x = x.parentElement) if (getComputedStyle(x).overflowY !== 'visible') { const r = x.getBoundingClientRect(); top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom); }
      if (bottom - Math.max(top, b.bottom) > 0.5) { out.under.push(Math.round(bottom - b.bottom)); break; }
    }
  }
  return out;
})()`;
const END = `(() => { const s = ${SCROLLER}; if (s) s.scrollTop = s.scrollHeight; return !!s; })()`;
// a control: its box, and whether a press at its middle lands on it, inside the window
const AT = (sel) => `(() => {
  const e = [...document.querySelectorAll(${J(sel)})].find((x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
  if (!e) return null;
  const r = e.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, hit = document.elementFromPoint(x, y);
  return { l: r.left, r: r.right, t: r.top, b: r.bottom, mid: y, hit: !!hit && (hit === e || e.contains(hit)), inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };
})()`;
const BACK = '#threads [data-tl-back]';
// what scrolls sideways: the page, the panel, or anything in it
const SIDEWAYS = `[document.documentElement, ...document.querySelectorAll('#threads, #threads *')].filter((e) => e.getClientRects().length && !e.closest('textarea, .tabbar') && (e === document.documentElement || /auto|scroll/.test(getComputedStyle(e).overflowX)) && e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName.toLowerCase() + '#' + e.id + ' ' + e.scrollWidth + '>' + e.clientWidth)`;

test('a thread in the panel on a phone: a fixed header and bar, the chat scrolling between them', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 280000 }, async (t) => {
  const { F } = fixture([]);
  const N = long(F, 'A long thread, with a title that is itself too long for the one row it has'), W = long(F, 'Another long thread'), E = long(F, 'A thread to follow'), L = long(F, 'Settled at length'), M = long(F, 'Settled at length too'), O = long(F, 'The last word is mine, in a title too long for its one row', 'owner');
  for (const id of [L, M]) F.owner(['thread', 'resolve', id, '--outcome', 'All of it was settled over a long talk. The first half went in last week, the second goes in tomorrow. Nothing here is left for anyone to do.']);
  F.sup(['ask', '--reasons', 'missing-info', '--question', 'Which way?', '--context', Array.from({ length: 40 }, (_, i) => `Context line ${i + 1} of 40.`).join('\n'), '--choices', '[{"label":"Left"},{"label":"Right"}]', '--goal', F.goal, '--stake', '3', '--urgency', '3']);
  const P = await open(t, F, { width: 390, height: 844 });
  const { p, soon, go } = P;
  // what was just written to the log: on a slow machine the server holds a data read 20 s, then gives its last build
  const landed = soonIn(p, 90000);
  const size = async (width, height) => { await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await p.ev(FRAMES); };

  await t.test('opened, it shows its newest turn', async () => {
    await go(N);
    await soon(`(() => { const s = ${SCROLLER}; return !!s && s.scrollTop > 0 && s.scrollHeight - s.scrollTop - s.clientHeight <= 1; })()`, 'the chat at its end');
  });

  await t.test('no turn is drawn under the bar at any scroll position, and the bar starts where the scroller ends', async () => {
    const w = await p.ev(WALK);
    assert.ok(w.steps > 10, `the chat scrolls (${J(w)})`);
    assert.deepEqual(w.under, [], 'turns drawn below the bar, px');
    assert.deepEqual(w.gaps, [], "the scroller's foot past the bar's top, px");
  });

  await t.test('scrolled to the end, Back is in the window and can be pressed', async () => {
    assert.equal(await p.ev(END), true);
    await p.ev(FRAMES);
    const b = await p.ev(AT(BACK));
    assert.ok(b?.inside && b.hit, `Back (${J(b)})`);
  });

  await t.test("Resolve is on Back's row, not in a row of the bar, and works", async () => {
    const [b, r, title] = [await p.ev(AT(BACK)), await p.ev(AT('#threads [data-tl-resolve]')), await p.ev(AT('#th-pane .th-bt'))];
    assert.ok(r?.inside && r.hit, `Resolve (${J(r)})`);
    assert.ok(Math.abs(r.mid - b.mid) <= 2, `on Back's row (Back ${J(b)}, Resolve ${J(r)})`);
    assert.ok(title.r <= r.l, `the title ends before it (${J(title)}, ${J(r)})`);
    assert.deepEqual(await p.ev(`[document.getElementById('tl-c-state').textContent, document.querySelector('#tl-c-bar > .tl-bar-h').getBoundingClientRect().height]`), ['', 0], "the bar's head, with no words to say, takes no height");
    await p.click('#threads [data-tl-resolve]');
    await soon(`${SIDE} === 'resolve'`, 'the resolve side');
    assert.equal(await p.ev(AT('#threads [data-tl-resolve]')), null, 'Resolve gives way to the resolve side');
    await p.click('#tl-c-ready [data-tl-resolve-go]');
    await soon(`TL.threads.find((x) => x.id === ${J(N)})?.status === 'resolved' && !!${AT('#threads [data-tl-reopen]')}`, 'resolved, with Reopen');
    const o = await p.ev(AT('#threads [data-tl-reopen]')), b2 = await p.ev(AT(BACK));
    assert.ok(o.inside && o.hit && Math.abs(o.mid - b2.mid) <= 2, `Reopen on Back's row (${J(o)}, ${J(b2)})`);
    await p.click('#threads [data-tl-reopen]');
    await soon(`TL.threads.find((x) => x.id === ${J(N)})?.status === 'open' && !!${AT('#threads [data-tl-resolve]')}`, 'open again, with Resolve');
  });

  await t.test("on the resolve side Resolve is gone while the bar has words to say, and Copy link can be pressed", async () => {
    await go(O);
    await soon(`document.getElementById('tl-c-state').textContent !== ''`, 'the state line: the last turn is the owner\'s');
    assert.ok((await p.ev(AT('#threads [data-tl-resolve]')))?.hit, 'Resolve');
    await p.click('#threads [data-tl-resolve]');
    await soon(`${SIDE} === 'resolve'`, 'the resolve side');
    assert.equal(await p.ev(AT('#threads [data-tl-resolve]')), null, 'Resolve gives way');
    assert.ok((await p.ev(AT('#th-pane .th-back [data-copy-link]')))?.hit, 'Copy link');
  });

  await t.test('at its end, the chat follows: a long outcome in the bar, the bar growing, a reply landing, a question landing', async () => {
    const ended = `(() => { const s = ${SCROLLER}; return !!s && s.scrollHeight - s.scrollTop - s.clientHeight <= 1; })()`;
    await go(E);
    await soon(ended, 'the chat at its end');
    // the outcome's words take rows in the bar just after the chat was put at its end; the second bar is the first's height
    for (const [id, name] of [[L, 'from an open thread'], [M, 'from another resolved thread'], [L, 'and back']]) {
      await p.ev(`void (location.hash = '#overview?th=threads&t=${id}')`);
      await soon(`document.getElementById('tl-card').dataset.key === ${J(id)} && document.getElementById('tl-c-state').getBoundingClientRect().height > 30 && !!${SCROLLER}`, 'the resolved thread, its outcome on more than one row');
      await p.ev(FRAMES);
      assert.equal(await p.ev(ended), true, `the resolved thread shows its newest turn, ${name}`);
    }
    for (const [w, h] of [[844, 500], [320, 500], [390, 844]]) {
      await size(w, h);
      assert.equal(await p.ev(ended), true, `the window at ${w}x${h}, the chat still at its end`);
    }
    await go(E);
    await soon(ended, 'the chat at its end again');
    const tall = await p.ev(`${SCROLLER}.clientHeight`);
    await P.type('#tl-c-text', 'one\ntwo\nthree\nfour\nfive\nsix');
    await soon(`${SCROLLER}.clientHeight < ${tall} - 24 && ${ended}`, 'the box grown, the chat still at its end');
    F.handAfter('supervisor', { type: 'turn', thread: E, text: 'A reply while you type.' });
    await landed(`/A reply while you type/.test(document.getElementById('tl-c-turns').textContent) && ${ended}`, 'the reply shown');
    await p.ev(`document.activeElement?.blur()`);
    F.sup(['thread', 'ask', E, '--reasons', 'missing-info', '--question', 'Which one now?', '--choices', '[{"label":"Left"},{"label":"Right"}]', '--goal', F.goal, '--stake', '1', '--urgency', '1', '--off-subject', 'the thread settles it']);
    await landed(`document.getElementById('tl-c-bar').classList.contains('asks') && ${ended}`, 'the question in the bar, the chat at its end');
  });

  await t.test('reading back, a reply landing leaves the chat where it is', async () => {
    await go(W);
    await p.ev(`${SCROLLER}.scrollTop = 200; void 0`);
    F.handAfter('supervisor', { type: 'turn', thread: W, text: 'A reply while you read back.' });
    await landed(`/A reply while you read back/.test(document.getElementById('tl-c-turns').textContent)`, 'the reply drawn');
    const [at, ...knew] = await p.ev(`[${SCROLLER}.scrollTop, TL.follow, TL.followAt, TL.followBox]`);
    assert.equal(at, 200, `the chat at ${at}, not 200 (follow, followAt, followBox: ${J(knew)})`);
    // back at its end, then the same with no frame between the scroll and the draw: the scroll's own event comes with the next
    await p.ev(END);
    await p.ev(FRAMES);
    assert.equal(await p.ev('TL.follow'), true, 'following again at its end');
    assert.equal(await p.ev(`(() => { const s = ${SCROLLER}, x = TL.threads.find((e) => e.id === ${J(W)}); s.scrollTop = 200; x.turns.push({ ...x.turns.at(-1), id: 'u-same-frame', text: 'A reply in the same frame.' }); tlDraw(); const at = /in the same frame/.test(s.textContent) && s.scrollTop; x.turns.pop(); tlDraw(); return at; })()`), 200, 'drawn in the same frame');
  });

  await t.test('320 and 1200 px: the same frame, nothing sideways', async () => {
    for (const [w, h] of [[320, 568], [1200, 800]]) {
      await size(w, h);
      await go(w === 320 ? N : W);
      const at = await p.ev(WALK);
      assert.ok(at.steps > 10 && !at.under.length && !at.gaps.length, `${w}px: ${J(at)}`);
      const [b, r] = [await p.ev(AT(BACK)), await p.ev(AT('#threads [data-tl-resolve]'))];
      assert.ok(b.inside && b.hit && r.inside && r.hit && Math.abs(b.mid - r.mid) <= 2, `${w}px: Back ${J(b)}, Resolve ${J(r)}`);
      assert.deepEqual(await p.ev(SIDEWAYS), [], `${w}px`);
    }
  });

  await t.test("a question's view keeps its bar at the panel's foot, nothing drawn under it", async () => {
    const q = await p.ev('DATA.questions[0].id');
    for (const [w, h] of [[320, 568], [360, 780], [390, 844], [1200, 800]]) {
      await size(w, h);
      await p.ev(`void (location.hash = ${J(`#overview?th=inbox&i=${q}`)})`);
      await soon(`!!${AT('.qv-open > .qv-bar')}`, "the question's view");
      await p.ev(FRAMES);
      if (w >= 390) assert.equal(await p.ev(`document.querySelector('.qv-open > .qv-ctx > .card-head').offsetHeight`), await p.ev(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--head-h'))`), `${w}px: its card's head is one row`);
      for (const top of [0, 1e6]) {
        await p.ev(`document.getElementById('th-body').scrollTop = ${top}; void 0`);
        await p.ev(FRAMES);
        const [bar, body, room] = [await p.ev(AT('.qv-open > .qv-bar')), await p.ev(AT('#th-body')), await p.ev(`document.getElementById('th-body').scrollHeight - document.getElementById('th-body').clientHeight`)];
        assert.ok(room > 100, `${w}px: the context scrolls (${room})`);
        assert.deepEqual(await p.ev(SIDEWAYS), [], `${w}px`);
        assert.ok(Math.abs(bar.b - body.b) <= 2, `${w}px, scrolled ${top}: the bar's foot ${bar.b}, the panel's ${body.b}`);
      }
    }
  });

  await t.test('scrolled back, a press on Send shows the sent turn, and so does a second press after a refusal', async () => {
    const back = async () => { await p.ev(FRAMES); await p.ev(`${SCROLLER}.scrollTop = 200; void 0`); await p.ev(FRAMES); assert.deepEqual(await p.ev(`[${SCROLLER}.scrollTop, TL.follow]`), [200, false], 'scrolled back'); };
    const shown = (words) => `(() => { const s = ${SCROLLER}, u = [...document.querySelectorAll('#tl-c-turns .tl-turn.owner')].at(-1); return !!u && u.textContent.includes(${J(words)}) && s.scrollHeight - s.scrollTop - s.clientHeight <= 1; })()`;
    const SEND = `${BAR} [data-tl-send]`;
    await size(390, 844);
    await go(W);
    await P.type('#tl-c-text', 'Sent from further back.');
    await back();
    await p.click(SEND);
    await soon(shown('Sent from further back.'), 'the sent turn, at the end');
    await soon(`!TL.pend.length`, 'the send taken');
    // the server refuses the next one once: its words come back to the box; sent again, it is held on its way
    await p.ev(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (!window.__refused && o?.method === 'POST' && String(o.body).includes('Said twice.')) { window.__refused = true; return new Response(JSON.stringify({ error: 'refused by the test' }), { status: 400, headers: { 'content-type': 'application/json' } }); } if (o?.method === 'POST' && String(o.body).includes('Said twice.')) await new Promise((r) => { window.__letGo = r; }); return f(u, o); }; })()`);
    await P.type('#tl-c-text', 'Said twice.');
    await p.click(SEND);
    await soon(`window.__refused === true && !TL.pend.length && document.getElementById('tl-c-text').value === 'Said twice.'`, 'refused, the words back in the box');
    await back();
    await p.click(SEND);
    await soon(shown('Said twice.'), 'the turn sent again, at the end');
    // once: while it is on its way, a redraw leaves a reader who went back alone, and so does a later Send that is gone again
    // (the chat is drawn only when something in it changed: no signature kept makes it draw)
    const redrawn = `(() => { const was = ${SCROLLER}.firstElementChild; TL.sig = null; tlDraw(); return [TL.pend.length, was.isConnected, ${SCROLLER}.scrollTop]; })()`;
    await back();
    assert.deepEqual(await p.ev(redrawn), [1, false, 200], 'a redraw with the Send on its way');
    await p.ev(`(() => { const a = TL.pend[0]; TL.pend.push({ ...a, shown: false, turn: { ...a.turn, text: 'A later one.' } }); TL.sig = null; tlDraw(); TL.pend.pop(); })()`);
    await back();
    assert.deepEqual(await p.ev(redrawn), [1, false, 200], 'a redraw with the older Send last again');
    await p.ev('window.__letGo(); void 0');
    await soon(`!TL.pend.length`, 'the send taken');
  });
});

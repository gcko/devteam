// Threads leftovers (kit-1528): a floating card placed once as the panel closes or opens, and a Send's mark that speaks for its own turn alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { threadsFixture } from './lib/kit.mjs';
import { canDrive } from './lib/chrome.mjs';
import { FRAMES, goalArgs, idOf, open, IS_OPEN, AT_REST, CARD, FLOATING } from './lib/dashboard-threads-sidebar-fixture.mjs';

const STILL = "(document.getElementById('threads').getAnimations().length === 0 && document.querySelector('.main').getAnimations().length === 0)";

test('L1 a floating card is placed once as the panel closes, and as it opens', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 240000 }, async (t) => {
  const F = threadsFixture('threads-leftovers-slide');
  F.sup(goalArgs('Self-serve billing', 2, F.goal));
  const G = idOf(F.owner(['thread', 'new', 'About this goal', '--subject', JSON.stringify({ kind: 'item', ref: `goal:${F.goal}` })]));
  F.sup(['thread', 'reply', G, 'On it.']);
  const { p, soon } = await open(t, F, `#goals?th=open&t=${G}`);
  await soon(`${AT_REST} && ${STILL} && ${FLOATING(G)}`, 'the panel open and at rest, the card floating beside its goal');
  // the page's own listeners on the slide's end came first, so once this one has run they have placed the card again
  await p.ev(`window.__ended = 0; for (const e of [document.getElementById('threads'), document.querySelector('.main')]) e.addEventListener('transitionend', (x) => { if (x.target === e && /^(transform|margin-right)$/.test(x.propertyName)) window.__ended++; }); void 0`);
  // the page's own slide, made long and even, so each place is read well before its end can place the card again
  await p.ev("document.documentElement.style.setProperty('--dur', '60s'); document.documentElement.style.setProperty('--ease', 'linear'); void 0");
  const PLACE = `[${CARD}.style.left, document.querySelector('.main').getAnimations().length > 0]`;
  for (const [what, act, there] of [
    ['closing', () => p.click('#th-close'), `!${IS_OPEN}`],
    ['opening', () => p.ev(`location.hash = '#goals?th=open&t=${G}'; void 0`), IS_OPEN],
  ]) {
    const before = await p.ev(`window.__ended = 0; ${CARD}.style.left`);
    await act();
    await soon(`${there} && document.querySelector('.main').getAnimations().length > 0`, `${what}: the page sliding`);
    const [first, sliding] = await p.ev(PLACE);
    // placed again mid-slide, as a scroll of the panel's body does (tlReplaceSoon, on the next frame), and read in that
    // same frame, before a poll can draw the card again
    const [again, still] = await p.ev(`new Promise((r) => { document.getElementById('th-body').dispatchEvent(new Event('scroll')); requestAnimationFrame(() => r(${PLACE})); })`);
    assert.ok(sliding && still, `${what}: both places read while the page slides`);
    // then ended at once, as a slide ends: its transitionend places the card for good
    await p.ev("for (const e of [document.getElementById('threads'), document.querySelector('.main')]) for (const a of e.getAnimations()) a.finish(); void 0");
    await soon(`${there} && ${STILL} && window.__ended >= 2`, `${what}: the slide over, the card placed again`);
    await p.ev(FRAMES);
    const last = await p.ev(`${CARD}.style.left`);
    assert.notEqual(last, before, `${what} moves the card at this width (else this shows nothing)`);
    assert.equal(first, last, `${what}: the card is placed at the start of the slide where it stays at its end`);
    assert.equal(again, last, `${what}: placed again mid-slide, it stands there still`);
  }
});

test('L2 a Send\'s mark speaks for its own turn alone', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 240000 }, async (t) => {
  const F = threadsFixture('threads-leftovers-mark');
  const A = idOf(F.owner(['thread', 'new', 'Where do we start?']));
  F.sup(['thread', 'reply', A, 'Here, I think.']);
  const { p, soon } = await open(t, F, `#overview?th=open&t=${A}`);
  await soon(`${AT_REST} && !${CARD}.hidden && ${CARD}.dataset.key === '${A}'`, 'the thread in the panel');
  // every owner turn read as routed to the responder and typed there; this page's own Send answered as one its pane didn't take
  await p.ev(`(() => {
    const rf = window.fetch;
    window.fetch = async (u, o) => {
      const r = await rf(u, o);
      const say = String(u) === '/api/thread-say', read = String(u).startsWith('/api/threads');
      if (!r.ok || (!say && !read)) return r;
      const j = await r.json();
      if (say && typeof j.out === 'string') { j.out = j.out.split('\\n')[0] + '\\nnot delivered to the responder: no pane; it stays owed'; window.__said = true; }
      for (const x of (read && j.threads) || []) for (const w of x.turns) if (w.by === 'owner') { w.routed_to = 'responder'; w.delivered = 'typed'; }
      return new Response(JSON.stringify(j), { status: r.status, headers: { 'content-type': 'application/json' } });
    };
  })(); void 0`);
  await p.ev(`(() => { const c = document.getElementById('tl-c-text'); c.value = 'from this page'; c.dispatchEvent(new Event('input', { bubbles: true })); tlSend(); })(); void 0`);
  const line = "document.getElementById('tl-c-state').textContent";
  await soon(`window.__said && TL.threads.find((x) => x.id === '${A}').turns.at(-1).text === 'from this page' && !!TL.threads.find((x) => x.id === '${A}').turns.at(-1).id`, 'the turn landed');
  await soon(`/^The responder hasn't taken it yet/.test(${line})`, "its own turn: the responder hasn't taken it");
  // the same thread, a later turn sent elsewhere (another tab, the phone): this page's Send says nothing of it
  F.owner(['thread', 'say', A, 'from elsewhere']);
  await p.ev('tlRefresh()');
  await soon(`TL.threads.find((x) => x.id === '${A}').turns.at(-1).text === 'from elsewhere' && document.getElementById('tl-c-turns').textContent.includes('from elsewhere')`, 'the later turn shown');
  assert.equal(await p.ev(line), 'Sent to the responder.', "the later turn's own words, not the earlier Send's mark");
});

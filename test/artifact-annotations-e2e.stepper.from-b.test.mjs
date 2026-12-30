// kit-146: the artifact-annotations design's §End to end, run against the real kit in headless Chrome.
// One top-level test, a subtest per step, each reading what the last left (a failed step fails the rest).
// kit-1209: split from test/artifact-annotations-e2e.test.mjs (7 (e), 7 (f))
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { canDrive } from './lib/chrome.mjs';
import { J, FRAMES } from './fixtures/artifact-viewer/harness.mjs';
import { storyWorld, nudges, replayNotes, replayHandoff, replayMarks, replayPanel, WIN, stepAt } from './lib/kit-1209-artifact-annotations-e2e.mjs';
import { oneWorld } from './lib/kit-1206-world.mjs';

const WORLD = oneWorld(async (t) => { const w1 = await storyWorld(t); Object.assign(w1, await replayNotes(t, w1)); Object.assign(w1, await replayHandoff(t, w1)); Object.assign(w1, await replayMarks(t, w1)); Object.assign(w1, await replayPanel(t, w1)); return { ...w1 }; }, canDrive ? false : 'needs Chrome and a Node with WebSocket');

test('artifact annotations, end to end: 7 (e), 7 (f)', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 900000 }, async (t) => {
  const { visit, ran, step, openDraft, TOCHECK, stepBy, landsOn, showMeOnRow, openDraftWithPanel, stack } = await WORLD(t);
  // listed: the draft opened only once the page's own listing has it as it is now. Opened from an older listing it reloads
  // by itself, whenever the answers come, and that puts a fresh frame on the stage (60 s: a data build on a loaded machine)
  const backFromN4 = async (what, { listed = false } = {}) => {
    const V = await visit('#library', WIN);
    if (listed) assert.ok(await V.settle(`fetch('/api/artifact-fp?slug=pricing&at=plan-pricing').then((r) => r.json()).then((j) => DATA.library.artifacts.some((a) => a.slug === 'pricing' && a.at === 'plan-pricing' && a.fp === j.fp))`, 60000), `${what}: the page's listing has the draft as it is now`);
    await openDraft(V);
    for (const key of TOCHECK) await stepBy(V, 'av-next', key, `${what} stepping to ${key}`);
    await V.soon(`TS.path === 'b.html'`, `${what}: N4's card is open on b.html`);
    await stepBy(V, 'av-prev', 'N2', what);
    return V;
  };
  await step('step 7 (e): from N4\'s card on b.html, ‹ lands on a.html#tab2 with N2\'s pin and card', async () => {
    const V = await backFromN4('C6e (i) (e)');
    await landsOn(V, 'N2', 'a.html', '#tab2', 'C6e (i) (e)');
  }, { timeout: 180000 });

  // kit-2078: Chrome can leave a page it loaded on the stage without layout until its window is resized (kit-1247). Its
  // elements are 0x0, so N2's has no pin, and only N3's, a bare point, shows. a.html is kept that way here until
  // a resize of a window that had a width: a frame loaded at width 0 gets its size by one of its own
  const aHtml = `${stack.WT}/docs/devteam/project/artifacts/pricing/a.html`;
  await step('step 7 (e), a.html left undrawn: ‹ lands on a.html#tab2 with N2\'s pin and card once the window is nudged', async () => {
    const drawn = readFileSync(aHtml, 'utf8'), what = 'C6e (i) (e), undrawn';
    const undrawn = drawn.replace('</head>', `<style id="undrawn">html { display: none; }</style><script>let w = innerWidth; addEventListener('resize', () => { if (w && innerWidth !== w) document.getElementById('undrawn')?.remove(); w = innerWidth; });</script></head>`);
    assert.ok(undrawn !== drawn, "the undrawn edit left a.html as it was: it has no '</head>' to replace");
    writeFileSync(aHtml, undrawn);
    try {
      const V = await backFromN4(what), before = nudges;
      await landsOn(V, 'N2', 'a.html', '#tab2', what, { forced: true });
      assert.equal(nudges - before, 1, `${what}: landsOn nudged the undrawn page once`);
      assert.equal(await V.p.ev('innerWidth + "x" + innerHeight'), `${WIN.width}x${WIN.height}`, `${what}: the window is back to its size after the nudge`);
    } finally { writeFileSync(aHtml, drawn); }
  }, { timeout: 180000 });

  // kit-2311: a nudge that doesn't draw the page fails landsOn, and the failure says what was on the stage. First a page
  // no resize draws, in the frame landed on; then the draft changes after the landing, so a fresh frame is on the stage,
  // to a page whose animation frames never come
  await step('step 7 (e), a.html left undrawn through the nudge: the failure says the frame, its size and its animation frames', async () => {
    const drawn = readFileSync(aHtml, 'utf8'), what = 'C6e (i) (e), undrawn for good';
    const stuck = drawn.replace('</head>', '<style>html { display: none; }</style></head>');
    const still = stuck.replace('</head>', '<script>window.requestAnimationFrame = () => 0;</script></head>');
    assert.ok(stuck !== drawn && still !== stuck, "an undrawn edit left a.html as it was: it has no '</head>' to replace");
    const failure = (V) => landsOn(V, 'N2', 'a.html', '#tab2', what, { forced: true }).then(() => 'it landed', (e) => e.message);
    writeFileSync(aHtml, stuck);
    try {
      const V = await backFromN4(what, { listed: true });
      const size = await V.p.ev('tsFrame().clientWidth + "x" + tsFrame().clientHeight');
      assert.match(await failure(V), new RegExp(`; after the nudge: the frame was kept since the landing, loads in it \\d+, inner size ${size}, root 0x0, requestAnimationFrame fired in \\d+ ms, page \\d+ ms old, visible\\)$`), `${what}: the frame kept`);
      // the draft changes at landsOn's first wait, just after it has noted its frame, and the changed page has spoken before that wait's time runs
      const W = { ...V, settle: async (...wait) => {
        W.settle = V.settle;
        writeFileSync(aHtml, still);
        await V.soon('tsFrame() !== window.__landed && window.__own.some((m) => !!m.rects && window.__ownFrom.get(m) === tsFrame())', `${what}: the changed page on the stage`);
        return V.settle(...wait);
      } };
      assert.match(await failure(W), new RegExp(`; after the nudge: the frame was replaced since the landing, loads in it 1, inner size ${size}, root 0x0, requestAnimationFrame did not fire in 2000 ms, page \\d+ ms old, visible\\)$`), `${what}: the frame replaced`);
    } finally { writeFileSync(aHtml, drawn); }
  }, { timeout: 180000 });

  // a page opened from an older listing reloads once by itself, and would take its frame from under a click in it: Chrome
  // may never answer that click (kit-2013), so it is waited for first
  const draftAsNow = async (V, what) => {
    const fp = await V.p.ev(`fetch('/api/artifact-fp?' + new URLSearchParams({ slug: TS.slug, at: TS.at })).then((r) => r.json()).then((j) => j.fp)`);
    await V.soon(`TS.fp === ${J(fp)} && AV_LOADS.get(tsFrame()) > 0 && TS.ready`, `${what}: the stage has the draft as it is now`);
  };
  await step('step 7 (f): from b.html, Show me on N2\'s Threads row lands on a.html#tab2 with N2\'s pin and card', async () => {
    const V = await openDraftWithPanel();
    await draftAsNow(V, 'C6e (ii) (f)');
    await V.frameClick('to-b', 'pricing/b.html');
    await V.soon(`TS.path === 'b.html' && TL.open === null`, 'C6e (ii) (f): the viewer is up on b.html with no card open');
    await showMeOnRow(V, 'N2');
    await landsOn(V, 'N2', 'a.html', '#tab2', 'C6e (ii) (f)');
  }, { timeout: 180000 });

  // kit-1998: Show me pressed as the draft reloads. The reload asks twice (the draft's fingerprint, then whether the
  // page on the stage is still there), and a step sent while either answer is out was lost: the reload put the page
  // left back over it for good. Each answer is held here until the step is sent, then let go before its page loads
  // (back: the page check's only once the owner has then followed a link back; landed: only once the step has landed).
  // Both must hold: the step lands, and the page it lands on was loaded again, so the change is on it. A link the
  // owner follows wins over both. N2's note is far down its page here: the viewer must be left scrolled to it (landsOn: its pin shows).
  const page = readFileSync(aHtml, 'utf8'), taller = page.replace('</style>', 'body { min-height: 4000px; } #annual-price { top: 2400px !important; } #to-b { position: fixed; }</style>');
  assert.ok(taller !== page, "the tall-page edit left a.html as it was: it has no '</style>' to replace");
  writeFileSync(aHtml, taller);
  const CROSS = [
    ['sent while the reload checks b.html', { held: '/pricing/b.html' }],
    ['sent just before the reload starts', { held: '/api/artifact-fp' }],
    // kit-2013: the change seen only once the step has landed (a page faster than the draft's answer): the reload has no step to wait for
    ['landed just before the reload starts', { held: '/api/artifact-fp', landed: true }],
    ['sent just before the reload starts, then left by a link before its page check answers', { held: '/api/artifact-fp', back: true }],
    ['whose page never came, the owner on b.html by a link since', { held: '/api/artifact-fp', lost: true }],
  ];
  for (const [name, { held, back = false, lost = false, landed = false }] of CROSS) await step(`step 7 (f), as the draft reloads: Show me on N2's row, ${name}, ${back || lost ? 'stays where the link went' : 'lands on a.html#tab2'}`, async () => {
    const V = await openDraftWithPanel(), what = `C6e (ii) (f), ${name}`;
    await draftAsNow(V, what);
    await V.frameClick('to-b', 'pricing/b.html');
    await V.soon(`TS.path === 'b.html' && TS.hash === '' && TS.ready && TL.open === null`, `${what}: the viewer is up on b.html with no card open`);
    await V.p.ev(`(() => {
      const real = window.fetch;
      let sent = avStep.sent, go = null, older = false;
      window.__cross = 'waiting';
      window.fetch = (u, o) => {
        const at = new URL(u, location.href).pathname;
        // once the step is sent, the page check answers at once, so always before the step's page loads; back: only after the link
        if (window.__cross === 'sent' && at.endsWith('.html')) return (async () => { window.__asked = true; while (${back ? '!window.__back' : 'false'}) await new Promise((k) => setTimeout(k, 20)); window.__answered = true; return new Response(''); })();
        // the stage has an older draft from the next poll on: a poll already out would spend the change on a reload of its own
        if (!older && at.endsWith('/api/artifact-fp')) { older = true; TS.fp = 'an older draft'; }
        const r = real(u, o);
        if (!older || window.__cross !== 'waiting' || !at.endsWith(${J(held)})) return r;
        // held only once it has come, body and all: a slow server's answer can't then outlast the step
        window.__cross = 'asked';
        return r.then(async (x) => { const body = await x.text(); await new Promise((ok) => { go = ok; window.__cross = 'held'; }); return new Response(body, { status: x.status }); });
      };
      // the viewer notes where it sends the frame in avStep.sent, just before it sends it
      Object.defineProperty(avStep, 'sent', { configurable: true, get: () => sent, set: (v) => { sent = v; if (v && window.__cross === 'held') { window.__cross = 'sent'; tsFrame().__left = true; ${landed ? 'window.__go = go;' : 'go();'} } } });
    })(); void 0`);
    await V.soon(`window.__cross === 'held'`, `${what}: the reload asked for ${held}`);
    // (lost: what the viewer holds once a step's page didn't come and a link was followed instead. It lasts a minute here,
    // so that only the reload's own limit of 3 s can end the wait)
    if (lost) await V.p.ev(`avStep.sent = { av: AV, file: 'a.html', vh: '#tab2', load: true, until: Date.now() + 60000 }; void 0`);
    else await showMeOnRow(V, 'N2');
    await V.soon(`window.__cross === 'sent'`, `${what}: Show me sent the step while the answer was out`);
    if (!lost) await landsOn(V, 'N2', 'a.html', '#tab2', what);
    if (landed) await V.p.ev('window.__go(); void 0');
    if (back) {
      await V.soon('window.__asked', `${what}: the reload checks its page`);
      await V.p.ev('tlClose(); void 0');
      await V.frameClick('to-b', 'pricing/b.html');
      await V.soon(`TS.path === 'b.html' && TS.ready`, `${what}: the link went to b.html`);
      await V.p.ev('window.__back = true; void 0');
      await V.soon('window.__answered', `${what}: the page check answered`);
      await V.p.ev(FRAMES);
    }
    // (back: the page the link went to was read after the change, so it needn't be loaded again)
    await V.soon(`${back ? '' : '!tsFrame().__left && '}AV_LOADS.get(tsFrame()) > 0 && TS.ready`, `${what}: the changed draft was loaded`);
    if (back || lost) assert.deepEqual(await V.p.ev('[TS.path, TS.hash, TL.open]'), ['b.html', '', null], `${what}: the viewer stays on b.html, no card open`);
    else await landsOn(V, 'N2', 'a.html', '#tab2', `${what}, the change loaded`);
  }, { timeout: 180000 });

  await step("step 7 (f), as the draft reloads: Show me on N2's row from outside the viewer, the change seen as its page loads, lands on a.html#tab2", async () => {
    const V = await visit('#library?th=open', WIN), what = 'C6e (ii) (f), from outside the viewer';
    // the first poll is answered at once, from what the server says now: a slow answer would come after the page had
    // landed, which is the case 'landed just before the reload starts' above
    await V.p.ev(`(async () => {
      const now = await (await fetch('/api/artifact-fp?slug=pricing&at=plan-pricing')).text(), real = window.fetch;
      let polls = 0;
      window.fetch = (u, o) => (new URL(u, location.href).pathname === '/api/artifact-fp' && !polls++ ? Promise.resolve(new Response(now)) : real(u, o));
      let sent = avStep.sent, once = false;
      Object.defineProperty(avStep, 'sent', { configurable: true, get: () => sent, set: (v) => { sent = v; if (v && !once) { once = true; TS.fp = 'an older draft'; tsFrame().__left = true; document.dispatchEvent(new Event('visibilitychange')); } } });
    })()`);
    await showMeOnRow(V, 'N2');
    await V.soon('!tsFrame().__left && AV_LOADS.get(tsFrame()) > 0 && TS.ready', `${what}: the changed draft was loaded`);
    await landsOn(V, 'N2', 'a.html', '#tab2', what);
  }, { timeout: 180000 });

  await step('the design steps ran in order', async () => {
    const order = ran.map((name) => [name, stepAt(name)]).filter(([, at]) => at !== null);
    assert.equal(new Set(order.map(([, at]) => at)).size, 1, `the order: ten design steps, 1 to 8 with 6b and 7b (${J(order)})`);
    order.forEach(([name, at], i) => assert.ok(i === 0 || order[i - 1][1] <= at, `the order: "${name}" ran after "${order[i - 1]?.[0]}"`));
  });
});

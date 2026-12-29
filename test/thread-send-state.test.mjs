// kit-2266: a thread's Send is an icon that turns into a spinner while a Send is on its way, and what became of the words
// ("Sending…", "Still sending: N s", "Held for this thread's agent") is said in the chat, below the last turn: not under
// the field (#e-tl) and not in the bar's state line (#tl-c-state). One scratch dashboard in headless Chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardOnFreePort, threadsFixture } from './lib/kit.mjs';
import { canDrive, cleanup, openChrome } from './lib/chrome.mjs';
import { soonIn } from './lib/dashboard-page.mjs';

const J = JSON.stringify;
const MIN = 60000;
// the page's POSTs wait while __hold is set, or are refused with __refuse's reason; with __held a said turn goes to the
// server, and the page is told what the server says when the thread's own agent is at work: the words are held for it,
// and its turn is routed to that agent. __ahead moves the page's clock on.
const hook = (T) => `(() => {
  const real = Date.now.bind(Date); window.__ahead = 0; Date.now = () => real() + window.__ahead;
  const f0 = window.fetch; window.__hold = null; window.__refuse = null; window.__held = false; window.__late = null;
  // the line as each tick of a Send's own ticker (known by its words) leaves it
  const si = window.setInterval; window.__lines = [];
  window.setInterval = (f, ms, ...a) => si(ms === 1000 && String(f).includes("The server hasn't answered yet.") ? () => { f(); window.__lines.push(document.querySelector('#tl-c-turns > .tl-wait')?.textContent ?? null); } : f, ms, ...a);
  const json = (r, body) => new Response(JSON.stringify(body), { status: r.status, headers: { 'content-type': 'application/json' } });
  window.fetch = async (u, o) => {
    const url = String(u?.url ?? u), say = url.startsWith('/api/thread-');
    if (say && window.__hold) await window.__hold;
    if (say && window.__refuse) return json({ status: 400 }, { error: window.__refuse });
    const r = await f0(u, o);
    if (say && window.__late) await window.__late; // done by the server, its answer still on the way
    if (!window.__held || !r.ok) return r;
    if (say) return json(r, { ...(await r.json()), out: ${J(`${T}\nheld for this thread's agent: it is at work, and the turn is typed once it is idle (in 2 minutes at most)\n`)} });
    if (!url.startsWith('/api/threads')) return r;
    const j = await r.json(), last = j.threads.find((x) => x.id === ${J(T)}).turns.at(-1);
    j.sessions = { ...j.sessions, [${J(T)}]: 'working' };
    if (last.by === 'owner') Object.assign(last, { routed_to: 'session', routed_session: ${J(`session-${T}`)} });
    return json(r, j);
  };
})()`;

test('Send is an icon that becomes a spinner, and what became of the words is said in the chat', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 240000 }, async (t) => {
  const later = cleanup(t);
  const F = threadsFixture('send-state');
  later(() => F.done());
  const T = F.hand('owner', { type: 'thread', title: 'Delivery wording' }, 30 * MIN);
  // enough turns for the chat to scroll
  for (let i = 0; i < 12; i++) F.hand(i % 2 ? 'supervisor' : 'owner', { type: 'turn', thread: T, text: `Turn ${i}: can we make the delivery promise clearer?` }, (29 - i) * MIN);
  const T2 = F.hand('owner', { type: 'thread', title: 'Gift boxes' }, 20 * MIN);
  F.hand('supervisor', { type: 'turn', thread: T2, text: 'Two sizes, small and large.' }, 19 * MIN);
  const { dash, port } = await dashboardOnFreePort(F.old, F.env({ DEVTEAM_MEMORY_RECORD: 'off' }));
  later(() => dash.stop());
  const chrome = await openChrome();
  later(() => chrome.close());
  const p = await chrome.newPage();
  later(() => p.close());
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  await p.send('Accessibility.enable');
  // the narrowest phone, so the longer words wrap onto another line
  await p.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: false });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: hook(T) });
  await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/#overview?th=threads&t=${T}` });
  const soon = soonIn(p, 30000, () => dash.out());
  const SEND = "document.querySelector('#tl-c-bar [data-tl-send]')", LINE = "document.querySelector('#tl-c-turns > .tl-wait')";
  // the dashboard's first page on a busy machine takes its time
  await soonIn(p, 60000, () => dash.out())(`TL.open === ${J(T)} && document.querySelectorAll('#tl-c-turns > .tl-turn').length === 12 && ${SEND}?.getClientRects().length > 0 && document.getElementById('tl-card').getBoundingClientRect().left >= 0`, 'the thread open');
  // the panel slides in from the side: its button measured once it is on the screen and still
  await soon(`(() => { const b = ${SEND}, r = b.getBoundingClientRect(), was = window.__x; window.__x = r.left; return was === r.left && r.right <= innerWidth && !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.target?.contains(b)); })()`, 'the panel still');
  const box = (e) => p.ev(`(() => { const r = ${e}.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()`);
  const text = (e) => p.ev(`${e}?.textContent ?? null`);
  const name = async (selector) => {
    const { root } = await p.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { nodes } = await p.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    return [nodes[0].role.value, nodes[0].name.value];
  };
  const write = (words) => p.ev(`(() => { const f = document.getElementById('tl-c-text'); f.value = ${J(words)}; f.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const hold = () => p.ev('(() => { window.__hold = new Promise((r) => { window.__go = r; }); return true; })()');
  const go = () => p.ev('(() => { window.__hold = null; window.__go(); return true; })()');
  // what the button draws: the arrow's colour (none while the spinner is there) and the spinner's animation
  const drawn = () => p.ev(`(() => { const b = ${SEND}; return { arrow: getComputedStyle(b.querySelector('i')).color !== 'rgba(0, 0, 0, 0)', spinner: getComputedStyle(b, '::after').animationName }; })()`);
  // below the last turn, whole inside the chat's box, and nowhere else in the card
  const inBody = (words) => p.ev(`(() => { const e = ${LINE}, c = document.getElementById('tl-c-turns').getBoundingClientRect(), b = e.getBoundingClientRect(); return { below: e.previousElementSibling === [...document.querySelectorAll('#tl-c-turns > .tl-turn')].at(-1), whole: b.height > 0 && b.top >= c.top && b.bottom <= c.bottom + 1, field: document.getElementById('e-tl').textContent.includes(${J(words)}), bar: document.getElementById('tl-c-state').textContent.includes(${J(words)}) }; })()`);
  const HERE = { below: true, whole: true, field: false, bar: false };
  const ticks = async (n) => { await p.ev('(() => { window.__lines = []; return true; })()'); await soon(`window.__lines.length >= ${n}`, `${n} ticks`); return p.ev('window.__lines'); };
  let at;

  await t.test('Send is an icon button named Send, right of the field that holds the paperclip and the pills', async () => {
    assert.deepEqual(await name('#tl-c-bar [data-tl-send]'), ['button', 'Send']);
    assert.deepEqual([(await text(SEND)).trim(), await p.ev(`${SEND}.querySelectorAll('i[class^="icon-"]').length`)], ['', 1], 'an icon, no words');
    assert.deepEqual(await drawn(), { arrow: true, spinner: 'none' });
    at = await box(SEND);
    const beside = (field, button) => p.ev(`(() => { const f = document.querySelector(${J(field)}).closest('.cbox'), b = document.querySelector(${J(button)}), x = f.getBoundingClientRect(), y = b.getBoundingClientRect(); return { clip: !!f.querySelector('[data-cb-clip]'), pills: !!f.querySelector('.pills'), outside: !f.contains(b), right: y.left >= x.right && y.right <= innerWidth, foot: Math.abs(y.bottom - x.bottom) <= 1 }; })()`);
    const COMPOUND = { clip: true, pills: true, outside: true, right: true, foot: true };
    assert.deepEqual(await beside('#tl-c-text', '#tl-c-bar [data-tl-send]'), COMPOUND, 'the reply');
    await p.ev("document.querySelector('[data-tl-resolve]').click()");
    await soon("!!document.querySelector('#tl-c-ready [data-tl-resolve-go]')", 'the resolve side');
    assert.deepEqual(await beside('#tl-outcome', '#tl-c-ready [data-tl-resolve-go]'), COMPOUND, 'Resolve, beside its field');
    await p.ev("document.querySelector('[data-tl-resolve-cancel]').click()");
    await soon(`${SEND}.getClientRects().length > 0`, 'the reply side again');
  });

  await t.test('while a Send is on its way: a spinner in the same place, and its words below the last turn', async () => {
    await hold();
    await write('Can you add a shorter option?');
    await p.click('#tl-c-bar [data-tl-send]');
    await soon(`TL.pend.length === 1 && ${LINE}?.textContent === 'Sending…'`, 'the chat says Sending…');
    assert.deepEqual(await drawn(), { arrow: false, spinner: 'spin' });
    assert.deepEqual(await box(SEND), at, 'the same place and size');
    assert.deepEqual([await name('#tl-c-bar [data-tl-send]'), await p.ev(`${SEND}.getAttribute('aria-busy')`)], [['button', 'Send'], 'true']);
    await p.ev('window.__ahead = 7000');
    await soon(`/^Still sending: \\d+ s so far\\. The server hasn't answered yet\\.$/.test(${LINE}?.textContent ?? '')`, 'past 5 s, the chat says for how long');
    assert.deepEqual(await inBody('Still sending'), HERE);
    const s = Number((await text(LINE)).match(/\d+/)[0]);
    await soon(`Number(${LINE}?.textContent.match(/\\d+/)?.[0]) > ${s}`, 'the seconds count on');
    await p.ev('tlDraw(); true');
    assert.match(await text(LINE), /^Still sending: /, 'a redraw keeps it');
  });

  await t.test('a second Send can be pressed meanwhile, and all of it goes once both are answered', async () => {
    await write('And one for email.');
    await p.click('#tl-c-bar [data-tl-send]');
    await soon('TL.pend.length === 2', 'the second waits behind the first');
    // the older one is 6 s ahead of the second, whose own count would start lower
    await p.ev('window.__ahead += 6000');
    const older = await p.ev('Math.floor((Date.now() - TL.pend[0].since) / 1000)');
    assert.ok(older >= 11, `the first has waited longest: ${older} s`);
    // the clock moved on: once the first has written again, two tickers, so both have written by the fourth
    await soon(`Number(${LINE}?.textContent.match(/^Still sending: (\\d+) s/)?.[1]) >= ${older}`, 'the first one\'s count, on the new clock');
    const counts = (await ticks(4)).map((x) => Number(x?.match(/^Still sending: (\d+) s/)?.[1]));
    assert.ok(counts.every((n) => n >= older), `the count is the first one's still, from ${older}: ${counts}`);
    await go();
    await soon(`TL.pend.length === 0 && !/ending/.test(${LINE}?.textContent ?? '')`, 'both landed, the words gone');
    assert.deepEqual([await drawn(), await p.ev(`${SEND}.getAttribute('aria-busy')`)], [{ arrow: true, spinner: 'none' }, 'false'], 'the arrow again');
    await p.ev('window.__ahead = 0');
  });

  await t.test('a refused Send: the arrow and the words back, nothing left in the chat', async () => {
    await p.ev("window.__refuse = 'the log is busy'");
    await write('Mention Friday too.');
    await p.click('#tl-c-bar [data-tl-send]');
    await soon("TL.pend.length === 0 && document.getElementById('tl-c-text').value === 'Mention Friday too.'", 'the words back in the field');
    assert.deepEqual([await drawn(), /ending/.test((await text(LINE)) ?? '')], [{ arrow: true, spinner: 'none' }, false]);
    await p.ev('window.__refuse = null');
  });

  await t.test("held for the thread's agent: said below the last turn, and read out", async () => {
    // the messages before are answered, so the held one is the only one owed a reply
    F.sup(['thread', 'reply', T, 'Both are in.']);
    await p.ev('tlRefresh().then(() => true)');
    await soon("/Both are in/.test([...document.querySelectorAll('#tl-c-turns > .tl-turn')].at(-1).textContent)", 'the reply');
    await p.ev(`(() => { window.__held = true; window.__late = new Promise((r) => { window.__go = r; }); return true; })()`);
    await write('Include the dispatch time.');
    await p.click('#tl-c-bar [data-tl-send]');
    // a read shows the message before its Send is answered: the arrow is back, and the line is the wait line's alone
    await soon(`/^Sending…$/.test(${LINE}?.textContent ?? '')`, 'on its way');
    await p.ev('window.__ahead = 7000');
    await soon(`tlRefresh().then(() => TL.threads.find((x) => x.id === ${J(T)}).turns.at(-1).pending !== true && TL.pend.length === 1)`, 'a read shows it, unanswered');
    assert.match((await text(LINE)) ?? '', / so far · /, 'the wait line');
    for (const x of await ticks(2)) assert.match(x ?? '', / so far · /, 'and no count written over it');
    assert.equal((await drawn()).spinner, 'none', 'the arrow');
    await p.ev(`(() => { window.__ahead = 0; window.__said = document.getElementById('tl-c-said'); window.__late = null; window.__go(); return true; })()`);
    const HELD = "Held for this thread's agent: it is at work, and your words reach it once it pauses (in 2 minutes at most).";
    await soon(`TL.pend.length === 0 && [${LINE}?.textContent, document.getElementById('tl-c-state').textContent].includes(${J(HELD)})`, 'the card says it is held');
    assert.equal(await text(LINE), HELD, 'in the chat');
    assert.deepEqual(await inBody('Held for'), HERE);
    assert.equal(await text("document.getElementById('tl-c-state')"), '');
    // read out from a live region that was there before the words, and that a redraw of the chat doesn't touch
    const region = () => p.ev(`(() => { const e = document.getElementById('tl-c-said'), b = e.getBoundingClientRect(); return [e === window.__said, e.getAttribute('aria-live'), e.textContent, b.width <= 1 && b.height <= 1]; })()`);
    assert.deepEqual(await region(), [true, 'polite', HELD, true], 'read out');
    assert.equal(await p.ev(`(() => { const o = new MutationObserver(() => {}); o.observe(window.__said, { childList: true, characterData: true, subtree: true, attributes: true }); const was = ${LINE}; TL.sig = null; document.activeElement?.blur(); tlDraw(); return ${LINE} !== was && o.takeRecords().length; })()`), 0, 'the chat redrawn, nothing read out again');
    // kit-2181's rule: a hold is 2 minutes at most, then the wait line speaks
    await p.ev('window.__ahead = 3 * 60000; tlDraw(); true');
    await soon(`/ so far · /.test(${LINE}?.textContent ?? '')`, 'past 2 minutes, the wait line');
    assert.deepEqual([await text("document.getElementById('tl-c-state')"), await text("document.getElementById('tl-c-said')")], ['', '']);
  });

  await t.test('another thread opened meanwhile says nothing of it, and only its own Send; coming back shows the count', async () => {
    await p.ev('window.__held = false; window.__ahead = 0; true');
    await hold();
    await write('And the return policy?');
    await p.click('#tl-c-bar [data-tl-send]');
    await soon(`TL.pend.length === 1 && ${LINE}?.textContent === 'Sending…'`, 'on its way');
    await p.ev('window.__ahead = 67000');
    await soon(`/^Still sending: 1 min /.test(${LINE}?.textContent ?? '')`, 'over a minute');
    await p.ev(`tlOpen(${J(T2)}); true`);
    await soon("/Two sizes/.test(document.querySelector('#tl-c-turns > .tl-turn:last-of-type')?.textContent ?? '')", 'the other thread');
    assert.deepEqual([await drawn(), (await ticks(2)).filter((x) => /ending/.test(x ?? ''))], [{ arrow: true, spinner: 'none' }, []], 'nothing of the first here');
    await write('Which one is cheaper?');
    await p.click('#tl-c-bar [data-tl-send]');
    await soon(`TL.pend.length === 2 && ${LINE}?.textContent === 'Sending…'`, 'its own Send, from the start');
    // the first one's ticker and this one's have both written by the fourth
    assert.deepEqual((await ticks(4)).filter((x) => !/^(Sending…|Still sending: \d+ s so far)/.test(x ?? '')), [], 'never the count of the first');
    await p.ev(`tlOpen(${J(T)}); true`);
    await soon(`/^Still sending: 1 min /.test(${LINE}?.textContent ?? '')`, 'back on the first, its count');
    assert.equal((await drawn()).spinner, 'spin', 'and its spinner');
    await go();
    await soon('TL.pend.length === 0', 'both landed');
  });
});

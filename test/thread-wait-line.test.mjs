// kit-2181: while the owner waits for a reply, one line says who has the turn and what they are doing, how long the
// owner has waited and when to expect the reply, or that it is late: below the thread's last turn and in its list row.
// The time to expect comes from the project's own last replies. The words by themselves, then both places in Chrome.
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dashboardOnFreePort, threadsFixture } from './lib/kit.mjs';
import { canDrive, cleanup, openChrome } from './lib/chrome.mjs';

// threads-core runs as apps/dashboard/lib-dist/ modules: unbuilt, every test skips locally; under CI the file fails
const LIB = new URL('../apps/dashboard/lib-dist/', import.meta.url);
const UNBUILT = fs.existsSync(LIB) ? false : 'build apps/dashboard first (npm run build)';
if (UNBUILT && process.env.CI) throw new Error(UNBUILT);
const test = (name, o, fn) => { if (typeof o === 'function') { fn = o; o = {}; } return nodeTest(name, UNBUILT ? { ...o, skip: UNBUILT } : o, fn); };
const MIN = 60000, now = Date.parse('2026-12-01T12:00:00.000Z');
const iso = (min) => new Date(now - min * MIN).toISOString();
const load = async (TL) => {
  const lib = await import(new URL('lib/threads-core-rules.js', LIB).href);
  const { threadsCoreState } = await import(new URL('views/threads-core/state.js', LIB).href);
  lib.wireThreadsCore({ threadsCoreState, threadsPanelState: TL ? { TL } : {}, who: (x) => (x === 'kit-9' ? 'the agent on kit-9' : x) });
  return lib.tCardState;
};
const owner = (min, o = {}) => ({ id: `u-${min}-owner`, by: 'owner', at: iso(min), text: 'hi', ...o });
const reply = (min) => ({ id: `u-${min}-supervisor`, by: 'supervisor', at: iso(min), text: 'yes' });
// n answered threads on a route, whose replies took mins[i] minutes
const past = (mins, o = {}, subject = null) => mins.map((m, i) => ({ id: `t-p${i}`, subject, turns: [owner(1000 + i * 10, o), reply(1000 + i * 10 - m)] }));
const FIVE = past([1, 2, 2, 4, 30]);
// a thread as /api/threads gives it: each owner turn no reply has come after is owed, or those named in owes
const thread = (...turns) => { const n = turns.findLastIndex((x) => x.by !== 'owner' && !x.no_reply); return { id: 't-1', subject: null, turns: turns.map((x, i) => (x.by === 'owner' && i > n ? { ...x, owed: true } : x)) }; };
const owes = (t, ...at) => ({ ...t, turns: t.turns.map((x, i) => { const { owed, ...y } = x; return at.includes(i) ? { ...y, owed: true } : y; }) });
const notice = (min) => ({ ...reply(min), no_reply: true });
const rec = (t, stage, by = 'supervisor', min = 1, more = {}) => ({ [t.id]: { stage, by, turn: t.turns.findLast((x) => x.by === 'owner').id, at: iso(min), ...more } });

test('the wait line: who has it, what they are doing, how long so far and when to expect the reply', async () => {
  const card = await load();
  const T = thread(owner(3)), line = (o = {}) => card(o.t ?? T, now, o.typed, o.pane ?? true, o.sup ?? null, o.working ?? null, o.past ?? FIVE);
  assert.equal(line(), 'Waiting for the supervisor · 3 min so far · usually replies within 5 min', 'delivered, no more known');
  assert.equal(line({ working: rec(T, 'picked-up') }), 'The supervisor is on it · 3 min so far · usually replies within 5 min');
  assert.equal(line({ working: rec(T, 'responding') }), 'The supervisor is replying · 3 min so far · usually replies within 5 min');
  assert.equal(line({ working: rec(T, 'picked-up', 'kit-9') }), 'The agent on kit-9 is on it · 3 min so far · expect a reply within 12 min');
  assert.equal(line({ working: rec(T, 'responding', 'supervisor', 2, { partial: 'So', part_at: iso(2) }) }), 'The supervisor started a reply and stopped · 3 min so far · usually replies within 5 min');
  assert.equal(line({ past: FIVE.slice(1) }), 'Waiting for the supervisor · 3 min so far · expect a reply within 10 min', 'under five replies to go by');
  assert.equal(line({ t: thread(owner(0.5)) }), 'Waiting for the supervisor · under 1 min so far · usually replies within 5 min');
  assert.equal(line({ t: thread(owner(3), notice(2)) }), 'Waiting for the supervisor · 3 min so far · usually replies within 5 min', "the kit's own notice is no reply");
  assert.equal(line({ t: thread(owner(-2)) }), 'Waiting for the supervisor · under 1 min so far · usually replies within 5 min', "a turn the server's clock puts ahead of the page's");
  assert.equal(line({ t: thread(owner(3 * 1440)) }), 'Waiting for the supervisor · 3 d so far · late, usually replies within 5 min');
  const two = thread(owner(4), owner(1));
  assert.equal(line({ t: two, working: { 't-1': { stage: 'responding', by: 'supervisor', turn: two.turns[0].id, at: iso(2) } } }), 'The supervisor is on it · 4 min so far · usually replies within 5 min', 'at work on the first message when a second comes');
  // the estimate reads the newest twenty replies on the turn's own route, and no artifact note's
  assert.match(line({ past: Array.from({ length: 5 }, () => ({ subject: null, turns: [owner(1000), owner(970), reply(960)] })) }), /within 45 min$/, 'a reply to two messages is timed from the first');
  const forty = [...past(Array(20).fill(2)), ...past(Array(20).fill(50)).map((t) => ({ ...t, turns: t.turns.map((u) => ({ ...u, at: new Date(Date.parse(u.at) - 1e9).toISOString() })) }))];
  for (const [order, list] of [['newest first', forty], ['oldest first, as the log has them', [...forty].reverse()]]) assert.match(line({ past: list }), /within 2 min$/, order);
  assert.match(line({ past: FIVE.map((t) => ({ ...t, turns: [t.turns[0], notice(Math.round((now - Date.parse(t.turns[0].at)) / MIN)), t.turns[1]] })) }), /within 5 min$/, 'nor is a notice one of the replies');
  assert.match(line({ past: [...FIVE, ...past(Array(9).fill(50), { routed_to: 'session' }), ...past(Array(9).fill(50), {}, { kind: 'artifact' })] }), /within 5 min$/);
});

test('the wait line: the responder and a session', async () => {
  const TL = { sessions: {} };
  const card = await load(TL);
  const line = (t, h, typed) => card(t, now, typed, true, null, null, h);
  const R = { routed_to: 'responder' }, fast = past(Array(5).fill(0.4), R), slow = past(Array(5).fill(20), R);
  assert.equal(line(thread(owner(0.5, R)), fast), "Waiting for the responder · under 1 min so far · usually replies within 1 min");
  assert.equal(line(thread(owner(1.5, { ...R, delivered: 'queued' })), slow), 'The responder is on another reply and takes this next · 1 min so far · usually replies within 3 min', 'never past its three minutes');
  const over = "The supervisor has it now, as the responder didn't reply";
  assert.equal(line(thread(owner(4, R)), [...fast, ...FIVE]), `${over} · 4 min so far · expect a reply within 8 min`, "its three minutes, then the supervisor's five");
  assert.equal(line(thread(owner(9, R)), [...fast, ...FIVE]), `${over} · 9 min so far · late, expected within 8 min`);
  const own = { routed_to: 'session', routed_session: 'session-t-1' }, S = thread(owner(3, own));
  assert.equal(line(S, past(Array(5).fill(4), own)), "Waiting for this thread's agent · 3 min so far · usually replies within 5 min");
  assert.equal(line(thread(owner(11, own)), past(Array(5).fill(4), own)), "This thread's agent hasn't replied yet, and the supervisor has been told · 11 min so far · late, usually replies within 5 min");
  assert.equal(line(thread(owner(3, { routed_to: 'session' })), []), 'Waiting for a session · 3 min so far · expect a reply within 10 min', 'a session the turn does not name');
  // one message to the supervisor unanswered, a later one the responder answered: the line is the unanswered one's
  const mixed = owes(thread(owner(8), owner(5, R), reply(4)), 0);
  assert.equal(line(mixed, [...fast, ...FIVE]), 'Waiting for the supervisor · 8 min so far · late, usually replies within 5 min');
  assert.equal(line(owes(thread(owner(8), owner(5, own), reply(4)), 0), FIVE), 'Waiting for the supervisor · 8 min so far · late, usually replies within 5 min');
  assert.equal(line(thread(owner(4, R), owner(1, R)), [...fast, ...FIVE]), `${over} · 4 min so far · expect a reply within 8 min`, 'two to the responder, the first past its three minutes');
  // the supervisor took up what the responder, or a session, had: its own time counts, from when it took it
  const has = (t, stage, min) => ({ 't-1': { stage, by: 'supervisor', turn: t.turns.findLast((x) => x.by === 'owner').id, at: iso(min) } });
  const took = thread(owner(6, R)), late = thread(owner(14, own));
  assert.equal(card(took, now, undefined, true, null, has(took, 'responding', 2), [...fast, ...FIVE]), 'The supervisor is replying · 6 min so far · expect a reply within 9 min');
  assert.equal(card(late, now, undefined, true, null, has(late, 'picked-up', 1), [...past(Array(5).fill(28), own), ...FIVE]), 'The supervisor is on it · 14 min so far · expect a reply within 18 min');
  assert.equal(card(took, now, undefined, true, null, has(took, 'unfinished', 2), [...fast, ...FIVE]), 'The supervisor started a reply and stopped · 6 min so far · expect a reply within 9 min');
  // an older message still owed, the newest answered, and the supervisor at work after that answer
  assert.equal(card(mixed, now, undefined, true, null, has(mixed, 'responding', 1), [...fast, ...FIVE]), 'The supervisor is replying · 8 min so far · late, usually replies within 5 min');
  TL.sessions['t-1'] = 'working';
  assert.equal(line(S, [], { session: 'typed', who: "this thread's agent" }), "This thread's agent is at work · 3 min so far · expect a reply within 10 min");
  // at work on something else: the newest message is held for it, or its terminal didn't take it
  for (const session of ['busy', 'missed']) assert.equal(line(thread(owner(1, own)), [], { session, who: "this thread's agent" }), null, `${session}, with the agent at work`);
  assert.equal(line(thread(owner(3, own)), [], { session: 'busy', who: "this thread's agent" }), "This thread's agent is at work · 3 min so far · expect a reply within 10 min", 'the two minutes of a busy hold are over');
  assert.equal(line(thread(owner(11, own)), []), "This thread's agent hasn't replied yet, and the supervisor has been told · 11 min so far · late, expected within 10 min", 'at work, and past its ten minutes');
  // it couldn't start, or has no room to: the kit's notice says so, and no reply is promised
  for (const badge of ['none', 'asleep', 'asking']) {
    TL.sessions['t-1'] = badge;
    assert.equal(line(thread(owner(3, own), notice(2.9)), []), null, `the agent ${badge}`);
    assert.equal(line(thread(owner(11, own), notice(10.9)), []), "This thread's agent hasn't replied yet, and the supervisor has been told · 11 min so far · late, expected within 10 min");
  }
  TL.sessions['t-1'] = 'starting';
  assert.equal(line(thread(owner(3, own), notice(2.9)), []), "Waiting for this thread's agent · 3 min so far · expect a reply within 10 min", 'started, and starting up');
});

test('the wait line: late past the expected time, one clock for two messages, and gone with the reply', async () => {
  const card = await load();
  const line = (t, working = null, h = FIVE) => card(t, now, true, true, null, working, h);
  assert.equal(line(thread(owner(5))), "Waiting for the supervisor · 5 min so far · usually replies within 5 min", 'at the time, not past it');
  const late = thread(owner(6));
  assert.equal(line(late, rec(late, 'picked-up')), 'The supervisor is on it · 6 min so far · late, usually replies within 5 min');
  assert.equal(line(thread(owner(75)), null, []), "Waiting for the supervisor · 1 h 15 min so far · late, expected within 10 min");
  assert.match(line(thread(reply(90), owner(7), owner(1))), / · 7 min so far · late, /, 'a second message starts no new clock');
  assert.equal(line(thread(owner(6), reply(1))), null, 'the reply landed');
  assert.equal(line(owes(thread(owner(6)))), null, 'resolved on the owner\'s last word and reopened with none: nothing is owed');
  assert.equal(line(thread(owner(6), reply(4)), rec(thread(owner(6)), 'responding', 'supervisor', 2)), 'The supervisor is replying · 2 min so far · usually replies within 5 min', 'its work after a first reply, timed from there');
});

test('the wait line: none while nobody has the turn, and none on an artifact note', async () => {
  const card = await load();
  const T = thread(owner(3)), U = T.turns[0].id;
  const line = (t, typed, pane = true, sup = null) => card(t, now, typed, pane, sup, null, FIVE);
  assert.equal(line(thread({ ...owner(0), pending: true })), null, 'sending');
  assert.equal(line(T, 'held'), null, 'held');
  assert.equal(line(T, undefined, true, { checked: null, undelivered: [U] }), null, 'not delivered');
  assert.equal(line(T, false), null, 'not delivered, by the page\'s own Send');
  assert.equal(line(T, true, false), null, 'no supervisor running');
  assert.equal(line(thread(owner(4, { routed_to: 'responder' })), undefined, false), null, 'no supervisor running to take over from the responder');
  assert.equal(line(thread(owner(1, { routed_to: 'responder' })), 'responder-late'), null, "the responder's terminal didn't take it");
  for (const session of ['held', 'missed', 'starting', 'busy', 'waits', 'failed']) assert.equal(line(thread(owner(12), owner(1, { routed_to: 'session', routed_session: 'session-t-1' })), { session, who: "this thread's agent" }), null, `${session}: the newest message, whatever the first one's age`);
  // those states end: ten minutes on, or the responder's three, the turn is somebody else's to see to
  assert.equal(line(thread(owner(11, { routed_to: 'session', routed_session: 'session-t-1' })), { session: 'held', who: "this thread's agent" }), "This thread's agent hasn't replied yet, and the supervisor has been told · 11 min so far · late, expected within 10 min");
  assert.equal(line(thread(owner(4, { routed_to: 'responder' })), 'responder-late'), "The supervisor has it now, as the responder didn't reply · 4 min so far · expect a reply within 8 min");
  // the first message taken up, the newest held or not delivered: its own words say so, and no line hides them
  const two = thread(owner(4), owner(1)), first = { 't-1': { stage: 'picked-up', by: 'supervisor', turn: two.turns[0].id, at: iso(3) } };
  assert.equal(card(two, now, 'held', true, null, first, FIVE), null, 'the newest held, the first taken up');
  assert.equal(card(two, now, undefined, true, { checked: null, undelivered: [two.turns[1].id] }, first, FIVE), null, 'the newest not delivered, the first taken up');
  assert.equal(card(T, now, undefined, true, null, { 't-1': { stage: 'picked-up', by: 'kit-9', turn: U } }, FIVE), null, 'a record with no readable time');
  assert.equal(card(T, now, undefined, true, null, { 't-1': { stage: 'unfinished', by: 'supervisor', turn: U } }, FIVE), null, 'nor one by the turn\'s own route');
  assert.equal(line({ ...T, ready: { outcome: 'Done' } }), null, 'an outcome proposed');
  assert.equal(line({ ...T, subject: { kind: 'artifact', at: 'main' } }), null, 'an artifact note');
  assert.equal(card(T, now, true, true, null, null), 'Sent.', 'without the threads, the state words are as they were');
});

test('the wait line in the list row and below the last turn: the same words, current with no new threads read', { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket', timeout: 180000 }, async (t) => {
  const later = cleanup(t);
  const F = threadsFixture('wait-line');
  later(() => F.done());
  const T = F.hand('owner', { type: 'thread', title: 'Checkout copy' }, 3 * MIN);
  F.hand('owner', { type: 'turn', thread: T, text: 'Can you look at the checkout copy?' }, 3 * MIN - 1);
  const asked = Date.parse(JSON.parse(F.owner(['thread', 'show', T, '--json'])).turns[0].at);
  F.sup(['thread', 'show', T]);
  // the kit's own notice after the owner's turn is no reply: the line stays, timed from the owner's
  F.hand('supervisor', { type: 'turn', thread: T, text: "This thread's agent started; it reads this thread and replies here.", no_ask: 'a notice' }, 2.9 * MIN);
  const served = JSON.parse(F.owner(['thread', 'show', T, '--json']));
  assert.deepEqual(served.turns.map((x) => [x.owed, x.no_reply]), [[true, undefined], [undefined, true]], "the server's word: the owner's turn is owed, the notice is no reply");
  const { dash, port } = await dashboardOnFreePort(F.old, F.env({ DEVTEAM_MEMORY_RECORD: 'off' }));
  later(() => dash.stop());
  const chrome = await openChrome();
  later(() => chrome.close());
  const p = await chrome.newPage();
  later(() => p.close());
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  await p.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  // the page's 10 s data poll every 300 ms; its clock set by __at, a number of
  // minutes after the owner's turn, so a slow run reads the same minutes; threads reads refused, and counted, once __cut
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const si = window.setInterval; window.setInterval = (f, ms, ...a) => si(f, ms === 10000 ? 300 : ms, ...a);
    const real = Date.now.bind(Date); let ahead = 0; window.__at = (min) => { ahead = ${asked} + min * 60000 - real(); }; window.__at(3.1); Date.now = () => real() + ahead;
    const get = window.fetch; window.__cut = false; window.__landed = 0; window.__out = 0;
    window.fetch = async (u, o) => { const on = String(u?.url ?? u).startsWith('/api/threads'); if (!on) return get(u, o); if (window.__cut) throw new Error('cut'); window.__out++; try { const r = await get(u, o); window.__landed++; return r; } finally { window.__out--; } };
  })()` });
  const ev = async (x) => { try { return await p.ev(x); } catch { return undefined; } };
  const reads = async (x, want, what, ms = 20000) => {
    let v;
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if ((v = await ev(x)) === want) return;
    assert.fail(`${what}: ${JSON.stringify(want)}; it read ${JSON.stringify(v)}`);
  };
  const ROW = `document.querySelector('#tl-list [data-feed="thread:${T}"] .th-last')`, LINE = `document.querySelector('#tl-c-turns > .tl-wait')`;
  const words = (e) => `${e}?.textContent ?? null`;
  const at = (m, end) => `The supervisor is on it · ${m} min so far · ${end} within 10 min`;
  // shown whole, once the panel has slid in: nothing cut off its box, and its box inside the window
  const whole = (e) => `(() => { const e = ${e}, b = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight && b.width > 0 && b.left >= 0 && b.right <= innerWidth; })()`;
  // the clock moved with reads cut off: the words follow it, and no threads read landed
  const moves = async (e, what) => {
    await p.ev('window.__cut = true');
    await reads('window.__out', 0, 'the last threads read done');
    const n = await p.ev('window.__landed');
    await p.ev('window.__at(5.1)');
    await reads(words(e), at(5, 'expect a reply'), `${what}, two minutes on`);
    await p.ev('window.__at(11.1)');
    await reads(words(e), at(11, 'late, expected'), `${what}, past the expected time`);
    assert.equal(await p.ev('window.__landed'), n, `${what}: no threads read landed meanwhile`);
    await p.ev('window.__cut = false, window.__at(3.1)');
  };

  // a line written in place never outlives the hold, also when the list would be drawn as it was; in one turn, so no draw
  // comes between
  const min = (e) => `(${words(e)})?.match(/(\\d+) min/)?.[1]`, draw = (m) => `window.__at(${m}); thDraw();`;
  const goesWithHold = async (e, holds, what) => assert.deepEqual(await p.ev(`(() => { const got = [], h = () => document.querySelector(${JSON.stringify(holds)}); h().blur(); ${draw(3.1)} got.push(${min(e)}); h().focus(); ${draw(5.1)} got.push(${min(e)}); h().blur(); ${draw(3.1)} got.push(${min(e)}); h().focus(); return got; })()`), ['3', '5', '3'], `${what}: drawn anew once the focus has left`);

  // a viewer tab makes no data read, nor a threads read while presence is live: its own beat moves the time on
  await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/view/artifact/none#talk/${T}` });
  await reads(words(LINE), at(3, 'expect a reply'), 'the thread in a viewer tab', 60000);
  await p.ev('void (presence.live = () => true)');
  await moves(LINE, 'the thread in a viewer tab');
  // its panel's Threads list, in the pane the filter's button holds once pressed
  const VROW = `document.querySelector('#th-pane #tl-list [data-tl-open="${T}"] .th-last')`;
  await p.ev(`document.querySelector('#tt-peek').click()`);
  await reads(`document.querySelector('#th-pane [data-tl-back], #th-pane [data-thf="threads"]') !== null`, true, "the viewer tab's panel");
  await p.ev(`document.querySelector('#th-pane [data-tl-back]')?.click()`);
  await reads(`document.querySelector('#th-pane [data-thf="threads"]') !== null`, true, "the panel's filter");
  await p.ev(`(() => { const b = document.querySelector('#th-pane [data-thf="threads"]'); b.focus(); b.click(); })()`); // a press gives the button the focus
  await reads(`document.activeElement?.dataset?.thf === 'threads' && (${words(VROW)})`, at(3, 'expect a reply'), 'the list in a viewer tab, its filter with the focus');
  await moves(VROW, 'the list in a viewer tab');
  await goesWithHold(VROW, '#th-pane [data-thf="threads"]', 'the list in a viewer tab');

  await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/#overview?th=inbox` });
  await reads(words(ROW), at(3, 'expect a reply'), 'the row', 60000);
  await p.ev('window.__at(3.1)');
  await reads(whole(ROW), true, 'the row shows the line whole');
  await moves(ROW, 'the row');

  await p.ev(`${ROW}.closest('button').click()`);
  await reads(words(LINE), at(3, 'expect a reply'), 'the thread');
  await reads(whole(LINE), true, 'the thread shows the line whole');
  assert.equal(await p.ev(`${LINE}.previousElementSibling === [...document.querySelectorAll('#tl-c-turns > .tl-turn')].at(-1)`), true, 'right below the last turn');
  // the bar's words: still the live region's, no longer drawn above the field
  assert.deepEqual(await p.ev(`(() => { const e = document.getElementById('tl-c-state'), b = e.parentElement.getBoundingClientRect(); return [e.textContent, b.width <= 1 && b.height <= 1]; })()`), ['The supervisor picked it up.', true]);
  await moves(LINE, 'the thread');
  // the resolve side shows the bar's words as it did: no empty strip above it
  await p.ev(`document.querySelector('[data-tl-resolve]').click()`);
  await reads(`(() => { const e = document.querySelector('.tl-bar.res #tl-c-state'), b = e?.parentElement.getBoundingClientRect(); return !!b && b.width > 1 && b.height > 1; })()`, true, "the resolve side shows the bar's words");
  await p.ev(`document.querySelector('[data-tl-resolve-cancel]').click()`);
  // Back puts the focus on the thread's row, and a list with the focus in it isn't written anew: its line moves on
  const back = `document.querySelector('[data-tl-back]').click()`, held = `document.activeElement === ${ROW}?.closest('button')`;
  await p.ev(back);
  await reads(held, true, 'the row has the focus after Back');
  await moves(ROW, 'the row with the focus');
  assert.equal(await p.ev(held), true, 'the focus stays on the row');
  // a press moves nothing until its release, or a row above could grow and the click land elsewhere
  const press = (e) => `${ROW}.dispatchEvent(new PointerEvent('${e}', { bubbles: true }));`;
  assert.deepEqual(await p.ev(`(() => { const got = []; window.__cut = true; ${draw(3.1)} got.push(${min(ROW)}); ${press('pointerdown')} ${draw(5.1)} got.push(${min(ROW)}); ${press('pointerup')} return got; })()`), ['3', '3'], 'nothing moves under a press');
  await reads(min(ROW), '5', 'released, the line moves on');
  await p.ev('window.__cut = false');
  await goesWithHold(ROW, `#tl-list [data-feed="thread:${T}"]`, 'the row');
  await p.ev(`${ROW}.closest('button').click()`);
  await reads(words(LINE), at(3, 'expect a reply'), 'the thread again');
  F.sup(['thread', 'working', T]);
  await p.ev('window.__at(3.1)');
  await reads(`${LINE}?.nextElementSibling?.classList.contains('tl-typing') && (${words(LINE)})`, 'The supervisor is replying · 3 min so far · expect a reply within 10 min', 'replying, above the dots');

  F.sup(['thread', 'reply', T, 'done']);
  await reads(`${LINE} === null && /done/.test([...document.querySelectorAll('#tl-c-turns > .tl-turn')].at(-1).textContent)`, true, 'the reply in, the line gone');
  await p.ev(back);
  await reads(words(ROW), 'Supervisor: done', "the row's last words again");
  await reads(held, true, 'the row has the focus again');
  const asks = (text) => { F.hand('owner', { type: 'turn', thread: T, text }, 0); F.sup(['thread', 'show', T]); };
  asks('And the button?');
  await reads(`/ so far · /.test(${words(ROW)}) && ${ROW}.matches('.th-wait')`, true, 'a new message, the row with the focus: the line comes');
  F.sup(['thread', 'reply', T, 'the button too']);
  await reads(`(${words(ROW)}) + ' ' + ${ROW}.matches('.th-wait')`, 'Supervisor: the button too false', 'the reply in, the row with the focus: the line gone');
  assert.equal(await p.ev(held), true, 'the focus still on the row');
  // a row with nothing under its title gets the line, and a thread resolved meanwhile loses it
  const button = "document.activeElement.closest('#tl-list button')";
  await p.ev(`${ROW}.remove()`);
  asks('And the link?');
  await reads(`${button}?.lastElementChild.matches('.th-wait')`, true, 'the line comes to a row with none');
  // (another thread open, or the list would be empty and hidden, and the focus gone)
  F.hand('owner', { type: 'turn', thread: F.hand('owner', { type: 'thread', title: 'The footer' }, 0), text: 'Is it done?' }, 0);
  F.owner(['thread', 'resolve', T, '--outcome', 'done']);
  await reads(`${button}?.querySelector('.th-wait') === null`, true, 'resolved elsewhere, the row with the focus: the line gone');
});

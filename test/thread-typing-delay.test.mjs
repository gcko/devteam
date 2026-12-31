// Typing in a thread stays quick while the dashboard reads new data (kit-2183). Two causes froze it: linkify made
// its pattern of every ticket's id on each call, and a read redrew every hidden page under a thread's field. The
// first part runs linkify on its built lib module; the rest is headless Chrome on a real dashboard, whose /api/data
// answer is padded in the page to 1,500 tickets, with records that name them.
import { before, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dashboardOnFreePort, threadsFixture, until } from './lib/kit.mjs';
import { canDrive, cleanup, firstLoad, openChrome } from './lib/chrome.mjs';
import { warmChrome } from './lib/chrome-warm.mjs';
import { idOf, soonIn } from './lib/dashboard-threads-sidebar-fixture.mjs';

const LIB = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'apps', 'dashboard', 'lib-dist');
// with no lib-dist/, the linkify tests skip locally; under CI the file fails
const UNBUILT = fs.existsSync(LIB) ? false : 'build apps/dashboard first (npm run build)';
if (UNBUILT && process.env.CI) throw new Error(UNBUILT);
const lib = (...p) => import(pathToFileURL(path.join(LIB, ...p)).href);

const SKIP = canDrive ? false : 'needs Chrome and a Node with WebSocket';
before(async () => { if (canDrive) console.log(`# Chrome warm-up, ms per launch: ${(await warmChrome()).join(', ')}`); });

// how many patterns holding a ticket's id fn makes, through new RegExp or RegExp()
function patterns(id, fn) {
  const Real = globalThis.RegExp;
  let n = 0;
  const seen = (args) => { if (String(args[0]?.source ?? args[0]).includes(id)) n++; };
  globalThis.RegExp = new Proxy(Real, { construct: (T, args) => { seen(args); return new T(...args); }, apply: (T, self, args) => { seen(args); return T(...args); } });
  try { fn(); } finally { globalThis.RegExp = Real; }
  return n;
}

nodeTest('linkify makes its ticket pattern once per DATA, and again only when the tickets change', { skip: UNBUILT }, async (t) => {
  const W = await lib('lib', 'words-plain.js');
  const { esc } = await lib('lib', 'shell-page.js');
  const { wordsState } = await lib('views', 'words', 'state.js');
  const shell = { DATA: null, drafts: {}, PREVIEWS: {} };
  let prefixes = [];
  W.wireWords({ shell, wordsState, esc, permalinkPrefixes: () => prefixes, permalinkHead: () => 'overview' });
  const data = (...ids) => ({ tickets: ids.map((id) => ({ id, title: `Title of ${id}`, repo: 'home' })) });
  const link = (id) => `<a class="linkish" href="#ticket/${id}">Title of ${id}</a>`;
  await t.test('100 calls on one DATA make 1 pattern', () => {
    shell.DATA = data('ab-1', 'ab-12', 'cd-3');
    const out = [];
    assert.equal(patterns('ab\\-12', () => { for (let i = 0; i < 100; i++) out.push(W.linkify(`see ab-12 (${i})`)); }), 1, 'patterns made in 100 calls on one DATA');
    assert.deepEqual(out, Array.from({ length: 100 }, (_, i) => `see ${link('ab-12')} (${i})`));
  });
  await t.test('a new DATA, or a ticket added to the list in place, links the new ticket at once', () => {
    assert.equal(W.linkify('ef-5 and ab-12'), `ef-5 and ${link('ab-12')}`);
    // as many tickets as before, so only the list itself tells them apart
    shell.DATA = data('ef-5', 'ab-1', 'cd-3');
    assert.equal(W.linkify('ef-5 and ab-12'), `${link('ef-5')} and ab-12`);
    shell.DATA.tickets.push(...data('gh-7').tickets);
    assert.equal(W.linkify('gh-7'), link('gh-7'));
  });
  await t.test('a path that is no doc still has its ids linked, on one more pattern for all such calls', () => {
    shell.DATA = data('ab-1', 'ab-12');
    // a ref names it nowhere, so it is no doc; the plan name inside it is still a link's text
    const out = [];
    assert.equal(patterns('ab\\-12', () => { for (let i = 0; i < 100; i++) out.push(W.linkify('../x/o-20261201-100000000-supervisor.md, ab-12')); }), 2, 'the pattern, and the ids alone');
    assert.equal(new Set(out).size, 1);
    assert.match(out[0], /<a class="linkish" href="#observation\/o-20261201-100000000-supervisor">.*<\/a>\.md, <a class="linkish" href="#ticket\/ab-12">/);
  });
  await t.test('the permalink prefix, once known, is linked from the next call', () => {
    const at = 'http://127.0.0.1:4321/#board';
    assert.ok(!W.linkify(at).includes('data-permalink'));
    prefixes = ['http://127.0.0.1:4321/'];
    assert.ok(W.linkify(at).includes(`data-permalink href="${at}"`));
  });
});

const TICKETS = 1500, KEYS = 40, KEY_GAP_MS = 250, READ_MS = 3000, PAINT_MS = 100, TRIES = 5;
// Run in the page before its own script. /api/data: the first answer padded, then that same body to every read (so a
// read changes nothing, and the padding, kept as bytes, costs the page nothing later), every READ_MS. __more(fn): the next reads have fn
// applied. __keys: each key's time from its press to its paint. __long: when the last long task ended.
const INIT = `(() => {
  const si = window.setInterval, rf = window.fetch;
  window.setInterval = (f, ms, ...a) => si(f, ms === 10000 ? ${READ_MS} : ms, ...a);
  window.__sent = []; window.__reads = 0; window.__keys = []; window.__long = 0;
  let d = null, body = null;
  const bytes = () => { body = new TextEncoder().encode(JSON.stringify(d)); };
  const pad = () => {
    const at = d.generated_at, tid = (i) => 'ch-' + (1000 + i) + '-tidy-the-docs-of-part-' + i, id = (k, i) => k + '-20261201-' + (100000000 + i) + '-supervisor';
    for (let i = 0; i < ${TICKETS}; i++) d.tickets.push({ id: tid(i), title: 'Tidy part ' + i, feature: 'chores', component: 'ch', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['docs/**'], done_when: ['the docs check passes in CI'], notes: 'n', stage: 'ready', stages: {} });
    // as many records as the server sends (its caps)
    for (let i = 0; i < 40; i++) d.ooda.observations.push({ id: id('o', i), kind: 'note', subject: tid(i), detail: 'Seen in ' + tid(i * 3) + ', again', source: 'agent', severity: 2, valence: -1, created_by: 'supervisor', created_at: at });
    for (let i = 0; i < 200; i++) d.ooda.decisions.push({ id: id('d', i), at, who: 'supervisor', kind: 'decision', what: 'Merge ' + tid(i * 5) + ' first' });
    for (let i = 0; i < 60; i++) d.ooda.acts.push({ id: id('a', i), class: 'merge', what: 'merged ' + tid(i * 7), created_at: at, created_by: 'supervisor' });
  };
  window.__more = (fn) => { fn(d); bytes(); };
  window.fetch = async (u, o) => {
    if (String(u) === '/api/answer') { window.__sent.push(JSON.parse(o.body)); return new Promise(() => {}); }
    if (!String(u).startsWith('/api/data')) return rf(u, o);
    if (!d) { const r = await rf(u, o); if (!r.ok) return r; d = await r.json(); pad(); bytes(); }
    window.__reads++;
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json', date: new Date().toUTCString() } });
  };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long = e.startTime + e.duration; }).observe({ entryTypes: ['longtask'] });
  addEventListener('keydown', (e) => { const at = e.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => window.__keys.push(Math.round(performance.now() - at)); c.port2.postMessage(0); }); }, true);
})()`;

nodeTest('typing in a thread while /api/data is read, with 1,500 tickets', { skip: SKIP, timeout: 280000 }, async (t) => {
  const later = cleanup(t);
  const F = threadsFixture('thread-typing');
  later(() => F.done());
  const T = idOf(F.owner(['thread', 'new', 'Where do we start?']));
  F.sup(['thread', 'reply', T, 'Here, I think.']);
  const { dash, port } = await dashboardOnFreePort(F.old, F.env({}));
  later(() => dash.stop());
  const { p, soon } = await firstLoad(t, async () => {
    const chrome = await openChrome();
    later(() => chrome.close());
    const p = await chrome.newPage();
    later(() => p.close());
    await p.send('Page.enable');
    await p.send('Runtime.enable');
    await p.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT });
    await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/#overview?th=threads&t=${T}` });
    const soon = soonIn(p, 60000, () => dash.out());
    await soon(`document.readyState === 'complete' && typeof DATA === 'object' && DATA?.tickets.length >= ${TICKETS} && document.getElementById('tl-card')?.dataset.key === '${T}' && !!document.getElementById('tl-c-text')`, 'the thread open over 1,500 tickets');
    return { p, soon };
  });
  // the pages behind the thread: a change to any node of one that is hidden, by its id
  await p.ev(`(() => { window.__redrawn = []; for (const s of document.querySelectorAll('#board, #observations, #decisions-feed, #acts-feed')) new MutationObserver(() => { if (!s.getClientRects().length) window.__redrawn.push(s.id); }).observe(s, { childList: true, subtree: true, characterData: true }); })()`);
  assert.equal(await p.ev("document.querySelectorAll('#board, #observations, #decisions-feed, #acts-feed').length"), 4, 'the hidden pages watched');
  const FIELD = "document.getElementById('tl-c-text')";
  const reads = async (n) => { const at = await p.ev('window.__reads'); await soon(`window.__reads >= ${at + n}`, `${n} reads of /api/data`); };
  const quiet = () => soon('performance.now() - window.__long > 400', 'a quiet moment');
  const press = async () => {
    await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', text: 'a', windowsVirtualKeyCode: 65 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
  };

  await t.test('a read while a thread\'s field has the focus redraws no hidden page; focus leaving draws what came', async () => {
    await p.ev(`${FIELD}.focus()`);
    await press();
    await quiet();
    await p.ev('window.__was = DATA.tickets; window.__redrawn.length = 0');
    await reads(2);
    await quiet();
    assert.deepEqual(await p.ev('[...new Set(window.__redrawn)]'), [], 'hidden pages redrawn under the typing');
    // what a read brings waits for the field, and isn't lost
    await p.ev("window.__more((d) => { d.ooda.observations.push({ ...d.ooda.observations.at(-1), id: 'o-20261202-100000000-supervisor', detail: 'Came while typing' }); })");
    await reads(2);
    assert.equal(await p.ev("document.getElementById('observations').textContent.includes('Came while typing')"), false, 'held while the field has the focus');
    await p.ev(`${FIELD}.blur()`);
    await soon("document.getElementById('observations').textContent.includes('Came while typing')", 'the held read drawn once the focus left');
  });

  let Q;
  await t.test('a question asked in the thread while its field has the focus can be answered there, the words kept', async () => {
    await p.ev(`(() => { const f = ${FIELD}; f.focus(); f.value = 'half a thought'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    Q = idOf(F.sup(['thread', 'ask', T, '--reasons', 'missing-info', '--question', 'Tell the team?', '--choices', '[{"label":"Yes"},{"label":"No"}]', '--goal', F.goal, '--stake', '1', '--urgency', '1', '--off-subject', 'the thread settles it'])).match(/q-\S+/)[0];
    // the padded body is the page's own, so the question comes in it as the server would send it
    // (the server may answer first with the read it had)
    const q = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/api/data`)).json()).questions.find((x) => x.id === Q), 'the server lists the question');
    await p.ev(`window.__more((d) => { d.questions.push(${JSON.stringify(q)}); })`);
    await soon("document.getElementById('tl-c-qaback')?.hidden === false", 'Back to the question, beside the words being typed');
    assert.deepEqual(await p.ev(`[${FIELD}.value, document.activeElement?.id, document.getElementById('tl-c-turns').textContent.includes('Answer it in the Inbox')]`), ['half a thought', 'tl-c-text', false], 'the words and the focus kept, and the question not sent off to the Inbox');
    await p.click('#tl-c-qaback');
    await soon(`!!document.querySelector('#tl-c-bar #t-qa-${Q} input[data-pick="${Q}"][value="Yes"]')`, 'its choices, in the thread');
    await p.click('#t-qa-' + Q + ' [data-qa-chat]');
    await soon(`${FIELD}.getClientRects().length > 0`, 'the field again');
    await p.ev(`${FIELD}.value = ''`);
  });

  // The limit is a time, so a busy runner's stall could fail one run of keys: a run with every key in time passes, and
  // on a broken page no run has one, as each run spans at least three reads.
  await t.test(`${KEYS} keys, a read every ${READ_MS / 1000} s: each paints within ${PAINT_MS} ms`, async () => {
    const runs = [];
    for (let n = 0; n < TRIES; n++) {
      await p.ev(`${FIELD}.focus()`);
      await quiet();
      const from = await p.ev(`(() => { ${FIELD}.value = ''; window.__keys.length = 0; return window.__reads; })()`);
      const sent = [];
      for (let i = 0; i < KEYS; i++) { sent.push(press()); await new Promise((r) => setTimeout(r, KEY_GAP_MS)); }
      await Promise.all(sent);
      await soon(`window.__keys.length === ${KEYS}`, 'every key painted');
      const got = await p.ev(`({ keys: window.__keys, reads: window.__reads - ${from}, typed: ${FIELD}.value.length })`);
      assert.equal(got.typed, KEYS, 'every key typed');
      assert.ok(got.reads >= 3, `at least three reads under the typing, saw ${got.reads}`);
      runs.push(Math.max(...got.keys));
      t.diagnostic(`run ${n + 1}: slowest key ${runs.at(-1)} ms, ${got.reads} reads; all: ${got.keys.join(' ')}`);
      if (runs.at(-1) <= PAINT_MS) return;
    }
    assert.fail(`no run of ${KEYS} keys painted each within ${PAINT_MS} ms; the slowest key of each run: ${runs.join(', ')} ms`);
  });

  // last: its answer is never settled, so the page is left sending
  await t.test('a question reworded while the field has the focus: an answer pressed on the old words says so', async () => {
    const C = `#drawer [data-qcard="${Q}"]`;
    await p.ev(`${FIELD}.blur()`);
    await p.ev(`location.hash = '#overview?p=q/${Q}&th=threads&t=${T}'`);
    await soon(`!!document.querySelector('${C} input[data-pick]')`, 'the question in the side peek');
    // its record too: the peek is drawn again when /api/peek answers, with rows above the card, and a press aimed at the
    // choice before that lands on what slid under it (kit-2276)
    await soon("document.querySelector('#drawer-body .attrs')?.textContent.includes('Created')", "the question's record, drawn above its card");
    await quiet();
    await p.click(`${C} input[data-pick][value="Yes"]`);
    await p.click('#tl-c-text');
    await soon(`document.activeElement === ${FIELD} && !!document.querySelector('${C} input[data-pick][value="Yes"]:checked')`, 'the pick made, the focus back in the field');
    const old = await p.ev(`DATA.questions.find((q) => q.id === '${Q}').hash`);
    await p.ev(`window.__more((d) => { Object.assign(d.questions.find((q) => q.id === '${Q}'), { question: 'Tell the whole company?', hash: 'reworded' }); })`);
    await reads(2);
    const shown = await p.ev("`${location.hash} ${document.getElementById('drawer').textContent}`");
    assert.ok(shown.includes('Tell the team?') && !shown.includes('Tell the whole company?'), `the card still has the old words; the page shows: ${shown.slice(0, 400)}`);
    await p.click(`${C} [data-answer]`);
    await soon('window.__sent.length > 0', 'the answer sent');
    assert.deepEqual(await p.ev('window.__sent.map((x) => [x.id, x.seen])'), [[Q, old]], 'the answer carries the hash of the words it was given on');
  });
});

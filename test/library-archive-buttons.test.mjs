// Archive and Restore on a Library card (kit-2186, ARCHIVE-S1 and S2), on a page whose /api/data is patched
// (libraryFixture) and whose POST /api/artifact/archive answers from the page (ROUTE), for what a real server can't be made
// to do on cue: which cards have a button, a refusal, a second press, an early Undo, the menu's words, an archived card's
// words, a view-only person, and the menu as drawn. The presses on a real server are in library-archive-buttons.server.test.mjs.
// In real headless Chrome (skipped where it can't run).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dataPatchInit, libraryFixture } from './lib/kit.mjs';
import './lib/chrome.mjs';
import { CHROME, FILE, art, idsAre, itemsOf, libraryOn, liveThumb, servedOf } from './lib/dashboard-library-fixture.mjs';

const J = JSON.stringify;
const MOVES = 'Moves it to the Archived tab. Nothing is deleted.';
const MOVES_PUBLIC = 'Moves it to the Archived tab. Nothing is deleted, and its public link keeps working.';
const DRAFT = 'A draft can be archived once it lands.';
const VIEW_ONLY = 'View only: you can look, but not change anything';
const item = (slug) => `artifact:${slug}`;
// a card's ⋯ group: its button as [label, disabled] (null for none) and its words; null for a card with no group
const GROUP = (el) => `((c) => { const g = c?.querySelector('.card-head details.menu .lib-menu-arch'); if (!g) return null; const b = g.querySelectorAll('button'); return { buttons: [...b].map((x) => [x.textContent, x.disabled]), words: [...g.querySelectorAll('span')].map((x) => x.textContent) }; })(${el})`;
const ARCHIVED_N = "(document.querySelector('#lib-tabs [data-tab=archived] .n')?.textContent ?? null)";
const TOAST = "(document.querySelector('.toast:not(.out) .tt')?.textContent.replace(/\\s+/g, ' ').trim() ?? null)";
const FLASH = "flashState().list().filter((e) => e.key.startsWith('press:archive:')).map((e) => `${e.text} ${e.detail}`.trim())";
// a real press of a card's button, its ⋯ opened first
async function pressOn({ p, soon }, slug, name) {
  const c = `[data-lib-id="${item(slug)}"]`;
  await soon(`!!document.querySelector('${c}')`, `${slug}: its card`);
  if (!(await p.ev(`document.querySelector('${c} details.menu').open`))) await p.click(`${c} details.menu > summary`);
  await soon(`document.querySelector('${c} details.menu').open`, `${slug}: its ⋯ open`);
  await p.click(`${c} [data-lib-${name}]`);
}
const undo = async ({ p, soon }, words) => {
  await soon(`${TOAST} === ${J(`${words} · Undo`)}`, `the toast: ${words}, with Undo`);
  await p.click('.toast [data-toast="undo"]');
};

// One dashboard and one page for the tests below; each gives the page its own fixture.
// ROUTE: the archive route in the page: each press is kept in __sent and waits for __answer(answer): 'ok' does what the
// server would (the next /api/data has it), anything else is [status, body].
const ROUTE = `(() => {
  const f = window.fetch;
  window.__sent = []; window.__waiting = []; window.__reads = []; window.__held = []; window.__reports = [];
  window.fetch = async (u, o) => {
    const url = String(u && u.url ? u.url : u);
    // a read of /api/data says what is archived as it begins (dataPatchInit fills it in as it lands).
    // The next ones, as __reads lists them: { fail }, { archived: [slug, bool] } (an old copy, marked stale
    // as the server marks one), { hold } (either kind, what it says fixed now, landing when __held's is called)
    if (url.startsWith('/api/data')) {
      const how = window.__reads.shift() ?? {}, library = structuredClone(window.__fx.library);
      if (how.fail) return new Response('{"error":"no"}', { status: 500 });
      const r = await f(u, o), d = JSON.parse(await r.text()), headers = new Headers(r.headers);
      d.library = library;
      if (how.archived) {
        const [slug, archived] = how.archived;
        for (const x of d.library.artifacts) if (x.slug === slug && x.at === 'main') { if (archived) x.archived = { at: new Date().toISOString(), by: 'owner', goal: null, via: 'owner' }; else delete x.archived; }
        headers.set('x-devteam-stale', 'true');
      }
      const text = JSON.stringify(d);
      if (how.hold) await new Promise((go) => window.__held.push(go));
      return new Response(text, { status: 200, headers });
    }
    // what the page reports to the operator, sent on as it is
    if (url === '/api/action-failure') { const b = JSON.parse(o.body); window.__reports.push([b.action, b.status ?? b.message, b.id]); }
    if (!url.startsWith('/api/artifact/archive')) return f(u, o);
    const slug = new URL(url, location.href).searchParams.get('slug'), { archived } = JSON.parse(o.body);
    window.__sent.push([slug, archived]);
    const a = await new Promise((r) => window.__waiting.push(r));
    if (a === 'cut') throw new TypeError('Failed to fetch');
    if (a !== 'ok') return new Response(JSON.stringify(a[1]), { status: a[0], headers: { 'content-type': 'application/json' } });
    for (const x of window.__fx.library.artifacts) if (x.slug === slug && x.at === 'main') { if (archived) x.archived = { at: new Date().toISOString(), by: 'owner', goal: null, via: 'owner' }; else delete x.archived; }
    return new Response(JSON.stringify({ ok: true, archived }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  window.__answer = (a) => { const r = window.__waiting.shift(); if (r) r(a); return !!r; };
})();`;
let shared = null, script = null, turn = 0;
const closers = [];
// when the file ends: the page and its dashboard, then the file's one Chrome
after(async () => { try { for (const f of closers.reverse()) await f(); } finally { await FILE.chrome?.close(); } });
async function on(fx, { width = 1440, scheme = 'light' } = {}) {
  shared ??= libraryOn({ after: (f) => closers.push(f) }, { spare: liveThumb(libraryFixture()) });
  const s = await shared;
  if (script) await s.p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
  script = (await s.p.send('Page.addScriptToEvaluateOnNewDocument', { source: `${dataPatchInit(fx.patch)}\nif (window === top && location.protocol.startsWith('http') && sessionStorage.getItem('test-turn') !== '${++turn}') { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('test-turn', '${turn}'); }\n${ROUTE}` })).identifier;
  await s.p.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await s.p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
  return s;
}
const AT = '2026-12-02T10:00:00.000Z';
const archive = (fx, slug, rec) => { fx.patch.library.artifacts.find((a) => a.slug === slug && a.at === 'main').archived = { at: AT, by: 'supervisor', goal: null, via: 'supervisor', ...rec }; };
const idsOf = (fx, tab) => itemsOf(fx.patch).items.filter((x) => !!x.archived === (tab === 'archived')).map((x) => x.id);

test('only a card that shows a landed artifact has a button: a draft, a preview, a link and a review page have none', { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { ids } = fx;
  archive(fx, ids.docs);
  const s = await on(fx);
  await s.go('#library');
  await s.soon(idsAre(idsOf(fx, 'current')), 'the Library tab');
  const { items } = itemsOf(fx.patch);
  const seen = {};
  for (const x of items.filter((i) => !i.archived)) {
    const g = await s.p.ev(GROUP(`document.querySelector('[data-lib-id="${x.id}"]')`));
    const want = !x.art ? null : x.art.at === 'main' ? 'Archive' : 'draft';
    assert.deepEqual(want === null ? g : [g.buttons, want === 'draft' ? g.words : []], want === null ? null : want === 'draft' ? [[], [DRAFT]] : [[['Archive', false]], []], x.id);
    assert.equal(await s.p.ev(`document.querySelectorAll('[data-lib-id="${x.id}"] :is([data-lib-archive], [data-lib-restore])').length`), want === 'Archive' ? 1 : 0, x.id);
    seen[x.art ? want : x.kind] = true;
  }
  assert.deepEqual(Object.keys(seen).sort(), ['Archive', 'draft', 'link', 'preview', 'review'], 'one of each kind was looked at');
  await s.go('#library/archived');
  await s.soon(idsAre([item(ids.docs)]), 'the Archived tab');
  assert.deepEqual(await s.p.ev(GROUP(art(ids.docs))), { buttons: [['Restore', false]], words: [] }, 'an archived card: Restore alone');
  assert.deepEqual(await s.p.ev('window.__errors'), []);
});

test("a refused press puts the card back and shows the route's words; the card moves before the answer, and a second press sends nothing", { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { docs, diagram } = fx.ids;
  archive(fx, diagram);
  const s = await on(fx);
  const { p, soon, go } = s;
  await go('#library');
  const here = idsOf(fx, 'current'), gone = here.filter((x) => x !== item(docs));
  await soon(idsAre(here), 'the Library tab');
  await pressOn(s, docs, 'archive');
  await soon(`${idsAre(gone)} && ${ARCHIVED_N} === '2'`, 'moved, with no answer yet');
  assert.equal(await p.ev(TOAST), null, 'nothing said yet');
  // on the other tab its Restore waits for the answer
  await p.click('#lib-tabs [data-tab="archived"]');
  await soon(`!!${art(docs)}`, 'on the Archived tab');
  assert.deepEqual(await p.ev(GROUP(art(docs))), { buttons: [['Restore', true]], words: [] }, 'its Restore waits');
  await p.ev(`(() => { const b = ${art(docs)}.querySelector('[data-lib-restore]'); b.disabled = false; b.click(); b.click(); })()`);
  assert.deepEqual(await p.ev('window.__sent'), [[docs, true]], 'one request');
  await p.click('#lib-tabs [data-tab="current"]');
  await soon(idsAre(gone), 'back on the Library tab');
  const words = 'This artifact is being archived or restored already. Try again in a moment.';
  // the read after the refusal is held: the card is back by the refusal itself, not by what a read says
  assert.equal(await p.ev(`(() => { window.__reads = [{ hold: true }]; return window.__answer([409, { why: 'busy', words: ${J(words)} }]); })()`), true);
  await soon(`${idsAre(here)} && ${ARCHIVED_N} === '1'`, 'the card is back');
  assert.deepEqual(await p.ev(FLASH), [`Not saved: ${words}`], "the route's words");
  assert.deepEqual(await p.ev(GROUP(art(docs))), { buttons: [['Archive', false]], words: [MOVES] }, 'it can be pressed again');
  await soon('window.__held.length === 1', 'the read after the refusal, held');
  await p.ev('window.__held.shift()()');
  // two presses in one task: the card gone within it, by no poll, and one request; its yes clears the failure
  assert.deepEqual(await p.ev(`(() => { const b = ${art(docs)}.querySelector('[data-lib-archive]'); b.click(); b.click(); return [!!${art(docs)}, ${ARCHIVED_N}]; })()`), [false, '2'], 'moved as it is pressed');
  assert.deepEqual(await p.ev('window.__sent'), [[docs, true], [docs, true]], 'one more request for two presses');
  // done, and the read after it still under way with an old copy: no read has the press yet
  await p.ev(`(() => { window.__reads = ${J([{ hold: true, archived: [docs, false] }])}; window.__answer('ok'); })()`);
  await soon(`${TOAST} === 'Archived · Undo' && ${idsAre(gone)}`, 'archived');
  assert.deepEqual(await p.ev(FLASH), [], 'the failure is cleared');
  // an Undo refused before any read has the press: the card stays where that press put it
  await undo(s, 'Archived');
  await soon(idsAre(here), 'Undo moves it back');
  await p.ev(`window.__answer([409, { why: 'busy', words: ${J(words)} }])`);
  await soon(`${FLASH}.length === 1`, 'the Undo refused');
  assert.deepEqual(await p.ev(`[!!${art(docs)}, ${ARCHIVED_N}]`), [false, '2'], 'the Undo refused: still archived');
  // Restore refused, then with no answer at all: the card stays archived each time
  await go('#library/archived');
  await soon(idsAre([item(diagram)]), 'the Archived tab, as a fresh page has it');
  for (const [answer, said] of [[[409, { why: 'failed', words: "That didn't go through." }], "Not saved: That didn't go through."], ['cut', 'Not saved: no answer came back. Reload the page to see where this artifact is now.'], [[403, null], 'Not saved: the server answered 403']]) {
    await pressOn(s, diagram, 'restore');
    await soon(idsAre([]), 'moved');
    await p.ev(`window.__answer(${J(answer)})`);
    await soon(`${idsAre([item(diagram)])} && ${J(J([said]))} === JSON.stringify(${FLASH})`, said);
  }
  assert.deepEqual(await p.ev('window.__reports'), [409, 'no answer from the server', 403].map((x) => ['artifact-archive', x, diagram]), 'each reported, by status and slug');
  // the flash's Open is the artifact's side peek; the bar lists it with the broken artifact's flash, once opened
  const { title } = fx.patch.library.artifacts.find((a) => a.slug === diagram && a.at === 'main');
  await p.click('#flashes [data-fl="list"]');
  await soon(`!!document.querySelector('#flashes [data-key="press:archive:${diagram}"] [data-fl="run"]')`, 'the refusal in the list');
  await p.click(`#flashes [data-key="press:archive:${diagram}"] [data-fl="run"]`);
  await soon(`!document.getElementById('drawer').hidden && document.getElementById('drawer').textContent.includes(${J(title)})`, 'Open: its side peek');
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test('an Undo pressed before any read has the first press holds: a read begun earlier, a failed one or an old copy never moves the card back', { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { docs } = fx.ids;
  const s = await on(fx);
  const { p, soon, go } = s;
  const here = idsOf(fx, 'current'), gone = here.filter((x) => x !== item(docs));
  const hold = { hold: true }, fail = { fail: true }, old = (archived) => ({ archived: [docs, archived] });
  // the reads after Archive's answer, and those after its Undo's. Each list ends in a held one: every read before it has
  // been drawn by then, and no poll reads anything else
  for (const [what, first, then] of [
    ['a read begun after Archive lands after the Undo is confirmed', [hold], [hold]],
    ['old copies: from before both presses, then from between them', [old(false), hold], [old(false), old(false), old(true), hold]],
    ['a failed read and a redraw, then an old copy from between them', [{ ...hold, ...old(false) }], [fail, { ...hold, ...old(true) }, hold]],
  ]) {
    await go('#library');
    await soon(idsAre(here), what);
    await pressOn(s, docs, 'archive');
    await soon(`window.__waiting.length === 1 && ${idsAre(gone)}`, `${what}: archived`);
    await p.ev(`(() => { window.__reads = ${J(first)}; window.__answer('ok'); })()`);
    await soon("window.__held.length === 1", `${what}: a read under way`);
    await undo(s, 'Archived');
    await soon(`window.__waiting.length === 1 && ${idsAre(here)}`, `${what}: undone`);
    await p.ev(`(() => { window.__reads = ${J(then)}; window.__answer('ok'); })()`);
    await soon(`${TOAST} === 'Restored · Undo'`, `${what}: the Undo is confirmed`);
    const holds = 1 + then.filter((x) => x.hold).length;
    for (let n = 1; n <= holds; n++) {
      await soon(`window.__held.length === ${n}`, `${what}: held read ${n}`);
      assert.equal(await p.ev(idsAre(here)), true, `${what}: the card stays (held read ${n})`);
      // a redraw of what the page has, as any other press makes it, then the held read lands
      await p.ev(`(() => { redrawNow(); window.__held[${n - 1}](); })()`);
    }
    // and once a read has it, the page follows the data again: archived elsewhere, the card goes
    await p.ev(`(() => { window.__fx.library.artifacts.find((x) => x.slug === ${J(docs)} && x.at === 'main').archived = ${J({ at: AT, by: 'supervisor', goal: null, via: 'supervisor' })}; })()`);
    await soon(idsAre(gone), `${what}: archived elsewhere`);
  }
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test("an old toast's Undo does nothing once the card has moved on, and the page's own reload waits for a press and its refusal", { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { docs } = fx.ids;
  const s = await on(fx);
  const { p, soon, go } = s;
  const here = idsOf(fx, 'current');
  await go('#library');
  await pressOn(s, docs, 'archive');
  // SENDING and a press: flash key are two of the signs an updated page waits on before it reloads (views/data/boot.ts, unsent)
  await soon('window.__waiting.length === 1 && window.SENDING === 1', 'the page knows a press is on its way');
  await p.ev("window.__answer('ok')");
  await soon(`${TOAST} === 'Archived · Undo' && window.SENDING === 0`, 'archived');
  await p.ev('window.__old = toastState().current().undo.run');
  await p.click('#lib-tabs [data-tab="archived"]');
  await soon(idsAre([item(docs)]), 'on the Archived tab');
  await pressOn(s, docs, 'restore');
  await soon('window.__waiting.length === 1', 'its Restore pressed');
  await p.ev("window.__answer('ok')");
  await soon(`window.__waiting.length === 0 && ${idsAre([])}`, 'restored');
  await p.click('#lib-tabs [data-tab="current"]');
  await soon(idsAre(here), 'back on the Library tab');
  const sent = await p.ev('window.__sent.length');
  await p.ev('window.__old()');
  assert.deepEqual(await p.ev(`[window.__sent.length, ${FLASH}, ${idsAre(here)}]`), [sent, [], true], 'nothing sent, nothing said, nothing moved');
});

test('the menu says nothing is deleted, and that a public link keeps working only when the artifact is published', { ...CHROME, timeout: 120000 }, async (t) => {
  // off the box: published as the log says
  const fx = libraryFixture();
  const { ids } = fx;
  const s = await on(fx);
  await s.go('#library');
  await s.soon(idsAre(idsOf(fx, 'current')), 'the Library tab');
  const words = async (p, slug) => (await p.ev(GROUP(art(slug)))).words;
  assert.deepEqual(await words(s.p, ids.docs), [MOVES], 'never published');
  assert.deepEqual(await words(s.p, ids.public), [MOVES_PUBLIC], 'published');
  assert.deepEqual(await words(s.p, ids.broken), [MOVES], 'a broken one, which has a button too');
  // on the box: public as the box serves it; one recorded but not live has no link that works
  const box = await libraryOn(t, { box: servedOf(ids), spare: liveThumb(fx), init: dataPatchInit(fx.patch) });
  await box.go('#library');
  await box.soon(`!!${art(ids.notLive)} && !!PUBLIC`, 'the box');
  assert.deepEqual(await words(box.p, ids.public), [MOVES_PUBLIC], 'live on the box');
  assert.deepEqual(await words(box.p, ids.notLive), [MOVES], 'recorded, not live');
  assert.deepEqual(await words(box.p, ids.docs), [MOVES], 'never published, on the box');
});

test('an archived card says how it was archived and when, by each via of the contract', { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { ids } = fx;
  // the vias as the contract lists them: a new one there needs its words here
  const md = fs.readFileSync(new URL('./contracts/artifact-archive.md', import.meta.url), 'utf8');
  const vias = [...md.matchAll(/^Example `via-([a-z]+)`:/gm)].map((m) => m[1]).sort();
  const WORDS = { cleanup: 'Archived by the cleanup job', goal: 'Archived when its goal was met', owner: 'Archived by hand', supervisor: 'Archived by the supervisor' };
  assert.deepEqual(vias, Object.keys(WORDS));
  const by = { [ids.docs]: 'owner', [ids.diagram]: 'goal', [ids.noKind]: 'cleanup', [ids.noGoal]: 'supervisor', [ids.slow]: 'by-a-robot' };
  for (const [slug, via] of Object.entries(by)) archive(fx, slug, { via });
  const s = await on(fx);
  await s.go('#library/archived');
  await s.soon(idsAre(idsOf(fx, 'archived')), 'the archived');
  const said = (slug) => s.p.ev(`[...${art(slug)}.querySelectorAll('.lib-body .lib-meta')].map((e) => e.textContent).filter((x) => /^Archived/.test(x))`);
  const at = await s.p.ev(`when(${J(AT)})`);
  assert.match(at, /Dec 2/);
  for (const [slug, via] of Object.entries(by)) assert.deepEqual(await said(slug), [`${WORDS[via] ?? WORDS.supervisor}, ${at}`], via);
  await s.go('#library');
  await s.soon(idsAre(idsOf(fx, 'current')), 'the Library tab');
  assert.equal(await s.p.ev("[...document.querySelectorAll('#lib-grid .lib-meta')].filter((e) => /^Archived/.test(e.textContent)).length"), 0, 'none on a card that is not');
});

test("a view-only person's press on either button writes nothing and says why", { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { docs, diagram } = fx.ids;
  archive(fx, diagram);
  fx.patch.viewer = { level: 'view' };
  const s = await on(fx);
  const { p, soon, go } = s;
  for (const [hash, slug, name] of [['#library', docs, 'archive'], ['#library/archived', diagram, 'restore']]) {
    const shown = idsOf(fx, name === 'archive' ? 'current' : 'archived');
    for (const how of ['a click', 'Enter']) {
      await go(hash);
      await soon(`document.body.classList.contains('view-only') && ${idsAre(shown)}`, `${hash}, view only`);
      if (how === 'a click') await pressOn(s, slug, name);
      else { await p.ev(`(() => { const c = ${art(slug)}; c.querySelector('details.menu').open = true; c.querySelector('[data-lib-${name}]').focus(); })()`); await p.key('Enter'); }
      await soon(`document.getElementById('view-only-toast')?.textContent === ${J(VIEW_ONLY)}`, `${name}, ${how}: the usual words`);
      assert.deepEqual(await p.ev(`[window.__sent, ${idsAre(shown)}, ${TOAST}]`), [[], true, null], `${name}, ${how}: nothing sent, nothing moved`);
      assert.equal(await p.ev(`getComputedStyle(${art(slug)}.querySelector('[data-lib-${name}]')).opacity`), '0.45', `${name}: greyed`);
    }
  }
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test("the menu as drawn, light and dark, wide and at 390: the button then its words, last in the ⋯, nothing over anything", { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const { ids } = fx;
  archive(fx, ids.diagram);
  const colours = new Set();
  for (const width of [1280, 390]) for (const scheme of ['light', 'dark']) {
    const s = await on(fx, { width, scheme });
    const { p, soon, go } = s;
    for (const [hash, slug, texts] of [['#library', ids.public, ['Archive', MOVES_PUBLIC]], ['#library/archived', ids.diagram, ['Restore']]]) {
      if (hash === '#library') await go(hash); else await p.ev(`void (location.hash = '${hash}')`);
      await soon(`!!${art(slug)} && document.fonts.status === 'loaded'`, `${slug}: its card`);
      await p.click(`[data-lib-id="${item(slug)}"] details.menu > summary`);
      await soon(`${art(slug)}.querySelector('details.menu').open`, 'its ⋯ open');
      const at = `${width} ${scheme} ${hash}`;
      const m = await p.ev(`(() => {
        const pop = ${art(slug)}.querySelector('details.menu > .pop'), g = pop.querySelector('.lib-menu-arch'), R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
        // every item of the menu, each a leaf of its own
        const items = [...pop.querySelectorAll('.kv > *, button, a, span.small')].filter((e) => e.getClientRects().length);
        const b = g.querySelector('button'), r = b.getBoundingClientRect();
        return { last: pop.lastElementChild === g, texts: [...g.children].map((e) => e.textContent), pop: R(pop), items: items.map((e) => ({ text: e.textContent.slice(0, 30), cut: e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline', ...R(e) })),
          top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b, vw: document.documentElement.clientWidth, sideways: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth, colour: getComputedStyle(pop).backgroundColor };
      })()`);
      assert.deepEqual([m.last, m.texts, m.top, m.sideways], [true, texts, true, 0], at);
      assert.ok(m.pop.l >= 0 && m.pop.r <= m.vw, `${at}: the menu is in the window (${J(m.pop)})`);
      for (const [i, a] of m.items.entries()) {
        assert.ok(!a.cut && a.l >= m.pop.l && a.r <= m.pop.r && a.b <= m.pop.b, `${at}: ${a.text} is whole and inside the menu`);
        for (const b of m.items.slice(i + 1)) assert.ok(a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5, `${at}: ${J(a.text)} and ${J(b.text)} overlap`);
      }
      colours.add(m.colour);
    }
  }
  assert.equal(colours.size, 2, 'dark is drawn in its own colours');
});

test('Upkeep names the cleanup job Cleanup', { ...CHROME, timeout: 120000 }, async () => {
  const fx = libraryFixture();
  const row = { every: '7d', last_at: null, next_at: null, due: false, note: 'Offers to archive pages whose work has shipped.', setting: null };
  fx.patch.upkeep = { recurring: { entries: [], builtin: [{ name: 'retro', ...row }, { name: 'cleanup', ...row }], proposals: [] } };
  const s = await on(fx);
  await s.go('#jobs');
  await s.soon("/Retro/.test(document.querySelector('main').innerText)", 'the Built in table');
  assert.deepEqual(await s.p.ev("[...document.querySelectorAll('main tbody tr')].map((r) => r.cells[0].textContent.trim()).filter((x) => /^(retro|cleanup)$/i.test(x))"), ['Retro', 'Cleanup']);
});

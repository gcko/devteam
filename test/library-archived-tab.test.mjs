// The Library's Archived tab (kit-2185): two tabs, Library and Archived with its count, each a head of its own
// (#library, #library/archived); each holds only its own items, narrowed by Kind and Goal; an old
// #library?kind=archived link opens the Archived tab; the sidebar's count and the broken-artifact flash are what they
// were; what an empty tab says; the bar beside Progress's, light and dark, wide and narrow; the arrow keys; and
// another person's face on the tab they are on. The page in real headless Chrome over a real dashboard on a bare
// project whose /api/data is patched in the page (skipped where Chrome can't run).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { dataPatchInit, libraryFixture } from './lib/kit.mjs';
import './lib/chrome.mjs';
import { CHROME, FILE, IDS, ctl, idsAre, itemsOf, libraryOn, liveThumb, pick } from './lib/dashboard-library-fixture.mjs';

const HOUR = 36e5;
const TABS = "[...document.querySelectorAll('#lib-tabs [role=tab]')].map((b) => [b.dataset.tab, b.firstChild.textContent.trim(), b.querySelector('.n')?.textContent ?? null, b.getAttribute('aria-selected')])";
const tabsAre = (xs) => `JSON.stringify(${TABS}) === ${JSON.stringify(JSON.stringify(xs))}`;
const ON = (n) => [['current', 'Library', null, 'true'], ['archived', 'Archived', n, 'false']];
const ARCH_ON = (n) => [['current', 'Library', null, 'false'], ['archived', 'Archived', n, 'true']];
const SAID = "(document.querySelector('#lib-grid > .empty')?.textContent.trim() ?? null)";
const NOTHING_ARCHIVED = 'Nothing archived. Archive a page from the menu on its card.';
const NO_MATCH = 'Nothing matches these filters.';
const FLASHES = "flashState().list().filter((e) => e.key.startsWith('library:')).map((e) => e.key)";

// libraryFixture() with these landed rows archived; arch: the item ids archived, in the grid's order
function fixture(slugsOf) {
  const fx = libraryFixture();
  const slugs = slugsOf(fx.ids);
  const at = new Date(Date.now() - HOUR).toISOString();
  for (const a of fx.patch.library.artifacts) if (a.at === 'main' && slugs.includes(a.slug)) a.archived = { at, by: 'supervisor', goal: null };
  const { items } = itemsOf(fx.patch);
  const arch = items.map((x) => x.id).filter((id) => slugs.includes(id.replace(/^artifact:/, '')));
  assert.equal(arch.length, slugs.length, 'every slug named is an item');
  return { ...fx, items, arch, active: items.map((x) => x.id).filter((id) => !arch.includes(id)) };
}
// One dashboard and one page for the file (a dashboard a test is most of a test's time): each test gives the page its
// own fixture, by the script every new document runs, and starts with nothing remembered
let shared = null, script = null, turn = 0;
const closers = [];
// when the file ends: the page and its dashboard, then the file's one Chrome
after(async () => { try { for (const f of closers.reverse()) await f(); } finally { await FILE.chrome?.close(); } });
async function on(fx, { width = 1440, init = '' } = {}) {
  shared ??= libraryOn({ after: (f) => closers.push(f) }, { spare: liveThumb(libraryFixture()) });
  const { p, soon, go } = await shared;
  if (script) await p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
  script = (await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `${dataPatchInit(fx.patch)}\nif (window === top && location.protocol.startsWith('http') && sessionStorage.getItem('test-turn') !== '${++turn}') { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('test-turn', '${turn}'); }\n${init}` })).identifier;
  await p.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  await p.send('Emulation.setEmulatedMedia', { features: [] });
  return { p, soon, go };
}
const two = (ids) => [ids.diagram, ids.docs];
// the fixture's own words for what a Kind and a Goal keep, not the code under test
const keepOf = (fx, ids, { kind, goal } = {}) => fx.items.filter((x) => ids.includes(x.id) && (!kind || x.kind === kind) && (!goal || x.goals.includes(goal))).map((x) => x.id);

test('two tabs, Library and Archived with its count; each an address of its own, and Back returns', { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const { p, soon, go } = await on(fx);
  await go('#library');
  await soon(tabsAre(ON('2')), 'Library shown, Archived with 2');
  await soon(idsAre(fx.active), 'the Library tab: every item but the archived');
  await p.click('#lib-tabs [data-tab="archived"]');
  await soon("location.hash === '#library/archived'", 'the Archived tab in the address');
  await soon(tabsAre(ARCH_ON('2')), 'Archived shown');
  await soon(idsAre(fx.arch), 'only the archived items');
  assert.equal(await p.ev('document.activeElement.dataset.tab'), 'archived', 'focus on the tab picked');
  await p.ev('history.back()');
  await soon(`location.hash === '#library' && ${tabsAre(ON('2'))} && ${idsAre(fx.active)}`, 'Back: the Library tab');
  await go('#library/archived');
  await soon(`${tabsAre(ARCH_ON('2'))} && ${idsAre(fx.arch)}`, 'the address opens the Archived tab');
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test('Kind and Goal narrow both tabs, kept from one to the other; Kind has no Archived', { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const { ids } = fx;
  const { p, soon, go } = await on(fx);
  await go('#library/archived');
  await soon(idsAre(fx.arch), 'the archived items');
  const KINDS = [['', 'All kinds'], ['mock', 'Mock'], ['diagram', 'Diagram'], ['docs', 'Docs'], ['review', 'Review page'], ['preview', 'Preview'], ['link', 'Link']];
  assert.deepEqual(await p.ev(`[...${ctl('kind')}.options].map((o) => [o.value, o.textContent])`), KINDS, 'Kind on the Archived tab');
  await pick(p, 'kind', 'docs');
  await soon("location.hash === '#library/archived?kind=docs'", 'the kind, on the same tab');
  await soon(idsAre([`artifact:${ids.docs}`]), 'the archived docs alone');
  assert.equal(await p.ev("document.querySelector('#lib-tabs [data-tab=archived] .n').textContent"), '2', 'the count is of the tab, not of the filter');
  await p.click('#lib-tabs [data-tab="current"]');
  await soon("location.hash === '#library?kind=docs'", 'the kind kept on the Library tab');
  await soon(idsAre(keepOf(fx, fx.active, { kind: 'docs' })), 'the docs not archived');
  assert.deepEqual(await p.ev(`[...${ctl('kind')}.options].map((o) => [o.value, o.textContent])`), KINDS, 'Kind on the Library tab');
  await pick(p, 'kind', '');
  await pick(p, 'goal', ids.goal2);
  await soon(`location.hash === ${JSON.stringify(`#library?goal=${ids.goal2}`)}`, 'the goal alone');
  await soon(idsAre(keepOf(fx, fx.active, { goal: ids.goal2 })), "goal2's items not archived");
  await p.click('#lib-tabs [data-tab="archived"]');
  await soon(`location.hash === ${JSON.stringify(`#library/archived?goal=${ids.goal2}`)}`, 'the goal kept on the Archived tab');
  await soon(idsAre([`artifact:${ids.diagram}`]), "goal2's archived");
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test('an old kind=archived link opens the Archived tab, its goal kept; a remembered Archived opens the Library', { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const { ids } = fx;
  const { p, soon, go } = await on(fx);
  await go('#library?kind=archived');
  await soon(`location.hash === '#library/archived' && ${idsAre(fx.arch)}`, 'the Archived tab, the address put right');
  assert.equal(await p.ev('history.state.page'), '#library/archived', "the entry's stamp put right too");
  assert.equal(await p.ev(`${ctl('kind')}.value`), '', 'All kinds');
  await go(`#library?goal=${ids.goal1}&kind=archived`);
  await soon(`location.hash === ${JSON.stringify(`#library/archived?goal=${ids.goal1}`)} && ${idsAre([`artifact:${ids.docs}`])}`, 'with a goal: the goal kept');
  // Archived remembered as a Kind by a page from before: dropped, the goal beside it kept
  await p.ev(`localStorage.setItem('devteam.board.filters', JSON.stringify({ kind: 'archived', goal: ${JSON.stringify(ids.goal2)} })); void 0`);
  await go('#library');
  await soon(`location.hash === ${JSON.stringify(`#library?goal=${ids.goal2}`)}`, 'the goal remembered, Archived dropped');
  await soon(idsAre(keepOf(fx, fx.active, { goal: ids.goal2 })), 'the Library tab');
  await p.ev("localStorage.setItem('devteam.board.filters', JSON.stringify({ kind: 'archived' })); void 0");
  await go('#library');
  await soon(`${idsAre(fx.active)} && location.hash === '#library'`, 'Archived alone remembered: the Library tab, no filter');
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test("the sidebar's count leaves the archived out, the same on either tab", { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const { p, soon, go } = await on(fx);
  const count = String(fx.items.filter((x) => (x.art || x.preview) && !fx.arch.includes(x.id)).length);
  for (const [hash, shown] of [['#library', fx.active], ['#library/archived', fx.arch]]) {
    await go(hash);
    await soon(idsAre(shown), `${hash}: its items`);
    assert.equal(await p.ev("document.getElementById('n-library').textContent"), count, `${hash}: the sidebar's count`);
  }
  assert.deepEqual(await p.ev('window.__errors'), []);
});

test('a broken artifact flashes on either tab, and an archived one on neither', { ...CHROME, timeout: 120000 }, async () => {
  for (const broken of [true, false]) {
    const fx = fixture((ids) => [...two(ids), ...(broken ? [ids.broken] : [])]);
    const { p, soon, go } = await on(fx);
    for (const [hash, shown] of [['#library', fx.active], ['#library/archived', fx.arch]]) {
      await go(hash);
      await soon(idsAre(shown), `${hash}: its items`);
      assert.deepEqual(await p.ev(FLASHES), broken ? [] : [`library:${fx.ids.broken}`], `${hash}: ${broken ? 'an archived broken artifact flashes nothing' : 'the broken artifact flashes'}`);
    }
    assert.deepEqual(await p.ev('window.__errors'), []);
  }
});

test('an empty tab says what it is: nothing archived, nothing matching, or None', { ...CHROME, timeout: 120000 }, async () => {
  const none = fixture(() => []);
  {
    const { p, soon, go } = await on(none);
    await go('#library/archived');
    await soon(`${SAID} === ${JSON.stringify(NOTHING_ARCHIVED)}`, 'nothing archived, and where Archive is');
    await soon(tabsAre(ARCH_ON(null)), 'no count');
    // a filter can't be why: nothing is archived at all
    await pick(p, 'kind', 'docs');
    await soon("location.hash === '#library/archived?kind=docs'", 'a kind picked');
    assert.equal(await p.ev(SAID), NOTHING_ARCHIVED, 'still nothing archived');
    assert.deepEqual(await p.ev('window.__errors'), []);
  }
  const fx = fixture(two);
  const { p, soon, go } = await on(fx);
  await go('#library/archived?kind=mock');
  await soon(`${SAID} === ${JSON.stringify(NO_MATCH)}`, 'no archived mock: nothing matches');
  const [kind, goal] = ['mock', 'diagram', 'docs', 'review', 'preview', 'link'].flatMap((k) => [fx.ids.goal1, fx.ids.goal2].map((g) => [k, g])).find(([k, g]) => !keepOf(fx, fx.active, { kind: k, goal: g }).length);
  await go(`#library?kind=${kind}&goal=${goal}`);
  await soon(`${SAID} === ${JSON.stringify(NO_MATCH)}`, 'the Library tab: nothing matches');
  // from one empty tab to an empty other, the words change with it
  const bare = fixture(() => []);
  bare.patch.library = { ...bare.patch.library, artifacts: [], previews: [], links: [] };
  bare.patch.questions = [];
  const b = await on(bare);
  await b.go('#library');
  await b.soon(`${SAID} === 'None'`, 'an empty Library: None');
  await b.p.click('#lib-tabs [data-tab="archived"]');
  await b.soon(`${SAID} === ${JSON.stringify(NOTHING_ARCHIVED)}`, 'then nothing archived');
  assert.deepEqual(await b.p.ev('window.__errors'), []);
});

// a bar as drawn: its own box from its page's, its tabs' boxes from its own, and what is painted on each
const BAR = (box, page) => `(() => {
  const root = document.querySelector('${box}'), bar = root.querySelector('[role=tablist]'), sec = document.querySelector('${page}');
  const R = (e) => e.getBoundingClientRect(), b = R(bar), s = R(sec), css = (e, ks, pseudo) => { const c = getComputedStyle(e, pseudo); return Object.fromEntries(ks.map((k) => [k, c[k]])); };
  const T = ['color', 'fontSize', 'fontWeight', 'fontFamily', 'height', 'paddingLeft', 'paddingRight', 'backgroundColor', 'cursor'];
  const tabs = [...bar.querySelectorAll('[role=tab]')];
  const sel = tabs.find((x) => x.getAttribute('aria-selected') === 'true'), off = tabs.find((x) => x !== sel);
  return { bar: { left: b.left - s.left, top: b.top - s.top, right: s.right - b.right, height: b.height, ...css(bar, ['borderBottomWidth', 'borderBottomColor', 'gap', 'marginTop']) },
    first: R(tabs[0]).left - b.left, below: R(root.nextElementSibling).top - b.bottom,
    selected: css(sel, T), other: css(off, T), line: css(sel, ['visibility', 'height', 'backgroundColor', 'bottom'], '::after') };
})()`;
const SIDEWAYS = "(() => { const d = document.scrollingElement, m = document.querySelector('main.page'), b = document.querySelector('#lib-tabs [role=tablist]'); return [d, m, b].map((e) => e.scrollWidth - e.clientWidth); })()";

test("the bar is Progress's, light and dark, at 1280 and 390, with no sideways scroll", { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const { p, soon, go } = await on(fx, { width: 1280 });
  // one load, then from page to page by the address
  await go('#progress');
  const show = (hash) => p.ev(`void (location.hash = '${hash}')`);
  const seen = [];
  for (const width of [1280, 390]) {
    await p.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const scheme of ['light', 'dark']) {
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await show('#progress');
      await soon("PAGE_NOW === 'progress' && !!document.querySelector('#pg-tabs [role=tab]') && document.fonts.status === 'loaded'", "Progress's bar");
      const progress = await p.ev(BAR('#pg-tabs', '#progress'));
      await show('#library');
      await soon(`PAGE_NOW === 'library' && ${tabsAre(ON('2'))} && document.fonts.status === 'loaded'`, "the Library's bar");
      const library = await p.ev(BAR('#lib-tabs', '#library'));
      assert.deepEqual(library, progress, `${width} ${scheme}: the two bars alike`);
      for (const hash of ['#library', '#library/archived']) {
        await show(hash);
        await soon(idsAre(hash === '#library' ? fx.active : fx.arch), `${hash}: its cards`);
        assert.deepEqual(await p.ev(SIDEWAYS), [0, 0, 0], `${width} ${scheme} ${hash}: nothing scrolls sideways`);
      }
      seen.push(library.selected.color);
    }
  }
  assert.notEqual(seen[0], seen[1], 'dark is drawn in its own colours');
});

test('the arrow keys, Home and End move between the tabs', { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const { p, soon, go } = await on(fx);
  await go('#library');
  await soon(tabsAre(ON('2')), 'the bar');
  assert.deepEqual(await p.ev("[...document.querySelectorAll('#lib-tabs [role=tab]')].map((b) => [b.tabIndex, b.getAttribute('aria-controls')])"), [[0, 'lib-pane'], [-1, 'lib-pane']], 'one tab stop, each tab naming its panel');
  await p.ev("document.querySelector('#lib-tabs [data-tab=current]').focus()");
  for (const [key, tab] of [['ArrowRight', 'archived'], ['ArrowLeft', 'current'], ['End', 'archived'], ['Home', 'current']]) {
    await p.key(key);
    await soon(`location.hash === '${tab === 'archived' ? '#library/archived' : '#library'}' && ${idsAre(tab === 'archived' ? fx.arch : fx.active)}`, `${key}: ${tab}`);
    assert.equal(await p.ev('document.activeElement.dataset.tab'), tab, `${key}: focus on it`);
    assert.equal(await p.ev("document.getElementById('lib-pane').getAttribute('aria-labelledby')"), `tab-lib-pane-${tab}`, `${key}: the panel named by it`);
  }
  // one restored elsewhere: the bar is drawn again with its new count, the focus still on its tab. The change, the
  // Library's own redraw and the reads are one task: the page's poll can't come between them, and its redraw of every
  // page, which puts the focus back itself, isn't the one tried
  const redrawn = await p.ev(`(() => { DATA.library.artifacts.find((a) => a.slug === ${JSON.stringify(fx.ids.docs)} && a.archived).archived = null; renderLibrary(DATA.library);
    return [document.querySelector('#lib-tabs [data-tab=archived] .n').textContent, document.activeElement.dataset?.tab ?? null]; })()`);
  assert.deepEqual(redrawn, ['1', 'current'], 'redrawn with its new count, the focus kept on the tab');
  assert.deepEqual(await p.ev('window.__errors'), []);
});

// the page's /presence socket, answered in the page: a welcome, then these people after each here it sends
const presenceInit = (people) => `(() => {
  const Real = window.WebSocket;
  window.__here = [];
  window.WebSocket = class extends EventTarget {
    constructor(url, ...rest) {
      super();
      if (!String(url).includes('/presence')) return new Real(url, ...rest);
      this.url = String(url); this.readyState = 1;
      setTimeout(() => { this.dispatchEvent(new Event('open')); this.say({ t: 'welcome', you: { id: 'owner', conn: 'c0' } }); });
    }
    say(m) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(m) })); }
    send(s) { const m = JSON.parse(s); if (m.t !== 'here') return; window.__here.push(m.at); setTimeout(() => this.say({ t: 'people', people: ${JSON.stringify(people)} })); }
    close() { this.readyState = 3; }
  };
})();`;

test("another person's face is on the tab they are on", { ...CHROME, timeout: 120000 }, async () => {
  const fx = fixture(two);
  const who = (id, name, tab) => ({ id, name, level: 'full', conns: [{ conn: `${id}1`, at: { page: 'library', tab, peek: null, art: null, thread: null }, visible: true }] });
  const { p, soon, go } = await on(fx, { init: presenceInit([who('ann', 'Ann Lee', 'archived'), who('bo', 'Bo Park', null)]) });
  const FACES = "['current', 'archived'].map((id) => [...document.querySelectorAll(`#lib-tabs [data-tab=\"${id}\"] .pres-sm [data-face]`)].map((e) => e.dataset.face))";
  await go('#library');
  await soon(`JSON.stringify(${FACES}) === '[["bo"],["ann"]]'`, 'Ann on Archived, Bo on Library');
  // where this page says it is, and that Ann is beside you once you are there
  await p.click('#lib-tabs [data-tab="archived"]');
  await soon("location.hash === '#library/archived' && window.__here.at(-1)?.tab === 'archived'", 'this page says it is on Archived');
  await soon(`JSON.stringify(${FACES}) === '[["bo"],["ann"]]'`, 'the faces where they were');
  await soon("!!document.querySelector('[data-presence-faces] .pres-ring[data-face=\"ann\"]') && !document.querySelector('[data-presence-faces] .pres-ring[data-face=\"bo\"]')", 'Ann here with you, Bo not');
});

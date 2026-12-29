// Progress's Changelog tab in real headless Chrome, over a real dashboard on a bare project whose /api/data is
// patched in the page (boardFixture, with each merged ticket's PR and a changelog): the tabs and the address (pt),
// Show maintenance (maint) as a pressed page-bar button, Unreleased above the releases, a merge that lands popping
// into the feed with no reload, its age ticking and its fresh tint. Skipped where Chrome can't run.
// What fits at each width, and the rows that stay put: progress-changelog.chrome.layout.test.mjs (kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDrive } from './lib/chrome.mjs';
import { changelogFixture, openOn, manyFixture, HEADERS } from './lib/kit-2299-progress-changelog.mjs';

const CHROME = { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket' };

const HEAD = "(() => { const h = location.hash, i = h.indexOf('?'); return { page: h.slice(1, i < 0 ? h.length : i), q: Object.fromEntries(new URLSearchParams(i < 0 ? '' : h.slice(i + 1))) }; })()";
const TABS = "[...document.querySelectorAll('#pg-tabs [role=tab]')].map((b) => [b.dataset.tab, b.getAttribute('aria-selected')])";
const SHOWN = "[...document.querySelectorAll('#progress .pg-panel')].filter((x) => !x.hidden).map((x) => x.dataset.panel)";
const FEED = "[...document.querySelectorAll('#cl-feed > li')].map((li) => li.querySelector('.cl-id, .cl-branch').textContent)";
const RELS = "[...document.querySelectorAll('#cl-releases .cl-rel')].map((c) => [c.querySelector('.card-head .tag').textContent, [...c.querySelectorAll('tbody tr')].map((tr) => (tr.querySelector('.cl-id, .cl-branch') || {}).textContent)])";

test('the tabs: Overview as today, Changelog in the address (pt), a history entry each', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress');
  await soon(`JSON.stringify(${TABS}) === '[["overview","true"],["changelog","false"]]'`, 'Overview selected by default');
  assert.deepEqual(await p.ev(SHOWN), ['overview']);
  assert.ok(await p.ev("!!document.querySelector('#burnup svg')"), 'the Overview draws the burn-up as before');
  assert.ok(await p.ev("!!document.querySelector('.pagebar .extra [data-f=\"narrow\"]')"), 'and its Narrow filter');
  assert.equal(await p.ev("document.getElementById('pg-pane').getAttribute('aria-labelledby')"), 'tab-pg-pane-overview');
  // a click on Changelog: the address says so, the panel shows, the page bar holds the goal and Show maintenance
  await p.click('#pg-tabs [data-tab="changelog"]');
  await soon(`location.hash === '#progress/changelog'`, 'the Changelog in the address');
  await soon(`JSON.stringify(${SHOWN}) === '["changelog"]'`, 'the Changelog panel');
  assert.deepEqual(await p.ev(TABS), [['overview', 'false'], ['changelog', 'true']]);
  assert.equal(await p.ev("document.querySelector('#pg-tabs [role=tablist]').getAttribute('aria-label')"), 'Progress views');
  assert.equal(await p.ev('document.activeElement.dataset.tab'), 'changelog', 'focus on the tab picked');
  assert.deepEqual(await p.ev("[...document.querySelectorAll('.pagebar .extra [data-f]')].map((c) => [c.dataset.f, c.getAttribute('aria-pressed')])"), [['goal', null], ['maint', 'false']]);
  // Unreleased: the merged, unreleased tickets, newest first, each with its PR beside it and its age; no chore
  assert.deepEqual(await p.ev(FEED), [ids.tMergedKit, ids.tMergedReceipts, ids.tMerged].map((x) => /^[a-z]+-\d+/.exec(x)[0]));
  const first = await p.ev("(() => { const li = document.querySelector('#cl-feed > li'); const a = li.querySelector('a.cl-pr'); return { href: li.querySelector('a.cl-link').getAttribute('href'), pr: a.textContent, prHref: a.href, age: li.querySelector('time.cl-age').textContent }; })()");
  assert.deepEqual(first, { href: `#ticket/${ids.tMergedKit}`, pr: '#31', prHref: 'https://github.com/o/kit/pull/31', age: 'merged 3 days ago' }, "a ticket's line: its peek, its repo's PR, how long ago");
  assert.match(await p.ev("document.getElementById('cl-un-n').textContent"), /^3 tickets merged, not in a release yet$/);
  // the releases below: v0.1.0 with its ticket
  assert.deepEqual(await p.ev(RELS), [['v0.1.0', [/^[a-z]+-\d+/.exec(ids.tReleased)[0]]]]);
  assert.match(await p.ev("document.querySelector('.cl-rel .card-head').textContent"), /v0\.1\.0 · released 15 days ago · 1 ticket/);
  // the tag opens that release's page in its repo on GitHub, not the planned-release peek
  assert.deepEqual(await p.ev("(() => { const a = document.querySelector('.cl-rel .card-head a.tag'); return [a.href, a.target]; })()"), ['https://github.com/o/r/releases/tag/v0.1.0', '_blank']);
  // Back: the Overview again; Forward: the Changelog
  await p.ev('history.back()');
  await soon(`location.hash === '#progress' && JSON.stringify(${SHOWN}) === '["overview"]'`, 'Back to the Overview');
  await p.ev('history.forward()');
  await soon(`location.hash === '#progress/changelog' && JSON.stringify(${SHOWN}) === '["changelog"]'`, 'Forward to the Changelog');
  // a link opens the Changelog; arrows move along the bar
  await go('#progress?pt=changelog');
  await soon(`location.hash === '#progress/changelog'`, 'an @10 link rewritten in place');
  assert.deepEqual(await p.ev(SHOWN), ['changelog'], 'a pasted link opens the Changelog tab');
  // and, as a fresh head, takes the remembered goal (filterHead)
  await p.ev(`localStorage.setItem('devteam.board.filters', JSON.stringify({ goal: ${JSON.stringify(ids.goal1)} })); void 0`);
  await go('#progress?pt=changelog');
  await soon(`location.hash === ${JSON.stringify(`#progress/changelog?goal=${ids.goal1}`)}`, 'an @10 link keeps the remembered goal');
  await p.ev("localStorage.removeItem('devteam.board.filters'); void 0");
  await go('#progress/changelog');
  await p.ev("document.querySelector('#pg-tabs [data-tab=\"changelog\"]').focus()");
  await p.key('ArrowLeft');
  await soon(`location.hash === '#progress' && JSON.stringify(${SHOWN}) === '["overview"]'`, 'ArrowLeft picks the Overview');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

test('Show maintenance: a pressed toggle in the address (maint=1), the chores with their kinds', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog');
  await soon(`document.querySelectorAll('#cl-feed > li').length === 3`, 'three tickets');
  assert.equal(await p.ev("document.querySelectorAll('#cl-feed [data-kind=chore]').length"), 0, 'off by default: no chore');
  await p.click('.pagebar .extra [data-f="maint"]');
  await soon(`location.hash === '#progress/changelog?maint=1'`, 'maint=1 in the address');
  await soon("document.querySelector('.pagebar .extra [data-f=\"maint\"]').getAttribute('aria-pressed') === 'true'", 'the toggle pressed');
  await soon(`document.querySelectorAll('#cl-feed [data-kind=chore]').length === 1`, 'the unreleased chore in the feed');
  assert.deepEqual(await p.ev("[...document.querySelectorAll('#cl-feed [data-kind=chore]')].map((li) => [li.querySelector('.badge').textContent, li.querySelector('.cl-branch').textContent, li.querySelector('.cl-pr').textContent])"), [['secret posting', 'chore-secret-20261205', '#11']]);
  assert.match(await p.ev("document.getElementById('cl-un-n').textContent"), /^3 tickets merged, not in a release yet · 1 maintenance$/);
  // the chore's PR link is its row's only link: its name says what the row is
  assert.equal(await p.ev("document.querySelector('#cl-feed [data-kind=chore] a.cl-pr').getAttribute('aria-label')"), 'PR #11, secret posting, chore-secret-20261205');
  assert.equal(await p.ev("document.querySelector('#cl-feed [data-kind=ticket] a.cl-pr').hasAttribute('aria-label')"), false, "a ticket's row names itself by its title link");
  assert.deepEqual((await p.ev(RELS))[0][1].slice(0, 1), ['chore-devteam-sync-v0.9.0'], 'the kit update in its release, newest first');
  assert.equal(await p.ev("document.querySelector('.cl-rel [data-kind], .cl-rel .badge:not(.good)').textContent"), 'kit update');
  // a release's head counts its maintenance too, as Unreleased's does
  assert.match(await p.ev("document.querySelector('.cl-rel .card-head .grow').textContent"), /v0\.1\.0 · released 15 days ago · 1 ticket · 1 maintenance$/);
  // a ticket's row opens its peek on a click, but is no tab stop: its title link opens the same peek, so its stops are
  // that link and its PR link, as in the feed; a maintenance row has only its PR link
  assert.deepEqual(await p.ev("[...document.querySelectorAll('.cl-rel tbody tr[data-row]')].map((tr) => [tr.querySelector('.cl-id') ? 'ticket' : 'chore', tr.getAttribute('tabindex'), tr.classList.contains('click'), getComputedStyle(tr).cursor])"), [['chore', null, false, 'auto'], ['ticket', null, true, 'pointer']]);
  assert.deepEqual(await p.ev("[...document.querySelectorAll('.cl-rel tbody tr[data-row]')].map((tr) => [tr, ...tr.querySelectorAll('*')].filter((e) => e.tabIndex >= 0 && (e.matches('a[href], button') || e.hasAttribute('tabindex'))).map((e) => e.className))"), [['cl-pr'], ['cl-link', 'cl-pr']], 'tab stops: a ticket row its title and PR links, a maintenance row its PR link');
  // a click on the ticket row (not its links) still opens its peek
  await p.ev("document.querySelector('.cl-rel tr.click td:last-child').click()");
  await soon("new URLSearchParams(location.hash.split('?')[1]).get('p') === 'ticket/' + document.querySelector('.cl-rel tr.click a.cl-link').getAttribute('href').slice('#ticket/'.length)", 'the row opened its peek');
  await go('#progress?pt=changelog&maint=1');
  await soon(`document.querySelectorAll('#cl-feed [data-kind=chore]').length === 1`, 'back on the Changelog');
  // the toggle's words on a desk; its name whole
  assert.deepEqual(await p.ev("(() => { const b = document.querySelector('.pagebar .extra [data-f=\"maint\"]'); return [b.innerText.trim(), b.getAttribute('aria-label')]; })()"), ['Show maintenance', 'Show maintenance']);
  // a tag with a slash and a plus: its GitHub page's address encodes them
  await p.ev("(() => { const c = window.__fx.progress.changelog; c.releases.push({ repo: 'home', tag: 'web/v2.0+1', at: new Date(Date.now() - 86400000).toISOString() }); c.chores.push({ id: 'chore-web', kind: 'chore', pr: 12, repo: 'home', merged_at: new Date(Date.now() - 2 * 86400000).toISOString(), released_in: 'web/v2.0+1' }); })()");
  await soon("[...document.querySelectorAll('#cl-releases .cl-rel .card-head .tag')].some((a) => a.textContent === 'web/v2.0+1')", 'the release with a slash');
  assert.equal(await p.ev("[...document.querySelectorAll('#cl-releases .cl-rel .card-head a.tag')].find((a) => a.textContent === 'web/v2.0+1').getAttribute('href')"), 'https://github.com/o/r/releases/tag/web%2Fv2.0%2B1');
  // the Overview tab keeps maint in the address but shows no toggle
  await p.click('#pg-tabs [data-tab="overview"]');
  await soon(`JSON.stringify(${HEAD}) === JSON.stringify({ page: 'progress', q: { maint: '1' } })`, 'the Overview, maint kept');
  assert.equal(await p.ev("document.querySelectorAll('.pagebar .extra [data-f=\"maint\"]').length"), 0);
  // pressed again: off, and out of the address
  await go('#progress?pt=changelog&maint=1');
  await p.click('.pagebar .extra [data-f="maint"]');
  await soon(`location.hash === '#progress/changelog' && document.querySelectorAll('#cl-feed [data-kind=chore]').length === 0`, 'off again');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

test('live: a merge pops into Unreleased with no reload, its age ticks, fresh for ten minutes; a project with no release', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog');
  await soon(`document.querySelectorAll('#cl-feed > li').length === 3`, 'three tickets');
  // the rows already drawn are kept as they are: mark one, and see the mark survive the merge
  await p.ev("document.querySelector('#cl-feed > li').__kept = true; window.__loads = performance.getEntriesByType('navigation').length");
  // a ticket merges: the next read of /api/data (300 ms here) has it, merged 3 seconds ago, PR #40
  await p.ev(`(() => { const t = window.__fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tBuilding)}); t.stage = 'merged'; t.merged_at = new Date(Date.now() - 3000).toISOString(); t.pr = 40; })()`);
  await soon(`document.querySelectorAll('#cl-feed > li').length === 4`, 'the new merge in the feed');
  const top = await p.ev("(() => { const li = document.querySelector('#cl-feed > li'); return { id: li.querySelector('.cl-id').textContent, pr: li.querySelector('.cl-pr').textContent, age: li.querySelector('time').textContent, fresh: li.classList.contains('fresh') }; })()");
  assert.deepEqual(top, { id: /^[a-z]+-\d+/.exec(ids.tBuilding)[0], pr: '#40', age: 'merged just now', fresh: true }, 'on top, fresh, merged just now');
  assert.equal(await p.ev("document.querySelectorAll('#cl-feed > li')[1].__kept === true"), true, 'the row that was there is the same element, moved down');
  assert.equal(await p.ev('location.hash'), '#progress/changelog', 'no navigation');
  assert.match(await p.ev("document.getElementById('cl-un-n').textContent"), /^4 tickets merged/);
  // the age ticks on the client, each second, by the page's own timer: every data read fails here, so none draws it
  await p.ev("(() => { const f = window.fetch; window.__realFetch = f; window.fetch = (u, o) => (String(u && u.url ? u.url : u).startsWith('/api/data') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o)); })()");
  await soon('READ_OK === false', 'the data reads fail');
  await soon("/^merged \\d+ seconds ago$/.test(document.querySelector('#cl-feed > li time').textContent)", 'the age ticked past just now');
  const a1 = await p.ev("document.querySelector('#cl-feed > li time').textContent");
  await soon(`document.querySelector('#cl-feed > li time').textContent !== ${JSON.stringify(a1)}`, 'and on, a second later');
  await p.ev('window.fetch = window.__realFetch');
  await soon('READ_OK === true', 'the data reads work again');
  // the older rows are not fresh; one that turns eleven minutes old loses its tint at the next tick
  assert.deepEqual(await p.ev("[...document.querySelectorAll('#cl-feed > li')].map((li) => li.classList.contains('fresh'))"), [true, false, false, false]);
  await p.ev("(() => { const el = document.querySelector('#cl-feed > li time'); el.dataset.at = String(Date.now() - 11 * 60000); })()");
  await soon("!document.querySelector('#cl-feed > li').classList.contains('fresh') && document.querySelector('#cl-feed > li time').textContent === 'merged 11 minutes ago'", 'no longer fresh');
  // the release table's sort: by PR
  await p.click('.cl-rel button.sort[data-col="1"]');
  await soon("document.querySelector('.cl-rel th:nth-child(2)').getAttribute('aria-sort') !== 'none'", 'sorted by PR');
  // a project with no release: everything under Unreleased, no release card
  await p.ev("window.__fx.progress.changelog.releases = []; window.__fx.progress.tickets.forEach((t) => { t.released_in = null; })");
  await soon("document.querySelectorAll('#cl-releases .cl-rel').length === 0 && document.querySelectorAll('#cl-feed > li').length === 5", 'all five under Unreleased');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

test('Show more: focus moves to the first row or release it showed, not to the top of the page', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = manyFixture();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog&maint=1');
  await soon("document.querySelectorAll('#cl-feed > li').length === 60", 'sixty rows');
  assert.match(await p.ev("document.getElementById('cl-un-n').textContent"), /^3 tickets merged, not in a release yet · 71 maintenance$/, 'the count is every merge, not the rows shown');
  // the feed's Show more: focus on the 61st row's link
  await p.click('[data-cl-more="feed"]');
  await soon("document.querySelectorAll('#cl-feed > li').length === 74", 'all 74 rows');
  assert.deepEqual(await p.ev("(() => { const a = document.activeElement; return [a.tagName, a.closest('#cl-feed > li') === document.querySelectorAll('#cl-feed > li')[60]]; })()"), ['A', true], 'focus on the first row shown');
  assert.equal(await p.ev("document.querySelectorAll('[data-cl-more=\"feed\"]').length"), 0, 'no more to show');
  // the releases' Show more: focus on the fifth card's tag
  await soon("document.querySelectorAll('#cl-releases .cl-rel').length === 4", 'four releases');
  // Show more adds its cards under the four: those four are kept as they are, not drawn again
  await p.ev("document.querySelectorAll('#cl-releases .cl-rel').forEach((c, i) => { c.__kept = i; })");
  await p.click('[data-cl-more="releases"]');
  await soon("document.querySelectorAll('#cl-releases .cl-rel').length === 7", 'all seven');
  assert.deepEqual(await p.ev("[...document.querySelectorAll('#cl-releases .cl-rel')].map((c) => c.__kept ?? null)"), [0, 1, 2, 3, null, null, null], 'the four kept, three added');
  assert.deepEqual(await p.ev("(() => { const a = document.activeElement; return [a.tagName, a.closest('.cl-rel') === document.querySelectorAll('#cl-releases .cl-rel')[4], a.classList.contains('tag')]; })()"), ['A', true, true], "focus on the first release shown, its tag");
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

const LIVE = "(() => { const el = document.getElementById('cl-live'); return el.hidden ? null : [document.getElementById('cl-live-t').textContent, document.getElementById('cl-live-age').textContent, el.classList.contains('behind')]; })()";

test("Live by the server's stale mark, not the data's age; the age beside it as plain words, by the server's clock", { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog');
  await p.ev(HEADERS);
  const is = (v) => `JSON.stringify(${LIVE}) === ${JSON.stringify(JSON.stringify(v))}`;
  await soon(`(${LIVE}) && (${LIVE})[0] === 'Live' && /^ · data from (just now|\\d+ seconds ago)$/.test((${LIVE})[1]) && !(${LIVE})[2]`, 'Live, fresh data, its age beside it');
  // data five minutes old that the server doesn't mark late (a slow project between builds): still Live, green
  await p.ev("window.__fx.generated_at = new Date(Date.now() - 5.5 * 60000).toISOString()");
  await soon(is(['Live', ' · data from 5 minutes ago', false]), 'Live, data from 5 minutes ago, not amber');
  assert.equal(await p.ev("getComputedStyle(document.getElementById('cl-live-t')).color === getComputedStyle(document.getElementById('cl-live')).color"), true);
  // the server marks it late: amber, and it says so
  await p.ev("window.__hdr['x-devteam-stale'] = 'true'");
  await soon(is(['Running late', ' · data from 5 minutes ago', true]), 'marked stale: Running late, amber');
  assert.match(await p.ev("document.getElementById('cl-live').title"), /taking longer than this project's builds take/);
  // young data the server marks late is still late
  await p.ev("window.__fx.generated_at = new Date(Date.now() - 20000).toISOString()");
  await soon(`(${LIVE})[0] === 'Running late' && (${LIVE})[2] === true && /seconds ago$/.test((${LIVE})[1])`, 'young but stale: Running late');
  // not marked: Live again
  await p.ev("delete window.__hdr['x-devteam-stale']");
  await soon(`(${LIVE})[0] === 'Live' && (${LIVE})[2] === false`, 'Live again');
  // the server's clock ten minutes ahead of this one, its data made 90 s ago by it: 1 minute, not just now
  await p.ev("window.__skew = 10 * 60000; window.__fx.generated_at = new Date(Date.now() + 10 * 60000 - 90000).toISOString()");
  await soon(is(['Live', ' · data from 1 minute ago', false]), "the age by the server's clock");
  // and behind it: data it made 90 s ago is 1 minute old, not 11
  await p.ev("window.__skew = -10 * 60000; window.__fx.generated_at = new Date(Date.now() - 10 * 60000 - 90000).toISOString()");
  await soon(is(['Live', ' · data from 1 minute ago', false]), "behind this clock too");
  await p.ev("window.__skew = 0; window.__fx.generated_at = new Date(Date.now() - 40000).toISOString()");
  await soon(`(${LIVE})[0] === 'Live' && /^ · data from \\d+ seconds ago$/.test((${LIVE})[1])`, 'data 40 seconds old drawn');
  // reads fail: amber, and it says the dashboard can't be reached, with the age of what is drawn
  await p.ev("(() => { const f = window.fetch; window.__realFetch = f; window.fetch = (u, o) => (String(u && u.url ? u.url : u).startsWith('/api/data') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o)); })()");
  await soon(`(${LIVE})[0] === "Can't reach the dashboard" && (${LIVE})[2] === true && /^ · data from \\d+ seconds ago$/.test((${LIVE})[1])`, "reads failing: Can't reach the dashboard");
  assert.match(await p.ev("document.getElementById('cl-live').title"), /failing/);
  await p.ev('window.fetch = window.__realFetch');
  await soon(`(${LIVE})[0] === 'Live' && (${LIVE})[2] === false`, 'reads work again: Live');
  // data with no time of making: no Live (nothing says it is), and no age
  await p.ev("window.__fx.generated_at = null");
  await soon(`(${LIVE}) === null`, 'no generated_at: no label');
  // and marked late with none: late, its age unknown
  await p.ev("window.__hdr['x-devteam-stale'] = 'true'");
  await soon(is(['Running late', ' · data age unknown', true]), 'late, age unknown');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

test('empty states, a goal with maintenance on, and a release row tinted as it is drawn', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch);
  // a goal picked with Show maintenance on: no maintenance rows, and a note says why
  await go(`#progress?pt=changelog&maint=1&goal=${ids.goal1}`);
  await soon("!document.getElementById('cl-note').hidden", 'the note');
  assert.equal(await p.ev("document.getElementById('cl-note').textContent"), 'Maintenance is hidden while a goal is picked: a merge with no ticket belongs to no goal.');
  assert.equal(await p.ev("Math.abs(document.getElementById('cl-note').getBoundingClientRect().width - document.getElementById('cl-unreleased').clientWidth) <= 1"), true, 'the note and its rule as wide as the card, not a paragraph\'s measure');
  assert.equal(await p.ev("document.querySelectorAll('#cl-changelog [data-kind=chore], #cl-feed [data-kind=chore], .cl-rel .badge:not(.good)').length"), 0, 'no maintenance row');
  assert.doesNotMatch(await p.ev("document.getElementById('cl-un-n').textContent"), /maintenance/);
  // every merge released: Unreleased reads None (the dashboard's empty state)
  await go('#progress?pt=changelog');
  await p.ev("window.__fx.progress.tickets.forEach((t) => { if (t.merged_at) t.released_in = 'v0.1.0'; })");
  await soon("!document.getElementById('cl-empty').hidden && document.querySelectorAll('#cl-feed > li').length === 0", 'an empty Unreleased');
  assert.equal(await p.ev("document.getElementById('cl-empty').textContent"), 'None');
  assert.match(await p.ev("document.getElementById('cl-un-n').textContent"), /^0 tickets merged, not in a release yet$/);
  // a merge into a release a minute ago: its row is tinted as the card is drawn, not at the next tick
  await p.ev("window.__drawn = []; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.querySelectorAll) for (const tr of n.querySelectorAll('tr[data-at]')) window.__drawn.push(tr.classList.contains('fresh')); }).observe(document.getElementById('cl-releases'), { childList: true, subtree: true })");
  await p.ev(`(() => { const t = window.__fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tBuilding)}); t.stage = 'merged'; t.merged_at = new Date(Date.now() - 60000).toISOString(); t.released_in = 'v0.1.0'; t.pr = 41; })()`);
  await soon("window.__drawn.length > 0", 'the release card drawn again');
  assert.equal(await p.ev("window.__drawn.filter(Boolean).length"), 1, 'the fresh row, tinted when drawn');
  // nothing merged at all: None still, and no release card
  await p.ev("window.__fx.progress.tickets.forEach((t) => { t.merged_at = null; t.released_in = null; }); window.__fx.progress.changelog.releases = []; window.__fx.progress.changelog.chores = []");
  await soon("document.querySelectorAll('#cl-releases .cl-rel').length === 0 && !document.getElementById('cl-empty').hidden", 'None, no release');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// The server's clock from its Date, stamped as the response starts: measured as the headers arrive, so a body that
// takes seconds to come in doesn't make the data look younger than it is.
test("the data's age by the server's clock, measured as the headers arrive, not after a slow body", { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = changelogFixture();
  patch.generated_at = new Date(Date.now() - 30000).toISOString();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog');
  await soon("!document.getElementById('cl-live').hidden", 'the Live label');
  await p.ev(`(() => {
    const f0 = window.fetch;
    window.__bodies = 0;
    window.fetch = async (u, o) => {
      const r = await f0(u, o);
      if (!String(u && u.url ? u.url : u).startsWith('/api/data')) return r;
      const text = await r.text(), h = new Headers(r.headers);
      h.set('date', new Date().toUTCString());
      const body = new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode(text)); c.close(); window.__bodies++; }, 6000); } });
      return new Response(body, { status: r.status, statusText: r.statusText, headers: h });
    };
  })()`);
  // after a read whose body took 6 s: the age shown is the data's true age (this page's clock is the server's), to
  // the Date header's second; measured after the body, it would be about 6 s young
  const AGE = "(() => { const m = /^ · data from (\\d+) seconds ago$/.exec(document.getElementById('cl-live-age').textContent); return m ? [Number(m[1]), Math.floor((Date.now() - Date.parse(DATA.generated_at)) / 1000)] : null; })()";
  await soon(`window.__bodies >= 1 && (() => { const a = ${AGE}; return a && a[1] - a[0] <= 2; })()`, "after a slow body, the data's true age");
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// The data lists maintenance merges for its last releases only; an older release a ticket is in comes marked maint:
// false (with when it was tagged), and one it doesn't list at all has no time. With Show maintenance on, neither card
// says "0 maintenance": each says its maintenance isn't listed.
test('Show maintenance: an older release says its maintenance is not listed, not "0 maintenance"', { ...CHROME, timeout: 120000 }, async (t) => {
  const now = Date.now();
  const { patch, ids } = changelogFixture(now);
  const base = patch.progress.tickets.find((x) => x.id === ids.tReleased);
  patch.progress.changelog.releases.push({ repo: 'home', tag: 'v0.0.5', at: new Date(now - 40 * 86400000).toISOString(), maint: false });
  patch.progress.tickets.push({ ...base, id: 'old-01-row', title: 'Old one', merged_at: new Date(now - 41 * 86400000).toISOString(), pr: 3, released_in: 'v0.0.5' });
  patch.progress.tickets.push({ ...base, id: 'old-02-row', title: 'Older one', merged_at: new Date(now - 60 * 86400000).toISOString(), pr: 2, released_in: 'v0.0.1' });
  const { p, soon, go } = await openOn(t, patch);
  const HEADS = "[...document.querySelectorAll('#cl-releases .cl-rel .card-head .grow')].map((g) => g.textContent)";
  await go('#progress?pt=changelog');
  await soon(`${HEADS}.length === 3`, 'three releases');
  assert.deepEqual(await p.ev(HEADS), ['v0.1.0 · released 15 days ago · 1 ticket', 'v0.0.5 · released 40 days ago · 1 ticket', 'v0.0.1 · 1 ticket'], 'off: no maintenance said; the older release with when it was tagged');
  await go('#progress?pt=changelog&maint=1');
  await soon(`/maintenance/.test(${HEADS}[0] || '')`, 'Show maintenance on');
  assert.deepEqual(await p.ev(HEADS), [
    'v0.1.0 · released 15 days ago · 1 ticket · 1 maintenance',
    'v0.0.5 · released 40 days ago · 1 ticket · maintenance not listed for older releases',
    'v0.0.1 · 1 ticket · maintenance not listed for older releases',
  ]);
  assert.deepEqual(await p.ev(RELS), [['v0.1.0', ['chore-devteam-sync-v0.9.0', 'pay-01']], ['v0.0.5', ['old-01']], ['v0.0.1', ['old-02']]]);
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// Markup in every field the tab draws (a ticket's title, a squash's title, a chore's kind and branch, a repo, a tag,
// an untagged repo) shows as text: nothing it holds becomes an element, in text or in an attribute, in the feed or a
// release card.
test('markup in every changelog field shows as text, in the feed and the release cards', { ...CHROME, timeout: 120000 }, async (t) => {
  const now = Date.now();
  const { patch, ids } = changelogFixture(now);
  const X = `"'><b class="xss">X</b><img class="xss" src="x" onerror="window.__xss=1">`;
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const R = `repo${X}`, R2 = `linked${X}`;
  const cl = patch.progress.changelog;
  const tk = (id) => patch.progress.tickets.find((x) => x.id === id);
  tk(ids.tMerged).title = `Feed ${X}`;
  tk(ids.tReleased).title = `Card ${X}`;
  const base = tk(ids.tReleased);
  // a repo with markup in its name, no GitHub link (its tag and PR are plain text with a title), and a ticket in its
  // release whose tag holds markup; a release of home's with markup in its tag (a link)
  patch.progress.tickets.push({ ...base, id: 'odd-01-row', title: `Odd ${X}`, repo: R, merged_at: iso(3000), pr: 70, released_in: `v1${X}` });
  patch.progress.tickets.push({ ...base, id: 'odd-02-row', title: `Odder ${X}`, repo: 'home', merged_at: iso(2000), pr: 71, released_in: `v2${X}` });
  cl.releases.push({ repo: R, tag: `v1${X}`, at: iso(2900) }, { repo: 'home', tag: `v2${X}`, at: iso(1900) });
  cl.chores.push(
    { id: `branch${X}`, kind: `kind${X}`, pr: 72, repo: 'home', merged_at: iso(100), released_in: null },
    { id: `Squash ${X}`, kind: 'other', squash: true, pr: 73, repo: 'home', merged_at: iso(110), released_in: null },
    { id: `Squashed ${X}`, kind: `skind${X}`, squash: true, pr: 74, repo: 'home', merged_at: iso(1950), released_in: `v2${X}` },
    { id: `obranch${X}`, kind: `okind${X}`, pr: 75, repo: R, merged_at: iso(120), released_in: null },
    // a repo with markup in its name and a GitHub link: its PR link's title names it
    { id: 'plain-branch', kind: 'chore', pr: 76, repo: R2, merged_at: iso(130), released_in: null },
  );
  cl.pr_base[R2] = 'https://github.com/o/odd';
  cl.untagged = [R];
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog&maint=1');
  await soon("document.querySelectorAll('#cl-feed [data-kind=chore]').length === 5 && document.querySelectorAll('#cl-releases .cl-rel').length === 3", 'the feed and the releases');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await p.ev("document.querySelectorAll('#progress .xss, #progress img[src=\"x\"]').length"), 0, 'no element from any field');
  assert.equal(await p.ev('window.__xss'), undefined, 'nothing ran');
  const txt = (sel) => p.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.textContent)`);
  const attr = (sel, a) => p.ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((e) => e.getAttribute(${JSON.stringify(a)}))`);
  // each field's text, as the data has it
  assert.ok((await txt('#cl-feed .cl-title')).includes(`Feed ${X}`), "a ticket's title in the feed");
  assert.ok((await txt('.cl-rel .cl-title')).includes(`Card ${X}`), "a ticket's title in a card");
  assert.ok((await attr('#cl-feed a.cl-link', 'title')).includes(`${ids.tMerged}: Feed ${X}`), "and in its link's title");
  assert.deepEqual((await txt('#cl-feed [data-kind=chore] .badge')).sort(), ['chore', 'other', `kind${X}`, `okind${X}`, 'secret posting'].sort(), "each chore's kind");
  assert.ok((await txt('#cl-feed code.cl-branch')).includes(`branch${X}`), "a merge's branch");
  assert.ok((await attr('#cl-feed code.cl-branch', 'title')).includes(`branch${X}`), "and its title");
  assert.ok((await txt('#cl-feed span.cl-branch')).includes(`Squash ${X}`), "a squash's title in the feed");
  assert.ok((await txt('.cl-rel span.cl-branch')).includes(`Squashed ${X}`), "a squash's title in a card");
  assert.ok((await txt('.cl-rel .badge')).includes(`skind${X}`), "a kind in a card");
  assert.ok((await attr('#cl-feed a.cl-pr', 'aria-label')).includes(`PR #72, kind${X}, branch${X}`), "a chore's PR link's name");
  assert.ok((await attr('#cl-feed span.cl-pr', 'title')).includes(R), "a PR off GitHub: its repo in its title");
  assert.ok((await attr('#cl-feed a.cl-pr', 'title')).includes(`${R2} #76`), "a PR link: its repo and number in its title");
  assert.deepEqual((await txt('.cl-rel .card-head .tag')).sort(), ['v0.1.0', `v1${X}`, `v2${X}`].sort(), 'each tag, linked and not');
  assert.ok((await attr('.cl-rel .card-head a.tag', 'title')).includes(`v2${X} in home on GitHub`), "a tag's link's title");
  assert.ok((await txt('.cl-rel .card-head .grow')).some((s) => s.includes(` · ${R} · released`)), "a repo's name in its release's head");
  assert.ok((await p.ev("document.getElementById('cl-note').textContent")).includes(`${R} has no release tags`), 'an untagged repo in the note');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

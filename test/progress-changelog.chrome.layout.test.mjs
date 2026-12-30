// Progress's Changelog tab in real headless Chrome: what fits at each width, and the rows that stay put as the page
// changes under the reader (split from progress-changelog.chrome.test.mjs, kit-2299). Skipped where Chrome can't run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canDrive } from './lib/chrome.mjs';
import { changelogFixture, openOn, manyFixture, HEADERS } from './lib/kit-2299-progress-changelog.mjs';

const CHROME = { skip: canDrive ? false : 'needs Chrome and a Node with WebSocket' };

test('at 390 px: the line wraps, its PR and age under the title; no overflow', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch, { width: 390, height: 844 });
  await go('#progress?pt=changelog');
  await soon(`document.querySelectorAll('#cl-feed > li').length === 3`, 'three tickets');
  const m = await p.ev("(() => { const li = document.querySelector('#cl-feed > li'); const t = li.querySelector('.cl-t').getBoundingClientRect(), a = li.querySelector('time').getBoundingClientRect(); return { below: a.top >= t.bottom - 1, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()");
  assert.deepEqual(m, { below: true, over: 0 });
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// At a phone's width, a tablet's and a desk's every row keeps its PR, linked, its whole number inside its cell and its
// card: the feed's and each release table's, a ticket's and a maintenance merge's, 4 and 5 digits. On a phone Show
// maintenance reads "Maintenance", whole in the page bar, its name still whole, and each release's head wraps to show
// its whole count. CL_SHOTS=<dir> keeps a screenshot of the feed and of the releases at 390 px.
const PR_IN = `(() => [...document.querySelectorAll('#cl-feed > li, .cl-rel tbody tr[data-row]')].map((row) => {
  const card = row.closest('.card').getBoundingClientRect(), a = row.querySelector('a.cl-pr');
  if (!a) return { row: row.dataset.key || row.dataset.row, link: false };
  const r = a.getBoundingClientRect(), box = a.closest('.cell') || a;
  const shown = r.width > 0 && r.height > 0 && getComputedStyle(a).visibility !== 'hidden' && getComputedStyle(a.closest('td, li')).display !== 'none';
  const cell = box.getBoundingClientRect();
  return { row: row.dataset.key || row.dataset.row, link: true, shown, inside: r.left >= card.left - 0.5 && r.right <= card.right + 0.5 && r.right <= cell.right + 0.5, whole: box.scrollWidth <= box.clientWidth + 1, text: a.textContent === '#' + a.href.split('/').pop() && !a.textContent.includes('…') ? a.textContent : null, href: /^https:\\/\\/github\\.com\\/o\\/(r|kit)\\/pull\\/\\d+$/.test(a.href) };
}))()`;
// every ticket's and maintenance merge's PR made 4 or 5 digits, #99999 among them
function bigPrs(patch) {
  let i = 0;
  for (const x of [...patch.progress.tickets, ...patch.progress.changelog.chores]) if (x.pr) { x.pr = i % 2 ? 99990 + (i % 10) : 1490 + (i % 10); i++; }
  const last = patch.progress.tickets.filter((x) => x.pr && x.released_in).at(-1);
  last.pr = 99999;
}
// nothing in a release's head cut: the tag, its age and its whole count, maintenance too
const REL_HEAD_CUT = "[...document.querySelectorAll('.cl-rel .card-head')].map((h) => { const r = h.getBoundingClientRect(), g = h.querySelector('.grow'), x = g.getBoundingClientRect(); return { text: g.textContent, cut: g.scrollWidth > g.clientWidth + 1 || x.right > r.right + 1 || x.bottom > r.bottom + 1, lines: Math.round(x.height / (parseFloat(getComputedStyle(g).lineHeight) || 16)) }; })";

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
  test(`at ${width} px: every row of the feed and of each release links its whole PR, 4 and 5 digits, inside its card${width === 390 ? '; Show maintenance reads Maintenance; release heads wrap whole' : ''}`, { ...CHROME, timeout: 120000 }, async (t) => {
    const { patch } = longFixture();
    bigPrs(patch);
    const { p, soon, go } = await openOn(t, patch, { width, height });
    await go('#progress?pt=changelog&maint=1');
    await soon("document.querySelectorAll('#cl-releases .cl-rel').length === 4 && document.querySelectorAll('#cl-feed [data-kind=chore]').length === 1", 'the feed and four releases, maintenance shown');
    const rows = await p.ev(PR_IN);
    assert.ok(rows.length >= 40, `every row measured (${rows.length})`);
    assert.ok(await p.ev("document.querySelectorAll('.cl-rel tbody tr[data-row]').length >= 30"), 'the release tables among them');
    assert.ok(await p.ev("[...document.querySelectorAll('.cl-rel tbody tr[data-row]')].some((tr) => !tr.querySelector('.cl-id'))"), 'a maintenance row in a release among them');
    const rel = await p.ev("[...document.querySelectorAll('.cl-rel a.cl-pr')].map((a) => a.textContent)");
    assert.ok(rel.includes('#99999') && rel.some((x) => /^#\d{4}$/.test(x)) && rel.some((x) => /^#\d{5}$/.test(x)), `4- and 5-digit PRs and #99999 in the release tables (${rel.slice(0, 6)})`);
    assert.deepEqual(rows.filter((r) => !(r.link && r.shown && r.inside && r.whole && r.text && r.href)), [], 'no row without its whole PR number shown, linked, inside its cell and card');
    assert.deepEqual(await p.ev("[...document.querySelectorAll('.cl-rel th')].map((th) => getComputedStyle(th).display !== 'none' && th.getBoundingClientRect().width > 0)"), Array(12).fill(true), 'each release table keeps its three columns');
    assert.equal(await p.ev('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, 'no overflow');
    if (width === 390) {
      // the toggle: its short words, whole in the page bar; its name whole
      const b = await p.ev("(() => { const b = document.querySelector('.pagebar .extra [data-f=\"maint\"]'), x = b.closest('.extra').getBoundingClientRect(), r = b.getBoundingClientRect(); return { text: b.innerText.trim(), name: b.getAttribute('aria-label'), whole: r.left >= x.left - 0.5 && r.right <= x.right + 0.5 }; })()");
      assert.deepEqual(b, { text: 'Maintenance', name: 'Show maintenance', whole: true });
      // each release's head: on two lines, its whole count with maintenance, nothing cut
      const heads = await p.ev(REL_HEAD_CUT);
      assert.equal(heads.length, 4);
      assert.deepEqual(heads.filter((h) => h.cut || !/ · \d+ maintenance$/.test(h.text)), [], 'no release head cut');
      assert.ok(heads.some((h) => h.lines >= 2), `a head wrapped to two lines (${JSON.stringify(heads)})`);
    }
    if (process.env.CL_SHOTS && width === 390) {
      for (const [sel, name] of [['#cl-unreleased', 'feed'], ['#cl-releases', 'releases']]) {
        await p.ev(`document.querySelector('${sel}').scrollIntoView()`);
        const { data } = await p.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(process.env.CL_SHOTS, `changelog-390-${name}.png`), Buffer.from(data, 'base64'));
      }
    }
    assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
  });
}

// nothing in Unreleased's head cut: the whole count, and Live or the late state with the data's age
const HEAD_CUT = "(() => { const h = document.querySelector('#cl-unreleased .card-head'), r = h.getBoundingClientRect(); const cut = [...h.querySelectorAll('.grow, #cl-un-n, #cl-live, #cl-live-t, #cl-live-age')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > r.right + 1 || e.getBoundingClientRect().bottom > r.bottom + 1).map((e) => e.id || e.className); return { cut, count: document.getElementById('cl-un-n').textContent, live: document.getElementById('cl-live').textContent }; })()";

test('at 390 px: the head shows the whole count with maintenance, and the age, live or late', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = manyFixture();
  for (let i = 1; i <= 300; i++) patch.progress.changelog.chores.push({ id: `chore-devteam-sync-v0.${i}.0`, kind: 'kit update', pr: 1000 + i, repo: 'home', merged_at: new Date(Date.now() - (200 + i) * 60000).toISOString(), released_in: null });
  patch.generated_at = new Date(Date.now() - 3.5 * 60000).toISOString();
  const { p, soon, go } = await openOn(t, patch, { width: 390, height: 844 });
  await go('#progress?pt=changelog&maint=1');
  await p.ev(HEADERS);
  await soon("document.getElementById('cl-un-n').textContent.endsWith('· 371 maintenance') && !document.getElementById('cl-live').hidden", 'the count with maintenance');
  assert.deepEqual(await p.ev(HEAD_CUT), { cut: [], count: '3 tickets merged, not in a release yet · 371 maintenance', live: 'Live · data from 3 minutes ago' });
  await p.ev("window.__hdr['x-devteam-stale'] = 'true'");
  await soon("document.getElementById('cl-live').classList.contains('behind')", 'late');
  assert.deepEqual(await p.ev(HEAD_CUT), { cut: [], count: '3 tickets merged, not in a release yet · 371 maintenance', live: 'Running late · data from 3 minutes ago' });
  assert.equal(await p.ev('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, 'no overflow');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// Real titles, 30 to 200 characters, in Unreleased and in releases: each row's Merged sits inside its card, at a
// phone's width and a desk's. A long title shortens (an ellipsis, the whole of it in the link's title) on a desk and
// wraps on a phone; it never pushes Merged out of the card. CL_SHOTS=<dir> keeps a screenshot of each width.
const WORDS = 'Show each merge with how long ago it landed so the owner sees the work happen as it does in the feed and every release table without a reload'.split(' ');
const titleOf = (n) => { let s = ''; for (let i = 0; s.length < n; i++) s += `${s ? ' ' : ''}${WORDS[i % WORDS.length]}`; return s.slice(0, n); };
function longFixture(now = Date.now()) {
  const { patch, ids } = changelogFixture(now);
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const lens = [30, 45, 60, 90, 120, 160, 200];
  const base = patch.progress.tickets.find((x) => x.id === ids.tReleased);
  for (const x of patch.progress.tickets) if (x.merged_at) x.title = titleOf(lens[x.id.length % lens.length]);
  for (let r = 2; r <= 4; r++) patch.progress.changelog.releases.push({ repo: 'home', tag: `v0.${r}.0`, at: iso((20 - r * 4) * 1440) });
  let n = 0;
  for (const rel of [null, 'v0.4.0', 'v0.3.0', 'v0.2.0', 'v0.1.0']) for (const len of lens) {
    n++;
    patch.progress.tickets.push({ ...base, id: `web-app-${String(n + 10).padStart(2, '0')}-long`, title: titleOf(len), merged_at: iso(n * 97), released_in: rel, pr: 500 + n, stage: rel ? 'released' : 'merged' });
  }
  return { patch, ids, longest: titleOf(200) };
}
// each row's Merged against its card: inside, and its words whole
const MERGED_IN = `(() => [...document.querySelectorAll('#cl-feed > li, .cl-rel tbody tr[data-row]')].map((row) => {
  const card = row.closest('.card').getBoundingClientRect(), t = row.querySelector('time.cl-age'), r = t.getBoundingClientRect();
  const cell = t.closest('td, li').getBoundingClientRect();
  const box = t.closest('.cell') || t;
  return { inside: r.width > 0 && r.left >= card.left - 0.5 && r.right <= card.right + 0.5 && r.right <= cell.right + 0.5, whole: box.scrollWidth <= box.clientWidth + 1, title: row.querySelector('.cl-title, .cl-branch').textContent.length };
}))()`;

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`long titles at ${width} px: every row's Merged sits inside its card, in Unreleased and each release`, { ...CHROME, timeout: 120000 }, async (t) => {
    const { patch, longest } = longFixture();
    const { p, soon, go } = await openOn(t, patch, { width, height });
    await go('#progress?pt=changelog');
    await soon("document.querySelectorAll('#cl-releases .cl-rel').length === 4 && document.querySelectorAll('#cl-feed > li').length >= 10", 'the feed and four releases');
    const rows = await p.ev(MERGED_IN);
    assert.ok(rows.length >= 38, `every row measured (${rows.length})`);
    assert.ok(rows.some((r) => r.title === 200), 'a 200-character title among them');
    assert.deepEqual(rows.filter((r) => !r.inside || !r.whole), [], "no row's Merged cut or out of its card");
    assert.equal(await p.ev('document.documentElement.scrollWidth - document.documentElement.clientWidth'), 0, 'no overflow');
    // the longest title: whole in its link's title; shortened on a desk, wrapped whole on a phone
    const L = await p.ev(`(() => { const a = [...document.querySelectorAll('.cl-rel a.cl-link')].find((x) => x.querySelector('.cl-title').textContent === ${JSON.stringify(longest)}); const c = a.closest('.cl-t'); return { title: a.title, cut: c.scrollWidth > c.clientWidth + 1, lines: Math.round(c.getBoundingClientRect().height / (parseFloat(getComputedStyle(c).lineHeight) || 18)) }; })()`);
    assert.ok(L.title.endsWith(longest), 'the whole title in the link\'s title');
    if (width > 560) assert.equal(L.cut, true, 'on a desk, shortened with an ellipsis');
    else assert.deepEqual([L.cut, L.lines > 1], [false, true], 'on a phone, wrapped whole');
    if (process.env.CL_SHOTS) {
      await p.ev("document.querySelector('#cl-releases').scrollIntoView()");
      const { data } = await p.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(process.env.CL_SHOTS, `changelog-long-${width}.png`), Buffer.from(data, 'base64'));
    }
    assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
  });
}

// A row leaving Unreleased (released, or out of the goal) takes only itself out: the rows kept are not taken out and
// put back, so a link focused in one keeps the focus (WCAG 2.4.3), whether a ticket above it moves into a new release
// or a maintenance merge above it is released.
test('live: a row released above a focused link leaves the focus where it was', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = manyFixture();
  const { p, soon, go } = await openOn(t, patch);
  // (a) a ticket above moves into a new release; focus on the bottom row's PR link
  await go('#progress?pt=changelog');
  await soon("document.querySelectorAll('#cl-feed > li').length === 3", 'three tickets');
  await p.ev("(() => { const rows = document.querySelectorAll('#cl-feed > li'); rows.forEach((li, i) => { li.__kept = i; }); const a = rows[2].querySelector('a.cl-pr'); a.focus(); window.__f = a; })()");
  assert.equal(await p.ev('document.activeElement === window.__f'), true, 'focused');
  await p.ev(`(() => { const fx = window.__fx; fx.progress.changelog.releases.push({ repo: 'devteam-kit', tag: 'v0.9.0', at: new Date(Date.now() - 60000).toISOString() }); fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tMergedKit)}).released_in = 'v0.9.0'; })()`);
  await soon("document.querySelectorAll('#cl-feed > li').length === 2 && [...document.querySelectorAll('#cl-releases .cl-rel .tag')].some((x) => x.textContent === 'v0.9.0')", 'the ticket in its new release');
  assert.deepEqual(await p.ev("[...document.querySelectorAll('#cl-feed > li')].map((li) => li.__kept ?? null)"), [1, 2], 'the rows kept are the same elements');
  assert.equal(await p.ev('document.activeElement === window.__f && window.__f.isConnected'), true, 'the focus is still on that link');
  // (b) Show maintenance's feed: focus on row 40's PR link, then the merge on row 5 is released
  await go('#progress?pt=changelog&maint=1');
  await soon("document.querySelectorAll('#cl-feed > li').length === 60", 'sixty rows');
  await p.ev("(() => { const a = document.querySelectorAll('#cl-feed > li')[39].querySelector('a.cl-pr'); a.focus(); window.__f = a; })()");
  assert.equal(await p.ev("document.querySelectorAll('#cl-feed > li')[4].querySelector('.cl-branch').textContent"), 'chore-bulk-5');
  await p.ev("window.__fx.progress.changelog.chores.find((c) => c.id === 'chore-bulk-5').released_in = 'v0.7.0'");
  await soon("![...document.querySelectorAll('#cl-feed .cl-branch')].some((x) => x.textContent === 'chore-bulk-5')", 'the merge gone from the feed');
  assert.equal(await p.ev('document.activeElement === window.__f && window.__f.isConnected'), true, 'the focus is still on row 40\'s link');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// A merge that lands while the reader is scrolled below the feed's top pops in above what they read: the page scrolls
// by its height, so the rows on screen stay where they were. At the top, the page stays at the top (the merge shows).
test('live: a merge landing above the reader keeps the rows on screen where they were', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = manyFixture();
  const { p, soon, go } = await openOn(t, patch, { width: 1440, height: 700 });
  await go('#progress?pt=changelog&maint=1');
  await soon("document.querySelectorAll('#cl-feed > li').length === 60", 'sixty rows');
  const land = (id, pr) => p.ev(`window.__fx.progress.changelog.chores.push({ id: '${id}', kind: 'chore', pr: ${pr}, repo: 'home', merged_at: new Date(Date.now() - 2000).toISOString(), released_in: null })`);
  // scrolled so row 31 is at the top
  await p.ev("(() => { const li = document.querySelectorAll('#cl-feed > li')[30]; window.__r = li; window.scrollTo(0, li.getBoundingClientRect().top + window.scrollY); })()");
  await soon('Math.abs(window.__r.getBoundingClientRect().top) <= 1', 'row 31 at the top');
  const before = await p.ev('window.__r.getBoundingClientRect().top');
  await land('chore-new-1', 900);
  await soon("document.querySelector('#cl-feed > li .cl-branch').textContent === 'chore-new-1'", 'the merge on top');
  assert.ok(Math.abs(await p.ev('window.__r.getBoundingClientRect().top') - before) <= 1, 'row 31 where it was');
  // at the page's top: it stays there, the new merge in view
  await p.ev('window.scrollTo(0, 0)');
  await soon('window.scrollY === 0', 'at the top');
  await land('chore-new-2', 901);
  await soon("document.querySelector('#cl-feed > li .cl-branch').textContent === 'chore-new-2'", 'the next merge on top');
  assert.equal(await p.ev('window.scrollY'), 0, 'still at the top');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// A feed row whose title, PR, kind or PR link changed is drawn again; a release with no maintenance says "0
// maintenance" in its head once Show maintenance is on.
test("live: a feed row that changed is drawn again; Show maintenance redraws a release head with none", { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = changelogFixture();
  const { p, soon, go } = await openOn(t, patch);
  await go('#progress?pt=changelog&maint=1');
  const ROW = (sel) => `[...document.querySelectorAll('#cl-feed > li')].find((li) => li.dataset.key === ${JSON.stringify(sel)})`;
  const tk = ROW(`t:${ids.tMerged}`), ch = ROW('c:home:11:chore-secret-20261205');
  await soon(`!!${tk} && !!${ch}`, 'the ticket and the chore in the feed');
  const fx = (js) => p.ev(`(() => { const fx = window.__fx; const t = fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tMerged)}); const c = fx.progress.changelog.chores.find((x) => x.id === 'chore-secret-20261205'); ${js} })()`);
  await fx("t.title = 'Card capture, retitled'");
  await soon(`${tk}.querySelector('.cl-title').textContent === 'Card capture, retitled'`, 'the new title');
  await fx('t.pr = 99');
  await soon(`${tk}.querySelector('.cl-pr').textContent === '#99'`, 'the new PR');
  await fx("c.kind = 'chore'");
  await soon(`${ch}.querySelector('.badge').textContent === 'chore'`, 'the new kind');
  await fx("fx.progress.changelog.pr_base.home = 'https://github.com/o/moved'");
  await soon(`${tk}.querySelector('a.cl-pr').href === 'https://github.com/o/moved/pull/99'`, "the PR link to the repo's new place");
  // a release with only a ticket: no maintenance; off, its head doesn't count any, on, it says 0
  await go('#progress?pt=changelog');
  await p.ev(`(() => { const fx = window.__fx; fx.progress.changelog.releases.push({ repo: 'home', tag: 'v0.2.0', at: new Date(Date.now() - 86400000).toISOString() }); fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tMerged)}).released_in = 'v0.2.0'; })()`);
  const HEAD2 = "(() => { const c = [...document.querySelectorAll('#cl-releases .cl-rel')].find((x) => x.dataset.rel === 'home v0.2.0'); return c ? c.querySelector('.card-head .grow').textContent : null; })()";
  await soon(`/· 1 ticket$/.test(${HEAD2} || '')`, 'v0.2.0, one ticket');
  await p.click('.pagebar .extra [data-f="maint"]');
  await soon(`location.hash === '#progress/changelog?maint=1'`, 'maint=1');
  await soon(`/· 1 ticket · 0 maintenance$/.test(${HEAD2} || '')`, 'its head: 0 maintenance');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// manyFixture's like, short enough that a merge above changes the page's height: 16 more unreleased tickets, home and
// devteam-kit in turn; four releases newer than v0.1.0 (v0.2.0 to v0.5.0), three tickets and a chore each; 20
// unreleased chores. Off, Show maintenance shows 19 rows and five releases, four of them until Show more.
function anchorFixture(now = Date.now()) {
  const { patch, ids } = changelogFixture(now);
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const base = patch.progress.tickets.find((x) => x.id === ids.tMerged);
  const tk = (id, repo, minAgo, pr, rel) => ({ ...base, id, title: `Anchor ${id}`, repo, merged_at: iso(minAgo), pr, stage: rel ? 'released' : 'merged', released_in: rel });
  for (let i = 1; i <= 16; i++) patch.progress.tickets.push(tk(`anc-${String(i).padStart(2, '0')}-row`, i % 2 ? 'home' : 'devteam-kit', 60 + i * 10, 300 + i, null));
  for (let v = 2; v <= 5; v++) {
    patch.progress.changelog.releases.push({ repo: 'home', tag: `v0.${v}.0`, at: iso((15 - v) * 1440) });
    for (let j = 1; j <= 3; j++) patch.progress.tickets.push(tk(`rel-${v}${j}-row`, 'home', (15 - v) * 1440 + 60 * j, 400 + v * 10 + j, `v0.${v}.0`));
    patch.progress.changelog.chores.push({ id: `chore-rel-${v}`, kind: 'chore', pr: 500 + v, repo: 'home', merged_at: iso((15 - v) * 1440 + 300), released_in: `v0.${v}.0` });
  }
  for (let i = 1; i <= 20; i++) patch.progress.changelog.chores.push({ id: `chore-bulk-${i}`, kind: 'chore', pr: 600 + i, repo: 'home', merged_at: iso(65 + i * 10), released_in: null });
  return { patch, ids };
}
// where a feed row (by its key) or a release card (by its tag) is on screen, found afresh each time
const ROW_TOP = (key) => `([...document.querySelectorAll('#cl-feed > li')].find((x) => x.dataset.key === ${JSON.stringify(key)})?.getBoundingClientRect().top ?? null)`;
const CARD_TOP = (rel) => `([...document.querySelectorAll('#cl-releases > .cl-rel')].find((x) => x.dataset.rel === ${JSON.stringify(rel)})?.getBoundingClientRect().top ?? null)`;
const scrollTo = (p, soon, top, at = 0) => p.ev(`window.scrollTo(0, ${top} + window.scrollY - ${at})`).then(() => soon(`Math.abs(${top} - ${at}) <= 1`, 'scrolled there'));
const near = async (p, top, before, what) => { const now = await p.ev(top); assert.ok(now !== null && Math.abs(now - before) <= 1, `${what}: ${before} → ${now}`); };

// The anchor is every row and card on screen, not one: the first still on the page after the draw, or the one drawn
// again in its place, keeps what is being read where it was (within 1 px).
test('live: the rows on screen stay put when the top one is drawn again, a release card is the top, or a linked repo releases the top row', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = anchorFixture();
  const { p, soon, go } = await openOn(t, patch, { width: 1440, height: 500 });
  await go('#progress?pt=changelog');
  await soon("document.querySelectorAll('#cl-feed > li').length === 19 && document.querySelectorAll('#cl-releases > .cl-rel').length === 4", '19 rows, four releases');
  const merge = (id, pr) => `(() => { const t = window.__fx.progress.tickets.find((x) => x.id === ${JSON.stringify(id)}); t.stage = 'merged'; t.merged_at = new Date(Date.now() - 3000).toISOString(); t.pr = ${pr}; })();`;
  const retitle = (id, title) => `window.__fx.progress.tickets.find((x) => x.id === ${JSON.stringify(id)}).title = ${JSON.stringify(title)};`;
  // Q1: the top row's title changes in the read where a merge lands above it (its top 10 px above the screen, so it is
  // the top one)
  const k1 = 't:anc-08-row';
  await scrollTo(p, soon, ROW_TOP(k1), -10);
  const before1 = await p.ev(ROW_TOP(k1));
  await p.ev(merge(ids.tBuilding, 40) + retitle('anc-08-row', 'Anchor, retitled'));
  await soon(`document.querySelectorAll('#cl-feed > li').length === 20 && [...document.querySelectorAll('#cl-feed .cl-title')].some((x) => x.textContent === 'Anchor, retitled')`, 'the merge and the new title');
  await near(p, ROW_TOP(k1), before1, 'Q1: the top row, drawn again, where it was');
  // Q2: a release card the top, every card on screen drawn again (a title in each), as a merge lands above
  await scrollTo(p, soon, CARD_TOP('home v0.4.0'), -20);
  assert.ok(await p.ev(`(() => { const t = document.querySelector('#cl-releases > .cl-more').getBoundingClientRect().top; return t > window.innerHeight; })()`), 'Show more releases is below the screen: only cards drawn again are on it');
  const before2 = await p.ev(CARD_TOP('home v0.4.0'));
  const all = [2, 3, 4, 5].flatMap((v) => [1, 2, 3].map((j) => retitle(`rel-${v}${j}-row`, `Released ${v}${j}, retitled`))).join('');
  await p.ev(merge(ids.tPrompt, 41) + all);
  await soon(`document.querySelectorAll('#cl-feed > li').length === 21 && [...document.querySelectorAll('.cl-rel .cl-title')].some((x) => x.textContent === 'Released 41, retitled')`, 'the merge and the cards drawn again');
  await near(p, CARD_TOP('home v0.4.0'), before2, 'Q2: the release card read, drawn again, where it was');
  // Q3: devteam-kit cuts a release while the top row is one of its tickets: its rows leave the feed, the home rows stay
  // (anc-10's top 10 px above the screen, so the home row above it is off it)
  await scrollTo(p, soon, ROW_TOP('t:anc-10-row'), -10);
  const before3 = await p.ev(ROW_TOP('t:anc-11-row'));
  assert.ok(before3 > 0 && before3 < 500, 'the home row under it on screen');
  await p.ev(`(() => { const fx = window.__fx; fx.progress.changelog.releases.push({ repo: 'devteam-kit', tag: 'v1.0.0', at: new Date(Date.now() - 60000).toISOString() }); fx.progress.tickets.filter((x) => x.repo === 'devteam-kit' && x.merged_at && !x.released_in).forEach((x) => { x.released_in = 'v1.0.0'; }); })()`);
  await soon(`![...document.querySelectorAll('#cl-feed > li')].some((x) => x.dataset.key === 't:anc-10-row') && [...document.querySelectorAll('#cl-releases > .cl-rel')].some((x) => x.dataset.rel === 'devteam-kit v1.0.0')`, 'the kit rows released');
  await near(p, ROW_TOP('t:anc-11-row'), before3, 'Q3: the home row on screen where it was');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// A release cut while the reader is on the last card shown would push that card out: it stays, one more card shown,
// where it was. A reader who hasn't reached it sees the count unchanged.
test('live: a new release keeps the last card shown when the reader has reached it', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = anchorFixture();
  const { p, soon, go } = await openOn(t, patch, { width: 1440, height: 700 });
  await go('#progress?pt=changelog');
  await soon("document.querySelectorAll('#cl-releases > .cl-rel').length === 4", 'four releases');
  const RELS4 = "[...document.querySelectorAll('#cl-releases > .cl-rel')].map((x) => x.dataset.rel)";
  assert.deepEqual(await p.ev(RELS4), ['home v0.5.0', 'home v0.4.0', 'home v0.3.0', 'home v0.2.0']);
  await p.ev(`window.scrollTo(0, ${CARD_TOP('home v0.2.0')} + window.scrollY)`);
  await soon(`${CARD_TOP('home v0.2.0')} < window.innerHeight`, 'the last card on screen');
  const before = await p.ev(CARD_TOP('home v0.2.0'));
  const cut = (tag, id, ago) => p.ev(`(() => { const fx = window.__fx; fx.progress.changelog.releases.push({ repo: 'home', tag: '${tag}', at: new Date(Date.now() - ${ago}).toISOString() }); fx.progress.tickets.find((x) => x.id === '${id}').released_in = '${tag}'; })()`);
  await cut('v0.6.0', 'anc-01-row', 60000);
  await soon(`[...document.querySelectorAll('#cl-releases > .cl-rel')].some((x) => x.dataset.rel === 'home v0.6.0')`, 'the new release');
  assert.deepEqual(await p.ev(RELS4), ['home v0.6.0', 'home v0.5.0', 'home v0.4.0', 'home v0.3.0', 'home v0.2.0'], 'the card read stays, one more shown');
  await near(p, CARD_TOP('home v0.2.0'), before, 'and where it was');
  // at the top, the last card below the screen: the next release takes the last card out, five shown still
  await p.ev('window.scrollTo(0, 0)');
  await soon(`window.scrollY === 0 && ${CARD_TOP('home v0.2.0')} > window.innerHeight`, 'at the top, the last card below');
  await cut('v0.7.0', 'anc-03-row', 30000);
  await soon(`[...document.querySelectorAll('#cl-releases > .cl-rel')].some((x) => x.dataset.rel === 'home v0.7.0')`, 'the next release');
  assert.deepEqual(await p.ev(RELS4), ['home v0.7.0', 'home v0.6.0', 'home v0.5.0', 'home v0.4.0', 'home v0.3.0'], 'five shown, the oldest under Show more');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// Show maintenance pressed in the sticky bar mid-page: every card is drawn again and chores land above, yet the card
// read stays where it was. Another filter (the goal) puts the scroll back as before.
test('Show maintenance pressed mid-page keeps the card read where it was; the goal filter puts the scroll back as before', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch } = anchorFixture();
  const { p, soon, go } = await openOn(t, patch, { width: 1440, height: 500 });
  await go('#progress?pt=changelog');
  await soon("document.querySelectorAll('#cl-releases > .cl-rel').length === 4", 'four releases');
  await scrollTo(p, soon, CARD_TOP('home v0.5.0'), -20);
  // pressed where it is in the sticky bar (p.click would scroll it into view first)
  const press = async () => { const { x, y } = await p.ev("(() => { const r = document.querySelector('.pagebar .extra [data-f=maint]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()"); await p.clickAt(x, y); };
  const before = await p.ev(CARD_TOP('home v0.5.0'));
  await press();
  await soon(`location.hash === '#progress/changelog?maint=1' && document.querySelectorAll('#cl-feed [data-kind=chore]').length === 21`, 'the chores in');
  await near(p, CARD_TOP('home v0.5.0'), before, 'on: the card read where it was');
  const before2 = await p.ev(CARD_TOP('home v0.5.0'));
  await press();
  await soon(`location.hash === '#progress/changelog' && document.querySelectorAll('#cl-feed [data-kind=chore]').length === 0`, 'the chores out');
  await near(p, CARD_TOP('home v0.5.0'), before2, 'off: the card read where it was');
  // the goal, with maintenance on (a goal hides it: the chores above go): the scroll put back where it was (or as far
  // as the shorter page goes), not anchored
  await press();
  await soon(`location.hash === '#progress/changelog?maint=1' && document.querySelectorAll('#cl-feed [data-kind=chore]').length === 21`, 'the chores in again');
  await p.ev('window.scrollTo(0, 600)');
  await soon('window.scrollY === 600', 'scrolled');
  // no data read drawn from here: one landing between the pick (the address) and its draw (hashchange) would draw the
  // goal first, as a read, holding the row read instead (about 1 pick in 60 here)
  // kit-1770: the app's reads call render by its import, not window's, so the read itself is held: one read runs at a
  // time, so once the next one is held the one before it has drawn
  await p.ev("(() => { const f = window.fetch; window.fetch = (u, o) => { if (!String(u && u.url ? u.url : u).startsWith('/api/data')) return f(u, o); window.__held = true; return new Promise(() => {}); }; })()");
  await soon('window.__held === true', 'the data reads held');
  const goal = await p.ev("[...document.querySelectorAll('.pagebar .extra [data-f=\"goal\"] option')].map((o) => o.value).find(Boolean)");
  await p.ev(`(() => { const s = document.querySelector('.pagebar .extra [data-f="goal"]'); s.value = ${JSON.stringify(goal)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await soon(`location.hash.includes('goal=')`, 'the goal picked');
  await soon('window.scrollY === Math.min(600, document.documentElement.scrollHeight - window.innerHeight)', 'the scroll as it was');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// The draw measures where the reader is before it writes anything above the rows: the count, the note above the feed
// (Show maintenance on a project with no release tags) and Unreleased's None (the first merge after a release, and
// that merge released again) all move the page, and the card read stays where it was (within 1 px).
test('the card read holds through what the head writes: the untagged note, and None going and coming back', { ...CHROME, timeout: 120000 }, async (t) => {
  const { patch, ids } = anchorFixture();
  patch.progress.changelog.untagged = ['home'];
  const { p, soon, go } = await openOn(t, patch, { width: 1440, height: 500 });
  await go('#progress?pt=changelog');
  await soon("document.querySelectorAll('#cl-releases > .cl-rel').length === 4", 'four releases');
  await scrollTo(p, soon, CARD_TOP('home v0.5.0'), -20);
  const press = async () => { const { x, y } = await p.ev("(() => { const r = document.querySelector('.pagebar .extra [data-f=maint]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()"); await p.clickAt(x, y); };
  // (a) Show maintenance on and off, the note above the feed coming and going
  const before = await p.ev(CARD_TOP('home v0.5.0'));
  await press();
  await soon(`location.hash === '#progress/changelog?maint=1' && !document.getElementById('cl-note').hidden`, 'the chores in, and the note');
  assert.match(await p.ev("document.getElementById('cl-note').textContent"), /^This project has no release tags/);
  await near(p, CARD_TOP('home v0.5.0'), before, 'on: the card read where it was, the note above');
  const before2 = await p.ev(CARD_TOP('home v0.5.0'));
  await press();
  await soon(`location.hash === '#progress/changelog' && document.getElementById('cl-note').hidden`, 'the chores and the note out');
  await near(p, CARD_TOP('home v0.5.0'), before2, 'off: the card read where it was');
  // (b) every merge released: Unreleased reads None; the reader on v0.4.0 as the first merge lands, then is released
  await p.ev("window.__fx.progress.tickets.forEach((t) => { if (t.merged_at && !t.released_in) t.released_in = 'v0.5.0'; })");
  await soon("!document.getElementById('cl-empty').hidden && document.querySelectorAll('#cl-feed > li').length === 0", 'None');
  await scrollTo(p, soon, CARD_TOP('home v0.4.0'), -20);
  const before3 = await p.ev(CARD_TOP('home v0.4.0'));
  await p.ev(`(() => { const t = window.__fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tBuilding)}); t.stage = 'merged'; t.merged_at = new Date(Date.now() - 3000).toISOString(); t.pr = 40; })()`);
  await soon("document.getElementById('cl-empty').hidden && document.querySelectorAll('#cl-feed > li').length === 1", 'the first merge, None gone');
  await near(p, CARD_TOP('home v0.4.0'), before3, 'the first merge after a release: the card read where it was');
  const before4 = await p.ev(CARD_TOP('home v0.4.0'));
  await p.ev(`window.__fx.progress.tickets.find((x) => x.id === ${JSON.stringify(ids.tBuilding)}).released_in = 'v0.5.0'`);
  await soon("!document.getElementById('cl-empty').hidden && document.querySelectorAll('#cl-feed > li').length === 0", 'None again');
  await near(p, CARD_TOP('home v0.4.0'), before4, 'that merge released, None back: the card read where it was');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

// A release card taller than the screen: Show maintenance puts its maintenance rows between its tickets, and the row
// being read (the first whose top is on screen; the one above it, cut by the screen's top, is read) stays where it
// was, not only the card's top, far above the screen.
test('Show maintenance in a release card taller than the screen keeps the row read where it was', { ...CHROME, timeout: 120000 }, async (t) => {
  const now = Date.now();
  const { patch } = anchorFixture(now);
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const base = patch.progress.tickets.find((x) => x.released_in === 'v0.5.0');
  patch.progress.changelog.releases.push({ repo: 'home', tag: 'v0.6.0', at: iso(1440) });
  for (let j = 1; j <= 60; j++) {
    patch.progress.tickets.push({ ...base, id: `big-${String(j).padStart(2, '0')}-row`, title: `Big ${j}`, merged_at: iso(2 * 1440 + j * 20), pr: 1000 + j, released_in: 'v0.6.0' });
    patch.progress.changelog.chores.push({ id: `chore-big-${j}`, kind: 'chore', pr: 2000 + j, repo: 'home', merged_at: iso(2 * 1440 + j * 20 + 10), released_in: 'v0.6.0' });
  }
  const { p, soon, go } = await openOn(t, patch, { width: 1440, height: 500 });
  await go('#progress?pt=changelog');
  const ROW = "(document.querySelector('.cl-rel[data-rel=\"home v0.6.0\"] tr[data-key=\"t:big-40-row\"]')?.getBoundingClientRect().top ?? null)";
  await soon(`${ROW} !== null`, 'the tall card');
  await scrollTo(p, soon, ROW, 3);
  assert.ok(await p.ev(`${CARD_TOP('home v0.6.0')} < -500`), "the card's top far above the screen");
  const press = async () => { const { x, y } = await p.ev("(() => { const r = document.querySelector('.pagebar .extra [data-f=maint]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()"); await p.clickAt(x, y); };
  const before = await p.ev(ROW);
  await press();
  await soon("document.querySelectorAll('.cl-rel[data-rel=\"home v0.6.0\"] tbody tr').length === 120", "the card's maintenance rows in");
  await near(p, ROW, before, 'on: the row read where it was');
  const before2 = await p.ev(ROW);
  await press();
  await soon("document.querySelectorAll('.cl-rel[data-rel=\"home v0.6.0\"] tbody tr').length === 60", "the card's maintenance rows out");
  await near(p, ROW, before2, 'off: the row read where it was');
  assert.deepEqual(await p.ev('window.__errors'), [], 'no error');
});

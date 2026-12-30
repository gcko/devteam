// What the progress-changelog.chrome test files share (kit-2299): the changelog's data, the file's one dashboard and
// Chrome, and what the tests read of the page.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PORTS, bareProject, boardFixture, dashboardOnFreePort, dataPatchInit } from './kit.mjs';
import { cleanup } from './chrome.mjs';
import { FILE as CHROMES, closeTabs, devtoolsOf, fileChrome, tabOn, tabsOf } from './dashboard-library-fixture.mjs';

export const soonIn = (p, ms = 20000, server = null) => async (expr, what) => {
  const end = Date.now() + ms;
  for (;;) {
    let v, err = null;
    try { v = await p.ev(expr); } catch (e) { err = e; }
    if (v) return v;
    if (Date.now() > end) assert.fail(`timed out: ${what}${err ? `; last: ${err.message}` : ''}${server ? `; the server said, last: ${JSON.stringify(String(server()).slice(-600))}` : ''}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

// the board fixture, with a PR on each merged ticket and the changelog: v0.1.0 holds the released ticket and a kit
// update; a secret posting is unreleased
export function changelogFixture(now = Date.now()) {
  const { patch, ids } = boardFixture({ now });
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const prs = { [ids.tReleased]: 7, [ids.tMerged]: 9, [ids.tMergedReceipts]: 10, [ids.tMergedKit]: 31 };
  patch.progress.tickets = patch.progress.tickets.map((t) => ({ ...t, pr: prs[t.id] ?? null }));
  patch.progress.changelog = {
    releases: [{ repo: 'home', tag: 'v0.1.0', at: iso(15 * 1440) }],
    chores: [
      { id: 'chore-secret-20261205', kind: 'secret posting', pr: 11, repo: 'home', merged_at: iso(4 * 1440), released_in: null },
      { id: 'chore-devteam-sync-v0.9.0', kind: 'kit update', pr: 8, repo: 'home', merged_at: iso(18 * 1440), released_in: 'v0.1.0' },
    ],
    pr_base: { home: 'https://github.com/o/r', 'devteam-kit': 'https://github.com/o/kit' },
  };
  return { patch, ids };
}

// The file's one project and dashboard, started by its first openOn and stopped after its last test, and its one
// Chrome (fileChrome): one of each for every test took about 3 s of its 5 to 13. Each test still has a tab of its
// own, closed after it, the origin's storage cleared before its page loads, and its own data, patched in the
// page. A dashboard that has exited is started again for the next test.
const SERVER = { base: null, root: null, env: null, dash: null, port: null };
after(async () => {
  await CHROMES.chrome?.close();
  await SERVER.dash?.stop();
  if (SERVER.base) fs.rmSync(SERVER.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
async function fileServer() {
  if (!SERVER.env) { // set last: a start that fails is made again for the next test
    if (SERVER.base) fs.rmSync(SERVER.base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    const base = SERVER.base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-changelog-'));
    SERVER.root = bareProject(base, 'changelog');
    const env = { ...process.env, HOME: base, DEVTEAM_HUB_PORT: String(PORTS + 52), DEVTEAM_PORT_BASE: String(PORTS + 53), CLAUDE_CONFIG_DIR: path.join(base, 'claude'), CODEX_HOME: path.join(base, 'codex') };
    for (const k of Object.keys(env)) if (k.startsWith('DEVTEAM_') && !['DEVTEAM_HUB_PORT', 'DEVTEAM_PORT_BASE'].includes(k)) delete env[k];
    for (const k of ['TMUX', 'TMUX_PANE']) delete env[k];
    SERVER.env = env;
  }
  const { dash } = SERVER;
  if (dash && (dash.p.exitCode !== null || dash.p.signalCode !== null)) { console.log('the dashboard had exited: started again'); await dash.stop(); SERVER.dash = null; }
  if (!SERVER.dash) Object.assign(SERVER, await dashboardOnFreePort(SERVER.root, SERVER.env));
  return SERVER;
}

export async function openOn(t, patch, { width = 1440, height = 900 } = {}) {
  const later = cleanup(t);
  const { dash, port } = await fileServer();
  const [was, chrome] = [CHROMES.chrome, await fileChrome()];
  if (was && was !== chrome) console.log('Chrome had exited: started again');
  const dt = await devtoolsOf(chrome);
  const had = new Set(await tabsOf(dt));
  later(() => closeTabs(dt, had));
  const { p } = await tabOn(chrome, port);
  later(() => p.close());
  await p.send('Page.enable');
  await p.send('Runtime.enable');
  await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: dataPatchInit(patch) });
  const soon = soonIn(p, 20000, () => dash.out());
  const loaded = "document.readyState === 'complete' && !document.querySelector('main.waiting') && typeof DATA !== 'undefined' && !!DATA && !!DATA.progress.changelog";
  const go = async (hash) => {
    await p.send('Page.navigate', { url: 'about:blank' });
    await soon("location.href === 'about:blank'", 'about:blank');
    await p.send('Page.navigate', { url: `http://127.0.0.1:${port}/${hash}` });
    await soon(loaded, 'the page with its data');
    // the page's web fonts are in: one swapped in later moves every row under it. The layout first: a font is asked for
    // only once something drawn uses it
    await soon("(document.body.offsetHeight, document.fonts.status === 'loaded')", "the page's fonts");
  };
  return { p, soon, go };
}

// many merges and releases: 70 maintenance merges unreleased, and six more releases holding one each
export function manyFixture(now = Date.now()) {
  const { patch, ids } = changelogFixture(now);
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  for (let i = 1; i <= 70; i++) patch.progress.changelog.chores.push({ id: `chore-bulk-${i}`, kind: 'chore', pr: 100 + i, repo: 'home', merged_at: iso(60 + i), released_in: null });
  for (let i = 2; i <= 7; i++) {
    patch.progress.changelog.releases.push({ repo: 'home', tag: `v0.${i}.0`, at: iso((20 - i) * 1440) });
    patch.progress.changelog.chores.push({ id: `chore-rel-${i}`, kind: 'chore', pr: 200 + i, repo: 'home', merged_at: iso((20 - i) * 1440 + 60), released_in: `v0.${i}.0` });
  }
  return { patch, ids };
}

// /api/data's headers as a test sets them: x-devteam-stale, and the server's clock (Date) window.__skew ms ahead
export const HEADERS = `(() => {
  window.__hdr = {}; window.__skew = 0;
  const f0 = window.fetch;
  window.fetch = async (u, o) => {
    const r = await f0(u, o);
    if (!String(u && u.url ? u.url : u).startsWith('/api/data')) return r;
    const h = new Headers(r.headers);
    for (const [k, v] of Object.entries(window.__hdr)) h.set(k, v);
    if (window.__skew) h.set('date', new Date(Date.now() + window.__skew).toUTCString());
    return new Response(await r.text(), { status: r.status, statusText: r.statusText, headers: h });
  };
})()`;

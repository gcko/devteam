// Archive and Restore on a Library card, on a real dashboard over a real project, its artifacts landed in git and nothing
// patched (kit-2186, ARCHIVE-S1 and S2 end to end): the presses, the log they write, both counts, a reload, Undo. What a
// real server can't be made to do on cue is in library-archive-buttons.test.mjs. In real headless Chrome (skipped where it can't run).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import './lib/chrome.mjs';
import { CHROME, FILE, idsAre, libraryOn, putFiles } from './lib/dashboard-library-fixture.mjs';

const J = JSON.stringify;
const item = (slug) => `artifact:${slug}`;
const ARCHIVED_N = "(document.querySelector('#lib-tabs [data-tab=archived] .n')?.textContent ?? null)";
const SIDE_N = "document.getElementById('n-library').textContent";
const TOAST = "(document.querySelector('.toast:not(.out) .tt')?.textContent.replace(/\\s+/g, ' ').trim() ?? null)";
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

// the file's one Chrome, closed when it ends
after(() => FILE.chrome?.close());

test('Archive moves a landed card to the Archived tab and Restore moves it back: the counts, the log, a reload; Undo does the other press', { ...CHROME, timeout: 180000 }, async (t) => {
  const arts = 'docs/devteam/project/artifacts';
  const page = (title) => ({ 'artifact.json': J({ v: 1, title, summary: 'A page', by: 'supervisor', for: [] }), 'index.html': '<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body><p>x</p></body></html>\n' });
  const on = await libraryOn(t, { setup: (root) => {
    for (const s of ['pay-mock', 'pay-notes']) putFiles(path.join(root, arts, s), page(`The ${s}`));
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: root, encoding: 'utf8' });
    git('add', '-A', arts);
    git('commit', '-qm', 'two artifacts');
    return { root };
  } });
  const { p, soon, go, made } = on;
  const logDir = path.join(made.root, 'docs/devteam/run/log');
  const lines = () => (fs.existsSync(logDir) ? fs.readdirSync(logDir) : []).flatMap((f) => fs.readFileSync(path.join(logDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((l) => l.type === 'artifact').map((l) => [l.id, l.by, l.archived]);
  const [A, B] = [item('pay-mock'), item('pay-notes')];
  const shows = async (hash, ids, archived, side, what) => {
    await soon(`location.hash === ${J(hash)} && ${idsAre(ids)} && ${ARCHIVED_N} === ${J(archived)} && ${SIDE_N} === ${J(side)}`, what);
  };
  const line = (archived) => [A, 'owner', archived];
  await go('#library');
  await shows('#library', [A, B], null, '2', 'both on the Library tab, none archived');
  await pressOn(on, 'pay-mock', 'archive');
  await shows('#library', [B], '1', '1', 'archived: off the Library tab, both counts changed');
  await undo(on, 'Archived');
  await shows('#library', [A, B], null, '2', 'Undo after Archive restores it');
  await soon(`${TOAST} === 'Restored · Undo'`, 'the undo is a press of its own');
  assert.deepEqual(lines(), [line(true), line(false)], "a line for each, the owner's");
  await go('#library');
  await shows('#library', [A, B], null, '2', 'a reload: still on the Library tab');
  await pressOn(on, 'pay-mock', 'archive');
  await soon(`${TOAST} === 'Archived · Undo'`, 'archived, and it says so');
  await go('#library/archived');
  await shows('#library/archived', [A], '1', '1', 'a reload: on the Archived tab');
  await pressOn(on, 'pay-mock', 'restore');
  await shows('#library/archived', [], null, '2', 'restored: off the Archived tab, both counts changed');
  await undo(on, 'Restored');
  await shows('#library/archived', [A], '1', '1', 'Undo after Restore archives it');
  await soon(`${TOAST} === 'Archived · Undo'`, 'and says so');
  assert.deepEqual(lines().map((l) => l[2]), [true, false, true, false, true], 'five presses, five lines');
  assert.deepEqual(await p.ev('window.__errors ?? []'), []);
});

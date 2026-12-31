// What the upkeep-never-paused test files share (kit-2299): the ruling they cite and the file's one fixture.
import { after, beforeEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { json, monoFixture } from './kit.mjs';
import { cliRead } from './cli-source.mjs';

export const SUP = { DEVTEAM_ROLE: 'supervisor' };
// Every test here blocks (spawnSync), so node --test would print no result until the file ends, and run.mjs's
// timeout could name no test. One turn of the event loop before each lets the results so far out.
beforeEach(() => new Promise((r) => { setImmediate(r); }));

// One fixture a file, built by its first setup(): a project with one goal, Alpha. Building it took about a fifth of the
// file's time when each test had its own. Each setup() hands it out as it was built: run/ (the log, the caches) is
// put back whole, and the refs a test's commands make in passing are dropped: the fleet's host claims (refs/devteam/,
// here and at its origin) and origin/HEAD, which a plain fetch makes from git 2.48 on. A test that left
// HEAD, another ref, a worktree or the names git status lists (ignored files too) changed costs a new build. Not
// compared: .git/config, the content of ignored files outside run/, HOME, which a file's tests always shared, and the
// fixture's own home/ (Claude's and Codex's config) and tmux folder, which they share since kit-2299.
// The fixture goes after the file's last test, so a test's own done() does nothing.
const FILE = { F: null };
const RUN = 'docs/devteam/run';
const PASSING = /^refs\/(devteam\/|remotes\/origin\/HEAD )/;
const refsOf = (F, dir) => F.g(['for-each-ref', '--format=%(refname) %(objectname)'], dir).split('\n').filter(Boolean);
const treeOf = (F) => [F.g(['rev-parse', 'HEAD'], F.old), F.g(['worktree', 'list', '--porcelain'], F.old),
  ...[F.old, F.org].flatMap((dir) => ['', ...refsOf(F, dir).filter((r) => !PASSING.test(r))]),
  ...F.g(['status', '--porcelain', '--ignored', '--untracked-files=all'], F.old).split('\n').filter((l) => !l.includes(`${RUN}/`))].join('\n');
const drop = (F) => { for (const dir of [F.old, F.org]) for (const r of refsOf(F, dir)) if (PASSING.test(r)) F.g(['update-ref', '--no-deref', '-d', r.split(' ')[0]], dir); };
const finish = () => { const { F } = FILE; FILE.F = null; F?.done(); };
after(finish);
function build() {
  const F = monoFixture('upkeep-file');
  FILE.F = F;
  const first = (s) => s.split('\n')[0].trim();
  const Q = first(F.ok(F.old, ['ask', '--reasons', 'missing-info', '--question', 'Ship it?', '--choices', '[{"label":"Yes"},{"label":"No"}]'], SUP));
  F.G = first(F.ok(F.old, ['goal', 'add', '--title', 'Alpha', '--priority', '1', '--from', Q], SUP));
  drop(F);
  fs.cpSync(path.join(F.old, RUN), path.join(F.base, 'run-as-built'), { recursive: true, preserveTimestamps: true });
  F.tree = treeOf(F);
}
export function setup(name) {
  if (FILE.F && treeOf(FILE.F) !== FILE.F.tree) { console.log(`${name}: the test before it changed more than ${RUN} and the refs made in passing: a new fixture`); finish(); }
  if (!FILE.F) build();
  else {
    drop(FILE.F);
    fs.rmSync(path.join(FILE.F.old, RUN), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.cpSync(path.join(FILE.F.base, 'run-as-built'), path.join(FILE.F.old, RUN), { recursive: true, preserveTimestamps: true });
  }
  const { F } = FILE;
  const { old, run, ok, G } = F;
  const logDir = path.join(old, RUN, 'log');
  const lines = () => fs.readdirSync(logDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(logDir, f), 'utf8').split('\n').filter(Boolean));
  const owner = (args) => ok(old, [...args, '--owner']);
  const upkeep = () => json(ok(old, ['goal', 'show', 'upkeep', '--json']));
  const mode = (id) => { const g = id === 'upkeep' ? upkeep() : json(ok(old, ['goal', 'show', id, '--json'])); return id === 'upkeep' ? g.hold_view.mode : g.hold_view?.mode ?? g.hold?.mode ?? 'run'; };
  const status = () => run(old, ['fleet', 'status', '--no-fetch'], SUP);
  return { ...F, G, lines, owner, upkeep, mode, status, logDir, done: () => {} };
}

// check-ticket's verdict rules, loaded from the script by themselves: fillInOnly (what a later edit
// to a review record may fill in without voiding the verdicts after it) and verdictHolds (whether a
// verdict at V still holds at a later head), the latter against a throwaway git repo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { kit, gitReadFns } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR']) delete process.env[k];

const src = cliRead(fs.readFileSync, fs, path.join(kit, 'scripts', 'devteam.mjs'), 'utf8');
// a top-level function, from its line to the next column-0 "}"; a top-level const, its one line
function cut(name) {
  let i = src.indexOf(`\nfunction ${name}(`);
  if (i >= 0) { const j = src.indexOf('\n}\n', i); assert.ok(j > i, `the end of function ${name}`); return src.slice(i + 1, j + 2); }
  i = src.indexOf(`\nconst ${name} =`);
  assert.ok(i >= 0, `${name} is declared in devteam.mjs`);
  return src.slice(i + 1, src.indexOf('\n', i + 1));
}
// a handoff note's path as fleet's isHandoffFile matches it, for any project folder
const fns = vm.runInContext(`${['tableCells', 'disposed', 'fillInOnly', 'verdictHolds', 'verdictRefusal'].map(cut).join('\n')}\n;({ fillInOnly, verdictHolds, verdictRefusal })`, vm.createContext({ isHandoffFile: (f) => /^[^]*\/(tickets|plans)\/[^/]+\/handoff\.md$/.test(f ?? '') }));
const { fillInOnly, verdictHolds, verdictRefusal } = fns;

const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
// a final review record: a Reviewer line, a Records line, one Important finding, the verdict
const record = ({ reviewer = 'reviewer-a', records = null, finding = 'handles no error', disp = '', verdict = 'APPROVE', sha = SHA } = {}) =>
  `# Final review, pass 1\n\n${reviewer ? `- Reviewer: ${reviewer}\n` : ''}- Reviewed: the whole branch\n${records ? `- Records: ${records}\n` : ''}\n| Id | Severity | Rule | Where | Finding | Disposition |\n|---|---|---|---|---|---|\n| F1 | Important | spec | a.js:1 | ${finding} | ${disp} |\n\nVerdict: ${verdict} ${sha}\n`;

test('A1: an added Records line is a fill-in, where verdictHolds allows one', () => {
  assert.equal(fillInOnly(record(), record({ records: SHA2 }), true), true);
  assert.equal(fillInOnly(record(), record({ records: SHA2 }), false), false, 'not where the record existed at V');
  assert.equal(fillInOnly(record(), record({ records: SHA2 })), false, 'not by default');
});

test('A2: a Reviewer line, a Records line and a filled Disposition in one edit', () => {
  assert.equal(fillInOnly(record({ reviewer: null }), record({ records: SHA2, disp: 'fixed' }), true), true);
});

test('A3: every other change to a record is still a change', () => {
  const cases = {
    'a Records line changed': [record({ records: SHA }), record({ records: SHA2 })],
    'a Records line removed': [record({ records: SHA }), record()],
    'a second Records line': [record({ records: SHA }), record({ records: SHA }).replace(`- Records: ${SHA}\n`, `- Records: ${SHA}\n- Records: ${SHA2}\n`)],
    'a Records line that is no full sha': [record(), record({ records: 'abc123' })],
    'a Records line and another line': [record(), record({ records: SHA2 }).replace('- Reviewed:', 'Also fine.\n- Reviewed:')],
    'an edited finding': [record(), record({ finding: 'fine really' })],
    'two Records lines added at once': [record(), record({ records: SHA }).replace(`- Records: ${SHA}\n`, `- Records: ${SHA}\n- Records: ${SHA2}\n`)],
    'two Reviewer lines added at once': [record({ reviewer: null }), record().replace('- Reviewer: reviewer-a\n', '- Reviewer: reviewer-a\n- Reviewer: reviewer-b\n')],
    'a malformed Records line counts as present': [record().replace('- Reviewed:', '-Records: abc\n- Reviewed:'), record({ records: SHA2 }).replace('- Reviewed:', '-Records: abc\n- Reviewed:')],
  };
  for (const [what, [a, b]] of Object.entries(cases)) assert.equal(fillInOnly(a, b, true), false, what);
});

test('A4: a filled Disposition and an added Reviewer line still fill in', () => {
  assert.equal(fillInOnly(record(), record({ disp: 'fixed' })), true);
  assert.equal(fillInOnly(record({ reviewer: null }), record()), true);
  assert.equal(fillInOnly(record({ disp: 'fixed' }), record({ disp: 'wrong' })), false, 'a given disposition stays');
});

// The repo: main has a.js; the branch adds a code commit (V0) and then the review record (V).
let dir, R, V0, V;
const DIR = 'docs/t/reviews/';
const FINAL = `${DIR}final-1.md`;
const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const commit = (msg) => { g('add', '-A'); g('commit', '-qm', msg); return g('rev-parse', 'HEAD'); };
const revert = () => { g('revert', '--no-edit', 'HEAD'); return g('rev-parse', 'HEAD'); };
const from = (name, sha) => g('checkout', '-q', '-B', name, sha);
const holds = (v = V) => verdictHolds(v, g('rev-parse', 'HEAD'), DIR, R);
// a "does not hold" is only worth something when the range it judged has commits in it
const refused = (v = V) => { assert.notEqual(g('rev-list', `${v}..HEAD`, '^main'), '', 'the range has commits'); return !holds(v); };

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-ticket-'));
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'Test');
  g('config', 'user.email', 'test@example.com');
  g('config', 'commit.gpgsign', 'false');
  put('a.js', 'one\n');
  commit('base');
  g('checkout', '-q', '-b', 'ticket/t');
  put('a.js', 'one\ntwo\n');
  V0 = commit('work');
  put(FINAL, record({ sha: V0 }));
  V = commit('final-1');
  R = { git: gitReadFns(dir).git, mainRef: () => 'main' };
});
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

test('B1: a record edit and its exact revert change nothing', () => {
  from('case-1', V);
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  commit('rewrite a finding');
  revert();
  assert.equal(holds(), true);
});

test('B2: a code change and its exact revert change nothing', () => {
  from('case-2', V);
  put('a.js', 'one\ntwo\nthree\n');
  commit('code');
  revert();
  assert.equal(holds(), true);
});

test('B3: a hand restore that is not the exact inverse still voids', () => {
  from('case-3', V);
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  commit('rewrite a finding');
  put(FINAL, record({ sha: V0 }).replace('# Final review, pass 1', '# Final review'));
  commit('restore, with another change');
  assert.equal(refused(), true);
});

test('B4: a record edit with no revert voids', () => {
  from('case-4', V);
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  commit('rewrite a finding');
  assert.equal(refused(), true);
});

test('B5: a commit between a pair is still judged', () => {
  from('case-5', V);
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  const x = commit('rewrite a finding');
  put('a.js', 'one\ntwo\nthree\n');
  commit('code');
  g('revert', '--no-edit', x);
  assert.equal(refused(), true);
});

test('B6: a record written after V0 gains its Records line (the kit-64 shape)', () => {
  from('case-6', V0);
  put(FINAL, record({ sha: V0 }));
  commit('final-1');
  put(FINAL, record({ sha: V0, records: V0 }));
  commit('final-1 names its records');
  assert.equal(holds(V0), true);
});

test('B7: a dissent added and reverted still voids', () => {
  from('case-7', V);
  put(`${DIR}final-1b.md`, record({ reviewer: 'reviewer-b', verdict: 'CHANGES', sha: V0 }));
  commit('final-1b says CHANGES');
  revert();
  assert.equal(refused(), true);
});

test('B8: a record that existed at V cannot gain a Records line', () => {
  from('case-8', V);
  put(FINAL, record({ sha: V0, records: V }));
  commit('final-1 names its records');
  assert.equal(refused(), true);
});

test('B9: an edit, its revert and the revert of that leave the edit judged', () => {
  from('case-9', V);
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  commit('rewrite a finding');
  revert();
  revert();
  assert.equal(refused(), true);
});

test('B10: a commit already paired is never the match of a second one', () => {
  from('case-10', V);
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  commit('X1: rewrite a finding');
  put(FINAL, record({ sha: V0 }));
  put('a.js', 'one\ntwo\nthree\n');
  const w = commit('W: restore it, and change code');
  put(FINAL, record({ sha: V0, finding: 'fine really' }));
  commit('X2: rewrite it again');
  revert();
  g('revert', '--no-edit', w);
  // X1 pairs with Y (X2's revert); W with W's revert; X2's rewrite is what stands at the head
  assert.match(cliRead(fs.readFileSync, fs, path.join(dir, FINAL), 'utf8'), /fine really/);
  assert.equal(refused(), true);
});

// A repo that holds none of the project's records (check-ticket's reviewsDir null: only home, when
// its project folder lives outside it; a repo link always holds its own). The branch's own commits
// are all work, so any of them voids; a clean merge of main keeps the verdict, as supervisor.md
// says. (kit-1891, PR #1474, had a dir: its refusal came from judging main's own merges, L9.)
let ld, LR, LV, LMAIN0;
const lg = (...args) => execFileSync('git', args, { cwd: ld, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const lput = (file, text) => { fs.mkdirSync(path.dirname(path.join(ld, file)), { recursive: true }); fs.writeFileSync(path.join(ld, file), text); };
const lcommit = (msg) => { lg('add', '-A'); lg('commit', '-qm', msg); return lg('rev-parse', 'HEAD'); };
const lines = (n, edit = {}) => Array.from({ length: n }, (_, i) => edit[i] ?? `line ${i}`).join('\n') + '\n';
// main moves on from where the link cases started, on a branch of its own name, then the case
// branch merges it in, as GitHub's update-branch does (a merge commit, main as the second parent)
const mainMoves = (name, files) => { lg('checkout', '-q', '-B', name, LMAIN0); for (const [f, t] of Object.entries(files)) lput(f, t); return lcommit(`${name}: main moves on`); };
const lfrom = (name, sha = LV) => lg('checkout', '-q', '-B', name, sha);
const lholds = (v = LV) => verdictHolds(v, lg('rev-parse', 'HEAD'), null, LR);
const linkR = (mainName) => ({ git: gitReadFns(ld).git, mainRef: () => mainName });

before(() => {
  ld = fs.mkdtempSync(path.join(os.tmpdir(), 'check-ticket-link-'));
  lg('init', '-q', '-b', 'main');
  lg('config', 'user.name', 'Test');
  lg('config', 'user.email', 'test@example.com');
  lg('config', 'commit.gpgsign', 'false');
  lput('lib.js', lines(30));
  lput('c.js', 'c\n');
  LMAIN0 = lcommit('base');
  lg('checkout', '-q', '-b', 'ticket/k');
  lput('lib.js', lines(30, { 2: 'line 2, the work' }));
  LV = lcommit('work');
});
after(() => { if (ld) fs.rmSync(ld, { recursive: true, force: true }); });

test('L1: no records here, a clean merge of main that touched other files keeps the verdict', () => {
  const m = mainMoves('main-l1', { 'c.js': 'c changed on main\n' });
  LR = linkR('main-l1');
  lfrom('case-l1');
  lg('merge', '-q', '--no-ff', '--no-edit', m);
  assert.notEqual(lg('rev-parse', 'HEAD'), LV);
  assert.equal(lholds(), true);
});

test('L2: no records here, a clean merge of main that touched the same file elsewhere keeps it (git\'s own merge)', () => {
  const m = mainMoves('main-l2', { 'lib.js': lines(30, { 25: 'line 25, main' }) });
  LR = linkR('main-l2');
  lfrom('case-l2');
  lg('merge', '-q', '--no-ff', '--no-edit', m);
  // the own diff moved though the work didn't, so it is the merge-tree comparison that keeps it
  assert.notEqual(lg('diff', '--binary', `main-l2...${LV}`), lg('diff', '--binary', 'main-l2...HEAD'));
  assert.equal(lholds(), true);
});

test('L3: no records here, a code commit after the verdict voids it', () => {
  LR = linkR('main');
  lfrom('case-l3');
  lput('lib.js', lines(30, { 2: 'line 2, the work', 10: 'line 10, more work' }));
  lcommit('more work');
  assert.equal(lholds(), false);
});

test('L4: no records here, a file where review records would be is still work, and voids', () => {
  LR = linkR('main');
  lfrom('case-l4');
  // "null…": what file.startsWith(dir) would match, were a null dir let through to the record test
  lput('nullreviews/final-2.md', record({ sha: LV }));
  lcommit('a record');
  assert.equal(lholds(), false);
});

test('L5: no records here, a merge of main with a hand edit voids', () => {
  const m = mainMoves('main-l5', { 'c.js': 'c changed on main\n' });
  LR = linkR('main-l5');
  lfrom('case-l5');
  lg('merge', '-q', '--no-ff', '--no-commit', m);
  lput('lib.js', lines(30, { 2: 'line 2, the work', 20: 'slipped in' }));
  lcommit('merge main-l5');
  assert.equal(lholds(), false);
});

test('L6: no records here, a merge of main with a conflict resolved by hand voids', () => {
  const m = mainMoves('main-l6', { 'lib.js': lines(30, { 2: 'line 2, main' }) });
  LR = linkR('main-l6');
  lfrom('case-l6');
  assert.throws(() => lg('merge', '-q', '--no-ff', '--no-edit', m), 'the merge conflicts');
  lput('lib.js', lines(30, { 2: 'line 2, the work and main' }));
  lcommit('merge main-l6, resolved');
  assert.equal(lholds(), false);
});

test('L7: no records here, a clean merge of a branch that is not on main voids', () => {
  // an empty commit off main: nothing for the commit walk to refuse, so only the merge-parent rule can
  lg('checkout', '-q', '-B', 'other-l7', LMAIN0);
  lg('commit', '-q', '--allow-empty', '-m', 'not main');
  const o = lg('rev-parse', 'HEAD');
  LR = linkR('main');
  lfrom('case-l7');
  lg('merge', '-q', '--no-ff', '--no-edit', o);
  assert.equal(lholds(), false);
});

test('L8: no records here, a verdict at a commit that is not an ancestor of the head voids', () => {
  LR = linkR('main');
  lfrom('case-l8a');
  lput('lib.js', lines(30, { 2: 'line 2, another try' }));
  const elsewhere = lcommit('another try');
  lfrom('case-l8b');
  assert.equal(lholds(elsewhere), false);
  assert.equal(verdictHolds(LV, LV, null, LR), true, 'at its own commit it holds');
});

// main's own history holds a merge git wouldn't make by itself (a conflict resolved by hand), and
// main also touched the work's file: the branch's clean merge of main is all that is judged
const mainWithHandMerge = (name) => {
  lg('checkout', '-q', '-B', `${name}-side`, LMAIN0);
  lput('c.js', 'c, side\n');
  const side = lcommit('side');
  lg('checkout', '-q', '-B', name, LMAIN0);
  lput('c.js', 'c, main\n');
  lcommit('main');
  assert.throws(() => lg('merge', '-q', '--no-ff', '--no-edit', side), 'the merge on main conflicts');
  lput('c.js', 'c, main and side\n');
  lcommit(`merge ${name}-side, resolved`);
  lput('lib.js', lines(30, { 25: 'line 25, main' }));
  return lcommit('main touches the work\'s file');
};

test('L9: a conflict-resolved merge already on main is main\'s; the branch\'s clean merge of main keeps the verdict', () => {
  const m = mainWithHandMerge('main-l9');
  LR = linkR('main-l9');
  lfrom('case-l9');
  lg('merge', '-q', '--no-ff', '--no-edit', m);
  assert.notEqual(lg('diff', '--binary', `main-l9...${LV}`), lg('diff', '--binary', 'main-l9...HEAD'), 'judged by the merge-tree path');
  assert.equal(lholds(), true);
  // with records here too (dir set): the same
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), 'docs/t/reviews/', LR), true);
});

test('L10: with such a merge on main, the branch\'s own merge of main with a hand edit still voids', () => {
  const m = mainWithHandMerge('main-l10');
  LR = linkR('main-l10');
  lfrom('case-l10');
  lg('merge', '-q', '--no-ff', '--no-commit', m);
  lput('d.js', 'slipped in\n');
  lcommit('merge main-l10');
  assert.equal(lholds(), false);
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), 'docs/t/reviews/', LR), false);
});

test('L11: a pick of main\'s change reverted after a merge of main is no pair: it undoes main\'s change, and voids', () => {
  const c = mainMoves('main-l11', { 'c.js': 'c, main\'s fix\n' });
  LR = linkR('main-l11');
  lfrom('case-l11');
  lg('cherry-pick', c);
  const pick = lg('rev-parse', 'HEAD');
  lg('merge', '-q', '--no-ff', '--no-edit', c);
  lg('revert', '--no-edit', pick);
  assert.equal(fs.readFileSync(path.join(ld, 'c.js'), 'utf8'), 'c\n', 'main\'s fix is undone at the head');
  assert.equal(lholds(), false);
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), 'docs/t/reviews/', LR), false, 'with records here too');
});

test('L12: a code commit and its revert before a clean merge of main still pair, and the verdict holds', () => {
  const m = mainMoves('main-l12', { 'lib.js': lines(30, { 25: 'line 25, main' }) });
  LR = linkR('main-l12');
  lfrom('case-l12');
  lput('d.js', 'tried\n');
  lcommit('try');
  lg('revert', '--no-edit', 'HEAD');
  lg('merge', '-q', '--no-ff', '--no-edit', m);
  assert.equal(lholds(), true);
});

test('L13: run from a subfolder, a hand edit to a root file in a merge of main still voids', () => {
  const m = mainMoves('main-l13', { 'c.js': 'c changed on main\n' });
  // git runs in sub/ (untracked, ignored), as home's reads run in the process's folder
  fs.appendFileSync(path.join(ld, '.git', 'info', 'exclude'), 'sub/\n');
  fs.mkdirSync(path.join(ld, 'sub'), { recursive: true });
  const base = gitReadFns(ld).git;
  const R = { git: (args) => base(args, path.join(ld, 'sub')), mainRef: () => 'main-l13' };
  lfrom('case-l13');
  lg('merge', '-q', '--no-ff', '--no-commit', m);
  lput('lib.js', lines(30, { 2: 'line 2, the work', 20: 'slipped in' }));
  lcommit('merge main-l13');
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), null, R), false);
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), 'docs/t/reviews/', R), false, 'with records here too');
  lg('checkout', '-q', '-B', 'case-l13-clean', LV);
  lg('merge', '-q', '--no-ff', '--no-edit', m);
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), null, R), true, 'a clean merge still holds from there');
});

test('L14: with no records here, a handoff note is work too, and voids; where records live, it is exempt', () => {
  LR = linkR('main');
  lfrom('case-l14');
  lput('docs/devteam/project/tickets/x/handoff.md', '# handoff\n');
  lcommit('a handoff note');
  assert.equal(lholds(), false);
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), 'docs/devteam/project/tickets/x/reviews/', LR), true, 'exempt where this repo holds records');
});

test('L15: with records here, a record added in a merge of main is set aside from the work', () => {
  const m = mainMoves('main-l15', { 'c.js': 'c changed on main\n' });
  LR = linkR('main-l15');
  lfrom('case-l15');
  lg('merge', '-q', '--no-ff', '--no-commit', m);
  lput('docs/t/reviews/final-2.md', record({ sha: LV }));
  lcommit('merge main-l15, with a record');
  assert.equal(verdictHolds(LV, lg('rev-parse', 'HEAD'), 'docs/t/reviews/', LR), true);
  assert.equal(lholds(), false, 'with none here it is work');
});

test('L16: the refusal names the rule as it applies, records here or none', () => {
  const v = 'c'.repeat(40), h = 'd'.repeat(40);
  const withRecords = verdictRefusal('final-2.md', v, h, 'docs/t/reviews/', 'main');
  assert.equal(withRecords, `final-2.md: its verdict is at ${v.slice(0, 12)}, which does not hold at ${h.slice(0, 12)}: a verdict holds at its own commit, or at a later head whose only changes are newly added review records and clean merges of main`);
  const none = verdictRefusal('final-2.md', v, h, null, 'trunk');
  assert.match(none, /whose only changes are clean merges of trunk \(this repo holds none of the project's review records, so every other commit is a change to the work\)$/);
  assert.doesNotMatch(none, /newly added review records/);
});

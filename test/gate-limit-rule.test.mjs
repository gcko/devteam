// A standing rule the owner scopes to one gate (gate:<name>) approves a merge that changes only that
// gate's numbers (a ceiling or floor its script reads): never its command or paths, never another gate,
// never a gate added or removed, and never another owner setting beside it. A supervisor's knowledge
// with that scope approves nothing. Without such a rule, the refusal names the scope the owner would
// give, so the supervisor asks once for the rule instead of once per change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture, write } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const SETTINGS = 'docs/devteam/project/settings.md';
const MAIN_GATES = { lint: 'true', 'dead-code': { cmd: 'true', ceiling: 252 }, duplication: { cmd: 'true', ceiling: 9 } };

const editSettings = (dir, fn) => {
  const f = path.join(dir, SETTINGS);
  const txt = cliRead(fs.readFileSync, fs, f, 'utf8');
  const m = txt.match(/```json devteam\s*\n([\s\S]*?)\n```/);
  const j = JSON.parse(m[1]);
  fn(j);
  fs.writeFileSync(f, txt.replace(m[1], () => JSON.stringify(j, null, 2)));
};
function withGates(F) {
  editSettings(F.old, (j) => { j.gates = MAIN_GATES; });
  F.g(['commit', '-qam', 'gates'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
}
function chore(F, slug, fn) {
  const { old, g } = F;
  const w = path.join(old, '.worktrees', `chore-${slug}`);
  g(['worktree', 'add', '-q', '-b', `chore-${slug}`, w, 'origin/main'], old);
  editSettings(w, fn);
  g(['add', '-A'], w);
  g(['commit', '-qm', slug], w);
  g(['push', '-q', 'origin', `chore-${slug}`], w);
  g(['worktree', 'remove', '--force', w], old);
  write(path.join(old, `docs/devteam/run/pr/chore-${slug}.md`), `# chore-${slug}: x\n\n## One-way doors\n\nNone.\n`);
}
const merge = (F, slug, ...extra) => { const r = F.run(F.old, ['merge', '--chore', slug, '--dry-run', ...extra], SUP); return { status: r.status, text: `${r.out}\n${r.err}` }; };
const refused = (r, re) => { assert.notEqual(r.status, 0, r.text); assert.match(r.text, re); };
// the owner's standing rule, given with their answer to a question that proposed its scope
const ownerRule = (F, scope, words) => {
  const q = F.run(F.old, ['ask', '--question', `May ${scope} wiggle without a question?`, '--class', 'gate-change', '--reasons', 'owner-only', '--recommendation', 'yes', '--no-default', 'the owner decides', '--rule-scope', scope], SUP);
  assert.equal(q.status, 0, q.err);
  const qid = q.out.trim().split(/\s+/).find((w) => w.startsWith('q-'));
  const a = F.run(F.old, ['answer', qid, 'yes', '--rule', words, '--rule-scope', scope]);
  assert.equal(a.status, 0, `${a.out}\n${a.err}`);
};

test('without a rule, a ceiling change is refused and the refusal names the gate scope to ask for', () => {
  const F = fleetFixture('gate-limit-hint');
  try {
    withGates(F);
    chore(F, 'raise', (j) => { j.gates['dead-code'].ceiling = 253; });
    refused(merge(F, 'raise'), /the owner's answer is needed: --approved <qid> of class gate-change; or the owner's standing rule scoped to the gate approves this and later changes to its numbers without a question each \(ask with --rule-scope gate:dead-code/);
    // a command change is no wiggle: no hint
    chore(F, 'cmd', (j) => { j.gates['dead-code'].cmd = 'false'; });
    const r = merge(F, 'cmd');
    refused(r, /the owner's answer is needed/);
    assert.doesNotMatch(r.text, /gate:dead-code/);
  } finally { F.done(); }
});

test("the owner's gate:<name> rule approves that gate's numbers, both ways, and nothing more", () => {
  const F = fleetFixture('gate-limit-rule');
  try {
    withGates(F);
    // a supervisor's entry with the scope approves nothing
    const k = F.run(F.old, ['knowledge', 'add', '--kind', 'fact', '--statement', 'dead-code may wiggle', '--scope', 'gate:dead-code'], SUP);
    assert.equal(k.status, 0, `${k.out}\n${k.err}`);
    chore(F, 'raise', (j) => { j.gates['dead-code'].ceiling = 253; });
    refused(merge(F, 'raise'), /the owner's answer is needed/);
    ownerRule(F, 'gate:dead-code', 'The dead-code count may wiggle a bit');
    const ok = merge(F, 'raise');
    assert.equal(ok.status, 0, ok.text);
    assert.match(ok.text, /changes only gate numbers: dead-code\.ceiling 252 -> 253; approved by the owner's standing rule k-\d{8}-\d{9}-owner \(gate:dead-code: "The dead-code count may wiggle a bit"\)/);
    chore(F, 'lower', (j) => { j.gates['dead-code'].ceiling = 251; });
    assert.equal(merge(F, 'lower').status, 0);
    // another gate's number is not covered
    chore(F, 'dup', (j) => { j.gates.duplication.ceiling = 10; });
    refused(merge(F, 'dup'), /--rule-scope gate:duplication/);
    // both gates at once: each needs its own rule
    chore(F, 'both', (j) => { j.gates['dead-code'].ceiling = 253; j.gates.duplication.ceiling = 10; });
    refused(merge(F, 'both'), /the owner's answer is needed/);
    // the gate's command, a new field, a removed gate, or another owner setting beside it: refused
    chore(F, 'cmd', (j) => { j.gates['dead-code'].ceiling = 253; j.gates['dead-code'].cmd = 'false'; });
    refused(merge(F, 'cmd'), /the owner's answer is needed/);
    chore(F, 'field', (j) => { j.gates['dead-code'].floor = 1; });
    refused(merge(F, 'field'), /the owner's answer is needed/);
    chore(F, 'gone', (j) => { delete j.gates.lint; j.gates['dead-code'].ceiling = 253; });
    refused(merge(F, 'gone'), /the owner's answer is needed/);
    chore(F, 'beside', (j) => { j.gates['dead-code'].ceiling = 253; j.worktree_setup = 'true'; });
    refused(merge(F, 'beside'), /the owner's answer is needed/);
    chore(F, 'str', (j) => { j.gates['dead-code'].ceiling = '999'; });
    refused(merge(F, 'str'), /the owner's answer is needed/);
  } finally { F.done(); }
});

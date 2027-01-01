// A standing rule the owner scopes to one gate (gate:<name>) approves a merge that only moves that
// gate's numbers (a ceiling or floor its script reads) by at most max(2, 5% of the old value): never its command or paths, never another gate,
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
const MAIN_GATES = { lint: 'true', 'dead-code': { cmd: 'true', ceiling: 252 }, duplication: { cmd: 'true', ceiling: 9 }, model_size: { cmd: 'true', ceiling: 40 }, deadCode: { cmd: 'true', floor: 80 } };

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
const land = (F, slug) => { const r = F.run(F.old, ['merge', '--chore', slug], SUP); return { status: r.status, text: `${r.out}\n${r.err}` }; };
const refused = (r, re) => { assert.notEqual(r.status, 0, r.text); assert.match(r.text, re); };
const liveLog = (F) => { const d = path.join(F.old, 'docs/devteam/run/log'); return (fs.existsSync(d) ? fs.readdirSync(d) : []).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(d, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))); };
// the owner's standing rule, given with their answer to a question that proposed its scope; its id
const ownerRule = (F, scope, words) => {
  const q = F.run(F.old, ['ask', '--question', `${words}?`, '--class', 'gate-change', '--reasons', 'owner-only', '--recommendation', 'yes', '--no-default', 'the owner decides', '--rule-scope', scope], SUP);
  assert.equal(q.status, 0, q.err);
  const qid = q.out.trim().split(/\s+/).find((w) => w.startsWith('q-'));
  const a = F.run(F.old, ['answer', qid, 'yes', '--rule', words, '--rule-scope', scope]);
  assert.equal(a.status, 0, `${a.out}\n${a.err}`);
  return liveLog(F).filter((o) => o.type === 'knowledge' && o.op === 'new' && o.scope === scope && o.by === 'owner').pop().id;
};

test('without a rule, a ceiling move is refused and the refusal names one gate scope per gate to ask for', () => {
  const F = fleetFixture('gate-limit-hint');
  try {
    withGates(F);
    chore(F, 'raise', (j) => { j.gates['dead-code'].ceiling = 253; });
    refused(merge(F, 'raise'), /the owner's answer is needed: --approved <qid> of class gate-change; a standing rule the owner scopes to gate:dead-code approves this and later moves of its numbers within a move of at most 2, or 5% of the old value when that is more without a question each: ask once with --rule-scope gate:dead-code,/);
    // two gates: one rule each, asked separately; an underscored name is a scope as settings spell it
    chore(F, 'two', (j) => { j.gates['dead-code'].ceiling = 253; j.gates.model_size.ceiling = 41; });
    const two = merge(F, 'two');
    refused(two, /ask once with --rule-scope gate:dead-code, or the owner answers with --rule "…" --rule-scope gate:dead-code; a standing rule the owner scopes to gate:model_size .* --rule-scope gate:model_size \(one rule per gate, one question each\)/);
    assert.doesNotMatch(two.text, / and gate:/);
    // a command change is no wiggle: no hint
    chore(F, 'cmd', (j) => { j.gates['dead-code'].cmd = 'false'; });
    const r = merge(F, 'cmd');
    refused(r, /the owner's answer is needed/);
    assert.doesNotMatch(r.text, /gate:dead-code/);
    // a move over the bound: no rule offered, the bound named
    chore(F, 'off', (j) => { j.gates['dead-code'].ceiling = 1e300; });
    const off = merge(F, 'off');
    refused(off, /dead-code\.ceiling moves by .*, over the 12\.6 a gate rule covers \(a move of at most 2, or 5% of the old value when that is more\): only the owner's answer approves it/);
    assert.doesNotMatch(off.text, /--rule-scope gate:/);
  } finally { F.done(); }
});

test("the owner's gate:<name> rule approves small moves of that gate's numbers, both ways, and nothing more", () => {
  const F = fleetFixture('gate-limit-rule');
  try {
    withGates(F);
    // a supervisor's entry with the scope approves nothing
    const k = F.run(F.old, ['knowledge', 'add', '--kind', 'fact', '--statement', 'dead-code may wiggle', '--scope', 'gate:dead-code'], SUP);
    assert.equal(k.status, 0, `${k.out}\n${k.err}`);
    chore(F, 'raise', (j) => { j.gates['dead-code'].ceiling = 253; });
    refused(merge(F, 'raise'), /the owner's answer is needed/);
    const kd = ownerRule(F, 'gate:dead-code', 'The dead-code count may wiggle a bit');
    const ok = merge(F, 'raise');
    assert.equal(ok.status, 0, ok.text);
    assert.match(ok.text, /changes only gate numbers: dead-code\.ceiling 252 -> 253; approved by the owner's standing rule k-\d{8}-\d{9}-owner \(gate:dead-code: "The dead-code count may wiggle a bit"\)/);
    chore(F, 'lower', (j) => { j.gates['dead-code'].ceiling = 251; });
    assert.equal(merge(F, 'lower').status, 0);
    // the bound, both sides: 252 allows 12.6 (5%); 264 passes, 265 and 239 don't, nor 1e300
    chore(F, 'edge', (j) => { j.gates['dead-code'].ceiling = 264; });
    assert.equal(merge(F, 'edge').status, 0, 'a move of 12, under 5% of 252');
    chore(F, 'over', (j) => { j.gates['dead-code'].ceiling = 265; });
    refused(merge(F, 'over'), /over the 12\.6 a gate rule covers/);
    chore(F, 'under', (j) => { j.gates['dead-code'].ceiling = 239; });
    refused(merge(F, 'under'), /over the 12\.6 a gate rule covers/);
    chore(F, 'off', (j) => { j.gates['dead-code'].ceiling = 1e300; });
    refused(merge(F, 'off'), /only the owner's answer approves it/);
    // a small number: the floor of 2 applies (9 -> 11 passes under its own rule, 9 -> 12 doesn't)
    const kdup = ownerRule(F, 'gate:duplication', 'Copied-code totals can drift slightly');
    chore(F, 'dup2', (j) => { j.gates.duplication.ceiling = 11; });
    assert.equal(merge(F, 'dup2').status, 0);
    chore(F, 'dup3', (j) => { j.gates.duplication.ceiling = 12; });
    refused(merge(F, 'dup3'), /over the 2 a gate rule covers/);
    // another gate's number is not covered
    chore(F, 'model', (j) => { j.gates.model_size.ceiling = 41; });
    refused(merge(F, 'model'), /--rule-scope gate:model_size/);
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
    // two gates, each with its rule, an underscored name among them: a real merge credits every rule
    const km = ownerRule(F, 'gate:model_size', 'Large model files allowance flexes');
    chore(F, 'both', (j) => { j.gates['dead-code'].ceiling = 253; j.gates.model_size.ceiling = 41; });
    const both = land(F, 'both');
    assert.equal(both.status, 0, both.text);
    const act = liveLog(F).find((o) => o.type === 'act' && o.class === 'merge-chore' && o.refs?.includes('chore-both'));
    assert.ok(act, both.text);
    assert.equal(act.approved_by, kd);
    assert.deepEqual(act.approved_by_also, [km]);
    assert.match(act.what, /dead-code\.ceiling 252 -> 253, model_size\.ceiling 40 -> 41, k-.*under the owner's standing rule/);
    // a camelCase gate name: its rule, its scope as settings spell it, a floor lowered within the bound
    chore(F, 'camel', (j) => { j.gates.deadCode.floor = 78; });
    refused(merge(F, 'camel'), /--rule-scope gate:deadCode\b/);
    const kc = ownerRule(F, 'gate:deadCode', 'The frontend floor bends a little');
    const camel = merge(F, 'camel');
    assert.equal(camel.status, 0, camel.text);
    assert.match(camel.text, new RegExp(`deadCode\\.floor 80 -> 78; approved by the owner's standing rule ${kc} \\(gate:deadCode`));
    // a retired rule approves nothing
    const ret = F.run(F.old, ['knowledge', 'set', kdup, '--status', 'retired', '--owner']);
    assert.equal(ret.status, 0, ret.err);
    chore(F, 'dup-again', (j) => { j.gates.duplication.ceiling = 10; });
    refused(merge(F, 'dup-again'), /--rule-scope gate:duplication/);
  } finally { F.done(); }
});

test('with a class:gate-change rule too, the gate rule is the one cited; past its bound the class rule still answers', () => {
  const F = fleetFixture('gate-limit-both');
  try {
    withGates(F);
    const kc = ownerRule(F, 'class:gate-change', 'Merge checks are yours to change');
    const kd = ownerRule(F, 'gate:dead-code', 'Unused-method count may wiggle');
    chore(F, 'raise', (j) => { j.gates['dead-code'].ceiling = 253; });
    const r = merge(F, 'raise');
    assert.equal(r.status, 0, r.text);
    assert.match(r.text, new RegExp(`approved by the owner's standing rule ${kd} \\(gate:dead-code`));
    assert.doesNotMatch(r.text, new RegExp(kc));
    chore(F, 'big', (j) => { j.gates['dead-code'].ceiling = 300; });
    const b = merge(F, 'big');
    assert.equal(b.status, 0, b.text);
    assert.match(b.text, new RegExp(`approved by the owner's standing rule ${kc}`));
  } finally { F.done(); }
});

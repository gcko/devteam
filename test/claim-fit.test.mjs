// claim-fit@1 (test/contracts/claim-fit.md): whether what a ticket claims still fits its repo's main.
// C-numbers are the spec's checks (kit-1702).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fn, iso, movingRepo } from './lib/moving-repo.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contract = () => fs.readFileSync(path.join(root, 'test/contracts/claim-fit.md'), 'utf8');
const STATES = ['fits', 'new', 'added', 'moved', 'split', 'unclear', 'gone', 'wide'];

// the cells of the rows under a table's header line, as written
function tableUnder(text, header) {
  const lines = text.split('\n'), i = lines.indexOf(header);
  assert.notEqual(i, -1, `the contract has the table ${header}`);
  const rows = [];
  for (let k = i + 2; lines[k]?.startsWith('|'); k++) rows.push(lines[k].slice(1, -1).split('|').map((c) => c.trim()));
  return rows;
}
const fakeOf = (text) => {
  const m = /^```json claim-fit-fake\n([^]*?)^```$/m.exec(text);
  assert.ok(m, 'the contract has a fenced block "json claim-fit-fake"');
  return JSON.parse(m[1]);
};

test('C1 the contract defines claim-fit@1', () => {
  const text = contract();
  assert.equal(text.split('\n')[0], '# claim-fit@1');
  for (const h of ['## The judged commit', '## What the read returns', '## Judging', '## Building', '## The fake']) assert.ok(text.split('\n').includes(h), `the contract has the heading ${h}`);
  for (const f of ['claimFits', 'claimFit', 'fitNames', 'mainShaAt', 'judgements', 'judgeKey']) assert.ok(text.includes(`\`${f}(`), `the contract names ${f}(…)`);

  const states = tableUnder(text, '| state | when | a consumer may |');
  assert.deepEqual(states.map((r) => r[0]), STATES.map((s) => `\`${s}\``));
  for (const r of states) { assert.equal(r.length, 3, `${r[0]} has three cells`); assert.ok(r[1] && r[2], `${r[0]} says when it holds and what a consumer may do`); }

  const section = (h) => text.split(`\n${h}\n`)[1].split('\n## ')[0];
  assert.match(section('## Building'), /building until it parks/);
  assert.match(section('## Building'), /never rewrites a building ticket's entries/);

  const fields = tableUnder(text, '| field | value |').map((r) => r[0].replaceAll('`', ''));
  const always = ['entry', 'state', 'at', 'to', 'certain', 'lost', 'short', 'why', 'warning'];
  assert.deepEqual([...fields].sort(), [...always, 'went'].sort());

  const fake = fakeOf(text);
  assert.equal(fake.ticket, 'w-01-states');
  assert.deepEqual(fake.touches, fake.rows.map((r) => r.entry));
  assert.deepEqual(fake.rows.map((r) => r.state), STATES, 'the fake has each state once');
  for (const r of fake.rows) assert.equal(r.certain, ['added', 'moved'].includes(r.state) && r.to.length === 1, `the fake's ${r.state} row is certain only as the contract says`);
  for (const r of fake.rows) assert.deepEqual(Object.keys(r).sort(), [...always, ...(r.state === 'split' ? ['went'] : [])].sort(), `the fake's ${r.state} row has the contract's fields`);
});

test("the fixture's main has the dates and landings it is given", (t) => {
  const M = movingRepo('fit-dates');
  t.after(M.done);
  M.commit(0, { 'web/a.mjs': fn('a') });
  M.land(4, 'w-02-dep', { 'web/a.mjs': fn('a') + fn('b') });
  const log = M.F.g(['log', '--first-parent', '--format=%ct%x09%s'], M.root).split('\n').map((l) => l.split('\t'));
  const s = (day) => String(Date.parse(iso(day)) / 1000);
  assert.deepEqual(log.slice(0, 2), [[s(4), 'w-02-dep: landed'], [s(0), 'day 0']]);
  assert.ok(log.length > 2 && log.slice(2).every(([at]) => at === s(-5)), "the fixture's own commits are day -5's");
});

test('the git shim fails and counts the calls it is told to', (t) => {
  const M = movingRepo('fit-shim');
  t.after(M.done);
  const s = M.shim(), git = (...args) => spawnSync('git', args, { cwd: M.root, env: { ...process.env, ...s.env }, encoding: 'utf8' }).status;
  assert.equal(git('ls-tree', 'HEAD'), 0);
  assert.deepEqual(s.calls(), ['ls-tree HEAD']);
  s.fail('ls-tree');
  assert.equal(git('--version'), 0);
  assert.equal(git('ls-tree', 'HEAD'), 128);
  assert.deepEqual(s.calls(), ['ls-tree HEAD']);
  assert.deepEqual(s.calls(), [], 'each call is told once');
  s.fail('--diff-filter');
  assert.equal(git('log', '--diff-filter=AD'), 128, 'an option with a value is told by its name');
});

test("C8 two judgements both stand, and an entry and a document's name are apart", (t) => {
  const M = movingRepo('fit-judged');
  t.after(M.done);
  const a = M.commit(0, { 'web/a.mjs': fn('a') }), b = M.commit(1, { 'web/b.mjs': fn('b') });
  M.ticket(2, 'w-01-j', ['web/a.mjs']);
  M.judge(3, 'w-01-j', 'entry:web/a.mjs', a);
  const doc = M.judge(4, 'w-01-j', 'doc:web/a.mjs', b), last = M.judge(5, 'w-01-j', 'entry:web/a.mjs', b);
  assert.equal(M.compared({ judgements: 'w-01-j' }), 0, 'judgements are read from the log alone');
  assert.deepEqual(M.ask({ judgements: 'w-01-j' }), {
    'entry:web/a.mjs': { commit: b, why: 'right on day 5', when: last, by: 'supervisor' },
    'doc:web/a.mjs': { commit: b, why: 'right on day 4', when: doc, by: 'supervisor' },
  });
  const v = M.F.run(M.F.old, ['validate'], { DEVTEAM_ROLE: 'supervisor' });
  assert.doesNotMatch(v.out + v.err, /judged/, 'the schema knows the field');
});

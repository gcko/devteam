// claim-fit@1 (test/contracts/claim-fit.md): whether what a ticket claims still fits its repo's main.
// C-numbers are the spec's checks (kit-1702).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

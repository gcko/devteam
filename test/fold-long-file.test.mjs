// kit-1545: the fold reads a log file of any length. foldLog adds each file's lines, errors and unknown
// lines to its lists one at a time: a list spread into one call is that call's arguments, and past about
// 125,000 of them Node throws a RangeError, so one long month file stopped every command that reads the log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bareProject } from './lib/kit.mjs';

const N = 200_000;
const FILE = 'supervisor-2026-12.jsonl';
const Q = 'q-20261202-000000000-supervisor';
const line = (o) => `${JSON.stringify({ v: 1, by: 'supervisor', ...o })}\n`;
// the file's last line, after the long run: a fold that stopped early, or dropped the end, has no question
const last = line({ id: Q, type: 'question', op: 'new', at: '2026-12-02T00:00:00.000Z', kind: 'owner-decision', question: 'Ship it?', status: 'open' });
const nth = (i, type) => line({ id: `o-20261201-${String(i).padStart(9, '0')}-supervisor`, type, op: 'new', at: '2026-12-01T00:00:00.000Z' });

test(`a run/log file of ${N} lines folds, whichever of the fold's lists its lines go to`, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-fold-long-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = bareProject(base, 'p');
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DEVTEAM_'))), HOME: base };
  const log = path.join(root, 'docs/devteam/run/log');
  fs.mkdirSync(log, { recursive: true });
  const run = (...args) => spawnSync(process.execPath, ['docs/devteam/scripts/devteam.mjs', ...args], { cwd: root, env, encoding: 'utf8', timeout: 120_000 });
  const cases = {
    lines: (i) => nth(i, 'observation'),
    errors: () => 'x\n', // not JSON
    unknown: (i) => nth(i, 'newer-kit-type'), // a type this kit doesn't know, set aside
  };
  for (const [list, make] of Object.entries(cases)) await t.test(`${N} lines for ${list}`, () => {
    fs.writeFileSync(path.join(log, FILE), Array.from({ length: N }, (_, i) => make(i)).join('') + last);
    const r = run('questions', '--json');
    assert.equal(r.status, 0, `questions exits 0: ${r.stderr.slice(0, 2000)}`);
    assert.deepEqual(JSON.parse(r.stdout).map((q) => q.id), [Q], 'the question on the last line is read');
  });
  await t.test('errors and unknown lines are each named once, in the file\'s order', () => {
    fs.writeFileSync(path.join(log, FILE), ['x\n', nth(1, 'newer-kit-type'), nth(2, 'observation'), 'y\n', nth(3, 'newest-kit-type')].join('') + last);
    const r = run('validate');
    assert.equal(r.status, 0, `validate exits 0: ${r.stderr.slice(0, 2000)}`);
    const named = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l.includes(FILE)).map((l) => l.slice(l.indexOf(FILE) + FILE.length + 1));
    assert.deepEqual(named, ['1: not valid JSON', '4: not valid JSON', '2: type "newer-kit-type"', '5: type "newest-kit-type"']);
  });
});

// kit-2069: log-check reads a log file of any length. It adds each file's errors and unknown lines, and what
// the outside files show together, to its lists one at a time: a list spread into one call is that call's
// arguments, and past about 125,000 of them Node throws a RangeError (kit-1545 is the fold's side of this).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bareProject } from './lib/kit.mjs';

const N = 200_000;
const FILE = 'supervisor-2026-12.jsonl';
const OUT = 'outside-acme-m202612', OUTFILE = `outside/${OUT}.jsonl`;
const NEWER = "a newer kit's line, or a mistyped name: upgrade, or check ";
const AT = '2026-12-01T00:00:00.000Z';
const line = (o) => `${JSON.stringify({ v: 1, op: 'new', at: AT, by: 'supervisor', ...o })}\n`;
const unknown = (i, type) => line({ id: `o-20261201-${String(i).padStart(9, '0')}-supervisor`, type });
// the same outside observation each time, so every line after the first is a second line with its id
const again = line({ id: `o-20261201-000000000-${OUT}`, type: 'observation', by: OUT, source: 'outside', source_channel: 'mail', observed_at: AT, subject: 'A thing', kind: 'fyi', detail: 'Said.', source_key: 'mail.a' });
// a detail question may have no default, so log-check fails it twice: by its line, and then by its id
const detail = (n) => line({ id: `q-20261201-00000000${n}-supervisor`, type: 'question', kind: 'owner-decision', question: `Which ${n}?`, recommendation: 'Go', default: 'Go', detail: true, status: 'open' });
// a question, and the owner's answer to other words than the question's: the check fails it by its id
const M = 140_000;
const qid = (i) => `q-20261201-${String(i).padStart(9, '0')}-supervisor`;
const asked = (i) => line({ id: qid(i), type: 'question', kind: 'owner-decision', question: 'Ship it?', recommendation: 'Go' });
const answered = (i) => line({ id: qid(i), type: 'question', op: 'set', by: 'owner', channel: 'cli', answer: 'Go', question_hash: '0000000000000000' });
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));

test(`log-check reads a file of ${N} lines, whichever of its lists they go to`, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-check-long-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = bareProject(base, 'p');
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('DEVTEAM_'))), HOME: base };
  const log = path.join(root, 'docs/devteam/run/log');
  // log-check on these files alone; its output goes to a file, as a pipe's is cut short when the command exits
  const check = (files) => {
    fs.rmSync(log, { recursive: true, force: true });
    for (const [f, lines] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(log, f)), { recursive: true }); fs.writeFileSync(path.join(log, f), lines.join('')); }
    const said = path.join(base, 'said.txt');
    const fd = fs.openSync(said, 'w');
    try {
      const r = spawnSync(process.execPath, ['docs/devteam/scripts/devteam.mjs', 'log-check'], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', fd, 'pipe'], timeout: 120_000, killSignal: 'SIGKILL' });
      return { status: r.status, err: `${r.error ?? ''}${r.stderr.slice(0, 2000)}`, lines: fs.readFileSync(said, 'utf8').trimEnd().split('\n') };
    } finally { fs.closeSync(fd); }
  };
  // every line in order, compared one by one: a deepEqual of lists this long prints them whole when it fails
  const same = (r, status, want) => {
    assert.doesNotMatch(r.err, /RangeError/, `no RangeError: ${r.err}`);
    assert.equal(r.status, status, `exit ${status}: ${r.err}`);
    const k = want.findIndex((l, i) => r.lines[i] !== l);
    assert.ok(k < 0 && r.lines.length === want.length, `line ${k + 1} of ${want.length} (${r.lines.length} said): ${JSON.stringify(r.lines[k])}, not ${JSON.stringify(want[k])}`);
  };
  await t.test(`${N} lines of a type this kit doesn't know: each named, exit 0`, () => {
    same(check({ [FILE]: times(N, (i) => unknown(i, 'newer-kit-type')) }), 0, [...times(N, (i) => `${NEWER}${FILE}:${i}: type "newer-kit-type"`), 'ok: 0 log line(s)']);
  });
  await t.test(`${N} lines that aren't JSON: each failed, exit 1`, () => {
    same(check({ [FILE]: times(N, () => 'x\n') }), 1, times(N, (i) => `fail: ${FILE}:${i}: not valid JSON`));
  });
  await t.test(`${N} outside lines with an id already taken: each failed, exit 1`, () => {
    same(check({ [OUTFILE]: times(N + 1, () => again) }), 1, times(N, (i) => `fail: ${OUTFILE}:${i + 1}: a second line with the id o-20261201-000000000-${OUT}`));
  });
  await t.test(`${M} questions changed after their answer: each failed, exit 1`, () => {
    same(check({ [FILE]: times(M, asked), 'owner-2026-12.jsonl': times(M, answered) }), 1, times(M, (i) => `fail: ${qid(i)}: the question changed after the owner answered it, so that answer no longer counts and it is open again`));
  });
  // the third outside line is wrong by itself, so both of log-check's reads of the file name it: it is failed once
  await t.test('each file\'s wrong lines, then what the outside lines show together, then what the questions show: each once, in order', () => {
    const r = check({ [FILE]: ['x\n', detail(1), detail(2)], [OUTFILE]: [again, again, 'x\n'] });
    assert.equal(r.status, 1, r.err);
    assert.deepEqual(r.lines.map((l) => l.split(': ').slice(0, 2).join(': ')), [`fail: ${OUTFILE}:3`, `fail: ${FILE}:1`, `fail: ${FILE}:2`, `fail: ${FILE}:3`, `fail: ${OUTFILE}:2`, 'fail: q-20261201-000000001-supervisor', 'fail: q-20261201-000000002-supervisor']);
  });
});

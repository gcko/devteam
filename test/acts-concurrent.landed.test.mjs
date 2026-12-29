// What acts outside the log, with a stand-in GitHub and a real production script (test/contracts/log-engine.md §5):
// a command stops before it acts when its answer was taken over, and once it has acted its line is always written,
// however long the log is busy, with a warning when the owner changed the answer meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture, line, multiFixture, until, write } from './lib/kit.mjs';
import { recordsFixture } from './lib/multirepo-home-fixture.mjs';
import { setup } from './lib/kit-1204-merge-errored-but-merged.mjs';
import { answered, fileOf, guardHeld, hand, lines, logOf, pair, read, remediable, runOf, shims, stamp, start, SUP, takeOver } from './lib/acts-concurrent.mjs';

const { readyOnGithub, recordsOnGithub, landedOn } = await setup();
const id = 'console-01-a', TAKEN = /another command took over \S+ while this one ran, so nothing more was done: run it again/;
const words = (F) => lines(F).filter((l) => l.type === 'act' && l.class === 'merge-word' && l.what.startsWith(`merged ticket/${id}`));
// A console ticket ready to land on a stand-in GitHub whose pr merge lands it, then errors as GitHub sometimes does;
// then: shell run once it has landed.
function landing(name, then = '') {
  const F = multiFixture(name), { sha, pr, gh } = readyOnGithub(F, id);
  gh.merges(F.consoleOrigin, 'trunk', `ticket/${id}`);
  if (then) fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), then);
  gh.answersAfter({ ...pr, state: 'MERGED' });
  return { F, sha, gh };
}
const heldThen = async (F, args, name, env = {}) => {
  const x = start(F, args, { hold: true, env });
  await until(() => x.begun() || x.code !== null, `${args[0]} to begin`);
  assert.equal(x.code, null, x.err);
  takeOver(F, name);
  x.go();
  return x.done;
};

test('two merges on one answer: the second waits, one forge merge is called, one act is written', async () => {
  const { F, gh } = landing('acts-two-merges'), q = answered(F, 'merge-word', { ticket: id });
  try {
    const { x, y } = await pair(F, ['merge', id, '--approved', q], ['merge', id, '--approved', q], { env: gh.env });
    assert.equal(x.code, 0, x.err);
    assert.match(y.out, /is already on trunk: nothing to merge, nothing logged/, y.err);
    assert.equal(gh.prMerges().length, 1);
    assert.equal(words(F).length, 1);
  } finally { F.done(); }
});

test('a merge whose answer another command took over stops before the forge merge, and nothing is written', async () => {
  const { F, gh } = landing('acts-taken-over'), q = answered(F, 'merge-word', { ticket: id });
  try {
    const x = await heldThen(F, ['merge', id, '--approved', q], `answer-${q}`, gh.env);
    assert.equal(x.code, 1, x.out);
    assert.match(x.err + x.out, TAKEN);
    assert.equal(gh.prMerges().length, 0);
    assert.equal(words(F).length, 0);
  } finally { F.done(); }
});

test('a merge whose answer another command took over lands no records either', async () => {
  const F = recordsFixture('acts-records');
  try {
    const { r0, gh } = recordsOnGithub(F, id), q = answered(F, 'merge-word', { ticket: id });
    const x = await heldThen(F, ['merge', id, '--approved', q], `answer-${q}`, gh.env);
    assert.equal(x.code, 1, x.out);
    assert.match(x.err + x.out, TAKEN);
    assert.equal(gh.prMerges().length, 0);
    assert.equal(landedOn(F, F.old, r0.head, 'main'), false);
  } finally { F.done(); }
});

test('a merge whose yes the owner took back while it landed writes its act, with a warning', async () => {
  const { F, gh } = landing('acts-voided');
  try {
    // the owner answered in words, and the supervisor read them as Yes
    const q = answered(F, 'merge-word', { ticket: id }, 'go on then'), of = lines(F).find((l) => l.id === q && l.answer).at;
    const act = hand(F, { type: 'act', class: 'read-answer', what: 'read it', refs: [q], reversible: true });
    const file = fs.readdirSync(logOf(F)).map((f) => path.join(logOf(F), f)).find((f) => /owner-/.test(f) && read(f).includes(q));
    write(file, read(file).split('\n').map((l) => (l.includes(q) && l.includes('"answer"') ? JSON.stringify({ ...JSON.parse(l), choice: null }) : l)).join('\n'));
    hand(F, { type: 'question', op: 'set', id: q, reading: { choice: 'Yes', cite: 'go on then', class: 'merge-word', of, act } });
    const now = new Date();
    const back = line({ type: 'question', op: 'set', id: q, at: now.toISOString(), by: 'owner', channel: 'cli', reading_void: act });
    write(path.join(F.base, 'back.jsonl'), back.endsWith('\n') ? back : `${back}\n`);
    fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `cat '${path.join(F.base, 'back.jsonl')}' >> '${path.join(logOf(F), `owner-${now.toISOString().slice(0, 7)}.jsonl`)}'\n`);
    const x = await start(F, ['merge', id, '--approved', q], { env: gh.env }).done;
    assert.equal(x.code, 0, x.err);
    assert.equal(gh.prMerges().length, 1);
    assert.equal(words(F).length, 1);
    assert.match(words(F)[0].what, new RegExp(`; warning: ${q} changed while this landed$`));
    assert.match(x.err, new RegExp(`warning: merged; warning: ${q} changed while this landed`));
  } finally { F.done(); }
});

test('a merge whose decision the owner corrected while its act waited for the log says so', async () => {
  const { F, gh } = landing('acts-corrected'), q = answered(F, 'merge-word', { ticket: id }), mark = path.join(F.base, 'landed'), held = path.join(F.base, 'busy');
  fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `touch '${mark}'\nwhile [ ! -e '${held}' ]; do sleep 0.05; done\n`);
  try {
    const d = F.okIn(F.old, ['decide', '--class', 'merge-word', '--approved', q, '--refs', id, '--', 'land it'], SUP).split('\n')[0].trim();
    const x = start(F, ['merge', id, '--decision', d], { env: gh.env });
    await until(() => fs.existsSync(mark) || x.code !== null, 'the forge merge');
    assert.equal(x.code, null, x.err);
    const h = await guardHeld(F), before = lines(F).length;
    write(held, '');
    await until(() => x.waits() || x.code !== null, 'its act to wait');
    const at = new Date().toISOString();
    fs.appendFileSync(path.join(logOf(F), `owner-${at.slice(0, 7)}.jsonl`), line({ type: 'decision', op: 'set', id: d, at, by: 'owner', channel: 'cli', corrected: { reason: 'not this one' } }));
    h.let();
    await x.done;
    assert.equal(x.code, 0, x.err);
    assert.equal(words(F).length, 1, `${lines(F).length - before} new lines`);
    assert.match(words(F)[0].what, new RegExp(`; warning: ${d} changed while this landed$`));
  } finally { F.done(); }
});

test('a merge that has landed waits past 20 s for a busy guard, and its act is written', async () => {
  const { F, gh } = landing('acts-busy-guard'), q = answered(F, 'merge-word', { ticket: id }), mark = path.join(F.base, 'landed'), held = path.join(F.base, 'busy');
  fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `touch '${mark}'\nwhile [ ! -e '${held}' ]; do sleep 0.05; done\n`);
  try {
    const s = shims(F), x = start(F, ['merge', id, '--approved', q], { env: s.on(gh.env.PATH) });
    await until(() => fs.existsSync(mark) || x.code !== null, 'the forge merge');
    assert.equal(x.code, null, x.err);
    await guardHeld(F, { ms: 30000 });
    write(held, '');
    await x.done;
    assert.equal(x.code, 0, x.err);
    const waited = Math.max(...read(path.join(runOf(F), 'cache/saves.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l).wait_ms ?? 0));
    assert.ok(waited > 20000, `it waited ${waited} ms`);
    assert.equal(words(F).length, 1);
    assert.ok(s.calls().some((c) => c.startsWith('no gh pr merge')), 'the shim saw the forge merge');
    assert.deepEqual(s.underGuard(), [], 'nothing outside under the guard');
  } finally { F.done(); }
});

test('a remediation taken over runs nothing; one that has run waits past 20 s for a busy guard, or takes a lost one again, and its act is written', async () => {
  const F = fleetFixture('acts-remediate', { home: true });
  try {
    const { ran, held, decided, saved, args } = remediable(F);
    const [q, d] = decided();
    const x = await heldThen(F, args(d), `answer-${q}`);
    assert.equal(x.code, 1, x.out);
    assert.match(x.err, TAKEN);
    assert.equal(fs.existsSync(ran), false, 'the script did not run');
    const folds = path.join(F.base, 'folds');
    const [, e] = decided(), y = start(F, args(e), { env: { FAST: held, FOLDS: folds, DEVTEAM_TEST_FOLD_TRACE: path.join(F.base, 'fold-trace') } });
    await until(() => fs.existsSync(ran) || y.code !== null, 'the script to run');
    assert.equal(y.code, null, y.err);
    const h = await guardHeld(F);
    write(held, '');
    await until(() => y.waitedLong() || y.code !== null, 'its act to wait 25 s by its clock');
    assert.equal(y.code, null, y.err);
    h.let();
    await y.done;
    assert.equal(y.code, 0, y.err);
    assert.deepEqual(saved(), [[e], 1]);
    assert.ok(read(folds).includes('free'), 'the reads of the log were seen');
    assert.doesNotMatch(read(folds), /held/, 'the whole log was read under the guard');
    // its hold is found too old at the first write, as after the machine slept: it takes the guard again
    fs.rmSync(ran);
    const [, g] = decided(), z = await start(F, args(g), { env: { OLD: ran } }).done;
    assert.equal(z.code, 0, z.err);
    assert.deepEqual(saved(), [[e, g], 2]);
  } finally { F.done(); }
});

test("a remediation whose act can't be written says it ran and how to record it, and never runs twice; its reading waits on its own", async () => {
  const F = fleetFixture('acts-remediate-lines', { home: true });
  try {
    const log = fileOf(F, 'supervisor'), { ran, held, decided, saved, args } = remediable(F, `[ -e '${path.join(F.base, 'open')}' ] || chmod 444 '${log}'`), [, d] = decided();
    write(held, '');
    let x;
    try { x = await start(F, args(d)).done; } finally { fs.chmodSync(log, 0o644); }
    assert.equal(x.code, 1, x.out);
    assert.match(x.err, /restart-web ran \(ok\), but its act could not be written \(.*\): record it by hand, observe --subject project --kind note --detail "/);
    assert.equal(read(ran), 'x');
    const again = await start(F, args(d)).done;
    assert.equal(again.code, 1, again.out);
    assert.match(again.err, /was carried out already \(or is running now\)/);
    assert.equal(read(ran), 'x', 'the script ran once');
    assert.deepEqual(saved(), [[], 0]);
    // the log gets busy between the act and its reading
    write(path.join(F.base, 'open'), '');
    fs.rmSync(ran); fs.rmSync(held);
    const [, e] = decided(), gate = path.join(F.base, 'between'), y = start(F, args(e), { env: { BETWEEN: gate, FAST: `${gate}-go` } });
    await until(() => fs.existsSync(ran) || y.code !== null, 'the script to run');
    write(gate, '');
    write(held, '');
    await until(() => fs.existsSync(`${gate}-let`) || y.code !== null, 'the act to be written');
    assert.deepEqual(saved(), [[e], 0], y.err);
    const h = await guardHeld(F);
    write(`${gate}-go`, '');
    await until(() => y.waitedLong() || y.code !== null, 'its reading to wait 25 s by its clock');
    assert.equal(y.code, null, y.err);
    h.let();
    await y.done;
    assert.equal(y.code, 0, y.err);
    assert.deepEqual(saved(), [[e], 1]);
  } finally { F.done(); }
});

test("a landed merge whose act can't be written names merge --landed, which writes none beside one that came while it waited", async () => {
  const { F, sha, gh } = landing('acts-unwritten'), q = answered(F, 'merge-word', { ticket: id }), log = fileOf(F, 'supervisor');
  fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `chmod 444 '${log}'\n`);
  try {
    let x;
    try { x = await start(F, ['merge', id, '--approved', q], { env: gh.env }).done; } finally { fs.chmodSync(log, 0o644); }
    assert.equal(x.code, 1, x.out);
    assert.match(x.err, new RegExp(`is on trunk, with no act in the log: merge ${id} --landed checks it where it landed and logs its act`));
    assert.equal(words(F).length, 0);
    const h = await guardHeld(F), y = start(F, ['merge', id, '--landed', '--approved', q], { env: gh.env });
    await until(() => y.waits() || y.code !== null, 'merge --landed to wait');
    assert.equal(y.code, null, y.err + y.out);
    const at = new Date();
    fs.appendFileSync(log, line({ type: 'act', op: 'new', id: `a-${stamp(at)}-supervisor`, at: at.toISOString(), by: 'supervisor', class: 'merge-word', what: `merged ticket/${id} at ${sha}`, refs: [id], reversible: false, approved_by: q, repo: 'console' }));
    h.let();
    await y.done;
    assert.equal(y.code, 1, y.out);
    assert.match(y.err, /another run logged its landing meanwhile \(a-\S+\); nothing logged/);
    assert.equal(words(F).length, 1);
  } finally { F.done(); }
});

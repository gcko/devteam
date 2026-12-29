// What a merge does outside the log, with a stand-in GitHub (test/contracts/log-engine.md §5), as acts-concurrent has
// the remediations: it stops before it acts when its answer was taken over, and once it has acted its line is always written,
// however long the log is busy, with a warning when the owner changed the answer meanwhile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { line, multiFixture, until, write } from './lib/kit.mjs';
import { recordsFixture } from './lib/multirepo-home-fixture.mjs';
import { setup } from './lib/kit-1204-merge-errored-but-merged.mjs';
import { answered, fileOf, guardHeld, hand, heldThen, lines, logOf, pair, read, runOf, shims, stamp, start, SUP, TAKEN } from './lib/acts-concurrent.mjs';

const { readyOnGithub, recordsOnGithub, landedOn } = await setup();
const id = 'console-01-a';
const words = (F) => lines(F).filter((l) => l.type === 'act' && l.class === 'merge-word' && l.what.startsWith(`merged ticket/${id}`));
// A console ticket ready to land on a stand-in GitHub whose pr merge lands it, then errors as GitHub sometimes does;
// then: shell run once it has landed.
function landing(name, then = '', gate = () => 'true') {
  const F = multiFixture(name), { sha, pr, gh } = readyOnGithub(F, id, {}, { test: gate(F) });
  gh.merges(F.consoleOrigin, 'trunk', `ticket/${id}`);
  if (then) fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), then);
  gh.answersAfter({ ...pr, state: 'MERGED' });
  return { F, sha, gh };
}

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
  // taken over as it reads main for the last time, after every gate and check
  const gated = (F) => path.join(F.base, 'gated');
  const { F, gh } = landing('acts-taken-over', '', (f) => `touch '${gated(f)}'`), q = answered(F, 'merge-word', { ticket: id }), s = shims(F);
  try {
    const x = await start(F, ['merge', id, '--approved', q], { env: { ...s.on(gh.env.PATH), ...s.taking(`answer-${q}`, 'fetch --quiet origin trunk', gated(F)) } }).done;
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

test("records that have landed wait past 20 s for a busy guard, and their act is written before the code's", async () => {
  const F = recordsFixture('acts-records-busy'), mark = path.join(F.base, 'landed'), held = path.join(F.base, 'busy');
  try {
    const { r0, pr, gh } = recordsOnGithub(F, id), q = answered(F, 'merge-word', { ticket: id });
    gh.merges(F.g(['remote', 'get-url', '--push', 'origin'], F.old), 'main', `ticket/${id}`);
    fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `touch '${mark}'\nwhile [ ! -e '${held}' ]; do sleep 0.05; done\n`);
    gh.answersAfter({ ...pr, state: 'MERGED' });
    const x = start(F, ['merge', id, '--approved', q], { env: { ...gh.env, FAST: held, EASE: '1' } });
    await until(() => fs.existsSync(mark) || x.code !== null, 'the records to land');
    assert.equal(x.code, null, x.err);
    const h = await guardHeld(F);
    write(held, '');
    await until(() => x.waitedLong() || x.code !== null, 'their act to wait 25 s by its clock');
    assert.equal(x.code, null, x.err);
    h.let();
    await x.done;
    assert.equal(x.code, 0, x.err);
    assert.deepEqual(lines(F).filter((l) => l.type === 'act' && l.class === 'merge-word').map((l) => l.what.split(' at ')[0]), [`merged home's ticket/${id}`, `merged ticket/${id}`]);
    assert.equal(landedOn(F, F.old, r0.head, 'main'), true);
  } finally { F.done(); }
});

for (const by of ['approved', 'decision']) test(`a merge whose yes the owner took back while it landed writes its act, with a warning${by === 'decision' ? ', under its decision too' : ''}`, async () => {
  const { F, gh } = landing(`acts-voided-${by}`);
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
    const on = by === 'approved' ? q : F.okIn(F.old, ['decide', '--class', 'merge-word', '--approved', q, '--refs', id, '--', 'land it'], SUP).split('\n')[0].trim();
    const x = await start(F, ['merge', id, `--${by}`, on], { env: gh.env }).done;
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

test("a landed merge whose act can't be written names merge --landed, which writes none beside one that came while it waited", async () => {
  const { F, sha, gh } = landing('acts-unwritten'), q = answered(F, 'merge-word', { ticket: id }), log = fileOf(F, 'supervisor');
  fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `chmod 444 '${log}'\n`);
  try {
    let x;
    try { x = await start(F, ['merge', id, '--approved', q, '--no-gates'], { env: gh.env }).done; } finally { fs.chmodSync(log, 0o644); }
    assert.equal(x.code, 1, x.out);
    const said = /is on trunk, with no act in the log: (merge \S+ --landed.*) checks it where it landed and logs its act/.exec(x.err);
    assert.equal(said?.[1], `merge ${id} --landed --approved ${q} --no-gates`, x.err);
    assert.equal(words(F).length, 0);
    const h = await guardHeld(F), y = start(F, said[1].split(' '), { env: gh.env });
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

test("a landed merge that --landed can't take (a squash) whose act can't be written is recorded by hand, with its answer", async () => {
  const { F, gh } = landing('acts-squash'), q = answered(F, 'merge-word', { ticket: id }), log = fileOf(F, 'supervisor');
  try {
    const { links } = JSON.parse(F.okIn(F.old, ['settings']));
    F.lines({ ...F.STD, console: { link: 'console' }, companion: { link: 'companion' } }, { links: { ...links, console: { ...links.console, merge_method: 'squash' } } });
    fs.appendFileSync(path.join(F.base, 'gh-stand-in/merge.sh'), `chmod 444 '${log}'\n`);
    let x;
    try { x = await start(F, ['merge', id, '--approved', q], { env: gh.env }).done; } finally { fs.chmodSync(log, 0o644); }
    assert.equal(x.code, 1, x.out);
    assert.match(x.err, new RegExp(`no command logs it later, so record it by hand: observe --subject project --kind note --detail "merged ticket/${id} at \\w+ on ${q}, its act not written"`));
    assert.doesNotMatch(x.err, /--landed/);
  } finally { F.done(); }
});

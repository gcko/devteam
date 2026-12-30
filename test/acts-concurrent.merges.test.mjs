// Pairs a merge begins on one owner answer, and act and merge on one decision (test/contracts/log-engine.md §5), as
// acts-concurrent.pairs has the rest: the second waits, then does what it does today. Then a merge whose answer or
// decision another command took over before its push.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { multiFixture, until, write } from './lib/kit.mjs';
import { answered, fileOf, lines, moving, next, pairs, read, runOf, sameAsToday, shims, start, SUP } from './lib/acts-concurrent.mjs';

const ACT = /already approved an act/, CLASS = /was asked in class/;
const ON_ANSWER = [['merge', 'merge', null], ['merge', 'act', ACT], ['merge', 'decide', ACT], ['merge', 'link', CLASS], ['merge', 'goal', CLASS], ['merge', 'chore', CLASS]];
// an act and its merge: with a decision, the merge first and then the act, both go through
const ON_DECISION = [['act', 'act', null], ['act', 'merge', /was already carried out/], ['merge', 'act', null], ['merge', 'merge', null]];
let F, P;
before(() => { F = multiFixture('acts-merges'); P = pairs(F); });
after(() => F.done());

for (const [a, b, refused] of ON_ANSWER) test(`${a}, then ${b}, on one answer: the second waits, ${refused ? "and is refused with today's words" : 'and both go through as today'}`, () => sameAsToday(F, P.onAnswer(a, b), refused));
for (const [a, b, refused] of ON_DECISION) test(`${a}, then ${b}, carrying out one decision: the second waits, ${refused ? "and is refused with today's words" : 'and both go through as today'}`, () => sameAsToday(F, P.onDecision(a, b), refused));

test('a command that waited reads the log again: under a decision the owner corrected meanwhile it does nothing', async () => {
  const t = 'console-09-wait', q = answered(F, 'scope-cut'), held = () => lines(F).filter((l) => l.type === 'ticket' && l.id === t && l.held);
  F.ticket(t, { touches: ['src/**'] });
  const d = F.okIn(F.old, ['decide', '--class', 'scope-cut', '--approved', q, '--refs', t, '--', 'hold it'], SUP).split('\n')[0].trim();
  const x = start(F, ['act', '--decision', d, '--', 'said so'], { hold: true });
  await until(() => x.begun() || x.code !== null, 'act to begin');
  const y = start(F, ['ticket', 'hold', t, '--reason', 'waits on the vendor', '--for', 'external:the-vendor', '--until', new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), '--decision', d]);
  await until(() => y.waits() || y.begun() || y.code !== null, 'ticket hold to wait');
  assert.equal(y.begun() || y.code !== null, false, 'ticket hold went ahead while act was using the same decision');
  F.okIn(F.old, ['correct', d, '--reason', 'not this one']);
  x.go();
  await Promise.all([x.done, y.done]);
  assert.deepEqual(held(), [], 'the ticket is held under a corrected decision');
  assert.equal(y.code, 1, y.out);
  assert.match(y.err, new RegExp(`${d} was corrected \\(not this one\\); decide again`));
});

test('a merge by push whose answer another command took over pushes nothing, and writes no act', async () => {
  const ref = P.mergeable(next()), q = answered(F, 'merge-word'), tip = () => F.g(['ls-remote', 'origin', 'refs/heads/main'], F.old).split(/\s/)[0], was = tip();
  // taken over as it builds the merge it would push
  const s = shims(F), x = await start(F, ['merge', '--chore', ref.replace(/^chore-/, ''), '--approved', q], { env: { ...s.on(), ...s.taking(`answer-${q}`, 'merge --no-ff') } }).done;
  assert.equal(x.code, 1, x.out);
  assert.match(x.err + x.out, /another command took over q-\S+ while this one ran, so nothing more was done: run it again/);
  assert.equal(tip(), was, 'main did not move');
  assert.equal(lines(F).filter((l) => l.type === 'act' && l.approved_by === q).length, 0);
});

test("a landed chore merge says its approval could not be checked again when the log was too busy, leaves that out of an act it would make too long, and names a way to log it that works when no act can be written", async () => {
  const mark = path.join(F.base, 'pushed'), bare = F.g(['remote', 'get-url', '--push', 'origin'], F.old), hook = path.join(bare, 'hooks/post-receive'), sup = fileOf(F, 'supervisor'), kitLog = path.join(F.old, 'docs/devteam/scripts/lib/log.mjs'), was = read(kitLog);
  const gate = (wt) => { const f = path.join(wt, 'docs/devteam/project/settings.md'), was = read(f), now = was.replace('"gates": {}', '"gates": {"lint": "true"}'); assert.notEqual(now, was); write(f, now); };
  const ref = [undefined, undefined, gate].map((change) => P.mergeable(next(), change)), other = answered(F, 'scope-cut');
  const onPush = (sh) => { write(hook, `#!/bin/sh\n${sh}\n`); fs.chmodSync(hook, 0o755); };
  const merge = (r, d = null, more = []) => { const q = d?.q ?? answered(F, 'merge-word'); fs.rmSync(mark, { force: true }); return start(F, ['merge', '--chore', r.replace(/^chore-/, ''), ...(d ? ['--decision', d.id] : ['--approved', q]), ...more], { env: moving(F, mark, { type: 'question', id: other, blocks: [] }) }).done.then((x) => ({ x, act: lines(F).find((l) => l.type === 'act' && (d ? l.decision === d.id : l.approved_by === q)) })); };
  try {
    onPush(`touch '${mark}'`);
    const a = await merge(ref[0]), SAID = '; warning: the log was too busy to check its approval again as this was saved';
    assert.equal(a.x.code, 0, a.x.err);
    assert.ok(a.act.what.endsWith(SAID), a.act.what);
    // room for the act and half the warning
    write(kitLog, was.replace('export const LINE_MAX = 4096;', `export const LINE_MAX = ${Buffer.byteLength(JSON.stringify(a.act)) - 40};`));
    const b = await merge(ref[1]);
    write(kitLog, was);
    assert.equal(b.x.code, 0, b.x.err);
    assert.doesNotMatch(b.act.what, /warning/);
    assert.ok(b.x.err.includes(`merged${SAID}`), b.x.err);
    const q = answered(F, 'merge-word'), d = { q, id: F.okIn(F.old, ['decide', '--class', 'merge-word', '--approved', q, '--refs', ref[2], '--', 'land it'], SUP).split('\n')[0].trim() };
    onPush(`chmod 444 '${sup}'`);
    // its PR's words typed, in place of the file: the way back needs them again
    const pr = path.join(runOf(F), `pr/${ref[2]}.md`), body = path.join(F.base, "body it's.md");
    write(body, read(pr).split('\n').slice(2).join('\n'));
    fs.rmSync(pr);
    const c = await merge(ref[2], d, ['--force', '--no-gates', '--title', `${ref[2]}: it's "work"`, '--body-file', body]);
    assert.equal(c.x.code, 1, c.x.out);
    assert.match(c.x.err, new RegExp(`${ref[2]} at \\w+ is on main, with no act in the log: run (merge --chore \\S+ --decision ${d.id} --force --no-gates --title '.*' --body-file '.*') again now: .*record it by hand: observe --subject project --kind note --detail "merged ${ref[2]} at \\w+ on ${d.id}, its act not written".*Not done or logged yet either: its new gate`));
    assert.equal(c.act, undefined);
    // and the way back it names works
    fs.chmodSync(sup, 0o644);
    const typed = execFileSync('sh', ['-c', `printf '%s\\n' ${/run (merge --chore .*) again now/.exec(c.x.err)[1]}`], { encoding: 'utf8' }).trimEnd().split('\n');
    const back = await start(F, typed).done;
    assert.equal(back.code, 0, back.err);
    assert.equal(lines(F).filter((l) => l.type === 'act' && l.decision === d.id).length, 1, back.out);
    assert.equal(lines(F).filter((l) => l.type === 'act' && l.class === 'gate-add').length, 1, back.out);
  } finally { fs.rmSync(hook, { force: true }); fs.chmodSync(sup, 0o644); write(kitLog, was); }
});

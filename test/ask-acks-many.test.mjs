// ask --acks with many findings: one question holds them all, up to what one log line fits. Before, the
// context listed every finding with its whole detail and the question stored each detail again, so a
// question naming more than a handful of findings was over the log's line limit, and a supervisor split
// one decision into several questions. Now a list whose full words won't fit is written compactly (each
// finding by kind, subject and severity, its facts kept as a fingerprint), the owner's Yes still sets
// every one aside, and a list that won't fit even so is refused, naming how many fit. A short list reads
// as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixtures, loadRuling, at, now } from './lib/kit-1202-ack-budget.mjs';
import { fleetFixture, json } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
// metrics 3 minutes on: past the grace merged-without-merge gives a merge just made (kit-808); a cold
// process, so the clock shift takes
const LATE = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent('const now = Date.now; Date.now = () => now() + 180000;')}` };
const K = 'merged-without-merge';
const N = 17;

test('a fingerprinted finding is ruled on as its detail would be: the same facts hold, other facts end it', () => {
  const A = { kind: 'cert-expiring', subject: 'example.org', detail: 'expires in 5 days', severity: 'medium', days: 7 };
  const L0 = loadRuling({});
  const print = L0.factsPrint(L0.ackFacts(A.detail, A.kind, A.severity));
  assert.match(print, /^facts sha256:[0-9a-f]{16}$/);
  const B = { ...A, subject: 'example.net', detail: print };
  const yes = { id: 'q-1', status: 'answered', answered_by: 'owner', in_words: false, choice: 'Yes', answer: 'Yes', answered_at: at(2 * 3600000), acks: [A, B] };
  const ack = (subject) => ({ kind: 'finding-ack', source: 'question', created_by: 'owner', subject, refs: ['q-1'], created_at: at(3600000) });
  const L = loadRuling(yes);
  const r = L.ownerRuling(ack('cert-expiring example.net'), now);
  assert.equal(r?.facts, print);
  // the clock in it is masked, as in a detail kept whole
  assert.ok(L.rulingHolds(r, { kind: A.kind, subject: B.subject, detail: 'expires in 4 days', severity: 'medium' }));
  assert.ok(!L.rulingHolds(r, { kind: A.kind, subject: B.subject, detail: 'expired, chain broken', severity: 'medium' }), 'other facts');
  assert.ok(!L.rulingHolds(r, { kind: A.kind, subject: B.subject, detail: 'expires in 4 days', severity: 'high' }), 'more severe');
  // a detail kept whole is compared as before
  const ra = L.ownerRuling(ack('cert-expiring example.org'), now);
  assert.equal(ra?.facts, 'expires in #t');
  assert.ok(L.rulingHolds(ra, { kind: A.kind, subject: A.subject, detail: 'expires in 4 days', severity: 'medium' }));
  assert.ok(!L.rulingHolds(ra, { kind: A.kind, subject: A.subject, detail: print, severity: 'medium' }), 'a fingerprint is no detail');
});

test(`ask --acks: ${N} findings in one question, a short list in full words, too many refused naming the max`, async (t) => {
  const F = fleetFixture('ask-acks-many');
  fixtures.push(F);
  const { old, g, run } = F;
  // N merges on main that no merge act made: N merged-without-merge findings, each its own subject
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100); // after the second the check began
  for (let i = 0; i < N; i++) {
    g(['checkout', '-q', '-b', `side-${i}`], old);
    fs.writeFileSync(path.join(old, `f${i}.txt`), `${i}\n`);
    g(['add', '-A'], old); g(['commit', '-qm', `side ${i}`], old);
    g(['checkout', '-q', 'main'], old);
    g(['merge', '-q', '--no-ff', '-m', `Merge side ${i}`, `side-${i}`], old);
  }
  g(['push', '-q', 'origin', 'main'], old);
  const cold = (args, role = {}) => run(old, args, { ...role, ...LATE }, '');
  const ok = (args, role) => { const r = cold(args, role); assert.equal(r.status, 0, `${args.join(' ')}: ${r.err || r.out}`); return r.out; };
  const metrics = () => json(ok(['metrics', '--json']));
  const found = metrics().findings.filter((x) => x.kind === K);
  assert.equal(found.length, N, `${N} findings: ${JSON.stringify(found.map((x) => x.subject))}`);
  const names = found.map((x) => `${K} ${x.subject}`);
  const view = (q) => json(ok(['questions', '--id', q, '--json']))[0];
  const asked = () => json(ok(['questions', '--json'])).length;
  const logLines = () => { const d = path.join(old, 'docs/devteam/run/log'); return fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(d, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))); };
  const ask = (list, context = 'Each was merged by hand during the move; each was checked after.') => cold(['ask', ...list.flatMap((a) => ['--acks', a]), '--question', `Set these ${list.length} aside?`, '--recommendation', 'Yes', '--stake', '1', '--urgency', '1', '--context', context], SUP);
  const asks = (list, context) => { const r = ask(list, context); assert.equal(r.status, 0, r.err || r.out); return r.out.split('\n').pop().trim(); };

  await t.test('1 to 3 findings: every detail in the words and on the question, as before', () => {
    const three = asks(names.slice(0, 3));
    const v = view(three);
    assert.ok(Array.isArray(v.acks) && v.acks.length === 3);
    assert.deepEqual(v.acks.map((a) => a.detail), found.slice(0, 3).map((x) => x.detail), 'each detail whole');
    assert.match(v.context, /If you answer Yes, each of these 3 reminders is set aside for 30 days, or until what it says changes or it grows more severe:\n/);
    for (const x of found.slice(0, 3)) assert.ok(v.context.includes(`- "${K}: ${x.subject}" (high), which says now: ${x.detail}`), v.context);
    assert.ok(!/current text is in metrics/.test(v.context));
    const yes = v.choices.find((c) => c.label === 'Yes');
    assert.ok(found.slice(0, 3).every((x) => yes.detail.includes(`${K}: ${x.subject}`)), yes.detail);
    assert.match(ok(['answer', three, '--choice', 'No']), /stay up: only a Yes sets them aside/);
    const one = asks([names[3]]);
    const v1 = view(one);
    assert.ok(!Array.isArray(v1.acks) && v1.acks.detail === found[3].detail);
    assert.ok(v1.context.endsWith(`If you answer Yes, the reminder "${K}: ${found[3].subject}" (high) is set aside for 30 days, or until what it says changes or it grows more severe (it says now: ${found[3].detail}). Or pick how long: Yes for 2 weeks, Yes for 90 days, or Yes until it changes (no end date). No, or no answer, keeps it up.`), v1.context);
    ok(['answer', one, '--choice', 'No']);
  });

  let max;
  await t.test('too many to fit even compactly: refused, naming how many fit; nothing asked', () => {
    const before = asked();
    const long = `Why: ${'each was merged by hand while the forge was down, and checked after. '.repeat(30)}`;
    const r = ask(names, long);
    assert.notEqual(r.status, 0, r.out);
    const m = r.err.match(new RegExp(`--acks: ${N} findings don't fit one question: a question is one log line of at most 4096 bytes, and listed compactly at most (\\d+) of these fit beside this --context\\. Ask about the first \\1, then the rest in a second question, or shorten --context; nothing was asked`));
    assert.ok(m, r.err);
    max = Number(m[1]);
    assert.ok(max > 1 && max < N, `${max}`);
    assert.equal(asked(), before, 'nothing was asked');
    // the max it names is true: that many fit with the same words, one more doesn't
    assert.notEqual(ask(names.slice(0, max + 1), long).status, 0);
    const q = asks(names.slice(0, max), long);
    assert.equal(view(q).acks.length, max);
    ok(['answer', q, '--choice', 'No']);
  });

  await t.test(`${N} findings fit one question compactly, and the owner's Yes sets all ${N} aside`, () => {
    const q = asks(names);
    const raw = logLines().find((l) => l.type === 'question' && l.id === q);
    assert.ok(Buffer.byteLength(JSON.stringify(raw)) < 4096);
    const v = view(q);
    assert.deepEqual(v.acks.map((a) => `${a.kind} ${a.subject}`), names, 'every finding is named on the question');
    assert.ok(v.acks.every((a) => /^facts sha256:[0-9a-f]{16}$/.test(a.detail) && a.severity === 'high' && a.days === 30), JSON.stringify(v.acks[0]));
    assert.match(v.context, new RegExp(`If you answer Yes, each of these ${N} reminders is set aside for 30 days, or until what it says changes or it grows more severe \\(each one's current text is in metrics\\):\\n- ${K} \\(high\\): `));
    assert.ok(found.every((x) => v.context.includes(x.subject)), 'the words name each one');
    assert.ok(!v.context.includes('which says now'));
    const yes = v.choices.find((c) => c.label === 'Yes');
    assert.equal(yes.detail, `Set all ${N} reminders aside for 30 days (each is named in the question), each until what it says changes.`);
    const said = ok(['answer', q, '--choice', 'Yes']);
    assert.equal((said.match(/set aside for 30 day\(s\)/g) ?? []).length, N, said);
    const m = metrics();
    assert.equal(m.findings.filter((x) => x.kind === K).length, 0, 'none is up');
    assert.equal(m.acknowledged.filter((x) => x.kind === K && x.ack?.question === q && x.ack.by === 'owner').length, N, `all ${N} set aside by the owner's Yes`);
  });

  await t.test(`more than ${40} findings: refused at once`, () => {
    const r = cold(['ask', ...Array.from({ length: 41 }, (_, i) => ['--acks', `${K} home:${String(i).padStart(12, '0')}`]).flat(), '--question', 'Set them aside?', '--recommendation', 'Yes'], SUP);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /--acks: 41 findings; one question sets at most 40 aside/);
  });
});

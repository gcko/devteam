// ask --acks with many findings: one question holds them all, up to what one log line fits. Before, the
// context listed every finding with its whole detail and the question stored each detail again, so a
// question naming more than a handful of findings was over the log's line limit, and a supervisor split
// one decision into several questions. Now a list whose full words won't fit is written compactly (each
// finding by kind, severity, subject and its detail in brief, its facts kept as a fingerprint, set lengths
// only), the owner's Yes still sets every one aside, and a list that won't fit even so is refused, naming
// how many fit. A short list reads as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fixtures, loadRuling, at, now, constText, fnText } from './lib/kit-1202-ack-budget.mjs';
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
  assert.match(print, /^fp1:[0-9a-f]{16}$/);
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

// acks.mjs's ruling code, alone, over the log given: questions, the owner's acks, set-aside-ended lines
const RULING = ['OWNER_ACK_DAYS', 'OWNER_ACK_DAYS_MAX', ['sameAnswer', '};\n'], 'MEASURED_DURATION', 'COUNTDOWN', 'ackFacts', 'FACTS_PRINT', 'factsPrint', 'askedFacts', 'sameFacts', 'askedAck', 'SEV_RANK', ['rulingHolds', '\n};\n'], ['ACK_LENGTHS', '];\n'], ['ownerSaysYes', '\n};\n'], ['ownerAckDays', '\n};\n'], 'acksList', 'ackCanChange', 'ACK_CHOICE_DETAIL_MAX'];
const loadAcks = (log = {}, extra = {}, after = {}) => {
  const ctx = vm.createContext({
    DAY: 864e5, crypto, isObj: (x) => !!x && typeof x === 'object' && !Array.isArray(x), writerClass: (by) => by, plural: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`,
    logGet: (id) => (log.questions ?? []).find((q) => q.id === id) ?? null, questionView: (q) => q.view ?? q, logObjects: (type) => log[type] ?? [],
    SEV: { high: 3, medium: 2, low: 1 }, setDieThrows: () => {}, path, mainRoot: '/x', runPath: (p) => p, mainRef: () => 'origin/main', nowIso: () => new Date(now).toISOString(), warn: () => {},
    fitObservation: (x) => x, jsonOr: (_f, d) => d, writeJsonAtomic: () => {}, gitStatus: () => ({ status: 0 }), ...extra,
  });
  const src = RULING.map((x) => (Array.isArray(x) ? constText(x[0], x[1]) : constText(x, ';\n'))).join('');
  const L = vm.runInContext(`${src}${fnText('ownerRuling')}\n${fnText('ackChoices')}\n${fnText('observeFindings')}\n;({ ackFacts, factsPrint, askedAck, rulingHolds, ownerRuling, ackChoices, ackCanChange, observeFindings })`, ctx);
  // stand-ins for the kit's own functions, once they are defined
  Object.assign(ctx, after);
  return L;
};
const MWM = (i, detail = `main has merge ${String(i).repeat(12).slice(0, 12)} (of ${'f'.repeat(12)}) that no merge act made: no gates, reviews or checks ran on it`) => ({ kind: K, subject: `home:${i}`, detail, severity: 'high', sev: 3, days: 30 });

test('compact: findings stored as fingerprints, recurring-failing whole; set lengths only, in the words and in the reply', () => {
  const L = loadAcks();
  const list = [MWM(1), MWM(2), { kind: 'recurring-failing', subject: 'recurring:nightly', detail: '3 failing runs in a row since 2026-12-01; the last printed: boom', severity: 'high', days: 30, spent: true }];
  const stored = list.map((a) => L.askedAck(a, true));
  assert.match(stored[0].detail, /^fp1:[0-9a-f]{16}$/);
  assert.equal(stored[0].detail, L.factsPrint(L.ackFacts(list[0].detail, K, 'high')));
  assert.equal(stored[2].detail, list[2].detail, 'recurring-failing keeps its detail: its ruling compares only the start');
  assert.ok(!('spent' in stored[2]));
  assert.deepEqual(list.map((a) => L.askedAck(a, false).detail), list.map((a) => a.detail), 'full: every detail whole');
  const labels = (c) => JSON.parse(JSON.stringify(c.map((x) => x.label)));
  assert.deepEqual(labels(L.ackChoices(list.slice(0, 2))), ['Yes', 'Yes for 2 weeks', 'Yes for 90 days', 'Yes until it changes', 'No'], 'positive control: full words offer no end');
  assert.deepEqual(labels(L.ackChoices(list.slice(0, 2), { compact: true })), ['Yes', 'Yes for 2 weeks', 'Yes for 90 days', 'No'], 'compact: set lengths only');
  // read back from the question (the reply to an answer in words lists these): still no end on offer
  assert.deepEqual(labels(L.ackChoices(stored.slice(0, 2))), ['Yes', 'Yes for 2 weeks', 'Yes for 90 days', 'No']);
  assert.ok(!L.ackCanChange(stored[0]) && L.ackCanChange(list[0]));
});

test('a fingerprinted set-day Yes: an older kit never ends it, and only a finding that changed comes back', () => {
  const acks = [MWM(1), MWM(2), MWM(3)].map((a) => loadAcks().askedAck(a, true));
  const q = { id: 'q-1', type: 'question', acks, created_at: at(3 * 3600000), view: { id: 'q-1', status: 'answered', answered_by: 'owner', in_words: false, choice: 'Yes', answer: 'Yes', answered_at: at(2 * 3600000), acks, labels: ['Yes', 'Yes for 2 weeks', 'Yes for 90 days', 'No'] } };
  const ack = (a) => ({ id: `o-${a.subject}`, kind: 'finding-ack', source: 'question', created_by: 'owner', subject: `${a.kind} ${a.subject}`, refs: ['q-1'], created_at: at(3600000) });
  const ackObs = acks.map(ack);
  // an older kit's tick ended it as it would a no-end set-aside: its line on the log changes nothing for a set length
  const ended = ackObs.map((o) => ({ kind: 'set-aside-ended', detector: 'metrics', created_by: 'supervisor', refs: [o.id, 'q-1'] }));
  const L = loadAcks({ questions: [q], observation: [...ackObs, ...ended] });
  const rulings = ackObs.map((o) => L.ownerRuling(o, now));
  assert.ok(rulings.every((r) => r && r.until !== null), 'every one holds, with an end date, though set-aside-ended lines name them');
  // an older kit's tick: a ruling with an end date is never among the no-end ones it compares, so it writes nothing
  const old = loadAcks({ questions: [q], observation: ackObs }, { appendLog: (l) => { wrote.push(l); } });
  const wrote = [];
  const findings = [MWM(1), MWM(2), MWM(3)].map(({ days, ...f }) => f);
  old.observeFindings({ findings: [], acknowledged: findings });
  assert.deepEqual(wrote.filter((l) => l.kind === 'set-aside-ended'), []);
  // metrics: each finding as it reads now; one whose detail changed, and one more severe, come back alone
  const now3 = [findings[0], { ...findings[1], detail: findings[1].detail.replace('fffffffffff', 'eeeeeeeeeee') }, { ...findings[2], severity: 'high', sev: 4 }];
  assert.deepEqual(now3.map((x, i) => L.rulingHolds(rulings[i], x)), [true, false, false]);
  assert.ok(L.rulingHolds(rulings[1], findings[1]) && L.rulingHolds(rulings[2], findings[2]), 'positive control: as asked, both hold');
});

test('the tick on a fingerprinted no-end ruling (sameFacts): the same facts end nothing, a changed one ends that one alone', () => {
  const findings = [MWM(1), MWM(2), MWM(3)].map(({ days, ...f }) => f);
  const L0 = loadAcks();
  const r = (f) => ({ facts: L0.factsPrint(L0.ackFacts(f.detail, f.kind, f.severity)), severity: 'high', sev: 3, question: 'q-1', until: null });
  const obs = findings.map((f) => ({ id: `o-${f.subject}`, kind: 'finding-ack', source: 'question', subject: `${f.kind} ${f.subject}` }));
  const run = (acknowledged) => {
    const wrote = [];
    const L = loadAcks({ observation: obs }, { appendLog: (l) => { wrote.push(l); } }, { ownerRuling: (o) => r(findings.find((f) => o.subject === `${f.kind} ${f.subject}`)) });
    L.observeFindings({ findings: [], acknowledged: acknowledged.map((x) => ({ ...x, ack: { question: 'q-1' } })) });
    return wrote.filter((l) => l.kind === 'set-aside-ended').map((l) => l.subject);
  };
  assert.deepEqual(run(findings), [], 'as asked: all stay set aside');
  assert.deepEqual(run([findings[0], { ...findings[1], detail: 'main has merge 222222222222 (of 999999999999) that no merge act made' }, findings[2]]), [`${K} home:2`], 'only the one that changed');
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
  const asks = (list, context) => { const r = ask(list, context); assert.equal(r.status, 0, `${r.err}\n${r.out}`); return r.out.split('\n').pop().trim(); };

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
    const m = r.err.match(new RegExp(`--acks: ${N} findings don't fit one question: a question is one log line of at most 4096 bytes, and at most (\\d+) of these fit in one beside this --context\\. Ask in groups of at most \\1, or shorten --context; nothing was asked`));
    assert.ok(m, r.err);
    max = Number(m[1]);
    assert.ok(max > 1 && max < N, `${max}`);
    assert.equal(asked(), before, 'nothing was asked');
    // a dry run is refused the same way, and one that fits asks nothing
    assert.match(cold(['ask', ...names.flatMap((a) => ['--acks', a]), '--question', 'Set them aside?', '--recommendation', 'Yes', '--context', long, '--dry-run'], SUP).err, /Ask in groups of at most \d+/);
    const dry = cold(['ask', ...names.flatMap((a) => ['--acks', a]), '--question', 'Set them aside?', '--recommendation', 'Yes', '--context', 'short', '--dry-run'], SUP);
    assert.equal(dry.status, 0, dry.err);
    assert.match(dry.out, /^dry run: nothing asked or written/);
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
    assert.ok(v.acks.every((a) => /^fp1:[0-9a-f]{16}$/.test(a.detail) && a.severity === 'high' && a.days === 30), JSON.stringify(v.acks[0]));
    assert.match(v.context, new RegExp(`If you answer Yes, each of these ${N} reminders is set aside for 30 days, or until what it says changes or it grows more severe:\\n- ${K} \\(high\\):\\n  - `));
    // each by what it says, in brief: the merge it names (its subject, home:<sha>, is in it)
    for (const x of found) assert.ok(v.context.includes(`  - ${x.detail.split(': ')[0].slice(0, 30)}`) && x.detail.split(': ')[0].slice(0, 30).includes(x.subject.slice(5)), `${x.subject} in brief: ${v.context}`);
    assert.ok(!v.context.includes('which says now'));
    assert.deepEqual(v.labels, ['Yes', 'Yes for 2 weeks', 'Yes for 90 days', 'No'], 'set lengths only');
    assert.match(v.context, /\nOr pick how long: Yes for 2 weeks or Yes for 90 days\.\nNo, or no answer, keeps them all up\.$/);
    const yes = v.choices.find((c) => c.label === 'Yes');
    assert.equal(yes.detail, `Set all ${N} reminders aside for 30 days (each is named in the question), each until what it says changes.`);
    const said = ok(['answer', q, '--choice', 'Yes']);
    assert.equal((said.match(/set aside for 30 day\(s\)/g) ?? []).length, N, said);
    const m = metrics();
    assert.equal(m.findings.filter((x) => x.kind === K).length, 0, 'none is up');
    assert.equal(m.acknowledged.filter((x) => x.kind === K && x.ack?.question === q && x.ack.by === 'owner').length, N, `all ${N} set aside by the owner's Yes`);
    // the tick compares each with what it says now (sameFacts): all stay set aside, nothing ended
    ok(['observe-metrics'], SUP);
    assert.ok(!logLines().some((l) => l.kind === 'set-aside-ended'), 'no set-aside ended');
    const m2 = metrics();
    assert.equal(m2.findings.filter((x) => x.kind === K).length, 0, 'still none is up');
    assert.equal(m2.acknowledged.filter((x) => x.kind === K && x.ack?.question === q).length, N);
  });

  await t.test(`more than ${40} findings: refused at once`, () => {
    const r = cold(['ask', ...Array.from({ length: 41 }, (_, i) => ['--acks', `${K} home:${String(i).padStart(12, '0')}`]).flat(), '--question', 'Set them aside?', '--recommendation', 'Yes'], SUP);
    assert.notEqual(r.status, 0);
    assert.match(r.err, /--acks: 41 findings; one question sets at most 40 aside/);
  });
});

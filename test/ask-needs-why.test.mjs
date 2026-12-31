// ask refuses an owner-decision that doesn't say why it is the owner's: no --class and no reason that
// makes the call the owner's (OWNERS_REASONS; supervisor.md §6); a --default alone doesn't count.
// Daily reviews kept finding such questions, which the owner can't tell are theirs. The refusal names what is missing and what to add
// to the command; the kit fills nothing in. Other kinds, the kit's own wordings, --acks, --detail and
// a question carrying --owner-said are left alone. The real CLI on a fixture project, and the check itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fleetFixture, json } from './lib/kit.mjs';
import { setDieThrows } from '../docs/devteam/scripts/lib/base.mjs';
import { askWhyCheck } from '../docs/devteam/scripts/lib/ask.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const RATE = ['--stake', '1', '--urgency', '1'];
const Q = 'Should the billing page show prices with tax included?';
const fixtures = [];
after(() => { for (const F of fixtures) F.done(); });

test('ask: an owner-decision with no class and no owner\'s reason is refused; one with either is asked', async (t) => {
  const F = fleetFixture('ask-needs-why');
  fixtures.push(F);
  const { old, ok, run } = F;
  const asked = () => json(ok(old, ['questions', '--json'])).length;
  const refused = (args, why, missing = /no --class and no --reasons/) => {
    const n = asked();
    const r = run(old, args, SUP);
    assert.equal(r.status, 1, `${why}: exit ${r.status}, ${r.out} ${r.err}`);
    assert.match(r.err, /an owner-decision says why it is the owner's/, `${why}: the rule`);
    assert.match(r.err, missing, `${why}: what is missing`);
    assert.match(r.err, /Add to your command the one that is true:\n  --class <class>: [^\n]+\n  --reasons <one that is true, from: owner-only, one-way-door, missing-info, goals-conflict, goal-ambiguity, escalated, serves-no-goal>\n  --class <class> --default "<what you'll do on silence>"/, `${why}: what to add`);
    assert.doesNotMatch(r.err, /devteam\.mjs ask --question/, `${why}: the command is not rebuilt`);
    assert.equal(asked(), n, `${why}: a question was asked`);
  };
  const asks = (args, why) => {
    const n = asked();
    const r = run(old, args, SUP);
    assert.equal(r.status, 0, `${why}: ${r.err}`);
    assert.equal(asked(), n + 1, `${why}: not asked`);
  };
  const OD = (q, ...more) => ['ask', '--kind', 'owner-decision', '--question', q, '--recommendation', 'Yes', ...more, ...RATE];

  await t.test('refused: no --kind, --kind owner-decision, a dry run, in a thread', () => {
    refused(['ask', '--question', Q, '--recommendation', 'Yes', ...RATE], 'no --kind');
    refused(OD(Q), 'owner-decision');
    refused(OD(Q, '--dry-run'), 'a dry run');
    const T = ok(old, ['thread', 'new', 'Billing']).split('\n')[0].trim();
    refused(['thread', 'ask', T, '--kind', 'owner-decision', '--question', Q, '--recommendation', 'Yes', ...RATE], 'in a thread');
  });

  await t.test('refused: a reason that does not make it the owner\'s, alone', () => {
    refused(OD(Q, '--reasons', 'because'), 'an unknown reason', /--reasons because \(none of them makes the call the owner's\)/);
    for (const r of ['low-confidence', 'below-rung', 'trust-evidence']) refused(OD(Q, '--reasons', r), r, new RegExp(`--reasons ${r} \\(none of them makes the call the owner's\\)`));
  });

  await t.test('refused: a --default with no --class, blank or not', () => {
    refused(OD(Q, '--default', 'Yes'), 'a default', /a --default with no --class \(with no class no rung check runs/);
    refused(OD(Q, '--default', 'Yes', '--reasons', 'low-confidence'), 'a default and low-confidence', /--reasons low-confidence[^\n]*a --default with no --class/);
    for (const d of [['--default', ''], ['--default='], ['--default', '   ']]) refused(OD(Q, ...d), `blank default ${JSON.stringify(d)}`, /no --class and no --reasons, and a --default with no --class \(and it is blank\)/);
  });

  await t.test('asked: with an owner\'s reason, with a class and a default, with --owner-said', () => {
    asks(OD(Q, '--reasons', 'missing-info'), 'a reason');
    asks(OD('Should the receipts page show prices with tax included?', '--reasons', 'low-confidence', 'goals-conflict'), 'an owner\'s reason beside low-confidence');
    asks(OD('Should the invoice page show prices with tax included?', '--owner-said', 'please ask me about how tax is shown on invoices'), '--owner-said');
  });

  await t.test('a thread\'s lift of the owner\'s words is never an unclassed owner-decision', () => {
    // --owner-said with --turn lifts the owner's no on a production-remediation question, which is
    // classed, so it passes by its class; an unclassed one is refused before the why check
    const T = ok(old, ['thread', 'new', 'Please ask me about how tax is shown on the quotes page']).split('\n')[0].trim();
    const u = json(ok(old, ['thread', 'show', T, '--json'])).turns[0]?.id;
    assert.ok(u, 'the owner\'s turn');
    const r = run(old, ['thread', 'ask', T, '--turn', u, '--owner-said', 'ask me about how tax is shown', '--kind', 'owner-decision', '--question', 'Should the quotes page show prices with tax included?', '--recommendation', 'Yes', ...RATE], SUP);
    assert.equal(r.status, 1, r.out);
    assert.match(r.err, /--owner-said with --turn lifts the owner's no on a production-remediation question/);
  });

  await t.test('asked: the other kinds need neither', () => {
    asks(['ask', '--kind', 'owner-action', '--question', 'Please renew the certificate', '--context', 'It expires next week.', ...RATE], 'owner-action');
    asks(['ask', '--kind', 'proposal', '--question', 'Should we add a weekly digest of open questions?', '--recommendation', 'Yes', ...RATE], 'proposal');
  });
});

test('askWhyCheck: which questions it refuses and which it leaves alone', () => {
  setDieThrows(true);
  try {
    const known = ['below-rung', 'owner-only', 'one-way-door', 'low-confidence', 'goals-conflict', 'missing-info', 'goal-ambiguity', 'escalated', 'serves-no-goal', 'trust-evidence'];
    const owners = ['owner-only', 'one-way-door', 'missing-info', 'goals-conflict', 'goal-ambiguity', 'escalated', 'serves-no-goal'];
    const base = { kind: 'owner-decision', cls: null, reasons: [], known, def: null, ownerSaid: null, detail: false, acks: false };
    const no = (o, why, re = /an owner-decision says why it is the owner's/) => assert.throws(() => askWhyCheck({ ...base, ...o }), re, why);
    const yes = (o, why) => assert.doesNotThrow(() => askWhyCheck({ ...base, ...o }), why);
    no({}, 'bare');
    no({ reasons: ['nonsense'] }, 'only an unknown reason');
    for (const r of ['low-confidence', 'below-rung', 'trust-evidence']) no({ reasons: [r] }, `only ${r}`);
    for (const def of ['Yes', '', '  ']) no({ def }, `a default ${JSON.stringify(def)} with no class`);
    for (const r of owners) no({ reasons: [r], known: [] }, `${r} when the table reads empty`, /table of reasons reads empty/);
    assert.throws(() => askWhyCheck({ ...base, known: [] }), (e) => !/--reasons </.test(e.message) && /--class <class>/.test(e.message), 'an empty table offers no --reasons');
    assert.throws(() => askWhyCheck(base), /--reasons <one that is true, from: owner-only, one-way-door, missing-info, goals-conflict, goal-ambiguity, escalated, serves-no-goal>/, 'the table offers the owner\'s reasons');
    for (const r of owners) yes({ reasons: [r] }, `reason ${r}`);
    yes({ cls: 'new-dependency' }, 'a class');
    yes({ cls: 'new-dependency', def: 'Yes' }, 'a class and a default');
    yes({ ownerSaid: 'ask me about it' }, '--owner-said');
    yes({ detail: true }, '--detail');
    yes({ acks: true }, '--acks');
    for (const cls of ['goal-met', 'registry-attest', 'merge-chore']) yes({ cls }, `kit-worded ${cls}`);
    for (const kind of ['proposal', 'trust', 'owner-action', 'goal-definition', 'goal-approval', 'review', 'clarification', 'one-way-door']) yes({ kind }, `kind ${kind}`);
  } finally { setDieThrows(false); }
});

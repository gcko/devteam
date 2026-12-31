// ask refuses an owner-decision that doesn't say why it is the owner's: no --class, no reason from
// constitution.md's table and no --default (supervisor.md §6). Daily reviews kept finding such
// questions, which the owner can't tell are theirs. The refusal names what is missing and shows a
// corrected command; the kit fills nothing in. Other kinds, the kit's own wordings, --acks, --detail and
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

test('ask: an owner-decision with no class, reason or default is refused; one with any of them is asked', async (t) => {
  const F = fleetFixture('ask-needs-why');
  fixtures.push(F);
  const { old, ok, run } = F;
  const asked = () => json(ok(old, ['questions', '--json'])).length;
  const refused = (args, why, missing = /no --class, no --reasons and no --default/) => {
    const n = asked();
    const r = run(old, args, SUP);
    assert.equal(r.status, 1, `${why}: exit ${r.status}, ${r.out} ${r.err}`);
    assert.match(r.err, /an owner-decision says why it is the owner's/, `${why}: the rule`);
    assert.match(r.err, missing, `${why}: what is missing`);
    assert.match(r.err, /--reasons <[a-z-]+(\|[a-z-]+)+>/, `${why}: the reasons to pick from`);
    assert.match(r.err, /devteam\.mjs ask --question "Should the billing page[^"]*" --recommendation "Yes" --reasons missing-info/, `${why}: a corrected command`);
    assert.match(r.err, /--default "Yes"/, `${why}: the default form`);
    assert.equal(asked(), n, `${why}: a question was asked`);
  };
  const asks = (args, why) => {
    const n = asked();
    const r = run(old, args, SUP);
    assert.equal(r.status, 0, `${why}: ${r.err}`);
    assert.equal(asked(), n + 1, `${why}: not asked`);
  };

  await t.test('refused: no --kind, --kind owner-decision, only an unknown reason, and in a thread', () => {
    refused(['ask', '--question', Q, '--recommendation', 'Yes', ...RATE], 'no --kind');
    refused(['ask', '--kind', 'owner-decision', '--question', Q, '--recommendation', 'Yes', ...RATE], 'owner-decision');
    refused(['ask', '--kind', 'owner-decision', '--question', Q, '--recommendation', 'Yes', '--reasons', 'because', ...RATE], 'an unknown reason', /--reasons because \(none in constitution\.md's table\)/);
    refused(['ask', '--kind', 'owner-decision', '--question', Q, '--recommendation', 'Yes', '--dry-run', ...RATE], 'a dry run');
    const T = ok(old, ['thread', 'new', 'Billing']).split('\n')[0].trim();
    refused(['thread', 'ask', T, '--kind', 'owner-decision', '--question', Q, '--recommendation', 'Yes', ...RATE], 'in a thread');
  });

  await t.test('asked: with a reason, with a default, with --owner-said', () => {
    asks(['ask', '--kind', 'owner-decision', '--question', Q, '--recommendation', 'Yes', '--reasons', 'missing-info', ...RATE], 'a reason');
    asks(['ask', '--kind', 'owner-decision', '--question', 'Should the receipts page show prices with tax included?', '--recommendation', 'Yes', '--default', 'Yes', ...RATE], 'a default');
    asks(['ask', '--kind', 'owner-decision', '--question', 'Should the invoice page show prices with tax included?', '--recommendation', 'Yes', '--owner-said', 'please ask me about how tax is shown on invoices', ...RATE], '--owner-said');
  });

  await t.test('asked: the other kinds need none of them', () => {
    asks(['ask', '--kind', 'owner-action', '--question', 'Please renew the certificate', '--context', 'It expires next week.', ...RATE], 'owner-action');
    asks(['ask', '--kind', 'proposal', '--question', 'Should we add a weekly digest of open questions?', '--recommendation', 'Yes', ...RATE], 'proposal');
  });
});

test('askWhyCheck: which questions it refuses and which it leaves alone', () => {
  setDieThrows(true);
  try {
    const known = ['owner-only', 'one-way-door', 'missing-info', 'goals-conflict', 'goal-ambiguity', 'escalated', 'serves-no-goal', 'low-confidence', 'below-rung', 'trust-evidence'];
    const base = { kind: 'owner-decision', cls: null, reasons: [], known, def: null, ownerSaid: null, detail: false, acks: false, q: Q, recommendation: 'Yes', goal: 'g-1' };
    const no = (o, why) => assert.throws(() => askWhyCheck({ ...base, ...o }), /an owner-decision says why it is the owner's/, why);
    const yes = (o, why) => assert.doesNotThrow(() => askWhyCheck({ ...base, ...o }), why);
    no({}, 'bare');
    no({ reasons: ['nonsense'] }, 'only an unknown reason');
    assert.throws(() => askWhyCheck(base), /--goal g-1 --recommendation "Yes" --reasons missing-info/, 'the example keeps its goal');
    for (const r of known) yes({ reasons: [r] }, `reason ${r}`);
    yes({ cls: 'new-dependency' }, 'a class');
    yes({ def: 'Yes' }, 'a default');
    yes({ ownerSaid: 'ask me about it' }, '--owner-said');
    yes({ detail: true }, '--detail');
    yes({ acks: true }, '--acks');
    for (const cls of ['goal-met', 'registry-attest', 'merge-chore']) yes({ cls }, `kit-worded ${cls}`);
    for (const kind of ['proposal', 'trust', 'owner-action', 'goal-definition', 'goal-approval', 'review', 'clarification', 'one-way-door']) yes({ kind }, `kind ${kind}`);
  } finally { setDieThrows(false); }
});

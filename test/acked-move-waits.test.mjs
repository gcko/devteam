// A move set aside with a reason and a date reads as waiting, with the reason, not as stalled (kit-1756;
// PR #1230's section 2, lifted alone). A move owed or stalled by age alone whose own finding of the kind
// it is in now (move-owed while owed, move-stalled while stalled) the supervisor or the owner set aside
// since the move began reads waiting at rung 0, its words naming the until and the reason, while that ack
// lives: a stalled one only by a dated ack (ack --next --by), at most 7 days. Never a worker's
// or a planner's ack, an ack from before the move, a broken graph, or a move whose acks spent the budget.
// Its finding is still raised and listed under acknowledged with its ack, the Overview's stuck work still
// names it, the ack can be renewed, and a goal's copy of it raises no long-chain.
// The move carries what it was raised as in next-move@1's set_aside { kind, words, until, since }
// (kit-1693), and so does every copy; a line behind such a move carries it on that root. Read back from
// the hub's cache after the ack has lapsed, a move is what a fresh read says it is, but for two known
// limits on lines (C33 and C35). Fixture fleets drive the real CLI; every move is held to next-move@1's checker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { goalMove, project } from './lib/kit-1202-next-moves-goal-rows.mjs';
import { kitFns } from './lib/kit-code.mjs';
import { json } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'devteam');
const H = 3600000;
const DAY = 24 * H;
const iso = (ms) => new Date(ms).toISOString();
const LOG = (P) => path.join(P.F.old, 'docs/devteam/run/log');
const append = (P, file, o) => fs.appendFileSync(path.join(LOG(P), file), `${JSON.stringify({ v: 1, ...o })}\n`);
const supFile = (P) => fs.readdirSync(LOG(P)).find((f) => f.startsWith('supervisor'));
let seq = 0;
const idAt = (at, who) => { const d = at.replace(/\D/g, ''); return `${who === 'supervisor' ? 'o' : 'h'}-${d.slice(0, 8)}-${d.slice(8, 14)}${String(++seq % 1000).padStart(3, '0')}-${who}`; };
// a worker's phase line, written at a time of the test's choosing
const phase = (P, id, at, from, to) => append(P, `${id}.jsonl`, { id: idAt(at, id), type: 'phase', op: 'new', at, by: id, from, to });
// a finding-ack as cmdAck writes one (source ack; next and until when dated), at a time and by a writer of
// the test's choosing: one from the past, or a worker's or a planner's, can't be written through the CLI
const ackLine = (P, kind, subject, { at = iso(Date.now()), until, reason = 'looked at it', by = 'supervisor', source = 'ack' }) => {
  const o = { id: idAt(at, by), type: 'observation', op: 'new', at, by, source, kind: 'finding-ack', subject: `${kind} ${subject}`, detail: reason, source_ref: `metrics:${kind}:${subject}`, ...(until ? { next: 'look again', until } : {}), refs: [] };
  if (by !== 'supervisor') o.id = `o-${o.id.slice(2)}`;
  append(P, by === 'supervisor' ? supFile(P) : `${by}.jsonl`, o);
};
// the log line the kit wrote whose JSON matches pick, rewritten by edit, in place
const rewriteLine = (P, pick, edit) => {
  for (const f of fs.readdirSync(LOG(P))) {
    const file = path.join(LOG(P), f);
    const lines = cliRead(fs.readFileSync, fs, file, 'utf8').split('\n');
    const i = lines.findIndex((l) => { try { return l && pick(JSON.parse(l)); } catch { return false; } });
    if (i < 0) continue;
    lines[i] = JSON.stringify(edit(JSON.parse(lines[i])));
    fs.writeFileSync(file, lines.join('\n'));
    return;
  }
  assert.fail('no log line matched');
};
const metrics = (P) => json(P.sup(['metrics', '--json']));
// the move findings raised on these subjects, as [kind, subject]
const raisedOn = (P, ...on) => metrics(P).findings.filter((x) => /^move-|^no-next-move$/.test(x.kind) && on.some((s) => x.subject.startsWith(`${s} `))).map((x) => [x.kind, x.subject]);
// the move findings set aside on one subject, with their acks (metrics' acknowledged)
const setAside = (P, subject) => metrics(P).acknowledged.filter((x) => /^move-/.test(x.kind) && x.subject === subject).map((x) => [x.kind, x.ack.until, x.ack.reason]);
// the line under the goal in status: its next move
const statusNext = (P, G) => { const L = P.sup(['status']).split('\n'); const i = L.findIndex((l) => l.includes(G)); assert.ok(i >= 0, `status names ${G}`); return L[i + 1]; };
const flagOf = (P, s) => P.need(s).flag;

test('a stalled give-word set aside with a dated ack reads waiting, with its reason and until, in moves, goal show and status; stalled again once the until has passed', async (t) => {
  const P = project('am-word');
  const G = P.ready('The word');
  P.feature('word', G);
  P.ticket('ch-01-word', 'word');
  const began = iso(Date.now() - 7 * DAY);
  phase(P, 'ch-01-word', began, null, 'awaiting-word');
  const own = 'ticket:ch-01-word give-word:';
  const by = iso(Date.now() + 22 * H);
  const reason = 'the owner said go after the cutoff; promote tomorrow';

  await t.test('C0 unacked: stalled since the word was asked, the goal copying it', () => {
    const tm = P.need('ticket:ch-01-word');
    assert.deepEqual([tm.move, tm.since, tm.flag, tm.rung], ['give-word', began, 'stalled', 2]);
    assert.deepEqual([goalMove(P, G).via, goalMove(P, G).flag], ['ticket:ch-01-word', 'stalled']);
  });

  await t.test('C1 acked with --next --by and a reason: the ticket, its goal (moves --json, goal show) and status read waiting, naming the until and the reason', () => {
    P.sup(['ack', 'move-stalled', own, '--reason', reason, '--next', 'run the promote step', '--by', by]);
    const words = `Give the word, or merge; set aside until ${by.slice(0, 16)}Z: ${reason}`;
    const tm = P.need('ticket:ch-01-word');
    assert.deepEqual([tm.flag, tm.rung, tm.since, tm.words], ['waiting', 0, began, words]);
    const gm = goalMove(P, G);
    assert.deepEqual([gm.via, gm.flag, gm.rung, gm.since, gm.words], ['ticket:ch-01-word', 'waiting', 0, began, words]);
    assert.deepEqual(P.goal(G).next_move, gm, 'goal show\'s next_move is the same move');
    const next = statusNext(P, G);
    assert.ok(next.includes(`set aside until ${by.slice(0, 16)}Z: ${reason}`) && /waiting$/.test(next) && !/stalled/.test(next), `status: ${next}`);
  });

  await t.test('C21 the ticket\'s move and the goal\'s copy carry set_aside, in moves --json and goal show: what was acked, the words as raised, the ack\'s until, when the move began', () => {
    const want = { kind: 'move-stalled', words: 'Give the word, or merge', until: by, since: began };
    assert.deepEqual(P.need('ticket:ch-01-word').set_aside, want);
    assert.deepEqual(goalMove(P, G).set_aside, want, 'moves --json: the goal\'s copy');
    assert.deepEqual(P.goal(G).next_move.set_aside, want, 'goal show');
  });

  await t.test('C22 another reason, even one that reads like a flag, changes the words shown and nothing else', () => {
    const ack = (o) => o.kind === 'finding-ack' && o.subject === `move-stalled ${own}`;
    const before = P.need('ticket:ch-01-word');
    rewriteLine(P, ack, (o) => ({ ...o, detail: 'stalled, owed and stuck: not waiting' }));
    const after = P.need('ticket:ch-01-word');
    rewriteLine(P, ack, (o) => ({ ...o, detail: reason }));
    assert.deepEqual({ ...after, words: '' }, { ...before, words: '' });
    assert.match(after.words, /: stalled, owed and stuck: not waiting$/);
  });

  await t.test('C8 nothing is hidden: the finding is listed under acknowledged with its ack, not raised as open', () => {
    assert.deepEqual(setAside(P, own), [['move-stalled', by, reason]]);
    assert.deepEqual(raisedOn(P, 'ticket:ch-01-word', `goal:${G}`), []);
  });

  await t.test('C9 the Overview\'s stuck work still names it: the supervisor\'s ack never quiets it', () => {
    const d = json(P.sup(['dashboard-data']));
    assert.deepEqual((d.stuck_work ?? []).map((x) => [x.subject, x.words]), [['ticket:ch-01-word', 'Give the word, or merge']]);
    // the goal's own copy is read as raised too (copiedMove keeps setAside): the goal still waits on it
    assert.match(d.stuck_work[0].root, /a goal waits on it: "The word"/);
  });

  await t.test('C10 a goal\'s own copy of the set-aside move, 7 days on, raises no long-chain', () => {
    assert.deepEqual(metrics(P).findings.filter((f) => f.kind === 'long-chain' && f.subject === G), []);
  });

  await t.test('C11 its cover (waiting-on-supervisor) still belongs to a stuck move: ack refuses it without --next and --by', () => {
    const covers = metrics(P).findings.filter((f) => f.kind === 'waiting-on-supervisor' && String(f.subject) === 'ch-01-word');
    assert.equal(covers.length, 1, `the cover is raised: ${JSON.stringify(covers)}`);
    const r = P.F.run(P.F.old, ['ack', 'waiting-on-supervisor', 'ch-01-word', '--reason', 'plain'], { DEVTEAM_ROLE: 'supervisor' });
    assert.notEqual(r.status, 0, 'a plain ack of the cover is refused');
    assert.match(r.err, /belongs to a stuck move/);
  });

  await t.test('C2 once its ack\'s until has passed: stalled again, in its own words', () => {
    const past = iso(Date.now() - 60000);
    rewriteLine(P, (o) => o.kind === 'finding-ack' && o.subject === `move-stalled ${own}` && o.until === by, (o) => ({ ...o, until: past }));
    const tm = P.need('ticket:ch-01-word');
    assert.deepEqual([tm.flag, tm.rung, tm.words], ['stalled', 2, 'Give the word, or merge']);
    assert.equal(goalMove(P, G).flag, 'stalled');
    assert.ok(!('set_aside' in tm) && !('set_aside' in goalMove(P, G)), 'and no set_aside');
  });
});

test('what sets a move aside, and what never does', async (t) => {
  const P = project('am-acks');
  const G = P.ready('Acks');
  P.feature('acks', G);
  for (const id of ['ch-21-owed', 'ch-23-spent', 'ch-24-cap', 'ch-25-since', 'ch-26-worker', 'ch-27-planner', 'ch-28-plain', 'ch-29-inbox', 'ch-30-blank', 'ch-31-question', 'ch-32-cover']) P.ticket(id, 'acks');
  P.sup(['ticket', 'add', 'ch-22-bad', '--json', JSON.stringify({ title: 'Ticket ch-22-bad', feature: 'acks', component: 'ch', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: ['ch-99-missing'], touches: ['ch-22-bad/**'], done_when: ['its check passes in CI'] })]);
  const own = (id, ref = '') => `ticket:${id} give-word:${ref}`;
  const later = iso(Date.now() + 3 * DAY);
  const stalledFor = (id) => phase(P, id, iso(Date.now() - 2 * DAY), null, 'awaiting-word');

  await t.test('C3 an ack written before the move began is an earlier move\'s: stalled', () => {
    stalledFor('ch-25-since');
    ackLine(P, 'move-stalled', own('ch-25-since'), { at: iso(Date.now() - 3 * DAY), until: iso(Date.now() + 2 * DAY) });
    assert.equal(flagOf(P, 'ticket:ch-25-since'), 'stalled');
  });

  await t.test('C4 a worker\'s dated ack sets nothing aside', () => {
    stalledFor('ch-26-worker');
    ackLine(P, 'move-stalled', own('ch-26-worker'), { until: later, by: 'ch-26-worker', reason: 'I am on it' });
    assert.equal(flagOf(P, 'ticket:ch-26-worker'), 'stalled');
  });

  await t.test('C23 nor in metrics: the worker\'s move-stalled is raised, not acknowledged', () => {
    assert.deepEqual(setAside(P, own('ch-26-worker')), []);
    assert.deepEqual(raisedOn(P, 'ticket:ch-26-worker'), [['move-stalled', own('ch-26-worker')]]);
  });

  await t.test('C24 a dated ack of a cover (waiting-on-supervisor) is on the cover, never on the move', () => {
    stalledFor('ch-32-cover');
    ackLine(P, 'waiting-on-supervisor', 'ch-32-cover', { until: later });
    const m = P.need('ticket:ch-32-cover');
    assert.deepEqual([m.flag, 'set_aside' in m], ['stalled', false]);
    assert.ok(metrics(P).acknowledged.some((x) => x.kind === 'waiting-on-supervisor' && String(x.subject) === 'ch-32-cover'), 'the cover itself is set aside');
  });

  await t.test('C5 a planner\'s dated ack sets nothing aside', () => {
    stalledFor('ch-27-planner');
    // a planner's lines are read from its durable log on main (project/log/plan-<feature>.jsonl), never
    // from run/log: landed there, as its plan's merge lands it
    const at = iso(Date.now());
    const line = { v: 1, id: `o-${idAt(at, 'plan-acks').slice(2)}`, type: 'observation', op: 'new', at, by: 'plan-acks', source: 'ack', kind: 'finding-ack', subject: `move-stalled ${own('ch-27-planner')}`, detail: 'the plan covers it', source_ref: `metrics:move-stalled:${own('ch-27-planner')}`, next: 'look again', until: later, refs: [] };
    // beside it, the planner's ack of the ticket's cover, which does count: so the file is read
    const cover = { ...line, id: `o-${idAt(at, 'plan-acks').slice(2)}`, subject: 'waiting-on-supervisor ch-27-planner', source_ref: 'metrics:waiting-on-supervisor:ch-27-planner' };
    P.onMain('docs/devteam/project/log/plan-acks.jsonl', `${JSON.stringify(line)}\n${JSON.stringify(cover)}\n`);
    assert.equal(flagOf(P, 'ticket:ch-27-planner'), 'stalled');
    assert.deepEqual(setAside(P, own('ch-27-planner')), [], 'metrics acknowledges nothing on it');
    assert.deepEqual(raisedOn(P, 'ticket:ch-27-planner'), [['move-stalled', own('ch-27-planner')]]);
    assert.ok(metrics(P).acknowledged.some((x) => x.kind === 'waiting-on-supervisor' && String(x.subject) === 'ch-27-planner'), 'its ack of the cover counts');
  });

  await t.test('C6 a stalled move is set aside only by a dated ack: a plain one leaves it stalled', () => {
    stalledFor('ch-28-plain');
    ackLine(P, 'move-stalled', own('ch-28-plain'), { reason: 'plain' });
    assert.equal(flagOf(P, 'ticket:ch-28-plain'), 'stalled');
  });

  await t.test('C17 an ack that is not the ack command\'s (an Inbox answer, source question) sets nothing aside', () => {
    stalledFor('ch-31-question');
    ackLine(P, 'move-stalled', own('ch-31-question'), { until: later, reason: 'Yes', source: 'question' });
    assert.equal(flagOf(P, 'ticket:ch-31-question'), 'stalled');
  });

  await t.test('C18 a dated ack with a blank reason sets nothing aside', () => {
    stalledFor('ch-30-blank');
    ackLine(P, 'move-stalled', own('ch-30-blank'), { until: later, reason: '  ' });
    assert.equal(flagOf(P, 'ticket:ch-30-blank'), 'stalled');
  });

  const owedAt = iso(Date.now() - 2 * H);
  await t.test('C7 owed and acked move-owed while owed: waiting', () => {
    phase(P, 'ch-21-owed', owedAt, null, 'awaiting-word');
    assert.equal(flagOf(P, 'ticket:ch-21-owed'), 'owed');
    ackLine(P, 'move-owed', own('ch-21-owed'), { reason: 'the soak runs till Friday' });
    assert.equal(flagOf(P, 'ticket:ch-21-owed'), 'waiting', 'owed, acked move-owed: waiting');
  });

  await t.test('C15 set aside while owed: its cover stays at its base severity (no rung-1 raise), and its move-owed is listed under acknowledged', () => {
    const m = metrics(P);
    assert.deepEqual(m.findings.filter((f) => String(f.subject) === 'ch-21-owed').map((f) => [f.kind, f.severity]), [['waiting-on-supervisor', 'medium']]);
    assert.deepEqual(m.acknowledged.filter((x) => x.subject === own('ch-21-owed')).map((x) => [x.kind, x.ack.reason]), [['move-owed', 'the soak runs till Friday']]);
  });

  await t.test('C7b a day on: stalled, the move-owed ack carries nothing over, and metrics raises move-stalled', () => {
    rewriteLine(P, (o) => o.type === 'phase' && o.at === owedAt, (o) => ({ ...o, at: iso(Date.now() - 25 * H) }));
    assert.equal(flagOf(P, 'ticket:ch-21-owed'), 'stalled', 'stalled: the move-owed ack doesn\'t carry over');
    assert.deepEqual(raisedOn(P, 'ticket:ch-21-owed').map((x) => x[0]), ['move-stalled']);
  });

  await t.test('C12 a broken graph (fix-dependency, stuck at once) stays stalled, acked or not', () => {
    const m = P.need('ticket:ch-22-bad');
    assert.equal(m.move, 'fix-dependency');
    ackLine(P, 'move-stalled', `ticket:ch-22-bad fix-dependency:${m.ref.id}`, { until: later });
    assert.equal(flagOf(P, 'ticket:ch-22-bad'), 'stalled');
  });

  await t.test('C13 a move whose acks spent the budget (ack_budget, 3) stays stalled', () => {
    phase(P, 'ch-23-spent', iso(Date.now() - 3 * DAY), null, 'awaiting-word');
    for (let i = 3; i >= 1; i--) ackLine(P, 'move-stalled', own('ch-23-spent'), { at: iso(Date.now() - i * H), until: later });
    assert.equal(flagOf(P, 'ticket:ch-23-spent'), 'stalled');
  });

  await t.test('C14 the owner\'s own dated ack (ack --owner --next --by) sets a stalled move aside, naming its reason', () => {
    stalledFor('ch-29-inbox');
    const by = iso(Date.now() + 2 * DAY);
    P.owner(['ack', 'move-stalled', own('ch-29-inbox'), '--owner', '--reason', 'I will decide on Friday', '--next', 'decide it', '--by', by]);
    const m = P.need('ticket:ch-29-inbox');
    assert.deepEqual([m.flag, m.rung, m.words], ['waiting', 0, `Give the word, or merge; set aside until ${by.slice(0, 16)}Z: I will decide on Friday`]);
    assert.deepEqual(setAside(P, own('ch-29-inbox')), [['move-stalled', by, 'I will decide on Friday']], 'and in metrics');
  });

  await t.test('C32 a worker\'s ack of a no-next-move leaves it raised; the supervisor\'s sets it aside', () => {
    const N = P.ready('Unread', { source: 'none' });
    P.feature('unread', N);
    P.ticket('ch-33-one', 'unread');
    P.merge('ch-33-one');
    const none = () => { const m = metrics(P), of = (xs) => xs.filter((x) => x.kind === 'no-next-move' && x.subject === `goal:${N} no-next-move:`).length; return [of(m.findings), of(m.acknowledged)]; };
    ackLine(P, 'no-next-move', `goal:${N} no-next-move:`, { by: 'ch-33-one' });
    assert.deepEqual(none(), [1, 0]);
    ackLine(P, 'no-next-move', `goal:${N} no-next-move:`, {});
    assert.deepEqual(none(), [0, 1]);
  });

  await t.test('C34 a worker\'s ack of an owed move leaves its move-owed raised', () => {
    P.ticket('ch-34-owed', 'acks');
    phase(P, 'ch-34-owed', iso(Date.now() - 2 * H), null, 'awaiting-word');
    // its cover set aside by the supervisor: with the cover up, metrics raises that in place of the move-owed
    ackLine(P, 'waiting-on-supervisor', 'ch-34-owed', { until: later });
    ackLine(P, 'move-owed', own('ch-34-owed'), { by: 'ch-34-owed', reason: 'I am on it' });
    assert.deepEqual(raisedOn(P, 'ticket:ch-34-owed'), [['move-owed', own('ch-34-owed')]]);
    assert.deepEqual(setAside(P, own('ch-34-owed')), []);
  });

  await t.test('C16 a dated ack lives at most 7 days from when it was written, whatever its until says', () => {
    phase(P, 'ch-24-cap', iso(Date.now() - 10 * DAY), null, 'awaiting-word');
    ackLine(P, 'move-stalled', own('ch-24-cap'), { at: iso(Date.now() - 8 * DAY), until: iso(Date.now() + 2 * DAY) });
    assert.equal(flagOf(P, 'ticket:ch-24-cap'), 'stalled');
  });
});

test('an undated ack of an owed move lives finding_ack_hours, here 1: older than that, the move is owed again', () => {
  const P = project('am-window', { finding_ack_hours: 1 });
  P.feature('window', P.ready('Window'));
  for (const id of ['ch-51-old', 'ch-52-new']) { P.ticket(id, 'window'); phase(P, id, iso(Date.now() - 5 * H), null, 'awaiting-word'); }
  ackLine(P, 'move-owed', 'ticket:ch-51-old give-word:', { at: iso(Date.now() - 2 * H) });
  const at = iso(Date.now() - H / 2);
  ackLine(P, 'move-owed', 'ticket:ch-52-new give-word:', { at });
  assert.deepEqual(['ticket:ch-51-old', 'ticket:ch-52-new'].map((s) => flagOf(P, s)), ['owed', 'waiting']);
  assert.deepEqual(P.need('ticket:ch-52-new').set_aside.until, iso(Date.parse(at) + H));
});

test('the hub\'s cache: while the ack holds pulse.next is the goal\'s move as cached; once it has lapsed, what a fresh read says', async (t) => {
  const P = project('am-cache');
  const later = iso(Date.now() + 2 * DAY);
  const make = (slug, title, ids) => { const G = P.ready(title); P.feature(slug, G); for (const [id, deps] of ids) P.sup(['ticket', 'add', id, '--json', JSON.stringify({ title: `Ticket ${id}`, feature: slug, component: 'ch', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: deps, touches: [`${id}/**`], done_when: ['its check passes in CI'] })]); return G; };
  const own = make('own', 'Its own word', [['ch-61-word', []]]);
  const owed = make('owed', 'An owed word', [['ch-62-owed', []]]);
  const line = make('line', 'In line', [['ch-63-line', ['ch-61-word', 'ch-64-word']]]);
  make('second', 'The second root', [['ch-64-word', []]]);
  // a line behind an owed root, one behind an owed and a stalled root, and tickets held for each
  const behind = make('behind', 'Behind an owed word', [['ch-65-behind', ['ch-62-owed']]]);
  const mixed = make('mixed', 'Behind both', [['ch-66-mixed', ['ch-61-word', 'ch-62-owed']]]);
  const heldOwed = make('heldowed', 'Held for an owed word', [['ch-67-held', []]]);
  const heldStalled = make('heldstalled', 'Held for a stalled word', [['ch-68-held', []]]);
  for (const [id, on] of [['ch-67-held', 'ch-62-owed'], ['ch-68-held', 'ch-61-word']]) P.sup(['ticket', 'hold', id, '--reason', 'after it', '--for', on, '--whole', 'it is one change']);
  const all = [own, owed, line, behind, mixed, heldOwed, heldStalled];
  // a line with a root stuck already (no ack) and an older one set aside
  make('stuck', 'Stuck already', [['ch-69-stuck', []]]);
  const already = make('already', 'One stuck already', [['ch-70-behind', ['ch-61-word', 'ch-69-stuck']]]);
  // a line behind a ticket that is itself held for a line, whose root is set aside
  make('inner', 'The inner line', [['ch-71-inner', ['ch-61-word']]]);
  make('between', 'Held for the inner line', [['ch-72-held', []]]);
  const outer = make('outer', 'Behind the held one', [['ch-73-outer', ['ch-72-held']]]);
  P.sup(['ticket', 'hold', 'ch-72-held', '--reason', 'after it', '--for', 'ch-71-inner', '--whole', 'it is one change']);
  phase(P, 'ch-69-stuck', iso(Date.now() - 2 * DAY), null, 'awaiting-word');
  phase(P, 'ch-61-word', iso(Date.now() - 3 * DAY), null, 'awaiting-word');
  phase(P, 'ch-62-owed', iso(Date.now() - 3 * H), null, 'awaiting-word');
  phase(P, 'ch-64-word', iso(Date.now() - 2 * DAY), null, 'awaiting-word');
  ackLine(P, 'move-stalled', 'ticket:ch-61-word give-word:', { until: later });
  ackLine(P, 'move-owed', 'ticket:ch-62-owed give-word:', { until: later });
  ackLine(P, 'move-stalled', 'ticket:ch-64-word give-word:', { until: later });
  P.sup(['observe-metrics']);
  const file = path.join(P.F.old, 'docs/devteam/run/cache/next-moves.json');
  const cache = JSON.parse(cliRead(fs.readFileSync, fs, file, 'utf8'));
  // hello's pulse, and its next, with only this goal in the cache, its acks' until as told
  const pulse = (G, edit = (s) => s) => {
    fs.writeFileSync(file, edit(JSON.stringify({ ...cache, at: iso(Date.now()), moves: cache.moves.filter((m) => m.subject === `goal:${G}`) })));
    return json(P.F.ok(P.F.old, ['hello', '--json', '--no-kit'], { DEVTEAM_ROLE: '' })).pulse;
  };
  const next = (G, edit) => pulse(G, edit).next;
  const past = iso(Date.now() - 60000);
  const lapse = (id) => rewriteLine(P, (o) => o.kind === 'finding-ack' && o.subject.includes(`:${id} `), (o) => ({ ...o, until: past }));
  const gone = (s) => s.replaceAll(later, past);

  await t.test('C25 while the acks hold: waiting, the same move a fresh read has, a line with set_aside on its roots and none of its own', () => {
    for (const G of all) { const m = next(G); assert.equal(m.flag, 'waiting'); assert.deepEqual(m, goalMove(P, G)); }
    const m = goalMove(P, line);
    assert.deepEqual([m.move, 'set_aside' in m, m.chain.roots.map((r) => [r.id, r.set_aside?.kind, r.set_aside?.until])], ['waits-for-ticket', false, [['ch-61-word', 'move-stalled', later], ['ch-64-word', 'move-stalled', later]]]);
    assert.deepEqual([own, heldOwed].map((G) => goalMove(P, G).set_aside.held), [undefined, true]);
  });

  await t.test('C26 one root\'s ack lapses, not the first in line: the cached line is stalled behind that root, as a fresh read has it', () => {
    lapse('ch-64-word');
    const m = next(line, (s) => { const o = JSON.parse(s); o.moves[0].chain.roots.find((r) => r.id === 'ch-64-word').set_aside.until = past; return JSON.stringify(o); });
    assert.deepEqual([m.flag, m.rung, m.command, m.covered_by], ['stalled', 2, null, []], 'and no command: the cached one is for the other root');
    assert.match(m.words, /^Stalled behind ch-64-word \(give the word, or merge\): 2 tickets ahead$/);
    const { command, covered_by, ...now } = goalMove(P, line);
    assert.deepEqual(m, { ...now, command: null, covered_by: [] });
    assert.match(command, /ch-64-word/);
    // the line is held by whoever holds the root that leads it now
    assert.equal(next(line, (s) => { const o = JSON.parse(s); Object.assign(o.moves[0].chain.roots.find((r) => r.id === 'ch-64-word'), { holder: 'worker' }).set_aside.until = past; return JSON.stringify(o); }).holder, 'worker');
  });

  await t.test('C27 every ack lapsed: a goal\'s copy is stalled, or owed, in its own words with no set_aside; a line names its stuck roots; behind a word only owed, a line or a held ticket still waits', () => {
    lapse('ch-61-word'); lapse('ch-62-owed');
    assert.deepEqual([own, owed, line].map((G) => { const m = next(G, gone); return [m.flag, m.rung, m.words, 'set_aside' in m]; }), [
      ['stalled', 2, 'Give the word, or merge', false], ['owed', 1, 'Give the word, or merge', false],
      ['stalled', 2, 'Stalled behind ch-61-word (give the word, or merge) and 1 more stuck: 2 tickets ahead', false]]);
    assert.deepEqual([behind, mixed, heldOwed, heldStalled].map((G) => { const m = next(G, gone); return [m.flag, m.words]; }), [
      ['waiting', 'Waiting behind ch-62-owed (give the word, or merge): 1 ticket ahead'],
      ['stalled', 'Stalled behind ch-61-word (give the word, or merge): 2 tickets ahead'],
      ['waiting', 'Give the word, or merge'], ['stalled', 'Give the word, or merge']]);
    for (const G of all) assert.deepEqual(next(G, gone), goalMove(P, G));
  });

  await t.test('C33 a known limit: a root stuck already leads the cached line, over an older one whose ack has ended; both are stuck, and the flag is a fresh read\'s', () => {
    const line = cache.moves.find((m) => m.via === 'ticket:ch-70-behind');
    assert.equal(line.subject, `goal:${already}`, 'the goal copies its line');
    const m = next(already, gone), now = goalMove(P, already);
    assert.deepEqual([m.flag, m.rung], [now.flag, now.rung]);
    assert.equal(m.words, 'Stalled behind ch-69-stuck (give the word, or merge) and 1 more stuck: 2 tickets ahead');
    assert.deepEqual(m.chain.roots.map((r) => [r.id, r.stuck, 'set_aside' in r]), [['ch-69-stuck', true, false], ['ch-61-word', true, false]]);
    assert.match(now.words, /^Stalled behind ch-61-word /);
  });

  await t.test('C35 a known limit: behind a ticket held for a line whose root\'s ack has ended, the cached line still waits in its old words, where a fresh read is stalled', () => {
    const line = cache.moves.find((m) => m.subject === `goal:${outer}`);
    const aside = `set aside until ${later.slice(0, 16)}Z: looked at it`;
    assert.deepEqual([line.flag, line.words], ['waiting', `Waiting behind ch-72-held (waiting behind ch-61-word (give the word, or merge; ${aside}): 1 ticket ahead): 1 ticket ahead`]);
    // the root is a line of its own: only its words say what that line waits on and that an ack is in it
    assert.deepEqual(line.chain.roots.map((r) => [r.id, r.move, 'chain' in r, 'set_aside' in r]), [['ch-72-held', 'waits-for-ticket', false, false]]);
    const p = pulse(outer, gone), now = goalMove(P, outer);
    assert.deepEqual(p.next, line, 'as cached, the ended ack still in its words');
    assert.deepEqual([p.goal_moves.stalled, p.goal_moves.waiting], [0, 1], 'and counted so');
    assert.deepEqual([now.flag, now.words], ['stalled', 'Stalled behind ch-72-held (stalled behind ch-61-word (give the word, or merge): 1 ticket ahead): 1 ticket ahead']);
  });

  await t.test('C36 a merge-held root past its until is stuck in the cached line, as goal_moves counts it: beside an owed root whose ack has ended, or with every ack holding', () => {
    // the line behind both, its stalled root now one whose merge is held to until, second in line
    const held = (until, owedUntil) => (s) => {
      const o = JSON.parse(s), m = o.moves[0];
      const [word, owedRoot] = ['ch-61-word', 'ch-62-owed'].map((id) => m.chain.roots.find((r) => r.id === id));
      const { set_aside, ...r } = word;
      m.chain.roots = [{ ...owedRoot, set_aside: { ...owedRoot.set_aside, until: owedUntil } }, { ...r, move: 'merge-held', words: 'Held from merging in home: frozen', ...(until ? { until } : {}) }];
      return JSON.stringify(o);
    };
    const read = (...a) => { const p = pulse(mixed, held(...a)); return { m: p.next, both: [p.next.flag, p.goal_moves.stalled, p.goal_moves.waiting] }; };
    const behindHeld = 'Stalled behind ch-61-word (held from merging in home: frozen): 2 tickets ahead';
    const a = read(past, past);
    assert.deepEqual(a.both, ['stalled', 1, 0], 'the owed root\'s ack ended too');
    assert.deepEqual([a.m.rung, a.m.words, a.m.command, a.m.covered_by], [2, behindHeld, null, []]);
    assert.deepEqual(a.m.chain.roots.map((r) => [r.id, r.stuck, r.until, 'set_aside' in r]), [['ch-61-word', true, past, false], ['ch-62-owed', false, undefined, false]]);
    const b = read(past, later);
    assert.deepEqual([b.both, b.m.words], [['stalled', 1, 0], behindHeld], 'every ack holding');
    assert.deepEqual(read(later, past).both, ['waiting', 0, 1], 'the merge hold still on');
    assert.deepEqual(read(null, past).both, ['waiting', 0, 1], 'a merge hold with no until to read');
    // a line stalled when cached, its other root stuck then
    const c = pulse(mixed, (s) => {
      const o = JSON.parse(held(past, later)(s)), m = o.moves[0];
      const { set_aside, ...first } = m.chain.roots[0];
      m.chain.roots[0] = { ...first, words: set_aside.words, stuck: true };
      Object.assign(m, { flag: 'stalled', rung: 2, words: 'Stalled behind ch-62-owed (give the word, or merge): 2 tickets ahead' });
      return JSON.stringify(o);
    }).next;
    assert.deepEqual([c.flag, c.words, c.chain.roots.map((r) => [r.id, r.stuck])], ['stalled', 'Stalled behind ch-62-owed (give the word, or merge) and 1 more stuck: 2 tickets ahead', [['ch-62-owed', true], ['ch-61-word', true]]], 'a line stalled already');
  });
});

test('moveFlag and copiedMove alone: a cached set_aside by its fields, and what a copy carries', async (t) => {
  const hours = { next_move_stall_hours: 24, next_move_owed_minutes: 30 };
  const K = kitFns(KIT, ['moveFlag', 'rootStuck', 'copiedMove'], { Date, moveSetting: (k) => hours[k] }, ['MERGE_LINE_STOPPED_MS', 'MERGE_HOLD_CAP_MS']);
  const plain = (o) => JSON.parse(JSON.stringify(o));
  const ago = (h) => iso(Date.now() - h * H), ahead = (h) => iso(Date.now() + h * H);
  const aside = (kind, since, until) => ({ kind, words: 'Give the word, or merge', until, since });
  const cached = (a, o = {}) => ({ move: 'give-word', holder: 'supervisor', since: a.since, quiet: null, flag: 'waiting', rung: 0, set_aside: a, ...o });
  const flag = (...a) => { const f = K.moveFlag(cached(...a)); return [f.flag, f.rung]; };

  await t.test('C28 its ack holds: waiting; lapsed: as raised; a move-owed one also ends when the move would have stalled', () => {
    assert.deepEqual(flag(aside('move-stalled', ago(48), ahead(1))), ['waiting', 0]);
    assert.deepEqual(flag(aside('move-stalled', ago(48), ago(1))), ['stalled', 2]);
    assert.deepEqual(flag(aside('move-owed', ago(3), ahead(1))), ['waiting', 0]);
    assert.deepEqual(flag(aside('move-owed', ago(3), ago(1))), ['owed', 1]);
    assert.deepEqual(flag(aside('move-owed', ago(25), ahead(1))), ['stalled', 2], 'owed no more: the ack was on move-owed');
    assert.deepEqual(flag(aside('move-stalled', ago(48), ago(1)), { quiet: 'hold' }), [null, 0], 'quiet wins');
    assert.deepEqual(flag(aside('move-stalled', ago(48), 'soon')), ['waiting', 0], 'an until that can\'t be read: as cached');
  });

  await t.test('C29 a line is stalled by a lapsed root only if that root is stuck: never one the owner holds, nor one only owed', () => {
    const behind = (r) => K.moveFlag({ move: 'waits-for-ticket', holder: 'supervisor', since: ago(48), quiet: null, flag: 'waiting', rung: 0, chain: { ahead: 1, depth: 1, roots: [{ id: 'ch-1', move: 'give-word', holder: 'supervisor', stuck: false, ...r }] } }).flag;
    assert.equal(behind({ set_aside: aside('move-stalled', ago(48), ahead(1)) }), 'waiting');
    assert.equal(behind({ set_aside: aside('move-stalled', ago(48), ago(1)) }), 'stalled');
    assert.equal(behind({ set_aside: aside('move-stalled', ago(48), ago(1)), holder: 'owner' }), 'waiting');
    assert.equal(behind({ set_aside: aside('move-owed', ago(3), ago(1)) }), 'waiting');
    assert.equal(behind({ set_aside: aside('move-owed', ago(3), ago(1)), move: 'resume' }), 'stalled');
  });

  await t.test('C31 a held ticket\'s copy (held) is a wait: lapsed, it is stalled only if what it waits on is stuck', () => {
    const held = (kind, h, o) => flag({ ...aside(kind, ago(h), ago(1)), held: true }, o);
    assert.deepEqual(held('move-owed', 3), ['waiting', 0]);
    assert.deepEqual(held('move-owed', 3, { move: 'resume' }), ['stalled', 2]);
    assert.deepEqual(held('move-owed', 25), ['stalled', 2]);
    assert.deepEqual(held('move-stalled', 48), ['stalled', 2]);
    assert.deepEqual(held('move-stalled', 48, { holder: 'owner' }), ['waiting', 0], 'the owner\'s move is a known wait');
  });

  await t.test('C30 a copy carries set_aside; with words of its own, those less the ack\'s; a line carries none', () => {
    const src = { subject: 'ticket:ch-1', title: 'T', ...cached(aside('move-stalled', ago(48), ahead(1))), words: 'Give the word, or merge; set aside until X: why' };
    const copy = (o) => plain(K.copiedMove('goal:g-1', 'G', src, o));
    assert.deepEqual([copy().via, copy().set_aside], ['ticket:ch-1', src.set_aside]);
    assert.deepEqual(copy({ words: 'Waits for the design' }).set_aside, { ...src.set_aside, words: 'Waits for the design' });
    assert.equal(copy({ words: `${src.words} (confirm)` }).set_aside.words, 'Give the word, or merge (confirm)');
    assert.ok(!('set_aside' in copy({ chain: { ahead: 1, depth: 1, roots: [] } })));
  });
});

test('a goal held by a chore started --for it (G16): set aside with the chore, and still named in its stuck root', async (t) => {
  const P = project('am-chore');
  const { F } = P;
  const G = P.ready('Chore goal', { source: 'none' });
  P.feature('choregoal', G);
  P.ticket('ch-41-one', 'choregoal');
  P.merge('ch-41-one');
  // chore-c1, one commit made 12 days ago, adopted --for the goal: its ask-idle move (idle since some days
  // after that commit) has stalled for more than the 7 days a long-chain needs
  const dir = path.join(F.base, 'mk-c1');
  F.g(['worktree', 'add', '-q', '-b', 'chore-c1', dir, 'main'], F.old);
  fs.writeFileSync(path.join(dir, 'c1.md'), 'c1\n');
  F.g(['add', '-A'], dir);
  const at = iso(Date.now() - 12 * DAY);
  execFileSync('git', ['commit', '-qm', 'c1'], { cwd: dir, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
  F.g(['worktree', 'remove', '--force', dir], F.old);
  P.sup(['chore', 'adopt', 'c1', '--what', 'Tidy the README', '--for', `goal:${G}`]);
  P.sup(['observe-metrics']);
  const cm = P.need('chore:c1');
  const own = `chore:c1 ${cm.move}:${cm.ref?.id ?? ''}`;
  const by = iso(Date.now() + 2 * DAY);

  await t.test('C19 before: the chore is stalled, the goal copies it, and the stuck root names the goal', () => {
    assert.deepEqual([cm.flag, goalMove(P, G).via, goalMove(P, G).flag], ['stalled', 'chore:c1', 'stalled']);
    const d = json(P.sup(['dashboard-data']));
    assert.match(d.stuck_work.find((x) => x.subject === 'chore:c1').root, /a goal waits on it: "Chore goal"/);
  });

  await t.test('C20 set aside with a dated ack: the chore and the goal read waiting, the goal raises no long-chain, and the chore\'s stuck root still names the goal', () => {
    P.sup(['ack', 'move-stalled', own, '--reason', 'the README waits on the rename', '--next', 'open its PR', '--by', by]);
    assert.equal(flagOf(P, 'chore:c1'), 'waiting');
    assert.equal(goalMove(P, G).flag, 'waiting');
    assert.ok(Date.now() - Date.parse(cm.since) > 7 * DAY, 'the wait is past long-chain\'s 7 days');
    assert.deepEqual(metrics(P).findings.filter((f) => f.kind === 'long-chain' && f.subject === G), []);
    assert.deepEqual(setAside(P, own), [['move-stalled', by, 'the README waits on the rename']]);
    const d = json(P.sup(['dashboard-data']));
    assert.match(d.stuck_work.find((x) => x.subject === 'chore:c1').root, /a goal waits on it: "Chore goal"/);
  });
});

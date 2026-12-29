// kit-2282: a thread's own agent (session-<thread id>) reads the whole thread, so its reply answers the
// owner's earlier turns there too, whoever they were routed to, once the owner has written to that agent.
// Before, a turn routed to the supervisor stayed owed however long the agent and the owner talked after it,
// and thread-waiting named the thread for good. Any other reply answers what it did before.
// The lines are written by hand, as the kit writes them; no tmux.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { line, threadsFixture } from './lib/kit.mjs';

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const WORKER = 'kit-101-x';
const F = threadsFixture('thread-agent-answers');
after(() => F.done());

// each case's turns: who wrote it, and for the owner's who it was routed to
const TO = { supervisor: { routed_to: 'supervisor' }, responder: { routed_to: 'responder', delivered: 'typed' } };
const NOTICE = { no_ask: 'a notice' };
const CASES = {
  'the agent replied': [['owner', 'supervisor'], ['owner', 'agent'], ['agent']],
  'the agent replied, on a turn the responder had': [['owner', 'responder'], ['owner', 'agent'], ['agent']],
  'the agent replied, on a turn a ticket\'s worker had': [['owner', WORKER], ['owner', 'agent'], ['agent']],
  'nobody replied': [['owner', 'supervisor'], ['owner', 'agent']],
  'only the kit\'s notice came': [['owner', 'supervisor'], ['owner', 'agent'], ['supervisor', NOTICE]],
  'the agent spoke again, not written to since': [['owner', 'agent'], ['agent'], ['owner', 'supervisor'], ['agent']],
  'the agent spoke after the owner wrote to a ticket\'s worker': [['owner', 'supervisor'], ['owner', WORKER], [WORKER], ['agent']],
  'the agent spoke before the owner wrote to it': [['owner', 'supervisor'], ['agent'], ['owner', 'agent']],
  'the agent\'s first reply came after a later turn to the supervisor': [['owner', 'agent'], ['owner', 'supervisor'], ['agent']],
  'the owner wrote to the supervisor after the reply': [['owner', 'agent'], ['agent'], ['owner', 'supervisor']],
  'a ticket\'s worker replied': [['owner', 'supervisor'], ['owner', WORKER], [WORKER]],
  'the owner wrote to the agent, and a ticket\'s worker spoke': [['owner', 'supervisor'], ['owner', 'agent'], [WORKER]],
  'the owner wrote to the agent, and the responder spoke': [['owner', 'supervisor'], ['owner', 'agent'], ['responder']],
};
const ANSWERED = Object.keys(CASES).slice(0, 3);
const OWED = Object.keys(CASES).slice(3);
// writes every case through hand(by, body, at offset, file), its turns step apart; its thread's id by name
function threads(step, hand) {
  return Object.fromEntries(Object.entries(CASES).map(([name, turns], n) => {
    const T = hand('owner', { type: 'thread', title: name }, n * 1000);
    const agent = `session-${T}`;
    const who = (x) => (x === 'agent' ? agent : x);
    turns.forEach(([by, x], i) => {
      const route = by === 'owner' ? TO[x] ?? { routed_to: 'session', routed_session: who(x) } : x ?? {};
      hand(who(by), { type: 'turn', thread: T, text: `turn ${i + 1}`, ...route }, n * 1000 + (i + 1) * step, ['owner', 'supervisor'].includes(by) ? null : `${who(by)}.jsonl`);
    });
    return [name, T];
  }));
}

test('the tick and the waiting list', async (t) => {
  // three hours back, past thread-waiting's 10 minutes and the hour after which an uncovered move is a finding
  const T = threads(MIN, (by, o, offset, file) => F.hand(by, o, 3 * HOUR - offset, file));
  const findings = JSON.parse(F.sup(['metrics', '--json'])).findings;
  // session-overdue is on the session, and names the thread in its words
  const on = (id) => findings.filter((f) => [id, `thread:${id}`].includes(f.subject) || (f.kind === 'session-overdue' && f.detail.includes(id))).map((f) => f.kind);
  const listed = F.sup(['thread', 'list', '--waiting']);
  for (const name of ANSWERED) await t.test(`nothing is raised: ${name}`, () => {
    assert.deepEqual(on(T[name]), []);
    assert.ok(!listed.includes(T[name]), `not listed as waiting:\n${listed}`);
  });
  for (const name of OWED) await t.test(`thread-waiting is raised: ${name}`, () => {
    assert.ok(on(T[name]).includes('thread-waiting'), `the thread's findings: ${on(T[name]).join(', ') || 'none'}`);
    assert.ok(listed.includes(`${T[name]} [open, waiting on the supervisor]`), `listed as the supervisor's:\n${listed}`);
  });
  await t.test('the supervisor\'s plain reply is refused once the agent has replied, and taken while nobody has', () => {
    const reply = (name) => ['thread', 'reply', T[name], 'I have it too'];
    assert.match(F.fails(reply('the agent replied'), { DEVTEAM_ROLE: 'supervisor' }), /is waiting on you \(no owner turn owed.*--refs/s);
    F.sup(reply('nobody replied'));
  });
});

test('the signals: a thread\'s key is answered, and its turn met, by the same rule', async (t) => {
  // a log of its own, dated before the fixture's kit landed the rule, so nothing in it is set aside
  // (kit-1845); a day between turns, as a key counts one of the owner's turns a day
  const T0 = Date.parse('2026-03-02T12:00:00.000Z');
  const run = path.join(F.old, '.runs', 'signals');
  const env = { DEVTEAM_RUN: run };
  fs.mkdirSync(path.join(run, 'log'), { recursive: true });
  const T = threads(DAY, (by, o, offset, file) => {
    const at = new Date(T0 + offset).toISOString();
    const id = `${o.type === 'thread' ? 't' : 'u'}-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-${by}`;
    fs.appendFileSync(path.join(run, 'log', file ?? `${by}-2026-03.jsonl`), line({ op: 'new', ...(by === 'owner' ? { channel: 'cli' } : {}), ...o, id, at, by }));
    return id;
  });
  const at = new Date(T0 + 5 * DAY).toISOString();
  const state = new Map(JSON.parse(F.sup(['signals', '--json', '--all', '--at', at], env)).signals.map((k) => [k.key, k.latch.answer.owed]));
  const asks = JSON.parse(F.sup(['signals', '--replay', '--days', '7', '--json'], env)).asks;
  // the first turn routed away from the agent: the one its reply does or doesn't answer
  const met = (name) => { const n = CASES[name].findIndex(([by, x]) => by === 'owner' && x !== 'agent'); return asks.filter((a) => a.key === `thread:${T[name]}`)[CASES[name].slice(0, n).filter(([by]) => by === 'owner').length].met?.how ?? null; };
  for (const name of ANSWERED) await t.test(`answered: ${name}`, () => { assert.equal(state.get(`thread:${T[name]}`), false, 'the key is owed no answer'); assert.equal(met(name), 'reply', 'the turn is met'); });
  for (const name of OWED) await t.test(`owed: ${name}`, () => { assert.equal(state.get(`thread:${T[name]}`), true, 'the key is owed an answer'); assert.equal(met(name), null, 'the turn is not met'); });
});

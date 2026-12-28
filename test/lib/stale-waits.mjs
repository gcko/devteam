// What test/stale-waits.test.mjs and test/stale-waits.since.test.mjs share (kit-1703): a repo whose main moves on
// named days, with the goals, features and tickets beside it, and how they read `waits`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { line } from './kit.mjs';
import { movingRepo } from './moving-repo.mjs';

export const letters = 'abcdefgh'.split('');
const done = [];
export const finish = () => { for (const M of done) M.done(); }; // for a file's after()

// a moving repo with two goals of a feature each (f-one is priority 1, f-two 2), and what the tests ask of it
export function project(name, o) {
  const M = movingRepo(name, o);
  done.push(M);
  const goalId = (n) => `g-20261201-00000000${n}-supervisor`;
  const goal = (k, priority) => {
    M.put(0, { type: 'goal', op: 'new', id: `g-20261201-00000000${priority}-supervisor`, title: `Goal ${k}`, priority, outcome: 'it ships', horizon: '2027-12-31' });
    M.put(0, { type: 'feature', op: 'new', id: `f-${k}`, title: `Feature ${k}`, goals: [`g-20261201-00000000${priority}-supervisor`], stories: [] });
  };
  goal('one', 1);
  goal('two', 2);
  goal('late', 5);
  goal('mid', 3);
  M.put(0, { type: 'feature', op: 'new', id: 'f-both', title: 'Feature both', goals: [goalId(2), goalId(3)], stories: [] });
  const ticket = (day, id, feature, touches, more = {}) => M.ticket(day, id, touches, { feature: `f-${feature}`, ...more });
  const set = (day, id, body) => M.put(day, { op: 'set', id, ...body });
  // a worker's phase lines and the owner's go in files of their own; a planner's ticket is in its plan, on main
  const own = (file, body) => fs.appendFileSync(path.join(M.F.old, 'docs/devteam/run/log', file), line(body));
  const planned = (day, id, feature, touches, more) => M.commit(day, { [`docs/devteam/project/log/plan-f-${feature}.jsonl`]: line({ type: 'ticket', op: 'new', id, at: M.iso(day), by: `plan-f-${feature}`, title: id, feature: `f-${feature}`, component: 'web', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: [], touches, done_when: ['it is done'], ...more }) });
  const owner = (day, body) => { const at = M.iso(day); own(`owner-${at.slice(0, 7)}.jsonl`, { op: 'set', at, by: 'owner', channel: 'cli', ...body }); return at; };
  const phases = (day, id, ...tos) => tos.forEach((to, i) => {
    const at = new Date(Date.parse(M.iso(day)) + i * 1000).toISOString();
    own(`${id}.jsonl`, { type: 'phase', op: 'new', id: `h-${at.replace(/\D/g, '').slice(0, 8)}-${at.replace(/\D/g, '').slice(8, 17)}-${id}`, at, by: id, from: i ? tos[i - 1] : null, to });
  });
  const kit = async (args, o) => { const r = await M.run(args, { DEVTEAM_ROLE: 'supervisor' }, o).done; assert.equal(r.code, 0, `${args.join(' ')}: ${r.stderr}`); return r.stdout; };
  const waits = async (o) => { M.push(); return new Map(JSON.parse(await kit(['waits', '--json'], o)).tickets.map((t) => [t.id, t])); };
  return { M, ticket, planned, owner, set, phases, kit, waits, goalId };
}
// how many times a read of the waits compared entries with a main: each lists that main's tree once
export const compared = (s) => s.calls().filter((l) => /(^| )ls-tree -r -z -l --full-tree /.test(l)).length;
// the waits once every search is done: one read compares with at most 16 earlier commits
export async function settled(Y) {
  const s = Y.M.shim();
  for (let i = 0; i < 6; i++) { const W = await Y.waits({ env: s.env }); if (!compared(s)) return W; }
  assert.fail('still searching after six reads');
}
export const short = (t) => t.waits.map((w) => `${w.class} ${w.kind} ${w.ref}`);
export const one = (R, id, ref) => { const ws = R.get(id).waits.filter((w) => w.ref === ref); assert.equal(ws.length, 1, `${id} has one wait on ${ref}: ${JSON.stringify(R.get(id).waits)}`); return ws[0]; };
export const sec = (iso) => new Date(Math.floor(Date.parse(iso) / 1000) * 1000).toISOString();
// where the landings found are kept
export const sinceFile = (M) => path.join(M.F.old, 'docs/devteam/run/cache/claim-fit/home-since.json');

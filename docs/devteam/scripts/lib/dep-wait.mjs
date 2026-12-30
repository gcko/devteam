/* imports start */
import { agentExited } from './panes.mjs';
import { brokenDeps } from './holds.mjs';
import { finalsHold } from './reviews.mjs';
import { idleOnApiError } from './panes.mjs';
import { landedSha } from './graph.mjs';
import { linesOfWriter } from './graph.mjs';
import { memo } from './graph.mjs';
import { openAsks } from './next-moves.mjs';
import { openCycles } from './holds.mjs';
import { tickets } from './graph.mjs';
import { windowGone } from './next-moves.mjs';
import { workerState } from './graph.mjs';
/* imports end */
// A ticket whose only wait is its unmerged dependencies (depends_on): a valid chain wait, never the
// supervisor's and never stalled (owner, 2026-12-03: stalled means stuck or broken only). status reads
// WAITING ON <ids> TO MERGE for it, the merge line leaves it out (it can't land before them, so it
// neither heads the line nor runs its stall clock), and its next move is its chain's (T9).

// A ticket's dependencies not yet landed on main.
export const unmergedDeps = (t) => (t?.depends_on ?? []).filter((d) => !landedSha(d));
// The open asks from or about each ticket, read once a run.
const asksOf = (id) => memo('dep-wait-asks', () => {
  const m = new Map();
  for (const x of openAsks()) for (const who of new Set([x.created_by, x.ticket])) if (who) (m.get(who) ?? m.set(who, []).get(who)).push(x);
  return m;
}).get(id) ?? [];
// Whether a ticket's open dependency chain is broken: it is in a cycle, or it or any unmerged
// dependency down its chain has a dependency closed unmerged or missing (planAheadStarts' rule, walked
// down the chain). Read once a run.
const chainBroken = (id) => memo('dep-wait-broken', () => {
  const ts = tickets(), cyc = openCycles(ts), seen = new Map();
  const walk = (x) => {
    if (seen.has(x)) return seen.get(x);
    seen.set(x, false);
    const t = ts.get(x);
    const bad = !!t && (cyc.has(x) || brokenDeps(t, ts).length > 0 || unmergedDeps(t).some((d) => ts.get(d) && walk(d)));
    seen.set(x, bad);
    return bad;
  };
  return { walk };
}).walk(id);
// A worker in final review is mid-work, so its phase, moves and staleness stand, when its window is gone,
// its agent exited, it sits idle on an API error (stale-worker's nudge is owed), or it wrote anything
// since its newest merge-request but a liveness ping (a phase line to the phase it was in). Silence is not: with its finals approved and its request sent, it idles on its
// dependencies as worker.md has it.
function midWork(id, since) {
  if (!workerState(id)) return false;
  if (windowGone(id) || agentExited(id) || idleOnApiError(id)) return true;
  return linesOfWriter(id).some((l) => l.at > since && !(l.type === 'phase' && l.from === l.to));
}
// The unmerged dependencies a ticket in phase waits on when that is its only wait, else []. Never with a
// dependency closed unmerged or missing, or in a cycle (their own moves say so), and never with an open
// ask but the kit's merge-request: a blocked note or question is free text the supervisor answers, even
// one naming a dependency. Blocked, or merging (merge refuses a ticket whose dependencies haven't
// merged, check-ticket): its only open asks, if any, merge-requests. Awaiting the word: an open
// merge-request sent while they were unmerged, or finals approving its head (the word owed is the
// merge). Final review: both, and its worker not mid-work. Any other phase: never (a working phase
// keeps its moves).
export function depWait(idOrTicket, phase) {
  if (!['blocked', 'merging', 'awaiting-word', 'final-review'].includes(phase)) return [];
  const ts = tickets();
  const t = typeof idOrTicket === 'string' ? ts.get(idOrTicket) : idOrTicket;
  const deps = unmergedDeps(t);
  if (!t || !deps.length || chainBroken(t.id)) return [];
  const asks = asksOf(t.id);
  if (asks.some((m) => m.kind !== 'merge-request')) return [];
  const early = asks.filter((m) => m.kind === 'merge-request').map((m) => m.created_at).sort();
  if (phase === 'blocked' || phase === 'merging') return deps;
  if (phase === 'awaiting-word') return early.length || finalsHold(t) ? deps : [];
  return early.length && finalsHold(t) && !midWork(t.id, early.at(-1)) ? deps : [];
}
// The open merge-requests of the tickets whose only wait is their dependencies: no unanswered-message
// finding (as one in the merge line raises none). One depWait a ticket.
export function depWaitAskIds(msgs, phaseOf) {
  const ids = new Set(), seen = new Map();
  for (const m of msgs) {
    if (m.kind !== 'merge-request' || !m.created_by || !tickets().has(m.created_by)) continue;
    if (!seen.has(m.created_by)) seen.set(m.created_by, depWait(m.created_by, phaseOf(m.created_by)).length > 0);
    if (seen.get(m.created_by)) ids.add(m.id);
  }
  return ids;
}

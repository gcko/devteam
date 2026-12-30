/* imports start */
import { SETTINGS_DEFAULTS } from './settings-defaults.mjs';
import { agentExited } from './panes.mjs';
import { brokenDeps } from './holds.mjs';
import { finalsHold } from './reviews.mjs';
import { landedSha } from './graph.mjs';
import { linesOfWriter } from './graph.mjs';
import { loadSettings } from './settings.mjs';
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
// The ids in an open dependency cycle, read once a run.
const inCycle = (id) => memo('dep-wait-cycles', () => openCycles(tickets())).has(id);
// A worker in final review is mid-work, so its phase, moves and staleness stand, when its window is gone
// or its agent exited, it is silent past stale_after_minutes, or it wrote anything since its merge-request
// but a liveness ping (a phase line to the phase it was in).
function midWork(id, since) {
  const w = workerState(id);
  if (!w) return false;
  const stale = loadSettings().stale_after_minutes ?? SETTINGS_DEFAULTS.stale_after_minutes;
  if (windowGone(id) || agentExited(id) || w.minutes_silent > stale) return true;
  return linesOfWriter(id).some((l) => l.at > since && !(l.type === 'phase' && l.from === l.to));
}
// The unmerged dependencies a ticket in phase waits on when that is its only wait, else []. Never with a
// dependency closed unmerged or missing, or in a cycle (their own moves say so), and never with an open
// ask but the kit's merge-request: a blocked note or question is free text the supervisor answers, even
// one naming a dependency. Blocked: its only open asks, if any, merge-requests. Awaiting the word: an
// open merge-request sent while they were unmerged, or finals approving its head (the word owed is the
// merge). Final review: both, and its worker not mid-work. Merging, or any other phase: never (a
// working phase keeps its moves).
export function depWait(idOrTicket, phase) {
  if (!['blocked', 'awaiting-word', 'final-review'].includes(phase)) return [];
  const ts = tickets();
  const t = typeof idOrTicket === 'string' ? ts.get(idOrTicket) : idOrTicket;
  const deps = unmergedDeps(t);
  if (!t || !deps.length || brokenDeps(t, ts).length || inCycle(t.id)) return [];
  const asks = asksOf(t.id);
  if (asks.some((m) => m.kind !== 'merge-request')) return [];
  const early = asks.filter((m) => m.kind === 'merge-request').map((m) => m.created_at).sort();
  if (phase === 'blocked') return deps;
  if (phase === 'awaiting-word') return early.length || finalsHold(t) ? deps : [];
  return early.length && finalsHold(t) && !midWork(t.id, early[0]) ? deps : [];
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

/* imports start */
import { finalsHold } from './reviews.mjs';
import { landedSha } from './graph.mjs';
import { openAsks } from './next-moves.mjs';
import { tickets } from './graph.mjs';
/* imports end */
// A ticket whose only wait is its unmerged dependencies (depends_on): a valid chain wait, never the
// supervisor's and never stalled (owner, 2026-12-03: stalled means stuck or broken only). status reads
// WAITING ON <ids> TO MERGE for it, the merge line leaves it out (it can't land before them, so it
// neither heads the line nor runs its stall clock), and its next move is its chain's (T9).

// A ticket's dependencies not yet landed on main.
export const unmergedDeps = (t) => (t?.depends_on ?? []).filter((d) => !landedSha(d));
// An open ask that only says it waits on its dependencies: a merge-request sent before they merged, or
// a blocked note that names one of them. Any other open ask (a question, a review-request, a blocked
// note about something else) is the supervisor's to answer, dependencies or not.
export const depWaitAsk = (m, deps) => m.kind === 'merge-request' || (m.kind === 'blocked' && deps.some((d) => String(m.text ?? '').includes(d)));
// The unmerged dependencies a ticket in phase waits on when that is its only wait, else []. Blocked or
// merging: every open ask from or about it is a depWaitAsk. Awaiting the word or in final review: the
// same, and the word owed is the merge (its merge-request stands, or its finals approve its head), so
// a plan-ahead approval or a stage word stays the supervisor's.
export function depWait(idOrTicket, phase) {
  const t = typeof idOrTicket === 'string' ? tickets().get(idOrTicket) : idOrTicket;
  const deps = unmergedDeps(t);
  if (!t || !deps.length || !['blocked', 'merging', 'awaiting-word', 'final-review'].includes(phase)) return [];
  const asks = openAsks().filter((m) => m.created_by === t.id || m.ticket === t.id);
  if (!asks.every((m) => depWaitAsk(m, deps))) return [];
  if (['blocked', 'merging'].includes(phase)) return deps;
  return asks.some((m) => m.kind === 'merge-request') || finalsHold(t) ? deps : [];
}
// An open message that is such an ask from a ticket whose only wait is its dependencies: no
// unanswered-message finding (as one in the merge line raises none).
export const depWaitMessage = (m, phaseOf) => {
  const id = [m.created_by, m.ticket].find((x) => x && tickets().has(x));
  return !!id && depWaitAsk(m, unmergedDeps(tickets().get(id))) && depWait(id, phaseOf(id)).length > 0;
};

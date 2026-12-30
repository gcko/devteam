/* imports start */
import crypto from 'node:crypto';
import { DAY } from './base.mjs';
import { SET_ASIDE_REFS } from './questions.mjs';
import { UNATTENDED } from './move-findings.mjs';
import { appendLog } from './log-sync.mjs';
import { argv } from './state.mjs';
import { asList } from './state.mjs';
import { byTime } from './log-sync.mjs';
import { citing } from './questions.mjs';
import { collectMetrics } from './metrics-collect.mjs';
import { command } from './state.mjs';
import { countsAsWorker } from './graph.mjs';
import { die } from './base.mjs';
import { dropLogCache } from './log-sync.mjs';
import { fitRefs } from './questions.mjs';
import { flagNum } from './state.mjs';
import { flagStr } from './state.mjs';
import { flags } from './state.mjs';
import { heldByMap } from './questions.mjs';
import { idsAwaitingReply } from './holds.mjs';
import { isActive } from './graph.mjs';
import { isHeld } from './graph.mjs';
import { isObj } from './canvas-command.mjs';
import { isoOf } from './next-moves.mjs';
import { landedSha } from './graph.mjs';
import { lastLaunches } from './accounts.mjs';
import { logGet } from './log-sync.mjs';
import { logObjects } from './log-sync.mjs';
import { memo } from './graph.mjs';
import { moveSetting } from './next-moves.mjs';
import { notSchedulable } from './holds.mjs';
import { out } from './base.mjs';
import { overlapsActive } from './holds.mjs';
import { parseArgs } from './state.mjs';
import { plural } from './questions.mjs';
import { questionView } from './log-sync.mjs';
import { questions } from './log-sync.mjs';
import { readJson } from './base.mjs';
import { rest } from './state.mjs';
import { sameAnswer } from './questions.mjs';
import { shq } from './scores.mjs';
import { startsInFlight } from './hub/health-room.mjs';
import { supervisorOnly } from './log.mjs';
import { ticketMode } from './holds.mjs';
import { tickets } from './graph.mjs';
import { workerState } from './graph.mjs';
import { workersActive } from './holds.mjs';
import { writeJson } from './base.mjs';
import { writerClass } from './log.mjs';
/* imports end */
// How many times a finding has been set aside in its current run. A move finding's run is its move's,
// from since, and so is a cover's (a finding a move's covered_by names on its own subject, not *): from
// the latest since of the moves that cover it, as a newer move is a new run (DC3), so acks at one stage
// don't spend the next's budget and a cover set aside for days can't restart its count. Any other's
// starts at the first sign of it (its metrics observation, an ack) after a gap longer than a live
// finding goes unseen (a day between observations, an ack's window, a day more for a slow tick), so one
// that went away and came back starts again. Every finding-ack of its subject counts,
// whoever wrote it: the supervisor's, the owner's (after one, only the owner sets it aside again) and a
// worker's or planner's own (observe --kind finding-ack), so a session can't renew one for the supervisor.
export function ackCount(x, moves, ackWindow, now) {
  const { acksOf, seenOf } = ackIndex();
  const acks = acksOf.get(`${x.kind} ${x.subject}`) ?? [];
  if (!acks.length) return 0;
  const move = ['no-next-move', 'move-owed', 'move-stalled'].includes(x.kind) ? moves.find((m) => `${m.subject} ${m.move}:${m.ref?.id ?? ''}` === x.subject) : null;
  const covers = move ? [] : moves.filter((m) => (m.covered_by ?? []).some((c) => c.subject !== '*' && c.kind === x.kind && String(c.subject) === String(x.subject))).map((m) => Date.parse(m.since)).filter((t) => !Number.isNaN(t));
  let start = move ? Date.parse(move.since) : covers.length ? Math.max(...covers) : NaN;
  if (Number.isNaN(start)) {
    const key = `metrics:${x.kind}:${x.subject}${x.key ? `:${x.key}` : ''}`;
    const seen = [...acks, ...(seenOf.get(key) ?? [])].filter((t) => t <= now).sort((a, b) => b - a);
    const gap = Math.max(DAY, ackWindow) + DAY;
    start = now;
    for (const t of seen) { if (start - t > gap) break; start = t; }
  }
  return acks.filter((t) => t >= start).length;
}
// One pass over the observations per log read: the acks' times by subject, the metrics observations'
// by key (ackCount, moveAcked).
export const ackIndex = () => memo('ack-index', () => {
  const acksOf = new Map();
  const seenOf = new Map();
  const push = (m, k, t) => (m.get(k) ?? m.set(k, []).get(k)).push(t);
  for (const o of logObjects('observation')) {
    if (o.kind === 'finding-ack') push(acksOf, o.subject, Date.parse(o.created_at));
    else if (o.source_key && o.detector === 'metrics' && o.created_by === 'supervisor') push(seenOf, o.source_key, Date.parse(o.created_at));
  }
  return { acksOf, seenOf };
});
// A finding is spent once it has been set aside ack_budget times; one never set aside is never spent,
// so a budget of 0 makes every ack the owner's without raising findings nobody acked.
export const ackSpent = (n, budget) => n > 0 && n >= budget;
// What the supervisor does instead of a fourth ack: act on it, a hold where one covers the finding (a
// ticket's, by its move subject or its own id), or the owner's ack. A goal's or a question's finding,
// or one about the box or a link, has no hold that ends it.
export function pastBudget(x) {
  const id = /^ticket:(\S+) /.exec(x.subject)?.[1] ?? (tickets().has(x.subject) ? x.subject : null);
  const hold = id ? `, hold the ticket with a cause or a date (ticket hold ${id} --reason "<why>" --for <cause>… [--until <YYYY-MM-DD>])` : '';
  return `${x.kind} ${x.subject} has been set aside ${moveSetting('ack_budget')} time(s) already (ack_budget), so the supervisor doesn't set it aside again: act on it (${x.suggestion})${hold}, or ask the owner in the Inbox (ask --acks ${shq(`${x.kind} ${x.subject}`)} [--for-days 1-${OWNER_ACK_DAYS_MAX}] --question "…" --recommendation Yes|No): their own Yes sets it aside for those days (default ${OWNER_ACK_DAYS}) or until it changes, so it isn't asked again meanwhile; in their own terminal, they can (ack --owner)`;
}
// Off the unattended list now, so hello, the hub and box-status drop a finding just set aside
// without waiting for the next metrics run (which leaves an acked finding out anyway).
export function dropUnattended(kind, subject) {
  try { const u = readJson(UNATTENDED()); if (isObj(u) && Array.isArray(u.items)) { const { reply_slow, ...rest } = u; writeJson(UNATTENDED(), { ...(kind === 'reply-slow' ? rest : u), items: u.items.filter((x) => !(isObj(x) && x.kind === kind && x.subject === subject)) }); } } catch {}
}
// The observations a finding's ack cites: the finding's own (observeFindings'), the newest few so the
// line stays under LINE_MAX; the finding's key, in source_ref, joins the rest.
export const findingObsRefs = (key) => logObjects('observation').filter((o) => o.source_key === key && o.detector === 'metrics' && o.created_by === 'supervisor').sort(byTime).slice(-SET_ASIDE_REFS).map((o) => o.id);

// The owner's ruling from the Inbox (ask --acks): a question names one live finding or several, the kit writes
// its choices (ackChoices) and tells the owner how long each sets it aside. The owner's own pick writes
// an owner finding-ack (source question, citing the question) that lasts as long as they picked, not
// finding_ack_hours, so a finding the owner keeps setting aside isn't asked about again every day.
// It counts only while the question's answer still stands as the owner's Yes or length (their pick, or an
// answer typed in their own terminal whose leading label is one; never chat or a thread, a default, words alone, a reading of them or an answer the question was rewritten after),
// within its days (Yes until it changes has no end date), and while the finding reads as it did when asked (rulingHolds: its detail, but
// for an age, and its severity no higher). The supervisor's own acks and the
// budget are untouched: the owner's line counts in ackCount as every finding-ack does.
// A choice label that offers to set something aside, as a whole: "Set aside", "Set it aside",
// "set-aside" (any case, spacing or hyphens, a closing . or !). A longer label ("Set aside the old
// design", "Set aside for now") is left alone: it says what it sets aside or when, and is the asker's.
export const isSetAsideLabel = (s) => /^set[\s-]+(?:it[\s-]+)?aside[.!]?$/i.test(String(s ?? '').trim());
export const OWNER_ACK_DAYS = 30;
// The findings an --acks question names: one, stored as an object (every question asked before --acks
// took several, and one asked with a single --acks now), or several, stored as a list.
export const acksList = (a) => (isObj(a) ? [a] : Array.isArray(a) ? a.filter(isObj) : []);
export const OWNER_ACK_DAYS_MAX = 90;
// The lengths an --acks question offers beside Yes (the days asked) and No (ackChoices): fixed words, so a pick is read by its label alone
export const ACK_LENGTHS = [{ label: 'Yes for 2 weeks', days: 14 }, { label: 'Yes for 30 days', days: 30 }, { label: 'Yes for 90 days', days: 90 }, { label: 'Yes until it changes', days: null }];
// (A change to these rules ends an --acks set-aside stored as a fingerprint early: FACTS_PRINT.)
// The facts: the detail as it reads, but for its clock: every number with a time unit ("5 min", "3 h",
// "5.3h", "2 d", "4 days", "1 day(s)", "12 minutes") is an age or a wait that ticks, and is masked. On
// the findings whose duration is a measurement (MEASURED_DURATION: a gate's or a test's median, a reply's
// latency, a probe's mean run, a save's longest hold or read) nothing is masked. A one-letter unit is lower case only, so "1.2M tokens"
// stays a count. Every other number (a count, a percentage, a severity, an id) is a fact. Where a
// finding's age is its risk, its own threshold shows as a rise in severity (a certificate at 3 days,
// fleet-idle at twice its limit), which ends the ruling (rulingHolds); a countdown asked at its last
// threshold already (COUNTDOWN, asked high) has none left, so its clock is a fact then.
// test/ack-budget.test.mjs probes every finding template the kit writes, clock against measurement.
export const MEASURED_DURATION = new Set(['slow-gate', 'slow-test', 'reply-slow', 'probe-costly', 'save-held-long', 'save-replay-slow']);
export const COUNTDOWN = new Set(['cert-expiring']);
// escaped-defects reads the same whatever its detail says: its subject, the all-time total, changes
// with each new defect, while the detail's window count and retro date change with time alone (a
// defect ageing out, a retro), which must not end the owner's Yes; a Yes given on the older detail
// ("defects found after merge") holds too.
export const ackFacts = (d, kind, severity) => { if (kind === 'escaped-defects') return 'defects found after merge'; const t = String(d ?? '').replace(/\s+/g, ' ').trim(); return MEASURED_DURATION.has(kind) || (COUNTDOWN.has(kind) && severity === 'high') ? t : t.replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|m|h|d|w|[Ss]ecs?|[Ss]econds?|[Mm]ins?|[Mm]inutes?|[Hh]rs?|[Hh]ours?|[Dd]ays?|[Ww]eeks?|[Mm]onths?)(?:\(s\))?(?![\w%])/g, '#t'); };
export const SEV_RANK = { low: 0, medium: 1, high: 2 };
// An --acks question naming more findings than one log line holds with each detail whole keeps, in each
// finding's detail, the fingerprint of its facts instead (ask, compact): what it says is still compared,
// by the fingerprint of what it says now. An older kit reads the fingerprint as a detail that never
// matches, so there the finding stays up: the safe side. Such a question offers set lengths only, never
// Yes until it changes (ackCanChange, ackChoices): an older kit's tick would end a no-end set-aside it
// can't compare at once, for good. The fingerprint freezes ackFacts' masking as it was when asked: a later
// change to those rules ends a fingerprinted set-aside early (it comes back up, never stays down); fp1
// names this hash of these facts, so a new form takes a new prefix.
export const FACTS_PRINT = /^fp1:[0-9a-f]{16}$/;
export const factsPrint = (facts) => `fp1:${crypto.createHash('sha256').update(String(facts)).digest('hex').slice(0, 16)}`;
// The facts the owner ruled on, from a finding as the question stores it: its detail's facts, or their fingerprint
export const askedFacts = (a) => (FACTS_PRINT.test(String(a.detail ?? '')) ? a.detail : ackFacts(a.detail, a.kind, a.severity));
// Whether facts ruled on (r: the facts, or their fingerprint) are the facts a finding reads now
export const sameFacts = (r, now) => r === now || (FACTS_PRINT.test(String(r ?? '')) && r === factsPrint(now));
// A finding as an --acks question stores it: compact, its facts' fingerprint in place of its detail,
// but for recurring-failing, whose ruling compares only its detail's start (chores), so it keeps it whole
export const askedAck = ({ spent, aside, now, ...a }, compact = false) => (compact && a.kind !== 'recurring-failing' ? { ...a, detail: factsPrint(ackFacts(a.detail, a.kind, a.severity)) } : a);
// A finding in brief, for an --acks question's compact words: its detail up to the first ": " or "; "
// (where the kit's details put their consequence), cut at a word to at most width characters
export const ACK_LABEL_WIDTHS = [80, 60, 40];
export const ackLabel = (a, width) => {
  const head = String(a.detail ?? '').replace(/\s+/g, ' ').trim().split(/: |; /)[0];
  return head.length <= width ? head : `${head.slice(0, width - 1).replace(/\s+\S*$/, '')}…`;
};
// A finding as the owner's ruling still covers it: what it says reads the same (ackFacts), and its
// severity (as raised, before the ack budget's raise: x.base) is no higher than when asked.
export const rulingHolds = (r, x) => {
  if (!r || !sameFacts(r.facts, ackFacts(x.detail, x.kind, r.severity))) return false;
  const now = x.base ?? x;
  if ((SEV_RANK[now.severity] ?? 2) > (SEV_RANK[r.severity] ?? 0)) return false;
  return !(typeof now.sev === 'number' && typeof r.sev === 'number' && now.sev > r.sev);
};
// The owner's answer to an --acks question, as a Yes: their own pick, or the leading label of an
// answer from their own terminal. Never chat or a thread (answer refuses those on an --acks question):
// there the supervisor types the answer, and the owner's Yes is the owner's alone, as recurring-edit's is.
// label: a length the question offered (ACK_LENGTHS) is read the same way, by ownerAckDays; asking again
// about a finding the owner's answer set aside (--new-because) ends that, unless the question is withdrawn.
export const ownerSaysYes = (v, label = 'Yes') => {
  if (v?.status !== 'answered' || v.rewritten || v.answered_by !== 'owner' || ['chat', 'thread'].includes(v.channel)) return false;
  const picked = v.in_words === false ? v.choice : v.in_words === null ? String(v.answer ?? '').split(' — ')[0] : null;
  return typeof picked === 'string' && sameAnswer(picked, label);
};
// Whether what a finding says can change, so a set-aside with no end can end: its kind states a measure
// that moves or a settled fact, and its words carry no clock ("silent for #t", as ackFacts masks it) and
// no date ("down since 2026-12-01T…"). Any other kind, one added later too, may word a wait on someone,
// which reads the same for as long as it lasts: it takes the dated lengths.
// a finding stored as its facts' fingerprint (FACTS_PRINT) never takes the no-end length
export const ackCanChange = (a) => !FACTS_PRINT.test(String(a.detail ?? '')) && !/#t|\b\d{4}-\d{2}-\d{2}(?!\d)/.test(ackFacts(a.detail, a.kind, a.severity)) && [
  'approval-unchecked', 'cert-expiring', 'chat-quote-not-found', 'chore-outgrown', 'cost-hotspot', 'cost-per-point-rising', 'costly-ticket', 'done-elsewhere-gone',
  'escaped-defects', 'exterior-drift', 'exterior-stale', 'fast-tasks-unrouted', 'flaky-test', 'kit-memory', 'line-empty', 'link-behind-auth', 'load-failures',
  'low-cache-hit', 'merged-out-of-order', 'merged-without-merge', 'mis-rated', 'package-pin-skipped', 'package-source-differs', 'parallelism-low', 'phase-hotspot',
  'planner-rebind', 'planner-rebind-corrected', 'probe-costly', 'probe-drift', 'probe-merged', 'production-candidate', 'production-key-in-worktrees',
  'production-mark-stale', 'rating-inflated', 'reply-slow', 'review-churn', 'self-drift', 'slow-gate', 'slow-test', 'thread-answer-unbound', 'thread-turn-unbound',
  'tracked-runtime-file', 'unpriced-model', 'waiting-heavy',
].includes(a.kind);
// The days the owner's own pick on an --acks question sets finding a aside for: Yes, the days asked
// (clamped 1 to OWNER_ACK_DAYS_MAX); a length the question offered (ACK_LENGTHS), its days, Infinity for
// Yes until it changes; anything else (No, words, a default, a length it never offered), null.
export const ownerAckDays = (v, a) => {
  if (ownerSaysYes(v)) return Number.isInteger(a?.days) ? Math.min(Math.max(a.days, 1), OWNER_ACK_DAYS_MAX) : OWNER_ACK_DAYS;
  const l = ACK_LENGTHS.find((l) => (v.labels ?? []).includes(l.label) && ownerSaysYes(v, l.label));
  return l ? l.days ?? Infinity : null;
};
// An owner finding-ack from a question, while it holds: { until, facts, question }, else null.
export function ownerRuling(o, now = Date.now()) {
  if (o?.kind !== 'finding-ack' || o.source !== 'question' || writerClass(o.created_by) !== 'owner') return null;
  const q = logGet(Array.isArray(o.refs) ? o.refs[0] : null);
  if (q?.type !== 'question') return null;
  const v = questionView(q);
  // the finding of this ack among those the question names
  const a = acksList(v.acks).find((x) => `${x.kind} ${x.subject}` === o.subject);
  if (!a) return null;
  const days = ownerAckDays(v, a);
  if (days === null) return null;
  // Yes until it changes: no end date; it ends as rulingHolds says, by a later question, or by the tick's
  // set-aside-ended (observeFindings), so a finding that went away, or read otherwise, and comes back in
  // the same words is raised; never on a wait, whatever the question offered
  if (days === Infinity && (!ackCanChange(a) || logObjects('observation').some((x) => x.kind === 'set-aside-ended' && x.detector === 'metrics' && writerClass(x.created_by) === 'supervisor' && (x.refs ?? []).includes(o.id)))) return null;
  const until = days === Infinity ? null : Date.parse(o.created_at) + days * DAY;
  if ((until !== null && !(now < until)) || Date.parse(o.created_at) < Date.parse(v.answered_at)) return null;
  // only the owner's latest word counts: a later --acks question on the same finding, open, answered or
  // left to its default No (a No to a worse reading included), undoes this one; a later Yes writes its own
  // ack; a withdrawn one says nothing new, so this one stands again
  if (logObjects('question').some((x) => x.id !== q.id && acksList(x.acks).some((y) => y.kind === a.kind && y.subject === a.subject) && String(x.created_at) > String(q.created_at) && ['open', 'answered', 'defaulted'].includes(questionView(x).status))) return null;
  return { until: until === null ? null : new Date(until).toISOString(), facts: askedFacts(a), severity: a.severity, ...(typeof a.sev === 'number' ? { sev: a.sev } : {}), question: q.id };
}
// Each time flag k is given, its values (parseArgs keeps only the last): ['--acks', 'a', 'b', '--acks', 'c']
// reads [['a', 'b'], ['c']]. A bare --k is one empty list.
export const flagEach = (k) => {
  const dash = argv.indexOf('--');
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const each = [];
  for (let i = 0; i < own.length; i++) {
    if (own[i] !== `--${k}` && !own[i].startsWith(`--${k}=`)) continue;
    let j = i + 1;
    while (j < own.length && !own[j].startsWith('--')) j++;
    each.push(asList(parseArgs(own.slice(i, j)).flags[k]).map(String));
  }
  return each;
};
// ask --acks "<finding-kind> <subject>" [--acks "<finding-kind> <subject>"]… [--for-days n]: the
// findings the question names, checked: each is live now, named once, and no other open question asks
// about it. --acks once per finding, or one JSON array of them ('["kind subject","kind subject"]').
// A list of one entry each, in the order named (the question stores one alone as before: acksList).
// The most findings one --acks question names; fewer may fit its one log line (ask says how many)
export const ACKS_MAX = 40;
export function askAcks() {
  if (flags['for-days'] !== undefined && flags.acks === undefined) die('--for-days goes with --acks: how long the owner\'s Yes sets the finding aside');
  if (flags.acks === undefined) return undefined;
  // each --acks is one finding: its words, as flagStr joins them (a bare --acks names none)
  let named = flagEach('acks').map((v) => v.join(' '));
  if (!named.length) named = [flagStr('acks') ?? ''];
  if (named.length === 1 && named[0].trim().startsWith('[')) {
    let parsed;
    try { parsed = JSON.parse(named[0]); } catch { parsed = null; }
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every((x) => typeof x === 'string')) die(`--acks: "${named[0]}" looks like JSON but is not an array of findings; give --acks once per finding (--acks "<kind> <subject>" --acks "<kind> <subject>"), or one JSON array of them ('["<kind> <subject>","<kind> <subject>"]')`);
    named = parsed;
  }
  const days = flags['for-days'] === undefined ? OWNER_ACK_DAYS : flagNum('for-days');
  if (!Number.isInteger(days) || days < 1 || days > OWNER_ACK_DAYS_MAX) die(`--for-days is a whole number of days, 1 to ${OWNER_ACK_DAYS_MAX}`);
  const findings = named.map((n) => { const [kind, ...subj] = String(n).trim().split(/\s+/); return { kind, subject: subj.join(' ').trim() }; });
  if (findings.length > ACKS_MAX) die(`--acks: ${findings.length} findings; one question sets at most ${ACKS_MAX} aside: ask about ${ACKS_MAX}, then the rest in another`);
  if (findings.some((f) => !f.kind || !f.subject)) die('--acks "<finding-kind> <subject>": the finding as metrics prints it (one --acks per finding)');
  const twice = findings.find((f, i) => findings.findIndex((g) => g.kind === f.kind && g.subject === f.subject) !== i);
  if (twice) die(`--acks: ${twice.kind} ${twice.subject} is named twice; name each finding once`);
  // raised now, or set aside by the owner's answer (the way back: asking again ends it, unless withdrawn);
  // the supervisor's own ack is not the owner's, and is not asked about
  const m = collectMetrics(0);
  const live = [...m.findings, ...m.acknowledged.filter((x) => x.ack?.question)];
  const open = questions().filter((x) => x.status === 'open');
  return findings.map(({ kind, subject }) => {
    const x = live.find((y) => y.kind === kind && String(y.subject) === subject);
    if (!x) die(`--acks: no current finding ${kind} "${subject}" (devteam.mjs metrics lists them; one already set aside is under acknowledged in metrics --json)`);
    const asking = open.find((q) => acksList(q.acks).some((a) => a.kind === kind && a.subject === subject));
    if (asking) die(`--acks: ${asking.id} already asks the owner about ${kind} ${subject}; wait for its answer, or withdraw it first`);
    if (x.ack?.question && !flagStr('new-because')?.trim()) die(`--acks: ${kind} ${subject} is set aside by the owner's answer to ${x.ack.question}; asking again undoes that while it is asked: give --new-because "<what changed, or that the owner asked>"`);
    // set aside by the owner: the severity they ruled on (an acknowledged entry is a spread, without base)
    const ruled = x.ack?.question ? acksList(logGet(x.ack.question)?.acks).find((a) => a.kind === kind && a.subject === subject) : null;
    const base = ruled ?? x.base ?? x;
    return { kind, subject, detail: String(x.detail ?? ''), severity: base.severity, ...(typeof base.sev === 'number' ? { sev: base.sev } : {}), days, ...(x.ack_spent && base.severity !== x.severity ? { spent: true } : {}), ...(x.ack?.question ? { aside: true, ...(!x.ack_spent && base.severity !== x.severity ? { now: x.severity } : {}) } : {}) };
  });
}
// The choices of an --acks question (askAcks' findings): Yes for the days asked, each other length
// (ACK_LENGTHS), Yes until it changes only where what each finding says can change (ackCanChange), and No.
// compact (an --acks question too long for the log with every finding named twice): Yes names them by
// count alone, as it does wherever the names would pass a choice's ACK_CHOICE_DETAIL_MAX characters.
export const ACK_CHOICE_DETAIL_MAX = 600;
export function ackChoices(acks, { compact = false } = {}) {
  const days = acks[0].days ?? OWNER_ACK_DAYS;
  const one = acks.length === 1;
  const lengths = ACK_LENGTHS.filter((l) => (l.days === null ? !compact && acks.every(ackCanChange) : l.days !== days));
  const named = `Set all ${acks.length} reminders aside for ${plural(days, 'day')} (${acks.map((a) => `${a.kind}: ${a.subject}`).join('; ')}), each until what it says changes.`;
  return [
    one ? { label: 'Yes', detail: `Set the reminder aside for ${plural(days, 'day')}, or until what it says changes.` } : { label: 'Yes', detail: !compact && named.length <= ACK_CHOICE_DETAIL_MAX ? named : `Set all ${acks.length} reminders aside for ${plural(days, 'day')} (each is named in the question), each until what it says changes.` },
    ...lengths.map((l) => ({ label: l.label, detail: l.days === null
      ? (one ? 'Set it aside with no end date: it comes back only when what it says changes or it grows more severe. If it goes away and returns later, you hear of it again, unless it is back within two checks (usually about half an hour).' : 'Set them all aside with no end date, each until what it says changes or grows more severe. If one goes away and returns later, you hear of it again, unless it is back within two checks (usually about half an hour).')
      : `${one ? 'Set it aside' : 'Set them all aside'} for ${l.label.slice('Yes for '.length)}, ${one ? 'or' : 'each'} until what it says changes.` })),
    one ? { label: 'No', detail: 'Keep it up: the fleet acts on it.' } : { label: 'No', detail: 'Keep them all up: the fleet acts on each.' },
  ];
}
// The owner's answer to an --acks question: their Yes sets each finding it names aside (ownerRuling),
// one owner finding-ack apiece, if it is still live and reads as it did when asked; a No keeps them
// all up. What to tell them, or null when nothing was asked.
export function ackFromAnswer(id, by) {
  dropLogCache();
  const v = questionView(logGet(id));
  const list = acksList(v.acks);
  if (!list.length) return null;
  if (ownerAckDays(v, list[0]) === null) {
    const up = list.length === 1 ? `${list[0].kind} ${list[0].subject} stays up: only a Yes sets it aside` : `${list.map((a) => `${a.kind} ${a.subject}`).join(', ')} stay up: only a Yes sets them aside`;
    if (ownerSaysYes(v, 'No')) return up;
    // their words, a reading or a default: the lengths a new question offers, so the next answer is one pick
    const days = list[0].days ?? OWNER_ACK_DAYS;
    const picks = ackChoices(list).slice(0, -1).map((c) => (c.label === 'Yes' ? `Yes (${plural(days, 'day')})` : c.label));
    return `${up}; to set ${list.length === 1 ? 'it' : 'them'} aside for a while, ask again (ask --acks … --new-because "<their words>"), and the owner picks one there: ${picks.join(', ')}`;
  }
  const m = collectMetrics(0);
  return list.map((a) => {
    const what = `${a.kind} ${a.subject}`;
    const live = [...m.findings, ...m.acknowledged].find((x) => x.kind === a.kind && String(x.subject) === a.subject);
    if (!live) return `${what} is no longer a finding, so nothing was set aside`;
    if (!rulingHolds({ facts: askedFacts(a), severity: a.severity, ...(typeof a.sev === 'number' ? { sev: a.sev } : {}) }, live)) return `${what} changed since it was asked (now ${live.base?.severity ?? live.severity}: ${live.detail}), so nothing was set aside: it is asked about again as it is now`;
    // ownerRuling refuses it too: a question asked before its kind left ackCanChange's list still offers the pick
    if (ownerAckDays(v, a) === Infinity && !ackCanChange(a)) return `${what} stays up: what it says never changes while it waits, so it isn't set aside with no end date; ask again (ask --acks) and the owner picks a length in days`;
    const key = `metrics:${a.kind}:${a.subject}`;
    const fields = { type: 'observation', source: 'question', kind: 'finding-ack', subject: what, detail: `the owner's Yes to ${id}`, source_ref: key };
    // the question first, always: ownerRuling reads it there
    const line = appendLog({ ...fields, refs: [id, ...fitRefs({ ...fields, question: id }, findingObsRefs(key))] }, by);
    dropUnattended(a.kind, a.subject);
    const days = ownerAckDays(v, a);
    if (days === Infinity) return `${line.id}: ${what} set aside until what it says changes or it grows more severe (no end date)`;
    return `${line.id}: ${what} set aside for ${days} day(s), until ${new Date(Date.parse(line.at) + days * DAY).toISOString().slice(0, 10)}, or until what it says changes or it grows more severe`;
  }).join('; ');
}
// A wait for room (kit-2268): a ready ticket the supervisor doesn't start yet because the machine is loaded or
// its share of workers is full. ticket wait <id> --for capacity --reason "<why>" records it as an act, which the
// ticket's next launch (made or resumed) ends by itself: nothing clears it by hand. For CAPACITY_WAIT_HOURS it is
// a valid wait; past that the ticket is owed again, by one finding (capacity-wait). The act's class is a hold's,
// never worker-slots: auto-start reads those as the supervisor moving sessions, and would stand back.
export const CAPACITY_WAIT_HOURS = 24;
const WAIT_ACT = /^ticket (\S+) waits for room: (.+)$/;
// Each ticket's wait since its last launch: the newest reason, and since when, from its first record, so saying
// it again renews the reason and never the 24 h. Once per read of the log.
const capacityLines = () => memo('capacity-waits', () => {
  const waits = new Map();
  const launches = lastLaunches();
  for (const a of logObjects('act').filter((x) => x.class === 'replan-within-feature' && x.created_by === 'supervisor').sort(byTime)) {
    const m = WAIT_ACT.exec(String(a.what ?? ''));
    const at = m ? Date.parse(a.created_at) : NaN;
    if (!Number.isFinite(at) || launches.get(m[1])?.at >= at) continue;
    waits.set(m[1], { reason: m[2], since: waits.get(m[1])?.since ?? at });
  }
  return waits;
});
// What else keeps a ticket from starting, in words, or null: with one of these it doesn't wait for room.
function otherWait(t) {
  if (!isActive(t)) return 'is closed';
  if (landedSha(t.id)) return 'is merged';
  const phase = workerState(t.id)?.phase;
  if (['done', 'merging'].includes(phase)) return `is ${phase}: it waits for its merge, not on room`;
  if (isHeld(t)) return 'is held: its hold says why it waits';
  if (ticketMode(t) !== 'run') return 'is on a goal that is on hold';
  const open = (t.depends_on ?? []).filter((d) => !landedSha(d));
  if (open.length) return `waits on ${open.join(', ')}, not on room`;
  const stop = notSchedulable(t, { down: false });
  if (stop) return `can't start for another reason: ${stop}`;
  const beside = overlapsActive(t, memo('capacity-waits-active', () => workersActive().active), tickets());
  return beside.length ? `waits on ${beside.join(', ')}, whose touches overlap its own, not on room` : null;
}
// The wait in force on a ticket, or null: { reason, since (ISO), waited_hours, over }. Only room keeps it: a ticket
// with another cause (otherWait), or waiting on the owner or on your reply, waits on that.
export function capacityWait(id) {
  const w = capacityLines().get(id);
  const t = w && tickets().get(id);
  if (!t || otherWait(t)) return null;
  if (memo('capacity-waits-owner', heldByMap).has(id) || memo('capacity-waits-asked', idsAwaitingReply).has(id)) return null;
  const waited = (Date.now() - w.since) / 3600000;
  return { reason: w.reason, since: isoOf(w.since), waited_hours: Math.floor(waited), over: waited >= CAPACITY_WAIT_HOURS };
}
// In words, for status and ready
export const capacityWords = (w) => `${w.over ? `WAITED FOR ROOM OVER ${CAPACITY_WAIT_HOURS} H` : 'WAITS FOR ROOM'}: ${w.reason} (${w.waited_hours} h)`;
// Its next move: quiet in the queue for room, then the start, owed, which the finding covers
export function capacityMove(id, w, resume) {
  if (!w.over) return { move: 'waits-for-slot', words: `Waits for room for a worker slot: ${w.reason}`, holder: 'supervisor', quiet: 'queue', since: w.since };
  return { move: 'start-worker', words: `Start its worker: it has waited for room over ${CAPACITY_WAIT_HOURS} h (${w.reason})`, holder: 'supervisor', since: Date.parse(w.since) + CAPACITY_WAIT_HOURS * 3600000, command: `worker ${id}${resume ? ' --resume' : ''}`, covered_by: [{ kind: 'capacity-wait', subject: id }], owedNow: true };
}
export function capacityFindings(add) {
  for (const id of capacityLines().keys()) {
    const w = capacityWait(id);
    if (w?.over) add('high', 'capacity-wait', id, `has waited for room for ${w.waited_hours}h: ${w.reason}`, `start it (worker ${id}), or hold it naming what it waits on (ticket hold ${id} --for <cause>… --reason "<why>")`);
  }
}
// ticket wait <id> --for capacity --reason "<why>": the supervisor records one.
export function ticketWait(id) {
  supervisorOnly('ticket wait');
  const usage = 'usage: ticket wait <id> --for capacity --reason "<what there is no room for: the load, a full share of workers>"';
  if (!id) die(usage);
  const t = tickets().get(id);
  if (!t) die(`no ticket ${id}`);
  if (flagStr('for')?.trim() !== 'capacity') die(`ticket wait records a wait for room only (--for capacity); for anything else, ticket hold ${id} --for <cause>…; ${usage}`);
  const reason = flagStr('reason')?.trim();
  if (!reason || reason.length > 300 || /[\n\r]/.test(reason)) die(`--reason is one line of 1 to 300 characters; ${usage}`);
  const why = countsAsWorker(t) || startsInFlight().some((f) => f.id === id) ? 'has a worker' : otherWait(t);
  if (why) die(`${id} ${why}`);
  appendLog({ type: 'act', decision: citing(), class: 'replan-within-feature', what: `ticket ${id} waits for room: ${reason}`, refs: [id], reversible: true }, 'supervisor');
  out(`${id} waits for room: ${reason} (its start ends the wait; past ${CAPACITY_WAIT_HOURS} h it is a finding)`);
}

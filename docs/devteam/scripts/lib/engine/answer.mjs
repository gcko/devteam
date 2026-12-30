/* imports start */
import path from 'node:path';
import { GOAL_MET_CHECK_CHOICES } from '../goals.mjs';
import { GOAL_MET_CHOICES } from '../goals.mjs';
import { LINE_MAX } from '../log.mjs';
import { OWNER_ACTION_CHOICES } from '../log-sync.mjs';
import { OWNER_WORDS_MAX } from '../log-sync.mjs';
import { REPLY_FD } from '../state.mjs';
import { SCHEMA } from '../state.mjs';
import { acceptReviewResult } from '../review-pages.mjs';
import { acksList } from '../acks.mjs';
import { artifactLinksMoved } from '../log-sync.mjs';
import { asList } from '../state.mjs';
import { buildIndex } from './index.mjs';
import { checkLine } from '../log.mjs';
import { deliverNudges } from '../sessions.mjs';
import { die } from '../base.mjs';
import { engineRead } from './index.mjs';
import { flagNum } from '../state.mjs';
import { flagStr } from '../state.mjs';
import { flags } from '../state.mjs';
import { goalMetBasis } from '../goals.mjs';
import { goalMetPlan } from '../goals.mjs';
import { ladder } from '../links.mjs';
import { lineFits } from '../log-sync.mjs';
import { loadSettings } from '../settings.mjs';
import { logFileFor } from '../log.mjs';
import { logGet } from '../log-sync.mjs';
import { logLineFor } from '../log-sync.mjs';
import { mainSha } from '../log.mjs';
import { memo } from '../graph.mjs';
import { openStill } from '../answers.mjs';
import { ownerChannel } from '../log.mjs';
import { pickedLabel } from '../decide.mjs';
import { plural } from '../questions.mjs';
import { questionThreadLines } from '../answers.mjs';
import { questionView } from '../log-sync.mjs';
import { readJsonInput } from '../review-pages.mjs';
import { readLog } from '../log-sync.mjs';
import { recurringRegistry } from '../state.mjs';
import { redactClaimLinks } from '../log-sync.mjs';
import { rest } from '../state.mjs';
import { sameAnswer } from '../questions.mjs';
import { setLogCache } from '../log-sync.mjs';
import { threadQuestion } from '../threads.mjs';
import { turnAnswer } from '../answers.mjs';
import { wordsLines } from '../log-sync.mjs';
import { wordsTooLong } from '../log-sync.mjs';
/* imports end */
// The plain answer (log-engine@1 §8, and §7 for how it is read): what an owner's answer reads of the log, from the
// index where it can and by the full replay where it can't, and its checks, one copy for both.

// ---- the read ----
// A part of the log, standing in for the whole while one decision is made: the kit's own helpers (logGet, logLineFor,
// appendLog) read the process's log, so they get this one. It knows what it was asked for. Anything else is an error
// and never "not there": the decision is then made again on the whole log.
const NOT_READ = 'NOT_READ';
const notRead = (what) => { throw Object.assign(new Error(`the answer's read of the log left out ${what}`), { code: NOT_READ }); };
class PartObjects extends Map {
  constructor(asked, objects) { super(); this.asked = asked; for (const [k, o] of objects) super.set(k, o); }
  get(id) { return this.has(id) ? super.get(id) : undefined; }
  has(id) { return this.asked.has(id) || super.has(id) ? super.has(id) : notRead(id); }
  get size() { return notRead('the rest'); }
  keys() { return notRead('the rest'); }
  values() { return notRead('the rest'); }
  entries() { return notRead('the rest'); }
  forEach() { return notRead('the rest'); }
  [Symbol.iterator]() { return notRead('the rest'); }
}
export function partOfLog(asked, objects) {
  // One thing is answered here and not read: when a planner's question was let go by another answer (reboundOffAt goes
  // through every turn). It moves only the deadline of the question's default, which no check of an owner's answer reads.
  const part = { objects: new PartObjects(new Set(asked), objects), memo: new Map([['rebound-off', new Map()]]) };
  for (const k of ['lines', 'errors', 'ignored', 'unknown', 'byType', 'tails', 'span', 'holdLines']) Object.defineProperty(part, k, { get: () => notRead(k) });
  return part;
}
// What a decision reads: { objects, path, reason }, the objects of the whole log, or those it asked for
export const wholeLog = (reason = 'no-index-yet') => ({ objects: readLog().objects, path: 'full', reason });
// A decision on the whole log, as decideAndAppend asks for it: main and the settings are looked at again with it, and
// watch says which lines that land meanwhile make it decide again.
export const onWholeLog = (watch) => ({ outside: () => `${mainSha()}\n${JSON.stringify(loadSettings())}`, read: () => wholeLog('not-plain'), watch });
// The same for a thread command, which reads the log itself, and only the part it needs (threadLog). main: it rests on
// what main holds too.
export const onThreads = (watch, { main = false } = {}) => ({ outside: () => `${main ? mainSha() : ''}\n${JSON.stringify(loadSettings())}`, read: () => ({ state: null, path: 'full', reason: 'not-plain' }), watch });
// The questions the index doesn't serve (the design's "The plain answer, fast"): each is answered its own way
export const answerNotPlain = (q) => ['review', 'goal-approval'].includes(q.kind) || ['goal-met', 'recurring-edit'].includes(q.class) || !!(q.secrets ?? []).length || !!q.sensor || !!acksList(q.acks).length || (q.detail === true && threadQuestion(q).status === 'answered');
function partRead(qid, plain) {
  const on = `item:question:${qid}`;
  const read = (ids) => {
    const r = engineRead({ ids, subjects: [on] }, { build: false });
    if (r.path === 'full') return wholeLog(r.reason);
    const objects = new Map([...r.records, ...r.threads.get(on).map((t) => [t.id, t])]);
    return { ids, objects, path: 'index', reason: null };
  };
  let r = read([qid]);
  if (r.path === 'full') return r;
  const q = r.objects.get(qid);
  if (plain && q?.type === 'question') {
    if (answerNotPlain(q)) return wholeLog('not-plain');
    const settles = asList(q.settles).filter((s) => typeof s === 'string');
    if (settles.length && (r = read([qid, ...settles])).path === 'full') return r;
  }
  setLogCache(partOfLog(r.ids, r.objects));
  return r;
}
export const answerRead = (qid) => partRead(qid, true);
export const questionThreadsRead = (qid) => partRead(qid, false);
// decide, a decideAndAppend that reads by the function it is given, on what load reads; and once more on the whole log
// if that left out something the decision asked for, when nothing is saved yet. load null: the whole log, for what the
// owner said in chat or in a turn, and for any line of the supervisor's, whose first one here reads who wrote last.
export function decideOnRead(decide, load) {
  if (!load) return decide(() => wholeLog('not-plain'));
  try { return decide(load); } catch (e) {
    if (e?.cause?.code !== NOT_READ) throw e;
    return decide(() => wholeLog('error'));
  }
}
// ---- after the reply ----
// The command's reply is sent as soon as it returns (dispatch), so what is put off to here keeps nobody waiting: the
// rest of the telling, then the index, when this answer found none to read. Only the page's owner has gone on by then:
// at a terminal the command would hold the prompt while it built.
export function afterReply(rest, { reason }) {
  setImmediate(() => {
    rest();
    deliverNudges();
    if (REPLY_FD !== null && reason === 'no-index-yet') buildIndex();
  });
}

// ---- the checks ----
// The owner's answer, checked: everything from "is it still open" to the finished lines, on one read of the log, and
// again when a line it rests on lands before it is saved (decideAndAppend). So it writes nothing, and runs up to four
// times. The one copy of these checks, whichever way the log was read.
export function answerChecks({ id, by, fromChat, fromTurn, picks, inWords, pickFlag, restWords, files, reviewResult, decline }) {
  let again = null, metPlan = null, resultIn = null;
  return ({ objects }) => {
    // round 11 (U1): an answered detail question takes the owner's new answer, act or no act; but one that was open
    // when this answer was given (the first read), and was answered meanwhile, refuses it like any other
    { const q0 = logGet(id ?? ''); const v0 = q0?.type === 'question' ? questionView(q0) : null; const answered = !!v0?.detail && v0.status === 'answered'; again ??= answered; if (again && answered) return { again: v0 }; }
    const v = openStill(id, ['open', 'defaulted']);
    // a job change takes only the owner's own Yes: never words the supervisor records from chat, and
    // from a turn only when the owner's words there start with it (final-11b F1)
    // an --acks question takes only the owner's own answer: their pick on the card, or their own terminal
    // (ownerSaysYes). From chat or a thread the supervisor would type the Yes over the owner's words.
    if ((fromChat || fromTurn) && acksList(v.acks).length) die(`${id} asks the owner to set ${acksList(v.acks).map((a) => `${a.kind} ${a.subject}`).join(', ')} aside: only their own answer does, never one recorded from ${fromChat ? 'chat' : 'a thread'}; the owner answers it in the card (or answer ${id} --choice Yes|No in their own terminal)`);
    if (fromChat && v.class === 'recurring-edit') die(`${id} is a recurring-edit question: only the owner's own Yes approves a job change, never words recorded from chat; the owner answers it in the card, or says Yes in its thread (answer --from-turn)`);
    // and only a whole owner turn newer than the question: a clause (--said) may sit in a No, or in a
    // turn written before the question about something else (final-12b F1)
    if (fromTurn && v.class === 'recurring-edit' && flags.said !== undefined) die(`${id} is a recurring-edit question: only a whole owner turn newer than the question approves a job change, never a clause of one (--said); the owner says Yes in its thread, then answer ${id} "Yes" --from-turn <that turn>`);
    // An owner-action's card posts the label it offers as the choice (kit-1694): Done or Can't right now, in either
    // spelling, whether or not the question listed them (one asked without --choices lists none). It is the
    // label exactly as sent, never words: compared with OWNER_ACTION_CHOICES by equality. A secrets question's
    // card offers only Can't right now (posting is its Done), so only that is taken there.
    const oaChoice = picks && v.kind === 'owner-action' ? (() => {
      const c = OWNER_ACTION_CHOICES.find((x) => x.labels.includes(flagStr('choice')));
      return c && (!(v.secrets ?? []).length || c.outcome === 'defer') ? { label: flagStr('choice'), outcome: c.outcome } : null;
    })() : null;
    if (pickFlag) {
      const own = v.kind === 'review' ? 'a review' : v.kind === 'goal-approval' ? 'a goal approval' : (v.secrets ?? []).length && !oaChoice ? 'a secrets question' : null;
      if (own) die(`answer --${pickFlag}: ${id} is ${own}, answered its own way, not by a pick or words alone`);
    }
    const picked = oaChoice ? oaChoice.label : picks ? pickedLabel(v, flagStr('choice')) : undefined;
    // a goal-met answer marks the goal met or not, so it is a pick, never words to read
    const gmChecks = v.class === 'goal-met' && (v.labels ?? []).includes(GOAL_MET_CHECK_CHOICES[2].label);
    if (inWords && v.class === 'goal-met') die(`${id} is a goal-met question: pick Yes or No${gmChecks ? ', or A hand check failed' : ''} (answer ${id} ["<words>"] --choice ${gmChecks ? 'Yes|No|"A hand check failed"' : 'Yes|No'})`);
    if (fromTurn && v.kind === 'review') die(`${id} is a review: its answer is the owner's result, which a turn can't carry`);
    const turn = fromTurn ? turnAnswer('answer', v) : null;
    if (turn && v.class === 'recurring-edit' && !recurringRegistry.saysYes(turn.said)) die(`--from-turn ${turn.turn}: ${id} is a recurring-edit question, and the owner's words there don't start with Yes ("${String(turn.said).slice(0, 80)}"): only the owner's own Yes approves a job change; ask back in its thread`);
    // and never once the owner has written anything after it in its thread: their later words may take
    // it back ("Wait, no"), so the Yes is shown again and their next turn taken (final-14b F3). Any
    // later owner line counts, whatever it answers or binds (d-20261121-072341505-supervisor, final-16b
    // F1 to F4, final-17b F1): recurringRegistry.laterOwner. So each recurring-edit answer is recorded
    // before the next question is shown.
    if (turn && v.class === 'recurring-edit') {
      const u = logGet(turn.turn);
      const what = u ? recurringRegistry.laterOwner(u) : null;
      if (what) die(`--from-turn ${turn.turn}: ${id} is a recurring-edit question, and the owner wrote again after that turn (${what}): their later words may take the Yes back; show it again (thread reply <t-id> "…" --refs question:${id}) and take their next turn; record each recurring-edit answer before you show the next question`);
    }
    // and only the owner's very next turn after the supervisor's turn that shows it, so a Yes said to
    // another question, in a turn or in plain words, or after a No, binds nothing (final-13b F1, final-14b F1)
    { const why = turn && v.class === 'recurring-edit' ? recurringRegistry.turnBinds(logGet(turn.turn), id) : null; if (why) die(`--from-turn ${turn.turn}: ${id} is a recurring-edit question, and that turn isn't the owner's first right after your turn that shows it (${why}): only the owner's Yes right after the question approves a job change; show it again (thread reply <t-id> "…" --refs question:${id}) and take their next turn`); }
    // a credential question has two answers: the token posted, or don't use this sensor
    if (v.sensor && !/^don['’]?t use this sensor\s*$/i.test(restWords.join(' ').trim())) die(`${id} asks for a sensor's token: post it (dashboard, or devteam.mjs secret post ${id}), or answer "Don't use this sensor". Any other answer would close it with neither`);
    if (flagStr('seen') && flagStr('seen') !== v.hash) die(`${id} changed since you saw it; reload and read it again before you answer`);
    { const moved = artifactLinksMoved(v); if (moved) die(moved); }
    if (v.kind === 'goal-approval') die(`${id} approves a goal on its design: the owner answers it with goal decide ${v.goal} approve|refine|let-go [--notes "…"] (or on the dashboard)${fromChat ? `; from chat, goal decide ${v.goal} <verdict> --from-chat --said "<the owner's words>"` : fromTurn ? `; from a thread, goal decide ${v.goal} <verdict> --from-turn <u-id>` : ''}`);
    // A review is answered by the owner's own process with its result, or sent back with a reason;
    // never in free text, wherever it comes from (a result file carries the rows, and chat can't).
    if (v.kind === 'review' || reviewResult || decline) {
      if (v.kind !== 'review') die(`--review-result and --decline answer a review question; ${id} is ${v.kind}`);
      if (v.status !== 'open') die(`${id} is already ${v.status}`);
      if (reviewResult && decline) die('a review is answered with --review-result or sent back with --decline, not both');
      if (!reviewResult && !decline) die(`${id} is a review: answer it with its result (answer ${id} --review-result <file|->) or send it back (answer ${id} "<why>" --decline)`);
      if (reviewResult && restWords.length) die('answer --review-result takes no text: the result is the answer');
      if (decline && !restWords.join(' ').trim()) die(`answer ${id} "<why>" --decline: say why it goes back`);
    }
    // files alone (no words, no pick): the log needs words, so the answer names the count, as the
    // pane line does (droppedWords)
    const typed = restWords.join(' ').trim() || (files?.length && !picked ? `${plural(files.length, 'file')} dropped` : '');
    // a pick is written as the set spells it, with the owner's words after it
    const answer = picked ? (typed ? `${picked} — ${typed}` : picked) : typed;
    let autonomy;
    if (flags.autonomy !== undefined) {
      const def = ladder().classes[v.class];
      if (!def) die(`${id} has no ladder class, so it carries no autonomy direction`);
      const rung = flagNum('autonomy');
      if (![1, 2, 3].includes(rung)) die('--autonomy is 1 (ask), 2 (ask with a default) or 3 (act and report)');
      if (rung > def.ceiling) die(`${v.class} has a ceiling of rung ${def.ceiling} (constitution.md)`);
      autonomy = { class: v.class, rung, scope: flagStr('scope') ?? null };
    }
    const { keep, ...reviewFields } = reviewResult ? acceptReviewResult(v, resultIn ??= readJsonInput(reviewResult, 'the review result'), fromChat ? 'chat' : ownerChannel()) : decline ? { answer: `Sent back: ${answer}`, declined: true } : {};
    // a goal-met question is answered Yes or No, so a near-yes can't pass for a no
    if (v.class === 'goal-met' && v.met && !(gmChecks ? GOAL_MET_CHECK_CHOICES : GOAL_MET_CHOICES).some((c) => sameAnswer(answer, c.label))) die(`${id} is answered Yes or No${gmChecks ? ', or A hand check failed (it lists hand checks; a note may follow " — ")' : ' (a note may follow " — ")'}`);
    const setLine = { type: 'question', op: 'set', id, answer, ...(pickFlag ? { choice: picked ?? null } : {}), autonomy, standing_rule: flagStr('rule'), ...reviewFields, ...(fromChat ? { channel: 'chat', said: flagStr('said').trim() } : turn ? { channel: 'thread', said: turn.said, turn: turn.turn, said_at: turn.said_at, answer_seen: turn.answer_seen, rebind: turn.rebind } : {}), files };
    // the owner's words are kept whole however long (wordsLines): what can still be too long is what
    // sits beside them on the line, each named in the owner's terms
    if (Buffer.byteLength(answer) > OWNER_WORDS_MAX) die(wordsTooLong(Buffer.byteLength(answer)));
    const plan = wordsLines(setLine, by, 'answer');
    // from chat or a thread, the owner's words are on the line twice (the answer, and said verbatim), and only the
    // answer goes into parts: that is the honest reason, and where a long answer is kept whole
    const saidOn = typeof setLine.said === 'string' && setLine.said ? Buffer.byteLength(setLine.said) : 0;
    if (!plan && !files && saidOn > LINE_MAX / 2) die(`${id} could not be answered from ${fromChat ? 'chat' : 'a thread'}: the owner's words as said (${saidOn.toLocaleString('en-US')} bytes) go on the answer's line whole, and one line holds at most ${LINE_MAX.toLocaleString('en-US')} bytes; nothing was saved. Ask the owner to answer on the dashboard or in their own terminal, where an answer of any length is kept whole.`);
    if (!plan) die(files ? 'That has too many files, or files with names too long, to keep with one answer: attach fewer files (your words are kept whatever their length).' : flagStr('rule') ? 'The standing rule is too long to keep beside this answer: shorten the rule (your answer itself is kept whatever its length).' : `${id} could not be answered: the line beside your words is too long to keep (${picked ? 'the choice picked' : 'what else the answer carries'}); nothing was saved.`);
    // a goal-met yes reads a repo or prod check again first: a failed check writes only its
    // owner-action-failed observation (runMeasureCheck), and the question stays open. It is run once, in the first
    // round, which is never under the guard; a later round asks only that the goal is still as it was
    if (v.class === 'goal-met') {
      if (!metPlan) metPlan = goalMetPlan(v, answer);
      else if (metPlan.g) { const g = logGet(metPlan.g.id); if (g?.status !== 'ready' || goalMetBasis(g) !== v.met.basis) die(`${metPlan.g.id} changed while its check ran; nothing was answered: read ${v.id} again`); }
    }
    // A standing rule applies where the owner says (--rule-scope), else where the question says its
    // rule would apply (ask --rule-scope; the dashboard shows it next to the rule field), else the
    // whole project.
    const rule = flagStr('rule') ? { type: 'knowledge', kind: 'preference', statement: flagStr('rule'), scope: flagStr('rule-scope') ?? v.rule_scope ?? 'project', status: 'accepted', confidence: 1, evidence: [id], channel: fromChat ? 'chat' : turn ? 'thread' : undefined } : null;
    // one the log would refuse is said now, while nothing is saved, and never after the answer
    if (rule) {
      const errs = checkLine(JSON.parse(JSON.stringify(logLineFor(redactClaimLinks(rule), by, `${SCHEMA['x-id'].prefix.knowledge}-00000000-000000000-${by}`))), logFileFor(by, 'knowledge'));
      if (!lineFits(redactClaimLinks(rule), by)) errs.push('it is too long to keep: shorten it');
      if (errs.length) die(`${id} could not be answered with that standing rule (${errs.join('; ')}); nothing was saved`);
    }
    // the owner's own answer resolves the question's thread; the supervisor's record of the owner's
    // turn there proposes it; chat, a default and a review sent back leave it open (kit-720)
    const threads = turn ? questionThreadLines(id, null, 'supervisor', { objects, turn: { id: turn.turn, thread: logGet(turn.turn)?.thread, said: turn.said } }) : !fromChat && !decline ? questionThreadLines(id, setLine.answer, by, { objects }) : [];
    // The answer this question said would settle others: the supervisor withdraws each (its own act).
    // with a pick recorded, the pick decides it: words alone settle nothing
    const settles = pickFlag ? !!picked && sameAnswer(picked, v.settles_if) : sameAnswer(answer, v.settles_if);
    const settled = settles ? v.settles.filter((s) => { const x = logGet(s); return x?.type === 'question' && questionView(x).status === 'open'; }) : [];
    return { v, turn, plan, rule, threads, settled, keep, reviewFields, metPlan, asker: logGet(id)?.created_by };
  };
}

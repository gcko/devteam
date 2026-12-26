/* imports start */
import fs from 'node:fs';
import path from 'node:path';
import { COMMANDS } from './state.mjs';
import { GIT_READ_ONLY } from './help.mjs';
import { HELP } from './state.mjs';
import { HOOK_EVENTS } from './questions.mjs';
import { LINE_MAX } from './log.mjs';
import { OPERATOR_READS } from './help.mjs';
import { OPERATOR_SUBCOMMANDED } from './help.mjs';
import { appendLog } from './log-sync.mjs';
import { citeTargets } from './questions.mjs';
import { command } from './state.mjs';
import { decisionFor } from './questions.mjs';
import { deliverNudges } from './sessions.mjs';
import { die } from './base.mjs';
import { dieThrows } from './base.mjs';
import { fetchMain } from './log-sync.mjs';
import { fireEvent } from './questions.mjs';
import { fitObservation } from './questions.mjs';
import { flagStr } from './state.mjs';
import { flags } from './state.mjs';
import { hookDrainStart } from './questions.mjs';
import { hookDuplicate } from './questions.mjs';
import { hookRecord } from './questions.mjs';
import { isObj } from './canvas-command.mjs';
import { liveLogDir } from './log.mjs';
import { loadSettings } from './settings.mjs';
import { logFileFor } from './log.mjs';
import { logWriter } from './log.mjs';
import { nowIso } from './base.mjs';
import { out } from './base.mjs';
import { ownerWriter } from './log.mjs';
import { positional } from './state.mjs';
import { redactClaimLinks } from './log-sync.mjs';
import { replyNow } from './base.mjs';
import { repoOfTicket } from './repos.mjs';
import { repoOfTicketId } from './repos.mjs';
import { setDieThrows } from './base.mjs';
import { setGitReadCache } from './base.mjs';
import { setReviewMemo } from './reviews.mjs';
import { supervisorOnly } from './log.mjs';
import { tickets } from './graph.mjs';
import { warn } from './base.mjs';
import { writerClass } from './log.mjs';
/* imports end */
/* dispatch start */
export function dispatch() {
if (!command || command === 'help' || command === '--help') out(HELP);
else if (!COMMANDS[command]) die(`unknown command "${command}"\n${HELP}`);
// A cloud box's operator (process/operator.md) looks after the machine and reads every repo. Any other
// role the kit doesn't know reads as the supervisor, so this one may only look.
else if (process.env.DEVTEAM_ROLE === 'operator' && !['recover', 'machine', 'operator-thread'].includes(command) && !OPERATOR_READS.has(OPERATOR_SUBCOMMANDED.has(command) && positional[0] ? `${command} ${positional[0]}` : command)) die(`${command}: the operator only reads; this is for the repo's supervisor or its owner`);
else {
  // --decision names the decision a command's act carries out; check it before the command does anything.
  if (flags.decision !== undefined) {
    if (!flagStr('decision')) die('--decision needs a decision id (d-…)');
    if (command !== 'act') {
      const targets = citeTargets();
      if (!targets) die(`${[command, positional[0]].filter(Boolean).join(' ')} logs no act; --decision is for act, merge, ticket add|set, withdraw, goal hold, worker, planner, fleet, link and remediate`);
      supervisorOnly('--decision');
      const d = decisionFor(flagStr('decision'));
      if (!(d.refs ?? []).some((r) => targets.includes(r))) die(`${d.id} is about ${(d.refs ?? []).join(', ') || 'nothing in particular (it named no --refs)'}; this ${command} is about ${targets.slice(0, 4).join(', ')}${targets.length > 4 ? ', …' : ''}. Decide with --refs naming it, or act without --decision`);
    }
  }
  // lifecycle-events@1: what this command fires before it runs; before-merge may refuse it
  const hookRefusal = hookCommandEvents('before', command);
  if (hookRefusal) die(hookRefusal);
  // tests only (kit-1621): DEVTEAM_TEST_HOOK_PAUSE=<file> holds the command once its before-events are done,
  // tracing { stub: "paused" }, until that file exists (60 s at most), so a test can write as another process meanwhile
  const pauseFile = process.env.DEVTEAM_TEST ? process.env.DEVTEAM_TEST_HOOK_PAUSE : '';
  if (pauseFile) {
    if (process.env.DEVTEAM_TEST_HOOK_TRACE) fs.appendFileSync(process.env.DEVTEAM_TEST_HOOK_TRACE, `${JSON.stringify({ stub: 'paused', command })}\n`);
    const held = new Int32Array(new SharedArrayBuffer(4));
    for (let i = 0; i < 1200 && !fs.existsSync(pauseFile); i++) Atomics.wait(held, 0, 0, 50);
  }
  if (GIT_READ_ONLY.has(command)) { setGitReadCache((new Map())); setReviewMemo((new Map())); }
  const r = COMMANDS[command]();
  // tests only (kit-1621): DEVTEAM_TEST_HOOK_DEFER=<ms>[:exit=<n>|:reject|:die] settles the command's
  // promise <ms> later, tracing { stub: "resolved" } then, and sets that exit code, rejects or dies
  const defer = process.env.DEVTEAM_TEST ? /^(\d+)(?::exit=(\d+)|:(reject)|:(die))?$/.exec(process.env.DEVTEAM_TEST_HOOK_DEFER ?? '') : null;
  const settled = !defer ? r : new Promise((resolve, reject) => setTimeout(() => {
    if (process.env.DEVTEAM_TEST_HOOK_TRACE) fs.appendFileSync(process.env.DEVTEAM_TEST_HOOK_TRACE, `${JSON.stringify({ stub: 'resolved', command })}\n`);
    if (defer[4]) die('a test death (DEVTEAM_TEST_HOOK_DEFER)');
    if (defer[2]) process.exitCode = Number(defer[2]);
    if (defer[3]) reject(new Error('a test rejection (DEVTEAM_TEST_HOOK_DEFER)')); else resolve(r);
  }, Number(defer[1])));
  if (GIT_READ_ONLY.has(command)) setReviewMemo((null));
  // done: the dashboard has its answer, then the supervisor is told
  // a command that set a failing exit code (preview start when the app died) answers from its exit
  // after a command that neither died nor set a failing exit code: the dashboard's reply, then its events
  Promise.resolve(settled).then(() => { if (!process.exitCode) { replyNow(); hookCommandEvents('after', command); } deliverNudges(); }, (e) => die(e?.message ?? String(e)));
}
}
/* dispatch end */
// lifecycle-events@1 at the dispatcher (kit-1621): the events a command fires just before it runs
// (phase 'before') and once its promise has resolved with no failing exit code (phase 'after', inside
// the dispatcher's promise chain, after the dashboard's reply). Before, it notes where the log file the
// command writes to ends (the owner's for observe and goal add with --owner and for goal approve|decide,
// whose verdict is always the owner's), and the time; after, it reads only the whole
// lines appended past that offset, by that writer, stamped at or after that time, and of those only the
// command's own line (its ticket, goal, kind and subject, title or session name), so a line another
// process wrote before the command started, or alongside it about something else, is never taken for
// the command's. before-merge (a ticket merge only) may refuse: the dispatcher dies with what it
// returns, unless the owner runs the merge (where ownerWriter would let the owner's command run), when
// the event is the owner's and a block is only said. After a supervisor's command it starts the queue's
// drain (hookDrainStart). Nothing here ever fails a command: an exception is caught, said as a warning and
// recorded as a hook-error observation (once a day per command and writer), and the command's own result
// and exit code stand. Inside a hook
// (DEVTEAM_HOOK_DEPTH) it does nothing. While DEVTEAM_TEST is set, DEVTEAM_TEST_HOOK_THROW=before|after
// throws inside it.
export function hookCommandEvents(phase, command) {
  const was = dieThrows;
  setDieThrows(true);
  let refusal = null;
  try {
    if (process.env.DEVTEAM_TEST && process.env.DEVTEAM_TEST_HOOK_THROW === phase) throw new Error(`a test throw (DEVTEAM_TEST_HOOK_THROW=${phase})`);
    if (process.env.DEVTEAM_HOOK_DEPTH) return null;
    const roleOf = (by) => { const c = writerClass(by); return c === 'ticket' ? 'worker' : c; };
    if (phase === 'before') {
      hookCommandEvents.state = null;
      const [p0] = positional;
      // a ticket merge as cmdMerge reads its flags: a plan's name, a chore's or a session's (a bare one is none; an
      // empty --chore= or --session= the command refuses), and --dry-run's value (an empty one is no dry run)
      const ticketMerge = command === 'merge' && !!p0 && !flagStr('plan') && flagStr('chore') === undefined
        && flagStr('session') === undefined && !flags['dry-run'];
      const eventful = (command === 'send' && flagStr('kind') === 'review-request') || (command === 'phase' && p0 === 'verify') || ticketMerge
        || (command === 'goal' && ['add', 'impact', 'approve', 'decide'].includes(p0)) || command === 'observe' || command === 'worker' || command === 'planner';
      // the owner's command, where the command itself writes its line as the owner: observe and goal add with
      // --owner (as they read it), and a goal's verdict, always the owner's. No other command is made the
      // owner's by a flag: merge, send, phase, worker and planner read no --owner, --from-chat or --from-turn,
      // and the supervisor recording the owner's words (--from-chat, --from-turn) runs its own command
      const owner = command === 'goal' && ['approve', 'decide'].includes(p0) ? true
        : (command === 'observe' || (command === 'goal' && p0 === 'add')) && !!flags.owner;
      const supervisorRole = process.env.DEVTEAM_ROLE === 'supervisor';
      if (!eventful && !(supervisorRole && !owner)) return null;
      // a checkout that names no writer refuses the command's own writes in logWriter's words: the
      // command says that itself, so nothing here is said or recorded, and nothing it writes fires
      let writer;
      try { writer = owner ? 'owner' : logWriter(); } catch { return null; }
      if (writerClass(writer) === 'outside') return null;
      // where the file ends, at its last whole line: a half-written line a crashed writer left is dropped by the next appendLog
      const file = path.join(liveLogDir(), logFileFor(writer, 'observation'));
      let offset = 0;
      try {
        const fd = fs.openSync(file, 'r');
        try {
          const size = fs.fstatSync(fd).size;
          const n = Math.min(size, LINE_MAX + 1);
          const buf = Buffer.alloc(n);
          fs.readSync(fd, buf, 0, n, size - n);
          const nl = buf.lastIndexOf(10);
          offset = nl < 0 ? size - n : size - n + nl + 1;
        } finally { fs.closeSync(fd); }
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
      // a merge the owner runs from their own terminal writes as the supervisor, but it is the owner's command
      // where ownerWriter would let the owner's command run: DEVTEAM_ROLE unset or empty, no session (no worker's,
      // planner's or thread's variable set at all, no session branch, no folder under .worktrees, DEVTEAM_HOME
      // only in home's checkout) and not the supervisor's pane. Its refusal (a throw, dieThrows being on) leaves
      // the merge the supervisor's, as every other merge that gets this far is
      let ownersMerge = false;
      if (ticketMerge) try { ownerWriter(''); ownersMerge = true; } catch {}
      const as = ownersMerge ? 'owner' : writer;
      hookCommandEvents.state = { command, writer, as, file, offset, since: nowIso(), eventful, drain: supervisorRole && !owner && writer === 'supervisor' };
      if (ticketMerge && writer === 'supervisor' && !['worker', 'planner', 'responder', 'session'].includes(process.env.DEVTEAM_ROLE) && flags.turn === undefined && tickets().has(p0)) {
        const t = tickets().get(p0);
        const R = repoOfTicket(t);
        // the branch and main as the forge has them now, as merge reads them next
        const fetched = R.git(['fetch', '--quiet', 'origin', `ticket/${p0}`]) !== null;
        fetchMain(R);
        const head = (fetched && R.resolveCommit(`origin/ticket/${p0}`)) || R.resolveCommit(`ticket/${p0}`);
        const base = head && R.mainRef() ? R.git(['merge-base', R.mainRef(), head]) : null;
        if (!fetched || !base) warn(`before-merge ${p0}: ${!fetched ? `ticket/${p0} could not be fetched` : 'no merge base with main'}; its changed paths are ${base ? 'the local branch\'s' : 'unread'}`);
        const r = fireEvent('before-merge', { writer: as, role: roleOf(as), ticket: p0, changed_paths: base ? R.changedFiles(base, head) : [], component: t.component ?? null, kind: t.kind ?? null });
        if (r?.blocked && as === 'owner') warn(`a hook asked to refuse merge ${p0} (${r.message}); the owner's merge goes on`);
        else if (r?.blocked) refusal = `merge ${p0} refused by a hook: ${r.message}`;
      }
      return refusal;
    }
    const st = hookCommandEvents.state;
    hookCommandEvents.state = null;
    if (!st || st.command !== command) return null;
    if (st.eventful) {
      // the whole lines past the offset, and this month's file from its start should the month have turned
      const files = new Map([[st.file, st.offset]]);
      const now = path.join(liveLogDir(), logFileFor(st.writer, 'observation'));
      if (!files.has(now)) files.set(now, 0);
      const lines = [];
      for (const [file, from] of files) {
        let text = '';
        try {
          const fd = fs.openSync(file, 'r');
          try {
            const size = fs.fstatSync(fd).size;
            if (size > from) { const buf = Buffer.alloc(size - from); fs.readSync(fd, buf, 0, size - from, from); text = buf.toString('utf8'); }
          } finally { fs.closeSync(fd); }
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
        for (const l of text.slice(0, text.lastIndexOf('\n') + 1).split('\n')) {
          if (!l) continue;
          let o;
          try { o = JSON.parse(l); } catch { continue; }
          if (isObj(o) && o.by === st.writer && typeof o.at === 'string' && o.at >= st.since) lines.push(o);
        }
      }
      const [p0, p1] = positional;
      const common = { writer: st.as, role: roleOf(st.as) };
      const changed = (id, sha) => {
        const R = repoOfTicketId(id);
        const head = (sha && R.resolveCommit(sha)) || R.resolveCommit(`ticket/${id}`) || R.resolveCommit(`origin/ticket/${id}`);
        const base = head && R.mainRef() ? R.git(['merge-base', R.mainRef(), head]) : null;
        return base ? R.changedFiles(base, head) : [];
      };
      // the command's own line: one per command, the first that is its own; what was typed is compared as appendLog
      // writes it, a claim link redacted (a title, a subject, a detail)
      const own = lines.find((l) => {
        if (command === 'send') return l.type === 'message' && l.kind === 'review-request' && writerClass(l.by) === 'ticket' && l.to === p0;
        if (command === 'phase') return l.type === 'phase' && l.to === 'verify' && writerClass(l.by) === 'ticket';
        if (command === 'merge') return l.type === 'act' && l.class === 'merge-word' && (l.refs ?? [])[0] === p0 && String(l.what ?? '').startsWith(`merged ticket/${p0} at `);
        if (command === 'goal' && p0 === 'add') return l.type === 'goal' && l.op === 'new' && l.title === redactClaimLinks(flagStr('title'));
        if (command === 'goal' && p0 === 'impact') return l.type === 'decision' && l.class === 'goal-impact' && (l.refs ?? [])[0] === p1;
        if (command === 'goal') return l.type === 'goal' && l.op === 'set' && l.id === p1 && l.decision?.verdict !== undefined;
        // never a hook's own record (no recursion), and never a reading
        if (command === 'observe') return l.type === 'observation' && l.op === 'new' && l.kind === flagStr('kind') && l.subject === redactClaimLinks(flagStr('subject')) && String(l.detail ?? '').startsWith(redactClaimLinks(String(flagStr('detail') ?? '')).slice(0, 64)) && l.kind !== 'reading' && l.source !== 'hook' && !String(l.detector ?? '').startsWith('hook:');
        if (command === 'worker' || command === 'planner') {
          const m = l.type === 'act' && l.class === 'worker-slots' ? /^(made|resumed) (worker|planner) (\S+) in /.exec(String(l.what ?? '')) : null;
          return !!m && m[2] === command && m[3] === (command === 'worker' ? p0 : `plan-${p0}`);
        }
        return false;
      });
      if (own && command === 'send') {
        for (const stage of ['spec', 'plan']) if ((own.selfcheck?.stages ?? []).includes(stage)) fireEvent(`${stage}-ready`, { ...common, ticket: own.by, stage, message: own.id });
      } else if (own && command === 'phase') {
        fireEvent('build-done', { ...common, ticket: own.by, changed_paths: changed(own.by, own.sha) });
      } else if (own && command === 'merge') {
        const m = /^merged ticket\/\S+ at ([0-9a-f]{7,64})/.exec(own.what);
        if (m) fireEvent('after-merge', { ...common, ticket: p0, sha: m[1], act: own.id });
      } else if (own && command === 'goal' && p0 === 'add') {
        fireEvent('goal-proposed', { ...common, goal: own.id });
      } else if (own && command === 'goal' && p0 === 'impact') {
        fireEvent('goal-judged', { ...common, goal: p1, decision: own.id });
      } else if (own && command === 'goal') {
        if (own.decision.verdict === 'approve') fireEvent('goal-approved', { ...common, goal: p1 });
      } else if (own && command === 'observe') {
        fireEvent('observation-recorded', { ...common, observation: own.id, kind: own.kind, source: own.source });
      } else if (own) {
        const who = command === 'worker' ? { ticket: p0 } : { feature: p0 };
        if (command === 'planner') fireEvent('work-start', { ...common, role: 'planner', ...who });
        const s = loadSettings();
        const cmd = String((own.what.startsWith('resumed') ? s.resume_command : s.agent_command) ?? '');
        // Claude Code's own SessionStart is its transport; every other harness's start fires here
        if (!/^claude(\s|$)/.test(cmd)) fireEvent('session-start', { ...common, role: command, ...who, source: 'launch' });
      }
    }
    if (st.drain) hookDrainStart();
  } catch (e) {
    refusal = null;
    const message = e?.message ?? String(e);
    try { warn(`hook events ${phase} ${command} skipped: ${message}`); } catch {}
    // recorded too, as the runner records a hook's error: the supervisor sees an event that never fired
    try {
      const by = logWriter();
      // the events the failure kept from firing (a hook-error names at least one, comma-joined): those the
      // command fires in this phase, or for a command with none of its own (the supervisor's drain), every event
      const EVENTS_OF = { merge: ['before-merge', 'after-merge'], send: [null, 'spec-ready,plan-ready'], phase: [null, 'build-done'], goal: [null, 'goal-proposed,goal-judged,goal-approved'], observe: [null, 'observation-recorded'], worker: [null, 'session-start'], planner: [null, 'work-start,session-start'] };
      const event = EVENTS_OF[command]?.[phase === 'before' ? 0 : 1] ?? EVENTS_OF[command]?.[1] ?? Object.keys(HOOK_EVENTS).join(',');
      if (writerClass(by) !== 'outside') {
        const record = { type: 'observation', ...hookRecord('hook-error', { name: 'dispatcher', event, ref: command, ms: 0, detail: `hook events ${phase} ${command} skipped: ${message}` }) };
        // one line per hook, kind, ref and writer a UTC day (hook-run@1): a fault that lasts is said on every
        // command and written once; that day's lines are in the file appendLog writes the writer's observations to
        let lines = [];
        try { lines = fs.readFileSync(path.join(liveLogDir(), logFileFor(by, 'observation')), 'utf8').split('\n').flatMap((l) => { try { const o = JSON.parse(l); return isObj(o) ? [o] : []; } catch { return []; } }); } catch {}
        if (!hookDuplicate(record, by, nowIso().slice(0, 10), lines)) appendLog(fitObservation(record, by));
      }
    } catch {}
  } finally {
    setDieThrows(was);
  }
  return refusal;
}

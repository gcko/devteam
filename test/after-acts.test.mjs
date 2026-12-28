// What the kit tells a ticket's worker by itself (kit-2157), each minute from accounts-tick: that its
// spec or plan was approved, and that its ticket merged. Each is read from the saved act and nothing
// else, and sent once. Real acts and real merges where the act is what is tested; lines written by hand
// where only their time or their refs are. The tick runs as the dashboard runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux, json, multiFixture, review, write } from './lib/kit.mjs';
import { fixture, OFF, tmuxShim, UNDER } from './lib/recovery-fixture.mjs';
import { acts, heldFor, IDLE, idleOut, setting, suspended, WAKE } from './lib/kit-1205-suspend-idle-sessions.mjs';

const RUN = 'docs/devteam/run';
const MIN = 60000;
const DRAFT = 'd'.repeat(40);
const NO_CHECK = ['--no-selfcheck', 'a test fixture: no worker draft to check'];

// A project with the log written by hand beside what its commands write. Times are minutes ago; the
// file is one the kit reads and never appends to, so a line as old as a test likes goes in it.
function project(name, opts = {}) {
  const F = fixture(name, opts);
  let n = 0;
  const put = (by, prefix, body, ago = 0) => {
    const at = new Date(Date.now() - ago * MIN).toISOString();
    const id = `${prefix}-20261201-${String(++n).padStart(9, '0')}-${by}`;
    const f = path.join(F.root, RUN, 'log', by === 'supervisor' ? 'supervisor-2026-11.jsonl' : by === 'owner' ? 'owner-2026-11.jsonl' : `${by}.jsonl`);
    const lines = [...(fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []), JSON.stringify({ v: 1, id: body.id ?? id, op: 'new', at, by, ...body })];
    // as the kit keeps a file: in the order of its lines' times
    write(f, `${lines.sort((a, b) => JSON.parse(a).at.localeCompare(JSON.parse(b).at)).join('\n')}\n`);
    return body.id ?? id;
  };
  const ticket = (id) => { put('supervisor', 'h', { type: 'ticket', id, title: id, feature: 'demo' }, 600); return id; };
  const ask = (id, ago, kind = 'review-request') => put(id, 'm', { type: 'message', to: 'supervisor', kind, text: `${kind} from ${id}`, re: null, sha: null, ticket: id }, ago);
  const say = (id, ago, text, more = {}) => put('supervisor', 'm', { type: 'message', to: id, kind: 'info', text, re: null, sha: null, ticket: id, ...more }, ago);
  const approve = (id, ago, { cls = 'approve-spec', refs = [], what = 'approved: build it', ...more } = {}) => put('supervisor', 'a', { type: 'act', class: cls, what, rung: 1, refs: [id, ...refs], reversible: true, selfcheck: { draft: DRAFT }, ...more }, ago);
  const merged = (id, ago) => put('supervisor', 'a', { type: 'act', class: 'merge-word', what: `merged ticket/${id} at ${'e'.repeat(40)}`, refs: [id], reversible: false }, ago);
  // the kit's own messages (kit: true), or a ticket's of them, oldest first
  const told = (id = null) => { const d = path.join(F.root, RUN, 'log'); return fs.readdirSync(d).filter((f) => f.startsWith('supervisor-')).sort().flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(json)).filter((m) => m.type === 'message' && m.kit === true && (!id || m.to === id)); };
  const tick = (extra = {}) => { const r = F.run(['accounts-tick'], { ...OFF, ...extra }); assert.equal(r.status, 0, r.stderr); return r; };
  const act = (...args) => F.run(['act', ...args]);
  // a draft committed on the ticket's branch, as its worker commits it; returns git's id of it
  const commit = (id, stage, text) => {
    const g = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: F.root, encoding: 'utf8' }).trim();
    g('checkout', '-q', ...(g('branch', '--list', `ticket/${id}`) ? [`ticket/${id}`] : ['-b', `ticket/${id}`, 'main']));
    const rel = `docs/devteam/project/tickets/${id}/${stage}.md`;
    write(path.join(F.root, rel), text);
    g('add', '-A', path.dirname(rel)); g('commit', '-qm', `${id} ${stage}`);
    const blob = g('rev-parse', `HEAD:${rel}`);
    g('checkout', '-q', 'main');
    return blob;
  };
  return { ...F, put, ticket, ask, say, approve, merged, told, tick, act, commit };
}
const PLAN = '# plan\n\n## TL;DR\n\n- it does one thing\n';

test('A1 an approval act is sent once, as the act has it; a refused one sends nothing; a changed draft approved again is its own message', () => {
  const F = project('after-approve');
  try {
    const [a, no] = ['demo-01-a', 'demo-02-no'].map(F.ticket);
    const spec = F.commit(a, 'spec', '# spec\n');
    const asked = F.ask(a, 30);
    F.ask(no, 30);
    // no plan is committed for either, and demo-02 has no spec: refused, and no act is written
    for (const args of [['approve-plan', a], ['approve-spec', no]]) assert.notEqual(F.act('--class', args[0], '--refs', args[1], ...NO_CHECK, '--', 'approved').status, 0);
    // and one decided first: the decision is logged, its act refused
    const undone = F.run(['decide', '--class', 'approve-spec', '--refs', no, '--', 'approve the spec']);
    assert.equal(undone.status, 0, undone.stderr);
    assert.notEqual(F.act('--decision', undone.stdout.trim().split(/\s/)[0], '--refs', no, ...NO_CHECK, '--', 'approved').status, 0);
    const r = F.act('--class', 'approve-spec', '--refs', a, asked, ...NO_CHECK, '--', 'the spec is approved:\n write the plan');
    assert.equal(r.status, 0, r.stderr);
    const id = r.stdout.trim();
    F.tick();
    assert.deepEqual(F.told(no), [], 'a refused approval sends nothing');
    assert.equal(F.told().length, 1, `one message: ${JSON.stringify(F.told())}`);
    const [m] = F.told(a);
    assert.equal(m.kind, 'ruling');
    assert.equal(m.by, 'supervisor');
    assert.equal(m.re, asked, 'it answers the request the act names');
    for (const part of [id, 'approve-spec', spec, 'the spec is approved: write the plan']) assert.ok(m.text.includes(part), `${part} in ${m.text}`);
    F.tick();
    assert.equal(F.told().length, 1, 'the next tick sends nothing');
    // the plan, with a decision that names the request, and the draft approved again once it changed
    const first = F.commit(a, 'plan', PLAN);
    const askedPlan = F.ask(a, 0);
    const d = F.run(['decide', '--class', 'approve-plan', '--refs', a, askedPlan, '--', 'approve the plan']);
    assert.equal(d.status, 0, d.stderr);
    const one = F.act('--decision', d.stdout.trim().split(/\s/)[0], '--refs', a, ...NO_CHECK, '--', 'the plan is approved: build');
    assert.equal(one.status, 0, one.stderr);
    F.tick();
    const plan = F.told(a)[1];
    assert.equal(plan?.re, askedPlan, 'it answers the request its decision names');
    assert.ok(plan.text.includes(one.stdout.trim()) && plan.text.includes(first), plan.text);
    const second = F.commit(a, 'plan', `${PLAN}\nmore\n`);
    const again = F.act('--class', 'approve-plan', '--refs', a, ...NO_CHECK, '--', 'w'.repeat(900));
    assert.equal(again.status, 0, again.stderr);
    F.tick();
    const last = F.told(a)[2];
    assert.ok(last?.text.includes(again.stdout.trim()) && last.text.includes(second), 'the changed draft has a message of its own');
    assert.equal(last.text.length, 600, 'words too long for a message are cut, the id and the draft never');
    assert.equal(last.re ?? null, null, 'nothing is open to answer');
    assert.equal(F.told().length, 3);
  } finally { F.done(); }
});

test('A2 which request it answers: the one named, unless it has a reply; else the one open review request before it, and none of several', () => {
  const F = project('after-re');
  try {
    const want = {};
    const T = (n) => F.ticket(`demo-${n}`);
    { const t = T('01-one'); want[t] = F.ask(t, 30); F.approve(t, 10); }
    { const t = T('02-several'); F.ask(t, 31); F.ask(t, 30); F.approve(t, 10); want[t] = null; }
    { const t = T('03-named'); const m = F.ask(t, 31); F.ask(t, 30); F.approve(t, 10, { refs: [m] }); want[t] = m; }
    { const t = T('04-replied'); const m = F.ask(t, 31); F.ask(t, 30); F.say(t, 20, 'looking', { re: m }); F.approve(t, 10, { refs: [m] }); want[t] = null; }
    { const t = T('05-later'); F.approve(t, 10); F.ask(t, 5); want[t] = null; }
    { const t = T('06-left'); const m = F.ask(t, 31); const n = F.ask(t, 30); F.say(t, 20, 'looking', { re: m }); F.approve(t, 10); want[t] = n; }
    { const t = T('07-both'); const m = F.ask(t, 31); const b = F.ask(t, 30, 'design-change'); F.approve(t, 10, { refs: [b, m] }); want[t] = m; }
    // named by its decision alone, with another open: neither the only one nor the newest
    { const t = T('08-decision-names'); const m = F.ask(t, 31); F.ask(t, 30); const d = F.put('supervisor', 'd', { type: 'decision', class: 'approve-spec', what: 'approve', refs: [t, m], rung: 1, reversible: true }, 11); F.approve(t, 10, { decision: d }); want[t] = m; }
    // of those named, one still open before one with a reply, whatever its kind; and the newest of several open
    { const t = T('09-other-kind'); const m = F.ask(t, 31); const b = F.ask(t, 30, 'design-change'); F.say(t, 20, 'looking', { re: m }); F.approve(t, 10, { refs: [m, b] }); want[t] = b; }
    { const t = T('10-two-named'); const m = F.ask(t, 31); const n = F.ask(t, 30); F.approve(t, 10, { refs: [n, m] }); want[t] = n; }
    F.tick();
    assert.deepEqual(Object.fromEntries(F.told().map((m) => [m.to, m.re ?? null])), want);
  } finally { F.done(); }
});

test('A3 what stops an approval\'s message, and what does not', () => {
  const F = project('after-stops');
  try {
    const send = [], none = [];
    const T = (n, list) => { const id = F.ticket(`demo-${n}`); list.push(id); return id; };
    F.approve(T('01-old', none), 121);
    F.approve(T('02-young', send), 115);
    const wrong = F.approve(T('03-corrected', none), 10);
    { const t = T('04-newer', send); F.approve(t, 20, { what: 'the first' }); F.approve(t, 10, { what: 'the second' }); }
    { const t = T('05-newer-corrected', none); F.approve(t, 20); const id = F.approve(t, 10); F.put('owner', 'a', { type: 'act', op: 'set', id, corrected: { reason: 'no' } }, 5); }
    { const t = T('06-told', none); const id = F.approve(t, 10); F.say(t, 9, `Go (${id}).`); }
    { const t = T('07-told-the-decision', send); const d = F.put('supervisor', 'd', { type: 'decision', class: 'approve-spec', what: 'approve', refs: [t], rung: 1, reversible: true }, 11); F.approve(t, 10, { decision: d }); F.say(t, 9, `Spec approved (${d}).`); }
    { const t = T('08-reply', send); const m = F.ask(t, 30); F.approve(t, 10, { refs: [m] }); F.say(t, 9, 'one more thing', { re: m }); }
    { const t = T('09-phase', send); F.approve(t, 10); F.put(t, 'h', { type: 'phase', from: 'spec', to: 'plan' }, 9); }
    { const t = T('10-told-another', send); const id = F.approve(t, 10); F.say('demo-01-old', 9, `about ${id}`); }
    { const t = T('11-decision-corrected', none); const d = F.put('supervisor', 'd', { type: 'decision', class: 'approve-spec', what: 'approve', refs: [t], rung: 1, reversible: true }, 11); F.approve(t, 10, { decision: d }); F.put('owner', 'd', { type: 'decision', op: 'set', id: d, corrected: { reason: 'no' } }, 5); }
    // an approval as an older kit logged it: no draft, and every ref read as approved, of which one is a ticket
    { const t = T('12-older-kit', send); const m = F.ask(t, 30); F.approve(t, 10, { refs: [m], selfcheck: undefined }); }
    F.put('owner', 'a', { type: 'act', op: 'set', id: wrong, corrected: { reason: 'not yet' } }, 5);
    F.tick();
    assert.deepEqual(F.told().map((m) => m.to).sort(), send.sort());
    assert.ok(F.told('demo-04-newer')[0].text.includes('the second'), 'the newest of its class');
    assert.doesNotMatch(F.told('demo-12-older-kit')[0].text, /draft/);
    F.tick();
    assert.equal(F.told().length, send.length, 'and each once');
    assert.ok(none.every((t) => !F.told(t).length));
  } finally { F.done(); }
});

test('A4 one request approved for spec and plan: two messages in one tick; when the tick dies after one, the next tick sends the other', { skip: hasTmux ? false : 'no tmux' }, () => {
  const F = project('after-both');
  try {
    const both = (id) => { F.ticket(id); const m = F.ask(id, 30); const acts = [F.approve(id, 10, { refs: [m] }), F.approve(id, 9, { cls: 'approve-plan', refs: [m] })]; F.put(id, 'h', { type: 'phase', from: 'awaiting-word', to: 'build' }, 8); return { id, m, acts }; };
    const named = (x) => F.told(x.id).map((m) => x.acts.find((a) => m.text.includes(a)));
    const one = both('demo-01-a');
    F.tick();
    assert.deepEqual(named(one), one.acts, 'both in one tick, the spec first');
    assert.deepEqual(F.told(one.id).map((m) => m.re ?? null), [one.m, null], 'the request is answered once');
    // the tick's own process is killed at its first tmux call after a message is in the log
    const two = both('demo-02-b');
    const shim = tmuxShim(F, `grep -qs '"to":"demo-02-b".*"kit":true' ${JSON.stringify(path.join(F.root, RUN, 'log'))}/supervisor-*.jsonl && kill -9 $PPID`);
    const died = F.run(['accounts-tick'], { ...OFF, ...shim });
    assert.equal(died.signal, 'SIGKILL', died.stderr);
    assert.deepEqual(named(two), two.acts.slice(0, 1), 'it died after one');
    assert.ok(fs.existsSync(path.join(F.root, RUN, 'after-acts.lock')), 'holding its lock');
    F.tick();
    assert.deepEqual(named(two), two.acts, 'the next tick sends the other, once');
    assert.ok(!fs.existsSync(path.join(F.root, RUN, 'after-acts.lock')), 'and lets the lock go');
    F.tick();
    assert.equal(F.told().length, 4);
  } finally { F.done(); }
});

// A line lands in the log after the tick has read it and before it sends: a tmux that writes it, at its
// first call once the tick's fold is on the trace.
const LANDS = {
  ruling: ['supervisor', (t) => ({ type: 'message', to: t, kind: 'ruling', text: 'hold the plan', re: null, sha: null, ticket: t })],
  message: ['supervisor', (t) => ({ type: 'message', to: t, kind: 'info', text: 'wait a moment', re: null, sha: null, ticket: t })],
  'correction by the owner': ['owner', (t, act) => ({ type: 'act', op: 'set', id: act, corrected: { reason: 'not that one' } })],
  // its decision, which names the request and not the ticket
  'correction of its decision': ['owner', (t, act, d) => ({ type: 'decision', op: 'set', id: d, corrected: { reason: 'not that one' } })],
  'message to its planner about it': ['supervisor', (t) => ({ type: 'message', to: 'plan-demo', kind: 'info', text: 'about that one', re: null, sha: null, ticket: t })],
  'message from the owner': ['owner', (t) => ({ type: 'message', to: t, kind: 'info', text: 'one thing first', re: null, sha: null, ticket: null })],
  'change to the ticket': ['supervisor', (t) => ({ type: 'ticket', op: 'set', id: t, notes: 'read this first' })],
  'newer approval': ['supervisor', (t) => ({ type: 'act', class: 'approve-spec', what: 'approved again', rung: 1, refs: [t], reversible: true, selfcheck: { draft: DRAFT } })],
};
test('A5 a line about the ticket that lands after the tick read the log leaves its message for the next tick, and the log is not folded again', { skip: hasTmux ? false : 'no tmux' }, () => {
  const F = project('after-race');
  try {
    const month = new Date().toISOString().slice(0, 7);
    let n = 0, races = 0;
    // one tick, with these lines ([writer, body]) landing after its reading; how many times it folded the log
    const race = (lines) => {
      const trace = path.join(F.base, `folds-${++races}`), did = path.join(F.base, `did-${races}`), at = Date.now() + 1000;
      const files = new Map();
      for (const [by, body] of lines) {
        const file = path.join(F.root, RUN, 'log', ['supervisor', 'owner'].includes(by) ? `${by}-${month}.jsonl` : `${by}.jsonl`);
        const text = JSON.stringify({ v: 1, id: `${body.type === 'act' ? 'a' : body.type === 'phase' ? 'h' : 'm'}-20261228-${String(++n).padStart(9, '0')}-${by}`, op: 'new', at: new Date(at + n).toISOString(), by, ...body });
        files.set(file, `${files.get(file) ?? ''}${text}\n`);
      }
      const land = [...files].map(([file, text], i) => { const from = path.join(F.base, `lines-${races}-${i}`); write(from, text); return `cat ${JSON.stringify(from)} >> ${JSON.stringify(file)}`; }).join('; ');
      F.tick({ ...tmuxShim(F, `if [ -s ${JSON.stringify(trace)} ] && [ ! -e ${JSON.stringify(did)} ]; then : > ${JSON.stringify(did)}; ${land}; fi`), DEVTEAM_TEST_FOLD_TRACE: trace });
      assert.ok(fs.existsSync(did), 'the lines landed while the tick ran');
      return fs.readFileSync(trace, 'utf8').trim().split('\n').map((l) => json(l)).filter((x) => x.fold === 'read').length;
    };
    F.ensureSession();
    const cases = Object.entries(LANDS).map(([what, [by, body]], i) => {
      const t = F.ticket(`demo-${String(i + 1).padStart(2, '0')}-race`);
      const d = F.put('supervisor', 'd', { type: 'decision', class: 'approve-spec', what: 'approve', refs: [F.ask(t, 7)], rung: 1, reversible: true }, 6);
      return { what, t, line: [by, body(t, F.approve(t, 5, { decision: d }), d)] };
    });
    // the first of them has over 64 KB of other lines after it: the tick reads back past them
    const other = { type: 'message', to: 'demo-00-other', kind: 'info', text: 'x'.repeat(400), re: null, sha: null, ticket: null };
    const [first, ...rest] = cases.map((c) => c.line);
    const folds = race([first, ...Array.from({ length: 200 }, () => ['supervisor', other]), ...rest]);
    for (const { what, t } of cases) assert.equal(F.told(t).length, 0, `${what}: not sent in that tick`);
    assert.equal(folds, 1, 'one fold in the whole tick');
    F.tick();
    for (const { what, t } of cases) assert.equal(F.told(t).length, what.startsWith('correction') ? 0 : 1, `${what}: the next tick has read it`);
    // a line about something else, and a phase of the worker's, stop nothing; its own done stops a merge's message
    const [goes, phase, merged] = ['demo-20-goes', 'demo-21-phase', 'demo-22-merged'].map(F.ticket);
    F.approve(goes, 5); F.approve(phase, 5); F.merged(merged, 5);
    race([['supervisor', other], [phase, { type: 'phase', from: 'plan', to: 'build' }], [merged, { type: 'phase', from: 'awaiting-word', to: 'done' }]]);
    assert.equal(F.told(goes).length, 1, 'sent past a message to another');
    assert.equal(F.told(phase).length, 1, 'sent past a phase');
    F.tick();
    assert.equal(F.told(merged).length, 0, 'it had finished');
  } finally { F.done(); }
});

test('A6 a merge\'s message: one, answering its merge request; none for an old merge, a worker the supervisor wrote to since, or one done', () => {
  const F = project('after-merge');
  try {
    const T = (n) => F.ticket(`demo-${n}`);
    const a = T('01-a'); F.ask(a, 40, 'merge-request'); const asked = F.ask(a, 30, 'merge-request'); F.say(a, 20, 'queued', { re: asked }); const act = F.merged(a, 10); F.ask(a, 5, 'merge-request');
    const b = T('02-no-request'); F.merged(b, 10);
    F.merged(T('03-old'), 121);
    { const t = T('04-written-to'); F.merged(t, 10); F.say(t, 9, 'thanks'); }
    { const t = T('05-done'); F.merged(t, 10); F.put(t, 'h', { type: 'phase', from: 'awaiting-word', to: 'done' }, 9); }
    // its records landed on home's main ahead of its code: no merge of the ticket
    F.put('supervisor', 'a', { type: 'act', class: 'merge-word', what: `merged home's ticket/${T('06-records')} at ${'e'.repeat(40)}: the records of demo-06-records, ahead of its code in console`, refs: [], reversible: false }, 10);
    // approved and merged between two ticks: the merge first, or a tick that died between the two would leave it unsaid
    const c = T('07-both'); F.approve(c, 12); F.merged(c, 10);
    F.tick();
    assert.deepEqual(F.told(c).map((m) => m.kind), ['info', 'ruling'], 'the merge first');
    assert.deepEqual(F.told().filter((m) => m.to !== c).map((m) => [m.to, m.kind, m.re ?? null]).sort(), [[a, 'info', asked], [b, 'info', null]]);
    for (const part of [act, 'worker.md §8']) assert.ok(F.told(a)[0].text.includes(part), F.told(a)[0].text);
    F.tick();
    assert.equal(F.told().length, 4, 'once');
  } finally { F.done(); }
});

test('A7 merge and merge --landed: each act tells its worker', () => {
  const F = multiFixture('after-landed', { home: true });
  const { old, g, okIn, ticket } = F;
  const SUP = { DEVTEAM_ROLE: 'supervisor' };
  try {
    const build = (id) => {
      ticket(id);
      const w = path.join(old, '.worktrees', id);
      g(['worktree', 'add', '-q', '-b', `ticket/${id}`, w, 'origin/trunk'], F.console);
      const dir = path.join(w, `docs/devteam/project/tickets/${id}`);
      write(path.join(dir, 'spec.md'), '# spec\n');
      write(path.join(dir, 'plan.md'), PLAN);
      write(path.join(dir, 'verification.md'), '| Done-when | Command | Result |\n|---|---|---|\n| s | t | pass |\n');
      write(path.join(w, `src/${id}.js`), `${id}\n`);
      g(['add', '-A'], w); g(['commit', '-qm', `${id}: work`], w);
      write(path.join(dir, 'reviews/final-1.md'), review('reviewer-b', g(['rev-parse', 'HEAD'], w)));
      g(['add', '-A'], w); g(['commit', '-qm', 'review'], w); g(['push', '-q', 'origin', `ticket/${id}`], w);
      for (const stage of ['spec', 'plan']) okIn(old, ['act', '--class', `approve-${stage}`, '--refs', id, ...NO_CHECK, '--', 'ok'], SUP);
      write(path.join(old, `${RUN}/pr/ticket/${id}.md`), `# ${id}: ${id}\n\n## One-way doors\n\nNone.\n`);
    };
    const kitSaid = (id) => json(okIn(old, ['log', '--type', 'message', '--json'])).filter((m) => m.kit === true && m.to === id && m.kind === 'info');
    const actOf = (id) => json(okIn(old, ['log', '--type', 'act', '--json'])).filter((a) => a.class === 'merge-word' && (a.refs ?? []).includes(id));
    build('console-01-a'); build('console-02-b');
    okIn(old, ['merge', 'console-01-a'], SUP);
    g(['fetch', '-q', 'origin'], F.console); g(['checkout', '-q', 'trunk'], F.console); g(['merge', '-q', '--ff-only', 'origin/trunk'], F.console);
    g(['merge', '-q', '--no-ff', '-m', 'Merge pull request from ticket/console-02-b', 'origin/ticket/console-02-b'], F.console);
    g(['push', '-q', 'origin', 'trunk'], F.console);
    okIn(old, ['merge', 'console-02-b', '--landed'], SUP);
    for (let i = 0; i < 2; i++) okIn(old, ['accounts-tick'], SUP);
    for (const id of ['console-01-a', 'console-02-b']) {
      assert.equal(actOf(id).length, 1);
      assert.equal(kitSaid(id).length, 1, `${id} is told once`);
      assert.ok(kitSaid(id)[0].text.includes(actOf(id)[0].id));
    }
  } finally { F.done(); }
});

test('A8 where it runs: with suspend_idle_minutes unset, only where the fleet is held, one tick at a time, and a throw costs the tick nothing', { skip: hasTmux ? false : 'no tmux' }, () => {
  const F = project('after-where');
  try {
    const t = F.ticket('demo-01-a');
    F.approve(t, 5);
    const lock = path.join(F.root, RUN, 'after-acts.lock'), claim = path.join(F.root, RUN, 'host-claim.json');
    write(claim, JSON.stringify({ refused: true, checked: Date.now() }));
    F.tick();
    assert.equal(F.told().length, 0, 'another machine holds the fleet');
    fs.rmSync(claim);
    F.tick({ DEVTEAM_HUB_RECORD: 'off' });
    assert.equal(F.told().length, 0, "a session's own dashboard");
    // held by a process that lives: this one
    const start = fs.existsSync('/proc/self/stat') ? fs.readFileSync('/proc/self/stat', 'utf8').split(') ').pop().split(' ')[19] : null;
    write(path.join(lock, 'holder'), JSON.stringify({ pid: process.pid, start }));
    fs.utimesSync(lock, new Date(Date.now() - MIN), new Date(Date.now() - MIN)); // a minute into its two
    F.tick();
    assert.equal(F.told().length, 0, 'held by a live process');
    assert.ok(fs.existsSync(path.join(lock, 'holder')), 'whose lock stays');
    // its pid given to another process since: nobody holds it
    write(path.join(lock, 'holder'), JSON.stringify(start ? { pid: process.pid, start: '1' } : { pid: 2 ** 30, start }));
    F.tick();
    assert.equal(F.told(t).length, 1, 'sent, with suspend_idle_minutes unset');
    const t2 = F.ticket('demo-03-c');
    F.approve(t2, 5);
    // a lock that can't be looked at (a link to itself): the tick says so, and still suspends an idle session
    setting(F, 60);
    F.agent('keep-me', IDLE);
    F.worker('demo-02-idle'); F.logLine('demo-02-idle', { type: 'phase', from: 'starting', to: 'awaiting-word' }); F.agent('demo-02-idle', IDLE);
    idleOut();
    fs.symlinkSync('after-acts.lock', lock);
    const r = F.tick({ ...UNDER(F), DEVTEAM_SUSPEND_IDLE_MS: '2000' });
    assert.match(r.stderr, /warning: after acts: .*ELOOP/);
    assert.equal(suspended(F).length, 1, 'the idle session is suspended');
    assert.equal(F.told(t2).length, 0);
    fs.unlinkSync(lock);
    F.tick();
    assert.equal(F.told(t2).length, 1, 'and with the lock free, it is sent');
    // one message the log refuses (over a line's 4,096 bytes, for the long id it answers): said, and the
    // rest of the tick goes on, the next message and the suspends with it
    const [t3, t4] = ['demo-04-d', 'demo-05-e'].map(F.ticket);
    const long = F.put(t3, 'm', { id: `m-20261201-000009999-${'x'.repeat(2600)}-${t3}`, type: 'message', to: 'supervisor', kind: 'review-request', text: 'long', re: null, sha: null, ticket: t3 }, 30);
    const refused = F.approve(t3, 6, { refs: [], what: '長'.repeat(560) });
    F.approve(t4, 5);
    F.worker('demo-06-idle'); F.logLine('demo-06-idle', { type: 'phase', from: 'starting', to: 'awaiting-word' }); F.agent('demo-06-idle', IDLE);
    idleOut();
    const r2 = F.tick({ ...UNDER(F), DEVTEAM_SUSPEND_IDLE_MS: '2000' });
    assert.ok(long && r2.stderr.includes(`after acts: ${t3} was not told of ${refused}: log line`), `the refusal is said: ${r2.stderr}`);
    assert.equal(F.told(t3).length, 0);
    assert.equal(F.told(t4).length, 1, 'the next message is sent');
    assert.equal(suspended(F).length, 2, 'and the next idle session suspended');
  } finally { F.done(); }
});

test('A9 a tick killed once a message is in the log, before it is held for a suspended worker: the next tick holds it, which wakes the worker, and logs no second one', { skip: hasTmux ? false : 'no tmux' }, () => {
  const F = project('after-cut', { resume: `${process.execPath} ${WAKE}` });
  try {
    const t = 'demo-01-a';
    setting(F, 60);
    F.worker(t); F.logLine(t, { type: 'phase', from: 'starting', to: 'awaiting-word' }); F.agent(t, IDLE);
    idleOut();
    const idle = { ...UNDER(F), DEVTEAM_SUSPEND_IDLE_MS: '2000' };
    F.tick(idle);
    assert.equal(suspended(F).length, 1, 'suspended');
    const act = F.approve(t, 5);
    // the lock its hold must take is kept (stamped ten times a second; it is taken over at 10 s) until the
    // tick is killed, once the message is in the log: so it waits there, and never gets to hold it
    const kept = path.join(F.root, RUN, 'held-locks', `${encodeURIComponent(`${F.session}:${t}`)}.lock`), pid = path.join(F.base, 'tick-pid');
    fs.mkdirSync(kept, { recursive: true });
    const killer = spawn('sh', ['-c', `while sleep 0.1; do touch ${JSON.stringify(kept)}; if grep -qs '"kit":true' ${JSON.stringify(path.join(F.root, RUN, 'log'))}/supervisor-*.jsonl && [ -s ${JSON.stringify(pid)} ]; then kill -9 "$(cat ${JSON.stringify(pid)})"; exit; fi; done`], { stdio: 'ignore' });
    let died;
    try { died = F.run(['accounts-tick'], { ...OFF, ...idle, ...tmuxShim(F, `[ -s ${JSON.stringify(pid)} ] || { echo $PPID > ${JSON.stringify(pid)}.$$ && mv ${JSON.stringify(pid)}.$$ ${JSON.stringify(pid)}; }`) }); } finally { killer.kill('SIGKILL'); fs.rmSync(kept, { recursive: true }); }
    assert.equal(died.signal, 'SIGKILL', died.stderr);
    assert.equal(F.told(t).length, 1, 'in the log');
    assert.equal(heldFor(F, t).length, 0, 'and not held');
    F.tick(idle); F.tick(idle);
    assert.equal(acts(F).filter((a) => String(a.what).startsWith(`resumed worker ${t}`)).length, 1, 'the worker is woken');
    assert.deepEqual(F.told(t).map((m) => m.text.includes(act)), [true], 'with one message in the log');
    assert.ok(!fs.existsSync(path.join(F.root, RUN, 'after-acts.lock')));
    // and one whose hold failed with no death (its folder can't be made): the next tick holds it
    const u = 'demo-02-b';
    F.worker(u); F.logLine(u, { type: 'phase', from: 'starting', to: 'awaiting-word' }); F.agent(u, IDLE);
    idleOut();
    F.tick(idle);
    assert.equal(suspended(F).length, 2, 'the second suspended');
    F.approve(u, 5);
    const held = path.join(F.root, RUN, 'held');
    fs.renameSync(held, `${held}.aside`); write(held, 'in the way');
    F.tick(idle);
    assert.equal(F.told(u).length, 1);
    fs.unlinkSync(held); fs.renameSync(`${held}.aside`, held);
    F.tick(idle); F.tick(idle);
    assert.equal(acts(F).filter((a) => String(a.what).startsWith(`resumed worker ${u}`)).length, 1, 'a failed hold is tried again');
    assert.equal(F.told(u).length, 1, 'and its message is in the log once');
  } finally { F.done(); }
});

test('A10 what a killed tick was sending is delivered again only while it is still owed, and never after a later message to that worker', { skip: hasTmux ? false : 'no tmux' }, () => {
  const F = project('after-cut-owed');
  try {
    const begun = path.join(F.root, RUN, 'after-acts.json');
    // each: a message in the log, and the note of the dead tick that was sending it. With no window to
    // type into, a delivery says so, with the message's id
    const again = (n, ago, since = () => {}, act = (t) => F.approve(t, ago)) => {
      const t = F.ticket(`demo-${n}`);
      const a = act(t);
      const m = F.say(t, ago - 1, `Approved by act ${a}: go`, { kind: 'ruling', kit: true });
      since(t, a, m);
      write(begun, JSON.stringify([null, { ticket: t }, { ticket: t, act: a }])); // and two entries that say nothing
      const said = F.tick().stderr.includes(`${m} recorded but not delivered`);
      assert.equal(F.told(t).length, 1, `${n}: one message in the log`);
      return said;
    };
    assert.equal(again('01-owed', 5), true, 'still owed');
    assert.equal(again('02-corrected', 5, (t, id) => F.put('owner', 'a', { type: 'act', op: 'set', id, corrected: { reason: 'no' } }, 1)), false, 'its act was corrected');
    assert.equal(again('03-old', 125), false, 'its act is over 2 hours old');
    assert.equal(again('04-stopped', 5, (t) => F.say(t, 1, 'Stop: hold the plan', { kind: 'ruling' })), false, 'told to stop since');
    assert.equal(again('05-merged', 5, () => {}, (t) => F.merged(t, 5)), true, 'a merge, still owed');
    assert.equal(again('06-done', 5, (t) => F.put(t, 'h', { type: 'phase', from: 'awaiting-word', to: 'done' }, 1), (t) => F.merged(t, 5)), false, 'done since its merge');
    assert.deepEqual(json(fs.readFileSync(begun, 'utf8')), [], 'and nothing is left begun');
    // the supervisor's own message is never delivered again as the kit's
    const hand = F.ticket('demo-09-by-hand');
    const told = F.approve(hand, 5);
    const own = F.say(hand, 4, `Go (${told}).`);
    write(begun, JSON.stringify([{ ticket: hand, act: told }]));
    assert.ok(!F.tick().stderr.includes(own), "the supervisor's own message");
    // merged since: the approval first, so that the merge is the last word the worker reads
    const since = F.ticket('demo-10-merged-since');
    const approval = F.approve(since, 5);
    const unread = F.say(since, 4, `Approved by act ${approval}: go`, { kind: 'ruling', kit: true });
    F.merged(since, 3);
    write(begun, JSON.stringify([{ ticket: since, act: approval }]));
    const order = F.tick().stderr;
    const merge = F.told(since).find((m) => m.kind === 'info')?.id;
    assert.ok(merge && order.includes(`${unread} recorded`) && order.indexOf(`${unread} recorded`) < order.indexOf(`${merge} recorded`), `the approval, then the merge: ${order}`);
    // an older kit's act can approve two tickets: the first one's message is not the second's
    const two = ['demo-07-first', 'demo-08-second'].map(F.ticket);
    const both = F.approve(two[0], 5, { refs: [two[1]], selfcheck: undefined });
    F.say(two[0], 4, `Approved by act ${both}: go`, { kind: 'ruling', kit: true });
    write(begun, JSON.stringify([{ ticket: two[0], act: both }]));
    F.tick();
    assert.deepEqual(two.map((t) => F.told(t).length), [1, 1], 'each has a message of its own');
    // a second look at it too: a correction that lands after the reading stops it, a word to another about
    // the ticket leaves it for the next tick. A merge sent meanwhile, ahead of it, doesn't lose it
    const cut = (n) => { const t = F.ticket(`demo-${n}`); const a = F.approve(t, 5); const m = F.say(t, 4, `Approved by act ${a}: go`, { kind: 'ruling', kit: true }); return { t, a, m }; };
    const [wrong, later] = ['11-wrong', '12-later'].map(cut);
    F.merged(F.ticket('demo-13-merged'), 3);
    // and one whose act and message both land after the reading: this tick knows of neither, and keeps it listed
    const early = { t: F.ticket('demo-14-early'), a: 'a-20261228-000000002-supervisor', m: 'm-20261228-000000003-supervisor' };
    write(begun, JSON.stringify([wrong, later, early].map(({ t, a }) => ({ ticket: t, act: a }))));
    let n = 0;
    const lands = (by, type, body) => JSON.stringify({ v: 1, id: `${type === 'act' ? 'a' : 'm'}-20261228-000000001-${by}`, op: 'new', at: new Date(Date.now() + 1000 + n++).toISOString(), by, type, ...body });
    const lines = path.join(F.base, 'lands'), did = path.join(F.base, 'did'), trace = path.join(F.base, 'folds'), month = new Date().toISOString().slice(0, 7);
    write(`${lines}-o`, `${lands('owner', 'act', { op: 'set', id: wrong.a, corrected: { reason: 'no' } })}\n`);
    write(`${lines}-s`, `${lands('supervisor', 'message', { to: 'plan-demo', kind: 'info', text: 'about that one', re: null, sha: null, ticket: later.t })}\n${
      lands('supervisor', 'act', { id: early.a, class: 'approve-spec', what: 'approved', rung: 1, refs: [early.t], reversible: true, selfcheck: { draft: DRAFT } })}\n${
      lands('supervisor', 'message', { id: early.m, to: early.t, kind: 'ruling', text: `Approved by act ${early.a}: go`, re: null, sha: null, ticket: early.t, kit: true })}\n`);
    const log = path.join(F.root, RUN, 'log');
    const first = F.tick({ ...tmuxShim(F, `if [ -s ${JSON.stringify(trace)} ] && [ ! -e ${JSON.stringify(did)} ]; then : > ${JSON.stringify(did)}; cat ${JSON.stringify(`${lines}-o`)} >> ${JSON.stringify(path.join(log, `owner-${month}.jsonl`))}; cat ${JSON.stringify(`${lines}-s`)} >> ${JSON.stringify(path.join(log, `supervisor-${month}.jsonl`))}; fi`), DEVTEAM_TEST_FOLD_TRACE: trace }).stderr;
    assert.ok(fs.existsSync(did), 'the lines landed while the tick ran');
    assert.equal(F.told('demo-13-merged').length, 1, 'the merge is sent');
    assert.ok(!first.includes(`${wrong.m} recorded`), 'corrected after the reading');
    assert.ok(!first.includes(`${later.m} recorded`), 'left for the next tick');
    const next = F.tick().stderr;
    assert.ok(next.includes(`${later.m} recorded`), 'which delivers it');
    assert.ok(!next.includes(`${wrong.m} recorded`), 'and not the corrected one');
    assert.ok(next.includes(`${early.m} recorded`), 'and the one it had not read yet');
  } finally { F.done(); }
});

test('A11 how long the lock is kept: while its holder lives, however old it is; not once its holder is gone; for 120 s when its holder can\'t be read', () => {
  const F = project('after-lock');
  try {
    const lock = path.join(F.root, RUN, 'after-acts.lock'), holder = path.join(lock, 'holder');
    let n = 0;
    // a tick beside a lock that many minutes old, with that in its holder file (null: no file): the
    // messages it sent a worker who is owed one
    const beside = (minutes, text) => {
      const t = F.ticket(`demo-0${++n}-a`);
      F.approve(t, 5);
      fs.mkdirSync(lock, { recursive: true });
      if (text !== null) write(holder, text);
      const at = new Date(Date.now() - minutes * MIN);
      fs.utimesSync(lock, at, at);
      F.tick();
      return F.told(t).length;
    };
    const gone = spawnSync('true').pid;
    assert.equal(beside(1, JSON.stringify({ pid: gone, start: '1' })), 1, 'a holder that is gone: broken at once');
    assert.equal(beside(1, '{"pid":'), 0, "a holder that can't be read: kept for its 120 s");
    fs.rmSync(lock, { recursive: true });
    assert.equal(beside(3, '{"pid":'), 1, "a holder that can't be read: broken past 120 s");
    assert.equal(beside(3, null), 1, 'a lock with no holder in it: broken past 120 s');
    // held by a process that lives: this one
    const start = fs.existsSync('/proc/self/stat') ? fs.readFileSync('/proc/self/stat', 'utf8').split(') ').pop().split(' ')[19] : null;
    const live = JSON.stringify({ pid: process.pid, start });
    for (const minutes of [3, 24 * 60]) {
      assert.equal(beside(minutes, live), 0, `a holder that lives: kept ${minutes} minutes on`);
      assert.equal(fs.readFileSync(holder, 'utf8'), live, 'and still its own');
    }
  } finally { F.done(); }
});

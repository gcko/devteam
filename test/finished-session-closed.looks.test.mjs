// How the minute tick closes a finished worker's session (kit-2159): it looks twice, the second time under the
// session's launch lock and its pane's typing lock, and anything new in between leaves the session open. A busy
// lock leaves it for the next tick. A close cut short is finished by the next tick, at most three close in one, none is
// begun in a tick 90 s old, and one still open a day after its done is told to the supervisor, once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux, REAL_GIT, until, write } from './lib/kit.mjs';
import { FOOT, IDLE, RULE } from './lib/kit-1205-suspend-idle-sessions.mjs';
import { finished, LANDED } from './lib/finished-session-fixture.mjs';

const skip = hasTmux ? false : 'no tmux';
const DAY = 24 * 60;

test('L1 a start, a phase, a message or new output that comes between the two looks leaves the session open, with no act', { skip }, () => {
  const F = finished('finished-between');
  try {
    let n = 0;
    const lands = (by, type, body) => { const f = path.join(F.runDir, 'log', by === 'supervisor' ? `supervisor-${new Date().toISOString().slice(0, 7)}.jsonl` : `${by}.jsonl`); const l = path.join(F.base, `line${++n}`); write(l, `${JSON.stringify({ v: 1, id: `${type === 'act' ? 'a' : type === 'message' ? 'm' : 'h'}-20261228-00000000${n}-${by}`, op: 'new', at: new Date(Date.now() + 1000 * n).toISOString(), by, type, ...body })}\n`); return `cat ${JSON.stringify(l)} >> ${JSON.stringify(f)}`; };
    const id = 'demo-01-a';
    F.worker(id);
    const between = {
      // a start of an older kit's, whose act names no ticket in its refs
      'a start': () => lands('supervisor', 'act', { class: 'worker-slots', what: `resumed worker ${id} in ${F.session}:${id}`, refs: [], reversible: true }),
      'a phase': () => lands(id, 'phase', { from: 'done', to: 'build' }),
      'a message to it': () => lands('supervisor', 'message', { to: id, kind: 'info', text: 'one more thing', re: null, sha: null, ticket: null }),
      'a message from a planner': () => lands('plan-demo', 'message', { to: id, kind: 'info', text: 'one more thing', re: null, sha: null, ticket: null }).replace(/plan-demo\.jsonl/, `plan-demo-${new Date().toISOString().slice(0, 7)}.jsonl`),
      'new output': () => `echo 0 > ${JSON.stringify(path.join(F.base, 'ages', id))}`,
      'an uncommitted file': () => `echo new > ${JSON.stringify(path.join(F.at(id), 'new.txt'))}`,
      'a commit': () => `git -C ${JSON.stringify(F.at(id))} -c user.email=t@t -c user.name=t commit -q --allow-empty -m more`,
    };
    const keep = path.join(F.base, 'log-kept');
    fs.cpSync(path.join(F.runDir, 'log'), keep, { recursive: true });
    for (const [what, sh] of Object.entries(between)) {
      F.tick({ hooks: [F.on(F.SECOND, sh())] });
      assert.ok(F.open(id), `${what}: its window stays`);
      assert.deepEqual(F.ended(id), [], `${what}: no act`);
      // as it was before
      fs.rmSync(path.join(F.runDir, 'log'), { recursive: true }); fs.cpSync(keep, path.join(F.runDir, 'log'), { recursive: true });
      fs.rmSync(path.join(F.base, 'ages', id), { force: true }); fs.rmSync(path.join(F.at(id), 'new.txt'), { force: true });
      F.g(['reset', '-q', '--hard', `${F.g(['rev-parse', 'main^2'])}`], F.at(id));
    }
    // while its previews are stopped, which can wait for a record's lock: a message, or 5 seconds gone
    for (const [what, sh] of [['a message', lands('supervisor', 'message', { to: id, kind: 'info', text: 'one more thing', re: null, sha: null, ticket: null })], ['5 seconds', F.TOOK]]) {
      F.preview(id, 'amber-fox');
      F.tick({ hooks: [F.on('"kill-window -t @"*', sh)] });
      assert.ok(F.open(id), `${what}, its previews stopping: its window stays`);
      assert.deepEqual(F.ended(id), [], `${what}, its previews stopping: no act`);
      fs.rmSync(path.join(F.runDir, 'log'), { recursive: true }); fs.cpSync(keep, path.join(F.runDir, 'log'), { recursive: true });
    }
    // a line about another ticket stops nothing
    F.tick({ hooks: [F.on(F.SECOND, lands('supervisor', 'message', { to: 'plan-demo', kind: 'info', text: 'elsewhere', re: null, sha: null, ticket: null }))] });
    assert.deepEqual(F.ended(id), [`ended worker ${id}: ${LANDED}`], 'a line about something else: it closes');
    assert.ok(!F.open(id));
  } finally { F.done(); }
});

// a wait of 40 seconds at most, so a stuck case fails with its name before CI ends the file
const within = (f, what) => { const end = Date.now() + 40000; return until(() => f() || (Date.now() > end && assert.fail(`40 seconds waiting for ${what}`)), what); };
test('L1 what comes to its window between the two looks leaves the session open, with no act: a pane, a client, a line of the owner\'s, a held or a typed line, half a line, work, or being the last window', { skip }, async () => {
  const F = finished('finished-pane');
  const id = 'demo-01-a', q = JSON.stringify, w = F.window(id);
  try {
    F.worker(id, { open: false });
    // an agent that on USR1 starts work of its own, and on USR2 has half a line typed at its prompt
    const agent = path.join(F.base, 'agent.cjs'), draft = ['● Done.', '', RULE, '❯ half a thought', RULE, FOOT];
    write(agent, `const say = (l) => console.log('\\x1b[2J\\x1b[H' + l.join('\\n')); say(${q(IDLE)}); let c; process.stdin.setRawMode(true); process.stdin.resume();
process.on('SIGUSR1', () => { c = require('child_process').spawn('sleep', ['3600'], { stdio: 'ignore' }); }); process.on('SIGUSR2', () => say(${q(draft)})); process.on('SIGHUP', () => { c?.kill(); process.exit(); }); process.on('SIGWINCH', () => { c?.kill(); say(${q(IDLE)}); });\n`);
    const window = () => { F.tmux('new-window', '-d', '-t', `=${F.session}:`, '-n', id, '-c', F.at(id), `exec ${process.execPath} ${agent}`); return within(() => F.tmux('capture-pane', '-p', '-t', w).includes('bypass'), 'the agent is drawn'); };
    await window();
    const pid = () => F.tmux('display-message', '-p', '-t', w, '#{pane_pid}');
    const real = (args) => `env PATH=${q(process.env.PATH)} tmux ${args}`;
    const wait = (cond) => `n=0; until ${cond} || [ $n -ge 100 ]; do n=$((n+1)); sleep 0.1; done`;
    const held = path.join(F.runDir, 'held', encodeURIComponent(`${F.session}:${id}`)), sent = path.join(F.runDir, 'sent', `${encodeURIComponent(`${F.session}:${id}`)}.json`);
    const file = (name, body) => { const f = path.join(F.base, name); write(f, JSON.stringify(body)); return f; };
    const now = new Date().toISOString();
    const cases = {
      'a second pane': [real(`split-window -d -t ${q(w)} 'exec sleep 3600'`), () => F.tmux('kill-pane', '-t', `${w}.1`)],
      'a client at it': [`(sleep 60 | ${real(`-C attach -t ${q(w)}`)}) >/dev/null 2>&1 & ${wait(`${real(`list-clients -t ${q(`=${F.session}`)}`)} | grep -q .`)}`, () => F.tmux('detach-client', '-s', `=${F.session}`)],
      "a line of the owner's": [`${real(`set-option -p -t ${q(w)} @devteam-owner-floor "$(date +%s)000 open"`)}`, () => F.tmux('set-option', '-p', '-u', '-t', w, '@devteam-owner-floor')],
      'a held line': [`mkdir -p ${q(held)}; cp ${q(file('held.json', { line: 'go', target: w, at: now }))} ${q(path.join(held, `${String(Date.now()).padStart(15, '0')}-00000001-00001.json`))}`, () => { fs.rmSync(held, { recursive: true, force: true }); fs.rmSync(sent, { force: true }); }],
      'a line the kit typed': [`mkdir -p ${q(path.dirname(sent))}; cp ${q(file('sent.json', { text: 'go', at: now }))} ${q(sent)}`, () => fs.rmSync(sent, { force: true })],
      'the other window gone': [real(`kill-window -t ${q(F.window('dashboard'))}`), () => F.tmux('new-window', '-d', '-t', `=${F.session}:`, '-n', 'dashboard', 'sleep 3600')],
      'work of its own': [() => `kill -USR1 ${pid()}; ${wait(`pgrep -P ${pid()} >/dev/null`)}`, () => process.kill(Number(pid()), 'SIGWINCH')],
      'half a line at its prompt': [() => `kill -USR2 ${pid()}; ${wait(`${real(`capture-pane -p -t ${q(w)}`)} | grep -q 'half a thought'`)}`, () => process.kill(Number(pid()), 'SIGWINCH')],
    };
    const idle = () => F.tmux('capture-pane', '-p', '-t', w).includes('❯') && !F.tmux('capture-pane', '-p', '-t', w).includes('half');
    for (const [what, [sh, undo]] of Object.entries(cases)) {
      F.tick({ hooks: [F.on(F.SECOND, typeof sh === 'function' ? sh() : sh)] });
      assert.ok(F.open(id), `${what}: its window stays`);
      assert.deepEqual(F.ended(id), [], `${what}: no act`);
      undo();
      await within(idle, `${what}: as it was`);
    }
    F.tick();
    assert.ok(!F.open(id), 'with none of them it closes');
  } finally { F.done(); }
});

test('L2 a busy lock, the launch\'s or the typing one, leaves it for the next tick; so does a slow second look', { skip }, async () => {
  const F = finished('finished-busy');
  const id = 'demo-01-a';
  let holder;
  try {
    F.worker(id);
    // a start under way: its launch lock, kept fresh by one process, so that none is left to make it again once it is gone
    const launch = path.join(F.runDir, `launch-${id}.lock`);
    holder = spawn(process.execPath, ['-e', `const fs = require('fs'), f = ${JSON.stringify(launch)}; setInterval(() => { fs.mkdirSync(f, { recursive: true }); fs.utimesSync(f, new Date(), new Date()); }, 200);`], { stdio: 'ignore' });
    await until(() => fs.existsSync(launch), 'the launch lock is held');
    F.tick();
    const over = new Promise((done) => { holder.once('exit', done); });
    holder.kill('SIGKILL'); await over; fs.rmSync(launch, { recursive: true, force: true });
    assert.ok(F.open(id), 'a start of it holds the launch lock');
    // a line being typed: the pane's typing lock, this process's
    const typing = path.join(F.runDir, `type-lock-${F.tmux('display-message', '-p', '-t', F.window(id), '#{pane_id}')}`);
    write(typing, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'test' }));
    const fresh = new Date(Date.now() + 50000);
    fs.utimesSync(typing, fresh, fresh);
    F.tick();
    assert.ok(F.open(id), 'a line is being typed into it');
    fs.rmSync(typing);
    // a second look that takes over 5 seconds: at 10, a kit without the hold takes the launch lock over
    F.tick({ hooks: [F.on(F.SECOND, F.TOOK)] });
    assert.ok(F.open(id), 'the last look was slow');
    // the typing lock's own read of the pane fails: it would be run with no lock
    F.tick({ hooks: [F.always("'display -p -t %'*' #{pane_id}'", 'exit 1')] });
    assert.ok(F.open(id), 'its typing lock could not be taken');
    assert.deepEqual(F.ended(id), []);
    F.tick();
    assert.ok(!F.open(id), 'the next tick closes it');
  } finally { holder?.kill('SIGKILL'); F.done(); }
});

test('L3 the slow reads run with no lock held: under a launch lock git is asked only for the worktree\'s state, and the log is not folded, also after a close before it', { skip }, () => {
  const F = finished('finished-slow');
  const ids = ['demo-01-a', 'demo-02-b'];
  try {
    for (const id of ids) F.worker(id);
    const calls = path.join(F.base, 'git-calls'), folds = path.join(F.base, 'folds'), at = path.join(F.base, 'folds-at'), dir = path.join(F.base, 'git-shim');
    write(path.join(dir, 'git'), `#!/bin/sh\nl=free; for d in ${JSON.stringify(F.runDir)}/launch-*.lock; do [ -d "$d" ] && l=held; done\necho "$l $*" >> ${JSON.stringify(calls)}\nexec ${REAL_GIT} "$@"\n`);
    fs.chmodSync(path.join(dir, 'git'), 0o755);
    const count = (when) => `echo "${when} $(cat ${JSON.stringify(folds)} | wc -l)" >> ${JSON.stringify(at)}`;
    const before = process.env.PATH;
    process.env.PATH = `${dir}${path.delimiter}${before}`;
    try { F.tick({ hooks: [F.always(F.SECOND, count('look')), F.always('"kill-window"*', count('close'))], DEVTEAM_TEST_FOLD_TRACE: folds }); } finally { process.env.PATH = before; }
    assert.deepEqual(ids.filter(F.open), [], 'both closed');
    const counts = fs.readFileSync(at, 'utf8').trim().split('\n').map((l) => l.split(' '));
    assert.deepEqual(counts.map(([when]) => when), ['look', 'close', 'look', 'close']);
    for (const i of [0, 2]) assert.equal(counts[i + 1][1], counts[i][1], `no fold under the lock of the ${i ? 'second' : 'first'}`);
    const asked = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean);
    const held = asked.filter((l) => l.startsWith('held ')).map((l) => (/ status --porcelain/.test(l) ? 'status' : /rev-parse HEAD$/.test(l) ? 'head' : /--git-common-dir$/.test(l) ? 'which repo' : /symbolic-ref -q HEAD$|cat-file --batch$/.test(l) ? 'the save' : l));
    assert.deepEqual([...new Set(held)].filter((l) => l !== 'which repo').sort(), ['head', 'status', 'the save'], 'under the lock');
    for (const slow of [/--first-parent/, /for-each-ref/]) assert.ok(asked.some((l) => l.startsWith('free ') && slow.test(l)), `${slow} with no lock held`);
  } finally { F.done(); }
});

test('L4 a close tmux did not make, or a tick killed between the act and the close, is finished by the next tick, with no second act', { skip }, () => {
  const F = finished('finished-cut');
  try {
    F.worker('demo-01-a');
    F.tick({ hooks: [F.on('"kill-window"*', 'exit 1')] });
    assert.ok(F.open('demo-01-a'), 'tmux refused');
    assert.equal(F.ended('demo-01-a').length, 1, 'the act is logged');
    F.tick();
    assert.ok(!F.open('demo-01-a'), 'the next tick closes it');
    assert.equal(F.ended('demo-01-a').length, 1, 'with no second act');
    F.worker('demo-02-b');
    const cut = F.on('"kill-window"*', 'kill -9 $PPID; exit 1');
    assert.throws(() => F.tick({ hooks: [cut] }));
    assert.ok(F.open('demo-02-b') && F.ended('demo-02-b').length === 1, 'killed after the act');
    F.tick();
    assert.ok(!F.open('demo-02-b'), 'the next tick closes it');
    assert.equal(F.ended('demo-02-b').length, 1);
  } finally { F.done(); }
});

test('L5 at most three close in a tick, none is begun once it is 90 seconds old, the looks leave time to close, and it starts at any of them', { skip }, () => {
  const F = finished('finished-many');
  try {
    const ids = [1, 2, 3, 4, 5].map((n) => `demo-0${n}-x`);
    for (const id of ids) F.worker(id);
    const C = F.C, left = () => ids.filter(F.open), older = (by) => `echo $(($(cat ${JSON.stringify(C.age)}) + ${by})) > ${JSON.stringify(C.age)}`;
    C.tick(91);
    assert.deepEqual(left(), ids, 'a tick 91 seconds old begins none');
    // each first look takes 6 seconds: a second one would leave no time
    C.tick(80, { hooks: [F.always('"list-panes -t ="*"#{pane_id}"', older(6))] });
    assert.deepEqual(left(), ids.slice(1), 'the looks stop at half the time left, and what is ready closes');
    C.tick(70, { first: 0.99, hooks: [F.on('"kill-window"*', older(21))] });
    assert.deepEqual(left(), ids.slice(1, 4), 'one begun at 70, the last of them first, and none at 91');
    F.worker('demo-06-x');
    ids.push('demo-06-x');
    C.tick(10);
    assert.equal(left().length, 1, 'three in one tick');
    C.tick(10);
    assert.deepEqual(left(), []);
    for (const id of ids) assert.equal(F.ended(id).length, 1, id);
  } finally { F.done(); }
});

test('L6 one still open a day after its done: the supervisor is told which check kept it, once for each done', { skip }, () => {
  const F = finished('finished-late');
  try {
    const old = { started: DAY + 180, merged: DAY + 120 };
    const dirty = (id) => write(path.join(F.at(id), 'notes.txt'), 'not committed\n');
    F.worker('demo-01-a', { ...old, done: DAY + 60 }); dirty('demo-01-a');
    F.worker('demo-02-young', { ...old, done: DAY - 60 }); dirty('demo-02-young');
    // started again 20 minutes ago, after a done two days old: its day runs from the start
    F.worker('demo-03-again', { started: 2 * DAY + 180, merged: 2 * DAY + 120, done: 2 * DAY });
    F.put('supervisor', 'act', { class: 'worker-slots', what: `resumed worker demo-03-again in ${F.session}:demo-03-again`, refs: ['demo-03-again'], reversible: true }, 20);
    F.worker('demo-04-unmerged', { ...old, merged: null, done: DAY + 30 });
    const done = (id) => F.log('phase').filter((p) => p.by === id && p.to === 'done').pop().id;
    const C = F.C, tick = () => C.tick(10);
    tick(); tick(); tick();
    const [first, second, ...more] = F.told();
    assert.deepEqual(more, [], 'one message for each, and none for the young one or the one started again');
    assert.equal(first?.kind, 'info', 'the supervisor is told');
    for (const part of ['demo-01-a', done('demo-01-a'), 'has uncommitted changes']) assert.ok(first.text.includes(part), `${part} in ${first.text}`);
    for (const part of [done('demo-04-unmerged'), 'its ticket is not merged']) assert.ok(second.text.includes(part), `${part} in ${second.text}`);
    // a done of its own later, itself a day old: told again
    F.phase('demo-01-a', 'done', DAY + 10);
    tick(); tick();
    assert.equal(F.told().length, 3, 'told of the new done, once');
    assert.ok(F.told()[2].text.includes(done('demo-01-a')));
    // a tick that never has the time says so too
    F.phase('demo-01-a', 'done', DAY + 5);
    C.tick(91);
    assert.match(F.told()[3]?.text ?? '', /the tick had no time left/);
    // one that closes is not reported, though its tick ran out
    F.worker('demo-05-closes', { ...old, done: DAY + 30 });
    C.tick(80, { first: 0.99, hooks: [F.on('"kill-window"*', 'exit 1')] });
    assert.ok(F.open('demo-05-closes'), 'its act saved, its window not closed');
    C.tick(80, { first: 0.99, hooks: [F.on('"kill-window"*', `echo 95 > ${JSON.stringify(C.age)}`)] });
    assert.ok(!F.open('demo-05-closes'));
    assert.equal(F.told().length, 4, 'nothing more');
    F.worker('demo-06-gone', { ...old, done: DAY + 40 });
    F.g(['worktree', 'remove', '--force', F.at('demo-06-gone')]);
    tick();
    assert.ok(F.open('demo-06-gone'));
    assert.match(F.told()[4]?.text ?? '', /demo-06-gone.*its worktree is gone/);
    // the longest id and a long reason: still one message
    const long = `demo-07-${'x'.repeat(72)}`;
    F.worker(long, { ...old, done: DAY + 40 });
    fs.appendFileSync(C.preload, `const real = fs.existsSync; fs.existsSync = (f) => { if (f === ${JSON.stringify(F.at(long))}) throw new Error('y'.repeat(300)); return real(f); };\n`);
    tick();
    assert.ok(F.told()[5]?.text.includes(done(long)), 'told of the long one too');
  } finally { F.done(); }
});

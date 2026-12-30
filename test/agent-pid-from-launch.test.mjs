// Each session's record holds the process its agent runs in, never a launcher's, for sessionBounds
// (kit-2279): agentHook (responder.mjs) puts a session-start hook in an agent's start, the hook runs
// agent-here, and agentRecord (sessions.mjs) keeps and reads the record. Stand-in agents behind a
// launcher that stays, started by the kit's own commands in real terminals. That the real Claude Code
// and Codex run such a hook themselves, so its $PPID is the agent, was recorded for the ticket.
// Run: node --test test/agent-pid-from-launch.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux, until, write } from './lib/kit.mjs';
import { CLAUDE_RESUME, fixture, OFF, STUB_SHELL } from './lib/recovery-fixture.mjs';
import * as sessions from '../docs/devteam/scripts/lib/sessions.mjs';
import { HARNESSES } from '../docs/devteam/scripts/lib/harness.mjs';
import { sessionBounds } from '../docs/devteam/scripts/lib/hub/memory.mjs';

const agentRecord = { live: (run, procs = table()) => { assert.ok(sessions.agentRecord, 'lib/sessions.mjs has no agentRecord'); return sessions.agentRecord.live(run, procs); } };

const linux = process.platform === 'linux';
const canRun = linux && hasTmux;
const BIN = path.dirname(STUB_SHELL);
const SEEN = path.join(BIN, 'seen.jsonl');
const seen = () => (fs.existsSync(SEEN) ? fs.readFileSync(SEEN, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const statOf = (pid) => { try { const t = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); const f = t.slice(t.lastIndexOf(')') + 2).split(' '); return { ppid: Number(f[1]), start: f[19] }; } catch { return null; } };
// a number, as the hub's table has it
const startOf = (pid) => Number(statOf(pid)?.start) || null;
const gone = (pid) => until(() => startOf(pid) === null || /^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8')), `${pid} to end`);
const started = [];
// nothing of this file's outlives it: what it started is ended, and a stand-in it didn't know of fails it
const standIns = () => fs.readdirSync('/proc').filter((p) => { try { return /^\d+$/.test(p) && fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0')[1] === AGENT; } catch { return false; } }).map(Number);
after(async () => {
  if (!linux) return;
  for (const { pid, start } of started) if (startOf(pid) === start) try { process.kill(pid, 'SIGKILL'); } catch {}
  for (let n = 0; n < 50 && standIns().length; n++) await new Promise((r) => setTimeout(r, 100));
  const left = standIns();
  for (const p of left) try { process.kill(p, 'SIGKILL'); } catch {}
  assert.deepEqual(left, [], 'no stand-in outlives the test');
});

// The stand-in: says who it is, runs the session-start hook it was given through a shell of its own
// with CLAUDE_PID as Claude Code sets it, and lives on. SIGUSR1: it starts a job. SIGUSR2: it starts
// itself again under itself. SIGALRM: a script of its own starts an agent, as claude -p in a loop would,
// or, with the file exact there, by the session's own whole command.
const AGENT = path.join(BIN, 'agent.cjs');
write(AGENT, `const fs = require('fs'), path = require('path'), cp = require('child_process'), crypto = require('crypto');
const args = process.argv.slice(3), which = process.argv[2];
const say = (o) => fs.appendFileSync(${JSON.stringify(SEEN)}, JSON.stringify({ which, pid: process.pid, ppid: process.ppid, cwd: process.cwd(), ...o }) + '\\n');
const hookOf = () => {
  if (which === 'claude') { const i = args.indexOf('--settings'); return i < 0 ? null : JSON.parse(fs.readFileSync(args[i + 1], 'utf8')).hooks.SessionStart?.[0].hooks[0].command; }
  const c = args.find((a) => a.startsWith('hooks.SessionStart='));
  const command = c && JSON.parse(/command=("(?:[^"\\\\]|\\\\.)*")/.exec(c)[1]);
  return command ? { command, hash: 'sha256:' + crypto.createHash('sha256').update(command).digest('hex') } : null;
};
if (args[0] === 'app-server') {
  // Codex's: it answers while its input is open, and ends with it
  let b = '';
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('data', (d) => { b += d; if (b.includes('hooks/list')) { b = ''; const h = hookOf(); setTimeout(() => console.log(JSON.stringify({ id: 2, result: { data: [{ hooks: h ? [{ key: 'k:0', source: 'sessionFlags', command: h.command, currentHash: h.hash }] : [] }] } })), 50); } });
} else {
  let hook = hookOf();
  // a hook it isn't told to trust is not run
  if (which === 'codex' && hook) hook = args.includes('hooks.state={"k:0"={trusted_hash="' + hook.hash + '"}}') ? hook.command : null;
  const env = { ...process.env, ...(which === 'claude' ? { CLAUDE_PID: String(process.pid) } : {}) };
  // its report is lost, or still to come
  const lost = process.env.STANDIN_CHILD && fs.existsSync(path.join(${JSON.stringify(BIN)}, 'lose'));
  const done = () => say({ hook: !!hook, child: !!process.env.STANDIN_CHILD });
  if (hook && !lost) cp.spawn('/bin/sh', ['-c', hook], { env, stdio: ['pipe', 'pipe', 'pipe'] }).on('close', done); else done();
  process.on('SIGUSR1', () => { const j = cp.spawn('/bin/sleep', ['600']); say({ job: j.pid }); });
  process.on('SIGUSR2', () => cp.spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, STANDIN_CHILD: '1' } }));
  process.on('SIGALRM', () => cp.spawn('/bin/sh', ['-c', process.execPath + ' ' + process.argv[1] + ' claude' + (fs.existsSync(${JSON.stringify(path.join(BIN, 'exact'))}) ? args.map((a) => " '" + a.replaceAll("'", "'\\\\''") + "'").join('') : '') + '; :'], { stdio: 'inherit', env: { ...process.env, STANDIN_CHILD: '1' } }));
  setInterval(() => {}, 1000);
}
`);
// the launcher each agent is started by, which stays: a shim that starts the real one as its child
for (const name of ['claude', 'codex']) { write(path.join(BIN, name), `#!/bin/sh\n${process.execPath} ${AGENT} ${name} "$@"\nexit $?\n`); fs.chmodSync(path.join(BIN, name), 0o755); }

const runOf = (F) => path.join(F.root, 'docs/devteam/run');
const files = (F) => { try { return fs.readdirSync(path.join(runOf(F), 'agent/pids')).sort(); } catch { return []; } };
// what f starts: the agent it brings up, once its hook has ended
async function agentOf(f, what) {
  const n = seen().length;
  const said = f();
  await until(() => seen().slice(n).some((s) => 'hook' in s), `${what}: ${said ?? ''}`);
  const a = seen().slice(n).find((s) => 'hook' in s);
  const me = { ...a, start: startOf(a.pid) };
  started.push(me);
  return me;
}
const signal = async (a, sig, key) => { const n = seen().length; process.kill(a.pid, sig); await until(() => seen().slice(n).some((s) => key in s), `${key} after ${sig}`); const s = seen().slice(n).find((x) => key in x); const pid = key === 'job' ? s.job : s.pid; started.push({ pid, start: startOf(pid) }); return { ...s, pid, start: startOf(pid) }; };
const resume = (F, id) => () => { const r = F.run(['worker', id, '--resume'], OFF); return r.stdout + r.stderr; };
// the machine's processes, as the hub would read them
function table() {
  return fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).flatMap((p) => {
    const s = statOf(p);
    if (!s) return [];
    let words = null, env = null;
    try { words = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0').filter(Boolean); env = sessionBounds.env(fs.readFileSync(`/proc/${p}/environ`, 'utf8')); } catch {}
    return [{ pid: Number(p), ppid: s.ppid, start: Number(s.start), words, env, cwd: null, memory: 1 }];
  });
}
// one look: who is what, from one table; before: the look before it
function bounds(F, before) {
  const procs = table(), agents = agentRecord.live(runOf(F), procs);
  const owners = sessionBounds.owner(procs, { roots: [{ root: fs.realpathSync(F.root), name: path.basename(F.root) }], agents, before: before?.owners });
  const sessions = [...sessionBounds.sessions(procs, owners).values()];
  // whose: the session a process is in, and whether it is that session's agent; known: a session's agents
  return { owners, agents, whose: (pid) => { const e = owners.get(pid); return [e?.name, !!e?.agent]; }, session: (name) => sessions.find((s) => s.name === name), known: (name) => sessions.find((s) => s.name === name)?.agents.slice().sort() };
}
const sorted = (...list) => list.sort();
const isAgent = (F, name, a) => assert.deepEqual(agentRecord.live(runOf(F)).filter((r) => r.name === name), [{ name, pid: a.pid, start: a.start }]);

test('an agent the kit has no hook for: no record, and sessionBounds knows no agent for its session', { skip: canRun ? false : 'no tmux or no /proc' }, async () => {
  const F = fixture('apown', { resume: `${process.execPath} ${AGENT} own` });
  try {
    F.worker('demo-05-a');
    const a = await agentOf(resume(F, 'demo-05-a'), 'the owner\'s own agent');
    const job = await signal(a, 'SIGUSR1', 'job');
    assert.deepEqual(agentRecord.live(runOf(F)), []);
    const B = bounds(F);
    assert.deepEqual(B.known('demo-05-a'), []);
    for (const p of [a.pid, job.pid]) assert.deepEqual(B.whose(p), ['demo-05-a', false]);
    assert.ok(B.session('demo-05-a').processes >= 2, 'it is counted all the same');
  } finally { F.done(); }
});

test('agent-here records nothing for a process it can\'t show to be the agent', { skip: linux ? false : 'no /proc' }, () => {
  const F = fixture('aprefuse');
  const other = spawn('sleep', ['60']);
  try {
    // setsid: this test may have a terminal of its own
    const here = (args, extra) => spawnSync('setsid', ['-w', process.execPath, '-e', `const r = require('child_process').spawnSync(process.execPath, ${JSON.stringify([path.join(F.root, 'docs/devteam/scripts/devteam.mjs'), 'agent-here', ...args])}.map((a) => a.replace('SELF', process.pid)), { encoding: 'utf8' }); process.stderr.write(r.stderr); process.exitCode = r.status;`], { cwd: F.root, env: F.env(extra), encoding: 'utf8' });
    for (const [args, extra, why] of [
      [['x-1', '--pid', ''], {}, /not a process id/],
      [['x-1', '--pid', '1'], {}, /not a process id/],
      [['x-1', '--pid', '4194999'], {}, /its start time could not be read/],
      [['x-1', '--pid', String(other.pid)], {}, /it did not start this command/],
      [['x-1', '--pid', 'SELF'], { CLAUDE_PID: String(other.pid) }, /Claude Code names another process/],
      [['x-1', '--pid', 'SELF'], { CLAUDE_PID: '' }, /it has no terminal/],
    ]) {
      const r = here(args, extra);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, why);
      assert.deepEqual(files(F), []);
    }
  } finally { other.kill('SIGKILL'); F.done(); }
});

test('a record whose process has ended, or whose id is another process\'s by now, gives nothing', { skip: linux ? false : 'no /proc' }, () => {
  const run = fs.mkdtempSync(path.join(BIN, 'run-'));
  assert.deepEqual(agentRecord.live(run), [], 'no folder');
  const start = startOf(process.pid);
  for (const f of [`reused.${process.pid}.${Number(start) - 1}`, `ended.4194999.${start}`, `half.${process.pid}`, `x y.${process.pid}.${start}`, 'junk']) write(path.join(run, 'agent/pids', f), '');
  assert.deepEqual(agentRecord.live(run), []);
  write(path.join(run, 'agent/pids', `mine.${process.pid}.${start}`), '');
  assert.deepEqual(agentRecord.live(run), [{ name: 'mine', pid: process.pid, start }]);
});

test('agent-here records nothing under a wrong session name, and one file however often a session reports', { skip: canRun ? false : 'no tmux or no /proc' }, async () => {
  const F = fixture('apname');
  try {
    F.ensureSession();
    const said = path.join(F.base, 'said'), go = path.join(F.base, 'name.sh');
    const here = (n) => `'${process.execPath}' '${path.join(F.root, 'docs/devteam/scripts/devteam.mjs')}' agent-here '${n}' --pid $$ >/dev/null 2>&1; echo "exit $?" >> '${said}'`;
    write(go, [...['', 'x y', 'x.y', '../x', 'x-1', 'x-1'].map(here), `echo "end $$" >> '${said}'`, 'sleep 60'].join('\n'));
    execFileSync('tmux', ['new-window', '-d', '-t', `=${F.session}:`, '-n', 'name', '-c', F.root, `exec env -u CLAUDE_PID DEVTEAM_HOME='${fs.realpathSync(F.root)}' sh ${go}`]);
    const text = () => (fs.existsSync(said) ? fs.readFileSync(said, 'utf8') : '');
    await until(() => /^end \d+$/m.test(text()), 'every name tried');
    const pid = Number(/^end (\d+)$/m.exec(text())[1]);
    assert.deepEqual(text().match(/^exit \d+$/gm), ['exit 1', 'exit 1', 'exit 1', 'exit 1', 'exit 0', 'exit 0']);
    assert.deepEqual(files(F), [`x-1.${pid}.${startOf(pid)}`]);
  } finally { F.done(); }
});

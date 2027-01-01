// machine prune knows an OpenCode agent as it knows Claude Code and Codex: it never offers to stop one,
// nor a leaked tmux server or test run with one under it. Every process here is one this file started,
// signalled only by its exact pid (test/lib/prune-fixture.mjs); tmux only as tmux -L p.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pruneIsAgent } from '../docs/devteam/scripts/lib/machine-prune-findings.mjs';
import { pruneFixture, linux, IDLE_SH, alive, pause, waitChild, waitGone } from './lib/prune-fixture.mjs';

const hasTmux = spawnSync('tmux', ['-V'], { encoding: 'utf8' }).status === 0;

// a process that is no agent but for the one part named
const proc = (part) => ({ kind: null, comm: 'node', args: ['/usr/bin/node', '--flag'], exe: '/usr/bin/node', ...part });
const by = {
  command: (name) => proc({ comm: name }),
  'first argument': (name) => proc({ args: [name, '--flag'] }),
  'first argument, a path': (name) => proc({ args: [`/opt/agents/bin/${name}`, '--flag'] }),
  'program file': (name) => proc({ exe: `/opt/agents/bin/${name}` }),
};
// the parts by which a process of this name is taken for an agent
const knownBy = (name) => Object.keys(by).filter((k) => pruneIsAgent(by[k](name)));

test('a process named opencode is an agent, by its command, its first argument or its program file', () => {
  assert.deepEqual(knownBy('opencode'), Object.keys(by));
});
test('so is one named opencode.exe, the npm package\'s program file on Linux too', () => {
  assert.deepEqual(knownBy('opencode.exe'), Object.keys(by));
});
test('claude, codex and other programs are told as before', () => {
  for (const name of ['claude', 'claude.exe', 'codex', 'codex.exe']) assert.deepEqual(knownBy(name), Object.keys(by), name);
  for (const kind of ['agent', 'claude-other', 'claude-tool']) assert.equal(pruneIsAgent(proc({ kind })), true, kind);
  for (const name of ['node', 'sh', 'my-opencode', 'opencode-notes', 'opencode.log']) assert.deepEqual(knownBy(name), [], name);
  assert.equal(pruneIsAgent(proc({ args: ['/usr/bin/node', 'opencode'] })), false, 'the word later in the command');
  assert.equal(pruneIsAgent({ kind: null, comm: 'node', args: [], exe: null }), false, 'a process that shows no arguments and no file');
});

// a fixture with node's own file under OpenCode's two names, as it makes its claude. Its name is short: a
// tmux socket's path holds 107 characters, and a session's own temp folder takes many of them
function fixture() {
  const F = pruneFixture('oc');
  const [opencode, exe] = ['opencode', 'opencode.exe'].map((n) => { const f = path.join(path.dirname(F.claude), n); fs.linkSync(F.claude, f); return f; });
  return { ...F, opencode, exe };
}
// pid, once it is the idle program itself and no longer a shell on its way to it
function running(pid) {
  const args = () => { try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); } catch { return []; } };
  for (let i = 0; i < 400 && args()[1] !== '-e'; i++) pause(25);
  assert.equal(args()[1], '-e', `process ${pid} never became its program: ${args().join(' ')}`);
  return pid;
}
// what prune says of each leaked process ({ name: [its pid, the pid under it] }) once told to apply: the
// finding for each, those it offers to stop, and that it stopped those and left the others whole
function pruned(F, leaked, cls) {
  const r = F.prune(['--apply', '--only', cls], { DEVTEAM_PRUNE_TMUX_S: '0' });
  const found = Object.fromEntries(Object.entries(leaked).map(([n, [pid]]) => [n, r.findings.find((f) => f.pid === pid)]));
  const offered = Object.keys(leaked).filter((n) => found[n]?.safe);
  const check = () => { for (const [n, pids] of Object.entries(leaked)) if (offered.includes(n)) assert.ok(waitGone(pids[0]), `${n}: ${found[n].done}`); else assert.ok(pids.every(alive), `${n}: it and what is under it still run`); };
  return { found, offered, check };
}

test('a leaked tmux server with an opencode under it is not offered for stopping; the same one without it is', { skip: (!linux || !hasTmux) && 'needs /proc and tmux' }, () => {
  const F = fixture();
  const servers = [];
  const env = (dir) => ({ ...process.env, TMUX_TMPDIR: dir, TMUX: '' });
  const server = (n, cmd) => {
    const dir = path.join(F.tmp, `dtr-${n}`, `dt-tmux-${n}`);
    const tm = (...args) => execFileSync('tmux', ['-L', 'p', '-f', '/dev/null', ...args], { encoding: 'utf8', env: env(dir), cwd: dir }).trim();
    fs.mkdirSync(dir, { recursive: true });
    tm('new-session', '-d', '-c', dir, '-s', 's', cmd);
    servers.push(dir);
    const pids = ['#{pid}', '#{pane_pid}'].map((f) => Number(tm('display-message', '-p', f)));
    F.spawned.push(...pids);
    running(pids[1]);
    return pids;
  };
  try {
    const { found, offered, check } = pruned(F, {
      plain: server('Plain1', `exec ${process.execPath} ${IDLE_SH}`),
      opencode: server('Agent1', `exec ${F.opencode} ${IDLE_SH}`),
      // its first argument says node; its program file says what it is (before Node 24 its command does too)
      exe: server('Agent2', `exec bash -c 'exec -a node ${F.exe} ${IDLE_SH.replace(/'/g, '"')}'`),
    }, 'tmux-leak');
    assert.deepEqual(offered, ['plain']);
    for (const n of ['opencode', 'exe']) assert.match(found[n].why, /an agent runs under it/, n);
    check();
  } finally {
    for (const dir of servers) spawnSync('tmux', ['-L', 'p', 'kill-server'], { env: env(dir) });
    F.done();
  }
});

test('what a test run left with an opencode under it, or an opencode itself, is not offered for stopping; the same one without it is', { skip: !linux && 'needs /proc' }, () => {
  const F = fixture();
  // a shell the test run left, with prog under it; then the run's folder goes
  const shell = (n, prog) => {
    const run = path.join(F.tmp, `dtr-${n}`);
    const sh = F.leak(run, { prog: 'sh', args: ['-c', `${prog} ${IDLE_SH}; true`], gone: false });
    const kid = waitChild(sh);
    F.spawned.push(kid);
    running(kid);
    fs.rmSync(run, { recursive: true });
    return [sh, kid];
  };
  try {
    const { found, offered, check } = pruned(F, {
      plain: shell('Plain1', process.execPath),
      opencode: shell('Agent1', F.opencode),
      exe: shell('Agent2', F.exe),
      itself: [F.leak(path.join(F.tmp, 'dtr-Agent3'), { prog: F.opencode })],
    }, 'kit-test-leak');
    assert.deepEqual(offered, ['plain']);
    assert.deepEqual(Object.keys(found).filter((n) => found[n]), ['plain'], 'nor listed as a leaked test process');
    check();
  } finally { F.done(); }
});

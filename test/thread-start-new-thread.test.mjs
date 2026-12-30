// kit-2315: the owner's first turn in a thread made a moment ago. The accounts tick lists the turns held for
// threads' agents from disk, but looked each thread up in the log as it had read it earlier, so a thread made
// in between got "couldn't start ...: no thread t-...". The start reads the log again before it says so. A start
// that does fail leaves the turn owed: session-overdue (high) names it by its id once it is 5 minutes old.
// The fixture has its own tmux server. Run: node --test test/thread-start-new-thread.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hasTmux, threadsFixture, write } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

// inside a tmux pane TMUX names the machine's own server, and wins over the fixture's TMUX_TMPDIR
delete process.env.TMUX;
delete process.env.TMUX_PANE;
const FREEZE = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'freeze-clock.mjs')).href;
const SUP = { DEVTEAM_ROLE: 'supervisor' };
const until = async (fn, ms = 60000) => { const end = Date.now() + ms; for (;;) { const v = fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); } };

// A project whose threads each have an agent (a stand-in that logs what it is typed), and what a case reads of it
function project(t, name, setup) {
  const F = threadsFixture(name);
  t.after(() => F.done());
  const keys = path.join(F.base, 'keys.txt');
  const agent = path.join(F.base, 'bin', 'other-agent');
  write(agent, `#!/usr/bin/env node\nprocess.stdout.write('another agent\\n> ');\nprocess.stdin.on('data', (d) => { require('node:fs').appendFileSync(${JSON.stringify(keys)}, String(d)); process.stdout.write('> '); });\n`);
  fs.chmodSync(agent, 0o755);
  const file = path.join(F.old, 'docs/devteam/project/settings.md');
  const text = cliRead(fs.readFileSync, fs, file, 'utf8');
  const block = text.match(/```json devteam\s*\n([\s\S]*?)\n```/)[1];
  fs.writeFileSync(file, text.replace(block, () => JSON.stringify({ ...JSON.parse(block), owner_sessions: true, agent_command: agent, session_max_live: 3, ...setup }, null, 2)));
  F.g(['commit', '-qam', 'settings'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
  const cgroup = path.join(F.base, 'cgroup-full');
  write(path.join(cgroup, 'memory.max'), '1000000\n');
  write(path.join(cgroup, 'memory.current'), '990000\n');
  const lines = () => fs.readdirSync(F.logDir).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(F.logDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  return {
    F, lines, FULL: { DEVTEAM_CGROUP: cgroup },
    typed: () => (fs.existsSync(keys) ? cliRead(fs.readFileSync, fs, keys, 'utf8') : ''),
    notices: (T) => lines().filter((l) => l.type === 'turn' && l.thread === T && l.no_ask === 'a notice').map((l) => l.text),
    turnOf: (T) => lines().find((l) => l.type === 'turn' && l.op === 'new' && l.thread === T && l.by === 'owner'),
  };
}
const newThread = (F, words, env = {}) => { const r = F.run(F.old, ['thread', 'new', '--title', 'New', '--', words], env); assert.equal(r.status, 0, r.err); return { T: r.out.split('\n')[0], said: r.out }; };
// session-overdue as metrics reads it min minutes after the turn was written
const overdue = (F, u, min) => {
  // a process of its own: the fixture's runner keeps some started already, which would never load the clock
  const env = F.env({ ...SUP, DEVTEAM_TEST_FREEZE_AT: new Date(Date.parse(u.at) + min * 60000).toISOString() });
  const r = spawnSync(process.execPath, [`--import=${FREEZE}`, path.join(F.old, 'docs/devteam/scripts/devteam.mjs'), 'metrics', '--json'], { cwd: F.old, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).findings.filter((f) => f.kind === 'session-overdue' && f.detail.includes(u.id)).map((f) => [f.severity, f.subject]);
};

test('kit-2315: a thread made after the tick read the log has its session started by that tick, and its turn typed', { skip: !hasTmux, timeout: 200000 }, async (t) => {
  // ended before the fixture goes, however the test ends
  let tick = null;
  t.after(() => { if (tick && tick.exitCode === null) tick.kill('SIGKILL'); });
  const { F, FULL, typed, notices } = project(t, 'new-thread-race', {});
  // the tick's first tmux call after it has read the log waits here until the thread is made: 20 s or so at most,
  // under the 30 s the kit gives a tmux call, and a wait that ran out says so (late)
  const [trace, held, go, late] = ['trace', 'held', 'go', 'late'].map((x) => path.join(F.base, x));
  const tmux = spawnSync('sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).stdout.trim();
  const shim = path.join(F.base, 'shim', 'tmux');
  write(shim, `#!/bin/sh\nif [ -s '${trace}' ] && [ ! -e '${held}' ]; then : > '${held}'; i=0; while [ ! -e '${go}' ] && [ $i -lt 200 ]; do sleep 0.1; i=$((i+1)); done; [ -e '${go}' ] || : > '${late}'; fi\nexec '${tmux}' "$@"\n`);
  fs.chmodSync(shim, 0o755);
  const env = F.env({ ...SUP, DEVTEAM_TEST_FOLD_TRACE: trace });
  env.PATH = `${path.dirname(shim)}${path.delimiter}${env.PATH}`;
  tick = spawn(process.execPath, [path.join(F.old, 'docs/devteam/scripts/devteam.mjs'), 'accounts-tick'], { cwd: F.old, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  tick.stdout.on('data', (d) => { said += d; });
  tick.stderr.on('data', (d) => { said += d; });
  const ended = new Promise((r) => tick.on('close', r));
  assert.ok(await until(() => fs.existsSync(held)), `the tick read the log and stopped at its next tmux call: ${said}`);
  // no room as it is written, so the turn is held and the tick is what starts its session
  const { T, said: sent } = newThread(F, 'the first words', FULL);
  assert.match(sent, /^waits for this thread's agent: the machine's memory/m);
  write(go, '');
  assert.equal(await ended, 0, said);
  assert.ok(!fs.existsSync(late), 'the thread was made while the tick waited for it');
  assert.deepEqual(notices(T).filter((x) => /couldn't start/.test(x)), [], 'a new thread is not missing');
  assert.match(said, new RegExp(`started session-${T} for a turn that waited`));
  assert.ok(await until(() => typed().includes('the first words')), `typed: ${typed()}`);
});

test('kit-2315: a turn whose start failed is named by session-overdue (high) once it is 5 minutes old', { skip: !hasTmux, timeout: 200000 }, async (t) => {
  const { F, FULL, notices, turnOf } = project(t, 'new-thread-fails', { worktree_setup: 'exit 1' });
  await t.test('the start the owner\'s own Send makes', () => {
    const { T, said } = newThread(F, 'first words');
    assert.match(said, /not delivered: this thread's agent couldn't start \(its setup failed/);
    assert.deepEqual(overdue(F, turnOf(T), 4), [], 'not yet');
    assert.deepEqual(overdue(F, turnOf(T), 6), [['high', `session-${T}`]]);
  });
  await t.test('the start the tick makes for a turn that waited', () => {
    const { T } = newThread(F, 'first words', FULL);
    // another cause: a file where its worktree goes
    write(path.join(F.old, '.worktrees', `session-${T}`), 'a file');
    assert.equal(F.run(F.old, ['accounts-tick'], SUP).status, 0);
    assert.equal(notices(T).filter((x) => /couldn't start for your waiting message/.test(x)).length, 1, notices(T).join('\n'));
    assert.deepEqual(overdue(F, turnOf(T), 6), [['high', `session-${T}`]]);
  });
});

test('kit-2315: a thread that isn\'t in the log is still "no thread", and nothing is started for it', { skip: !hasTmux, timeout: 100000 }, (t) => {
  const { F, lines } = project(t, 'new-thread-missing', {});
  const T = 't-20260101-000000000-owner';
  const r = F.run(F.old, ['session', 'start', '--thread', T], SUP);
  assert.equal(r.status, 1, r.out);
  assert.match(r.err, new RegExp(`session start --thread ${T}: no thread ${T}$`, 'm'));
  assert.ok(!fs.existsSync(path.join(F.old, '.worktrees', `session-${T}`)), 'no worktree');
  assert.deepEqual(lines().filter((l) => l.type === 'act' && String(l.what).includes(T)), []);
});

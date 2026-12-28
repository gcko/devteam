// kit-2162: sessionsToRelaunch reads each session's last end from sessionMarks, one pass over the
// acts, where it read every act again for each session ever launched (about 46 s of a tick on a log
// with 1,233). The function itself, on a project's log, with no window up, as after a reboot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bareProject, json, write } from './lib/kit.mjs';

// It prints the sessions that come back, in order, and how many times the first act's class
// was read: every pass over the acts asks each one its class, over a copy of the list too.
const CHILD = `const lib = process.argv[2] + '/docs/devteam/scripts/lib';
const st = await import(lib + '/state.mjs');
await st.init();
const { readLog } = await import(lib + '/log-sync.mjs');
const { kitLaunchOf, sessionsToRelaunch } = await import(lib + '/accounts.mjs');
const { byType } = readLog();
let passes = 0;
const acts = byType.get('act');
acts[0] = new Proxy(acts[0], { get: (a, k, r) => { if (k === 'class') passes += 1; return Reflect.get(a, k, r); } });
const names = sessionsToRelaunch(kitLaunchOf, () => false).map((f) => f.name);
console.log(JSON.stringify({ names, passes, acts: acts.length }));
`;
const T0 = Date.parse('2026-11-01T10:00:00.000Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();

function project(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'devteam-relaunch-once-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = bareProject(base, 'once');
  // no tmux server, so every window is gone
  write(path.join(base, 'bin', 'tmux'), '#!/bin/sh\necho "no server running" >&2\nexit 1\n');
  fs.chmodSync(path.join(base, 'bin', 'tmux'), 0o755);
  write(path.join(base, 'child.mjs'), CHILD);
  let n = 0;
  const lines = new Map();
  const log = (by, min, body) => { const f = by === 'supervisor' ? 'supervisor-2026-11' : by; lines.set(f, `${lines.get(f) ?? ''}${JSON.stringify({ v: 1, id: `${body.type === 'act' ? 'a' : 'h'}-20261101-${String(++n).padStart(9, '0')}-${by}`, op: 'new', at: at(min), by, ...body })}\n`); };
  const act = (min, what) => log('supervisor', min, { type: 'act', class: 'worker-slots', what, refs: [], reversible: true });
  return {
    launch: (id, min, verb = 'made') => act(min, `${verb} worker ${id} in devteam-once:${id}`),
    end: (id, min, why = '') => act(min, `ended worker ${id}${why && `: ${why}`}`),
    suspend: (id, min) => act(min, `suspended worker ${id}: idle`),
    // what a started worker leaves: its ticket, its phase and its worktree
    started: (id, to = 'spec') => { log('supervisor', 0, { type: 'ticket', id, title: id, feature: 'demo' }); log(id, 1, { type: 'phase', from: 'starting', to }); fs.mkdirSync(path.join(root, '.worktrees', id), { recursive: true }); },
    relaunch: () => {
      for (const [f, text] of lines) write(path.join(root, 'docs/devteam/run/log', `${f}.jsonl`), text);
      const r = spawnSync(process.execPath, [path.join(base, 'child.mjs'), root], { cwd: root, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: base, PATH: `${path.join(base, 'bin')}${path.delimiter}${process.env.PATH}` } });
      assert.equal(r.status, 0, `${r.error ?? ''}${r.stderr}`);
      return json(r.stdout);
    },
  };
}

test('the passes over the acts do not grow with the sessions launched', (t) => {
  const P = project(t);
  P.started('demo-10-a');
  const upTo = (from, to) => {
    for (let i = from; i < to; i++) {
      const id = `demo-${10 + i}-a`;
      P.launch(id, 10 + i);
      if (i % 4 === 1) P.end(id, 5000 + i);
      if (i % 4 === 2) P.suspend(id, 5000 + i);
      if (i % 4 === 3) { P.end(id, 5000 + i); P.launch(id, 9000 + i, 'resumed'); }
    }
  };
  upTo(0, 8);
  const few = P.relaunch();
  upTo(8, 1000);
  const many = P.relaunch();
  assert.ok(few.acts < 20 && many.acts >= 1000, `${few.acts} acts, then ${many.acts}`);
  assert.deepEqual([few.names, many.names], [['demo-10-a'], ['demo-10-a']]);
  assert.ok(few.passes > 0, 'the passes are counted');
  assert.equal(many.passes, few.passes, `${few.passes} passes with 8 sessions, ${many.passes} with 1,000`);
});

test('which sessions come back, and their order', (t) => {
  const P = project(t);
  for (const id of ['demo-01-ended', 'demo-02-ended-why', 'demo-08-again', 'demo-04-same-moment', 'demo-05-suspended', 'demo-06-never']) P.started(id);
  P.started('demo-07-build', 'build');
  P.launch('demo-01-ended', 10); P.end('demo-01-ended', 20);
  P.launch('demo-02-ended-why', 11); P.end('demo-02-ended-why', 21, 'its worktree removed');
  P.launch('demo-08-again', 12); P.end('demo-08-again', 22); P.launch('demo-08-again', 32, 'resumed');
  P.launch('demo-04-same-moment', 23); P.end('demo-04-same-moment', 23);
  P.launch('demo-05-suspended', 14); P.suspend('demo-05-suspended', 24);
  P.launch('demo-06-never', 15);
  P.launch('demo-07-build', 40);
  // work in progress first, then the order of each one's first launch
  assert.deepEqual(P.relaunch().names, ['demo-07-build', 'demo-08-again', 'demo-06-never']);
});

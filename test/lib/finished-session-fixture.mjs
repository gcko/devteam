// What finished-session-closed.*.test.mjs share (kit-2159): workers whose ticket merged 2 hours ago and who
// logged done 30 minutes ago, each in a real worktree and an idle window, and a tick as the dashboard runs it.
// tmux says each window was last written to 901 s ago unless F.age says otherwise, so the 15 minutes tested
// are the kit's own and no test waits them out.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { json, write } from './kit.mjs';
import { fixture, tmuxShim, UNDER } from './recovery-fixture.mjs';
import { IDLE } from './kit-1205-suspend-idle-sessions.mjs';

export const RUN = 'docs/devteam/run';
export const MIN = 60000;
export const LANDED = 'landed and done, closed by the kit';
export const ago = (min) => new Date(Date.now() - min * MIN).toISOString();

export function finished(name) {
  const F = fixture(name);
  const run = path.join(F.root, RUN), ages = path.join(F.base, 'ages'), hooks = path.join(F.base, 'hooks');
  fs.mkdirSync(ages); fs.mkdirSync(hooks);
  const g = (args, cwd = F.root, env = {}) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const at = (id) => path.join(F.root, '.worktrees', id);
  const window = (id) => `=${F.session}:${id}`;
  const tmux = (...args) => execFileSync('tmux', args, { encoding: 'utf8' }).trim();
  // a line of anyone's, minutes ago; its id
  let n = 0;
  const put = (by, type, body, min = 0) => {
    const f = path.join(run, 'log', by === 'supervisor' ? 'supervisor-2026-11.jsonl' : `${by}.jsonl`);
    const id = body.id ?? `${{ act: 'a', message: 'm', phase: 'h' }[type]}-20261201-${String(++n).padStart(9, '0')}-${by}`;
    const lines = [...(fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []), JSON.stringify({ v: 1, id, op: 'new', at: ago(min), by, type, ...body })];
    // as the kit keeps a file: in the order of its lines' times
    write(f, `${lines.sort((a, b) => json(a).at.localeCompare(json(b).at)).join('\n')}\n`);
    return id;
  };
  const say = (from, to, min, text = 'hello') => put(from, 'message', { to, kind: 'info', text, re: null, sha: null, ticket: null }, min);
  const phase = (id, to, min) => put(id, 'phase', { from: 'awaiting-word', to }, min);
  // its ticket started, merged and done, the minutes ago each happened (null: never); cwd: where its window starts
  const worker = (id, { started = 180, merged = 120, done = 30, squash = false, shown = IDLE, cwd = at(id), prefix = '', open = true } = {}) => {
    put('supervisor', 'ticket', { id, title: id, feature: 'demo' }, 600);
    put('supervisor', 'act', { class: 'worker-slots', what: `made worker ${id} in ${F.session}:${id}`, refs: [id], reversible: true }, started);
    phase(id, 'build', started - 1);
    g(['worktree', 'add', '-q', '-b', `ticket/${id}`, at(id), 'main']);
    write(path.join(at(id), `work/${id}.txt`), `${id}\n`);
    g(['add', '-A'], at(id)); g(['commit', '-qm', `${id}: work`], at(id));
    if (merged !== null) {
      const when = { GIT_COMMITTER_DATE: ago(merged) };
      if (squash) { g(['merge', '-q', '--squash', `ticket/${id}`]); g(['commit', '-qm', `${id}: work (#1)`], F.root, when); } else g(['merge', '-q', '--no-ff', '-m', `Merge pull request #1 from me/ticket/${id}`, `ticket/${id}`], F.root, when);
    }
    if (done !== null) phase(id, 'done', done);
    return open ? F.agent(id, shown, cwd, { prefix }) : null;
  };
  // a preview of the worker's as preview --run leaves it: its record, and its server's window
  const preview = (id, name) => {
    tmux('new-window', '-d', '-t', `=${F.session}:`, '-n', `dev~${name}`, '-c', at(id), 'exec sleep 3600');
    const now = new Date().toISOString();
    write(path.join(run, 'previews', `${name}.json`), JSON.stringify({ name, port: 23456, project: 'p', session: id, label: '', cwd: at(id), at: now, expires: new Date(Date.now() + 86400000).toISOString(), run: { cmd: 'sleep 3600', window: tmux('display-message', '-p', '-t', `=${F.session}:dev~${name}`, '#{window_id}') } }));
  };
  const age = (id, s) => write(path.join(ages, id), String(s));
  // sh, run once, when the tick next runs a tmux command whose words match the pattern
  let hooked = 0;
  const on = (pattern, sh) => { const f = path.join(hooks, `h${++hooked}`); write(f, sh); return { pattern, f }; };
  // the same, each time
  const always = (pattern, sh) => ({ ...on(pattern, sh), always: true });
  // the second look is the first to name a window by its pane
  const SECOND = '"list-panes -t %"*';
  const shim = (...ons) => tmuxShim(F, `case "$*" in *'#{window_activity}')
  t="$4"; w=$(${JSON.stringify(process.env.PATH.split(path.delimiter).map((d) => path.join(d, 'tmux')).find((f) => fs.existsSync(f)))} display-message -p -t "$t" '#W'); s=901; [ -f ${JSON.stringify(ages)}/"$w" ] && s=$(cat ${JSON.stringify(ages)}/"$w")
  echo $(( $(date +%s) - s )); exit ;; esac
${ons.map(({ pattern, f, always: each }) => (each ? `case "$*" in ${pattern}) . ${JSON.stringify(f)} ;; esac` : `case "$*" in ${pattern}) if mv ${JSON.stringify(f)} ${JSON.stringify(`${f}.ran`)} 2>/dev/null; then . ${JSON.stringify(`${f}.ran`)}; fi ;; esac`)).join('\n')}`);
  // the tick's age and where among the sessions it starts (0 to 1), as the kit reads them, from files: 10 seconds
  // and the first unless C.tick says otherwise, so a slow box never uses a tick's time up.
  // The 5 seconds a second look may take are counted at a fifth of the real speed, or that box closes nothing; a test
  // of them adds to the count with TOOK, run by a hook. Only that count: every other time the kit reads is the real one
  const ageFile = path.join(F.base, 'age'), start = path.join(F.base, 'start'), gone = path.join(F.base, 'gone'), up = path.join(F.base, 'up.cjs');
  write(up, `const fs = require('fs'); process.uptime = () => Number(fs.readFileSync(${JSON.stringify(ageFile)}, 'utf8'));
const random = Math.random; Math.random = () => (/accounts\\.mjs|one[/]/.test(String(new Error().stack).split('\\n')[2]) ? Number(fs.readFileSync(${JSON.stringify(start)}, 'utf8')) : random());
const now = Date.now; let began; Error.stackTraceLimit = 30;
Date.now = () => { const t = now(), at = String(new Error().stack).split('\\n').slice(2);
  if (/ closeFinishedSession /.test(at[0])) return began = t;
  if (!/^ *at file:.*(accounts\\.mjs|one[/])/.test(at[0]) || !at.some((l) => / closeFinishedSession /.test(l)) || at.some((l) => / finishedSession /.test(l))) return t;
  return began + Math.floor((t - began) / 5) + Number(fs.readFileSync(${JSON.stringify(gone)}, 'utf8')); };\n`);
  const run1 = ({ hooks: ons = [], ...extra } = {}) => { const r = F.run(['accounts-tick'], { ...UNDER(F), ...shim(...ons), NODE_OPTIONS: `--require ${up}`, ...extra }); assert.equal(r.status, 0, r.stderr); for (const h of ons) if (!h.always) assert.ok(fs.existsSync(`${h.f}.ran`), `${h.pattern} was run: ${r.stderr}`); return r; };
  const tickAt = (at, { first = 0, ...o } = {}) => { write(ageFile, String(at)); write(gone, '0'); write(start, String(first)); return run1(o); };
  const tick = (o) => tickAt(10, o);
  const TOOK = `echo 5500 > ${JSON.stringify(gone)}`;
  const C = { age: ageFile, preload: up, tick: tickAt };
  const log = (type) => { const d = path.join(run, 'log'); return fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')).flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map(json)).filter((l) => l.type === type); };
  const ended = (id) => log('act').filter((a) => String(a.what).startsWith(`ended worker ${id}`)).map((a) => a.what);
  const told = () => log('message').filter((m) => m.kit === true && m.to === 'supervisor');
  const open = (id) => F.windows().includes(id);
  // another window, so that no worker's is the session's last
  F.ensureSession();
  return { ...F, g, at, window, tmux, put, say, phase, worker, preview, age, on, always, SECOND, TOOK, tick, C, log, ended, told, open, runDir: run };
}

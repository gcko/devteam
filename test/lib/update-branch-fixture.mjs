// What the update-branch*.test.mjs files share (kit-2128): a home with a linked
// repo whose records are in home, bare origins, tickets at work in their own worktrees, and the log lines
// that say a worker started, moved phase or ended.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { json, write } from './kit.mjs';
import { recordsFixture } from './multirepo-home-fixture.mjs';

export function updateFixture(name) {
  const F = recordsFixture(name);
  const { old, g, okIn, runIn, ticket } = F;
  const SUP = { DEVTEAM_ROLE: 'supervisor' };
  const as = (id) => ({ DEVTEAM_ROLE: 'worker', DEVTEAM_TICKET: id });
  const LOG = path.join(old, 'docs/devteam/run/log');
  const T0 = Date.now() - 3600000;
  let seq = 0;
  const LINES = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
  const file = (o = {}) => `${LINES.map((l, i) => o[i + 1] ?? l).join('\n')}\n`;
  const CODE = (a, b) => `const top = 1;\n\nexport function alpha() {\n  return ${a};\n}\n\nexport function beta() {\n  return ${b};\n}\n`;
  const said = (r) => `${r.err}\n${r.out}`;
  const head = (wt) => g(['rev-parse', 'HEAD'], wt);
  const originHas = (bare, id) => { const r = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/ticket/${id}`], { cwd: bare, encoding: 'utf8' }); return r.stdout.trim() || null; };
  const line = (by, o) => { const at = new Date(T0 + 1000 * ++seq); fs.appendFileSync(path.join(LOG, `${by}${by === 'supervisor' ? `-${at.toISOString().slice(0, 7)}` : ''}.jsonl`), `${JSON.stringify({ v: 1, op: 'new', id: `${o.type === 'phase' ? 'h' : 'a'}-${at.toISOString().replace(/[-:.Z]/g, '').replace('T', '-')}-${by}`, at: at.toISOString(), by, ...o })}\n`); };
  const phase = (id, to) => line(id, { type: 'phase', from: null, to });
  const slots = (what, id) => line('supervisor', { type: 'act', class: 'worker-slots', what, refs: [id], reversible: true });
  const launched = (id) => slots(`made worker ${id} in s:${id}`, id);
  const ended = (id) => slots(`ended worker ${id}: told to stop`, id);
  const suspended = (id) => slots(`suspended worker ${id}: idle`, id);
  // what is on disk and in the index, git's own files left out; paths read as bytes, for a name that is no UTF-8
  const disk = (wt) => {
    const m = {};
    const walk = (d, rel) => {
      for (const n of fs.readdirSync(d, { encoding: 'buffer' })) {
        const name = n.toString('latin1'), p = Buffer.concat([d, Buffer.from('/'), n]);
        if (name === '.git') continue;
        if (fs.lstatSync(p).isDirectory()) walk(p, `${rel}${name}/`);
        else m[rel + name] = createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 12);
      }
    };
    walk(Buffer.from(wt), '');
    return { m, head: head(wt), staged: createHash('sha1').update(g(['ls-files', '-s'], wt)).digest('hex'), merging: fs.existsSync(path.join(g(['rev-parse', '--absolute-git-dir'], wt), 'MERGE_HEAD')) };
  };
  const mainMoves = (files, co = old, branch = 'main') => { for (const [f, t] of Object.entries(files)) if (t === null) g(['rm', '-q', f], co); else write(path.join(co, f), t); g(['add', '-A'], co); g(['commit', '-qm', 'main moves'], co); g(['push', '-q', 'origin', branch], co); return head(co); };
  const commit = (wt, files, msg = 'work') => { for (const [f, t] of Object.entries(files)) write(path.join(wt, f), t); g(['add', '-A'], wt); g(['commit', '-qm', msg], wt); return head(wt); };
  // a home ticket at work on its own file, its worktree pushed, its worker launched and in build
  function start(id, files = {}, { push = true } = {}) {
    ticket(id);
    const wt = path.join(old, '.worktrees', id);
    g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/main'], old);
    commit(wt, { [`api/${id}.txt`]: 'mine\n', ...files });
    if (push) g(['push', '-q', 'origin', `ticket/${id}`], wt);
    launched(id);
    phase(id, 'build');
    return wt;
  }
  const update = (id, role = as(id), extra = {}) => runIn(old, ['update', id], role, extra);
  const messages = (id) => fs.readdirSync(LOG).flatMap((f) => fs.readFileSync(path.join(LOG, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((l) => l.type === 'message' && l.to === id);
  // a window of its own name in the project's tmux session, open until close() is called
  const window = (id) => {
    const session = okIn(old, ['settings', '--get', 'tmux_session'], SUP), tmux = (args) => spawnSync('tmux', args, { env: F.env({ TMUX: '' }), encoding: 'utf8' });
    if (tmux(['has-session', '-t', `=${session}`]).status !== 0) tmux(['new-session', '-d', '-s', session, '-n', 'dashboard', 'sleep 600']);
    tmux(['new-window', '-d', '-t', `=${session}:`, '-n', id, 'exec sleep 600']);
    return { close: () => tmux(['kill-window', '-t', `=${session}:${id}`]) };
  };
  const moveOf = (id) => json(okIn(old, ['moves', '--json'], SUP)).moves.find((m) => m.subject === `ticket:${id}`);
  mainMoves({ 'api/shared.txt': file(), 'api/code.mjs': CODE(1, 2), 'api/dir/one.txt': 'one\n', 'api/dir/two.txt': 'two\n' });

  return { ...F, SUP, as, LOG, file, CODE, said, head, originHas, phase, launched, ended, suspended, disk, window, mainMoves, commit, start, update, messages, moveOf };
}

// The tick tidies finished worktrees (supervisor.md, after a merge): observe-metrics, at most every
// 30 minutes, removes each worktree under .worktrees/ whose work is finished (a merged ticket whose
// worker logged phase done or, no session holding it, never did; a chore in main, a planner's merged plan, a final review's an hour old or
// of a merged ticket) when nothing in it is uncommitted or unpushed and no pane or process is in it.
// The branch stays, each removal is a worker-slots act, and nothing outside .worktrees/ is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture, json, write, hasTmux, sessionOf } from './lib/kit.mjs';
import { runNode } from './lib/cli.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const QUIET = { DEVTEAM_WORKTREE_QUIET_MS: '0' };

test('the tick removes finished ticket, chore, plan and review worktrees, and keeps the rest', () => {
  const F = fleetFixture('worktree-tidy');
  const { old, ok, g } = F;
  const DT = path.join(old, 'docs/devteam/scripts/devteam.mjs');
  const okIn = (cwd, args, role = {}) => { const r = runNode(DT, args, { cwd, env: F.env(role) }); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr || r.stdout}`); return r.stdout.trim(); };
  const wtRoot = path.join(old, '.worktrees');
  const at = (name) => path.join(wtRoot, name);
  const stateFile = path.join(old, 'docs/devteam/run/worktree-tidy.json');
  // a tick, due now (the 30 minutes since the last one passed)
  const tick = (extra = QUIET) => { fs.rmSync(stateFile, { force: true }); return ok(old, ['observe-metrics'], { ...SUP, ...extra }); };
  const commit = (wt, file, msg) => { write(path.join(wt, file), `${msg}\n`); g(['add', '-A'], wt); g(['commit', '-qm', msg], wt); };
  const mergeIntoMain = (branch) => { g(['merge', '-q', '--no-ff', '-m', `Merge ${branch}`, branch], old); g(['push', '-q', 'origin', 'main'], old); };
  const ticket = (id) => ok(old, ['ticket', 'add', id, '--json', JSON.stringify({ title: id, feature: 'chores', component: 'ch', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['ch/**'], done_when: ['the tidy check passes in CI'] })], SUP);
  // each kind, finished: a merged ticket whose worker logged phase done; a merged chore; a merged
  // plan branch; a final review's checkout over an hour old
  const make = {
    ticket: (n, { done = true } = {}) => {
      const id = `ch-${n}-t`;
      ticket(id);
      const wt = at(id);
      g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/main'], old);
      const W = { DEVTEAM_ROLE: 'worker', DEVTEAM_TICKET: id };
      okIn(wt, ['phase', 'build'], W);
      commit(wt, `ch/${id}.txt`, `${id}: work`);
      g(['push', '-q', 'origin', `ticket/${id}`], wt);
      mergeIntoMain(`ticket/${id}`);
      if (done) okIn(wt, ['phase', 'done'], W);
      return wt;
    },
    chore: (n) => {
      const slug = `c${n}`;
      const wt = ok(old, ['chore', 'start', slug], SUP).split('\n').pop();
      commit(wt, `notes/${slug}.md`, `chore-${slug}: notes`);
      g(['push', '-q', 'origin', `chore-${slug}`], wt);
      mergeIntoMain(`chore-${slug}`);
      return wt;
    },
    plan: (n) => {
      const wt = at(`plan-f${n}`);
      g(['worktree', 'add', '-q', '-b', `plan/f${n}`, wt, 'origin/main'], old);
      commit(wt, `notes/plan-f${n}.md`, `plan f${n}`);
      g(['push', '-q', 'origin', `plan/f${n}`], wt);
      mergeIntoMain(`plan/f${n}`);
      return wt;
    },
    review: (n, { old: aged = true } = {}) => {
      const id = `ch-${n}5-r`; // its own number: a review is matched to its ticket by component and number
      ticket(id);
      const sha = g(['rev-parse', 'origin/main'], old);
      const wt = okIn(old, ['review-worktree', id, sha, '--name', `r${n}`]).split('\n').pop();
      if (aged) { const cd = path.join(g(['rev-parse', '--path-format=absolute', '--git-dir'], wt), 'commondir'); const t = new Date(Date.now() - 2 * 3600000); fs.utimesSync(cd, t, t); }
      return wt;
    },
  };
  let sleeper = null;
  try {
    const gone = {}, kept = {};
    // finished, nothing in them: removed
    gone.ticket = make.ticket(10);
    gone.chore = make.chore(10);
    gone.plan = make.plan(10);
    gone.review = make.review(10);
    // a review of a merged ticket goes however young it is
    const mergedReview = okIn(old, ['review-worktree', 'ch-10-t', g(['rev-parse', 'origin/ticket/ch-10-t'], old)]).split('\n').pop();
    // each kind finished but dirty, with a commit on no remote, or (with tmux) with a pane in it
    for (const [kind, n0] of [['ticket', 20], ['chore', 20], ['plan', 20], ['review', 20]]) {
      kept[`${kind} dirty`] = make[kind](n0);
      write(path.join(kept[`${kind} dirty`], 'scratch.txt'), 'work in progress\n');
      kept[`${kind} unpushed`] = make[kind](n0 + 1);
      commit(kept[`${kind} unpushed`], 'later.txt', 'a commit on no remote');
      if (hasTmux) {
        kept[`${kind} window`] = make[kind](n0 + 2);
        spawnSync('tmux', ['new-session', '-d', '-s', `tidy-${kind}`, '-c', kept[`${kind} window`]], { env: F.env({}) });
      }
    }
    // a tracked file changed (not only an untracked one)
    kept['ticket modified'] = make.ticket(30);
    write(path.join(kept['ticket modified'], 'ch/ch-30-t.txt'), 'changed\n');
    // a process (not a pane) working in it
    kept['chore process'] = make.chore(30);
    sleeper = spawn('sleep', ['300'], { cwd: kept['chore process'], stdio: 'ignore' });
    // a merged ticket whose worker never logged phase done, nothing holding it: finished too
    gone['ticket never done'] = make.ticket(40, { done: false });
    // not finished: a chore or plan pushed and unmerged;
    // a fresh planner's (main's tip); a young review of an unmerged ticket
    kept['chore unmerged'] = ok(old, ['chore', 'start', 'c40'], SUP).split('\n').pop();
    commit(kept['chore unmerged'], 'notes/c40.md', 'chore-c40: open');
    g(['push', '-q', 'origin', 'chore-c40'], kept['chore unmerged']);
    kept['plan unmerged'] = at('plan-f40');
    g(['worktree', 'add', '-q', '-b', 'plan/f40', kept['plan unmerged'], 'origin/main'], old);
    commit(kept['plan unmerged'], 'notes/plan-f40.md', 'plan f40');
    g(['push', '-q', 'origin', 'plan/f40'], kept['plan unmerged']);
    kept['plan fresh'] = at('plan-f41');
    g(['worktree', 'add', '-q', '-b', 'plan/f41', kept['plan fresh'], 'origin/main'], old);
    kept['review young'] = make.review(40, { old: false });
    // a chore just started, at main's tip with nothing of its own yet, is not finished either
    kept['chore fresh'] = ok(old, ['chore', 'start', 'c41'], SUP).split('\n').pop();
    // nor a file git was told to stop looking at
    kept['ticket skip-worktree'] = make.ticket(42);
    g(['update-index', '--skip-worktree', 'ch/ch-42-t.txt'], kept['ticket skip-worktree']);
    write(path.join(kept['ticket skip-worktree'], 'ch/ch-42-t.txt'), 'hidden from status\n');
    // outside .worktrees: a finished chore's worktree elsewhere, one reached through a symlink in
    // .worktrees, and a folder there that is no worktree at all
    const outside = path.join(F.base, 'outside');
    g(['worktree', 'add', '-q', '-b', 'chore-outside', outside, 'origin/main'], old);
    const linked = path.join(F.base, 'linked');
    g(['worktree', 'add', '-q', '-b', 'chore-linked', linked, 'origin/main'], old);
    fs.symlinkSync(linked, at('chore-linked'));
    write(at('stray/keep.txt'), 'not a worktree\n');

    const said = tick();
    const lines = said.split('\n').filter((l) => l.startsWith('tidied '));
    assert.equal(lines.length, 1, `one summary line: ${said}`);
    assert.match(lines[0], /^tidied 6 finished worktree\(s\): /);
    for (const [k, wt] of Object.entries({ ...gone, 'merged review': mergedReview })) assert.ok(!fs.existsSync(wt), `${k} removed`);
    for (const [k, wt] of Object.entries(kept)) assert.ok(fs.existsSync(wt), `${k} kept`);
    for (const p of [outside, linked, at('chore-linked'), at('stray/keep.txt'), path.join(old, 'docs/devteam/scripts/devteam.mjs')]) assert.ok(fs.existsSync(p), `${p} untouched`);
    // git forgets them; every branch stays
    const listed = g(['worktree', 'list', '--porcelain'], old);
    for (const wt of Object.values(gone)) assert.ok(!listed.split('\n').includes(`worktree ${path.join(fs.realpathSync(wtRoot), path.basename(wt))}`), `${wt} pruned`);
    for (const b of ['ticket/ch-10-t', 'chore-c10', 'plan/f10']) assert.equal(g(['rev-parse', '--verify', '-q', `refs/heads/${b}`], old).length, 40, `${b} stays`);
    // each removal is an act naming the worktree and why
    const acts = json(ok(old, ['log', '--type', 'act', '--json'])).filter((a) => a.class === 'worker-slots' && a.what.startsWith('removed worktree '));
    assert.deepEqual(acts.map((a) => a.what).sort(), [
      `removed worktree .worktrees/${path.basename(gone.chore)}: chore-c10 is merged into main`,
      `removed worktree .worktrees/${path.basename(gone.review)}: a final review's checkout over an hour old`,
      `removed worktree .worktrees/${path.basename(mergedReview)}: its ticket ch-10-t is merged`,
      'removed worktree .worktrees/ch-10-t: ticket ch-10-t is merged and its worker logged phase done',
      `removed worktree .worktrees/ch-40-t: ticket ch-40-t is landed (${g(['log', '-1', '--format=%H', '--grep', '^Merge ticket/ch-40-t$', 'main'], old).slice(0, 12)}) and its worker never logged phase done`,
      'removed worktree .worktrees/plan-f10: plan/f10 is merged into main',
    ].sort());
    assert.deepEqual(acts.find((a) => a.what.includes('ch-10-t: ticket')).refs, ['ch-10-t']);

    // the pane gone and the process ended: those go on the next tick, and the rest stay
    if (hasTmux) spawnSync('tmux', ['kill-server'], { env: F.env({}) });
    sleeper.kill();
    for (let i = 0; i < 100 && sleeper.exitCode === null && sleeper.signalCode === null; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    tick();
    for (const [k, wt] of Object.entries(kept)) assert.equal(fs.existsSync(wt), !(k.endsWith(' window') || k === 'chore process'), `${k} after the pane and the process went`);

    // at most every 30 minutes: a finished one made right after a tick waits for the next
    const next = make.chore(50);
    ok(old, ['observe-metrics'], { ...SUP, ...QUIET });
    assert.ok(fs.existsSync(next), 'not due yet');
    // and one at work a moment ago (just made) waits until it has been quiet a while
    assert.doesNotMatch(tick({}), /^tidied /m);
    assert.ok(fs.existsSync(next), 'too recent');
    assert.match(tick(), /^tidied 1 finished worktree\(s\): chore-c50$/m);
    assert.ok(!fs.existsSync(next));
  } finally {
    if (sleeper && sleeper.exitCode === null) sleeper.kill();
    F.done();
  }
});

// What the tidy won't take is named: a merged ticket's worktree whose worker never logged phase done,
// with no window and no process in it, its git untouched for a day, is a low worktree-orphaned
// finding (S31); its window open, a process in it, or a commit within the day, it is not.
test('worktree-orphaned: a merged ticket\'s worktree with no window, no pane or process in it, a day untouched', { skip: !hasTmux && 'needs tmux' }, async () => {
  const F = fleetFixture('worktree-orphan');
  const { old, ok, g } = F;
  const tmux = (args) => spawnSync('tmux', args, { env: F.env({}), encoding: 'utf8' });
  try {
    const id = 'ch-20-t';
    ok(old, ['ticket', 'add', id, '--json', JSON.stringify({ title: id, feature: 'chores', component: 'ch', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['ch/**'], done_when: ['the tidy check passes in CI'] })], SUP);
    const wt = path.join(old, '.worktrees', id);
    g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/main'], old);
    g(['commit', '-qm', `${id}: done`, '--allow-empty'], old);
    g(['push', '-q', 'origin', 'HEAD:main'], old);
    const orphaned = () => json(ok(old, ['metrics', '--json'])).findings.filter((f) => f.kind === 'worktree-orphaned');
    // the session is up with another window: tmux can say this ticket has none
    assert.equal(tmux(['new-session', '-d', '-s', sessionOf(old, 'worktree-orphan'), '-n', 'other', 'sleep 600']).status, 0);
    assert.deepEqual(orphaned(), [], 'touched just now');
    const admin = g(['rev-parse', '--path-format=absolute', '--git-dir'], wt);
    const age = () => { const t = new Date(Date.now() - 2 * 86400000); for (const p of [wt, path.join(wt, '.git'), ...['index', 'HEAD', 'logs/HEAD'].map((f) => path.join(admin, f))]) if (fs.existsSync(p)) fs.utimesSync(p, t, t); };
    age();
    // work committed in a subfolder touches none of the folder's own stamps, only git's: not untouched
    write(path.join(wt, 'ch/deep/more.txt'), 'more\n');
    g(['add', '-A'], wt);
    g(['commit', '-qm', 'more work'], wt);
    for (const p of [wt, path.join(wt, '.git')]) { const t = new Date(Date.now() - 2 * 86400000); fs.utimesSync(p, t, t); }
    assert.deepEqual(orphaned(), [], 'a commit inside it a moment ago');
    age();
    // a process working in it (a shell left in a subfolder): not orphaned
    const sh = spawn('sleep', ['600'], { cwd: path.join(wt, 'ch/deep'), stdio: 'ignore' });
    try { assert.deepEqual(orphaned(), [], 'a process is in it'); } finally { sh.kill('SIGKILL'); }
    await new Promise((r) => (sh.exitCode !== null || sh.signalCode ? r() : sh.once('exit', r)));
    const [f, ...rest] = orphaned();
    assert.deepEqual(rest, []);
    assert.equal(f.severity, 'low');
    assert.equal(f.subject, id);
    assert.match(f.detail, /merged, no window, untouched for 4\d(\.\d)?h/);
    assert.match(f.suggestion, new RegExp(`worker ${id} --remove --force`));
    assert.equal(tmux(['new-window', '-t', sessionOf(old, 'worktree-orphan'), '-n', id, 'sleep 600']).status, 0);
    assert.deepEqual(orphaned(), [], 'its window is open');
  } finally { tmux(['kill-server']); F.done(); }
});

test('a window list that fails keeps a finished worktree; the next tick that reads it tidies it', { skip: !hasTmux }, () => {
  const F = fleetFixture('worktree-tidy-unknown');
  const { old, ok, g } = F;
  const stateFile = path.join(old, 'docs/devteam/run/worktree-tidy.json');
  const tick = (extra = {}) => { fs.rmSync(stateFile, { force: true }); return ok(old, ['observe-metrics'], { ...SUP, ...QUIET, ...extra }); };
  try {
    const wt = ok(old, ['chore', 'start', 'c50'], SUP).split('\n').pop();
    write(path.join(wt, 'notes/c50.md'), 'notes\n');
    g(['add', '-A'], wt);
    g(['commit', '-qm', 'chore-c50: notes'], wt);
    g(['push', '-q', 'origin', 'chore-c50'], wt);
    g(['merge', '-q', '--no-ff', '-m', 'Merge chore-c50', 'chore-c50'], old);
    g(['push', '-q', 'origin', 'main'], old);
    const real = spawnSync('sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).stdout.trim();
    const bin = path.join(F.base, 'shim-bin');
    write(path.join(bin, 'tmux'), `#!/bin/sh\nif [ "$1" = list-windows ]; then echo "server busy" >&2; exit 1; fi\nexec '${real}' "$@"\n`);
    fs.chmodSync(path.join(bin, 'tmux'), 0o755);
    const said = tick({ PATH: `${bin}${path.delimiter}${process.env.PATH}` });
    assert.doesNotMatch(said, /^tidied /m, said);
    assert.ok(fs.existsSync(wt), 'kept: an unread window list is not an empty one');
    assert.match(tick(), /^tidied 1 finished worktree\(s\): /m, 'read, nothing is in it, and it goes');
    assert.ok(!fs.existsSync(wt));
  } finally { F.done(); }
});

// A landed ticket whose worker never logged phase done (its session ended without the closing line)
// is finished for the tidy too, under the same checks: clean, pushed and with no session in it, it
// goes; something in it that could be lost keeps it and the tick names it; an unlanded, held, or live
// one is kept.
test('a landed ticket whose worker never logged phase done: tidied when clean and unheld, else kept', () => {
  const F = fleetFixture('worktree-tidy-unclosed');
  const { old, ok, g } = F;
  const DT = path.join(old, 'docs/devteam/scripts/devteam.mjs');
  const okIn = (cwd, args, role = {}) => { const r = runNode(DT, args, { cwd, env: F.env(role) }); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr || r.stdout}`); return r.stdout.trim(); };
  const stateFile = path.join(old, 'docs/devteam/run/worktree-tidy.json');
  const tick = () => { fs.rmSync(stateFile, { force: true }); return ok(old, ['observe-metrics'], { ...SUP, ...QUIET }); };
  const tmux = (args) => spawnSync('tmux', args, { env: F.env({}), encoding: 'utf8' });
  // a ticket built and pushed, its worker at phase build (never done); merged into main unless asked not to
  const make = (id, { merge = true } = {}) => {
    ok(old, ['ticket', 'add', id, '--json', JSON.stringify({ title: id, feature: 'chores', component: 'ch', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['ch/**'], done_when: ['the tidy check passes in CI'] })], SUP);
    const wt = path.join(old, '.worktrees', id);
    g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/main'], old);
    okIn(wt, ['phase', 'build'], { DEVTEAM_ROLE: 'worker', DEVTEAM_TICKET: id });
    write(path.join(wt, `ch/${id}.txt`), `${id}\n`);
    g(['add', '-A'], wt);
    g(['commit', '-qm', `${id}: work`], wt);
    g(['push', '-q', 'origin', `ticket/${id}`], wt);
    if (merge) { g(['merge', '-q', '--no-ff', '-m', `Merge ticket/${id}`, `ticket/${id}`], old); g(['push', '-q', 'origin', 'main'], old); }
    return wt;
  };
  let sleeper = null;
  try {
    const clean = make('ch-10-c');
    const dirty = make('ch-11-d');
    write(path.join(dirty, 'scratch.txt'), 'left behind\n');
    const unpushed = make('ch-12-u');
    write(path.join(unpushed, 'later.txt'), 'later\n');
    g(['add', '-A'], unpushed);
    g(['commit', '-qm', 'a commit on no remote'], unpushed);
    const unlanded = make('ch-13-n', { merge: false });
    // held before its merge (a merged ticket can't be held), merged while held
    const held = make('ch-14-h', { merge: false });
    ok(old, ['ticket', 'hold', 'ch-14-h', '--reason', 'waits on the vendor', '--for', 'external:the-vendor', '--until', new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)], SUP);
    g(['merge', '-q', '--no-ff', '-m', 'Merge ticket/ch-14-h', 'ticket/ch-14-h'], old);
    g(['push', '-q', 'origin', 'main'], old);
    // a live session: a process working in it, and (with tmux) a window by its name
    const busy = make('ch-15-p');
    sleeper = spawn('sleep', ['300'], { cwd: busy, stdio: 'ignore' });
    const windowed = hasTmux ? make('ch-16-w') : null;
    if (windowed) assert.equal(tmux(['new-session', '-d', '-s', sessionOf(old, 'worktree-tidy-unclosed'), '-n', 'ch-16-w', '-c', F.base, 'sleep 600']).status, 0);

    const said = tick();
    assert.match(said, /^tidied 1 finished worktree\(s\): ch-10-c$/m, said);
    assert.ok(!fs.existsSync(clean), 'landed, no session, clean: removed');
    assert.equal(g(['rev-parse', '--verify', '-q', 'refs/heads/ticket/ch-10-c'], old).length, 40, 'its branch stays');
    const sha = g(['log', '-1', '--format=%H', '--grep', '^Merge ticket/ch-10-c$', 'main'], old);
    const acts = json(ok(old, ['log', '--type', 'act', '--json'])).filter((a) => a.class === 'worker-slots' && a.what.startsWith('removed worktree '));
    assert.deepEqual(acts.map((a) => [a.what, a.refs]), [[`removed worktree .worktrees/ch-10-c: ticket ch-10-c is landed (${sha.slice(0, 12)}) and its worker never logged phase done`, ['ch-10-c']]]);
    // what could be lost keeps it, and the tick names it; the in-use, unlanded and held ones are not named
    const keptLine = said.split('\n').filter((l) => l.startsWith('kept '));
    assert.deepEqual(keptLine, ['kept 2 landed worktree(s) whose worker never logged phase done: ch-11-d (uncommitted changes), ch-12-u (commits on neither origin nor main); look in each, then worker <id> --remove --force'], said);
    for (const [k, wt] of Object.entries({ dirty, unpushed, unlanded, held, busy, ...(windowed ? { windowed } : {}) })) assert.ok(fs.existsSync(wt), `${k} kept`);
    assert.equal(fs.readFileSync(path.join(dirty, 'scratch.txt'), 'utf8'), 'left behind\n', 'the dirty one untouched');

    // the session gone, its worktree goes on the next tick; the rest stay
    sleeper.kill();
    for (let i = 0; i < 100 && sleeper.exitCode === null && sleeper.signalCode === null; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    if (windowed) tmux(['kill-server']);
    assert.match(tick(), new RegExp(`^tidied ${windowed ? 2 : 1} finished worktree\\(s\\): ch-15-p${windowed ? ', ch-16-w' : ''}$`, 'm'));
    for (const wt of [dirty, unpushed, unlanded, held]) assert.ok(fs.existsSync(wt), `${wt} still kept`);
  } finally {
    if (sleeper && sleeper.exitCode === null) sleeper.kill();
    if (hasTmux) tmux(['kill-server']);
    F.done();
  }
});

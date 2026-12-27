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
import { fleetFixture, json, line, write, hasTmux, sessionOf } from './lib/kit.mjs';
import { readyInHome, recordsFixture } from './lib/multirepo-home-fixture.mjs';
import { runNode } from './lib/cli.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const QUIET = { DEVTEAM_WORKTREE_QUIET_MS: '0', DEVTEAM_WORKTREE_UNCLOSED_MS: '0' };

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

// A plan worktree is finished as planners() reads a plan landed (planLanded): a squash-merged plan,
// whose branch tip main never contains, is tidied once its file on main holds every line of the
// branch's; a re-planner's worktree, its pushed commits adding lines to a plan file already on main, is not.
test('the tidy takes a squash-merged plan\'s worktree and keeps a re-planner\'s', () => {
  const F = fleetFixture('worktree-tidy-plan');
  const { old, ok, g } = F;
  const stateFile = path.join(old, 'docs/devteam/run/worktree-tidy.json');
  const tick = () => { fs.rmSync(stateFile, { force: true }); return ok(old, ['observe-metrics'], { ...SUP, ...QUIET }); };
  const at = (f) => path.join(old, '.worktrees', `plan-${f}`);
  const rel = (f) => `docs/devteam/project/log/plan-${f}.jsonl`;
  const planLine = (f, title) => `${JSON.stringify({ v: 1, type: 'feature', op: 'new', id: f, title, at: new Date().toISOString(), by: `plan-${f}` })}\n`;
  const plan = (f) => {
    g(['worktree', 'add', '-q', '-b', `plan/${f}`, at(f), 'origin/main'], old);
    write(path.join(at(f), rel(f)), planLine(f, `Feature ${f}`));
    g(['add', '-A'], at(f)); g(['commit', '-qm', `plan ${f}`], at(f)); g(['push', '-q', 'origin', `plan/${f}`], at(f));
    g(['merge', '-q', '--squash', `plan/${f}`], old); g(['commit', '-qm', `plan ${f} (squashed)`], old); g(['push', '-q', 'origin', 'main'], old);
  };
  try {
    plan('sq');
    plan('re');
    // the re-planner: a later commit on its branch, pushed, adding a line main's copy lacks
    fs.appendFileSync(path.join(at('re'), rel('re')), planLine('re', 'Feature re, re-planned'));
    g(['commit', '-qam', 're-plan re'], at('re')); g(['push', '-q', 'origin', 'plan/re'], at('re'));
    assert.match(tick(), /^tidied 1 finished worktree\(s\): plan-sq$/m);
    assert.ok(!fs.existsSync(at('sq')), 'the squash-merged plan\'s worktree removed');
    assert.ok(fs.existsSync(at('re')), 'the re-planner\'s worktree kept');
    const acts = json(ok(old, ['log', '--type', 'act', '--json'])).filter((a) => a.class === 'worker-slots' && a.what.startsWith('removed worktree '));
    assert.deepEqual(acts.map((a) => a.what), ['removed worktree .worktrees/plan-sq: the plan for sq landed on main']);
  } finally { F.done(); }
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
// is finished for the tidy too, under the same checks and more: no window of its ticket's, quiet for
// hours, and no ignored file its setup didn't make. Clean, it goes; something in it that could be lost
// keeps it and the tick names it by its ticket; an unlanded, held, parked, waiting, superseded,
// suspended or just-relaunched one, or one under a fleet not running, is kept and not named.
const HOUR = 3600000;
const stamp = (d) => `${d.toISOString().slice(0, 10).replace(/-/g, '')}-${d.toISOString().slice(11, 23).replace(/[:.]/g, '')}`;
test('a landed ticket whose worker never logged phase done: tidied when clean and quiet, else kept', () => {
  const F = fleetFixture('worktree-tidy-unclosed');
  const { old, ok, g } = F;
  const stateFile = path.join(old, 'docs/devteam/run/worktree-tidy.json');
  // quiet for an hour counts (the 6 h default, shortened); every worktree below is aged 3 h
  const UNCLOSED = { DEVTEAM_WORKTREE_QUIET_MS: '0', DEVTEAM_WORKTREE_UNCLOSED_MS: String(HOUR) };
  const tick = () => { fs.rmSync(stateFile, { force: true }); return ok(old, ['observe-metrics'], { ...SUP, ...UNCLOSED }); };
  const tmux = (args) => spawnSync('tmux', args, { env: F.env({}), encoding: 'utf8' });
  const logDir = path.join(old, 'docs/devteam/run/log');
  let n = 0;
  // a line as the kit writes it, agoMs ago
  const hand = (o, agoMs, by = 'supervisor') => {
    const d = new Date(Date.now() - agoMs + (n++ % 100));
    const id = o.id ?? `${{ phase: 'h', act: 'a' }[o.type]}-${stamp(d)}-${by}`;
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, by === 'supervisor' ? `${by}-${d.toISOString().slice(0, 7)}.jsonl` : `${by}.jsonl`), line({ op: 'new', ...o, id, at: d.toISOString(), by }));
  };
  const age = (wt) => {
    const t = new Date(Date.now() - 3 * HOUR);
    const admin = g(['rev-parse', '--path-format=absolute', '--git-dir'], wt);
    for (const p of [wt, path.join(admin, 'HEAD'), path.join(admin, 'logs', 'HEAD')]) if (fs.existsSync(p)) fs.utimesSync(p, t, t);
  };
  // a ticket built and pushed (a .gitignore of .env and node_modules with it), its worker's last
  // phase build 3 h ago (or phase, or none); merged into main unless merge is false
  const make = (id, { merge = true, phase = 'build' } = {}) => {
    ok(old, ['ticket', 'add', id, '--json', JSON.stringify({ title: id, feature: 'chores', component: 'ch', kind: 'chore', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['ch/**'], done_when: ['the tidy check passes in CI'] })], SUP);
    const wt = path.join(old, '.worktrees', id);
    g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/main'], old);
    if (phase) hand({ type: 'phase', to: phase }, 3 * HOUR, id);
    write(path.join(wt, `ch/${id}.txt`), `${id}\n`);
    write(path.join(wt, 'ch/.gitignore'), '.env\nnode_modules/\n');
    g(['add', '-A'], wt);
    g(['commit', '-qm', `${id}: work`], wt);
    g(['push', '-q', 'origin', `ticket/${id}`], wt);
    if (merge) { g(['merge', '-q', '--no-ff', '-m', `Merge ticket/${id}`, `ticket/${id}`], old); g(['push', '-q', 'origin', 'main'], old); }
    return wt;
  };
  const W = {};
  let sleeper = null;
  try {
    // tidied: clean (its installed node_modules goes with it), and one done elsewhere
    W.clean = make('ch-10-c');
    write(path.join(W.clean, 'ch/node_modules/pkg/index.js'), 'installed\n');
    W.elsewhere = make('ch-11-e', { merge: false, phase: null }); // no phase: no worker in flight, which done-elsewhere refuses
    write(path.join(old, 'ch/by-hand.txt'), 'landed by hand\n');
    g(['add', '-A'], old);
    g(['commit', '-qm', 'ch-11-e by hand'], old);
    g(['push', '-q', 'origin', 'main'], old);
    const byHand = g(['rev-parse', 'HEAD'], old);
    // closed done elsewhere at that commit, as ticket done-elsewhere writes it (its own command asks for a merge act this fixture has none of)
    hand({ type: 'ticket', op: 'set', id: 'ch-11-e', done_elsewhere: { commit: byHand, pr: null, why: 'landed by hand', landed_at: new Date().toISOString() } }, 0);
    // kept and named: something in it could be lost
    W.untracked = make('ch-20-d');
    write(path.join(W.untracked, 'scratch.txt'), 'left behind\n');
    W.modified = make('ch-21-m');
    write(path.join(W.modified, 'ch/ch-21-m.txt'), 'changed\n');
    W.staged = make('ch-22-s');
    write(path.join(W.staged, 'ch/ch-22-s.txt'), 'staged\n');
    g(['add', '-A'], W.staged);
    W.unpushed = make('ch-23-u');
    write(path.join(W.unpushed, 'later.txt'), 'later\n');
    g(['add', '-A'], W.unpushed);
    g(['commit', '-qm', 'a commit on no remote'], W.unpushed);
    W.env = make('ch-24-v');
    write(path.join(W.env, 'ch/.env'), 'SECRET=1\n');
    // kept, not named
    W.unlanded = make('ch-30-n', { merge: false });
    W.held = make('ch-31-h', { merge: false }); // held before its merge (a merged ticket can't be held), merged while held
    ok(old, ['ticket', 'hold', 'ch-31-h', '--reason', 'waits on the vendor', '--for', 'external:the-vendor', '--until', new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)], SUP);
    g(['merge', '-q', '--no-ff', '-m', 'Merge ticket/ch-31-h', 'ticket/ch-31-h'], old);
    g(['push', '-q', 'origin', 'main'], old);
    W.parked = make('ch-32-k', { phase: 'parked' });
    W.blocked = make('ch-33-b', { phase: 'blocked' });
    W.awaiting = make('ch-34-a', { phase: 'awaiting-word' });
    W.superseded = make('ch-35-x');
    hand({ type: 'ticket', op: 'set', id: 'ch-35-x', superseded_by: 'ch-10-c' }, 0);
    W.suspended = make('ch-36-z');
    hand({ type: 'act', class: 'worker-slots', what: 'made worker ch-36-z in .worktrees/ch-36-z', refs: ['ch-36-z'], reversible: true }, 4 * HOUR);
    hand({ type: 'act', class: 'worker-slots', what: 'suspended worker ch-36-z: idle at its prompt', refs: ['ch-36-z'], reversible: true }, 3 * HOUR);
    // relaunched half an hour ago (a restart's sessionsToRelaunch): it gets to log done first
    W.relaunched = make('ch-37-r');
    hand({ type: 'act', class: 'worker-slots', what: 'made worker ch-37-r in .worktrees/ch-37-r', refs: ['ch-37-r'], reversible: true }, HOUR / 2);
    // a live session: a process working in it, and (with tmux) a window by its name
    W.busy = make('ch-38-p');
    W.windowed = hasTmux ? make('ch-39-w') : null;
    for (const wt of Object.values(W)) if (wt) age(wt);
    sleeper = spawn('sleep', ['300'], { cwd: W.busy, stdio: 'ignore' });
    if (W.windowed) assert.equal(tmux(['new-session', '-d', '-s', sessionOf(old, 'worktree-tidy-unclosed'), '-n', 'ch-39-w', '-c', F.base, 'sleep 600']).status, 0);

    const said = tick();
    assert.match(said, /^tidied 2 finished worktree\(s\): ch-10-c, ch-11-e$/m, said);
    for (const k of ['clean', 'elsewhere']) assert.ok(!fs.existsSync(W[k]), `${k} removed`);
    for (const [k, wt] of Object.entries(W)) if (wt && !['clean', 'elsewhere'].includes(k)) assert.ok(fs.existsSync(wt), `${k} kept`);
    assert.equal(g(['rev-parse', '--verify', '-q', 'refs/heads/ticket/ch-10-c'], old).length, 40, 'its branch stays');
    const merged = g(['log', '-1', '--format=%H', '--grep', '^Merge ticket/ch-10-c$', 'main'], old);
    const acts = json(ok(old, ['log', '--type', 'act', '--json'])).filter((a) => a.class === 'worker-slots' && a.what.startsWith('removed worktree ')).map((a) => [a.what, a.refs]).sort();
    assert.deepEqual(acts, [
      [`removed worktree .worktrees/ch-10-c: ticket ch-10-c is landed (${merged.slice(0, 12)}) and its worker never logged phase done`, ['ch-10-c']],
      [`removed worktree .worktrees/ch-11-e: ticket ch-11-e is landed (${byHand.slice(0, 12)}) and its worker never logged phase done`, ['ch-11-e']],
    ]);
    // what could be lost keeps it, named by its ticket (five, then +N), with what to do; never --force
    const keptLines = said.split('\n').filter((l) => l.startsWith('kept '));
    assert.deepEqual(keptLines, ['kept 5 landed worktree(s) whose worker never logged phase done: ch-20-d (uncommitted changes), ch-21-m (uncommitted changes), ch-22-s (uncommitted changes), ch-23-u (commits on neither origin nor main), ch-24-v (ignored files: ch/.env); for uncommitted or unpushed work, commit and push, or deliberately discard; for ignored files, move or delete the ignored files named (never commit them); then a later tidy removes it'], said);
    assert.equal(fs.readFileSync(path.join(W.untracked, 'scratch.txt'), 'utf8'), 'left behind\n', 'untouched');
    assert.equal(fs.readFileSync(path.join(W.env, 'ch/.env'), 'utf8'), 'SECRET=1\n', 'untouched');
    // said again only when what it names changes: a sixth shows as +1
    assert.doesNotMatch(tick(), /^kept /m, 'the same set: not said again');
    W.untracked2 = make('ch-25-d');
    write(path.join(W.untracked2, 'scratch.txt'), 'more\n');
    age(W.untracked2);
    assert.match(tick(), /^kept 6 landed worktree\(s\) whose worker never logged phase done: ch-20-d \(uncommitted changes\), .*ch-24-v \(ignored files: ch\/\.env\), \+1; /m);

    // the session gone, its worktree goes on the next tick; the rest stay
    sleeper.kill();
    for (let i = 0; i < 100 && sleeper.exitCode === null && sleeper.signalCode === null; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    if (W.windowed) tmux(['kill-server']);
    assert.match(tick(), new RegExp(`^tidied ${W.windowed ? 2 : 1} finished worktree\\(s\\): ch-38-p${W.windowed ? ', ch-39-w' : ''}$`, 'm'));
    for (const k of ['unlanded', 'held', 'parked', 'blocked', 'awaiting', 'superseded', 'suspended', 'relaunched', 'untracked']) assert.ok(fs.existsSync(W[k]), `${k} still kept`);

    // under a fleet not running, a clean landed one stays too
    W.fleet = make('ch-40-f');
    age(W.fleet);
    ok(old, ['fleet', 'park', '--move', '--reason', 'moving the tidy fixture'], SUP);
    assert.doesNotMatch(tick(), /^tidied .*ch-40-f/m);
    assert.ok(fs.existsSync(W.fleet), 'a parked fleet keeps it');
  } finally {
    if (sleeper && sleeper.exitCode === null) sleeper.kill();
    if (hasTmux) tmux(['kill-server']);
    F.done();
  }
});

// A records- worktree's session is its ticket's: while that ticket's window is open or its own
// worktree in use, the records worktree is in use, kept and not named; once the session is gone, the
// clean code worktree goes and a dirty records worktree is named by its ticket.
test('a records worktree of a landed ticket whose worker never closed: in use while its ticket\'s session is', () => {
  const F = recordsFixture('worktree-tidy-records');
  const { old, okIn, g } = F;
  const id = 'console-01-a';
  const stateFile = path.join(old, 'docs/devteam/run/worktree-tidy.json');
  const tick = () => { fs.rmSync(stateFile, { force: true }); return okIn(old, ['observe-metrics'], { ...SUP, ...QUIET }); };
  const tmux = (args) => spawnSync('tmux', args, { env: F.env({}), encoding: 'utf8' });
  let sleeper = null;
  try {
    const r = readyInHome(F, id);
    okIn(old, ['merge', id], SUP);
    write(path.join(r.rw, 'notes.txt'), 'not committed\n');
    // its ticket's worktree in use (a process in it)
    sleeper = spawn('sleep', ['300'], { cwd: r.w, stdio: 'ignore' });
    let said = tick();
    assert.doesNotMatch(said, /^(tidied|kept) /m, said);
    assert.ok(fs.existsSync(r.w) && fs.existsSync(r.rw), 'both kept');
    sleeper.kill();
    for (let i = 0; i < 100 && sleeper.exitCode === null && sleeper.signalCode === null; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    // then (with tmux) its ticket's window open, nothing in either worktree
    if (hasTmux) {
      assert.equal(tmux(['new-session', '-d', '-s', sessionOf(old, 'worktree-tidy-records'), '-n', id, '-c', F.base, 'sleep 600']).status, 0);
      said = tick();
      assert.doesNotMatch(said, /^(tidied|kept) /m, `its window alone keeps both: ${said}`);
      tmux(['kill-server']);
    }
    said = tick();
    assert.match(said, new RegExp(`^tidied 1 finished worktree\\(s\\): ${id}$`, 'm'), said);
    assert.match(said, new RegExp(`^kept 1 landed worktree\\(s\\) whose worker never logged phase done: ${id} \\(uncommitted changes, in its records worktree\\); for uncommitted or unpushed work, commit and push, or deliberately discard; then a later tidy removes it$`, 'm'));
    assert.ok(!fs.existsSync(r.w) && fs.existsSync(r.rw));
  } finally {
    if (sleeper && sleeper.exitCode === null) sleeper.kill();
    if (hasTmux) tmux(['kill-server']);
    F.done();
  }
});

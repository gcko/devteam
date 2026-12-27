// A repo whose main moves on days the test names, and the tickets written beside it: what claim-fit@1
// is asked about (test/contracts/claim-fit.md). Days count from 20 days ago, so every commit and every
// line is past and in order whatever day the test runs.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { REAL_GIT, line, monoFixture, multiFixture } from './kit.mjs';
import { kitProbe } from './kit-code.mjs';

const DAY = 86400000;
const T0 = Math.floor((Date.now() - 20 * DAY) / 1000) * 1000;
export const iso = (day) => new Date(T0 + day * DAY).toISOString();

export const fn = (name, body = '1') => `export function ${name}() {\n  return ${body};\n}\n`;
export const many = (names) => names.map((n) => fn(`p${n}`, `'${n}'`)).join('\n');
export const prose = (n) => `${Array.from({ length: n }, (_, i) => `line ${i} of a file that has no parts at all`).join('\n')}\n`;
export const times = (n, k) => `${JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`test/file-number-${i}.test.mjs`, i * k])), null, 1)}\n`;

// what each job of ask() needs of the kit, and how it answers (job and say are in scope)
const JOBS = {
  fits: { names: ['claimFits', 'tickets'], body: 'say(Object.fromEntries(claimFits(job.fits.map((id) => tickets().get(id)))));' },
  names: { names: ['fitNames', 'tickets'], body: 'say(fitNames(job.repo, job.names.map((a) => ({ ...a, ticket: a.ticket && tickets().get(a.ticket) })), { main: job.main ?? null }));' },
  at: { names: ['mainShaAt'], body: 'say(job.at.map((t) => mainShaAt(job.repo, t)));' },
  judgements: { names: ['judgements', 'tickets'], body: 'say(Object.fromEntries(judgements(tickets().get(job.judgements))));' },
  keys: { names: ['judgeKey'], body: 'say(job.keys.map((a) => judgeKey(...a)));' },
  overlap: { names: ['touchesOverlap'], body: 'say(touchesOverlap(...job.overlap));' },
  // asks nothing, but reads the log as every other job does: that read makes git calls of its own
  nothing: { names: ['tickets'], body: 'tickets(); say(null);' },
};
const ANSWER = 'moving-repo answer: ';

// link: the main that moves is a linked repo's (console, whose main is trunk), not home's.
export function movingRepo(name, { components = { web: { owns: ['web/**'] } }, link = false } = {}) {
  // the fixture's own commits come before day 0
  const kept = [process.env.GIT_COMMITTER_DATE, process.env.GIT_AUTHOR_DATE];
  process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = iso(-5);
  let F;
  try {
    F = link ? multiFixture(name) : monoFixture(name);
    if (!link) F.lines({ ...F.STD, ...components });
  } finally {
    ['GIT_COMMITTER_DATE', 'GIT_AUTHOR_DATE'].forEach((k, i) => { if (kept[i] === undefined) delete process.env[k]; else process.env[k] = kept[i]; });
  }
  const root = link ? F.console : F.old, branch = link ? 'trunk' : 'main', repo = link ? 'console' : 'home';
  const kitDir = path.join(F.old, 'docs/devteam'), script = path.join(kitDir, 'scripts/devteam.mjs');

  const commit = (day, files, message = `day ${day}`) => {
    for (const [f, text] of Object.entries(files)) {
      const p = path.join(root, f);
      if (text === null) fs.unlinkSync(p);
      else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
    }
    const env = { ...process.env, GIT_COMMITTER_DATE: iso(day), GIT_AUTHOR_DATE: iso(day) };
    for (const args of [['add', '-A', '--', ...Object.keys(files)], ['commit', '-qm', message]]) {
      const r = spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`git ${args[0]}: ${r.stderr || r.stdout}`);
    }
    return F.g(['rev-parse', 'HEAD'], root);
  };
  const land = (day, id, files) => commit(day, files, `${id}: landed`);

  let ms = 0;
  const put = (day, body) => {
    const at = new Date(T0 + day * DAY + ++ms).toISOString();
    const f = path.join(kitDir, 'run/log', `supervisor-${at.slice(0, 7)}.jsonl`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, line({ type: 'ticket', at, by: 'supervisor', ...body }));
    return at;
  };
  const ticket = (day, id, touches, more = {}) => put(day, { op: 'new', id, title: id, feature: 'chores', component: repo === 'home' ? 'web' : repo, kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: [], touches, done_when: ['it is done'], ...more });
  const judge = (day, id, key, at) => put(day, { op: 'set', id, judged: { [key]: { at, why: `right on day ${day}` } } });

  // each script is written once, the first time it is wanted
  const written = new Map();
  const scriptOf = (key, job) => written.get(key) ?? written.set(key, kitProbe(kitDir, `moving-${key}.mjs`, job)).get(key);
  const push = () => { F.g(['push', '-q', 'origin', branch], root); F.g(['fetch', '-q', 'origin'], root); };
  const envOf = (role, extra) => ({ ...F.env(role), ...extra });
  const asked = (job, env) => {
    const key = Object.keys(JOBS).find((k) => k in job) ?? 'nothing';
    const p = scriptOf(key, { names: JOBS[key].names, body: `const job = JSON.parse(process.env.MOVING_JOB);\nconst say = (x) => console.log('\\n${ANSWER}' + JSON.stringify(x));\n${JOBS[key].body}` });
    return { key, p, env: envOf({ DEVTEAM_ROLE: 'supervisor' }, { MOVING_JOB: JSON.stringify({ repo, ...job }), ...env }) };
  };
  const answerOf = (key, code, stdout, stderr) => {
    const said = stdout?.split('\n').find((l) => l.startsWith(ANSWER));
    if (code !== 0 || said === undefined) throw new Error(`ask ${key}: exit ${code}\n${stderr}`);
    return JSON.parse(said.slice(ANSWER.length));
  };
  const ask = (job, { env = {} } = {}) => {
    push();
    const a = asked(job, env);
    const r = spawnSync(process.execPath, [a.p], { cwd: F.old, env: a.env, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 26 });
    return answerOf(a.key, r.status, r.stdout, r.error?.message ?? r.stderr);
  };

  // A command, or the holder of a lock, in a process of its own while the test goes on.
  const start = (args, env) => {
    const child = spawn(process.execPath, args, { cwd: F.old, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const done = new Promise((res, rej) => { child.on('error', rej); child.on('close', (code) => res({ code, stdout: stdout.trim(), stderr: stderr.trim() })); });
    return { child, done };
  };
  // jobs asked at once, each by a process of its own: [job, { env }] or a job
  const askAll = (jobs) => {
    push();
    const all = jobs.map((j) => (Array.isArray(j) ? asked(j[0], j[1].env) : asked(j, {})));
    return Promise.all(all.map((a) => start([a.p], a.env).done.then((x) => answerOf(a.key, x.code, x.stdout, x.stderr))));
  };
  const run = (args, role = {}, { env = {} } = {}) => start([script, ...args], envOf(role, env));
  const hold = async (file) => {
    // a holder nobody lets go ends by itself in a minute
    const p = scriptOf('hold', { names: ['runPath', 'withLock'], body: `const f = process.env.MOVING_HOLD, end = Date.now() + 60000;
withLock(runPath('claims'), () => { fs.writeFileSync(f, ''); while (fs.existsSync(f) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); });` });
    const { child, done } = start([p], envOf({ DEVTEAM_ROLE: 'supervisor' }, { MOVING_HOLD: file }));
    let over = null;
    done.then((r) => { over = r; }, (e) => { over = { stderr: e.message }; });
    for (const end = Date.now() + 30000; !fs.existsSync(file);) {
      if (over || Date.now() > end) { child.kill('SIGKILL'); throw new Error(`the lock was not taken: ${over?.stderr ?? 'no sign of it in 30 s'}`); }
      await new Promise((res) => { setTimeout(res, 20); });
    }
    return { letGo: async () => { fs.rmSync(file, { force: true }); return done; } };
  };

  // every log file's bytes, by name: what a refused command must leave alone
  const logBytes = () => {
    const all = {};
    for (const dir of ['run/log', 'project/log']) {
      const d = path.join(kitDir, dir);
      for (const f of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort() : []) all[`${dir}/${f}`] = createHash('sha256').update(fs.readFileSync(path.join(d, f))).digest('hex');
    }
    return all;
  };

  // A git ahead of the real one on PATH: it keeps each call's arguments and fails the calls it is told to.
  let shims = 0;
  const shim = () => {
    const dir = path.join(F.base, `moving-git-${++shims}`), log = path.join(dir, 'calls.log'), bad = path.join(dir, 'fail');
    fs.mkdirSync(dir);
    fs.writeFileSync(log, '');
    fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh
printf '%s\\n' "$*" >> "${log}"
if [ -f "${bad}" ]; then
  bad=$(cat "${bad}")
  for a in "$@"; do case "$a" in "$bad"|"$bad="*) echo "fatal: the shim fails $bad" >&2; exit 128 ;; esac; done
fi
exec "${REAL_GIT}" "$@"
`);
    fs.chmodSync(path.join(dir, 'git'), 0o755);
    return {
      env: { PATH: `${dir}${path.delimiter}${process.env.PATH}` },
      fail: (text) => fs.writeFileSync(bad, text),
      calls: () => { const all = fs.readFileSync(log, 'utf8').split('\n'); fs.writeFileSync(log, ''); return all.filter((l) => /(^| )(ls-tree|cat-file|grep)( |$)|--diff-filter|--name-status/.test(l)); },
    };
  };
  // how many calls that read a tree, a file or the history a job makes, past those of the kit's own start
  let own = null;
  const compared = (job) => {
    const s = shim(), count = (j) => { ask(j, { env: s.env }); return s.calls().length; };
    own ??= count({});
    return count(job) - own;
  };

  return { F, root, repo, branch, iso, commit, land, ticket, put, judge, ask, askAll, hold, run, logBytes, shim, compared, push, done: F.done };
}

// One ticket with an entry in each state of claim-fit@1: the contract's fake is what the read says of it.
export function eightStates() {
  const M = movingRepo('fit-states');
  const letters = 'abcdefgh'.split('');
  const asked = M.commit(0, {
    'web/keep.mjs': fn('keep'), 'web/mv.mjs': fn('mover') + fn('stay'), 'web/big.mjs': many(letters), 'web/two.mjs': fn('twin') + fn('stayb'),
    'web/dead.mjs': fn('deadfn'), 'web/dir/a.mjs': fn('da'), 'web/dir/b.mjs': fn('dbb'), 'web/shared.mjs': fn('s1'),
  });
  M.ticket(2, 'w-02-dep', ['web/shared.mjs#+extra']);
  M.ticket(2, 'w-01-states', ['web/keep.mjs#keep', 'web/later.mjs#+soon', 'web/shared.mjs#+extra', 'web/mv.mjs#mover', 'web/big.mjs', 'web/two.mjs#twin', 'web/dead.mjs', 'web/dir'], { depends_on: ['w-02-dep'] });
  M.land(4, 'w-02-dep', { 'web/shared.mjs': fn('s1') + fn('extra') });
  M.commit(5, { 'web/mv.mjs': fn('stay'), 'web/mv2.mjs': fn('mover') });
  M.commit(6, { 'web/big.mjs': "export * from './x1.mjs';\n", 'web/x1.mjs': many(letters.slice(0, 5)), 'web/x2.mjs': many(letters.slice(5)) });
  M.commit(7, { 'web/two.mjs': fn('stayb'), 'web/twin1.mjs': fn('twin'), 'web/twin2.mjs': fn('twin') });
  M.commit(8, { 'web/dead.mjs': null });
  return { M, id: 'w-01-states', asked };
}

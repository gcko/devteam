// A finished worker's session is closed by the minute tick (kit-2159): its ticket merged, its last phase done,
// logged after the merge and after its last start, 15 minutes quiet. One act, its previews stopped, its window
// closed, and the next tidy removes its worktree. Then what keeps one open, a test each. What a tick does
// when something changes under it is finished-session-closed.looks.test.mjs's.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux, REAL_GIT, until, write } from './lib/kit.mjs';
import { readyInHome, recordsFixture } from './lib/multirepo-home-fixture.mjs';
import { FOOT, IDLE, RULE } from './lib/kit-1205-suspend-idle-sessions.mjs';
import { ago, finished, LANDED, RUN } from './lib/finished-session-fixture.mjs';
import { plantSession, plantSubagent } from './fixtures/sleep-races/harness.mjs';

const skip = hasTmux ? false : 'no tmux';
const linux = process.platform === 'linux';

test('C1 a finished, idle worker: one act, its previews stop, its window closes, and the next tidy removes its worktree', { skip }, () => {
  const F = finished('finished-one');
  try {
    F.worker('demo-01-a');
    F.preview('demo-01-a', 'amber-fox');
    F.tick();
    assert.deepEqual(F.ended('demo-01-a'), [`ended worker demo-01-a: ${LANDED}`], 'one act');
    assert.ok(!F.open('demo-01-a'), 'its window closed');
    assert.ok(!F.open('dev~amber-fox'), 'its preview stopped');
    assert.ok(!fs.existsSync(path.join(F.runDir, 'previews/amber-fox.json')), 'and its record is gone');
    assert.ok(F.open('dashboard'), 'nothing else closed');
    F.tick();
    assert.equal(F.ended('demo-01-a').length, 1, 'once');
    assert.ok(fs.existsSync(F.at('demo-01-a')), 'the close leaves its worktree');
    const r = F.run(['observe-metrics'], { DEVTEAM_WORKTREE_QUIET_MS: '0' });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(F.at('demo-01-a')), 'which the tidy removes');
  } finally { F.done(); }
});

// One project, a worker for each reason; then a test for each. The ones that stay have a tick to
// themselves: a tick stops looking once three can close, so with the three that do, some might not be looked at
const CASES = {
  'demo-01-mcp': ['an agent whose only children are its stdio MCP servers closes', false],
  'demo-02-exited': ['an agent that has exited, leaving a bare shell with no child, closes', false],
  'demo-03-squash': ['a squash merge whose branch is gone from origin closes: its merge act names its head', false],
  'demo-10-logged': ['it logged something 14 minutes ago'],
  'demo-11-sent': ['a message was sent to it 14 minutes ago'],
  'demo-12-shown': ['its window showed something 14 minutes ago'],
  'demo-13-typed': ['the kit typed into it 14 minutes ago'],
  'demo-14-panes': ['its window has two panes'],
  'demo-15-other': ['a window the kit did not launch'],
  'demo-16-floor': ["the owner's line is open in it"],
  'demo-17-held': ['a line is held for it'],
  'demo-18-work': ['work of its own is running'],
  'demo-19-dirty': ['an uncommitted file'],
  'demo-20-commit': ['a commit on neither origin nor main, that no merge act names'],
  'demo-21-draft': ['words half typed at its prompt'],
  'demo-22-shell': ['a shell with a child of its own'],
  'demo-23-unmerged': ['its ticket is not merged'],
  'demo-24-early': ['its done came before the merge'],
  'demo-25-again': ['it was started again after its done'],
  'demo-26-phase': ['its last phase is not done'],
};
let F = null;
before(async () => {
  if (!hasTmux) return;
  F = finished('finished-kept');
  const mcp = path.join(F.base, 'mcp.cjs'), agent = path.join(F.base, 'agent.cjs');
  write(mcp, "process.stdin.on('data', () => {}); setTimeout(() => {}, 600000);\n");
  // Node's pipes are socket pairs, as Claude Code's to its servers are
  write(agent, `require('child_process').spawn(process.execPath, [${JSON.stringify(mcp)}], { stdio: ['pipe', 'pipe', 'ignore'] });console.log(${JSON.stringify(IDLE)}.join('\\n'));process.stdin.setRawMode(true);process.stdin.resume();`);
  const own = (id, command, o = {}) => { F.worker(id, { open: false, ...o }); F.tmux('new-window', '-d', '-t', `=${F.session}:`, '-n', id, '-c', F.at(id), ...command); };
  F.worker('demo-10-logged');
  F.worker('demo-11-sent');
  F.worker('demo-12-shown'); F.age('demo-12-shown', 840);
  F.worker('demo-13-typed');
  F.worker('demo-14-panes'); F.tmux('split-window', '-d', '-t', F.window('demo-14-panes'), '-c', F.at('demo-14-panes'), 'exec sleep 3600');
  F.worker('demo-15-other', { cwd: F.at('demo-14-panes') });
  // an input box whose prompt the kit can't read lets an open floor hold for as long as it is there
  F.worker('demo-16-floor', { shown: IDLE.map((l) => l.replace('❯', '>')) });
  F.tmux('set-option', '-p', '-t', F.window('demo-16-floor'), '@devteam-owner-floor', `${Date.now() - 3600000} open`);
  F.worker('demo-17-held'); write(path.join(F.runDir, 'held', encodeURIComponent(`${F.session}:demo-17-held`), `${String(Date.now() - 1000).padStart(15, '0')}-00000001-00001.json`), JSON.stringify({ line: 'go', target: F.window('demo-17-held'), at: new Date().toISOString() }));
  F.worker('demo-18-work', { prefix: 'sleep 3600 & exec ' });
  F.worker('demo-19-dirty'); write(path.join(F.at('demo-19-dirty'), 'notes.txt'), 'not committed\n');
  F.worker('demo-20-commit'); write(path.join(F.at('demo-20-commit'), 'more.txt'), 'more\n'); F.g(['add', '-A'], F.at('demo-20-commit')); F.g(['commit', '-qm', 'more'], F.at('demo-20-commit'));
  F.worker('demo-21-draft', { shown: ['● Done.', '', RULE, '❯ half a thought', RULE, FOOT] });
  own('demo-22-shell', ['exec sh -i']); F.tmux('send-keys', '-t', F.window('demo-22-shell'), 'sleep 3600 &', 'Enter');
  // pushed, so that only the merge is missing
  F.worker('demo-23-unmerged', { merged: null }); F.g(['update-ref', 'refs/remotes/origin/ticket/demo-23-unmerged', 'ticket/demo-23-unmerged']);
  F.worker('demo-24-early', { merged: 20 });
  F.worker('demo-25-again'); F.put('supervisor', 'act', { class: 'worker-slots', what: `resumed worker demo-25-again in ${F.session}:demo-25-again`, refs: ['demo-25-again'], reversible: true }, 20);
  F.worker('demo-26-phase', { done: null }); F.phase('demo-26-phase', 'verify', 30);
  const pid = (id) => F.tmux('display-message', '-p', '-t', F.window(id), '#{pane_pid}');
  const kids = (id) => spawnSync('pgrep', ['-P', pid(id)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length;
  const shows = (id, text) => spawnSync('tmux', ['capture-pane', '-p', '-t', F.window(id)], { encoding: 'utf8' }).stdout.includes(text);
  const drawn = async () => { for (const id of Object.keys(CASES)) if (F.open(id) && !/exited|shell/.test(id)) await until(() => shows(id, 'bypass'), `${id} is drawn`); };
  await until(() => kids('demo-22-shell') === 1 && kids('demo-18-work') === 1, 'the stand-ins and their children are up');
  await drawn();
  // written now, not with the rest: a slow box would make 14 minutes 15
  const fresh = () => {
    F.say('demo-10-logged', 'supervisor', 14);
    F.say('supervisor', 'demo-11-sent', 14);
    write(path.join(F.runDir, 'sent', `${encodeURIComponent(`${F.session}:demo-13-typed`)}.json`), JSON.stringify({ text: 'go', at: ago(14) }));
  };
  fresh();
  F.tick();
  own('demo-01-mcp', [`exec ${process.execPath} ${agent}`]);
  own('demo-02-exited', ['exec sh -i']);
  F.worker('demo-03-squash', { squash: true });
  F.put('supervisor', 'act', { class: 'merge-word', what: `merged ticket/demo-03-squash at ${F.g(['rev-parse', 'HEAD'], F.at('demo-03-squash'))}`, refs: ['demo-03-squash'], reversible: false }, 119);
  await until(() => kids('demo-01-mcp') === 1, 'its server is up');
  await drawn();
  fresh();
  F.tick();
});
after(() => F?.done());
for (const [id, [what, stays = true]] of Object.entries(CASES)) {
  test(`C2 ${id}: ${what}`, { skip: skip || (id === 'demo-01-mcp' && !linux ? 'reads /proc' : false) }, () => {
    assert.equal(F.open(id), stays, stays ? 'its window stays' : 'its window closed');
    assert.deepEqual(F.ended(id), stays ? [] : [`ended worker ${id}: ${LANDED}`]);
  });
}

test("C3 the tmux session's last window stays, its own preview beside it; with another window it closes", { skip }, () => {
  const L = finished('finished-last');
  try {
    L.worker('demo-01-a');
    L.preview('demo-01-a', 'amber-fox');
    L.tmux('kill-window', '-t', L.window('dashboard'));
    L.tick();
    assert.deepEqual(L.windows().sort(), ['demo-01-a', 'dev~amber-fox'], 'both stay');
    assert.deepEqual(L.ended('demo-01-a'), []);
    L.tmux('new-window', '-d', '-t', `=${L.session}:`, '-n', 'dashboard', 'sleep 3600');
    L.tick();
    assert.deepEqual(L.windows(), ['dashboard']);
  } finally { L.done(); }
});

test('C4 a client at its window, which pressed a key lately, keeps it; once it has gone it closes', { skip }, async () => {
  const L = finished('finished-client');
  const client = () => spawn('tmux', ['-C', 'attach', '-t', L.window('demo-01-a')], { stdio: ['pipe', 'ignore', 'ignore'] });
  let c;
  try {
    L.worker('demo-01-a');
    c = client();
    await until(() => L.tmux('list-clients', '-t', `=${L.session}`, '-F', '#{client_activity}') !== '', 'the client is there');
    L.tick();
    assert.ok(L.open('demo-01-a'), 'it stays');
    c.stdin.end('detach-client\n');
    await until(() => L.tmux('list-clients', '-t', `=${L.session}`) === '', 'the client has gone');
    L.tick();
    assert.ok(!L.open('demo-01-a'), 'it closes');
  } finally { c?.kill('SIGKILL'); L.done(); }
});

test('C6 a read that fails leaves the session open: who its clients are, whether the owner has a line open, git status; another ready one still closes, also when the look at one throws', { skip }, async () => {
  const L = finished('finished-unread');
  const id = 'demo-01-a', w = L.window(id);
  let c;
  try {
    L.worker(id);
    c = spawn('tmux', ['-C', 'attach', '-t', w], { stdio: ['pipe', 'ignore', 'ignore'] });
    await until(() => L.tmux('list-clients', '-t', `=${L.session}`) !== '', 'the client is there');
    L.tick({ hooks: [L.always('"list-clients"*', 'exit 1')] });
    assert.ok(L.open(id), 'its clients could not be read');
    L.tick({ hooks: [L.always("*'#{window_active}#{pane_active}'*", 'exit 1')] });
    assert.ok(L.open(id), 'whether its window is the one shown could not be read');
    c.stdin.end('detach-client\n');
    await until(() => L.tmux('list-clients', '-t', `=${L.session}`) === '', 'the client has gone');
    // only the read that decides fails; a mark of the owner's is there, and nothing but that read tells whether it still holds
    L.tmux('set-option', '-p', '-t', w, '@devteam-owner-floor', `${Date.now() - 3600000} open`);
    L.tick({ hooks: [L.always("*'R#{@devteam-prompt-readable}'*'F#{@devteam-owner-floor}'", 'exit 1')] });
    assert.ok(L.open(id), "the owner's line could not be read");
    L.tmux('set-option', '-p', '-u', '-t', w, '@devteam-owner-floor');
    L.worker('demo-02-b');
    const dir = path.join(L.base, 'git-shim'), before = process.env.PATH;
    write(path.join(dir, 'git'), `#!/bin/sh\ncase "$PWD $*" in *${id}*' status '*) exit 128 ;; esac\nexec ${REAL_GIT} "$@"\n`);
    fs.chmodSync(path.join(dir, 'git'), 0o755);
    process.env.PATH = `${dir}${path.delimiter}${before}`;
    try { L.tick(); } finally { process.env.PATH = before; }
    assert.ok(L.open(id), 'git status could not be read');
    assert.ok(!L.open('demo-02-b'), 'the other closes');
    // the look at the first one throws, whatever the reason; the tick starts with it
    L.worker('demo-03-c');
    fs.appendFileSync(L.C.preload, `const real = fs.existsSync; fs.existsSync = (f) => { if (f === ${JSON.stringify(L.at(id))} && !fs.readFileSync(${JSON.stringify(L.C.age)}, 'utf8').startsWith('11')) throw new Error('not today'); return real(f); };\n`);
    L.tick();
    assert.ok(L.open(id), 'the look at it threw');
    assert.ok(!L.open('demo-03-c'), 'the one after it closes');
    assert.deepEqual(L.ended(id), []);
    L.C.tick(11);
    assert.ok(!L.open(id), 'read again, it closes');
  } finally { c?.kill('SIGKILL'); L.done(); }
});

test('C7 so do folders and records that can\'t be read: the lines held for it, and its agent\'s own of its background agents', { skip: skip || (!linux ? 'reads /proc' : process.getuid() === 0 ? 'root can read any file' : false) }, () => {
  const L = finished('finished-unlisted');
  const root = path.join(L.runDir, 'held'), its = (id) => path.join(root, encodeURIComponent(`${L.session}:${id}`)), shut = [];
  const shuts = (f) => { shut.push([f, fs.statSync(f).mode]); fs.chmodSync(f, 0o000); };
  const opens = () => { for (const [f, mode] of shut.splice(0).reverse()) fs.chmodSync(f, mode); };
  try {
    L.worker('demo-01-held'); fs.mkdirSync(its('demo-01-held'), { recursive: true });
    // one background agent that was stopped, so that only a failed read keeps the session
    const records = { 'demo-02-session': (cfg, pid) => path.join(cfg, 'sessions', `${pid}.json`), 'demo-03-folder': (cfg, pid, dir) => dir, 'demo-04-meta': (cfg, pid, dir) => path.join(dir, 'agent-a1.meta.json'), 'demo-05-lines': (cfg, pid, dir) => path.join(dir, 'agent-a1.jsonl') };
    const files = Object.entries(records).map(([id, file]) => {
      const cfg = path.join(L.base, `claude-${id}`);
      L.worker(id, { prefix: `env CLAUDE_CONFIG_DIR=${cfg} ` });
      const pid = Number(L.tmux('display-message', '-p', '-t', L.window(id), '#{pane_pid}')), dir = plantSession(cfg, pid);
      plantSubagent(dir, 'a1', 'stopped');
      return file(cfg, pid, dir);
    });
    // its screen, read twice: whether its agent is idle, then what it says of work still running; only the second fails
    L.worker('demo-06-screen');
    const seen = path.join(L.base, 'seen'), second = L.always(`*"capture-pane -p -t ${L.tmux('display-message', '-p', '-t', L.window('demo-06-screen'), '#{pane_id}')}"*`, `echo >> ${JSON.stringify(seen)}; [ $(( $(wc -l < ${JSON.stringify(seen)}) % 2 )) = 1 ] || exit 1`);
    const ids = ['demo-01-held', ...Object.keys(records), 'demo-06-screen'], left = () => ids.filter((id) => L.open(id));
    // every folder of held lines, then each one's own
    shuts(root); L.tick(); opens();
    assert.deepEqual(left(), ids, 'the held lines could not be listed');
    shuts(its('demo-01-held')); files.forEach(shuts); L.tick({ hooks: [second] }); opens();
    assert.deepEqual(left(), ids, 'each has something that could not be read');
    assert.equal(fs.readFileSync(seen, 'utf8').length, 2, 'its screen was read twice');
    // read again, they close, three in a tick
    L.tick(); L.tick();
    assert.deepEqual(left(), []);
  } finally { opens(); L.done(); }
});

test("C5 records in home: an uncommitted file or an unpushed commit in its records' worktree keeps it; its code in a linked repo", { skip }, () => {
  const M = recordsFixture('finished-records');
  const id = 'console-01-a', session = M.okIn(M.old, ['settings', '--get', 'tmux_session']);
  const tmux = (...args) => spawnSync('tmux', args, { env: M.env({}), encoding: 'utf8' });
  try {
    const { w, rw } = readyInHome(M, id);
    for (const [cwd, main] of [[M.console, 'trunk'], [M.old, 'main']]) {
      M.g(['fetch', '-q', 'origin'], cwd);
      const at = path.join(M.base, `land-${main}`);
      M.g(['worktree', 'add', '-q', '--detach', at, `origin/${main}`], cwd);
      M.g(['merge', '-q', '--no-ff', '-m', `Merge pull request #1 from me/ticket/${id}`, `origin/ticket/${id}`], at);
      M.g(['push', '-q', 'origin', `HEAD:${main}`], at);
      M.g(['fetch', '-q', 'origin'], cwd);
    }
    const landed = Date.now();
    // merged and done just now; the ticks' clock is moved on, and slowed as the fixture's is
    const line = (by, type, body, at) => fs.appendFileSync(path.join(M.old, RUN, 'log', `${by === 'supervisor' ? 'supervisor-2026-11' : by}.jsonl`), `${JSON.stringify({ v: 1, id: `${type === 'act' ? 'a' : 'h'}-20261201-${String(at % 1e9).padStart(9, '0')}-${by}`, op: 'new', at: new Date(at).toISOString(), by, type, ...body })}\n`);
    line('supervisor', 'act', { class: 'worker-slots', what: `made worker ${id} in ${session}:${id}`, refs: [id], reversible: true }, landed - 3600000);
    line(id, 'phase', { from: 'awaiting-word', to: 'done' }, landed + 2000);
    tmux('new-session', '-d', '-s', session, '-n', 'dashboard', 'sleep 3600');
    tmux('new-window', '-d', '-t', `=${session}:`, '-n', id, '-c', w, 'exec sh -i');
    const clock = path.join(M.base, 'clock.cjs');
    write(clock, `const now = Date.now, began = now(), on = Number(process.env.CLOCK_ON); Date.now = () => Math.floor(began + (now() - began) / 5) + on * 60000;\n`);
    const tick = (on = 18) => M.okIn(M.old, ['accounts-tick'], { DEVTEAM_ROLE: 'supervisor' }, { DEVTEAM_CSWAP: 'off', NODE_OPTIONS: `--require ${clock}`, CLOCK_ON: String(on) });
    const open = () => tmux('list-windows', '-t', `=${session}`, '-F', '#W').stdout.split('\n').includes(id);
    tick(1); // tells it of its approvals, which is something sent to it
    write(path.join(rw, 'notes.txt'), 'not committed\n');
    tick();
    assert.ok(open(), 'an uncommitted file');
    M.g(['add', '-A'], rw); M.g(['commit', '-qm', 'not pushed'], rw);
    tick();
    assert.ok(open(), 'an unpushed commit');
    M.g(['reset', '-q', '--hard', 'HEAD~1'], rw);
    tick();
    assert.ok(!open(), 'with neither, it closes');
  } finally { tmux('kill-session', '-t', `=${session}`); M.done(); }
});

// kit-2128: update <id> merges main into a ticket's branch in the ticket's own worktree, with the flags
// merge lands with and no hook, and pushes it; who may run it; and what an edit, a kill or a
// refused push meanwhile leaves. Real git repos with bare origins, home's kit run by its path; workers are log lines.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux, kit, review, write } from './lib/kit.mjs';
import { updateFixture } from './lib/update-branch-fixture.mjs';
import { pushedFromOwnerFails } from '../docs/devteam/scripts/lib/world-model.mjs';

const F = updateFixture('update-branch');
after(() => F.done());
const { old, g, runIn, SUP, as, file, said, head, originHas, phase, launched, ended, disk, window, mainMoves, commit, start, update } = F;

test('its worker, in build: main is merged as git merges it, no hook runs, it is pushed, and an approval holds', () => {
  const id = 'api-01-clean';
  const wt = start(id, { 'api/shared.txt': file({ 5: 'the ticket here' }) });
  const v = head(wt);
  commit(wt, { [`docs/devteam/project/tickets/${id}/reviews/final-1.md`]: review('r', v) }, 'final');
  g(['push', '-q', 'origin', `ticket/${id}`], wt);
  const before = head(wt);
  // main changed the same file elsewhere, so an approval holds only over exactly git's own merge
  const main = mainMoves({ 'api/shared.txt': file({ 35: 'main here' }) });
  // a tag of main's that only this machine has; git is set below to push such tags along
  g(['tag', '-a', 'v9.9.9', '-m', 'not published', main], old);
  const hooks = path.join(F.base, 'hooks'), ran = path.join(F.base, 'hook-ran');
  for (const h of ['pre-merge-commit', 'commit-msg', 'prepare-commit-msg', 'post-merge', 'pre-push', 'reference-transaction']) { write(path.join(hooks, h), `#!/bin/sh\necho ${h} >> ${ran}\n`); fs.chmodSync(path.join(hooks, h), 0o755); }
  g(['config', 'core.hooksPath', hooks], old);
  g(['config', 'push.followTags', 'true'], old);
  let r;
  try { r = update(id); } finally { g(['config', '--unset', 'core.hooksPath'], old); g(['config', '--unset', 'push.followTags'], old); }
  assert.equal(r.status, 0, said(r));
  const now = head(wt);
  assert.equal(g(['rev-list', '--parents', '-n', '1', now], wt), `${now} ${before} ${main}`, 'one merge of the branch and main, in that order');
  // check-ticket's own reading of the approval, at the merge and (the control) at one with an edit of its own
  const lapsed = (sha) => /final-1\.md: its verdict is at .* does not hold/.test(said(runIn(old, ['check-ticket', id, '--sha', sha], SUP)));
  assert.equal(lapsed(now), false, 'the approval holds at the merge');
  const edited = g(['commit-tree', '-p', before, '-p', main, '-m', 'edited', `${before}^{tree}`], wt);
  assert.equal(lapsed(edited), true, 'an edited merge ends it');
  assert.equal(fs.readFileSync(path.join(wt, 'api/shared.txt'), 'utf8'), file({ 5: 'the ticket here', 35: 'main here' }));
  assert.equal(g(['status', '--porcelain'], wt), '');
  assert.equal(originHas(F.org, id), now, 'pushed');
  assert.equal(g(['ls-remote', '--tags', 'origin'], wt), '', 'no tag went along');
  assert.equal(fs.existsSync(ran), false, 'no hook ran');
  const again = update(id);
  assert.equal(again.status, 0, said(again));
  assert.match(again.out, /holds main at [0-9a-f]{12} already/);
  assert.equal(head(wt), now, 'nothing to do the second time');
});

test('who may run it: the supervisor only at awaiting-word or merging or once it has ended; no one else', () => {
  const id = 'api-03-who';
  const wt = start(id);
  start('api-04-other');
  mainMoves({ 'web/a.txt': 'a\n' });
  const was = disk(wt);
  const refused = (role, re, what) => { const r = update(id, role); assert.notEqual(r.status, 0, `${what}: ${said(r)}`); assert.match(said(r), re, what); assert.deepEqual(disk(wt), was, `${what}: nothing changed`); };
  refused(SUP, /its worker is at build/, 'the supervisor, in build');
  refused(as('api-04-other'), /the supervisor does this/, "another ticket's worker");
  refused({ DEVTEAM_ROLE: 'planner', DEVTEAM_FEATURE: 'x' }, /the supervisor does this/, 'a planner');
  refused({ DEVTEAM_ROLE: 'responder' }, /the supervisor does this/, 'the responder');
  const lets = (what) => { const r = update(id, SUP); assert.equal(r.status, 0, `${what}: ${said(r)}`); assert.equal(originHas(F.org, id), head(wt), what); };
  for (const p of ['awaiting-word', 'merging']) { phase(id, p); lets(p); mainMoves({ 'web/a.txt': `${p}\n` }); }
  phase(id, 'verify');
  was.head = head(wt); Object.assign(was, disk(wt));
  refused(SUP, /its worker is at verify/, 'the supervisor, in verify');
  ended(id);
  if (hasTmux) {
    const w = window(id);
    try { refused(SUP, /or has ended and its window is closed/, 'ended, its window still open'); } finally { w.close(); }
  }
  lets('ended');
  launched(id);
  mainMoves({ 'web/a.txt': 'later\n' });
  Object.assign(was, disk(wt));
  refused(SUP, /its worker is at verify/, 'started again after its end');
});

test('a merge option in git\'s config does not change the merge', () => {
  const id = 'api-08-option';
  const wt = start(id);
  const main = mainMoves({ 'web/d.txt': 'd\n' });
  g(['config', `branch.ticket/${id}.mergeOptions`, '-s ours'], old);
  let r;
  try { r = update(id); } finally { g(['config', '--unset', `branch.ticket/${id}.mergeOptions`], old); }
  assert.equal(r.status, 0, said(r));
  assert.equal(g(['rev-parse', 'HEAD^2'], wt), main);
  assert.equal(fs.readFileSync(path.join(wt, 'web/d.txt'), 'utf8'), 'd\n');
  assert.equal(originHas(F.org, id), head(wt));
});

// update's git, with a line of shell run just before its git merge: what a worker does after every check
const REAL = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const meanwhile = (id, script) => {
  const bin = path.join(F.base, `meanwhile-${id}`);
  write(path.join(bin, 'git'), `#!/bin/sh\ngit() { ${REAL} "$@"; }\nfor a in "$@"; do [ "$a" = merge ] && { ${script}\n}; done\nexec ${REAL} "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  return update(id, as(id), { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
};
test('a merge the worker begins meanwhile is kept, open or committed, and not pushed', () => {
  for (const [id, then] of [['api-13-open', ''], ['api-14-committed', '; git commit -qm mine']]) {
    const wt = start(id);
    mainMoves({ 'web/h.txt': `${id}\n` });
    const was = head(wt);
    const r = meanwhile(id, `(cd ${wt} && git merge -q --no-ff --no-commit origin/main && echo by-hand > api/${id}.txt && git add -A${then}) >/dev/null 2>&1`);
    assert.notEqual(r.status, 0, said(r));
    assert.equal(fs.readFileSync(path.join(wt, `api/${id}.txt`), 'utf8'), 'by-hand\n', id);
    assert.equal(originHas(F.org, id), was, id);
    if (then) assert.equal(g(['log', '-1', '--format=%s'], wt), 'mine', 'its commit is on the branch');
    else assert.ok(fs.existsSync(path.join(g(['rev-parse', '--absolute-git-dir'], wt), 'MERGE_HEAD')), 'its merge is still open');
    assert.match(said(r), then ? /is left as it is there, and not pushed/ : /but a merge is open there now/);
  }
});
test('a branch with no commit of its own moves to main, with no merge and no branch made on origin', () => {
  const id = 'api-15-fresh';
  F.ticket(id);
  const wt = path.join(old, '.worktrees', id);
  g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/main'], old);
  phase(id, 'spec');
  const main = mainMoves({ 'web/i.txt': 'i\n' });
  const r = update(id);
  assert.equal(r.status, 0, said(r));
  assert.equal(head(wt), main);
  assert.equal(originHas(F.org, id), null);
});
test('a submodule checked out there: refused when main changes it or the worker has, whatever git\'s config ignores', () => {
  const sub = path.join(old, 'api/sub');
  const grow = (at) => { write(path.join(at, 'x.txt'), `${Math.random()}\n`); g(['add', '-A'], at); g(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'sub'], at); return head(at); };
  fs.mkdirSync(sub);
  g(['init', '-q'], sub);
  const first = grow(sub);
  mainMoves({});
  mainMoves({ '.gitmodules': '[submodule "api/sub"]\n\tpath = api/sub\n\turl = ./api/sub\n\tignore = all\n' });
  const id = 'api-16-sub';
  const wt = start(id), mine = path.join(wt, 'api/sub');
  g(['clone', '-q', sub, mine], old);
  const refused = (re, what) => {
    const was = [head(wt), head(mine), originHas(F.org, id)];
    const r = update(id);
    assert.notEqual(r.status, 0, `${what}: ${said(r)}`);
    assert.match(said(r), re, what);
    assert.deepEqual([head(wt), head(mine), originHas(F.org, id)], was, what);
  };
  g(['config', 'diff.ignoreSubmodules', 'all'], old);
  try {
    // the worker's own commit in it, while main moves something else
    grow(mine);
    mainMoves({ 'web/j.txt': 'j\n' });
    refused(/uncommitted changes/, 'the worker\'s own commit in it');
    g(['checkout', '-q', first], mine);
    grow(sub);
    g(['update-index', '--cacheinfo', `160000,${head(sub)},api/sub`], old);
    g(['commit', '-q', '--allow-empty', '-m', 'main moves it'], old); // git says nothing changed, and commits the index
    g(['push', '-q', 'origin', 'main'], old);
    refused(/main changes the submodule api\/sub, which is checked out in .*: save what you need in it, then merge main there yourself .* or remove the folder if main dropped it/, 'main moves it');
  } finally { g(['config', '--unset', 'diff.ignoreSubmodules'], old); }
  // not checked out: nothing there to leave behind
  fs.rmSync(mine, { recursive: true });
  fs.mkdirSync(mine);
  g(['config', 'push.recurseSubmodules', 'only'], old);
  let r;
  try { r = update(id); } finally { g(['config', '--unset', 'push.recurseSubmodules'], old); }
  assert.equal(r.status, 0, `not checked out: ${said(r)}`);
  assert.equal(originHas(F.org, id), head(wt), 'the branch itself is pushed');
  assert.equal(g(['rev-parse', 'HEAD:api/sub'], wt), head(sub));
  // main puts a file in its place: git's merge would delete the checkout
  g(['clone', '-q', sub, mine], old);
  g(['rm', '-q', '-r', '--cached', 'api/sub'], old);
  fs.renameSync(sub, path.join(F.base, 'sub-away'));
  mainMoves({ 'api/sub': 'a file\n' });
  refused(/main changes the submodule api\/sub/, 'main replaces it');
});
test('a merge git can\'t commit is left open, and both runs say so', () => {
  const id = 'api-17-unsigned';
  const wt = start(id);
  mainMoves({ 'web/k.txt': 'k\n' });
  const was = head(wt);
  g(['config', 'commit.gpgSign', 'true'], old);
  g(['config', 'gpg.program', 'false'], old);
  let r;
  try { r = update(id); } finally { g(['config', '--unset', 'commit.gpgSign'], old); g(['config', '--unset', 'gpg.program'], old); }
  assert.notEqual(r.status, 0, said(r));
  assert.match(said(r), /but a merge is open there now: finish it, or drop it with git merge --abort/);
  assert.match(said(update(id)), /a merge is under way/);
  g(['merge', '--abort'], wt);
  assert.equal(update(id).status, 0);
  assert.equal(g(['rev-parse', 'HEAD^1'], wt), was);
});

test('origin refuses the push: said, and the next run pushes the merge already made', () => {
  const id = 'api-09-push';
  const wt = start(id);
  mainMoves({ 'web/e.txt': 'e\n' });
  const hook = path.join(F.org, 'hooks/pre-receive');
  write(hook, '#!/bin/sh\nexit 1\n');
  fs.chmodSync(hook, 0o755);
  const r = update(id);
  fs.rmSync(hook);
  assert.notEqual(r.status, 0, said(r));
  assert.match(said(r), /was refused \(.*pre-receive hook declined.*committed here and not on origin/);
  const now = head(wt);
  assert.notEqual(originHas(F.org, id), now);
  const again = update(id);
  assert.equal(again.status, 0, said(again));
  assert.equal(head(wt), now, 'no second merge');
  assert.equal(originHas(F.org, id), now);
});

test('an edit made while it runs is kept, whatever git\'s config stashes', () => {
  const id = 'api-11-meanwhile';
  const wt = start(id);
  mainMoves({ 'api/shared.txt': file({ 12: 'main here' }) });
  const mine = file({ 12: 'typed meanwhile' });
  // the worker writes just as the merge starts, after every check
  write(path.join(F.base, 'mine.txt'), mine);
  const was = head(wt);
  g(['config', 'merge.autoStash', 'true'], old);
  let r;
  try { r = meanwhile(id, `cp ${path.join(F.base, 'mine.txt')} ${path.join(wt, 'api/shared.txt')}`); } finally { g(['config', '--unset', 'merge.autoStash'], old); }
  assert.notEqual(r.status, 0, said(r));
  assert.match(said(r), /nothing committed or pushed there, but it has changes now, from a merge stopped halfway or from someone at work/);
  assert.equal(fs.readFileSync(path.join(wt, 'api/shared.txt'), 'utf8'), mine);
  assert.deepEqual([head(wt), originHas(F.org, id)], [was, was]);
});

test('git killed halfway through the merge: nothing committed or pushed, and both runs say what may be left', () => {
  const id = 'api-12-killed';
  const wt = start(id);
  mainMoves({ 'api/slow.txt': 'slow\n', 'api/shared.txt': file({ 14: 'main here' }) });
  const bin = path.join(F.base, 'killed-git'), mark = path.join(F.base, 'writing');
  // git is stopped while it writes api/slow.txt: its filter says so and holds it there
  write(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = merge ] && { ${REAL} "$@" & p=$!; while [ ! -e ${mark} ] && kill -0 $p 2>/dev/null; do sleep 0.1; done; kill -TERM $p; wait $p; exit $?; }; done\nexec ${REAL} "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const attributes = path.join(old, '.git/info/attributes');
  g(['config', 'filter.slow.smudge', `sh -c 'touch ${mark}; sleep 3; cat'`], old);
  write(attributes, 'api/slow.txt filter=slow\n');
  const was = head(wt);
  let r;
  try { r = update(id, as(id), { PATH: `${bin}${path.delimiter}${process.env.PATH}` }); } finally { fs.rmSync(attributes); g(['config', '--unset', 'filter.slow.smudge'], old); }
  assert.notEqual(r.status, 0, said(r));
  assert.ok(fs.existsSync(mark), 'it was stopped while it wrote');
  assert.match(said(r), /nothing committed or pushed there, but it has changes now/);
  const next = update(id);
  assert.notEqual(next.status, 0, said(next));
  assert.match(said(next), /or drop them if a merge that was stopped halfway left them/);
  assert.deepEqual([head(wt), originHas(F.org, id)], [was, was]);
});

test('the docs that say to merge main into a branch, and merge\'s refusal, name the command', () => {
  const part = (f, h) => { const t = fs.readFileSync(path.join(kit, 'process', f), 'utf8'); const i = t.indexOf(`\n## ${h}`); assert.ok(i >= 0, h); const j = t.indexOf('\n## ', i + 4); return t.slice(i, j < 0 ? undefined : j); };
  for (const [f, h] of [['worker.md', '3. '], ['worker.md', '4. '], ['worker.md', '8. '], ['supervisor.md', '5. ']]) assert.match(part(f, h), /`(?:devteam\.mjs )?update <id>`/, `${f} §${h}`);
  const shared = part('supervisor.md', '5. ').match(/A worker on such a file merges main[^;]*;/);
  assert.match(shared?.[0] ?? '', /`devteam\.mjs update <id>`/, 'supervisor.md §5, a worker on a shared file');
  assert.match(part('supervisor.md', '5. ').match(/\*\*A ticket's branch behind main\.\*\*.*/)?.[0] ?? '', /`devteam\.mjs update <id>` merges main into it/, 'supervisor.md §5, who runs it when');
  assert.doesNotMatch(part('worker.md', '8. '), /Merge `origin\/main` into your branch/);
  // merge's refusal as it is printed, where origin's tip is not this machine's and main can't be read
  const R = { settings: { main_branch: 'trunk' }, git: (args) => (args[0] === 'rev-parse' ? 'a'.repeat(40) : null) };
  const refusal = (branch) => pushedFromOwnerFails(R, branch, 'b'.repeat(40))[0];
  assert.match(refusal('ticket/api-01-clean'), /isn't this box's .*take in or drop what origin has there first, then bring it up to date with trunk with update api-01-clean, then merge again$/);
  assert.match(refusal('chore-notes'), /isn't this box's .*Push it from that worktree, then merge again$/);
  assert.doesNotMatch(refusal('ticket/api-01-clean'), /gh pr update-branch/);
});

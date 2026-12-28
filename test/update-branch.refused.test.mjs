// kit-2128: update <id> refuses, with its reason, and nothing moves: not on origin, not in the worktree.
// One world, spoiled one way at a time; unspoiled, the last test updates it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { write } from './lib/kit.mjs';
import { updateFixture } from './lib/update-branch-fixture.mjs';

const F = updateFixture('update-branch-refused');
after(() => F.done());
const { old, g, as, file, said, head, originHas, disk, mainMoves, commit, start, update } = F;

// one world, spoiled one way at a time: each is refused with its reason, and nothing moves
const REF = 'api-05-refused';
const refWt = start(REF);
mainMoves({ 'web/b.txt': 'b\n' });
function refusal(spoil, re, env = {}) {
  const undo = spoil();
  const was = fs.existsSync(refWt) ? disk(refWt) : null;
  const there = originHas(F.org, REF);
  try {
    const r = update(REF, as(REF), env);
    assert.notEqual(r.status, 0, said(r));
    assert.match(said(r), re);
    assert.match(said(r), /nothing changed/);
    if (was) assert.deepEqual(disk(refWt), was);
    assert.equal(originHas(F.org, REF), there);
  } finally { undo(); }
}
test('refused: a changed file', () => refusal(() => { fs.appendFileSync(path.join(refWt, `api/${REF}.txt`), 'more\n'); return () => g(['checkout', '-q', '--', '.'], refWt); }, /uncommitted changes/));
test('refused: a new file', () => refusal(() => { write(path.join(refWt, 'api/new.txt'), 'new\n'); return () => fs.rmSync(path.join(refWt, 'api/new.txt')); }, /uncommitted changes/));
test('refused: no worktree', () => refusal(() => { fs.renameSync(refWt, `${refWt}-away`); return () => fs.renameSync(`${refWt}-away`, refWt); }, new RegExp(`is gone: run worker ${REF} --resume`)));
test('refused: a merge under way', () => refusal(() => {
  g(['merge', '-q', '--no-ff', '--no-commit', g(['commit-tree', '-p', 'HEAD~1', '-m', 'side', 'HEAD~1^{tree}'], refWt)], refWt);
  return () => spawnSync('git', ['merge', '--abort'], { cwd: refWt });
}, /a merge is under way/));
test('refused: another git at work there', () => refusal(() => { const lock = path.join(g(['rev-parse', '--absolute-git-dir'], refWt), 'index.lock'); fs.writeFileSync(lock, ''); return () => fs.rmSync(lock); }, /another git command is under way/));
test('refused: another branch checked out there', () => refusal(() => { g(['checkout', '-q', '--detach'], refWt); return () => g(['checkout', '-q', `ticket/${REF}`], refWt); }, /is not on ticket\//));
test('refused: origin has commits the worktree lacks', () => {
  const at = head(refWt);
  refusal(() => { g(['push', '-q', 'origin', `${g(['commit-tree', '-p', at, '-m', 'elsewhere', `${at}^{tree}`], refWt)}:refs/heads/ticket/${REF}`], refWt); return () => g(['push', '-q', '-f', 'origin', `${at}:refs/heads/ticket/${REF}`], refWt); }, /has commits the worktree lacks/);
});
test('refused: origin has moved on and so has the worktree: the advice is one git can follow', () => {
  const at = head(refWt);
  refusal(() => {
    g(['push', '-q', 'origin', `${g(['commit-tree', '-p', at, '-m', 'elsewhere', `${at}^{tree}`], refWt)}:refs/heads/ticket/${REF}`], refWt);
    commit(refWt, { [`api/${REF}.txt`]: 'and here\n' });
    return () => { g(['reset', '-q', '--hard', at], refWt); g(['push', '-q', '-f', 'origin', `${at}:refs/heads/ticket/${REF}`], refWt); };
  }, /\(git merge origin\/ticket\//);
});
test('refused: commits of the worker\'s own that are not on origin, behind main or not', () => {
  const at = head(refWt);
  refusal(() => { commit(refWt, { [`api/${REF}.txt`]: 'not pushed\n' }); return () => g(['reset', '-q', '--hard', at], refWt); }, /is not on origin, and update pushes only the merges it makes: push the branch first/);
  // a merge of main with an edit of its own is the worker's too
  refusal(() => { g(['fetch', '-q', 'origin'], refWt); g(['merge', '-q', '--no-ff', '--no-commit', 'origin/main'], refWt); commit(refWt, { [`api/${REF}.txt`]: 'edited in the merge\n' }, 'merge'); return () => g(['reset', '-q', '--hard', at], refWt); }, /is not on origin, and update pushes only the merges it makes/);
  // and so is a clean merge of a branch that is not main
  refusal(() => { const side = g(['commit-tree', '-p', at, '-m', 'side', `${at}^{tree}`], refWt); g(['merge', '-q', '--no-ff', '-m', 'side', side], refWt); return () => g(['reset', '-q', '--hard', at], refWt); }, /is not on origin, and update pushes only the merges it makes/);
});
test('refused: main has a file where the worktree holds one git ignores, or changes one marked unwatched', () => {
  const mine = path.join(refWt, 'api/local/notes.txt');
  const land = (files) => mainMoves(files);
  const exclude = path.join(old, '.git/info/exclude'), had = fs.readFileSync(exclude, 'utf8');
  land({ 'api/local/notes.txt': 'main has it now\n', 'api/shared.txt': file({ 9: 'main here' }) });
  try {
    refusal(() => { fs.appendFileSync(exclude, 'api/local\n'); write(mine, 'the only copy\n'); return () => fs.rmSync(path.join(refWt, 'api/local'), { recursive: true }); }, /changes api\/local\/notes\.txt, and what is there .* is ignored by git/);
    // a file where main now has the folder
    refusal(() => { fs.writeFileSync(path.join(refWt, 'api/local'), 'a file\n'); return () => fs.rmSync(path.join(refWt, 'api/local'), { recursive: true }); }, /changes api\/local\/notes\.txt, and what is there/);
    // a folder of them where main now has a file
    land({ 'api/box': 'a file on main\n' });
    refusal(() => { fs.appendFileSync(exclude, 'api/box/\n'); write(path.join(refWt, 'api/box/deep/x.txt'), 'the only copy\n'); return () => fs.rmSync(path.join(refWt, 'api/box'), { recursive: true }); }, /changes api\/box, and what is there/);
    // names git prints raw: one that is no UTF-8, and one that begins with a space, first in git's list of untracked files
    for (const bytes of [...(process.platform === 'darwin' ? [] : [Buffer.from([0x61, 0xff, 0x62])]), Buffer.from(' first')]) {
      const at = (dir) => Buffer.concat([Buffer.from(`${dir}/`), bytes]);
      fs.writeFileSync(at(old), 'main has it now\n');
      land({});
      refusal(() => { fs.appendFileSync(exclude, bytes[0] === 0x20 ? '/ first\n' : '/a?b\n'); fs.writeFileSync(at(refWt), 'the only copy\n'); fs.rmSync(path.join(refWt, 'api/local'), { recursive: true, force: true }); return () => fs.unlinkSync(at(refWt)); }, /and what is there in .* is ignored by git/);
      fs.unlinkSync(at(old));
      land({});
    }
  } finally { fs.writeFileSync(exclude, had); }
  for (const flag of ['assume-unchanged', 'skip-worktree']) refusal(() => { g(['update-index', `--${flag}`, 'api/shared.txt'], refWt); fs.appendFileSync(path.join(refWt, 'api/shared.txt'), 'mine\n'); return () => { g(['update-index', `--no-${flag}`, 'api/shared.txt'], refWt); g(['checkout', '-q', '--', 'api/shared.txt'], refWt); }; }, /changes api\/shared\.txt, and what is there/);
});
test('refused: a git without merge-tree --write-tree', () => {
  const bin = path.join(F.base, 'old-git'), real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  write(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = merge-tree ] && { echo "usage: git merge-tree <base-tree> <branch1> <branch2>" >&2; exit 129; }; done\nexec ${real} "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  refusal(() => () => {}, /it needs git 2\.38 or newer/, { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
});
test('refused: merge_method rebase', () => {
  // the owner's setting, so it counts from origin's main
  const land = (fn) => { F.edit(fn); mainMoves({}); };
  refusal(() => { land((j) => { j.merge_method = 'rebase'; }); return () => land((j) => { delete j.merge_method; }); }, /merge_method is rebase.*rebase it onto main/);
});
test('refused: origin can\'t be read', () => refusal(() => { fs.renameSync(F.org, `${F.org}-away`); fs.mkdirSync(F.org); return () => { fs.rmdirSync(F.org); fs.renameSync(`${F.org}-away`, F.org); }; }, /couldn't read origin/));
test('the same world, not spoiled, is updated (the control)', () => { const r = update(REF); assert.equal(r.status, 0, said(r)); });

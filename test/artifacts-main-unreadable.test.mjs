// When git can't read main, landedArtifacts says so (its list carries `unread`, the reason) and
// 'artifact archive' and 'artifact restore' say main could not be read, never that the artifact isn't
// there (kit-2271). A main that reads, with or without an artifacts folder, answers as before.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { threadsFixture, write } from './lib/kit.mjs';

const REL = 'docs/devteam/project/artifacts';
const SUP = { DEVTEAM_ROLE: 'supervisor' };

// One fixture for the file: each case that breaks main puts back what it broke.
let F;
const git = (...args) => execFileSync('git', args, { cwd: F.old, encoding: 'utf8' }).trim();
const landed = () => JSON.parse(F.sup(['artifacts', '--json'])).filter((a) => a.at === 'main').map((a) => a.slug).sort();
const missing = (args) => {
  const no = F.fails(args, SUP);
  assert.match(no, /no artifact by that name on main/, args.join(' '));
  assert.doesNotMatch(no, /could not read main/, args.join(' '));
};
const unread = (args) => {
  const no = F.fails(args, SUP);
  assert.match(no, /could not read main/, args.join(' '));
  assert.doesNotMatch(no, /no artifact by that name on main/, args.join(' '));
};
// take one object out of the store, as a damaged disk would, while fn runs
const without = (id, fn) => {
  const f = path.join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'objects', id.slice(0, 2), id.slice(2));
  fs.renameSync(f, `${f}.lost`);
  try { fn(); } finally { fs.renameSync(`${f}.lost`, f); }
};

before(() => { F = threadsFixture('main-unread'); });
after(() => F?.done());

test('a main with no artifacts folder reads: the name is missing', () => {
  assert.equal(git('ls-tree', 'origin/main', '--', REL), '', 'main has no artifacts folder');
  assert.deepEqual(landed(), []);
  missing(['artifact', 'archive', 'a-one']);
});

test("a file where main's artifacts folder would be reads too: the name is missing", () => {
  const was = git('rev-parse', 'HEAD');
  write(path.join(F.old, REL), 'not a folder\n');
  git('add', '-A', REL);
  git('commit', '-qm', 'a file there');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.match(git('ls-tree', 'origin/main', '--', REL), /^100644 blob /, 'main has a file there');
  missing(['artifact', 'archive', 'a-one']);
  git('reset', '-q', '--hard', was);
  git('update-ref', 'refs/remotes/origin/main', was);
});

test('a main that reads lists its artifacts; a name not on it is missing', () => {
  for (const s of ['a-one', 'a-two']) {
    write(path.join(F.old, REL, s, 'artifact.json'), JSON.stringify({ v: 1, title: `Title ${s}`, summary: 'A page', by: 'supervisor', for: [`goal:${F.goal}`] }));
    write(path.join(F.old, REL, s, 'index.html'), '<!doctype html><html><body><p>a page</p></body></html>');
  }
  git('add', '-A', REL);
  git('commit', '-qm', 'artifacts');
  git('push', '-q', 'origin', 'HEAD:main');
  assert.deepEqual(landed(), ['a-one', 'a-two']);
  missing(['artifact', 'archive', 'a-none']);
});

test("the artifacts folder's tree can't be read: archive and restore say main could not be read", () => {
  without(git('rev-parse', `origin/main:${REL}`), () => {
    unread(['artifact', 'archive', 'a-one']);
    unread(['artifact', 'restore', 'a-one']);
  });
});

test("main's own tree can't be read: archive says main could not be read", () => {
  without(git('rev-parse', 'origin/main^{tree}'), () => unread(['artifact', 'archive', 'a-one']));
});

test("one artifact's tree can't be read: that name is unread; another is archived, and one not there is missing", () => {
  // described before, an artifact comes from run/cache by its tree id: this one is asked for afresh
  fs.rmSync(path.join(F.old, 'docs/devteam/run/cache/artifacts-landed.json'), { force: true });
  without(git('rev-parse', `origin/main:${REL}/a-one`), () => {
    unread(['artifact', 'archive', 'a-one']);
    assert.match(F.sup(['artifact', 'archive', 'a-two']), /archived a-two/);
    missing(['artifact', 'archive', 'a-none']);
  });
});

test("origin's main can't be read and the local one is behind: a name it lacks is unread, one it has is found", () => {
  const two = git('rev-parse', 'HEAD'); // a-one and a-two, the only commit since main had none
  write(path.join(F.old, REL, 'a-three', 'artifact.json'), JSON.stringify({ v: 1, title: 'Title a-three', summary: 'A page', by: 'supervisor', for: [`goal:${F.goal}`] }));
  write(path.join(F.old, REL, 'a-three', 'index.html'), '<!doctype html><html><body><p>a page</p></body></html>');
  git('add', '-A', REL);
  git('commit', '-qm', 'a third artifact');
  git('push', '-q', 'origin', 'HEAD:main');
  const tip = git('rev-parse', 'origin/main');
  git('checkout', '-q', '--detach');
  git('pack-refs', '--all'); // origin's main has no file of its own now, only its line in packed-refs
  const local = (at, fn) => { git('update-ref', 'refs/heads/main', at); without(tip, fn); };
  local(two, () => {
    unread(['artifact', 'archive', 'a-three']);
    assert.match(F.sup(['artifact', 'restore', 'a-two']), /restored a-two/);
  });
  // the local one from before main had an artifacts folder at all
  local(git('rev-parse', `${two}^`), () => unread(['artifact', 'archive', 'a-three']));
  // origin's main as a crash can leave it: its file there, and empty
  git('update-ref', 'refs/heads/main', two);
  const file = path.resolve(F.old, git('rev-parse', '--git-path', 'refs/remotes/origin/main'));
  write(file, '');
  unread(['artifact', 'archive', 'a-three']);
  fs.rmSync(file);
  assert.equal(git('rev-parse', 'origin/main'), tip, 'the packed one again');
  // a local main and no origin's: nothing says it is behind
  git('update-ref', '-d', 'refs/remotes/origin/main');
  missing(['artifact', 'archive', 'a-three']);
  git('update-ref', 'refs/remotes/origin/main', tip);
});

test('no main branch resolves: archive says main could not be read; once it does, the artifact is archived', () => {
  const at = git('rev-parse', 'origin/main');
  git('checkout', '-q', '--detach');
  git('update-ref', '-d', 'refs/remotes/origin/main');
  git('branch', '-q', '-D', 'main');
  unread(['artifact', 'archive', 'a-one']);
  git('update-ref', 'refs/remotes/origin/main', at);
  assert.match(F.sup(['artifact', 'archive', 'a-one']), /archived a-one/);
});

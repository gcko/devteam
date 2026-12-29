// What the artifact-versions-order test files share (kit-2299): artifacts landed and drafted at a date, and the
// versions listed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { write } from './kit.mjs';
import { cliRead } from './cli-source.mjs';

export const ARTIFACTS_REL = 'docs/devteam/project/artifacts';
export const page = (n) => ({
  'artifact.json': JSON.stringify({ v: 1, title: 'Order mock', summary: 'A page with versions', by: 'supervisor', for: [] }),
  'index.html': `<!doctype html><html><body><p>v${n}</p></body></html>`,
});
// git in a folder, its commit dated `when` (author and committer), as a commit made then
export const gitAt = (cwd, when, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...(when ? { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } : {}) } }).trim();
export const putIn = (dir, files) => { for (const [rel, text] of Object.entries(files)) write(path.join(dir, rel), text); };
// every file's mtime set, as a fresh checkout or an edit sets it
export const touchAll = (dir, when) => { for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), when, when); };
// an artifact landed on main at a date: its tree and commit
export function landAt(F, slug, files, when) {
  const dir = path.join(F.old, ARTIFACTS_REL, slug);
  fs.rmSync(dir, { recursive: true, force: true });
  putIn(dir, files);
  gitAt(F.old, when, ['add', '-A', dir]);
  gitAt(F.old, when, ['commit', '-qm', `artifact: ${slug} at ${when}`]);
  gitAt(F.old, null, ['push', '-q', 'origin', 'main']);
  return { tree: gitAt(F.old, null, ['rev-parse', `HEAD:${ARTIFACTS_REL}/${slug}`]), commit: gitAt(F.old, null, ['rev-parse', 'HEAD']), when };
}
export const wtDir = (F, name, slug) => path.join(F.old, '.worktrees', name, ARTIFACTS_REL, slug);
// a worktree that is its own git checkout, the artifact committed at `when`, its files touched now
export function draftAt(F, name, slug, files, when) {
  const root = path.join(F.old, '.worktrees', name);
  putIn(wtDir(F, name, slug), files);
  if (!fs.existsSync(path.join(root, '.git'))) gitAt(root, null, ['init', '-q']);
  gitAt(root, when, ['add', '-A']);
  gitAt(root, when, ['commit', '-qm', `draft at ${when}`]);
  touchAll(wtDir(F, name, slug), new Date());
  return root;
}
// a plain folder under .worktrees/ (no checkout of its own) holding a copy
export const plainCopy = (F, name, slug, files) => putIn(wtDir(F, name, slug), files);
export const versions = (F, slug) => JSON.parse(F.owner(['artifact', 'versions', slug, '--json'])).versions;
// run/cache's tree fingerprints, {} when there is no such file
export const treeFps = (F) => { try { return JSON.parse(cliRead(fs.readFileSync, fs, path.join(F.old, 'docs/devteam/run/cache/artifact-tree-fps.json'), 'utf8')); } catch { return {}; } };
// a branch fetched from another machine (refs/devteam-remote/, kit-750): far-mock added at `page`,
// then the tip changes something else at `tip`; its tip sha
export function remoteBranch(F, branch, base, pageAt, tipAt) {
  const side = path.join(path.dirname(F.old), 'order-side');
  gitAt(F.old, null, ['worktree', 'add', '-q', '-b', 'order-side', side, base]);
  putIn(path.join(side, ARTIFACTS_REL, 'far-mock'), page('far'));
  gitAt(side, pageAt, ['add', '-A']);
  gitAt(side, pageAt, ['commit', '-qm', 'far-mock']);
  write(path.join(side, 'other.txt'), 'later, not the artifact');
  gitAt(side, tipAt, ['add', '-A']);
  gitAt(side, tipAt, ['commit', '-qm', 'unrelated']);
  const tip = gitAt(side, null, ['rev-parse', 'HEAD']);
  gitAt(F.old, null, ['update-ref', `refs/devteam-remote/${branch}`, tip]);
  gitAt(F.old, null, ['worktree', 'remove', '--force', side]);
  gitAt(F.old, null, ['branch', '-qD', 'order-side']);
  return tip;
}

// git on PATH writing each call's arguments to a file: run(args) runs devteam.mjs through it and
// gives its output and the git calls it made
export function gitSpy(F) {
  const bin = path.join(path.dirname(F.old), 'order-bin');
  const calls = path.join(path.dirname(F.old), 'order-git-calls.txt');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  write(path.join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\nexec '${real}' "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  return (args) => { fs.writeFileSync(calls, ''); const out = F.owner(args, env); return { out, calls: cliRead(fs.readFileSync, fs, calls, 'utf8').split('\n').filter(Boolean) }; };
}

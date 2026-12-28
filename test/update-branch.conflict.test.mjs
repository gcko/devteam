// kit-2128: update <id> where main conflicts (nothing changes, one message to the worker, the supervisor's
// owed move while no worker is live), on a ticket with records in home, and with no forge and no remote.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { hasTmux, json, write } from './lib/kit.mjs';
import { homeRecords } from './lib/multirepo-home-fixture.mjs';
import { updateFixture } from './lib/update-branch-fixture.mjs';

const F = updateFixture('update-branch-conflict');
after(() => F.done());
const { old, g, okIn, ticket, SUP, as, file, CODE, said, head, originHas, phase, launched, ended, suspended, disk, window, mainMoves, commit, start, update, messages, moveOf } = F;

test('merge\'s flags: a folder main renamed is a conflict, whatever git\'s config says', () => {
  const id = 'api-02-flags';
  const wt = start(id, { 'api/dir/three.txt': 'three\n' });
  g(['mv', 'api/dir', 'api/moved'], old);
  mainMoves({});
  g(['config', 'merge.directoryRenames', 'true'], old);
  let r;
  const was = disk(wt);
  try { r = update(id); } finally { g(['config', '--unset', 'merge.directoryRenames'], old); }
  assert.notEqual(r.status, 0, said(r));
  assert.match(said(r), /both change .*three\.txt/);
  assert.deepEqual(disk(wt), was);
});

test('a file with CRLF line ends: only the part in conflict is named', () => {
  const id = 'api-15-crlf', crlf = (a, b) => CODE(a, b).replaceAll('\n', '\r\n');
  mainMoves({ 'api/crlf.mjs': crlf(1, 2) });
  start(id, { 'api/crlf.mjs': crlf('ours', 2) });
  mainMoves({ 'api/crlf.mjs': crlf('theirs', 2) });
  assert.match(said(update(id)), /both change api\/crlf\.mjs \(alpha\)\. Nothing/);
});

test('a conflict: nothing changes, one message with the files and parts, and the supervisor\'s move while no worker is live', () => {
  const id = 'api-06-clash';
  const wt = start(id, { 'api/code.mjs': CODE(1, 'ours'), 'api/shared.txt': file({ 20: 'ours' }) });
  const main = mainMoves({ 'api/code.mjs': CODE(1, 'theirs'), 'api/shared.txt': file({ 20: 'theirs', 35: 'main here' }) });
  const was = disk(wt);
  const there = originHas(F.org, id);
  phase(id, 'awaiting-word');
  const r = update(id, SUP);
  assert.notEqual(r.status, 0, said(r));
  assert.deepEqual(disk(wt), was, 'byte for byte as it was, no merge under way');
  assert.equal(originHas(F.org, id), there);
  const [m, ...more] = messages(id);
  assert.equal(more.length, 0, 'one message');
  assert.deepEqual([m.kind, m.kit, m.sha, m.ticket, m.by], ['info', true, main, id, 'supervisor']);
  assert.match(m.text, /api\/code\.mjs \(beta\); api\/shared\.txt\./, 'the files, and the part of the one that has parts');
  assert.ok(!/alpha/.test(m.text), 'not a part that is not in conflict');
  update(id, SUP);
  update(id);
  assert.equal(messages(id).length, 1, 'said once while nothing changed');
  // a live worker has it: no move of the supervisor's
  assert.notEqual(moveOf(id).move, 'resume-worker');
  ended(id);
  const mv = moveOf(id);
  assert.deepEqual([mv.move, mv.holder, mv.flag, mv.ref, mv.command], ['resume-worker', 'supervisor', 'owed', { kind: 'm', id: m.id }, `worker ${id} --resume`]);
  assert.match(mv.words, /api\/code\.mjs \(beta\)/);
  // where the row would else say to merge it
  for (const p of ['merging', 'done']) { phase(id, p); assert.equal(moveOf(id).move, 'resume-worker', `at ${p}`); }
  phase(id, 'awaiting-word');
  assert.equal(json(okIn(old, ['moves', '--json'], SUP)).moves.filter((x) => x.subject === `ticket:${id}`).length, 1);
  // started again: live while its window is there, and not once the window is gone
  launched(id);
  if (hasTmux) {
    const w = window(id);
    assert.notEqual(moveOf(id).move, 'resume-worker', 'its window is there');
    // ended in the log, its window still open: someone may be there
    ended(id);
    assert.notEqual(moveOf(id).move, 'resume-worker', 'ended, its window still open');
    launched(id);
    w.close();
    assert.match(moveOf(id).words, /^Resume the worker \(its window is gone\): main at /);
    // suspended: the message, held for its window, wakes it
    suspended(id);
    assert.notEqual(moveOf(id).move, 'resume-worker', 'suspended');
    launched(id);
  } else ended(id);
  // the branch holds that main: the move goes, though main has moved again since
  spawnSync('git', ['merge', '-q', main], { cwd: wt });
  commit(wt, { 'api/code.mjs': CODE(1, 'both'), 'api/shared.txt': file({ 20: 'both', 35: 'main here' }) }, 'resolved');
  mainMoves({ 'web/c.txt': 'c\n' });
  assert.notEqual(moveOf(id)?.move, 'resume-worker');
});

test('many files in conflict: the message stays within 600 characters and says how many it leaves out; the command names all', () => {
  const id = 'api-07-many';
  const names = Array.from({ length: 30 }, (_, i) => `api/a-rather-long-folder-name/file-number-${i}.txt`);
  start(id, Object.fromEntries(names.map((n) => [n, 'ours\n'])));
  mainMoves(Object.fromEntries(names.map((n) => [n, 'theirs\n'])));
  const r = update(id);
  assert.notEqual(r.status, 0);
  for (const n of names) assert.ok(said(r).includes(n), n);
  const [m] = messages(id);
  assert.ok(m.text.length <= 600);
  assert.equal((m.text.match(/file-number/g) ?? []).length + Number(m.text.match(/and (\d+) more file/)[1]), 30);
});

test('a records-in-home ticket: the code branch and home\'s, each only when behind; one that can\'t go stops both', () => {
  const id = 'console-01-two';
  ticket(id);
  const wt = path.join(old, '.worktrees', id);
  g(['worktree', 'add', '-q', '-b', `ticket/${id}`, wt, 'origin/trunk'], F.console);
  commit(wt, { 'src/mine.js': 'mine\n' });
  g(['push', '-q', 'origin', `ticket/${id}`], wt);
  const { rw } = homeRecords(F, id, { 'spec.md': '# spec\n' });
  phase(id, 'build');
  // home alone moved: only the records branch
  const home1 = mainMoves({ 'web/f.txt': 'f\n' });
  const code0 = head(wt);
  const one = update(id);
  assert.equal(one.status, 0, said(one));
  assert.equal(head(wt), code0);
  assert.equal(g(['rev-parse', 'HEAD^2'], rw), home1);
  assert.equal(originHas(F.org, id), head(rw));
  assert.equal(g(['diff', '--name-only', `${home1}...HEAD`], rw), `docs/devteam/project/tickets/${id}/spec.md`, 'only its records');
  // both moved
  const trunk = mainMoves({ 'src/theirs.js': 'theirs\n' }, F.console, 'trunk');
  const home2 = mainMoves({ 'web/f.txt': 'ff\n' });
  const rec1 = head(rw);
  // the records worktree gone: the code branch stays too
  fs.renameSync(rw, `${rw}-away`);
  const gone = update(id);
  fs.renameSync(`${rw}-away`, rw);
  assert.notEqual(gone.status, 0, said(gone));
  assert.match(said(gone), /its records.*is gone/);
  assert.deepEqual([head(wt), head(rw)], [code0, rec1]);
  const two = update(id);
  assert.equal(two.status, 0, said(two));
  assert.deepEqual([g(['rev-parse', 'HEAD^2'], wt), g(['rev-parse', 'HEAD^2'], rw)], [trunk, home2]);
  assert.deepEqual([originHas(F.consoleOrigin, id), originHas(F.org, id)], [head(wt), head(rw)]);
  // a conflict in the records is read against home, for the message and for the move
  commit(rw, { 'web/f.txt': 'from the records\n' });
  g(['push', '-q', 'origin', `ticket/${id}`], rw);
  const home3 = mainMoves({ 'web/f.txt': 'fff\n' });
  const c = update(id);
  assert.notEqual(c.status, 0, said(c));
  assert.equal(messages(id).at(-1).sha, home3);
  launched(id); ended(id);
  assert.equal(moveOf(id).move, 'resume-worker');
  spawnSync('git', ['merge', '-q', '-X', 'ours', home3], { cwd: rw });
  assert.notEqual(moveOf(id)?.move, 'resume-worker');
});

test('no forge is called, and with no remote the local main is merged and nothing pushed', () => {
  const id = 'api-10-alone';
  const wt = start(id);
  const bin = path.join(F.base, 'bin'), called = path.join(F.base, 'gh-called');
  write(path.join(bin, 'gh'), `#!/bin/sh\necho "$@" >> ${called}\nexit 1\n`);
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  const there = originHas(F.org, id);
  g(['remote', 'rename', 'origin', 'gone'], old);
  g(['config', '--remove-section', 'remote.gone'], old);
  write(path.join(old, 'web/g.txt'), 'g\n');
  g(['add', '-A'], old);
  g(['commit', '-qm', 'local main'], old);
  const r = update(id, as(id), { PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  assert.equal(r.status, 0, said(r));
  assert.match(r.out, /no remote, so nothing pushed/);
  assert.equal(g(['rev-parse', 'HEAD^2'], wt), head(old));
  assert.equal(originHas(F.org, id), there);
  assert.equal(fs.existsSync(called), false, 'gh was never called');
});

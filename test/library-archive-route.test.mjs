// POST /api/artifact/archive?slug= (artifact-archive@1, kit-2184): the Library's Archive and Restore, run
// as the owner's own command. One fixture project and one dashboard shared by the file; each case leaves
// a-one and a-two unarchived. The first case holds test/contracts/artifact-archive.md's examples to the
// contract's own words, the log's schema and (below) what the server really answers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { kit, threadsFixture, dashboardOnFreePort, until, write, REAL_GIT } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const ART = 'docs/devteam/project/artifacts';
const MD = cliRead(fs.readFileSync, fs, path.join(kit, '../../test/contracts/artifact-archive.md'), 'utf8');
const EX = Object.fromEntries([...MD.matchAll(/^Example `([a-z-]+)`:\n\n```json\n([\s\S]*?)\n```$/gm)].map(([, name, text]) => [name, JSON.parse(text)]));

let F;
let d;
let base;
let gate;
before(async () => {
  F = threadsFixture('archive-route');
  for (const s of ['a-one', 'a-two']) {
    write(path.join(F.old, ART, s, 'artifact.json'), JSON.stringify({ v: 1, title: `Title ${s}`, summary: 'A page to point at', by: 'supervisor', for: [] }));
    write(path.join(F.old, ART, s, 'index.html'), '<!doctype html><html><body><p>a page</p></body></html>');
  }
  F.g(['add', '-A', ART], F.old);
  F.g(['commit', '-qm', 'artifacts'], F.old);
  F.g(['push', '-q', 'origin', 'HEAD:main'], F.old);
  const wt = path.join(F.old, '.worktrees', 'arch-draft');
  F.g(['worktree', 'add', '-q', '--detach', wt], F.old);
  write(path.join(wt, ART, 'd-new', 'artifact.json'), JSON.stringify({ v: 1, title: 'A draft', summary: 'Not on main', by: 'supervisor', for: [] }));
  write(path.join(wt, ART, 'd-new', 'index.html'), '<!doctype html><html><body><p>a draft</p></body></html>');
  // a git ahead of the real one on the dashboard's PATH, which its owner children inherit: while the
  // file `gate` is there, an owner child's read of main's artifacts says it is waiting (gate.<pid>) and
  // waits for the gate to go, for 60 s at most
  const shim = path.join(F.base, 'git-gate');
  gate = path.join(F.base, 'gate');
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\ncase " $* " in *" ls-tree "*":${ART} "*) if [ -e "${gate}" ]; then : > "${gate}.$$"; i=0; while [ -e "${gate}" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i + 1)); done; fi ;; esac\nexec "${REAL_GIT}" "$@"\n`, { mode: 0o755 });
  d = await dashboardOnFreePort(F.old, { ...F.env({}), PATH: `${shim}${path.delimiter}${process.env.PATH}` });
  base = `http://127.0.0.1:${d.port}`;
});
after(async () => { await d?.dash.stop(); F?.done(); });

// a request as the page sends it; a header given null is not sent
function ask(route, { method = 'POST', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: d.port, method, path: route, headers: Object.fromEntries(Object.entries({ Origin: base, 'Content-Type': 'application/json', ...headers }).filter(([, v]) => v !== null)) }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json, text }); });
    });
    r.on('error', reject);
    r.end(body ?? undefined);
  });
}
const press = (slug, archived, o = {}) => ask(`/api/artifact/archive?slug=${slug}`, { body: JSON.stringify({ archived }), ...o });
const lines = () => fs.readdirSync(F.logDir).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(F.logDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((l) => l.type === 'artifact');
const inData = async (slug) => (await ask('/api/data', { method: 'GET' })).json.library.artifacts.find((a) => a.slug === slug && a.at === 'main');

test('K1: every example of the contract parses, and says what its tables say', () => {
  assert.deepEqual(Object.keys(EX).sort(), ['busy', 'done', 'failed', 'lists', 'none', 'question', 'request', 'via-cleanup', 'via-goal', 'via-owner', 'via-supervisor']);
  assert.equal(MD.match(/^```json$/gm).length, Object.keys(EX).length, 'every json block is a named example');
  assert.equal(typeof EX.request.archived, 'boolean');
  for (const why of ['none', 'busy', 'failed']) {
    assert.deepEqual(Object.keys(EX[why]), ['why', 'words'], why);
    assert.equal(EX[why].why, why);
  }
  const L = EX.lists;
  assert.deepEqual(Object.keys(L), ['offer', 'unnamed', 'waiting', 'unsettled']);
  for (const [list, keys] of [['offer', ['slug', 'title', 'shipped']], ['unnamed', ['slug', 'title']], ['waiting', ['slug', 'title', 'reason']]]) {
    assert.ok(L[list].length, list);
    for (const r of L[list]) assert.deepEqual(Object.keys(r), keys, list);
  }
  for (const s of L.offer.flatMap((r) => r.shipped)) {
    assert.match(s.ref, /^(goal|feature|ticket):./);
    assert.ok(s.title && (s.ref.startsWith('ticket:') ? ['merged', 'elsewhere'] : ['met']).includes(s.how), JSON.stringify(s));
  }
  assert.deepEqual(Object.keys(L.unsettled), ['id', 'state']);
  assert.ok(['corrected', 'started', 'answered', 'open'].includes(L.unsettled.state));
  if (L.unsettled.state === 'open') assert.ok(L.waiting.some((r) => r.reason === 'a question about it is open'), 'a page the open question names is waiting');
  const slugs = [...L.offer, ...L.unnamed, ...L.waiting].map((r) => r.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'an artifact is in one list');
});

test('K2: the contract\'s cleanup question is a line the log takes, with no default, its artifacts in links and no id in its words', () => {
  const Q = EX.question;
  const r = F.checkWith(['supervisor', Q]);
  assert.equal(r.status, 0, r.said);
  assert.deepEqual([Q.kind, Q.class, Q.recommendation, Q.choices.map((c) => c.label)], ['owner-decision', 'artifact-archive', 'Archive them', ['Archive them', 'Keep them']]);
  assert.ok(Q.no_default && !('default' in Q) && !('deadline' in Q), 'no default');
  assert.ok(Q.links.length && Q.links.length <= 10 && Q.links.every((l) => l.artifact && l.at === 'main' && l.title.length <= 80 && Q.question.includes(l.title)), 'one link for each artifact');
  for (const s of [Q.question, Q.context, Q.no_default]) {
    assert.doesNotMatch(s, /\b[a-z]-\d{8}-|\bdevteam\.mjs\b|--[a-z]|project\//, s);
    for (const l of Q.links) assert.ok(!s.includes(l.artifact), `no slug in: ${s}`);
  }
});


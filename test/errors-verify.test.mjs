// A kit error's fix is judged only once the app that had the error runs a version holding it (kit-2143;
// errors@1, test/contracts/errors.md §8 and §9). Each case has a sensor of its own, so its deploys are its own.
// The events go through the engine (ingestEvents), then verifyIncidents looks at every incident, as a poll does.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { json, line, multiFixture } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { failedSendFingerprint } from '../docs/devteam/scripts/lib/failures.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const HOUR = 3600000, DAY = 24 * HOUR;
const iso = (ago) => new Date(Date.now() - ago).toISOString();
const stamp = (d) => `${d.toISOString().slice(0, 10).replace(/-/g, '')}-${d.toISOString().slice(11, 23).replace(/[:.]/g, '')}`;
// the contract's own deploys: two versions, the first without the fix, the second with it
const { events: DEPLOYS, tags: TAGS } = JSON.parse(cliRead(fs.readFileSync, fs, new URL('./fixtures/errors/deploys.json', import.meta.url), 'utf8'));
const OLD = 'v0.131.0', NEW = 'v0.132.0';
const CASES = ['own', 'several', 'nolink', 'waits', 'ghost', 'nameless', 'held', 'late', 'refused', 'quiet', 'plainquiet', 'joins', 'mixed', 'early', 'folded', 'gone', 'unread'];
let F, n = 0, noFix, rule;

before(() => {
  F = multiFixture('errors-verify', { home: true });
  F.edit((j) => {
    j.links.ghost = { kind: 'repo', title: 'Not cloned here', remote: 'https://example.com/ghost.git' };
    j.components.ghost = { ...j.components.companion, link: 'ghost' };
    j.sensors = { web: { kind: 'probe', probe: 'project/sensors/web.mjs' }, ...Object.fromEntries(CASES.map((c) => [c, { kind: 'errors', ...(c === 'nolink' || c === 'mixed' ? {} : { link: c === 'ghost' ? 'ghost' : 'companion' }) }])) };
  });
  F.g(['commit', '-qam', 'sensors'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
  noFix = F.g(['rev-parse', 'HEAD'], F.companion);
  rule = hand({ type: 'knowledge', kind: 'preference', statement: 'fix errors without asking', scope: 'class:incident-fix', status: 'accepted', evidence: [] }, 'owner');
});
after(() => F?.done());

// a line as the kit writes it
function hand(o, by = 'supervisor') {
  const d = new Date(Date.now() - 5 * DAY + n++ * 1000 + (o.opened === 'now' ? 5 * DAY : 0));
  delete o.opened;
  const id = o.id ?? `${{ decision: 'd', knowledge: 'k', problem: 'p', observation: 'o' }[o.type]}-${stamp(d)}-${by}`;
  const dir = path.join(F.old, 'docs/devteam/run/log');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${by}-${d.toISOString().slice(0, 7)}.jsonl`), line({ op: 'new', ...(by === 'owner' ? { channel: 'cli' } : {}), ...o, id, at: d.toISOString(), by }));
  return id;
}
// what polls do after their probes, each step a [sensor, events]: the events through the engine, then every
// incident's fix. One process for all of a case's steps (it re-reads the log at each) → what each step left
const polls = (...steps) => {
  const lib = (f) => JSON.stringify(pathToFileURL(path.join(F.old, 'docs/devteam/scripts/lib', f)).href);
  const code = `await (await import(${lib('state.mjs')})).init();
const P = await import(${lib('probes.mjs')});
const L = await import(${lib('log-sync.mjs')});
const left = [];
for (const [name, events] of ${JSON.stringify(steps)}) {
  for (const e of events) { const why = P.eventInvalid(e); if (why) throw new Error(why); }
  P.setSENSOR_KEYS(null); L.dropLogCache();
  P.ingestEvents({ name }, events, {});
  P.setSENSOR_KEYS(null); L.dropLogCache();
  P.verifyIncidents();
  L.dropLogCache();
  left.push({ incidents: P.incidentList().map((p) => ({ ...P.incidentView(p), verify: p.verify ?? null, updates: p.updates ?? [] })), observations: L.logObjects('observation'), questions: L.logObjects('question') });
}
process.stdout.write(JSON.stringify(left));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: F.old, env: F.env(SUP), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120e3 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).map((all) => ({ of: (p) => all.incidents.find((x) => x.id === p), said: (p, kind) => all.observations.filter((o) => o.kind === kind && (o.subject === p || (o.refs ?? []).includes(p))), asked: (p) => all.questions.filter((q) => (q.blocks ?? []).includes(p)) }));
};
const crash = (fp, app, ago, kit = OLD) => ({ kind: 'exception', fingerprint: `crash:${fp}`, class: 'TypeError', level: 'error', release: `${app}@${kit}`, at: iso(ago) });
const refused = (field, kit, ago) => { const r = { action: 'thread-reply', status: 400, field }; return { kind: 'exception', fingerprint: failedSendFingerprint(r, 'dashboard', kit), class: 'FailedSend', level: 'error', release: `dashboard@${kit}`, at: iso(ago), ...r }; };
const idOf = (sensor, e) => `${sensor}:${e.kind}:${e.fingerprint}`;
// the contract's deploy of an app at a version, its commit one of the linked repo's
const deploy = (app, kit, commit, ago) => { const e = DEPLOYS.find((x) => x.release === `${app}@${kit}` && x.commit === TAGS[kit]); return { ...e, commit, at: iso(ago) }; };
const incident = (sensor, ...es) => opened({}, sensor, ...es);
const opened = (more, sensor, ...es) => hand({ type: 'problem', title: `${sensor} fails`, severity: 3, realized: true, status: 'open', threatens: [], refs: [], fingerprints: es.map((e) => idOf(sensor, e)), sensor, ...more });
// a fix decided, and its ticket
const owed = (p, id, where) => {
  hand({ type: 'decision', class: 'incident-fix', scope: 'sev:high', what: 'fix it', authority: 'standing-rule', approved_by: rule, refs: [p, id] });
  hand({ type: 'ticket', id, title: id, feature: 'chores', component: where, kind: 'fix', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['app/**'], done_when: ['x'], notes: 'n' });
};
// its fix: decided, its ticket, and merged in the ticket's repo (three days ago, unless told) → the merge
const fix = (p, id, where = 'companion', ago = 3 * DAY) => {
  owed(p, id, where);
  const cwd = where === 'companion' ? F.companion : F.old;
  const was = { a: process.env.GIT_AUTHOR_DATE, c: process.env.GIT_COMMITTER_DATE };
  process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = iso(ago);
  try { F.g(['commit', '-q', '--allow-empty', '-m', `${id}: fix it`], cwd); } finally { for (const [k, v] of [['GIT_AUTHOR_DATE', was.a], ['GIT_COMMITTER_DATE', was.c]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  F.g(['push', '-q', 'origin', 'main'], cwd);
  F.g(['fetch', '-q', 'origin'], cwd);
  return F.g(['rev-parse', 'HEAD'], cwd);
};
const join = (p, sensor, e) => F.ok(F.old, ['sensor', 'incident', p, '--add', idOf(sensor, e)], SUP);
const triage = (...args) => F.ok(F.old, ['sensor', 'triage', ...args], SUP);
const waits = () => { const { waiting } = json(triage('--json')); return (p) => waiting.find((w) => w.incident === p); };

test('E1 only its own sensor\'s deploy of its own app, at a version holding the fix, starts the check', () => {
  const e = crash('0000000000000001', 'dashboard', 4 * DAY), p = incident('own', e), sha = fix(p, 'companion-01-own');
  const d = deploy('dashboard', NEW, sha, HOUR);
  const [none, release, hub, old, own] = polls(['own', [e]], ['web', [NEW, `dashboard@${NEW}`].map((release) => ({ kind: 'deploy', release, commit: sha, at: iso(2 * HOUR) }))], ['own', [deploy('hub', NEW, sha, 2 * HOUR)]], ['own', [deploy('dashboard', OLD, noFix, 2 * HOUR)]], ['own', [d]]);
  assert.equal(none.of(p).status, 'mitigating');
  assert.equal(release.of(p).status, 'mitigating', 'another sensor\'s, a release that nothing runs yet, whatever its name');
  assert.equal(hub.of(p).status, 'mitigating', 'another app');
  assert.equal(old.of(p).status, 'mitigating', 'a version without the fix');
  assert.equal(own.of(p).status, 'verifying', 'its own app started on a version with the fix');
  assert.equal(own.of(p).verify.from, d.at, 'from when the app started on it');
  assert.equal(own.of(p).verify.assumed, false);
  assert.match(own.said(p, 'fix-deployed')[0].detail, /in release dashboard@v0\.132\.0;/);
});

test('E2 an incident of several apps waits for each of them, and is checked from the last', () => {
  const a = crash('0000000000000002', 'dashboard', 4 * DAY), b = crash('0000000000000003', 'hub', 4 * DAY);
  const p = incident('several', a, b), sha = fix(p, 'companion-02-several');
  const h = deploy('hub', NEW, sha, HOUR);
  const [, one, both] = polls(['several', [a, b]], ['several', [h]], ['several', [deploy('dashboard', NEW, sha, 2 * HOUR)]]);
  assert.equal(one.of(p).status, 'mitigating', 'the dashboard does not run it yet');
  assert.equal(one.of(p).waiting, 'waiting for the dashboard to start on a version that has the fix');
  assert.equal(both.of(p).status, 'verifying');
  assert.equal(both.of(p).verify.from, h.at, 'the hub was the last to start on it');
  assert.match(both.said(p, 'fix-deployed')[0].detail, /in release dashboard@v0\.132\.0, hub@v0\.132\.0;/);
});

test('E3 with no link the fix is read in the home repo, and any other sensor\'s incident never counts an errors deploy', () => {
  const e = crash('0000000000000004', 'dashboard', 4 * DAY), w = { kind: 'exception', fingerprint: 'W1', class: 'Boom', level: 'error', at: iso(4 * DAY) };
  const p = incident('nolink', e), q = incident('web', w);
  const before = F.g(['rev-parse', 'HEAD'], F.old);
  fix(p, 'ops-03-home', 'ops');
  // beside the web's: a hub error, never assumed out itself
  const g = crash('0000000000000028', 'hub', 4 * DAY), m = hand({ type: 'problem', title: 'both, no web deploy', severity: 3, realized: true, status: 'open', threatens: [], refs: [], fingerprints: [idOf('nolink', g), idOf('web', { ...w, fingerprint: 'W3' })], sensor: 'web' });
  fix(m, 'ops-04-both', 'ops', 3 * HOUR);
  const later = fix(q, 'ops-04-web', 'ops', 3 * HOUR);
  const [ours, still, older, theirs] = polls(['nolink', [e, g, deploy('dashboard', NEW, later, HOUR)]], ['nolink', [deploy('hub', NEW, later, HOUR)]], ['web', [{ kind: 'deploy', release: 'v8', commit: before, at: iso(HOUR) }]], ['web', [{ kind: 'deploy', release: 'v9', commit: later, at: iso(HOUR) }]]);
  assert.equal(ours.of(p).status, 'verifying', 'an ancestor of it in home');
  assert.equal(ours.of(q).verify.assumed, true, 'no deploy of its own kind since the merge: assumed, as ever');
  assert.equal(still.of(q).verify.assumed, true, 'an errors deploy is not the one its window waits for');
  assert.equal(ours.of(m).waiting, 'waiting for the hub to start on a version that has the fix');
  assert.equal(still.of(m).verify?.assumed, true, 'the web\'s part of it is assumed, as ever');
  for (const x of [m, q]) assert.equal(older.of(x).status, 'verifying', 'a web deploy without the fix ends no window that runs');
  assert.equal(theirs.of(m).verify.assumed, false, 'until the web says');
  assert.equal(theirs.of(q).verify.assumed, false, 'its own deploy');
});

test('E4 with no deploy holding the fix it stays mitigating, never assumed, and every triage names the app it waits for', () => {
  const e = crash('0000000000000005', 'gateway', 4 * DAY), p = incident('waits', e), sha = fix(p, 'companion-05-waits');
  const [, , r] = polls(['waits', [e]], ['waits', []], ['waits', []]);
  const words = 'waiting for the gateway to start on a version that has the fix';
  assert.equal(r.of(p).status, 'mitigating', 'three days after the merge');
  assert.equal(r.said(p, 'fix-deployed').length, 0);
  assert.equal(r.of(p).updates.filter((u) => u.status === 'mitigating').length, 1, 'said once, not at each poll');
  assert.equal(r.of(p).waiting, words);
  triage();
  const text = triage();
  assert.match(text, /nothing new to triage/);
  assert.match(text, new RegExp(`^${p}: companion-05-waits merged \\(${sha.slice(0, 12)}\\); ${words}$`, 'm'));
  assert.deepEqual(waits()(p), { incident: p, title: 'waits fails', ticket: 'companion-05-waits', commit: sha, apps: ['gateway'], waiting: words });
  const [on] = polls(['waits', [deploy('gateway', NEW, sha, HOUR)]]);
  assert.equal(on.of(p).status, 'verifying');
  assert.equal(waits()(p), undefined, 'it waits for nothing now');
});

test('E5 a linked repo that can\'t be read here, or a report that names no app, waits and says so; the owner\'s status is left alone', () => {
  const g = crash('0000000000000006', 'dashboard', 4 * DAY), x = { ...crash('0000000000000007', 'dashboard', 4 * DAY), release: undefined }, h = crash('0000000000000008', 'hub', 4 * DAY);
  const y = crash('0000000000000029', 'hub', 4 * DAY), u = incident('ghost', y);
  owed(u, 'ghost-01-unread', 'ghost');
  // the same, once its fix was seen out: a running window; a fix that failed, and the next one; an app that joined
  const told = (kind, p, t) => hand({ type: 'observation', source: 'ghost', subject: p, detector: 'sensor', kind, detail: 'x', severity: 0, valence: 0, refs: [p, t] });
  const f = refused('text', OLD, 4 * DAY), w = incident('ghost', f), k = refused('goal', OLD, 4 * DAY), m = refused('title', OLD, 4 * DAY), b = refused('body', OLD, 4 * DAY), c = refused('choice', OLD, 4 * DAY);
  owed(w, 'ghost-02-field', 'ghost');
  const seen = (i, verify, e = crash(`000000000000004${i}`, 'hub', 4 * DAY)) => { const x = opened({ status: verify.until ? 'verifying' : 'mitigating', verify: { commit: noFix, ...verify } }, 'ghost', e); owed(x, `ghost-1${i}-seen`, 'ghost'); told('fix-deployed', x, `ghost-1${i}-seen`); return x; };
  const v = seen(0, { from: iso(HOUR), until: iso(-DAY) }, k), bad = seen(1, { regressed: [noFix] }), next = seen(2, { regressed: [noFix] }), joined = seen(3, {}, b), ended = seen(4, { from: iso(3 * DAY), until: iso(2 * DAY) }), closed = seen(5, { from: iso(3 * DAY), until: iso(2 * DAY) }, c);
  hand({ type: 'problem', op: 'set', id: closed, status: 'resolved', opened: 'now' });
  told('fix-regressed', bad, 'ghost-11-seen');
  told('fix-regressed', next, 'ghost-12-seen');
  owed(next, 'ghost-22-next', 'ghost');
  // and one whose ticket can be read, and isn't merged (any more)
  const undone = incident('ghost', m);
  owed(undone, 'companion-30-undone', 'companion');
  told('fix-deployed', undone, 'companion-30-undone');
  const p = incident('ghost', g), q = incident('nameless', x), o = incident('held', h);
  const sha = fix(p, 'companion-06-ghost');
  fix(q, 'companion-07-nameless');
  fix(o, 'companion-08-held');
  F.ok(F.old, ['problem', 'set', o, '--status', 'mitigating', '--owner']);
  const r = polls(['held', [h]], ['nameless', [x]], ['ghost', [g, y, f, k, b, m, c]], ['ghost', [deploy('dashboard', NEW, sha, HOUR), refused('text', NEW, HOUR / 2), ...['goal', 'body', 'title', 'choice'].map((x) => refused(x, NEW, HOUR / 2))]]).at(-1);
  const wait = waits();
  assert.equal(r.of(p).status, 'mitigating');
  assert.match(wait(p).waiting, /no checkout of ghost can be read here/);
  assert.equal(wait(u)?.waiting, 'can\'t tell whether ghost-01-unread has landed: no checkout of ghost can be read here', 'its ticket is in that repo too');
  assert.equal(r.of(u).waiting, wait(u).waiting);
  assert.equal(r.of(v).status, 'verifying');
  assert.equal(wait(v), undefined, 'its window runs, so its fix had landed');
  assert.match(r.said(v, 'refused-again')[0].detail, /: a tab still on the old page, or a fix that failed$/, 'that fix is out');
  assert.equal(wait(bad), undefined, 'a fix that failed is not one that waits');
  assert.match(wait(next)?.waiting ?? '', /^can't tell whether ghost-22-next has landed/, 'the next fix is');
  assert.match(wait(joined)?.waiting ?? '', /^can't check the fix that went out: no checkout of ghost/, 'an app that joined still waits for it');
  assert.match(r.said(joined, 'refused-again')[0].detail, /: can't check the fix that went out/, 'the finding says the same');
  assert.match(wait(ended)?.waiting ?? '', /^can't check the fix that went out/, 'its window ended with nobody to judge it');
  assert.match(r.said(closed, 'refused-again')[0].detail, /: a tab still on the old page, or a fix that failed$/, 'its fix was checked');
  assert.match(r.said(undone, 'refused-again')[0].detail, /: no fix for it has landed yet$/, 'a repo that can be read says it itself');
  assert.match(r.said(w, 'refused-again')[0].detail, /: can't tell whether ghost-02-field has landed/, 'nobody can say here that no fix has');
  assert.match(triage(), new RegExp(`^${u}: can't tell whether`, 'm'));
  assert.equal(r.of(q).status, 'mitigating');
  assert.ok(wait(q), 'it waits for an app no report names');
  assert.match(wait(q).waiting, /an app its reports don't name/);
  assert.equal(wait(o)?.waiting, undefined, 'the owner set its status');
  hand({ type: 'problem', op: 'set', id: q, status: 'resolved', opened: 'now' });
  assert.equal(waits()(q), undefined, 'closed by hand, it waits no more');
});

test('E6 an event from before the deploy that arrives after it is no regression; a real one after it is, with one question', () => {
  const at = (ago, kit) => crash('0000000000000009', 'dashboard', ago, kit);
  const p = incident('late', at(0)), sha = fix(p, 'companion-09-late');
  const [, , late, back, still] = polls(['late', [at(4 * DAY)]], ['late', [deploy('dashboard', NEW, sha, HOUR)]], ['late', [at(2 * HOUR)]], ['late', [at(HOUR / 2, NEW)]], ['late', []]);
  assert.equal(late.of(p).status, 'verifying', 'an old event that came late');
  assert.equal(late.asked(p).length, 0);
  assert.equal(back.of(p).stage, 'regressed', 'the error on the fixed version');
  assert.equal(back.said(p, 'fix-regressed').length, 1);
  assert.match(back.asked(p)[0].question, /didn't hold/);
  assert.equal(still.asked(p).length, 1, 'asked once');
  // a hub that doesn't run it joins: the failed fix is still not one to wait for
  const g = crash('000000000000000a', 'hub', HOUR / 2);
  polls(['late', [g]]);
  join(p, 'late', g);
  assert.equal(waits()(p), undefined, 'a fix that failed is not one that waits');
});

test('E7 a refused field back under a newer version is a finding that names the earlier incident, with no question', () => {
  const e = refused('text', OLD, 4 * DAY), p = incident('refused', e), sha = fix(p, 'companion-10-refused');
  const again = refused('text', NEW, HOUR / 2), other = refused('title', NEW, HOUR / 2);
  assert.notEqual(again.fingerprint, e.fingerprint);
  const [, , r, next] = polls(['refused', [e]], ['refused', [deploy('dashboard', NEW, sha, HOUR)]], ['refused', [again, other]], ['refused', []]);
  const [found, ...more] = r.said(p, 'refused-again');
  assert.ok(found, 'a finding on the earlier incident');
  assert.equal(more.length, 0, 'another field is another cause');
  assert.ok(found.detail.includes(idOf('refused', again)) && found.detail.includes(p), found.detail);
  assert.ok(found.refs.includes(p));
  assert.equal(r.of(p).status, 'verifying', 'it says nothing sure about the fix');
  assert.equal(r.asked(p).length, 0);
  assert.equal(next.said(p, 'refused-again').length, 1, 'once');
  const items = json(triage('--all', '--json')).items;
  const item = (x) => items.find((i) => i.fingerprint === idOf('refused', x));
  assert.deepEqual(item(again).earlier, { id: p, stage: 'verifying', means: 'a tab still on the old page, or a fix that failed' }, 'triage names the earlier incident');
  assert.ok(!('earlier' in item(other)));
  assert.ok(!('earlier' in item(e)), 'the first is no return');
  assert.match(triage('--all'), new RegExp(`the same refused field as ${p} \\(verifying\\)`));
});

test('E8 a quiet refused field resolves with no positive outcome; a quiet crash seen as often has one', () => {
  const a = refused('goal', OLD, 4 * DAY), b = crash('0000000000000011', 'dashboard', 4 * DAY);
  const p = incident('quiet', a), q = incident('plainquiet', b);
  const s = fix(p, 'companion-11-quiet'), t = fix(q, 'companion-12-plain');
  const r = polls(['quiet', [a, a, a]], ['plainquiet', [b, b, b]], ['quiet', [deploy('dashboard', NEW, s, 2 * DAY)]], ['plainquiet', [deploy('dashboard', NEW, t, 2 * DAY)]], ['quiet', []]).at(-1);
  assert.equal(r.of(p).status, 'resolved');
  assert.equal(r.of(p).verify.unverified, true, 'a refused field\'s quiet proves nothing');
  assert.equal(r.said(p, 'outcome')[0].valence, 0);
  assert.match(r.said(p, 'outcome')[0].detail, /this one could not come back/);
  assert.equal(r.of(q).status, 'resolved');
  assert.equal(r.said(q, 'outcome')[0].valence, 1, 'a crash\'s quiet does');
});

test('E9 an app that joins while the fix is verified is waited for in its turn, and moves the window to its own start', () => {
  const a = crash('0000000000000021', 'dashboard', 4 * DAY), g = crash('0000000000000022', 'gateway', 4 * DAY), h = crash('0000000000000023', 'hub', HOUR / 2);
  const p = incident('joins', a), sha = fix(p, 'companion-21-joins');
  const up = deploy('gateway', NEW, sha, 2 * HOUR), last = deploy('hub', NEW, sha, HOUR / 4);
  const [one] = polls(['joins', [a, g, h, deploy('dashboard', NEW, sha, 3 * HOUR), up]]);
  assert.equal(one.of(p).status, 'verifying');
  join(p, 'joins', g);
  const [moved] = polls(['joins', []]);
  assert.equal(moved.of(p).verify.from, up.at, 'the gateway already ran it, from later');
  join(p, 'joins', h);
  const [back, on] = polls(['joins', []], ['joins', [last]]);
  assert.equal(back.asked(p).length, 0, 'no hub runs the fix, so it has not failed there');
  assert.equal(back.of(p).status, 'mitigating', 'the hub that joined does not run it yet');
  assert.equal(back.of(p).waiting, 'waiting for the hub to start on a version that has the fix');
  assert.equal(on.of(p).status, 'verifying');
  assert.equal(on.of(p).verify.from, last.at);
});

test('E10 beside another sensor\'s error, a kit error\'s incident waits for that sensor\'s deploy as well', () => {
  const e = crash('0000000000000024', 'dashboard', 4 * DAY), w = (ago) => ({ kind: 'exception', fingerprint: 'W2', class: 'Boom', level: 'error', at: iso(ago) });
  const p = hand({ type: 'problem', title: 'both fail', severity: 3, realized: true, status: 'open', threatens: [], refs: [], fingerprints: [idOf('mixed', e), idOf('web', w(0))], sensor: 'web' });
  const was = F.g(['rev-parse', 'HEAD'], F.old), sha = fix(p, 'ops-22-both', 'ops');
  const out = { kind: 'deploy', release: 'web-new', commit: sha, at: iso(HOUR) };
  const [, half, , both, bad] = polls(['web', [w(4 * DAY), { kind: 'deploy', release: 'web-old', commit: was, at: iso(3 * HOUR) }]], ['mixed', [e, deploy('dashboard', NEW, sha, 2 * HOUR)]], ['web', [w(1.5 * HOUR)]], ['web', [out]], ['web', [w(HOUR / 2)]]);
  assert.equal(half.of(p).status, 'mitigating', 'web runs a release without the fix');
  assert.equal(half.of(p).waiting, 'waiting for a deploy that has the fix, for its other errors');
  assert.equal(both.of(p).status, 'verifying', 'an error from before web\'s own deploy is no regression');
  assert.equal(both.of(p).verify.from, out.at, 'from the last, web\'s');
  assert.equal(both.of(p).verify.assumed, false);
  assert.equal(bad.of(p).stage, 'regressed', 'web\'s error after its own deploy');
});

test('E11 an error on an app that runs the fix counts, though another app started on it only later', () => {
  const a = (ago, kit) => crash('0000000000000025', 'dashboard', ago, kit), b = crash('0000000000000026', 'hub', 4 * DAY);
  const p = incident('early', a(0), b), sha = fix(p, 'companion-23-early');
  const [half, , r] = polls(['early', [a(4 * DAY), b, deploy('dashboard', NEW, sha, 2.5 * DAY), a(2.2 * DAY, NEW)]], ['early', [deploy('hub', NEW, sha, 2 * DAY)]], ['early', []]);
  assert.equal(half.of(p).status, 'mitigating', 'the hub does not run it yet');
  assert.equal(r.of(p).stage, 'regressed', 'the dashboard failed with the fix in it');
  assert.equal(r.said(p, 'outcome').length, 0);
  assert.match(r.said(p, 'fix-regressed')[0].detail, /crash:0000000000000025 recurred/);
});

test('E12 a returned refused field added to its earlier incident asks nothing; the finding says when no fix is out', () => {
  const e = refused('text', OLD, 4 * DAY), p = incident('folded', e);
  const again = refused('text', NEW, HOUR / 2), skip = refused('title', NEW, HOUR / 2), was = refused('title', OLD, 4 * DAY);
  const q = incident('folded', was);
  const [seen] = polls(['folded', [e, was]]);
  assert.equal(seen.said(p, 'refused-again').length, 0);
  hand({ type: 'observation', source: 'folded', subject: 'sensor:folded', detector: 'sensor', kind: 'sensor-ignored', detail: `ignored ${idOf('folded', skip)}: known`, severity: 0, valence: 0, source_ref: idOf('folded', skip) });
  const body = refused('body', OLD, 4 * DAY);
  const [r] = polls(['folded', [again, skip, body, refused('body', NEW, HOUR / 2)]]);
  assert.match(r.said(p, 'refused-again')[0]?.detail ?? '', /under dashboard@v0\.132\.0: no fix for it has landed yet$/);
  assert.equal(r.said(q, 'refused-again').length, 0, 'an ignored fingerprint');
  const sha = fix(p, 'companion-24-folded');
  const waiting = json(triage('--all', '--json')).items.find((i) => i.fingerprint === idOf('folded', again)).earlier;
  assert.equal(waiting.means, 'the dashboard has not started on a version with its fix yet', 'merged is not running');
  join(p, 'folded', again);
  const [, on] = polls(['folded', [deploy('dashboard', NEW, sha, HOUR)]], ['folded', []]);
  assert.equal(on.asked(p).length, 0, 'an old tab does it as well as a failed fix');
  assert.equal(on.of(p).status, 'verifying');
  const late = opened({ opened: 'now' }, 'folded', body);
  const [after] = polls(['folded', []]);
  assert.equal(after.said(late, 'refused-again').length, 0, 'it was opened after the field had come back');
});

test('E13 once the sensor\'s cache is gone, the log still names the app, and the quiet is no proof', () => {
  const a = crash('0000000000000027', 'dashboard', 4 * DAY), b = refused('goal', OLD, 4 * DAY), p = incident('gone', a), q = incident('gone', b), sha = fix(p, 'companion-25-gone');
  fix(q, 'companion-26-gone');
  polls(['gone', [a, a, a, b, b, b]]);
  for (const f of ['fingerprints.json', 'events']) fs.rmSync(path.join(F.old, 'docs/devteam/run/sensors/gone', f), { recursive: true });
  const top = F.g(['rev-parse', 'HEAD'], F.companion);
  const [on, r] = polls(['gone', [deploy('dashboard', NEW, top, 2 * DAY)]], ['gone', []]);
  assert.equal(on.of(p).status, 'verifying', 'the log named the dashboard');
  assert.equal(on.of(q).status, 'verifying');
  assert.ok(sha);
  for (const x of [p, q]) {
    assert.equal(r.of(x).status, 'resolved');
    assert.match(r.said(x, 'outcome')[0].detail, /last event is no longer kept/);
    assert.equal(r.said(x, 'outcome')[0].valence, 0);
  }
});

test('E14 the quiet of an error that was not read in full proves nothing: a newer version can name it anew', () => {
  const odd = [{ unlisted: true }, { withheld: true }, { route: 'other' }, { view: 'other' }, { why: 'other' }].map((x, i) => ({ ...crash(`000000000000003${i}`, 'dashboard', 4 * DAY), ...x }));
  const ps = odd.map((e) => incident('unread', e));
  ps.forEach((p, i) => fix(p, `companion-3${i}-unread`));
  const top = F.g(['rev-parse', 'HEAD'], F.companion);
  const r = polls(['unread', odd.flatMap((e) => [e, e, e])], ['unread', [deploy('dashboard', NEW, top, 2 * DAY)]], ['unread', []]).at(-1);
  assert.deepEqual(ps.map((p) => r.said(p, 'outcome').map((o) => o.valence)), odd.map(() => [0]));
  assert.match(r.said(ps[0], 'outcome')[0].detail, /not read in full/);
});

// A due sensor poll folds the log for its incidents only when verifyIncidents has one to look at
// (kit-1385): it tells so from the log's problem lines alone, and a quiet poll makes no full fold, only the
// thread fold. The folds are counted by DEVTEAM_TEST_FOLD_TRACE, one line each.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture, json } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
const iso = (ms) => new Date(ms).toISOString();
const rows = (file) => (fs.existsSync(file) ? cliRead(fs.readFileSync, fs, file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
let F, mode, live, n = 0, env = {};

before(() => {
  F = fleetFixture('poll-idle');
  mode = path.join(F.base, 'probe-mode');
  live = path.join(F.old, 'docs/devteam/run/log');
  fs.writeFileSync(mode, '');
  fs.mkdirSync(path.join(F.old, 'docs/devteam/project/sensors'), { recursive: true });
  fs.writeFileSync(path.join(F.old, 'docs/devteam/project/sensors/fake.mjs'), `import fs from 'node:fs';
const p = JSON.parse(process.env.DEVTEAM_PARAMS);
for (const l of fs.readFileSync(p.mode, 'utf8').split('\\n').filter(Boolean)) console.log(l);
`);
  const sf = path.join(F.old, 'docs/devteam/project/settings.md');
  const entry = { kind: 'probe', probe: 'project/sensors/fake.mjs', every_minutes: 5, revenue: false, params: { mode } };
  fs.writeFileSync(sf, cliRead(fs.readFileSync, fs, sf, 'utf8').replace('"gates": {}', `"sensors": { "fake": ${JSON.stringify(entry)} }, "gates": {}`));
  F.g(['add', '-A'], F.old);
  F.g(['commit', '-qm', 'a sensor'], F.old);
  F.g(['push', '-q', 'origin', 'main'], F.old);
});
after(() => F?.done());

const observed = (kind) => json(F.ok(F.old, ['log', '--type', 'observation', '--json'])).filter((o) => o.kind === kind);
const problems = () => json(F.ok(F.old, ['problem', '--json']));
// one poll that hears these events (none: a quiet one) → how many full folds it made
const poll = (...events) => {
  fs.writeFileSync(mode, events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  const trace = path.join(F.base, `folds-${n++}`);
  F.ok(F.old, ['sensor', 'poll', '--name', 'fake', '--json'], { ...SUP, DEVTEAM_TEST_FOLD_TRACE: trace, ...env });
  return rows(trace).filter((r) => r.fold === 'read').length;
};
// a quiet poll's folds; the day's first poll folds for its rollup, so it is made first, and once more
// where midnight UTC fell between the two
const quiet = () => {
  for (;;) { const day = iso(Date.now()).slice(0, 10); poll(); const folds = poll(); if (iso(Date.now()).slice(0, 10) === day) return folds; }
};
// how far the escape scan has read
const scanned = () => rows(path.join(F.old, 'docs/devteam/run/sensors/escapes.json'))[0]?.at;
const boom = (fp, at = Date.now()) => ({ kind: 'exception', fingerprint: fp, level: 'error', class: `Boom${fp}`, message: `boom ${fp}`, at: iso(at) });
const incident = (...fps) => { poll(...fps.map((fp) => boom(fp))); return /p-[\w-]+/.exec(F.ok(F.old, ['sensor', 'incident', ...fps.map((fp) => `fake:exception:${fp}`), '--title', `${fps.join(' and ')} fails`], SUP))[0]; };
// a line of the supervisor's own, as the kit writes it
const supLine = (id, type, op, fields) => fs.appendFileSync(path.join(live, `supervisor-${iso(Date.now()).slice(0, 7)}.jsonl`), `${JSON.stringify({ v: 1, id, type, op, at: iso(Date.now()), by: 'supervisor', ...fields })}\n`);
const supSets = (id, fields) => supLine(id, 'problem', 'set', fields);

test('a quiet poll with no incident never folds the log', () => {
  assert.equal(quiet(), 0);
});

test('a poll that hears a new exception scans it for an escaped defect, with no incident open', () => {
  poll(boom('E0'));
  const [o] = observed('exception');
  assert.ok(o, 'the exception is observed');
  assert.equal(scanned(), o.created_at, 'the scan read up to it');
});

const paused = (id) => observed('verify-paused').filter((o) => o.subject === id).length;
const owner = (id, status) => F.ok(F.old, ['problem', 'set', id, '--status', status, '--owner']);

test('exceptions past what one scan takes are scanned by the next quiet poll', () => {
  poll(...[...Array(60)].map((_, i) => boom(`M${i}`)));
  const last = observed('exception').map((o) => o.created_at).sort().at(-1);
  assert.ok(scanned() < last, 'one scan takes 50');
  poll();
  assert.equal(scanned(), last, 'the quiet poll took the rest');
});

test('a quiet poll verifies an incident open in the live log', () => {
  const p = incident('E1');
  owner(p, 'mitigating');
  poll();
  assert.equal(paused(p), 1, 'verifyIncidents looked at it');
  owner(p, 'resolved');
});

// before any landing: main's log holds nothing here, so the checkout's copy alone can tell of it
test('a quiet poll verifies an incident only the checkout\'s log has', () => {
  const p = incident('E8');
  owner(p, 'mitigating');
  const durable = path.join(F.old, 'docs/devteam/project/log');
  const files = fs.readdirSync(live).filter((f) => f.endsWith('.jsonl'));
  fs.mkdirSync(durable, { recursive: true });
  for (const f of files) fs.renameSync(path.join(live, f), path.join(durable, f));
  poll();
  // back in the live log, with what the poll wrote there
  for (const f of files) {
    if (fs.existsSync(path.join(live, f))) fs.appendFileSync(path.join(durable, f), cliRead(fs.readFileSync, fs, path.join(live, f), 'utf8'));
    fs.renameSync(path.join(durable, f), path.join(live, f));
  }
  assert.equal(paused(p), 1, 'verifyIncidents looked at it');
  owner(p, 'resolved');
});

test('a quiet poll verifies an incident only main\'s log has', () => {
  const p = incident('E2');
  owner(p, 'mitigating');
  F.land();
  // this machine's live log and checkout behind main, as after a move before a pull
  for (const d of [live, path.join(F.old, 'docs/devteam/project/log')]) for (const f of fs.readdirSync(d)) if (f.endsWith('.jsonl')) fs.writeFileSync(path.join(d, f), '');
  poll();
  assert.equal(paused(p), 1, 'verifyIncidents looked at it');
  F.g(['checkout', '-q', '--', 'docs/devteam/project/log'], F.old);
  owner(p, 'resolved');
});

// resolved by the kit a second ago, its window over
const kitResolved = (...fps) => { const p = incident(...fps); supSets(p, { status: 'resolved', verify: { commit: 'a'.repeat(40), from: iso(Date.now() - 2000), until: iso(Date.now() - 1000), assumed: false, seen: 1 } }); return p; };
const recurred = (p) => problems().filter((x) => (x.refs ?? []).includes(p) && /\(recurred\)$/.test(x.title));

test('an incident the kit resolved that comes back opens a new one', () => {
  const p = kitResolved('E3');
  poll(boom('E3', Date.now() + 1000));
  assert.equal(recurred(p).length, 1, 'a new incident refs it');
  supSets(recurred(p)[0].id, { status: 'resolved' });
  // two fingerprints: the first comes back and is then ignored, so its incident says nothing of the second
  const both = kitResolved('E9', 'E10');
  poll(boom('E9', Date.now() + 1000));
  const [first] = recurred(both);
  assert.deepEqual(first?.fingerprints, ['fake:exception:E9']);
  F.ok(F.old, ['sensor', 'ignore', 'fake:exception:E9', '--reason', 'known noise'], SUP);
  supSets(first.id, { status: 'resolved' });
  poll(boom('E10', Date.now() + 1000));
  const second = recurred(both).filter((x) => x.id !== first.id);
  assert.deepEqual(second.map((x) => x.fingerprints), [['fake:exception:E10']], 'the second opens its own');
  supSets(second[0].id, { status: 'resolved' });
});

test('a quiet poll never folds the log for resolved incidents: one still quiet, one a later incident refs, one the owner resolved', () => {
  kitResolved('E4');
  const p = kitResolved('E5');
  owner(p, 'resolved');
  poll(boom('E5', Date.now() + 1000));
  assert.equal(recurred(p).length, 0, 'the owner resolved it: nothing opens');
  assert.deepEqual(problems().filter((x) => x.fingerprints?.length && x.status !== 'resolved'), [], 'none is open');
  assert.equal(quiet(), 0);
});

// an episode's open line that no state knows and whose rule settings lack → its key
const leftOpen = (detector = 'sensor') => {
  const opened = iso(Date.now() - 1000), key = `watch:fake:gone:${opened}`;
  supLine(`o-${opened.slice(0, 10).replace(/-/g, '')}-${opened.slice(11, 23).replace(/[:.]/g, '')}-supervisor`, 'observation', 'new', { source: 'fake', subject: 'sensor:fake', detector, kind: 'metric-anomaly', detail: 'signups fell', severity: 2, valence: -1, source_key: key, concerns: ['sensor:fake/signups'], episode: { rule: 'fake/gone', state: 'open', count: 1, opened_at: opened } });
  return key;
};

test('a watch episode the log alone holds open, its rule gone, is closed by a quiet poll, which then folds nothing again', () => {
  const key = leftOpen();
  poll();
  const lines = observed('metric-anomaly').filter((o) => o.source_key === key);
  assert.deepEqual(lines.map((o) => o.episode.state), ['open', 'close']);
  assert.equal(lines[1].episode.reason, 'rule removed');
  assert.equal(quiet(), 0, 'its close is in the log');
  leftOpen('notes');
  assert.equal(quiet(), 0, 'a line no sensor wrote is no episode');
});

test('where git can\'t answer for main\'s log, a poll reads the whole log for all three', () => {
  const p = incident('E6');
  owner(p, 'mitigating');
  const key = leftOpen();
  // a git whose grep fails, every other command the real one's
  const bin = path.join(F.base, 'bin');
  const real = process.env.PATH.split(path.delimiter).map((d) => path.join(d, 'git')).find((f) => fs.existsSync(f));
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n[ "$1" = grep ] && exit 128\nexec '${real}' "$@"\n`, { mode: 0o755 });
  env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  try { poll(boom('E7')); } finally { env = {}; }
  assert.equal(paused(p), 1, 'the incident is verified');
  assert.deepEqual(observed('metric-anomaly').filter((o) => o.source_key === key).map((o) => o.episode.state), ['open', 'close'], 'the episode is closed');
  assert.equal(scanned(), observed('exception').map((o) => o.created_at).sort().at(-1), 'the exception is scanned');
});

// last: from here on the kit reads no sensor named fake
test('a sensor the owner said not to use is polled no more', () => {
  const names = () => json(F.ok(F.old, ['sensor', 'poll', '--json'], SUP)).polled;
  assert.deepEqual(names(), ['fake']);
  const said = F.ok(F.old, ['ask', '--kind', 'owner-action', '--sensor', 'fake', '--question', 'Post the token fake reads?', '--context', 'The sensor fake reads with a token.', '--secrets', JSON.stringify([{ name: 'FAKE', sink: 'file:fake' }]), '--stake', '1', '--urgency', '1'], SUP);
  F.ok(F.old, ['answer', /q-[\w-]+/.exec(said)[0], 'Don\'t use this sensor']);
  assert.deepEqual(names(), []);
});

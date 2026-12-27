// Salience wakes (kit-1807): run/wait-signals.json taking a report's first save and refusing the next (a full
// disk) ends one wait on a key, not every one, and never keeps the owner's line or a production alert from
// ending a wait; and the 2 hours of releases a key's payload names. signal-wake.caps.test.mjs has the file lost
// or never writable (K4). Each wait here is the real command, its saves refused by a preloaded module.
// Run: env -u TMUX node --test --test-concurrency=2 test/signal-wake.saves.test.mjs
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { line, write } from './lib/kit.mjs';
import { fixture, startWait, untilLine } from './lib/wait-trace.mjs';

const MIN = 60000, HOUR = 60 * MIN;
const iso = (t) => new Date(t).toISOString();
const KIT1 = 'kit-101-x', KIT2 = 'kit-102-y';
const LETTER = { observation: 'o', turn: 'u', thread: 't', act: 'a', decision: 'd', question: 'q', problem: 'p' };
let nth = 0;
// a line as its writer's log file holds it, at time t; returns its id
function put(logDir, by, type, body, t, op = 'new') {
  nth += 1;
  const d = iso(t);
  const id = body.id ?? `${LETTER[type]}-${d.slice(0, 10).replace(/-/g, '')}-${String(nth).padStart(9, '0')}-${by}`;
  fs.mkdirSync(logDir, { recursive: true });
  fs.appendFileSync(path.join(logDir, `${by}${['supervisor', 'owner'].includes(by) ? `-${d.slice(0, 7)}` : ''}.jsonl`), line({ id, type, op, ...(by === 'owner' ? { channel: 'cli' } : {}), ...body, at: d, by }));
  return id;
}

// a project whose waits are quiet, and what a test does with it; each has its own log
function project(name) {
  const X = fixture(name);
  after(() => X.F.done());
  const run = path.join(X.F.old, 'docs/devteam/run');
  const P = {
    X, run,
    file: path.join(run, 'wait-signals.json'),
    put: (by, type, body, ago = 0, op = 'new') => put(path.join(run, 'log'), by, type, body, Date.now() - ago, op),
    // a sensor's line, and a note
    sensor: (key, o = {}, ago = 0) => P.put('supervisor', 'observation', { source: 'web', subject: 'sensor:web', kind: 'exception', detector: 'sensor', detail: 'NoMethodError', severity: 3, stake: 3, urgency: 3, trust: 'production', source_key: key, ...o }, ago),
    note: (by, key, o = {}, ago = 0) => P.put(by, 'observation', { source: 'worker', subject: 'app', kind: 'note', detail: 'the page looks odd', source_key: key, ...o }, ago),
    // a wait of a second, `ahead` ms from now: what it said, which keys it carried a payload for, its digest
    wait: (ahead = 0, env = {}) => read(spawnSync(process.execPath, [X.DT, 'wait', '--minutes', '0.02'], { cwd: X.F.old, env: shifted({ ...X.F.env({ DEVTEAM_ROLE: 'supervisor' }), DEVTEAM_TEST_WAIT_CYCLE_MS: '200', ...env }, ahead), encoding: 'utf8', timeout: 120000 })),
    orient: () => X.F.sup(['orient']),
  };
  return P;
}
const shifted = (env, ahead) => { const e = { ...env }; delete e.DEVTEAM_TICKET; if (ahead) e.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(`const now = Date.now; Date.now = () => now() + ${ahead};`)}`; return e; };
// a wait's env in which every save of the marks file past its first n is refused, as on a disk with no room for it
const refused = (n) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; const w = fs.writeFileSync; let n = 0; fs.writeFileSync = (p, ...a) => { if (String(p).includes('wait-signals.json') && ++n > ${n}) { w(p, ''); throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); } return w(p, ...a); };`)}` });
const DIGEST = /^ {4}(\d\.\d\d) {2}("(?:[^"\\]|\\.)*") {2}owed (.*)$/;
function read(r) {
  assert.equal(r.status, 0, `wait: ${r.stderr}`);
  const lines = r.stdout.split('\n');
  return {
    out: r.stdout, lines,
    woke: lines.map((l) => /^ {2}("(?:[^"\\]|\\.)*") {2}S \d/.exec(l)).filter(Boolean).map((m) => JSON.parse(m[1])),
    digest: new Map(lines.map((l) => DIGEST.exec(l)).filter(Boolean).map((m) => [JSON.parse(m[2]), m[3]])),
  };
}

describe('salience wakes, their saves', { concurrency: false }, () => {
  // a wait a signal ends saves before it ends (1), as its report starts (2), and once its keys are said (3)
  for (const [n, what] of [[1, 'first'], [2, 'second']]) test(`salience K4: with every save of the marks after the ${what} refused, a key wakes one wait, then waits for its cap or its next change`, () => {
    const P = project(`sw-k4-refused-${n}`);
    const keys = [...Array(7).keys()].map((i) => `key ${i}`);
    for (const [i, k] of keys.entries()) P.sensor(k, { severity: 4, clarity: 0.8 - i * 0.02 }, 10 * MIN);
    const wait = (ahead = 0) => P.wait(0, { NODE_OPTIONS: [refused(n), ...(ahead ? [shifted({}, ahead)] : [])].map((e) => e.NODE_OPTIONS).join(' ') });
    const a = wait();
    assert.match(a.lines[0], /^a signal needs you /);
    assert.deepEqual(a.woke, keys.slice(0, 6), 'the six the cap lets by');
    const marked = P.orient().split('\n').map((l) => DIGEST.exec(l)).filter((m) => /deferred/.test(m?.[3])).map((m) => JSON.parse(m[2]));
    const b = wait();
    assert.match(b.lines[0], /^nothing new in /, 'the next wait waits');
    assert.deepEqual([b.woke, [...b.digest].filter(([, v]) => /deferred by the wake cap$/.test(v)).map(([k]) => k)], [[], ['key 6']], b.out);
    assert.match(a.out, /^the signals' wake marks were refused a save \("ENOSPC: [^"]*"\) and are kept by the one before it: is the disk full\?$/m, 'the report says the save was refused');
    assert.deepEqual(marked, ['key 6'], 'after the first wait orient said so of that one alone');
    assert.deepEqual(fs.readdirSync(P.run).filter((f) => f.startsWith('wait-signals.json')), ['wait-signals.json'], 'no temporary file left');
    if (n === 1) return; // the rest is the same from there
    // S up by 0.2 is the key's next change
    P.note(KIT1, 'key 5', { clarity: 1, stake: 3, urgency: 3 });
    P.note(KIT2, 'key 5', { clarity: 1, stake: 3, urgency: 3 });
    assert.deepEqual([wait().woke, wait().woke], [[], []], 'the cap is spent');
    const c = wait(HOUR + 2 * MIN);
    assert.deepEqual([c.woke.sort(), wait(HOUR + 3 * MIN).woke], [['key 5', 'key 6'], []], `an hour on, the one held back and the one that changed: ${c.out}`);
  });

  for (const [what, env, folder] of [['unwritable', {}, true], ['taking one save', refused(1), false], ['taking two saves', refused(2), false]]) test(`salience K4: with the marks file ${what}, a production alert and an owner's line still end wait at once`, async () => {
    const P = project(`sw-k4-floor-${what.replace(/ /g, '-')}`);
    P.sensor('one', { severity: 4 }, 10 * MIN);
    if (folder) fs.mkdirSync(P.file); else P.wait(0, env);
    const alerts = path.join(P.run, 'forged.json');
    const forged = { ...env, DEVTEAM_TEST: '1', DEVTEAM_TEST_WAIT_ALERTS: alerts };
    const alert = /^production needs you .*\n.*web is down: 500/;
    const down = () => { write(`${alerts}.new`, JSON.stringify(['web is down: 500 (1 check; since now)'])); fs.renameSync(`${alerts}.new`, alerts); }; // its first reader removes it
    // what a wait of two minutes says once `act` has run at its snapshot number n, and how many it took
    const during = async (more, n, act) => {
      const w = startWait(P.X, more, 2);
      try {
        await untilLine(w, (l) => l.cycle >= n, 'a quiet snapshot');
        act();
        return { out: (await w.done).out, snapshots: w.lines().length };
      } finally { w.kill(); }
    };
    // an alert that comes while a wait runs
    const a = await during(forged, 1, down);
    assert.match(a.out, alert, `an alert during a wait: ${a.out}`);
    // the owner's line while one runs, its next snapshot a minute off: only a look can say it sooner
    const ask = () => P.put('owner', 'observation', { source: 'owner', subject: 'app', kind: 'ask', detail: 'fix the form', source_key: 'the form' });
    const slow = { ...env, DEVTEAM_TEST_WAIT_CYCLE_MS: String(MIN) };
    let id;
    const b = await during(slow, 0, () => { id = ask(); });
    assert.match(b.out, new RegExp(`^something needs you:\\n.*1 new line\\(s\\) from the owner: ${id}`), `the owner's line during a wait: ${b.out}`);
    assert.equal(b.snapshots, 1, "the owner's line waited for no snapshot");
    // and each of them written before a wait starts
    id = ask();
    const c = await during(slow, 0, () => {});
    assert.match(c.out, new RegExp(`1 new line\\(s\\) from the owner: ${id}`), `the owner's line before a wait: ${c.out}`);
    assert.equal(c.snapshots, 1, "the owner's line before a wait waited for no second snapshot");
    down();
    const d = P.wait(0, forged);
    assert.match(d.out, alert, `an alert before a wait: ${d.out}`);
  });

  test('salience K1: the payload names what went out in the 2 hours before a key\'s first item, and nothing from 10 minutes before that', () => {
    const P = project('sw-k1-window');
    const first = 5 * MIN;
    const ship = (name, before) => [
      P.put('supervisor', 'act', { class: 'release-production', what: `released ${name}` }, first + before),
      P.sensor(`sensor:web:deploy:${name}`, { kind: 'deploy', detail: `web: deploy ${name}`, severity: 0, stake: 1, urgency: 1 }, first + before),
    ];
    const inside = ship('v2', 110 * MIN), outside = ship('v1', 130 * MIN);
    P.sensor('broken', { severity: 4 }, first);
    const a = P.wait();
    assert.deepEqual(a.woke, ['broken']);
    const shipped = a.lines.find((l) => l.includes('in the 2 hours before it: ')) ?? '';
    assert.deepEqual([inside, outside].map((ids) => ids.map((id) => shipped.includes(id))), [[true, true], [false, false]], `1 h 50 min and 2 h 10 min before it: ${a.out}`);
  });
});

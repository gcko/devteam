// Recurring checks (kit-2213): one killed three times running, by its timeout or by a stop, runs once a day
// until a run of it finishes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { check, group, HOUR, iso, RUN, setup } from './lib/kit-1202-recurring-failures.mjs';
import { write } from './lib/kit.mjs';

const DAY = 24 * HOUR;
const TIMEOUT = { status: 'error', how: 'killed at 120s' };
const STOP = { status: 'error', how: 'ended by SIGKILL' };
const TERM = { status: 'error', how: 'ended by SIGTERM' };
const CRASH = { status: 'error', how: 'ended by SIGSEGV' };
const TAKEN = { status: 'error', how: 'taken over from runner 123' };
const exit = (code, status = code ? 'fail' : 'pass') => ({ status, how: `exit ${code}`, exit: code });

// a run's line as the runner writes it, started at ms: { status, how, exit?, again? }, again for a second
// result in the slot of the run an hour before
const ran = (F, name, ms, { status, how, exit: code, again }) => F.hand('supervisor', {
  type: 'observation', source: 'recurring', kind: 'recurring-run', subject: `recurring:${name}`, detector: 'recurring', severity: 0, valence: 0,
  detail: how.startsWith('taken') ? `${name}: error (${how})` : `${name}: ${status} in 0s (${how})`, source_key: `recurring:${name}:${iso(ms)}:1`,
  run: { status, slot: iso(again ? ms - HOUR : ms), seconds: 0, ...(code === undefined ? {} : { exit: code }), excerpt: '' },
}, ms);
// a check's runs an hour apart, the last `ago` before now
const runs = (F, name, list, ago = HOUR / 2) => {
  const last = Date.now() - ago;
  list.forEach((r, i) => ran(F, name, last - (list.length - 1 - i) * HOUR, r));
};
// hours from the check's last run line to its next slot
const gap = (F, all, name) => (Date.parse(all.find((c) => c.name === name).next) - Date.parse(F.obs('recurring-run', name).at(-1).at)) / HOUR;

// each case: its runs, oldest first, the hours to its next one, and its interval when not 12 h (main holds
// at most 100 runs a day)
const CASES = {
  'timed-out': ['three timeouts', [TIMEOUT, TIMEOUT, TIMEOUT], 24],
  stopped: ['three stops', [STOP, TERM, STOP], 24],
  mixed: ['a finish, then a timeout and two stops', [exit(0), TIMEOUT, STOP, STOP], 24],
  four: ['a fourth kill', [TIMEOUT, TIMEOUT, TIMEOUT, STOP], 24],
  'taken-over': ['three kills, then a run whose runner stopped', [STOP, STOP, STOP, TAKEN], 24],
  two: ['two kills', [exit(1), TIMEOUT, STOP], 12],
  'one-slot': ['three kills, two of them in one slot', [STOP, { ...STOP, again: true }, STOP], 12],
  broken: ['three kills with a finish between', [STOP, STOP, exit(1), STOP], 12],
  'runner-gone': ['two kills and a run whose runner stopped', [STOP, TAKEN, STOP], 12],
  passed: ['three kills, then a pass', [STOP, STOP, STOP, exit(0)], 12],
  failed: ['three kills, then a fail', [STOP, STOP, STOP, exit(1)], 12],
  errored: ['three kills, then an error that ended by itself', [STOP, STOP, STOP, exit(127, 'error')], 12],
  fails: ['three fails', [exit(1), exit(1), exit(1)], 12],
  'child-killed': ['three fails with exit 137', [exit(137), exit(137), exit(137)], 12],
  errors: ['three errors that ended by themselves', [exit(127, 'error'), exit(126, 'error'), exit(0, 'error')], 12],
  crashes: ['three crashes', [CRASH, CRASH, CRASH], 12],
  weekly: ['a weekly check killed three times', [STOP, STOP, STOP], 168, { every: '1w' }],
  'two-days': ['a check every 48 h killed three times', [STOP, STOP, STOP], 48, { every: '48h' }],
};
const SLOTS = group(() => {
  const F = setup('killed', Object.fromEntries(Object.entries(CASES).map(([n, [, , , extra]]) => [n, check({ every: '12h', ...extra })])));
  for (const [n, [, list]] of Object.entries(CASES)) runs(F, n, list);
  F.all = F.due().checks;
  return F;
});
for (const [name, [what, , hours]] of Object.entries(CASES)) {
  test(`K1 ${name}: after ${what}, the next run is ${hours} h after the last`, () => {
    const F = SLOTS();
    assert.equal(gap(F, F.all, name), hours);
  });
}

// runs from before the schedule was edited say nothing about the one that is there now
const EDIT = group(() => {
  const F = setup('killed-edit', { cx: check({ every: '2h' }) });
  runs(F, 'cx', [STOP, STOP, STOP], 3 * HOUR);
  F.onMain((j) => { j.cx.every = '1h'; }, Date.now() - 2.5 * HOUR);
  ran(F, 'cx', Date.now() - HOUR / 2, STOP);
  return F;
});
test('K2: kills from before the interval was edited are not counted', () => {
  const F = EDIT();
  assert.equal(gap(F, F.due().checks, 'cx'), 1);
});

// held: registered by the owner's yes, killed three times, the last 5 hours ago; hourly: finishing, as long ago
const HELD = group(() => {
  const entry = check({ every: '1h', run: 'echo by hand' });
  const F = setup('killed-held', { hourly: check({ every: '1h', run: 'exit 1' }) });
  F.registerYes('held', entry, Date.now() - 2 * DAY);
  F.onMain((j) => { j.held = entry; }, Date.now() - 2 * DAY);
  // the file changed since for another job, which moves no schedule but that job's
  F.onMain((j) => { j.hourly.title = 'Another title'; }, Date.now() - HOUR);
  write(path.join(F.old, RUN, 'sensors', '.wait-alive'), `${iso(Date.now())}\n`);
  runs(F, 'held', [STOP, STOP, STOP], 5 * HOUR);
  runs(F, 'hourly', [exit(1), exit(1), exit(1)], 5 * HOUR);
  return F;
});
test('K3: no recurring-stale for a check waiting out its day; one that is not waiting has it', () => {
  assert.deepEqual(HELD().finding('recurring-stale').map((f) => f.subject), ['recurring:hourly']);
});
test('K4: recurring-failing is still raised for it', () => {
  assert.equal(HELD().finding('recurring-failing', 'recurring:held').length, 1);
});
const tomorrow = (F) => `${iso(Date.parse(F.obs('recurring-run', 'held').at(-1).at) + DAY).slice(0, 19)}Z`;
test('K5: the dashboard shows its next run a day after the last, its own interval and the yes behind it', () => {
  const F = HELD();
  const e = F.data().upkeep.recurring.entries.find((x) => x.name === 'held');
  assert.deepEqual([e.every, e.next_at, !!e.registered], ['1h', tomorrow(F), true]);
});
test('K10: duties shows it as daily, next due then', () => {
  const F = HELD();
  const d = JSON.parse(F.ok(['duties', '--json'])).repeated.find((x) => x.name === 'held');
  assert.deepEqual([d.every, d.next_due, d.state], ['1d', tomorrow(F), 'ok']);
});
test('K6: the runner leaves it for its day', () => {
  const F = HELD();
  F.ok(['recurring', 'run', '--due']);
  assert.equal(F.obs('recurring-run', 'held').length, 3);
});
test('K9: recurring run <name> --draft runs it at once', () => {
  assert.match(HELD().dt(['recurring', 'run', 'held', '--draft']).text, /^held: pass .*\(exit 0\)\nexcerpt: by hand\n/);
});

// the runner's own lines: two kills by hand, then a real one; and a check whose day is over
const REAL = group(() => {
  const F = setup('killed-real', { slow: check({ every: '1h', run: 'sleep 60', timeout_s: 1 }), shot: check({ every: '1h', run: 'kill -9 $$' }), well: check({ every: '1h', run: 'true' }) });
  for (const n of ['slow', 'shot']) runs(F, n, [STOP, STOP], 2 * HOUR);
  runs(F, 'well', [STOP, STOP, STOP], 25 * HOUR);
  F.ok(['recurring', 'run', '--due']);
  F.all = F.due().checks;
  return F;
});
// hours from its last run's start, which the line gives as its time less its seconds
const realGap = (F, name) => { const l = F.obs('recurring-run', name).at(-1); return (Date.parse(F.all.find((c) => c.name === name).next) - (Date.parse(l.at) - l.run.seconds * 1000)) / HOUR; };
for (const name of ['slow', 'shot']) {
  test(`K7 ${name}: a run the runner itself logs as ${name === 'slow' ? 'killed at its timeout' : 'ended by a stop'} is the third`, () => {
    const F = REAL();
    assert.equal(F.obs('recurring-run', name).length, 3);
    assert.equal(realGap(F, name), 24);
  });
}
test('K8: once its day is over the runner runs it, and a run that finishes puts its own slots back', () => {
  const F = REAL();
  assert.equal(F.obs('recurring-run', 'well').at(-1).run.status, 'pass');
  assert.equal(realGap(F, 'well'), 1);
});

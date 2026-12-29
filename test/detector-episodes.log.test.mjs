// A sensor's watch rules read back from the log (kit-1335, kit-1805): a lost state opens no episode twice, and which
// line of a replaced episode counts (split from detector-episodes.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SUP, H, DAY, iso, midnight, HIGH, detectorFixture, fleetFixture } from './fixtures/detector/fixture.mjs';
import { cliRead } from './lib/cli-source.mjs';

test('D3 a lost state or a killed poll never opens an episode twice: the log is read before an open', () => {
  const F = fleetFixture('detector-restore');
  try {
    const s = detectorFixture(F, { a: { revenue: false, watch: { hot: HIGH } }, b: { revenue: false, watch: { hot: HIGH } }, old: { revenue: false, watch: { hot: HIGH } }, calm: { revenue: false, watch: { hot: HIGH } }, gone: { revenue: false, watch: { hot: HIGH } }, away: { revenue: false, watch: { hot: HIGH } }, bare: { revenue: false, watch: { hot: HIGH } }, zero: { revenue: false, watch: { hot: { ...HIGH, clear_hours: 0 } } }, third: { revenue: false, watch: { hot: { ...HIGH, clear_hours: 0, title: 'The queue' } } } });
    const t0 = midnight(3) + 10 * H;
    s.poll('a', t0, { queue: 20 });
    const [open] = s.lines('a', 'hot');
    assert.ok(open, 'D3: the episode opens');
    fs.rmSync(s.statePath('a'));
    s.poll('a', t0 + H, { queue: 20 });
    assert.deepEqual(s.lines('a', 'hot').map((o) => o.id), [open.id], 'D3a: state.json deleted, a firing poll writes no second open');
    assert.deepEqual({ key: s.state('a').episodes.hot?.key, open_id: s.state('a').episodes.hot?.open_id }, { key: open.source_key, open_id: open.id }, 'D3b: the state carries on the log\'s episode');
    // a poll killed between the open line and the state's save: the state as it was before that poll
    s.poll('b', t0, { queue: 5 });
    const was = cliRead(fs.readFileSync, fs, s.statePath('b'), 'utf8');
    s.poll('b', t0 + H, { queue: 20 });
    assert.equal(s.lines('b', 'hot').length, 1, 'D3: b opens');
    fs.writeFileSync(s.statePath('b'), was);
    s.poll('b', t0 + 2 * H, { queue: 20 });
    assert.equal(s.lines('b', 'hot').length, 1, 'D3c: the open line in the log and the state saved without it: no second open');
    // the episode carried on still closes
    s.poll('a', t0 + 3 * H, { queue: 5 });
    s.poll('a', t0 + 4 * H, { queue: 5 });
    assert.deepEqual(s.lines('a', 'hot').map((o) => o.episode.state), ['open', 'close'], 'D3d: the episode found in the log closes under its key');
    // a poll killed after the close line, its state unsaved: the close is found in the log, and a firing is new
    s.poll('a', t0 + 5 * H, { queue: 20 });
    s.poll('a', t0 + 6 * H, { queue: 5 });
    fs.writeFileSync(path.join(F.base, 'a-mode'), JSON.stringify({ kind: 'metric', name: 'queue', value: 5, at: iso(t0 + 7 * H) }));
    assert.equal(F.run(F.old, ['sensor', 'poll', '--name', 'a'], { ...SUP, DEVTEAM_TEST_WATCH_NOW: iso(t0 + 7 * H), DEVTEAM_TEST_WATCH_KILL: 'close' }).status, 9, 'D3: the poll is killed');
    // its lock goes too: the box may not have reaped the killed poll yet, and a pid that exists reads as running
    fs.rmSync(path.join(path.dirname(s.statePath('a')), 'poll.lock'), { force: true });
    s.poll('a', t0 + 8 * H, { queue: 20 });
    assert.deepEqual(s.states('a', 'hot'), ['open', 'close', 'open', 'close', 'open'], 'D3f: killed after the close line, then firing: a new episode opens, and nothing follows the close');
    // the fleet away while the state's rule had begun to clear: it fired there since, so clearing starts over
    for (const n of ['away', 'zero']) { s.poll(n, t0, { queue: 20 }); s.poll(n, t0 + H, { queue: 5 }); }
    const clearing = cliRead(fs.readFileSync, fs, s.statePath('away'), 'utf8'), clearing0 = cliRead(fs.readFileSync, fs, s.statePath('zero'), 'utf8');
    s.age(DAY);
    s.poll('away', t0 + DAY, { queue: 20 });
    assert.deepEqual(s.states('away', 'hot'), ['open', 'update'], 'D3: it fires again elsewhere');
    fs.writeFileSync(s.statePath('away'), clearing);
    s.poll('away', t0 + DAY + H, { queue: 5 });
    assert.deepEqual(s.states('away', 'hot'), ['open', 'update'], 'D3k: one clear poll after a firing the state missed does not close the episode');
    s.poll('away', t0 + DAY + 1.2 * H, { queue: 5 });
    assert.deepEqual(s.states('away', 'hot'), ['open', 'update'], 'D3o: nor a second within clear_hours: the clear time starts over');
    s.poll('zero', t0 + DAY, { queue: 20 });
    fs.writeFileSync(s.statePath('zero'), clearing0);
    s.poll('zero', t0 + DAY + H, { queue: 5 });
    assert.deepEqual(s.states('zero', 'hot'), ['open', 'update'], 'D3p: and so does the count of clear evaluations');
    // the state lost in a day's third episode, its rule clear from then on
    [20, 5, 5, 20, 5, 5, 20].forEach((v, k) => s.poll('third', t0 + k * 60000, { queue: v }));
    fs.rmSync(s.statePath('third'));
    for (const k of [7, 8]) s.poll('third', t0 + k * 60000, { queue: 5 });
    assert.deepEqual(s.states('third', 'hot'), ['open', 'close', 'open', 'close', 'open'], 'D3q: taken from the log, a day\'s third episode still stays open for the day');
    for (const k of [0, 1]) s.poll('third', t0 + DAY + k * H, { queue: 5 });
    assert.match(s.lines('third', 'hot').at(-1).detail, /^The queue: clear again/, 'D3r: and its close has its rule\'s title');
    // a quiet rule's state, then a poll killed after its open line; the rule clears, or leaves settings
    for (const n of ['calm', 'gone', 'bare']) {
      s.poll(n, t0, { queue: 5 });
      // bare's as from before it had any rule
      const quiet = n === 'bare' ? JSON.stringify({ ...s.state(n), watch: {} }) : cliRead(fs.readFileSync, fs, s.statePath(n), 'utf8');
      s.poll(n, t0 + H, { queue: 20 });
      fs.writeFileSync(s.statePath(n), quiet);
    }
    s.poll('calm', t0 + 2 * H, { queue: 5 });
    s.poll('calm', t0 + 3 * H, { queue: 5 });
    assert.deepEqual(s.states('calm', 'hot'), ['open', 'close'], 'D3i: an open line the state missed, and the rule clear from then on: it closes');
    s.settings({ old: { revenue: false, watch: { hot: HIGH } }, b: { revenue: false, watch: { hot: HIGH } }, gone: { revenue: false }, bare: { revenue: false } });
    s.poll('gone', t0 + 2 * H, { queue: 20 });
    assert.deepEqual(s.lines('gone', 'hot').map((o) => o.episode.reason ?? o.episode.state), ['open', 'rule removed'], 'D3j: an open line the state missed, and its rule removed: it closes');
    s.poll('bare', t0 + 2 * H, { queue: 20 });
    assert.deepEqual(s.lines('bare', 'hot').map((o) => o.episode.reason ?? o.episode.state), ['open', 'rule removed'], 'D3l: the same for a state that never knew a rule');
    // a state older than the log, as on a machine the fleet left and came back to
    s.poll('old', t0, { queue: 20 });
    const left = cliRead(fs.readFileSync, fs, s.statePath('old'), 'utf8');
    s.poll('old', t0 + H, { queue: 5 });
    s.poll('old', t0 + 2 * H, { queue: 5 });
    s.poll('old', t0 + 3 * H, { queue: 20 });
    assert.deepEqual(s.states('old', 'hot'), ['open', 'close', 'open'], 'D3: one episode closed, the next open');
    const second = s.lines('old', 'hot').at(-1).source_key;
    fs.writeFileSync(s.statePath('old'), left);
    s.age(DAY);
    s.poll('old', t0 + DAY, { queue: 20 });
    assert.deepEqual([s.states('old', 'hot').slice(3), s.lines('old', 'hot').at(-1).source_key === second], [['update'], true], 'D3g: a firing updates the episode the log holds open, not the one it closed');
    fs.writeFileSync(s.statePath('old'), left);
    for (const h of [1, 2, 3, 4]) s.poll('old', t0 + DAY + h * H, { queue: 5 });
    assert.deepEqual([s.states('old', 'hot').slice(4), s.lines('old', 'hot').at(-1).source_key === second], [['close'], true], 'D3g: clear again closes the episode the log holds open, and only that one');
    const shut = s.lines('old', 'hot').at(-1);
    assert.deepEqual([shut.episode.count, shut.measure], [2, { value: 5, unit: 'queue' }], 'D3s: the close has the days it fired, and the value it recovered to');
    // the state lost and the rule gone from settings: nothing but the log knows the episode
    fs.rmSync(s.statePath('b'));
    s.settings({ b: { revenue: false }, skew: { revenue: false, watch: { hot: HIGH } }, undo: { revenue: false, watch: { hot: HIGH } } });
    s.poll('b', t0 + 9 * H, { queue: 20 });
    assert.deepEqual(s.lines('b', 'hot').map((o) => o.episode.reason ?? o.episode.state), ['open', 'rule removed'], 'D3e: state.json deleted and the rule removed: the log\'s episode closes');
    // the state ahead of the log (a day counted, its update lost), and a clock moved back across midnight
    const n0 = midnight(6);
    s.poll('skew', n0 + 23 * H, { queue: 20 });
    const ahead = s.state('skew');
    Object.assign(ahead.episodes.hot, { count: 2, day: iso(n0 + DAY).slice(0, 10), last_id: 'o-none' });
    fs.writeFileSync(s.statePath('skew'), JSON.stringify(ahead));
    s.poll('skew', n0 + 23.8 * H, { queue: 20 });
    s.poll('skew', n0 + 25 * H, { queue: 20 });
    assert.deepEqual(s.lines('skew', 'hot').map((o) => o.episode.count), [1, 2], 'D3m: a day the state counted is not counted again when the log is taken');
    // the log ahead of the state (an update written, its state not saved), and the clock moved back across
    // midnight; age keeps the update's line at d+1 00:30 as each pass's clock reads it
    s.poll('undo', n0 + 23 * H, { queue: 20 });
    const before = cliRead(fs.readFileSync, fs, s.statePath('undo'), 'utf8');
    s.poll('undo', n0 + 24.5 * H, { queue: 20 });
    fs.writeFileSync(s.statePath('undo'), before);
    s.age(-0.8 * H);
    s.poll('undo', n0 + 23.7 * H, { queue: 20 });
    s.age(0.8 * H);
    s.poll('undo', n0 + 24.8 * H, { queue: 20 });
    s.poll('undo', n0 + 48.5 * H, { queue: 20 });
    assert.deepEqual(s.lines('undo', 'hot').map((o) => o.episode.count), [1, 2, 3], 'D3n: a day the log counted, ahead of the clock, is not counted again');
  } finally { F.done(); }
});

// kit-1805: an unclosed open that a later episode replaced. Rules of severity 4 that close after two clear
// polls; a rule's first open A, then B, a second open under its own key written after a line of A's in a
// log file (as two overlapping polls could), and the state lost.
const replacedFixture = (F, ...names) => {
  const s = detectorFixture(F, Object.fromEntries(names.map((n) => [n, { revenue: false, watch: { hot: { ...HIGH, severity: 4, clear_hours: 0 } } }])));
  const logs = path.join(F.old, 'docs/devteam/run/log');
  const fileOf = (id) => fs.readdirSync(logs).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(logs, f)).find((f) => cliRead(fs.readFileSync, fs, f, 'utf8').includes(`"id":"${id}"`));
  // each poll [at, queue] → the alerts they gave
  const polls = (name, list) => list.map(([at, v]) => s.poll(name, at, { queue: v }).alerts.length).reduce((a, b) => a + b, 0);
  // a copy of the line `from` with these fields, written last in `file`, dated after its last line
  const append = (file, from, fields) => {
    const at = iso(Date.parse(JSON.parse(cliRead(fs.readFileSync, fs, file, 'utf8').trimEnd().split('\n').pop()).at) + 1);
    fs.appendFileSync(file, `${JSON.stringify({ ...from, id: `o-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-supervisor`, at, ...fields })}\n`);
  };
  // B: A's open line under a key of its own, opened at openedAt, written last in `file`; the state lost
  const twin = (name, file, openedAt) => {
    const [open] = s.lines(name, 'hot').filter((o) => o.episode.state === 'open');
    const key = `watch:${name}:hot:${openedAt}`;
    append(file, open, { source_key: key, episode: { ...open.episode, opened_at: openedAt } });
    fs.rmSync(s.statePath(name));
    return key;
  };
  // each episode's states, by date: A, B, and N for any other
  const byKey = (name, a, b) => {
    const out = { A: [], B: [], N: [] };
    for (const o of s.lines(name, 'hot')) out[o.source_key === a ? 'A' : o.source_key === b ? 'B' : 'N'].push(o.episode.state);
    return out;
  };
  return { s, logs, fileOf, polls, append, twin, byKey };
};

test('D11 an open a later episode replaced stays closed: the next incident opens its own episode, with its alert, and the next day updates it', () => {
  const F = fleetFixture('detector-replaced');
  try {
    const { s, fileOf, polls, twin, byKey } = replacedFixture(F, 'dup');
    const t0 = midnight(3) + 10 * H, m = (n) => n * 60000;
    let alerts = polls('dup', [[t0, 20]]);
    const [a] = s.lines('dup', 'hot');
    const b = twin('dup', fileOf(a.id), iso(t0 + m(1)));
    alerts += polls('dup', [[t0 + m(2), 5], [t0 + m(3), 5], [t0 + m(4), 20], [t0 + m(5), 20], [t0 + DAY, 20]]);
    assert.deepEqual([byKey('dup', a.source_key, b), alerts], [{ A: ['open'], B: ['open', 'close'], N: ['open', 'update'] }, 2], 'D11a: B closes, then the next incident opens once with its alert, and its update the next day is its own, never A\'s');
  } finally { F.done(); }
});

test('D12 written after is the order the lines were written, not their times: a replaced open dated last gets no line', () => {
  const F = fleetFixture('detector-written');
  try {
    const { s, logs, fileOf, polls, twin, byKey } = replacedFixture(F, 'chain');
    const t0 = midnight(3) + 10 * H, m = (n) => n * 60000;
    // A opened with the clock ahead past a month's end (next month's file, dated there), its update on the
    // right clock in this month's file, then B after the update: A was written first, though dated last
    let alerts = polls('chain', [[t0, 20]]);
    const [a] = s.lines('chain', 'hot');
    const from = fileOf(a.id), rows = cliRead(fs.readFileSync, fs, from, 'utf8').split('\n'), row = rows.find((l) => l.includes(`"id":"${a.id}"`));
    const ahead = iso(Date.now() + 40 * DAY);
    fs.writeFileSync(from, rows.filter((l) => l !== row).join('\n'));
    fs.appendFileSync(path.join(logs, `supervisor-${ahead.slice(0, 7)}.jsonl`), `${JSON.stringify({ ...JSON.parse(row), at: ahead })}\n`);
    alerts += polls('chain', [[t0 + DAY, 20]]);
    const up = s.lines('chain', 'hot').find((o) => o.episode.state === 'update');
    const b = twin('chain', fileOf(up.id), iso(t0 + DAY + m(1)));
    alerts += polls('chain', [[t0 + DAY + m(2), 5], [t0 + DAY + m(3), 5], [t0 + DAY + m(4), 20], [t0 + DAY + m(5), 20]]);
    assert.deepEqual([byKey('chain', a.source_key, b), alerts], [{ A: ['update', 'open'], B: ['open', 'close'], N: ['open'] }, 2], 'D12a: B, written last, closes; A (its lines by date: the open dated last) gets no line; the next incident opens once, with its alert');
  } finally { F.done(); }
});

test('D13 only a later open replaces an episode, and from the first of its lines in a file: a late close of the old one, or a late update to it, changes nothing', () => {
  const F = fleetFixture('detector-replaced-by');
  try {
    const { s, fileOf, polls, append, twin, byKey } = replacedFixture(F, 'late', 'upd');
    const t0 = midnight(3) + 10 * H, m = (n) => n * 60000;
    // late: B written after A, then A's close after B (a hand edit, an older kit): B is still the live one
    let alerts = polls('late', [[t0, 20]]);
    const [a] = s.lines('late', 'hot');
    const b = twin('late', fileOf(a.id), iso(t0 + m(1)));
    append(fileOf(a.id), a, { severity: 0, valence: 1, refs: [a.id], episode: { ...a.episode, state: 'close' } });
    alerts += polls('late', [[t0 + m(2), 20], [t0 + DAY, 20]]);
    assert.deepEqual([byKey('late', a.source_key, b), alerts], [{ A: ['open', 'close'], B: ['open', 'update'], N: [] }, 1], 'D13a: a close of A written after B\'s open replaces nothing: B is carried on and updated, and nothing opens');
    // upd: B written after A, then an update to A after B: A was still replaced, from its open, so B closes
    alerts = polls('upd', [[t0, 20]]);
    const [c] = s.lines('upd', 'hot');
    const d = twin('upd', fileOf(c.id), iso(t0 + m(1)));
    append(fileOf(c.id), c, { refs: [c.id], episode: { ...c.episode, state: 'update', count: 2 } });
    alerts += polls('upd', [[t0 + m(2), 5], [t0 + m(3), 5]]);
    assert.deepEqual([byKey('upd', c.source_key, d), alerts], [{ A: ['open', 'update'], B: ['open', 'close'], N: [] }, 1], 'D13b: an update to A written after B\'s open leaves A replaced: B is the one that closes');
  } finally { F.done(); }
});

test('D14 an episode nothing orders against one opened and closed with the clock ahead stays live: the next poll writes no second open (ruling m-20261214-220802521)', () => {
  const F = fleetFixture('detector-unordered');
  try {
    const { s, logs, fileOf, polls, byKey } = replacedFixture(F, 'mirror');
    const t0 = midnight(3) + 10 * H, m = (n) => n * 60000;
    // A opens and closes with the clock ahead past a month's end: both lines in next month's file, dated
    // there; then the clock is right, and N opens in this month's file. Nothing links A's file to N's
    let alerts = polls('mirror', [[t0, 20], [t0 + m(1), 5], [t0 + m(2), 5]]);
    const [a, shut] = s.lines('mirror', 'hot');
    const to = path.join(logs, `supervisor-${iso(Date.now() + 40 * DAY).slice(0, 7)}.jsonl`);
    // 20 other observations first, so A's open is further down its file than N's is down its own: a line's
    // number says nothing about a line in another file
    for (let k = 0; k < 20; k += 1) {
      const at = iso(Date.now() + 40 * DAY - 1000 + k);
      fs.appendFileSync(to, `${JSON.stringify({ v: a.v, type: 'observation', op: 'new', id: `o-${at.slice(0, 10).replace(/-/g, '')}-${at.slice(11, 23).replace(/[:.]/g, '')}-supervisor`, at, by: a.by, subject: 'kit', kind: 'slow-test', detail: `another observation, ${k}`, severity: 1, valence: -1 })}\n`);
    }
    for (const [k, o] of [a, shut].entries()) {
      const from = fileOf(o.id), rows = cliRead(fs.readFileSync, fs, from, 'utf8').split('\n'), row = rows.find((l) => l.includes(`"id":"${o.id}"`));
      fs.writeFileSync(from, rows.filter((l) => l !== row).join('\n'));
      fs.appendFileSync(to, `${JSON.stringify({ ...JSON.parse(row), at: iso(Date.now() + 40 * DAY + k) })}\n`);
    }
    alerts += polls('mirror', [[t0 + m(3), 20], [t0 + m(4), 20], [t0 + DAY, 20]]);
    assert.deepEqual([byKey('mirror', a.source_key, null), alerts], [{ A: ['open', 'close'], B: [], N: ['open', 'update'] }, 2], 'D14a: N, dated before A\'s open, is the live episode: one open, its alert, and its update the next day');
  } finally { F.done(); }
});

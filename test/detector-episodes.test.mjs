// A sensor's watch rules run after each poll and write anomaly episodes (kit-1335, RECORDS-S1): the
// detector pass (detectorPass) judges every rule of a probe or stream sensor over its samples, opens one
// metric-anomaly observation when a rule fires, updates it at most once a UTC day, closes it on recovery,
// when the rule leaves settings or after 7 days without data, never opens one twice (the log is read
// before an open), holds a revenue sensor's lines out of the log, and shares a 2 s budget. The pass's clock
// and an evaluation's cost are the test's (DEVTEAM_TEST_WATCH_NOW, DEVTEAM_TEST_WATCH_EVAL_MS).
// The revenue gate's tests are in detector-episodes.gate.test.mjs, those that read the log back in
// detector-episodes.log.test.mjs (kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { kit } from './lib/kit.mjs';
import { SUP, H, DAY, iso, midnight, STALE, HIGH, detectorFixture, quietOrders, fleetFixture, json } from './fixtures/detector/fixture.mjs';
import { cliRead } from './lib/cli-source.mjs';

test('D1 a firing rule opens one metric-anomaly episode, a second firing that day writes nothing, the next day one update', () => {
  const F = fleetFixture('detector-open');
  try {
    const s = detectorFixture(F, { shop: { revenue: false, watch: { 'no-orders': STALE } }, back: { revenue: false, watch: { hot: HIGH } }, back2: { revenue: false, watch: { hot: HIGH } } });
    const t0 = midnight(5) + 10 * H;
    quietOrders(s, 'shop', t0);
    s.poll('shop', t0, { orders: 0 });
    const [open] = s.lines('shop', 'no-orders');
    assert.equal(s.lines('shop', 'no-orders').length, 1, 'D1a: the firing poll writes one metric-anomaly line');
    assert.deepEqual({ kind: open.kind, detector: open.detector, source: open.source, subject: open.subject, severity: open.severity, valence: open.valence, domain: open.domain, source_key: open.source_key, episode: open.episode, concerns: open.concerns },
      { kind: 'metric-anomaly', detector: 'sensor', source: 'shop', subject: 'sensor:shop', severity: 2, valence: -1, domain: undefined, source_key: `watch:shop:no-orders:${iso(t0)}`, episode: { rule: 'shop/no-orders', state: 'open', count: 1, opened_at: iso(t0) }, concerns: ['sensor:shop/orders'] }, 'D1b: the open line: detector sensor, episode open, count 1, its series and its key');
    assert.ok(open.measure?.unit === 'h' && open.measure.value > 72 && open.expected?.value > 0 && open.window?.covered > 0.5 && /usually about 1 every/.test(open.projection?.text) && /none for/.test(open.detail), `D1b2: the value, what was expected, the window and the projection: ${JSON.stringify({ m: open.measure, e: open.expected, w: open.window, p: open.projection, d: open.detail })}`);
    s.hourly('shop', 'orders', t0 + H, t0 + 2 * H, () => 0);
    s.poll('shop', t0 + 2 * H, { orders: 0 });
    assert.equal(s.lines('shop', 'no-orders').length, 1, 'D1c: a firing poll later the same UTC day writes nothing');
    assert.equal(s.rule('shop', 'no-orders').state, 'firing', 'D1c2: and the rule still shows as firing');
    s.hourly('shop', 'orders', t0 + 3 * H, t0 + DAY, () => 0);
    const was = cliRead(fs.readFileSync, fs, s.statePath('shop'), 'utf8');
    s.poll('shop', t0 + DAY, { orders: 0 });
    const all = s.lines('shop', 'no-orders');
    assert.equal(all.length, 2, 'D1d: the next UTC day writes one line');
    const up = all[1];
    assert.deepEqual({ state: up.episode.state, count: up.episode.count, opened_at: up.episode.opened_at, key: up.source_key, refs: up.refs }, { state: 'update', count: 2, opened_at: iso(t0), key: open.source_key, refs: [open.id] }, 'D1e: an update under the same key, refs the open line, count 2');
    // a poll killed between the update and the state's save: the state as it was before that poll
    fs.writeFileSync(s.statePath('shop'), was);
    s.poll('shop', t0 + DAY + H, { orders: 0 });
    assert.equal(s.lines('shop', 'no-orders').length, 2, 'D1f: the update in the log and the state saved without it: no second update that day');
    assert.equal(s.state('shop').episodes['no-orders'].count, 2, 'D1l: and that day is not counted again');
    // the same state, the next poll on the next UTC day
    fs.writeFileSync(s.statePath('shop'), was);
    s.age(DAY);
    s.hourly('shop', 'orders', t0 + DAY + 2 * H, t0 + 2 * DAY, () => 0);
    s.poll('shop', t0 + 2 * DAY, { orders: 0 });
    assert.deepEqual(s.lines('shop', 'no-orders').map((o) => o.episode.count), [1, 2, 3], 'D1g: the next poll a UTC day later: that day has its update, counted from the log');
    // no state at all, and a new UTC day
    fs.rmSync(s.statePath('shop'));
    s.age(DAY);
    s.hourly('shop', 'orders', t0 + 2 * DAY + H, t0 + 3 * DAY, () => 0);
    s.poll('shop', t0 + 3 * DAY, { orders: 0 });
    assert.deepEqual(s.lines('shop', 'no-orders').map((o) => o.episode.count), [1, 2, 3, 4], 'D1h: state.json lost before a new UTC day\'s first poll: the day has its update');
    const schema = json(cliRead(fs.readFileSync, fs, path.join(kit, 'schema', 'log.schema.json'), 'utf8'));
    assert.equal(schema.$defs.types.observation.properties.episode.properties.count.description, 'UTC days fired so far, 1 on the open line.', 'D1i: the schema says what count counts');
    // the clock moves back across a UTC midnight (an NTP step, a restored VM, a slower machine): no new day.
    // The two finals' sequences: d 23:00, d+1 00:30, d 23:42, d+1 00:48 (final-1b); d 22:00, d+1 00:06,
    // d 23:57, d+1 00:12 (final-1); then each fires on d+2
    const d = midnight(4);
    const back = { back: [23, 24.5, 23.7, 24.8], back2: [22, 24.1, 23.95, 24.2] };
    for (const [name, hours] of Object.entries(back)) for (const h of hours) s.poll(name, d + h * H, { queue: 20 });
    assert.deepEqual(Object.keys(back).map((name) => s.states(name, 'hot')), [['open', 'update'], ['open', 'update']], 'D1j: a clock back across midnight writes no second update on a day');
    for (const name of Object.keys(back)) s.poll(name, d + 48.5 * H, { queue: 20 });
    assert.deepEqual(Object.keys(back).map((name) => s.lines(name, 'hot').map((o) => o.episode.count)), [[1, 2, 3], [1, 2, 3]], 'D1k: nor counts a day fired twice: the next day\'s update says 3');
  } finally { F.done(); }
});

test('D2 an episode closes once clear for clear_hours and 2 evaluations, flapping stays one, a fourth open in a day is never written', () => {
  const F = fleetFixture('detector-close');
  try {
    const s = detectorFixture(F, { shop: { revenue: false, watch: { 'no-orders': STALE, flap: HIGH, cap: { ...HIGH, metric: 'cap', clear_hours: 0 } } }, third: { revenue: false, watch: { hot: { ...HIGH, clear_hours: 0 } } }, hour: { revenue: false, watch: { hot: HIGH } }, zero: { revenue: false, watch: { hot: { ...HIGH, clear_hours: 0 } } }, twin: { revenue: false, watch: { hot: { ...HIGH, clear_hours: 0 }, 'hot-errors': { ...HIGH, metric: 'errors', clear_hours: 0 } } } });
    const t0 = midnight(3) + 10 * H;
    quietOrders(s, 'shop', t0);
    s.poll('shop', t0, { orders: 0, queue: 5, cap: 5 });
    const [open] = s.lines('shop', 'no-orders');
    assert.ok(open, 'D2: the episode opens');
    s.poll('shop', t0 + 0.5 * H, { orders: 1, queue: 5, cap: 5 });
    s.poll('shop', t0 + 1 * H, { orders: 1, queue: 5, cap: 5 });
    assert.equal(s.lines('shop', 'no-orders').length, 1, 'D2a: clear twice, for half of clear_hours: no close');
    s.poll('shop', t0 + 1.5 * H, { orders: 1, queue: 5, cap: 5 });
    const closes = s.lines('shop', 'no-orders').filter((o) => o.episode.state === 'close');
    assert.equal(closes.length, 1, 'D2b: clear for clear_hours and at least 2 evaluations: one close');
    assert.deepEqual({ valence: closes[0].valence, key: closes[0].source_key, refs: closes[0].refs, concerns: closes[0].concerns, reason: closes[0].episode.reason }, { valence: 1, key: open.source_key, refs: [open.id], concerns: ['sensor:shop/orders'], reason: undefined }, 'D2c: the close: valence 1, the same key, refs the open line');
    s.poll('shop', t0 + 2 * H, { orders: 1, queue: 5, cap: 5 });
    assert.equal(s.lines('shop', 'no-orders').length, 2, 'D2d: a closed episode writes nothing more');
    // flapping above and below the bound every 10 minutes, inside clear_hours (1): one episode
    for (let i = 0; i < 9; i++) s.poll('shop', t0 + (3 + i / 6) * H, { queue: i % 2 ? 5 : 20 });
    assert.deepEqual(s.lines('shop', 'flap').map((o) => o.episode.state), ['open'], 'D2e: flapping fire and clear inside clear_hours is one open episode, nothing closed');
    // clear from here: the hour runs from the first clear evaluation, not from the last firing
    s.poll('shop', t0 + 7.5 * H, { queue: 5 });
    s.poll('shop', t0 + 8.5 * H, { queue: 5 });
    assert.deepEqual(s.lines('shop', 'flap').map((o) => o.episode.state), ['open', 'close'], 'D2f: the second clear evaluation, an hour after the first, closes it');
    // clear_hours 0: fire, clear, clear closes one; three times, then a fourth firing
    const c = (i, v) => s.poll('shop', t0 + 9 * H + i * 60000, { cap: v });
    let i = 0;
    c(i++, 20); c(i++, 5);
    assert.deepEqual(s.lines('shop', 'cap').map((o) => o.episode.state), ['open'], 'D2g: clear_hours 0: one clear evaluation is not enough, it takes 2');
    c(i++, 5);
    for (let n = 1; n < 3; n++) { c(i++, 20); c(i++, 5); c(i++, 5); }
    c(i++, 20);
    const cap = s.lines('shop', 'cap').map((o) => o.episode.state);
    assert.equal(cap.filter((x) => x === 'open').length, 3, `D2h: a fourth firing in one UTC day opens no fourth episode: ${JSON.stringify(cap)}`);
    assert.equal(cap.at(-1), 'open', 'D2i: the third episode stays open for the day, through clear polls too');
    // a firing starts both over: the hour of clear_hours, and the count of clear evaluations
    for (const [h, v] of [[0, 20], [0.5, 5], [2.5, 20], [3, 5], [19 / 6, 5]]) s.poll('hour', t0 + h * H, { queue: v });
    assert.deepEqual(s.states('hour', 'hot'), ['open'], 'D2l: a clear poll before a firing counts nothing toward clear_hours');
    [20, 5, 20, 5].forEach((v, k) => s.poll('zero', t0 + k * 60000, { queue: v }));
    assert.deepEqual(s.states('zero', 'hot'), ['open'], 'D2m: nor toward the 2 clear evaluations');
    // two rules of one sensor, one's name the start of the other's: hot clears while hot-errors fires on
    [20, 5, 5, 5].forEach((v, k) => s.poll('twin', t0 + k * 60000, { queue: v, errors: 20 }));
    assert.deepEqual([s.states('twin', 'hot'), s.states('twin', 'hot-errors')], [['open', 'close'], ['open']], 'D2o: a rule takes no other\'s episode for its own, its name the start of the other\'s');
    // a day's third episode, clear from that day on, closes once the day has ended
    [20, 5, 5, 20, 5, 5, 20, 5, 5].forEach((v, k) => s.poll('third', t0 + k * 60000, { queue: v }));
    const day = s.states('third', 'hot');
    s.poll('third', t0 + DAY, { queue: 5 });
    s.poll('third', t0 + DAY + H, { queue: 5 });
    assert.deepEqual([day, s.states('third', 'hot')], [['open', 'close', 'open', 'close', 'open'], ['open', 'close', 'open', 'close', 'open', 'close']], 'D2k: the third episode of a day closes on the next UTC day, once clear');
    s.poll('third', t0 + DAY + 2 * H, { queue: 20 });
    assert.equal(s.states('third', 'hot').at(-1), 'open', 'D2n: the 3 of the day before count nothing toward this day\'s');
    // its rule removed, which closes it, and put back the same day
    const others = { 'no-orders': STALE, flap: HIGH };
    s.settings({ shop: { revenue: false, watch: others } });
    c(20, 5);
    s.settings({ shop: { revenue: false, watch: { ...others, cap: { ...HIGH, metric: 'cap', clear_hours: 0 } } } });
    c(21, 20);
    assert.deepEqual([s.states('shop', 'cap').at(-1), s.states('shop', 'cap').filter((x) => x === 'open').length, s.rule('shop', 'cap').state], ['close', 3, 'firing'], 'D2j: the third closed by its rule removed and put back: still no fourth that day');
  } finally { F.done(); }
});

test('D4 an episode whose rule left settings closes with "rule removed", one 7 days without data with "no data"', () => {
  const F = fleetFixture('detector-ends');
  try {
    const watch = { hot: HIGH, 'no-orders': STALE };
    const s = detectorFixture(F, { shop: { revenue: false, watch } });
    const t0 = midnight(12) + 10 * H;
    quietOrders(s, 'shop', t0);
    s.poll('shop', t0, { queue: 20, orders: 0 });
    assert.deepEqual([s.lines('shop', 'hot').length, s.lines('shop', 'no-orders').length], [1, 1], 'D4: both rules open');
    s.settings({ shop: { revenue: false, watch: { 'no-orders': STALE } } });
    // nothing heard from here: the stale rule waits for history
    s.poll('shop', t0 + DAY, {});
    const hot = s.lines('shop', 'hot');
    assert.deepEqual(hot.map((o) => [o.episode.state, o.episode.reason ?? null]), [['open', null], ['close', 'rule removed']], 'D4a: the removed rule\'s episode closes, reason "rule removed"');
    assert.equal(hot[1]?.valence, 1, 'D4a2: the close is valence 1');
    assert.equal(s.rule('shop', 'hot'), undefined, 'D4a3: status no longer lists the removed rule');
    assert.equal(s.state('shop').watch.hot, undefined, 'D4i: nor does the state keep how it last stood');
    s.poll('shop', t0 + 7 * DAY, {});
    assert.deepEqual(s.lines('shop', 'no-orders').map((o) => o.episode.state), ['open'], 'D4b: 6 days without data: still open');
    s.poll('shop', t0 + 8 * DAY, {});
    assert.deepEqual(s.lines('shop', 'no-orders').map((o) => [o.episode.state, o.episode.reason ?? null]), [['open', null], ['close', 'no data']], 'D4c: 7 days without data: closes, reason "no data"');
    // a rule that only fails, and one pointed at another metric
    s.settings({ odd: { revenue: false, watch: { bad: HIGH, hot: HIGH } } });
    s.poll('odd', t0, { queue: 20 });
    s.poll('odd', t0 + H, { queue: 20 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'bad' } });
    s.settings({ odd: { revenue: false, watch: { bad: HIGH, hot: { ...HIGH, metric: 'errors' } } } });
    s.poll('odd', t0 + 2 * H, { queue: 20, errors: 77 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'bad' } });
    assert.deepEqual(s.lines('odd', 'hot').map((o) => [o.episode.reason ?? o.episode.state, o.concerns[0]]), [['open', 'sensor:odd/queue'], ['rule removed', 'sensor:odd/queue'], ['open', 'sensor:odd/errors']], 'D4d: a rule on another metric now ends its episode, and opens one of that series');
    // the same when the state missed the open
    s.settings({ odd: { revenue: false, watch: { bad: HIGH } }, late: { revenue: false, watch: { hot: HIGH } } });
    s.poll('late', t0, { queue: 5 });
    const quiet = cliRead(fs.readFileSync, fs, s.statePath('late'), 'utf8');
    s.poll('late', t0 + H, { queue: 20 });
    fs.writeFileSync(s.statePath('late'), quiet);
    s.settings({ odd: { revenue: false, watch: { bad: HIGH } }, late: { revenue: false, watch: { hot: { ...HIGH, metric: 'errors' } } } });
    s.poll('late', t0 + 2 * H, { queue: 3, errors: 77 });
    assert.deepEqual(s.lines('late', 'hot').map((o) => [o.episode.reason ?? o.episode.state, o.concerns[0]]), [['open', 'sensor:late/queue'], ['rule removed', 'sensor:late/queue'], ['open', 'sensor:late/errors']], 'D4f: an episode taken from the log ends too when its rule watches another metric now');
    s.poll('odd', t0 + 7 * DAY + H, { queue: 20 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'bad' } });
    assert.deepEqual(s.lines('odd', 'bad').map((o) => o.episode.reason ?? o.episode.state), ['open', 'no data'], 'D4e: a rule that fails for 7 days ends its episode, reason "no data"');
    // failing here for an hour, while it fired on another machine 8 days later: the 7 days start over
    s.settings({ away: { revenue: false, watch: { hot: HIGH } } });
    s.poll('away', t0, { queue: 20 });
    const open = cliRead(fs.readFileSync, fs, s.statePath('away'), 'utf8');
    s.poll('away', t0 + H, { queue: 20 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'hot' } });
    const failing = cliRead(fs.readFileSync, fs, s.statePath('away'), 'utf8');
    fs.writeFileSync(s.statePath('away'), open);
    s.age(8 * DAY);
    s.poll('away', t0 + 8 * DAY, { queue: 20 });
    fs.writeFileSync(s.statePath('away'), failing);
    s.poll('away', t0 + 8 * DAY + H, { queue: 20 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'hot' } });
    assert.deepEqual(s.states('away', 'hot'), ['open', 'update'], 'D4g: one failing poll after a firing the state missed does not close the episode');
    // two single failures 8 days apart, judged in between: not 7 days of them
    s.settings({ brief: { revenue: false, watch: { hot: HIGH } } });
    for (const [h, fails] of [[0, false], [1, true], [2, false], [8 * 24, true]]) s.poll('brief', t0 + h * H, { queue: 20 }, { env: fails ? { DEVTEAM_TEST_WATCH_THROW: 'hot' } : {} });
    assert.deepEqual(s.states('brief', 'hot'), ['open'], 'D4h: a poll that judged the rule starts its 7 days over');
  } finally { F.done(); }
});

test('D6 a severity-4 open alerts, a rule that throws writes one watch-error a day and the rest run, status lists every rule', () => {
  const F = fleetFixture('detector-alerts');
  try {
    const s = detectorFixture(F, { shop: { revenue: false, watch: { broken: { ...HIGH, metric: 'calm' }, hot: { ...HIGH, severity: 4 }, calm: { ...HIGH, metric: 'calm' }, 'no-orders': STALE, base: { metric: 'calm', rule: 'baseline' } } } });
    const t0 = midnight(3) + 10 * H;
    const r = s.poll('shop', t0, { queue: 20, calm: 5, orders: 0 }, { args: ['--due'], env: { DEVTEAM_TEST_WATCH_THROW: 'broken' } });
    const [open] = s.lines('shop', 'hot');
    assert.ok(open, 'D6c: the first rule throws, and the ones after it still run: the firing one opened');
    assert.ok(r.alerts.some((a) => open && a.includes(open.id) && a.startsWith('shop: ')), `D6a: a severity-4 rule's open is an alert of sensor poll --due: ${JSON.stringify(r.alerts)}`);
    s.poll('shop', t0 + H, { queue: 20, calm: 5, orders: 0 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'broken' } });
    const errors = s.observations().filter((o) => o.kind === 'watch-error');
    assert.deepEqual(errors.map((o) => [o.severity, /shop\/broken/.test(o.detail)]), [[1, true]], 'D6b: one watch-error (severity 1) for two polls of one day');
    const st = Object.fromEntries((s.status('shop').watch ?? []).map((w) => [w.rule, w]));
    assert.deepEqual([st.hot?.state, st.calm?.state, st['no-orders']?.state, st.broken?.state], ['firing', 'clear', 'waiting', 'error'], 'D6d: status lists each rule: firing, clear, waiting for history, error');
    assert.ok(Number.isInteger(st['no-orders'].history?.n) && st['no-orders'].history.m === 7 * 24 && /waiting for history/.test(st['no-orders'].reason), `D6e: waiting for history, n of m hours: ${JSON.stringify(st['no-orders'])}`);
    assert.deepEqual([st.base?.state, st.base?.history], ['waiting', { n: 1, m: 14 * 24, unit: 'h' }], 'D6h: a baseline waits too, 1 hour heard of its 14 days');
    assert.deepEqual(Object.keys(s.state('shop').metrics_seen ?? {}).sort(), ['calm', 'orders', 'queue'], 'D6f: state.json holds metrics_seen');
    assert.equal(s.state('shop').metrics_seen.queue, iso(t0 + H), 'D6g: each metric at its latest sample');
    s.settings({ odd: { revenue: false, watch: { constructor: HIGH } }, ahead: { revenue: false, watch: { hot: HIGH } }, tail: { kind: 'stream', revenue: false, watch: { hot: HIGH } }, posed: { revenue: false, watch: { hot: HIGH, none: { ...HIGH, metric: 'nothing' } } }, shelf: { revenue: false, watch: { spent: { metric: 'spend', rule: 'budget', cap: 10 }, out: { metric: 'stock', rule: 'runway', rate_metric: 'sold', counting: 'delta', below_days: 14, window_days: 7 }, back: { ...STALE, metric: 'returns', window_days: 1 } } } });
    let said = null;
    try { s.poll('odd', t0, { queue: 20 }); } catch (e) { said = e.message; }
    assert.deepEqual([said, s.lines('odd', 'constructor').length], [null, 1], 'D6i: a rule named as something every object inherits opens like any other');
    s.poll('ahead', t0, { queue: 5 });
    s.hourly('ahead', 'queue', t0 + 2 * H, t0 + 4 * H, () => 20);
    s.poll('ahead', t0 + H, { calm: 5 });
    assert.equal(s.state('ahead').metrics_seen.queue, iso(t0), 'D6j: a sample dated after now is not the metric\'s latest');
    assert.deepEqual(s.lines('ahead', 'hot'), [], 'D6k: a sample dated after now is not judged');
    // a state the pass can't read: an episode that is nothing
    fs.writeFileSync(s.statePath('ahead'), JSON.stringify({ ...s.state('ahead'), last_at: iso(t0), episodes: { hot: null } }));
    let threw = null;
    try { s.poll('ahead', t0 + 2 * H, { queue: 5 }); } catch (e) { threw = e.message; }
    assert.deepEqual([threw, s.state('ahead').last_at > iso(t0)], [null, true], 'D6l: a pass that throws as a whole fails no poll, whose own state is saved');
    fs.writeFileSync(s.statePath('ahead'), JSON.stringify({ ...s.state('ahead'), episodes: { hot: null } }));
    assert.match(F.run(F.old, ['sensor', 'poll', '--name', 'ahead'], { ...SUP, DEVTEAM_TEST_WATCH_NOW: iso(t0 + 2 * H) }).err, /its watch rules stopped: TypeError$/m, 'D6t: its warning names the error\'s type only');
    s.hourly('tail', 'queue', t0 - 2 * H, t0, () => 20);
    s.poll('tail', t0);
    assert.deepEqual(s.states('tail', 'hot'), ['open'], 'D6m: a stream\'s rules are judged too');
    // the shop's open line by hand: another id and sensor, and not the sensor's own
    const log = path.join(F.old, 'docs/devteam/run/log');
    const [file, raw] = fs.readdirSync(log).filter((f) => f.endsWith('.jsonl')).flatMap((f) => cliRead(fs.readFileSync, fs, path.join(log, f), 'utf8').split('\n').filter((l) => l.includes(`"${open.id}"`) && l.includes('"metric-anomaly"')).map((l) => [f, l]))[0];
    const { detector, ...hand } = JSON.parse(raw);
    assert.equal(detector, 'sensor', 'D6: the line copied is the sensor\'s own');
    fs.appendFileSync(path.join(log, file), `${JSON.stringify({ ...hand, id: open.id.replace(/\d{9}(?=-)/, '000000001'), source: 'posed', source_key: `watch:posed:hot:${iso(t0)}`, concerns: ['sensor:posed/queue'] })}\n`);
    assert.equal(s.lines('posed', 'hot').length, 1, 'D6: the hand-written line is in the log');
    s.poll('posed', t0 + H, { queue: 20 });
    assert.deepEqual(s.lines('posed', 'hot').filter((o) => o.detector === 'sensor').map((o) => o.episode.state), ['open'], 'D6n: a hand-written line is no episode: the rule opens its own');
    assert.deepEqual(s.rule('posed', 'none').history, { n: 0, m: 1, unit: 'samples' }, 'D6o: a rule with no look-back waits for its first sample');
    // 100 in stock, 24 sold a day for four days
    s.hourly('shelf', 'stock', t0 - 4 * DAY, t0, () => 100);
    s.hourly('shelf', 'sold', t0 - 4 * DAY, t0, () => 1);
    s.poll('shelf', t0, { spend: 20, stock: 100, sold: 1 });
    assert.deepEqual(s.lines('shelf', 'spent').map((o) => [o.episode.state, o.severity]), [['open', 3]], 'D6p: a rule with no severity of its own takes its kind\'s: a budget 3');
    assert.deepEqual(s.states('shelf', 'out'), ['open'], 'D6q: a runway is judged with its rate metric\'s samples too');
    assert.deepEqual(s.rule('shelf', 'back').history, { n: 24, m: 24, unit: 'h' }, 'D6r: hours heard before the window a rule looks back over are not counted');
    s.poll('shelf', t0 + DAY, { spend: 20 });
    assert.deepEqual(s.lines('shelf', 'spent').map((o) => [o.episode.state, o.severity]), [['open', 3], ['update', 3]], 'D6s: and a budget\'s update is severity 3 too');
  } finally { F.done(); }
});

test('D7 the rules past the 2 s budget wait, are judged first at the next poll, and status counts them', () => {
  const F = fleetFixture('detector-budget');
  try {
    const names = ['r1', 'r2', 'r3', 'r4'];
    const s = detectorFixture(F, { shop: { revenue: false, watch: Object.fromEntries(names.map((n) => [n, { ...HIGH, metric: n }])) }, two: { revenue: false, watch: { r1: { ...HIGH, metric: 'r1' }, r2: { ...HIGH, metric: 'r2' } } }, timed: { revenue: false, watch: Object.fromEntries(names.map((n) => [n, { ...HIGH, metric: n }])) } });
    const t0 = midnight(3) + 10 * H;
    const opened = () => names.filter((n) => s.lines('shop', n).length > 0);
    const slow = { env: { DEVTEAM_TEST_WATCH_EVAL_MS: '800' } };
    const all = Object.fromEntries(names.map((n) => [n, 20]));
    s.poll('shop', t0, all, slow);
    assert.deepEqual(opened(), ['r1', 'r2', 'r3'], 'D7a: three evaluations of 800 ms pass 2 s: the fourth rule is not judged');
    assert.equal(s.status('shop').watch_left_over, 1, 'D7b: status says one was left over');
    assert.equal(s.rule('shop', 'r4').reason, 'not judged yet', 'D7c: and the left over rule has not been judged');
    assert.ok(!('history' in s.rule('shop', 'r4')), 'D7g: so it has no n of m yet');
    s.poll('shop', t0 + H, all, slow);
    assert.deepEqual(opened(), names, 'D7d: the next poll judges it');
    assert.deepEqual(s.state('shop').watch_left_over, ['r3'], 'D7e: first: the last in settings order is left over instead');
    // both sensors in one process, one evaluation past the whole budget
    s.poll('two', t0 + 2 * H, { r1: 20, r2: 20 }, { args: [], env: { DEVTEAM_TEST_WATCH_EVAL_MS: '2500' } });
    assert.deepEqual([s.state('shop').watch_left_over.length, s.state('two').watch_left_over.length], [3, 1], 'D7f: each sensor of a poll judges at least one rule');
    // no cost given: what the clock measures, here one that moves 800 ms on at every reading. A process of
    // its own: the fixture's is already started, so it reads no NODE_OPTIONS
    fs.writeFileSync(path.join(F.base, 'timed-mode'), names.map((name) => JSON.stringify({ kind: 'metric', name, value: 20, at: iso(t0) })).join('\n'));
    const clock = "const now = performance.now.bind(performance); let ahead = 0; Object.defineProperty(performance, 'now', { configurable: true, value: () => now() + (ahead += 800) });";
    const p = spawnSync(process.execPath, [path.join(F.old, 'docs/devteam/scripts/devteam.mjs'), 'sensor', 'poll', '--name', 'timed'], { cwd: F.old, env: { ...F.env({ ...SUP, DEVTEAM_TEST_WATCH_NOW: iso(t0) }), NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(clock)}` }, encoding: 'utf8' });
    assert.equal(p.status, 0, `D7: the timed poll: ${p.stderr}`);
    assert.equal(s.state('timed').watch_left_over.length, 1, 'D7h: the time an evaluation takes is what it costs');
    // a rule left over, then gone from settings
    assert.ok(s.state('shop').watch_left_over.includes('r4'), 'D7: r4 is left over');
    s.settings({ shop: { revenue: false, watch: { r1: { ...HIGH, metric: 'r1' } } } });
    s.poll('shop', t0 + 3 * H, { r1: 5 });
    assert.deepEqual([s.state('shop').watch_left_over, s.rule('shop', 'r1').state], [[], 'clear'], 'D7i: a left over rule gone from settings stops no other');
  } finally { F.done(); }
});

// A sensor's watch rules and a revenue sensor's gate (kit-1335): nothing it holds reaches the log until the repo is
// known private, and a gate that refuses for a while loses no line (split from detector-episodes.test.mjs, kit-2299).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { H, DAY, iso, midnight, STALE, HIGH, detectorFixture, quietOrders, fleetFixture, json } from './fixtures/detector/fixture.mjs';
import { cliRead } from './lib/cli-source.mjs';

test('D5 a revenue sensor in a repo not known private writes nothing to the log, its line held in the state, until the repo is private', () => {
  const F = fleetFixture('detector-held');
  try {
    // no revenue field: it counts as revenue; origin is a local path, so no repo is known private
    const s = detectorFixture(F, { till: { watch: { hot: { ...HIGH, severity: 4 } } } });
    const t0 = midnight(3) + 10 * H;
    const r = s.poll('till', t0, { queue: 20 });
    s.poll('till', t0 + H, { queue: 20 });
    assert.deepEqual(s.told('till'), [], 'D5a: nothing in the log when its rule fires');
    assert.deepEqual(r.alerts, [], 'D5a2: and no alert line, which would carry it');
    assert.equal(s.rule('till', 'hot')?.state, 'held', 'D5b: sensor status --json shows the rule as held');
    assert.ok(!/\b20\b/.test(s.rule('till', 'hot').reason), 'D5b2: its reason carries no figure');
    const held = s.state('till').held?.hot;
    assert.ok(held && held.episode?.state === 'open' && held.measure?.value === 20 && held.concerns?.[0] === 'sensor:till/queue', `D5c: state.json keeps the held line: ${JSON.stringify(held)}`);
    const gh = s.ghSays;
    s.poll('till', t0 + 2 * H, { queue: 20 }, gh('PUBLIC'));
    s.poll('till', t0 + 2.5 * H, { queue: 20 }, gh('PUBLIC'));
    assert.deepEqual([s.lines('till', 'hot').length, gh.asked()], [0, 1], 'D5d: a public repo holds it too, and two polls in an hour ask gh once');
    const now = t0 + 4 * H;
    const p = s.poll('till', now, { queue: 20 }, gh('PRIVATE'));
    const [open] = s.lines('till', 'hot');
    assert.deepEqual([open?.episode, open?.domain, p.alerts.length], [{ rule: 'till/hot', state: 'open', count: 1, opened_at: iso(now) }, 'business', 1], 'D5e: the repo private, the episode opens then, its domain business, with its alert');
    assert.deepEqual([s.rule('till', 'hot').state, s.state('till').held], ['firing', {}], 'D5f: and nothing is held any more');
  } finally { F.done(); }
});

test('D8 what a revenue sensor holds never reaches the log: not the next day, not at its close, not in an error', () => {
  const F = fleetFixture('detector-held-life');
  try {
    const watch = { hot: HIGH, gone: HIGH, 'no-orders': STALE };
    const s = detectorFixture(F, { till: { watch } });
    const t0 = midnight(12) + 10 * H;
    quietOrders(s, 'till', t0);
    s.poll('till', t0, { queue: 4343, orders: 0 });
    assert.deepEqual(Object.keys(s.state('till').held).sort(), ['gone', 'hot', 'no-orders'], 'D8: three rules held');
    s.hourly('till', 'orders', t0 + H, t0 + DAY, () => 0);
    s.poll('till', t0 + DAY, { queue: 4343, orders: 0 }, { env: { DEVTEAM_TEST_WATCH_THROW: 'gone' } });
    assert.deepEqual(s.told('till').filter((o) => o.episode), [], 'D8a: firing on the next UTC day writes nothing');
    const heldError = s.state('till').held_errors?.gone;
    assert.deepEqual([s.observations().filter((o) => o.kind === 'watch-error'), !!heldError?.line && !/a test rule that throws/.test(JSON.stringify(heldError))], [[], true], `D8b: its watch-error is held, not written, and carries no error text: ${JSON.stringify(heldError)}`);
    assert.equal(s.rule('till', 'gone').reason, 'its evaluation failed: Error', 'D8h: nor does its status');
    s.settings({ till: { watch: { hot: HIGH, 'no-orders': STALE } } });
    s.poll('till', t0 + DAY + H, { queue: 5 });
    assert.deepEqual([s.told('till').filter((o) => o.episode), s.state('till').held.gone], [[], undefined], 'D8c: its rule removed: nothing written, nothing held any more');
    assert.equal(s.state('till').held_errors?.gone, undefined, 'D8g: its held watch-error goes with its rule');
    s.poll('till', t0 + DAY + 2 * H, { queue: 5 });
    assert.deepEqual([s.told('till').filter((o) => o.episode), s.state('till').held.hot], [[], undefined], 'D8d: clear again: nothing written, nothing held any more');
    s.poll('till', t0 + 2 * DAY, {});
    s.poll('till', t0 + 9 * DAY, {});
    assert.deepEqual([s.told('till').filter((o) => o.episode), s.state('till').held], [[], {}], 'D8e: 7 days without data: nothing written, nothing held any more');
  } finally { F.done(); }
});

test('D9 a gate that refuses for a while loses no line: the update and the close are written later, a held open opens then', () => {
  const F = fleetFixture('detector-gate');
  try {
    const hot = { ...HIGH, severity: 4 };
    const s = detectorFixture(F, { till: { watch: { hot } }, late: { watch: { hot } }, err: { watch: { hot } }, away: { watch: { hot } }, gone: { watch: { hot } }, oops: { watch: { hot } }, many: { watch: { hot: { ...hot, clear_hours: 0 } } }, well: { watch: { hot } }, stuck: { watch: { hot } }, set: { watch: { hot } }, pair: { watch: { slow: { ...HIGH, metric: 'load' }, hot } } });
    const gh = s.ghSays;
    const t0 = midnight(8) + 10 * H, d1 = t0 + DAY;
    s.poll('till', t0, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.states('till', 'hot'), ['open'], 'D9: the repo private, the episode opens');
    // gh fails at the daily update, then at the close
    s.poll('till', d1, { queue: 20 }, gh(null));
    assert.deepEqual([s.states('till', 'hot'), s.rule('till', 'hot').state], [['open'], 'held'], 'D9a: the gate refuses the update: not written, the rule held');
    s.poll('till', d1 + 2 * H, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.states('till', 'hot'), ['open', 'update'], 'D9b: written once the gate allows it, the same day');
    s.poll('till', d1 + 3 * H, { queue: 5 }, gh('PRIVATE'));
    s.poll('till', d1 + 4 * H, { queue: 5 }, gh(null));
    assert.deepEqual(s.states('till', 'hot'), ['open', 'update'], 'D9c: the gate refuses the close: not written');
    s.poll('till', d1 + 5 * H, { queue: 20 }, gh(null));
    assert.deepEqual([s.states('till', 'hot'), s.rule('till', 'hot').state, s.state('till').held.hot?.episode?.state], [['open', 'update'], 'held', 'close'], 'D9l: a firing while its close is held shows held, writes nothing and keeps the close');
    s.poll('till', d1 + 6 * H, { queue: 5 }, gh('PRIVATE'));
    assert.deepEqual(s.states('till', 'hot'), ['open', 'update', 'close'], 'D9d: the close is written once the gate allows it');
    const r = s.poll('till', d1 + 3 * DAY, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual([s.states('till', 'hot').at(-1), r.alerts.length], ['open', 1], 'D9e: a later firing is a new episode, with its alert');
    // held half an hour before midnight, the gate open just after it
    const night = midnight(6);
    s.poll('late', night - 0.5 * H, { queue: 20 }, gh(null));
    s.poll('late', night + 0.1 * H, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.states('late', 'hot'), [], 'D9f: an episode with no open line writes no update on the new day');
    const l = s.poll('late', night + H, { queue: 20 }, gh('PRIVATE'));
    const [open] = s.lines('late', 'hot');
    assert.deepEqual([s.states('late', 'hot'), open?.episode.count, open?.episode.opened_at, l.alerts.length], [['open'], 1, iso(night + H), 1], 'D9g: it opens when the gate, asked an hour on, allows it');
    // three held episodes in one day, then the repo is private
    const m0 = midnight(5) + 8 * H;
    for (let i = 0; i < 9; i++) s.poll('many', m0 + i * H, { queue: i % 3 ? 5 : 20 }, gh(null));
    s.poll('many', m0 + 10 * H, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.states('many', 'hot'), ['open'], 'D9h: held opens, never written, do not use up the day\'s 3');
    // the close refused, and then its rule fails
    const e0 = midnight(4) + 8 * H;
    s.poll('err', e0, { queue: 20 }, gh('PRIVATE'));
    s.poll('err', e0 + H, { queue: 5 }, gh('PRIVATE'));
    s.poll('err', e0 + 2 * H, { queue: 5 }, gh(null));
    const bad = gh('PRIVATE');
    s.poll('err', e0 + 4 * H, { queue: 5 }, { env: { ...bad.env, DEVTEAM_TEST_WATCH_THROW: 'hot' } });
    assert.deepEqual(s.states('err', 'hot'), ['open', 'close'], 'D9i: a close that is due is written though its rule now fails');
    // a refused close held here, while the episode fired again on another machine
    s.poll('away', e0, { queue: 20 }, gh('PRIVATE'));
    const opened = cliRead(fs.readFileSync, fs, s.statePath('away'), 'utf8');
    s.poll('away', e0 + H, { queue: 5 }, gh('PRIVATE'));
    s.poll('away', e0 + 2 * H, { queue: 5 }, gh(null));
    const due = cliRead(fs.readFileSync, fs, s.statePath('away'), 'utf8');
    assert.ok(json(due).episodes.hot.closing, 'D9: the close is held');
    fs.writeFileSync(s.statePath('away'), opened);
    s.age(DAY);
    s.poll('away', e0 + DAY, { queue: 20 }, gh('PRIVATE'));
    fs.writeFileSync(s.statePath('away'), due);
    s.poll('away', e0 + DAY + H, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.states('away', 'hot'), ['open', 'update'], 'D9j: a close held from before a firing the state missed is not written');
    assert.equal(s.state('away').held.hot, undefined, 'D9q: nor kept as held');
    // the rule leaves settings while the gate refuses: written to the file, since settings() pushes
    s.poll('gone', e0, { queue: 20 }, gh('PRIVATE'));
    const sf = path.join(F.old, 'docs/devteam/project/settings.md');
    const unwatch = (name) => {
      const text = cliRead(fs.readFileSync, fs, sf, 'utf8');
      const at = text.indexOf(`"${name}":`), was = `"watch":{"hot":${JSON.stringify(hot)}}`, i = text.indexOf(was, at);
      assert.ok(at > 0 && i > at, `D9: the ${name} sensor's rule is in the settings file`);
      fs.writeFileSync(sf, text.slice(0, i) + '"watch":{}' + text.slice(i + was.length));
    };
    unwatch('gone');
    s.poll('gone', e0 + H, { queue: 20 }, gh(null));
    assert.deepEqual([s.states('gone', 'hot'), !!s.state('gone').episodes.hot?.closing], [['open'], true], 'D9k: a rule removed while the gate refuses: its close is held, not written');
    assert.equal(s.state('gone').held.hot?.episode?.state, 'close', 'D9r: and the held line stays in the state');
    s.poll('gone', e0 + 3 * H, { queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.lines('gone', 'hot').map((o) => o.episode.reason ?? o.episode.state), ['open', 'rule removed'], 'D9k: written once the gate allows it');
    // clear again, its close refused; then the rule leaves settings, or fails for 7 days: the close still says clear
    for (const n of ['well', 'stuck']) {
      s.poll(n, t0, { queue: 20 }, gh('PRIVATE'));
      s.poll(n, t0 + H, { queue: 5 }, gh('PRIVATE'));
      s.poll(n, t0 + 2 * H, { queue: 5 }, gh(null));
    }
    unwatch('well');
    s.poll('well', t0 + 3.5 * H, { queue: 5 }, gh(null));
    assert.deepEqual(s.states('well', 'hot'), ['open'], 'D9z: a held close whose rule was removed is not written while the gate refuses');
    s.poll('well', t0 + 5 * H, { queue: 5 }, gh('PRIVATE'));
    const ends = (n) => s.lines(n, 'hot').map((o) => o.episode.reason ?? o.episode.state);
    assert.deepEqual(ends('well'), ['open', 'close'], 'D9s: a recovery\'s held close is written as it was, its rule removed since');
    for (const h of [4, 7 * 24 + 4]) s.poll('stuck', t0 + h * H, { queue: 5 }, { env: { ...gh(null).env, DEVTEAM_TEST_WATCH_THROW: 'hot' } });
    s.poll('stuck', t0 + (7 * 24 + 6) * H, { queue: 5 }, gh('PRIVATE'));
    assert.deepEqual(ends('stuck'), ['open', 'close'], 'D9t: and as it was when its rule failed for 7 days since');
    // refused with the clock two days ahead, then the clock put right
    s.poll('set', t0 + 2 * DAY, { queue: 20 }, gh(null));
    const before = gh.asked();
    s.poll('set', t0, { queue: 20 }, gh(null));
    assert.equal(gh.asked(), before + 1, 'D9u: a refusal dated ahead of the clock does not keep the gate from being asked');
    s.poll('set', t0 + 0.5 * H, { queue: 20 }, gh(null));
    assert.equal(gh.asked(), before + 1, 'D9v: and the hour runs from that asking');
    // two rules of one sensor: each one's hour runs from its own refusal, and ends once the gate allows its line
    const p0 = midnight(5) + 10 * H, n0 = midnight(3);
    s.poll('pair', p0, { load: 5, queue: 20 }, gh(null));
    s.poll('pair', p0 + 0.5 * H, { load: 20, queue: 20 }, gh(null));
    const first = s.poll('pair', p0 + H, { load: 5, queue: 20 }, gh('PRIVATE'));
    assert.deepEqual([s.states('pair', 'hot'), first.alerts.length], [['open'], 1], 'D9w: a refusal of another rule\'s line does not move this one\'s hour: it opens, with its alert');
    s.poll('pair', n0 - 0.5 * H, { load: 5, queue: 20 }, gh(null));
    s.poll('pair', n0 - 0.25 * H, { load: 20, queue: 20 }, gh('PRIVATE'));
    s.poll('pair', n0 + H / 6, { load: 5, queue: 20 }, gh('PRIVATE'));
    assert.deepEqual(s.lines('pair', 'hot').map((o) => o.episode.count), [1, 2, 3], 'D9x: a refusal from before the gate allowed a line holds back no later one');
    // a revenue sensor's rule throws while the gate refuses
    const o0 = midnight(3) + 8 * H, refused = gh(null);
    s.poll('oops', o0, { queue: 5 }, { env: { ...refused.env, DEVTEAM_TEST_WATCH_THROW: 'hot' } });
    const errorsOf = () => s.observations().filter((o) => o.kind === 'watch-error' && o.source === 'oops');
    assert.deepEqual([errorsOf(), !!s.state('oops').held_errors?.hot], [[], true], 'D9m: a watch-error the gate refuses is held, not written');
    const asked = gh.asked();
    s.poll('oops', o0 + 0.5 * H, { queue: 5 }, gh('PRIVATE'));
    assert.deepEqual([errorsOf(), !!s.state('oops').held_errors?.hot, gh.asked()], [[], true, asked], 'D9p: within the hour the gate is not asked again for a held watch-error');
    s.poll('oops', o0 + 1 * H, { queue: 5 }, gh(null));
    assert.deepEqual([errorsOf(), !!s.state('oops').held_errors?.hot], [[], true], 'D9o: an hour on, the gate still refusing: held, not written');
    s.poll('oops', o0 + 2 * H, { queue: 5 }, gh('PRIVATE'));
    assert.deepEqual([errorsOf().length, s.state('oops').held_errors?.hot], [1, undefined], 'D9m: written once the gate allows it');
    assert.deepEqual([errorsOf()[0].domain, /\(Error\)/.test(errorsOf()[0].detail)], ['business', true], 'D9n: a revenue sensor\'s watch-error says business and names the error\'s type only');
  } finally { F.done(); }
});

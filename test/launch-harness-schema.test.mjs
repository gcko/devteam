// kit-2120: a worker-slots act may say which agent harness its worker was launched on, as
// harness { name, version, image, named }, and log-check refuses one that is not whole. Every case is
// a line of one log written by hand; log-check runs once over them all, and each test reads what it
// said of its own lines.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fleetFixture, json, line, write } from './lib/kit.mjs';

const FILE = 'supervisor-2026-12.jsonl';
const WHOLE = { name: 'codex', version: '0.180.0', image: 'v0.132.0', named: true };
const without = (k) => Object.fromEntries(Object.entries(WHOLE).filter(([x]) => x !== k));

const GOOD = {
  'no harness, as every act before it': undefined,
  'the box image\'s own': WHOLE,
  'another copy': { ...WHOLE, image: null },
  'not asked for by name': { ...WHOLE, named: false },
  'no known harness or version': { name: 'other', version: 'unknown', image: null, named: false },
};
const RELEASE = 'does not match ^v\\d+\\.\\d+\\.\\d+$';
const BAD = {
  'no name': [without('name'), '.name is required'],
  'no version': [without('version'), '.version is required'],
  'no image': [without('image'), '.image is required'],
  'no named': [without('named'), '.named is required'],
  'name a number': [{ ...WHOLE, name: 7 }, '.name must be string'],
  'name null': [{ ...WHOLE, name: null }, '.name must be string'],
  'name empty': [{ ...WHOLE, name: '' }, '.name must be at least 1 characters'],
  'name too long': [{ ...WHOLE, name: 'n'.repeat(65) }, '.name must be at most 64 characters'],
  'version a number': [{ ...WHOLE, version: 180 }, '.version must be string'],
  'version null': [{ ...WHOLE, version: null }, '.version must be string'],
  'version empty': [{ ...WHOLE, version: '' }, '.version must be at least 1 characters'],
  'version too long': [{ ...WHOLE, version: '1'.repeat(65) }, '.version must be at most 64 characters'],
  'image true': [{ ...WHOLE, image: true }, '.image must be string or null'],
  'image no release': [{ ...WHOLE, image: 'latest' }, `.image "latest" ${RELEASE}`],
  'image empty': [{ ...WHOLE, image: '' }, `.image "" ${RELEASE}`],
  'image too long': [{ ...WHOLE, image: `v0.132.${'0'.repeat(64)}` }, '.image must be at most 64 characters'],
  'named text': [{ ...WHOLE, named: 'true' }, '.named must be boolean'],
  'named null': [{ ...WHOLE, named: null }, '.named must be boolean'],
  'another key': [{ ...WHOLE, account: 'one' }, '.account is not a field here'],
  'null': [null, ' must be object'],
  'text': ['codex', ' must be object'],
  'a list': [['codex'], ' must be object'],
};

// act i, a second after the one before it, on line i + 1 of the log
const id = (i) => `a-20261228-1200${String(i).padStart(2, '0')}000-supervisor`;
const act = (harness, i) => line({ id: id(i), type: 'act', op: 'new', at: `2026-12-28T12:00:${String(i).padStart(2, '0')}.000Z`, by: 'supervisor', class: 'worker-slots', what: 'made worker demo-01-a in demo:demo-01-a', refs: ['demo-01-a'], reversible: true, harness });
const cases = [...Object.values(GOOD), ...Object.values(BAD).map(([h]) => h)];

let F, good, all, read;
before(() => {
  F = fleetFixture('launch-harness', { home: true });
  const live = path.join(F.old, 'docs/devteam/run/log', FILE);
  write(live, Object.values(GOOD).map(act).join(''));
  good = F.run(F.old, ['log-check']);
  read = json(F.ok(F.old, ['log', '--type', 'act', '--json']));
  write(live, cases.map(act).join(''));
  all = F.run(F.old, ['log-check']);
});
after(() => F?.done());

// what log-check said of the line of case i
const said = (i) => `${all.out}\n${all.err}`.split('\n').map((l) => l.split(`${FILE}:${i + 1}: `)[1]).filter((x) => x !== undefined);

test('log-check passes a log of whole harnesses and an act with none, and knows the field', () => {
  assert.equal(good.status, 0, good.err || good.out);
  assert.doesNotMatch(good.out, /a newer kit's line/);
});
Object.entries(GOOD).forEach(([name, h], i) => test(`accepted and read back as written: ${name}`, () => {
  assert.deepEqual(said(i), []);
  assert.deepEqual(read.find((a) => a.id === id(i))?.harness, h);
  assert.ok(read.some((a) => a.id === id(i)), 'the act is read');
}));

test('log-check fails a log with a harness that is not whole', () => assert.equal(all.status, 1));
Object.entries(BAD).forEach(([name, [, why]], i) => test(`refused, saying why: ${name}`, () => {
  assert.deepEqual(said(Object.keys(GOOD).length + i), [`act.harness${why}`]);
}));

// errors@1 (test/contracts/errors.md): the document, the code (the errors-contract region of lib/failures.mjs) and the
// fixtures (test/fixtures/errors/) say the same.
//   S1 to S6  the shape: a word of the owner's put in any field, or beside it, is not in the line
//   M1 to M6  messages: templates, the kit's own names, and what is withheld
//   P1 to P5  fingerprints: what a rebuild changes, and what it must not; and the events the sensor will make
//   L1 to L3  levels, routes and views against the document and the code they describe
//   F1 to F4  the files: written at once, moved past 5 MB, read past a bad line
//   N1 to N6  the measure
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as E from '../docs/devteam/scripts/lib/failures.mjs';
import { eventInvalid } from '../docs/devteam/scripts/lib/probes.mjs';
import { BROWSER_TESTS, KINDS, kept, lacks, made, reached, runsTypeScript, testNames, told } from './errors-measure.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const fixture = (f) => JSON.parse(read('test', 'fixtures', 'errors', f));
const DOC = read('test', 'contracts', 'errors.md');
const section = (n) => { const s = DOC.split(/^## /m).find((x) => x.startsWith(`${n}. `)); assert.ok(s, `§${n} is there`); return s; };
// the rows of a table, by its first header cell: the cells of each
const rows = (s, head) => { const l = s.split('\n'); const i = l.findIndex((x) => x.startsWith(`| ${head} |`)); assert.ok(i >= 0, `a table headed ${head}`); const o = []; for (let j = i + 2; l[j]?.startsWith('|'); j++) o.push(l[j].slice(1, -1).split('|').map((c) => c.trim())); return o; };
const bare = (c) => c.replace(/^`|`$/g, '');
const ticks = (c) => [...c.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const R = fixture('reports.json');
const known = { names: new Set(R.known.names), files: new Set(R.known.files) };
const NOW = Date.parse(R.at);
const ctx = (more = {}) => ({ app: 'dashboard', kit: R.kit, now: NOW, known, ...more });
const scratch = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'errors-contract-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// ---- the shape ----
// what must never be in a line: the owner's words, a path, a query and a token, each marked
const BAD = {
  words: 'the divorce papers zqwords', path: '/home/zqpath/plans/taxes.pdf', query: '/api/peek?id=zqquery&kind=file', token: 'ghp_zqtoken0123456789abcdefABCDEF', name: 'zqname', file: 'zqdir/zqfile.ts',
};
const MARK = /zq|divorce|taxes|ghp_/i;
const good = {
  'page-error': { kind: 'page-error', view: 'board', class: 'TypeError', message: "Cannot read properties of undefined (reading 'title')", frames: [{ file: R.known.files[0], line: 4, fn: 'paintRow' }], count: 2, age: 5 },
  'unhandled-rejection': { kind: 'unhandled-rejection', view: 'board', class: 'TypeError', message: 'title is not a function', frames: [{ file: R.known.files[0], line: 4, fn: 'paintRow' }], count: 2, age: 5 },
  'failed-read': { kind: 'failed-read', view: 'board', route: '/api/data', status: 500, count: 2, age: 5 },
  gateway: { kind: 'gateway', view: 'board', route: '/api/data', status: 502, why: 'instance-down', for_s: 7, count: 2, age: 5 },
};
const hides = (bad) => [bad, [bad], { [bad]: bad }, { toString: () => bad }];
// a name that is on a list, in something that only reads like it
const wraps = (name) => [[name], [[name]], { toString: () => name, note: 'divorce' }];
const clean = (line, what) => { assert.ok(line, `${what}: there is a line`); assert.doesNotMatch(JSON.stringify(line), MARK, what); };

test('S1 a page\'s report with bad text in each field in turn leaves none of it in the line', () => {
  let n = 0;
  for (const [kind, g] of Object.entries(good)) {
    for (const field of ['view', 'class', 'message', 'frames', 'route', 'status', 'why', 'for_s', 'count', 'age', 'old_tab', 'withheld', 'seen_at', 'at', 'app', 'kit', 'image', 'v', 'by', 'url', '__proto__']) {
      for (const [what, bad] of Object.entries(BAD)) for (const v of hides(bad)) {
        const body = { ...g };
        Object.defineProperty(body, field, { value: v, enumerable: true, configurable: true });
        const line = E.errorReport(body, ctx({ mapFrames: (f) => f }));
        clean(line, `${kind}.${field} given ${what}`);
        n++;
      }
    }
    for (const [what, bad] of Object.entries(BAD)) for (const f of ['file', 'line', 'fn', 'col', 'note']) clean(E.errorReport({ ...g, frames: [{ file: R.known.files[0], line: 4, fn: 'paintRow', [f]: bad }] }, ctx({ mapFrames: (x) => x })), `${kind} frame.${f} given ${what}`);
  }
  for (const [kind, g] of Object.entries(good)) for (const field of ['view', 'class', 'message', 'route', 'why', 'kind']) if (field in g) for (const v of wraps(g[field])) {
    const line = E.errorReport({ ...g, [field]: v }, ctx({ mapFrames: (f) => f }));
    if (field === 'kind') assert.equal(line, null, `${kind} in a list`);
    else assert.ok(line[field] === undefined || (typeof line[field] === 'string' && line[field] !== g[field]), `${kind}.${field}: a listed name in a list is not that name`);
  }
  assert.ok(n > 1500, `${n} cases`);
});

test('S2 a line a server writes itself holds its fields to the same rules', () => {
  for (const [kind, fields] of Object.entries(E.ERROR_FIELDS)) for (const field of [...fields, 'kit', 'at', 'path', 'message_raw']) for (const [what, bad] of Object.entries(BAD)) for (const v of hides(bad)) {
    clean(E.errorLine({ kind, app: 'hub', kit: 'v1.2.3', at: R.at, [field]: v }, { known }), `${kind}.${field} given ${what}`);
  }
  for (const v of hides(BAD.words)) { assert.equal(E.errorLine({ kind: v, app: 'hub' }), null, 'an unknown kind has no line'); assert.equal(E.errorLine({ kind: 'stop', app: v }), null, 'an unknown app has no line'); }
  for (const v of wraps('hub')) for (const kind of ['stop', 'gateway']) assert.equal(E.errorLine({ kind, app: v }), null, `${kind}: an app in a list is none`);
  for (const v of wraps('stop')) assert.equal(E.errorLine({ kind: v, app: 'hub' }), null, 'a kind in a list is none');
  for (const x of [null, undefined, 'x', 3, [], () => {}]) { assert.equal(E.errorLine(x), null); assert.equal(E.errorReport(x, ctx()), null); }
});

test('S3 a line has its kind\'s fields, in the document\'s order, and no other', () => {
  const s = section(2);
  const order = rows(s, 'Field').map((r) => bare(r[0]));
  const kinds = new Map(rows(s, 'Kind').map((r) => [bare(r[0]), ticks(r[1])]));
  assert.deepEqual(Object.fromEntries(kinds), E.ERROR_FIELDS);
  assert.deepEqual(ticks(rows(s, 'Field').find((r) => r[0] === '`kind`')[1]), Object.keys(E.ERROR_FIELDS));
  for (const { line } of [...fixture('lines.json'), ...fixture('deploys.json').lines.map((l) => ({ line: l }))]) {
    const ks = Object.keys(line);
    assert.deepEqual(ks, order.filter((k) => ks.includes(k)), `${line.kind}: in order`);
    for (const k of ks) assert.ok(['v', 'at', 'kind', 'app', 'kit', ...kinds.get(line.kind)].includes(k), `${line.kind} has no ${k}`);
  }
});

test('S4 the values at and past the end of each range', () => {
  const of = (o, kind = 'failed-read', c = {}) => E.errorReport({ ...good[kind], ...o }, ctx(c));
  for (const [v, want] of [[1, 1], [10000, 10000], [10001, 1], [0, 1], [-1, 1], [1.5, 1], ['7', 1], [NaN, 1]]) assert.equal(of({ count: v }).count, want, `count ${v}`);
  for (const [v, want] of [[100, 100], [599, 599], [600, 'other'], [99, 'other'], ['500', 'other']]) assert.equal(of({ status: v }).status, want, `status ${v}`);
  for (const [v, want] of [[0, 0], [86400, 86400], [86401, undefined], [1.5, undefined], ['120', undefined]]) assert.equal(of({ for_s: v }, 'gateway').for_s, want, `for_s ${v}`);
  for (const [v, want] of [[0, 0], [7 * 86400000, 7 * 86400000], [7 * 86400000 + 1, 0], [-5, 0]]) assert.equal(Date.parse(of({ age: v }).seen_at), NOW - want, `age ${v}`);
  const many = of({ frames: Array(50).fill({ file: R.known.files[0] }) }, 'page-error', { mapFrames: (f) => f }).frames;
  assert.equal(many.length, 20);
  for (const [v, want] of [['v0.131.0', 'v0.131.0'], ['v0.131.0+local', 'v0.131.0+local'], ['unreleased', 'unreleased'], ['v1.2.3-rc.1', 'v1.2.3-rc.1'], ['v1.2.3-beta.2', 'v1.2.3-beta.2'], ['v1.2.3-zqname.1', 'other'], [undefined, 'other']]) assert.equal(E.errorLine({ kind: 'stop', app: 'hub', kit: v }).kit, want, `kit ${v}`);
  assert.equal(E.errorLine({ kind: 'start', app: 'dashboard', image: 'v1.2.3' }).image, undefined, 'only a hub has an image');
});

test('S5 the fixture reports become the fixture lines, and what is on purpose has none', () => {
  for (const r of R.reports) {
    const line = E.errorReport(r.report, ctx({ app: r.app, oldTab: r.old_tab === true, mapFrames: r.frames ? () => r.frames : null, confirmed: () => r.confirmed === true }));
    assert.deepEqual(line, r.line, r.name);
  }
  for (const kind of ['server-error', 'start', 'stop', 'failed-send']) assert.equal(E.errorReport({ ...good['failed-read'], kind }, ctx()), null, `a page can't report ${kind}`);
  assert.equal(E.errorReport({ kind: 'failed-read', route: '/api/zqname', why: 'not-json' }, ctx()), null, 'not JSON from a route that is not on the list');
  assert.equal(E.errorReport({ kind: 'failed-read', route: '/api/data' }, ctx()), null, 'a failed read with neither a status nor a why');
  for (const [app, list] of Object.entries(E.ERROR_ROUTES)) for (const [route, json, purpose] of list) {
    for (const status of [400, 404, 409, 413, 500, 503]) assert.equal(E.errorReport({ kind: 'failed-read', route, status }, ctx({ app })) === null, purpose.includes(status), `${app} ${route} ${status}`);
    assert.equal(E.errorReport({ kind: 'failed-read', route, why: 'not-json' }, ctx({ app })) !== null, json, `${app} ${route} not JSON`);
  }
});

test('S6 a mapper or a check that throws costs its own part, never the line', () => {
  const boom = () => { throw new Error('boom'); };
  assert.equal(E.errorReport(good['page-error'], ctx({ mapFrames: boom })).frames, undefined);
  assert.equal(E.errorReport({ kind: 'failed-read', route: '/api/data', why: 'timeout' }, ctx({ confirmed: boom })).why, 'net');
  assert.equal(E.errorReport({ kind: 'failed-read', route: '/api/data', why: 'timeout' }, ctx()).why, 'net', 'no one to confirm it');
  let given;
  E.errorReport({ ...good['page-error'], frames: Array(50).fill({ file: 'a.js' }) }, ctx({ mapFrames: (f) => { given = f.length; return []; } }));
  assert.equal(given, 20, 'a mapper is given the first 20');
  assert.equal(E.errorReport(good['page-error'], ctx({ oldTab: 'yes' })).old_tab, undefined, 'only true is an old tab');
  const asked = [];
  E.errorReport({ kind: 'failed-read', route: '/api/data', why: 'timeout', age: 5000 }, ctx({ confirmed: (...a) => { asked.push(a); return 'yes'; } }));
  assert.deepEqual(asked, [['/api/data', NOW - 5000]], 'it is asked by the route and the time it happened');
  assert.equal(E.errorReport({ kind: 'failed-read', route: '/api/data', why: 'timeout' }, ctx({ confirmed: () => Promise.resolve(true) })).why, 'net', 'only true confirms');
});

// ---- messages ----
test('M1 every template keeps its text, cuts what it doesn\'t know, and is found again in its own line', () => {
  for (const [id, text] of E.ERROR_TEMPLATES) {
    const fill = (name) => text.replaceAll('{}', name).replaceAll('{n}', '418').replaceAll('{*}', 'zqword secret');
    for (const name of ['title', 'zqname']) {
      const m = E.errorMessage(fill(name), known);
      assert.ok(m, text);
      assert.equal(m.id, id.replace('{n}', '418'), text);
      assert.doesNotMatch(m.text, MARK, text);
      assert.deepEqual(E.errorMessage(m.text, E.ERROR_ANY), m, `${text}, read back`);
    }
  }
});

test('M2 a message that fits no template is withheld, and one that nearly fits too', () => {
  for (const said of ['No room at 12 Acacia Avenue', "Cannot read properties of undefined (reading 'title') for Ada Lovelace", 'x', ' ', 'Minified React error #zqname; visit', 'Invalid URL: https://a.b/?token=zq', `JSON.parse: ${'x'.repeat(2000)}`]) {
    const line = E.errorReport({ ...good['page-error'], message: said }, ctx());
    assert.deepEqual([line.message, line.withheld], [undefined, true], said.slice(0, 60));
  }
  const none = E.errorReport({ ...good['page-error'], message: undefined }, ctx());
  assert.deepEqual([none.message, none.withheld], [undefined, undefined], 'no message, nothing withheld');
});

test('M3 a name is kept only when it is one in the kit\'s own code', () => {
  const said = (name, k = known) => E.errorMessage(`${name} is not a function`, k).text;
  assert.equal(said('title.map'), 'title.map is not a function');
  assert.equal(said('(intermediate value).map'), 'this.map is not a function');
  assert.equal(said('threads[0].map(...).title'), 'threads.map.title is not a function');
  for (const n of ['title.divorce', 'divorce', 'Ada', 'title map', 'title.', 'a', 'title.map.title.map.title.map']) assert.equal(said(n), '… is not a function', n);
  assert.equal(said('title', { names: new Set(), files: new Set() }), '… is not a function', 'no name known, none kept');
});

test('M4 the kit\'s names are its code\'s: never a comment\'s or a string\'s; its files are its scripts', async () => {
  const names = E.errorCodeNames("const paintRow = (r) => r.title; // call r.zqcomment\n/* r.zqblock */ say('r.zqstring', \"r.zqdouble\", `r.zqtemplate`);\nfunction readAll({ first, second: x }) { return x?.third; }\n");
  for (const n of ['paintRow', 'title', 'readAll', 'third']) assert.ok(names.has(n), `${n} is a name`);
  assert.deepEqual([...names].filter((n) => /^zq/.test(n)), []);
  const k = await E.errorKnownRead(path.join(root, 'docs', 'devteam'));
  for (const n of ['readActionFailures', 'errorLine', 'pathname']) assert.ok(k.names.has(n), `${n} is one of the kit's`);
  // both are in comments of lib/failures.mjs ("John.Divorce", "hunter2x")
  for (const n of ['Divorce', 'John', 'hunter2x']) assert.ok(!k.names.has(n), `${n} is in a comment alone`);
  assert.ok(k.files.has('docs/devteam/scripts/lib/failures.mjs') && k.files.has('docs/devteam/scripts/cli.mjs'));
  assert.deepEqual([...(await E.errorKnownRead(path.join(root, 'no-such-kit'))).names], [], 'a kit that can\'t be read knows no name');
});

test('M5 what a server keeps: the names and files errorKnownLoad reads, from the scripts and the built pages, in the background', (t) => {
  const kitDir = scratch(t);
  for (const [f, text] of [['scripts/lib/serve.mjs', 'export function serveZed(q) { return q.zedPart; }\n'], ['apps/hub/_next/static/a.js', 'x.builtZed();\n'], ['apps/hub/notes.txt', 'x.textZed();\n'], ['apps/dashboard/vendor/lib.js', 'x.vendorZed();\n']]) { fs.mkdirSync(path.dirname(path.join(kitDir, f)), { recursive: true }); fs.writeFileSync(path.join(kitDir, f), text); }
  const code = `const E = await import(${JSON.stringify(pathToFileURL(path.join(root, 'docs/devteam/scripts/lib/failures.mjs')).href)});
    const line = (message, file) => { const l = E.errorLine({ kind: 'server-error', app: 'hub', message, frames: [{ file, line: 3, fn: 'Object.serveZed [as zq]' }] }); return [l.message, l.frames[0]]; };
    const of = (n) => line(n + ' is not a function', 'docs/devteam/scripts/lib/serve.mjs');
    const before = of('zedPart');
    const [a, b] = [E.errorKnownLoad(${JSON.stringify(kitDir)}), E.errorKnownLoad()];
    await a;
    E.errorKnownAdd({ names: ['addedZed', 'not a name'], files: ['apps/hub/src/added.ts', '../up/../x y.ts'] });
    console.log(JSON.stringify([before, a === b, of('zedPart'), of('builtZed')[0], of('textZed')[0], of('vendorZed')[0], line('addedZed is not a function', 'apps/hub/src/added.ts'), E.errorKnown.names.has('not a name'), E.errorKnown.files.size]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', input: '', timeout: 60000, env: { ...process.env, HOME: kitDir, NODE_TEST_CONTEXT: undefined } });
  assert.equal(r.status, 0, r.stderr);
  const frame = { file: 'docs/devteam/scripts/lib/serve.mjs', line: 3, fn: 'serveZed' };
  assert.deepEqual(JSON.parse(r.stdout), [['… is not a function', { file: 'other' }], true, ['zedPart is not a function', frame], 'builtZed is not a function', '… is not a function', '… is not a function', ['addedZed is not a function', { ...frame, file: 'apps/hub/src/added.ts' }], false, 2]);
});

test('M6 no message a sender makes up holds the server: each is refused or matched in well under a second', () => {
  const said = [`a is not a function. (In '${"a is not a function. (In '".repeat(6)}${"', '".repeat(250)}'${"' is ".repeat(200)}x`];
  // the fixed parts of each template, each many times over, and an end that doesn't fit
  for (const [, text] of E.ERROR_TEMPLATES) { const parts = text.split(/\{(?:\*|n)?\}/); if (parts.length > 2) said.push(`${parts.map((p) => (p || 'x').repeat(Math.floor(1900 / parts.length / (p.length || 1)))).join('x')}\n`, `${parts[0]}${parts.slice(1).join('x').repeat(Math.floor(1800 / text.length))}\n`); }
  // a text with several free parts before a fixed end can be tried in every split
  for (const [, text] of E.ERROR_TEMPLATES) assert.ok(text.split('{*}').length < 3 || text.endsWith('{*}'), `${text} ends in a free part`);
  for (const message of said) {
    const t = performance.now();
    E.errorReport({ ...good['page-error'], message: message.slice(0, E.ERROR_MESSAGE_MAX) }, ctx());
    const ms = performance.now() - t;
    assert.ok(ms < 300, `${Math.round(ms)} ms for ${message.slice(0, 60)}`);
  }
});

// ---- fingerprints ----
test('P1 a rebuild that moves lines and renames built files changes no crash\'s fingerprint', () => {
  const at = (line, built, fn = 'paintRow', file = R.known.files[0]) => E.errorFingerprint(E.errorReport({ ...good['page-error'], frames: [{ file: built, line: 1, col: line * 9 }] }, ctx({ mapFrames: () => [{ file: 'node_modules/react/index.js', line }, { file, line, fn }] })));
  assert.equal(at(4, '/_next/static/chunks/aaaa.js'), at(977, '/_next/static/chunks/bbbb.js'));
  assert.notEqual(at(4, 'a.js'), at(4, 'a.js', 'readThreads'), 'another name');
  assert.notEqual(at(4, 'a.js'), at(4, 'a.js', 'paintRow', R.known.files[1]), 'another file');
  const line = (o, c) => E.errorFingerprint(E.errorReport({ ...good['page-error'], ...o }, ctx({ mapFrames: () => [], ...c })));
  assert.equal(line({ frames: [{ file: '/_next/static/chunks/aaaa.js', line: 1 }] }), line({ frames: [{ file: '/_next/static/chunks/bbbb.js', line: 7 }] }), 'no frame maps');
  assert.equal(line({ message: "Cannot read properties of undefined (reading 'title')" }), line({ message: "undefined is not an object (evaluating 'threads.title')" }), 'one mistake, two browsers');
  assert.equal(line({}), line({}, { kit: 'v9.9.9' }), 'the version is not in it');
  for (const o of [{ class: 'RangeError' }, { message: 'title is not a function' }, { message: 'withheld words' }, { message: undefined }, { view: 'goals' }]) assert.notEqual(line({}), line(o), JSON.stringify(o));
  assert.notEqual(line({}), line({}, { app: 'hub' }), 'another app');
});

test('P2 a failed read\'s and a gateway error\'s are made of the document\'s parts and nothing else', () => {
  const of = (kind, o = {}, app = 'dashboard', confirmed = true) => E.errorFingerprint(E.errorReport({ ...good[kind], ...o }, ctx({ app, confirmed: () => confirmed })));
  for (const o of [{ view: 'goals' }, { count: 9 }, { age: 999 }]) { assert.equal(of('failed-read'), of('failed-read', o)); assert.equal(of('gateway'), of('gateway', o)); }
  for (const o of [{ route: '/api/threads' }, { status: 502 }, { why: 'net' }, { why: 'timeout' }, { why: 'not-json' }]) assert.notEqual(of('failed-read'), of('failed-read', o), JSON.stringify(o));
  assert.notEqual(of('failed-read', { route: '/' }), of('failed-read', { route: '/' }, 'hub'));
  for (const o of [{ route: '/api/threads' }, { status: 503 }, { for_s: 500 }]) assert.equal(of('gateway'), of('gateway', o), JSON.stringify(o));
  assert.equal(of('gateway'), of('gateway', {}, 'hub'), 'whichever page met it');
  assert.notEqual(of('gateway'), of('gateway', { why: 'hub-down' }));
  for (const kind of ['start', 'stop']) assert.equal(E.errorFingerprint(E.errorLine({ kind, app: 'hub' })), null);
});

test('P3 a refused field\'s differs between two versions of the kit, and no other failed send\'s does', () => {
  const send = { action: 'answer', status: 400, error: 'missing or invalid fields', at: R.at };
  const fp = (o, app = 'dashboard', kit = 'v0.131.0') => E.failedSendFingerprint({ ...send, ...o }, app, kit);
  assert.notEqual(fp({ field: 'choice' }), fp({ field: 'choice' }, 'dashboard', 'v0.132.0'));
  assert.equal(fp({}), fp({}, 'dashboard', 'v0.132.0'));
  assert.equal(fp({}), fp({ error: 'another refusal', at: '2027-01-01T00:00:00.000Z', id: 'q-1' }));
  for (const o of [{ action: 'secret' }, { status: 500 }, { field: 'choice' }]) assert.notEqual(fp({}), fp(o), JSON.stringify(o));
  assert.notEqual(fp({ field: 'choice' }), fp({ field: 'notes' }));
  assert.notEqual(fp({}), fp({}, 'hub'));
});

test('P4 the fixtures\' levels and fingerprints hold, and the sensor engine takes every fingerprint', () => {
  for (const f of fixture('lines.json')) assert.deepEqual([E.errorLevel(f.line), E.errorFingerprint(f.line)], [f.level, f.fingerprint], JSON.stringify(f.line));
  for (const f of fixture('failed-sends.json')) assert.deepEqual([E.failedSendLevel(f.line), E.failedSendFingerprint(f.line, f.app, f.kit)], [f.level, f.fingerprint], f.name);
  const kinds = new Set(fixture('lines.json').map((f) => f.line.kind));
  assert.deepEqual([...kinds].sort(), Object.keys(E.ERROR_FIELDS).sort(), 'a fixture line of every kind');
  for (const f of [...fixture('lines.json'), ...fixture('failed-sends.json')]) {
    if (!f.fingerprint) continue;
    assert.match(f.fingerprint, /^(crash|read|gateway|send):[0-9a-f]{16}$/);
    assert.equal(eventInvalid({ kind: 'exception', fingerprint: f.fingerprint, class: f.line.class ?? 'Error', level: f.level, count: f.line.count, at: f.line.at, frames: f.line.frames, message: f.line.message }), null, f.fingerprint);
  }
});

test('P5 the deploy fixtures are what §9 makes of their start lines, and the sensor engine takes each', () => {
  const { tags, lines, events } = fixture('deploys.json');
  const last = {};
  const made = [];
  for (const l of lines) for (const [app, v] of [[l.app, l.kit], ['gateway', l.image]]) {
    if (!v || last[app] === v) continue;
    last[app] = v;
    if (Object.hasOwn(tags, v)) made.push({ kind: 'deploy', release: `${app}@${v}`, commit: tags[v], at: l.at });
  }
  assert.deepEqual(events, made);
  for (const e of events) assert.equal(eventInvalid(e), null, e.release);
  assert.ok(lines.some((l) => !Object.hasOwn(tags, l.kit)), 'one has a version with no tag');
});

// ---- levels, routes, views ----
// One case or more for each row of the document's level table (§7), by the row's own words. A report gives a line;
// null is no line.
const report = (o, c) => { const l = E.errorReport(o, ctx({ confirmed: () => true, ...c })); return l && E.errorLevel(l); };
const readLevel = (o, c) => report({ kind: 'failed-read', view: 'board', route: '/api/peek', ...o }, c);
const gateLevel = (o, c) => report({ kind: 'gateway', view: 'board', route: '/api/data', status: 502, ...o }, c);
const sendLevel = (o) => E.failedSendLevel({ action: 'answer', source: 'server', status: 400, error: 'already answered', ...o });
// a server's line for a command that ended with this on stderr, made by the kit's own writer as the routes call it
const ranLevel = (stderr, said = '', action = 'answer', body = null) => E.failedSendLevel(JSON.parse(E.actionFailureLine({ action, status: 400, stderr, error: stderr.split('\n').filter((l) => l && !l.startsWith('devteam: warning:')).join(' ').replace(/^devteam: /, '') || said }, body && JSON.stringify(body))));
const LEVELS = {
  'Page error, unhandled rejection or server exception': () => [[report(good['page-error']), 'error'], [report(good['unhandled-rejection']), 'error'], [E.errorLevel(E.errorLine({ kind: 'server-error', app: 'hub' })), 'error']],
  'Failed read: a 5xx': () => [500, 503, 599].map((status) => [readLevel({ status }), 'error']),
  'Failed read: a confirmed timeout': () => [[readLevel({ why: 'timeout' }), 'error']],
  'Failed read: not JSON': () => [[readLevel({ why: 'not-json' }), 'error']],
  'Failed read: a 400': () => [[readLevel({ status: 400 }), 'error']],
  'Failed read: a 404 or another 4xx': () => [404, 409, 429, 499, 'x'].map((status) => [readLevel({ status }), 'warning']),
  'Failed read: a 401 or a 403': () => [401, 403].map((status) => [readLevel({ status }), null]),
  "Failed read: no connection, or a timeout the server can't confirm": () => [[readLevel({ why: 'net' }), 'warning'], [readLevel({ why: 'timeout' }, { confirmed: () => false }), 'warning'], [readLevel({ why: 'x' }), 'warning']],
  "A later script that didn't load": () => [[readLevel({ route: '/_next/*', why: 'net' }), 'warning'], [readLevel({ route: '/_next/*', status: 404 }), 'warning']],
  "Gateway: its state can't be read, or its pages are missing": () => ['state-unreadable', 'pages-missing'].map((why) => [gateLevel({ why }), 'error']),
  'Gateway: nothing answers on an instance': () => [[undefined, 'warning'], [119, 'warning'], [120, 'error'], [5000, 'error']].map(([for_s, l]) => [gateLevel({ why: 'instance-down', for_s }), l]),
  'Gateway: a preview is down': () => [[gateLevel({ why: 'preview-down', for_s: 5000 }), 'warning']],
  'Failed send: a 5xx, or a command that failed': () => [[sendLevel({ status: 500 }), 'error'], ...['x\nTypeError: boom\n    at main\n\nNode.js v24.24.0\n', '<--- Last few GCs --->\n\nFATAL ERROR: Reached heap limit\n----- Native stack trace -----\n', `FATAL ERROR: Reached heap limit\n${Array.from({ length: 60 }, (_, i) => ` ${i}: 0x${(7e6 + i * 4096).toString(16)} v8::internal::Heap::Collect(v8::internal::Isolate*) [/usr/bin/node]`).join('\n')}\n`, 'devteam: answer q-1 took over 12 s and was stopped', 'devteam: answer q-1 could not start (E2BIG); nothing was saved', 'devteam: spawn /usr/bin/node EAGAIN', ''].map((stderr) => [ranLevel(stderr), 'error']), [ranLevel('', 'failed'), 'error'], [ranLevel('devteam: fleet drain could not start (ENOMEM); nothing was saved', '', 'fleet', { op: 'drain' }), 'error'], [ranLevel('devteam: thread say took over 120 s and was stopped', '', 'thread-say', { text: 'the worker was stopped' }), 'error'],
    // a crash of the command that marks a goal met, a preview's command that never started, and a word cut before the kit's
    [ranLevel('TypeError: boom\n    at x\n\nNode.js v24.24.0\n', '', 'goal-met', { id: 'g-20261227-092917847-supervisor' }), 'error'], [ranLevel('devteam: preview start could not start (EAGAIN); nothing was saved', '', 'preview-start'), 'error'], [ranLevel('devteam: thread say could not start (E2BIG); nothing was saved', '', 'thread-say', { text: 'thread' }), 'error'],
    // a crash of the kit's own with a word cut out of it
    [ranLevel('TypeError: widgetry is not a function\n    at x\n\nNode.js v24.24.0\n', '', 'answer', { text: 'widgetry' }), 'error']],
  'Failed send: a field the page got wrong': () => [[sendLevel({ field: 'choice' }), 'error'], [sendLevel({ field: 'other' }), 'error']],
  'Failed send: any other 4xx, or no answer': () => [[sendLevel({}), 'warning'], [sendLevel({ status: 403 }), 'warning'], [ranLevel('(node:1) ExperimentalWarning: x\n(Use `node --trace-warnings ...` to show where the warning was created)\ndevteam: already answered\ndevteam: warning: w\ndevteam: nothing was saved\n'), 'warning'], [ranLevel('devteam: this needs Node.js v18.20.4 or later'), 'warning'], [sendLevel({ status: 400, source: 'page', error: '' }), 'warning'], [sendLevel({ status: null, source: 'page' }), 'warning'],
    // a refusal that quotes a project's own server, or a goal's check, that crashed
    ...["TypeError: boom\n    at x\n\nNode.js v24.24.0", 'FATAL ERROR: Reached heap limit'].flatMap((quoted) => [[ranLevel(`devteam: preview shop: the command exited before port 4400 answered; the record is kept\n${quoted}\n`, '', 'preview-start'), 'warning'], [ranLevel(`devteam: g-20261227-092917847-supervisor's check failed (exit 1): ${quoted}`), 'warning']]),
    // the same words elsewhere in a refusal, and an empty one that isn't a command's
    [ranLevel('devteam: q-1 took over 12 s and was stopped by the owner'), 'warning'], [ranLevel('devteam: a line 7: 0x7a1200 [/usr/bin/node] is no address'), 'warning'], [ranLevel("devteam: the responder's window could not start tmux"), 'warning'], [sendLevel({ status: 403, error: '' }), 'warning'], [sendLevel({ error: null }), 'warning'],
    // a goal's check that crashed, its sentence cut by the owner's own note
    [ranLevel("devteam: g-20261227-092917847-supervisor's check failed (exit 1): Error: no file\n\nNode.js v24.24.0", '', 'answer', { text: "Yes, the check failed last time, now it's fine" }), 'warning'], [ranLevel("devteam: g-20261227-092917847-supervisor's check failed (exit 1): Error: no file\n\nNode.js v24.24.0", '', 'answer', { text: "Yes, the supervisor's check says so" }), 'warning'],
    [ranLevel("devteam: g-20261227-092917847-supervisor's check failed (spawnSync sh ETIMEDOUT): Node.js v24.24.0"), 'warning']],
  'An old tab: a 5xx, a confirmed timeout or a gateway error': () => [[readLevel({ status: 500 }, { oldTab: true }), 'error'], [readLevel({ why: 'timeout' }, { oldTab: true }), 'error'], [gateLevel({ why: 'pages-missing' }, { oldTab: true }), 'error'], [gateLevel({ why: 'preview-down' }, { oldTab: true }), 'warning']],
  'An old tab: anything else': () => [[report(good['page-error'], { oldTab: true }), 'warning'], [readLevel({ status: 400 }, { oldTab: true }), 'warning'], [readLevel({ why: 'not-json' }, { oldTab: true }), 'warning']],
};
test('L1 every row of the level table has its cases, and every gateway code its level', () => {
  const table = rows(section(7), 'Error').map((r) => r[0]);
  assert.deepEqual(Object.keys(LEVELS), table, 'a case for each row, and no other');
  for (const [row, cases] of Object.entries(LEVELS)) cases().forEach(([got, want], i) => assert.equal(got, want, `${row}, case ${i + 1}`));
  const codes = rows(section(6), 'Code');
  assert.deepEqual(codes.map((r) => bare(r[0])), Object.keys(E.ERROR_GATEWAY));
  for (const [code, , said] of codes) {
    const why = bare(code);
    const [soon, late] = [1, 120].map((for_s) => gateLevel({ why, for_s }));
    assert.deepEqual([soon, late], said === 'error' ? ['error', 'error'] : said === 'warning' ? ['warning', 'warning'] : ['warning', 'error'], why);
  }
  assert.equal(gateLevel({ why: 'zqname' }), 'warning', 'a code that is not on the list');
});

test('L2 the route list is the document\'s; a path has its route\'s name, and every read the pages make is on it', () => {
  const said = rows(section(4), 'App').map(([app, route, json, on]) => [app, bare(route), json === 'yes', on === 'none' ? [] : on.split(', ').map(Number)]);
  assert.deepEqual(said, Object.entries(E.ERROR_ROUTES).flatMap(([app, l]) => l.map((r) => [app, ...r])));
  for (const [app, p, want] of [
    ['dashboard', '/upload/2026-01-01-ab/taxes.pdf', '/upload/*'], ['dashboard', '/api/peek?id=zq', '/api/peek'], ['dashboard', '/api/term/session:t-1/screen', '/api/term/*/screen'], ['dashboard', '/api/answer', '/api/*'], ['dashboard', '/api/term/a/b/screen', '/api/*'], ['dashboard', '/', '/'],
    ['dashboard', '/divorce', 'other'], ['dashboard', '/apixpeek', 'other'], ['dashboard', '/upload/', 'other'], ['hub', '/instances.json', '/instances.json'], ['hub', '/instancesxjson', 'other'], ['hub', '/api/data', 'other'], ['elsewhere', '/', 'other'], ['hub', undefined, 'other'],
  ]) assert.equal(E.errorRouteOf(app, p), want, `${app} ${p}`);
  // each fetch in the pages' sources whose address is written there: '/path' or `/path/${…}`
  let n = 0;
  for (const app of ['dashboard', 'hub']) for (const f of fs.readdirSync(path.join(root, 'apps', app, 'src'), { recursive: true }).map(String).filter((x) => /\.tsx?$/.test(x) && !/[\\/]browser[\\/]/.test(x))) {
    for (const m of read('apps', app, 'src', f).matchAll(/\bfetch\(\s*(['"`])(\/(?:(?!\1).)*)\1/g)) {
      if (m[2].startsWith('/${')) continue; // the whole address is the caller's
      const p = m[2].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, 'x');
      assert.notEqual(E.errorRouteOf(app, p), 'other', `${app}/src/${f} reads ${p}`);
      n++;
    }
  }
  assert.ok(n >= 30, `${n} reads found`);
});

test('L3 the views are the pages\' own, and the classes hold the kit\'s own', () => {
  const src = read('apps', 'dashboard', 'src', 'lib', 'shell-routes.ts');
  const pages = [.../SHELL_ROUTES_PAGES: string\[\] = \[([^\]]*)\]/.exec(src)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(E.ERROR_VIEWS.dashboard.slice(0, pages.length), pages);
  const s = section(5);
  for (const app of ['dashboard', 'hub']) assert.deepEqual(ticks(s.split('\n').find((l) => l.startsWith(`- \`${app}\``)).split('. ')[0]).slice(1), E.ERROR_VIEWS[app]);
  const lib = path.join(root, 'docs', 'devteam', 'scripts', 'lib');
  const own = fs.readdirSync(lib, { recursive: true }).map(String).filter((f) => f.endsWith('.mjs')).flatMap((f) => [...fs.readFileSync(path.join(lib, f), 'utf8').matchAll(/^\s*(?:export )?class (\w+) extends \w*Error\b/gm)].map((m) => m[1]));
  assert.ok(own.length >= 4, `${own.length} of the kit's own classes found`);
  for (const c of own) assert.ok(E.ERROR_CLASSES.has(c), `${c} is on the list`);
  for (const w of ['a server that stalls for more than 2 minutes and then goes on by itself', "**`start`** is written as a server begins to listen: `v`, `at`, `kind`, `app`, `kit`, and on a hub `image`", '**`stop`** is written as it exits cleanly', '"release": "<app>@<kit>"']) assert.ok(DOC.includes(w), `the document says ${w}`);
});

// ---- the files ----
test('F1 a line is on disk when the call returns, and the file moves to .1 only past 5 MB', (t) => {
  const file = path.join(scratch(t), 'sensors', '.errors.jsonl');
  const line = fixture('lines.json')[0].line;
  assert.equal(E.appendError(file, line), true);
  assert.equal(fs.readFileSync(file, 'utf8'), `${JSON.stringify(line)}\n`);
  assert.equal(fs.statSync(file).mode & 0o077, 0, 'its user\'s alone');
  fs.writeFileSync(file, `${' '.repeat(5 * 1024 * 1024 - 1)}\n`);
  E.appendError(file, line);
  assert.ok(!fs.existsSync(`${file}.1`), 'at 5 MB it stays');
  const size = fs.statSync(file).size;
  fs.writeFileSync(`${file}.1`, 'the one before\n');
  E.appendError(file, line);
  assert.equal(fs.statSync(`${file}.1`).size, size, 'past it, the whole file is .1');
  assert.equal(fs.readFileSync(file, 'utf8'), `${JSON.stringify(line)}\n`);
  const next = fixture('lines.json')[3].line;
  fs.writeFileSync(file, `${JSON.stringify(next)}\n`);
  assert.deepEqual(E.readErrors(file), [line, next], 'both are read, .1 first');
});

test('F2 reading skips a torn and a foreign line and gives the good ones, without what it doesn\'t know', () => {
  const file = path.join(root, 'test', 'fixtures', 'errors', 'file.jsonl');
  const all = fixture('lines.json').map((f) => f.line);
  assert.deepEqual(E.readErrors(file), [all[0], all[3], { ...all[3], route: 'other' }, all[0], all.at(-1)]);
  assert.doesNotMatch(JSON.stringify(E.readErrors(file)), /Ada|divorce/);
  for (const l of all) assert.deepEqual(E.parseError(JSON.stringify(l)), l, 'a good line is read as it was written');
  for (const [k, v] of [['class', 'zq name'], ['class', ['TypeError']], ['message', 7], ['view', 'Zq name'], ['view', ['board']], ['kind', ['page-error']], ['app', ['dashboard']], ['withheld', true], ['count', 0], ['frames', [{ file: '../../etc/pass wd' }]], ['seen_at', 'yesterday'], ['at', '2026-13-45T10:00:00.000Z'], ['kit', 'zqname'], ['app', 'zqname'], ['kind', 'zqname']]) assert.equal(E.parseError(JSON.stringify({ ...all[0], [k]: v })), null, `${k} outside its rule`);
  // a newer kit's names, well formed: the line is kept, each as its fallback
  const [crash, readOf, gate] = [all[0], all[3], all.find((l) => l.kind === 'gateway')];
  const parsed = (o) => E.parseError(JSON.stringify(o));
  assert.deepEqual(parsed({ ...crash, class: 'NewerError', view: 'newer' }), { ...crash, class: 'Error', view: 'other' });
  assert.deepEqual(parsed({ ...readOf, route: '/newer.json' }), { ...readOf, route: 'other' });
  assert.equal(E.errorLevel(parsed({ ...readOf, route: '/newer.json' })), 'error', 'a 500 from a route it doesn\'t know is still one');
  assert.deepEqual(parsed({ ...gate, why: 'newer-code' }), { ...gate, why: 'other' });
  const { message, ...rest } = crash;
  assert.deepEqual(parsed({ ...crash, message: 'words no template has' }), { ...rest, withheld: true });
  // one that a looser template of this version fits too, and names it doesn't have
  for (const m of ['JSON Parse error: Unexpected EOF', "JSON Parse error: Unrecognized token 'title'", "Cannot find module 'ADDED'"]) {
    assert.notEqual(E.errorMessage(m, known), null, `a template fits ${m}`);
    assert.deepEqual(parsed({ ...crash, message: m }), { ...rest, withheld: true }, m);
    assert.deepEqual(Object.keys(parsed({ ...crash, message: m })), Object.keys(parsed({ ...crash, message: 'words no template has' })), 'in the order of the fields');
  }
  assert.equal(parsed({ ...gate, why: ['hub-down'] }), null);
  assert.equal(parsed({ ...crash, route: '/newer.json' }), null, 'a field its kind doesn\'t have');
  assert.equal(parsed({ ...crash, message: 'words no template has', withheld: true }), null, 'a message kept and withheld at once');
  const deep = JSON.stringify(all[0]).replace('"board"', `${'['.repeat(7500)}${']'.repeat(7500)}`);
  assert.ok(deep.length < E.ERROR_LINE_MAX && deep.includes('[['));
  assert.equal(E.parseError(deep), null, 'nested too deep');
  assert.equal(E.parseError(JSON.stringify({ ...all[0], pad: 'x'.repeat(E.ERROR_LINE_MAX) })), null, 'a line too long');
  assert.deepEqual(E.readErrors(path.join(root, 'no-such-file')), []);
});

test('F3 after a line cut off, the next has its own line', (t) => {
  const file = path.join(scratch(t), 'e.jsonl');
  const line = fixture('lines.json')[0].line;
  fs.writeFileSync(file, `${JSON.stringify(line)}\n${JSON.stringify(line).slice(0, 50)}`);
  E.appendError(file, line);
  assert.deepEqual(E.readErrors(file), [line, line]);
});

test('F4 a write that can\'t be made says false and never throws; the two files are where the document says', (t) => {
  const d = scratch(t);
  fs.writeFileSync(path.join(d, 'a-file'), '');
  assert.equal(E.appendError(path.join(d, 'a-file', 'e.jsonl'), { v: 1 }), false);
  assert.equal(E.appendError(d, { v: 1 }), false, 'the file is a folder');
  assert.equal(E.appendError(path.join(d, 'e.jsonl'), null), false);
  assert.ok(!fs.existsSync(path.join(d, 'e.jsonl')), 'no line, no file');
  // a disk that fills part way through a line, and every file it opens closed again
  const real = { writeSync: fs.writeSync, openSync: fs.openSync, closeSync: fs.closeSync };
  let open = 0;
  t.after(() => Object.assign(fs, real));
  fs.openSync = (...a) => { const fd = real.openSync(...a); open++; return fd; };
  fs.closeSync = (...a) => { open--; return real.closeSync(...a); };
  const line = fixture('lines.json')[0].line;
  assert.equal(E.appendError(path.join(d, 'e.jsonl'), line), true);
  const wide = fixture('lines.json').map((f) => f.line).find((l) => l.message?.includes(E.ERROR_CUT));
  assert.equal(E.appendError(path.join(d, 'e.jsonl'), wide), true, 'a whole line, longer in bytes than in characters');
  fs.writeSync = (fd, text) => real.writeSync(fd, text.slice(0, 40));
  assert.equal(E.appendError(path.join(d, 'e.jsonl'), line), false, 'a line cut short');
  Object.assign(fs, real);
  assert.equal(open, 0, 'each file is closed');
  assert.match(E.hubErrorsFile(), /[\\/]\.devteam[\\/]hub-\d+-errors\.jsonl$/);
  assert.match(E.errorsFile.toString(), /path\.join\(runDir, 'sensors', '\.errors\.jsonl'\)/);
});

// ---- the measure ----
test('N1 the measure\'s ten kinds and its browser tests\' names are the document\'s', () => {
  assert.deepEqual(rows(section(11), 'Kind').map((r) => [bare(r[0]), Number(r[1]), r[2].startsWith('`') ? bare(r[2]) : undefined]), KINDS.map((k) => [k.kind, k.milestone, k.test]));
  assert.ok(section(11).includes(`its browser test is in \`${BROWSER_TESTS}\``), 'the browser tests are in the file the document names');
  assert.deepEqual([1, 2, 3].map((m) => KINDS.filter((k) => k.milestone === m).length), [6, 1, 3]);
});

test('N2 a kind counts only with its test there, not skipped, and its observation made', () => {
  const first = KINDS.filter((k) => k.by);
  const text = first.map((k) => `test('${k.test}', { timeout: 9 }, async () => {});`).join('\n');
  const count = (t, found) => lacks(testNames(t), found).filter(([, why]) => why === null).length;
  const all = new Set(first.map((k) => k.kind));
  assert.equal(count(text, all), 6);
  assert.equal(count(text, null), 0);
  for (const k of first) {
    assert.equal(count(text, new Set([...all].filter((x) => x !== k.kind))), 5, `${k.kind} made no observation`);
    for (const [was, is] of [[`test('${k.test}'`, `test('another name'`], [`test('${k.test}'`, `// test('${k.test}'`], [`test('${k.test}'`, `test.skip('${k.test}'`], [`${k.test}', { `, `${k.test}', { skip: 'later', `], [`${k.test}', { `, `${k.test}', { todo: true, `],
      [`${k.test}', { `, `${k.test}', { env: {}, skip: true, `], [`${k.test}', { `, `${k.test}', { skip: 'the function is not built', `], [`${k.test}', { `, `${k.test}', { skip: true // isn't built => later\n, `], [`${k.test}', { `, `${k.test}', { skip: true /* later */, `], [`${k.test}', { `, `${k.test}', { 'skip': true, `], [`${k.test}', { `, `${k.test}',\n{\n  skip: true,\n  `]]) assert.equal(count(text.replace(was, is), all), 5, is);
    for (const is of ["{ skip: canDrive ? false : 'needs Chrome', ", '{ skip: false, ', '{ /* skip: true, */ ', "{ // it isn't { skip: true }\n ", '{ noskip: true, ']) assert.equal(count(text.replace(`${k.test}', { `, `${k.test}', ${is}`), all), 6, is);
  }
  assert.equal(count(text.replaceAll('=> {}', "=> { run({ skip: true }); }"), all), 6, 'only the options skip a test');
});

test('N3 the script prints one whole number, 0 until the browser tests exist, and none when it can\'t tell', () => {
  const run = (args, env) => spawnSync(process.execPath, [path.join(root, 'test', 'errors-measure.mjs'), ...args], { encoding: 'utf8', input: '', timeout: 120000, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env } });
  // a temp folder that can't be one: the path goes on below a file
  const no = run(['--all'], { TMPDIR: path.join(root, 'test', 'errors-measure.mjs', 'x') });
  assert.deepEqual([no.status, no.stdout], [1, ''], no.stderr);
  assert.match(no.stderr, /^errors-measure: /m);
  // the pages' module is TypeScript: a Node that can't run it gives no number
  for (const [v, can] of [['18.20.4', false], ['20.19.0', false], ['22.17.1', false], ['22.18.0', true], ['23.5.0', false], ['23.6.0', true], ['24.24.0', true], ['26.0.0', true]]) assert.equal(runsTypeScript(v), can, `Node ${v}`);
  const r = run([]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^(?:\d|10)\n$/);
  if (!fs.existsSync(path.join(root, BROWSER_TESTS))) assert.equal(r.stdout, '0\n');
});

test('N4 its errors are real: a started dashboard fails the send and the request, and keeps the failed send; a sensor that can\'t work gives no answer', { timeout: 240000 }, async () => {
  const said = [];
  // the sensor asks a port nothing listens on: its poll exits 0 and says what went wrong
  const sensor = { kind: 'http', url: 'http://127.0.0.1:1/', for: 'the measure\'s own test' };
  await assert.rejects(made(KINDS.filter((k) => k.by === 'server'), { say: (l) => said.push(l), deadline: Date.now() + 180000, sensor }), /^Error: the poll /);
  await assert.rejects(made(KINDS.filter((k) => k.by === 'server'), { deadline: Date.now() }), /^Error: the dashboard did not start in time$/, 'past its time it throws');
  const all = said.join('\n');
  assert.match(all, /^failed-send: the dashboard answered 5\d\d$/m);
  assert.match(all, /^server-error: the dashboard answered 500$/m);
  assert.doesNotMatch(all, /^failed-send: no line was kept$/m);
});

test('N5 a kind is found by the observation of its own finding alone', () => {
  const at = { app: 'dashboard', kit: 'v1.2.3', at: R.at };
  const line = (o) => E.errorLine({ ...at, ...o }, { known });
  const page = line({ kind: 'page-error', class: 'TypeError', view: 'board' });
  const down = line({ kind: 'gateway', why: 'instance-down', for_s: 10 });
  assert.deepEqual([E.errorLevel(page), E.errorLevel(down)], ['error', 'warning']);
  const by = kept(E, [page, down], []);
  assert.deepEqual([...by.keys()], ['page-error'], 'a warning gives no fingerprint');
  const log = (...o) => o.map((x) => JSON.stringify(x)).join('\n');
  const seen = (fp, more) => ({ type: 'observation', source_key: `sensor:kit-errors:${fp}`, ...more });
  const fp = E.errorFingerprint(page);
  assert.deepEqual([...reached(by, `{torn\n${log(seen(fp))}`)], ['page-error']);
  for (const [why, text] of [['no observation', ''], ["another finding's", log(seen(E.errorFingerprint(down)))], ['another type of line', log(seen(fp, { type: 'signal' }))], ["another sensor's", log(seen(fp, { source_key: `sensor:other:${fp}` }))]]) assert.deepEqual([...reached(by, text)], [], why);
});

test('N6 a poll that fails tells nothing, and the kit having no errors sensor is an answer', () => {
  const found = new Set(['page-error']);
  const none = 'devteam: warning: sensor "kit-errors" ignored: settings sensors.kit-errors: kind is one of http, probe, stream\ndevteam: no sensor kit-errors';
  assert.equal(told(found, { code: 0, signal: null, said: 'kit-errors: ok, 2 event(s) 14 ms' }), found);
  assert.equal(told(found, { code: 1, signal: null, said: none }), found);
  for (const said of ['', 'kit-errors: exited 1 20 ms', 'kit-errors: skipped (another poll is running)', 'other: ok 3 ms']) assert.throws(() => told(found, { code: 0, signal: null, said }), /the poll failed \(exit 0\)/, said);
  assert.throws(() => told(found, { code: 1, signal: null, said: 'the log is locked' }), /^Error: the poll failed \(exit 1\): the log is locked$/);
  assert.throws(() => told(found, { code: null, signal: 'SIGTERM', said: '' }), /the poll was stopped \(SIGTERM\)/);
  assert.throws(() => told(found, { code: null, signal: null, said: '' }), /the poll did not start/);
});

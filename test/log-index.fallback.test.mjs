import { privateTmp } from './lib/private-tmp.mjs';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { makeLogEngineFake, QUESTION } from './lib/log-engine-fake.mjs';

// One small project for this file, with the kit's own modules running in it: a git repo whose live log is the
// contract's fake (run/log), and whose project/log is this checkout's committed copy of it.
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'devteam', 'scripts', 'lib');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'log-index-fallback-')));
for (const k of Object.keys(process.env)) if (/^(DEVTEAM_|GIT_)/.test(k)) delete process.env[k];
Object.assign(process.env, { HOME: home, DEVTEAM_BOX: 'off', DEVTEAM_HOME: home, DEVTEAM_PROJECT: path.join(home, 'docs', 'devteam', 'project'), DEVTEAM_OWN_KIT: '1', DEVTEAM_HUB_PORT: '4999' });
const kitDir = path.join(home, 'docs', 'devteam'), committed = path.join(kitDir, 'project', 'log');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
fs.mkdirSync(committed, { recursive: true });
fs.writeFileSync(path.join(kitDir, 'project', 'settings.md'), '# Settings\n\n```json devteam\n{ "project": "shop", "components": {}, "gates": {} }\n```\n');
fs.writeFileSync(path.join(home, '.gitignore'), 'docs/devteam/run/\n');
git('init', '-q', '-b', 'main');
git('add', '-A');
git('commit', '-q', '-m', 'a project');
const fake = makeLogEngineFake({ dir: kitDir });
after(() => { for (const d of [home, privateTmp]) if (d) fs.rmSync(d, { recursive: true, force: true }); });
process.chdir(home);
process.argv = [process.execPath, path.join(lib, '..', 'cli.mjs'), 'answer']; // a command that writes, so git is asked each time
await (await import(path.join(lib, 'state.mjs'))).init();
const { buildIndex, engineRead, indexDir, loadSqlite, sqliteHasFix } = await import(path.join(lib, 'engine', 'index.mjs'));
const { dropLogCache, readLog } = await import(path.join(lib, 'log-sync.mjs'));
const { sha256 } = await import(path.join(lib, 'lens.mjs'));
const { ladder } = await import(path.join(lib, 'links.mjs'));
const { durableLogDir, liveLogDir, mainRef, mainSha, setMainRefCache, setMainShaCache } = await import(path.join(lib, 'log.mjs'));
assert.deepEqual([liveLogDir(), durableLogDir()], [fake.logDir, committed], 'the kit reads this project and no other');

const live = (f) => path.join(fake.logDir, f);
const line = (o) => `${JSON.stringify({ v: 1, ...o })}\n`;
const text = (f) => fs.readFileSync(f, 'utf8');
// main's copy of these files, as a new commit has them; this checkout's stay as they were, or as main's
const land = (files, { pulled = true } = {}) => {
  const was = new Map(Object.keys(files).map((f) => [f, fs.existsSync(path.join(committed, f)) ? text(path.join(committed, f)) : null]));
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(committed, f), t);
  git('add', '-A'); git('commit', '-q', '-m', 'log');
  if (!pulled) for (const [f, t] of was) if (t === null) fs.rmSync(path.join(committed, f)); else fs.writeFileSync(path.join(committed, f), t);
  setMainRefCache(undefined);
  assert.equal(mainSha(), git('rev-parse', 'HEAD').trim(), 'the kit reads the new commit');
};
const replay = () => { dropLogCache(); return readLog(); };
// Fails with a short word, not a diff: these objects can hold much of the log
const same = (got, want, what) => { if (!isDeepStrictEqual(got, want)) assert.fail(`${what}: not the full replay's\n got ${JSON.stringify(got)?.slice(0, 600)}\nwant ${JSON.stringify(want)?.slice(0, 600)}`); };
// an object with what its JSON and a plain compare leave out (__duplicate)
const whole = (o) => (o === undefined ? undefined : { ...o, hidden: Object.fromEntries(Object.getOwnPropertyNames(o).filter((k) => !Object.keys(o).includes(k)).map((k) => [k, o[k]])) });

const sqlite = loadSqlite();
const NO_INDEX = sqlite && sqliteHasFix(process.versions.sqlite) ? false : 'this Node has no node:sqlite with the fix the index needs';
const ask = { ids: [QUESTION] };
const db = () => path.join(indexDir(), 'index.db');
// The question as the full replay has it, by the full replay, for this reason
function fallsBack(reason, options) {
  const r = engineRead(ask, options);
  assert.deepEqual([r.path, r.reason], ['full', reason]);
  const want = replay().objects.get(QUESTION);
  assert.ok(want, 'the log has the question');
  same(whole(r.records.get(QUESTION)), whole(want), reason);
  dropLogCache();
  return r;
}
function indexed(what) {
  const r = engineRead(ask);
  assert.deepEqual([r.path, r.reason], ['index', null], what);
  same(whole(r.records.get(QUESTION)), whole(replay().objects.get(QUESTION)), what);
  dropLogCache();
  return r;
}
let n = 0;
const say = () => fake.append({ id: QUESTION, type: 'question', reason: `reason ${++n}` }, 'supervisor');

test('a Node with no node:sqlite: no-sqlite, and the full replay', () => {
  fallsBack('no-sqlite', { sqlite: null });
  if (!sqlite) return void fallsBack('no-sqlite');
  // the module as a Node without it gives it: started with SQLite off
  const src = `const m = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))}); process.stdout.write(String(m.loadSqlite()));`;
  assert.equal(execFileSync(process.execPath, ['--no-experimental-sqlite', '--input-type=module', '-e', src], { encoding: 'utf8' }), 'null');
});

test('loading SQLite prints no warning of its own, and hides no other', () => {
  // as Node 22 and early 24 load it, whichever Node this is
  const src = `const m = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))});
    process.getBuiltinModule = () => { process.emitWarning('SQLite is an experimental feature and might change at any time', 'ExperimentalWarning'); process.emitWarning('said meanwhile'); return {}; };
    m.loadSqlite();
    process.emitWarning('SQLite is an experimental thing said later');`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /experimental feature/);
  assert.match(r.stderr, /said meanwhile/);
  assert.match(r.stderr, /said later/);
});

test('a SQLite without the fix: old-sqlite; one that fails the smoke test: smoke-failed', () => {
  for (const v of ['3.51.3', '3.51.12', '3.52.0', '3.53.4', '3.50.7', '3.44.6', '4.0.0']) assert.equal(sqliteHasFix(v), true, v);
  for (const v of ['3.51.2', '3.51.0', '3.50.6', '3.49.9', '3.45.1', '3.44.5', '3.7.17', '', undefined, 'x']) assert.equal(sqliteHasFix(v), false, String(v));
  const saying = (v, exec = () => {}) => ({ DatabaseSync: class { prepare() { return { get: () => ({ v }), run() {} }; } exec(q) { return exec(q); } close() {} } });
  fallsBack('old-sqlite', { sqlite: saying('3.51.2') });
  fallsBack('smoke-failed', { sqlite: saying('3.51.3', () => { throw new Error('no such luck'); }) });
  fallsBack('smoke-failed', { sqlite: saying('3.51.3') });
  if (sqlite && NO_INDEX) fallsBack('old-sqlite');
  // one that works in all but what the smoke test asks
  if (!NO_INDEX) fallsBack('smoke-failed', { sqlite: { DatabaseSync: class extends sqlite.DatabaseSync { prepare(q) { return q === 'SELECT n FROM t WHERE k = ?' ? { get: () => ({ n: 1 }) } : super.prepare(q); } } } });
});

test('a corrupt file: corrupt, and the next read has a new index', { skip: NO_INDEX }, () => {
  indexed('to begin with');
  fs.writeFileSync(db(), 'no database, but long enough to have the header of one. '.repeat(40));
  fallsBack('corrupt');
  assert.equal(indexDir(), null, 'the corrupt index is gone');
  assert.ok(indexed('built again').stats.parsed > 0);
  // a header that reads, and pages that don't
  const fd = fs.openSync(db(), 'r+'), size = fs.fstatSync(fd).size;
  fs.writeSync(fd, Buffer.alloc(size - 4096, 0xff), 0, size - 4096, 4096);
  fs.closeSync(fd);
  fallsBack('corrupt');
  indexed('and again');
  const d = new sqlite.DatabaseSync(db());
  d.exec('DROP TABLE sums');
  d.close();
  fallsBack('corrupt');
  indexed('with a table gone, and again');
  const e = new sqlite.DatabaseSync(db());
  e.exec("UPDATE sums SET sum = 'no sum'");
  e.close();
  say();
  fallsBack('corrupt');
  indexed('with sums that are none, and again');
});

test('a log that moves while it is read: another look, and the index stays', { skip: NO_INDEX }, () => {
  const f = live('supervisor-2026-12.jsonl'), before = fs.readFileSync(f, 'utf8');
  say();
  indexed('to begin with');
  const kept = indexDir(), d = new sqlite.DatabaseSync(db());
  d.exec("UPDATE files SET young = ''"); // read long ago, so its times are trusted
  // and one that was young when it was read and isn't now, so the first look has something to keep
  const old = live('owner-2026-12.jsonl');
  while (Date.now() - fs.statSync(old).ctimeMs < 2500) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  d.prepare('UPDATE files SET young = ? WHERE name = ?').run(sha256(fs.readFileSync(old)), path.basename(old));
  d.close();
  let once = true;
  const waits = [];
  const moving = { DatabaseSync: class extends sqlite.DatabaseSync { exec(q) { super.exec(q); if (q === 'BEGIN') waits.push(super.prepare('PRAGMA busy_timeout').get().timeout); } prepare(q) { if (once && q.startsWith('SELECT f.name, f.kind')) { once = false; fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll('"reason ', '"REASON ')); } return super.prepare(q); } } };
  const r = engineRead(ask, { sqlite: moving });
  assert.deepEqual([once, r.path, r.reason, r.records.get(QUESTION).reason], [false, 'index', null, `REASON ${n}`]);
  assert.equal(indexDir(), kept);
  assert.ok(waits.length > 1 && waits.every((w) => w === 2000), `each look waits for the lock (${waits})`);
  const e = new sqlite.DatabaseSync(db());
  assert.equal(e.prepare('SELECT young FROM files WHERE name = ?').get(path.basename(old)).young, '', 'the first look kept what it found');
  e.close();
  fs.writeFileSync(f, before);
  dropLogCache();
});

test('a log that moves at every look: locked, and the index stays', { skip: NO_INDEX }, () => {
  const f = live('supervisor-2026-12.jsonl');
  say();
  indexed('to begin with');
  const kept = indexDir(), before = fs.readFileSync(f, 'utf8');
  let looks = 0;
  const moving = { DatabaseSync: class extends sqlite.DatabaseSync { prepare(q) { if (q.startsWith('SELECT f.name, f.kind')) fs.writeFileSync(f, before.replaceAll('"reason ', `"${'r'.repeat(++looks)} `)); return super.prepare(q); } } };
  fallsBack('locked', { sqlite: moving });
  assert.ok(looks > 1, 'it looked again');
  assert.equal(indexDir(), kept, 'the index is not the one at fault');
  fs.writeFileSync(f, before);
  indexed('the log stands still');
});

test('a constitution that is no JSON: error, and the full replay answers a question', { skip: NO_INDEX }, () => {
  // as a file half saved reads, in a process of its own; the file itself is this checkout's and stays as it is
  const src = `import fs from 'node:fs';
    const read = fs.readFileSync;
    fs.readFileSync = (p, ...more) => (String(p).endsWith('constitution.md') ? '\`\`\`json devteam\\n{ "owner_only": [\\n\`\`\`\\n' : read(p, ...more));
    await (await import(${JSON.stringify(path.join(lib, 'state.mjs'))})).init();
    const { engineRead } = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))});
    const r = engineRead({ ids: [${JSON.stringify(QUESTION)}] });
    const { dieThrows } = await import(${JSON.stringify(path.join(lib, 'base.mjs'))});
    process.stdout.write(JSON.stringify([r.path, r.reason, r.records.size, dieThrows]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src, 'cli.mjs', 'answer'], { cwd: home, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, `it ended the command: ${r.stderr.slice(-300)}`);
  assert.deepEqual(JSON.parse(r.stdout), ['full', 'error', 1, false]);
});

test('a command that must have origin\'s settings and can\'t: it is refused, whoever reads the log first', { skip: NO_INDEX }, () => {
  const src = (first) => `await (await import(${JSON.stringify(path.join(lib, 'state.mjs'))})).init();
    const { engineRead } = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))});
    const { readLog } = await import(${JSON.stringify(path.join(lib, 'log-sync.mjs'))});
    ${first}
    process.stdout.write('went on');`;
  for (const first of ['readLog();', `engineRead({ ids: [${JSON.stringify(QUESTION)}] });`]) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', src(first), 'cli.mjs', 'worker'], { cwd: home, encoding: 'utf8', timeout: 60000 });
    assert.deepEqual([r.status, r.stdout], [1, ''], `refused at ${first.split('(')[0]}`);
    assert.match(r.stderr, /origin/);
  }
  // and inside a part of the kit that has refusals thrown to it: thrown on, not taken for an index that failed
  const thrown = `(await import(${JSON.stringify(path.join(lib, 'base.mjs'))})).setDieThrows(true);
    try { engineRead({ ids: [${JSON.stringify(QUESTION)}] }); } catch (e) { process.stdout.write(e.message); process.exit(0); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src(thrown), 'cli.mjs', 'worker'], { cwd: home, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /could not read main from origin/);
});

test('a project in no repo, whose settings are no JSON: the index refuses nothing the full replay does not', { skip: NO_INDEX }, () => {
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'log-index-bare-')), kit = path.join(bare, 'docs', 'devteam');
  fs.mkdirSync(path.join(kit, 'run', 'log'), { recursive: true });
  fs.mkdirSync(path.join(kit, 'project'));
  fs.writeFileSync(path.join(kit, 'project', 'settings.md'), '```json devteam\n{ "gates": [\n```\n');
  fs.copyFileSync(live('supervisor-2026-12.jsonl'), path.join(kit, 'run', 'log', 'supervisor-2026-12.jsonl'));
  const src = `await (await import(${JSON.stringify(path.join(lib, 'state.mjs'))})).init();
    const { engineRead } = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))});
    const { readLog } = await import(${JSON.stringify(path.join(lib, 'log-sync.mjs'))});
    const r = engineRead({ ids: [${JSON.stringify(QUESTION)}] });
    process.stdout.write(JSON.stringify([r.path, r.reason, r.records.size, readLog().objects.has(${JSON.stringify(QUESTION)})]));`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src, 'cli.mjs', 'answer'], { cwd: home, encoding: 'utf8', timeout: 60000, env: { ...process.env, DEVTEAM_PROJECT: path.join(kit, 'project') } });
  fs.rmSync(bare, { recursive: true });
  assert.equal(r.status, 0, `it ended the command: ${r.stderr.slice(-300)}`);
  assert.deepEqual(JSON.parse(r.stdout), ['full', 'error', 1, true]);
});

test('the constitution\'s owner_only list changes, and the kit\'s code does not: a line it let in or kept out is read by the new list', { skip: NO_INDEX }, () => {
  const id = 'k-20261210-000000001-supervisor', list = ladder().owner_only, was = [...list];
  fs.appendFileSync(live('supervisor-2026-12.jsonl'), line({ id, type: 'knowledge', op: 'new', at: '2026-12-10T00:00:00.000Z', by: 'supervisor', statement: 'Gates run first.', scope: `class:${was[0]}`, status: 'proposed' }));
  const has = () => { dropLogCache(); const r = engineRead({ ids: [id] }); return [r.path, r.records.has(id), replay().objects.has(id)]; };
  try {
    assert.deepEqual(has(), ['index', false, false], 'the owner\'s class');
    list.shift();
    assert.deepEqual(has(), ['index', true, true], 'no longer the owner\'s class');
    list.unshift(was[0]);
    assert.deepEqual(has(), ['index', false, false], 'the owner\'s class again');
  } finally { list.splice(0, list.length, ...was); dropLogCache(); }
});

test('a damaged index that can\'t be removed: the full replay still answers', { skip: NO_INDEX }, () => {
  indexed('to begin with');
  fs.writeFileSync(db(), 'no database, but long enough to have the header of one. '.repeat(40));
  const rm = fs.rmSync;
  fs.rmSync = (p, ...more) => { if (path.basename(String(p)).startsWith('.gone-')) throw Object.assign(new Error('EACCES, by this test'), { code: 'EACCES' }); return rm(p, ...more); };
  try { fallsBack('corrupt'); } finally { fs.rmSync = rm; }
  indexed('a new index beside what is left');
});

test('a locked file: locked while there is something to write, and nothing lost', { skip: NO_INDEX }, () => {
  indexed('to begin with');
  const other = new sqlite.DatabaseSync(db());
  other.exec('BEGIN IMMEDIATE');
  try {
    indexed('a read with nothing new needs no lock');
    say();
    assert.equal(fallsBack('locked').records.get(QUESTION).reason, `reason ${n}`);
  } finally { other.exec('ROLLBACK'); other.close(); }
  assert.equal(indexed('let go').stats.parsed, 1);
});

test('a row edited by hand: mismatch, and the next read has a new index', { skip: NO_INDEX }, () => {
  say();
  const key = `id:${QUESTION}`;
  const where = `(file, line) IN (SELECT file, line FROM keys WHERE key = '${key}' ORDER BY file, line DESC LIMIT 1)`;
  const edits = {
    'other words in it, as long': `UPDATE lines SET text = replace(text, '"reason ', '"REASON ') WHERE ${where}`,
    'its place in the file': `UPDATE lines SET off = off + 1 WHERE ${where}`,
    'its length': `UPDATE lines SET len = 'long' WHERE ${where}`,
    'its length past any line': `UPDATE lines SET len = 4503599627370496 WHERE ${where}`,
    'its length an empty text': `UPDATE lines SET len = '' WHERE ${where}`,
    'its place between two bytes': `UPDATE lines SET off = 1.5 WHERE ${where}`,
    'its place in the live file': `UPDATE lines SET own = 'here' WHERE ${where}`,
    'the row gone': `DELETE FROM lines WHERE ${where}`,
    'the line given to another id': `UPDATE keys SET key = 'id:q-20260101-000000000-nobody' WHERE key = '${key}' AND ${where}`,
    'the line and its key gone': `DELETE FROM lines WHERE ${where}; DELETE FROM keys WHERE key = '${key}' AND line NOT IN (SELECT line FROM lines WHERE lines.file = keys.file)`,
  };
  for (const [what, sql] of Object.entries(edits)) {
    indexed(`before: ${what}`);
    const d = new sqlite.DatabaseSync(db());
    d.exec(sql);
    d.close();
    assert.equal(fallsBack('mismatch').records.get(QUESTION).reason, `reason ${n}`, what);
    assert.ok(indexed(`after: ${what}`).stats.parsed > 0, `${what}: built again`);
  }
  // a file's own row, by which the next line's catch-up reads on and cuts
  for (const set of ['lines = lines - 1', 'lines = 0', "lines = 'all'", 'read = read - 1', "kind = 'mixed'", "blob = 'none'"]) {
    say();
    indexed(`before: ${set}`);
    const d = new sqlite.DatabaseSync(db());
    assert.equal(d.prepare(`UPDATE files SET ${set} WHERE name = 'supervisor-2026-12.jsonl'`).run().changes, 1);
    d.close();
    say();
    const r = engineRead(ask);
    assert.deepEqual([r.path, r.reason, r.records.get(QUESTION)?.reason], ['full', 'mismatch', `reason ${n}`], `its file's row: ${set}`);
    dropLogCache();
    indexed(`after: ${set}`);
  }
  // one of a file only main has, which says main hasn't: its lines would go, and their sums with them
  const gone = 'supervisor-2026-07.jsonl';
  land({ [gone]: line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-01T10:00:00.700Z', by: 'supervisor', reason: 'in July' }) }, { pulled: false });
  indexed('a file only main has, not pulled');
  const g = new sqlite.DatabaseSync(db());
  assert.equal(g.prepare('UPDATE files SET blob = ? WHERE name = ?').run('-', gone).changes, 1);
  g.close();
  const r = engineRead(ask);
  assert.deepEqual([r.path, r.reason], ['full', 'mismatch'], 'its file\'s row: not on main');
  dropLogCache();
  fs.writeFileSync(live(gone), line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-01T10:00:00.800Z', by: 'supervisor', reason: 'later in July' }));
  assert.ok(indexed('main\'s line and the live one').records.get(QUESTION).updates.some((u) => u.reason === 'in July'));
  git('checkout', '-q', '--', '.');
  // an edit that puts its sum right too is still not what the log's bytes say, in a live file or in one only main has
  const forge = (name) => {
    const d = new sqlite.DatabaseSync(db());
    const row = d.prepare('SELECT f.name, l.* FROM keys k JOIN lines l ON l.file = k.file AND l.line = k.line JOIN files f ON f.id = l.file WHERE k.key = ? AND f.name = ? ORDER BY l.line DESC LIMIT 1').get(key, name);
    const sum = (t) => BigInt(`0x${sha256(Buffer.from(`${row.name}\0${row.line}\0${t}`)).slice(0, 32)}`);
    const forged = row.text.replace('"reason ', '"REASON ');
    assert.notEqual(forged, row.text);
    const was = d.prepare('SELECT sum FROM sums WHERE key = ?').get(key).sum;
    d.prepare('UPDATE lines SET text = ? WHERE file = ? AND line = ?').run(forged, row.file, row.line);
    d.prepare('UPDATE sums SET sum = ? WHERE key = ?').run((BigInt(`0x${was}`) ^ sum(row.text) ^ sum(forged)).toString(16).padStart(32, '0'), key);
    d.close();
  };
  forge('supervisor-2026-12.jsonl');
  fallsBack('mismatch');
  indexed('after the forged one');
  land({ 'supervisor-2026-10.jsonl': line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-01T10:00:01.000Z', by: 'supervisor', reason: 'reason on main' }) });
  indexed('with a file only main has');
  forge('supervisor-2026-10.jsonl');
  fallsBack('mismatch');
  indexed('after the forged one');
  // a file's row gone: the next one takes its number, and finds lines there
  const last = 'supervisor-2026-04.jsonl';
  fs.writeFileSync(live(last), line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-01T10:00:00.900Z', by: 'supervisor', reason: 'in April' }));
  indexed('a file read last');
  const e = new sqlite.DatabaseSync(db());
  assert.equal(e.prepare('DELETE FROM files WHERE name = ? AND id = (SELECT max(id) FROM files)').run(last).changes, 1);
  e.close();
  fallsBack('corrupt');
  indexed('after the row gone');
  // what SQLite gives back as an error, and a copy of main's by a name git doesn't know
  for (const sql of [`UPDATE lines SET off = 9007199254740993 WHERE ${where}`, "UPDATE files SET blob = 'none' WHERE name = 'supervisor-2026-10.jsonl'"]) {
    const d = new sqlite.DatabaseSync(db());
    d.exec(sql);
    d.close();
    fallsBack('corrupt');
    indexed(`after: ${sql}`);
  }
});

test('a checkout holding log lines main lacks: checkout-ahead, until main or the live log has them', { skip: NO_INDEX }, () => {
  const f = 'supervisor-2026-12.jsonl', at = path.join(committed, f), set = (reason) => line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-09T00:00:00.000Z', by: 'supervisor', reason });
  const now = fs.readFileSync(live(f), 'utf8');
  land({ [f]: now });
  indexed('the checkout has main\'s');
  fs.writeFileSync(at, now.slice(0, now.indexOf('\n') + 1));
  indexed('the checkout is behind main');
  fs.writeFileSync(at, now + set('only in this checkout'));
  assert.equal(fallsBack('checkout-ahead').records.get(QUESTION).reason, 'only in this checkout');
  fs.writeFileSync(live(f), now + set('only in this checkout'));
  indexed('the live log has the line too');
  fs.writeFileSync(live(f), now);
  fallsBack('checkout-ahead');
  land({ [f]: now + set('only in this checkout') });
  indexed('main has the line');
  // a copy found to be main's is known by its times once they are old, until main has another
  const known = () => { const d = new sqlite.DatabaseSync(db()); try { return d.prepare('SELECT stat FROM copies WHERE root = ? AND name = ?').get(committed, f)?.stat; } finally { d.close(); } };
  const s = fs.statSync(at), stat = [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':'), until = Date.now() + 60000;
  while (known() !== stat && Date.now() < until) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); engineRead(ask); }
  assert.equal(known(), stat, 'the copy is known');
  // main goes back to a shorter file, and this checkout, its copy untouched, still has the line
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: home, input: now, encoding: 'utf8' }).trim();
  git('update-index', '--cacheinfo', `100644,${blob},${path.relative(home, at)}`);
  git('commit', '-q', '-m', 'log');
  setMainRefCache(undefined);
  assert.equal(fallsBack('checkout-ahead').records.get(QUESTION).reason, 'only in this checkout');
  git('checkout', '-q', '--', '.');
  indexed('and pulls it');
  // a file only this checkout has: a planner's plan, before it lands
  const plan = path.join(committed, 'plan-gamma.jsonl');
  fs.writeFileSync(plan, line({ id: 'gamma', type: 'feature', op: 'new', at: '2026-12-01T00:00:00.000Z', by: 'plan-gamma', title: 'Gamma' }));
  fallsBack('checkout-ahead');
  fs.rmSync(plan);
  indexed('and without it');
});

test('a save that brings the checkout\'s lines into the live log while it is read: they are in the answer', { skip: NO_INDEX }, () => {
  const set = (reason, s) => line({ id: QUESTION, type: 'question', op: 'set', at: `2026-12-10T00:00:0${s}.000Z`, by: 'supervisor', reason });
  const during = (then) => { let once = true; return { DatabaseSync: class extends sqlite.DatabaseSync { prepare(q) { if (once && q.startsWith('SELECT name, stat, blob FROM copies')) { once = false; then(); } return super.prepare(q); } } }; };
  // a live file that is there, and one the save makes
  for (const [f, there, s] of [['supervisor-2026-12.jsonl', true, 1], ['supervisor-2026-06.jsonl', false, 3]]) {
    say();
    const now = there ? fs.readFileSync(live(f), 'utf8') : set('in June', 2), at = path.join(committed, f);
    land({ [f]: now });
    indexed(`${f}: nobody is ahead`);
    fs.writeFileSync(at, now + set(`ahead in ${f}`, s));
    const r = engineRead(ask, { sqlite: during(() => fs.writeFileSync(live(f), fs.readFileSync(at))) });
    dropLogCache();
    const want = replay().objects.get(QUESTION);
    assert.ok(want.updates.some((u) => u.reason === `ahead in ${f}`));
    assert.deepEqual([r.path, r.reason, r.records.get(QUESTION).updates.length], ['index', null, want.updates.length], `${f}: the checkout's line is there`);
    same(whole(r.records.get(QUESTION)), whole(want), f);
    git('checkout', '-q', '--', '.');
  }
  dropLogCache();
});

test('a goal is the full replay\'s: not-plain; and any other error: error', { skip: NO_INDEX }, () => {
  const id = 'g-20261201-090000000-supervisor';
  const r = engineRead({ ids: [id, QUESTION] });
  assert.deepEqual([r.path, r.reason], ['full', 'not-plain']);
  assert.equal(r.records.get(id).title, 'A shop page that loads fast');
  const dir = path.join(kitDir, 'run', 'cache', 'engine');
  fs.rmSync(dir, { recursive: true });
  fs.writeFileSync(dir, 'a file where the folder goes');
  fallsBack('error');
  fs.rmSync(dir);
  indexed('the folder can be made again');
  // a file of main's that git itself lacks is no damage to the index, which stays
  const f = 'supervisor-2026-08.jsonl', kept = indexDir();
  land({ [f]: line({ id: QUESTION, type: 'question', op: 'set', at: '2026-12-01T10:00:00.500Z', by: 'supervisor', reason: 'in August' }) });
  const oid = git('rev-parse', `HEAD:${path.relative(home, path.join(committed, f))}`).trim(), object = path.join(home, '.git', 'objects', oid.slice(0, 2), oid.slice(2));
  fs.renameSync(object, `${object}.away`);
  try { fallsBack('error'); } finally { fs.renameSync(`${object}.away`, object); }
  assert.equal(indexDir(), kept, 'the index stays');
  indexed('git has it again');
});

test('a build cut off halfway goes on from there, and is never read as whole', { skip: NO_INDEX }, () => {
  const f = 'kit-10-long.jsonl', N = 9000;
  const phase = (i, note = `n${i}`) => line({ id: `h-20261202-${String(i).padStart(9, '0')}-kit-10-long`, type: 'phase', op: 'new', at: '2026-12-02T00:00:00.000Z', by: 'kit-10-long', ticket: 'kit-10-long', from: 'build', to: 'build', note });
  const lines = Array.from({ length: N }, (_, i) => phase(i));
  const last = `h-20261202-${String(N - 1).padStart(9, '0')}-kit-10-long`;
  const cutOff = () => {
    let commits = 0; // the smoke test's, the read's own, the short files', the first part's, and then none
    return { DatabaseSync: class extends sqlite.DatabaseSync { exec(q) { if (q === 'COMMIT' && ++commits === 5) throw new Error('cut off'); return super.exec(q); } } };
  };
  const cut = () => {
    fallsBack('error', { sqlite: cutOff() });
    const d = new sqlite.DatabaseSync(db());
    try { assert.ok(d.prepare('SELECT lines FROM files WHERE name = ?').get(f)?.lines > 0, 'a part of the file landed'); } finally { d.close(); }
  };
  indexed('without it');
  fs.writeFileSync(live(f), lines.join(''));
  land({ [f]: lines.join('') });
  const built = () => { const r = engineRead({ ids: [last] }); assert.equal(r.path, 'index', r.reason); return r; };
  cut();
  const rest = built();
  assert.equal(rest.records.get(last)?.note, `n${N - 1}`, 'nothing changed since the cut, and the rest is there');
  assert.ok(rest.stats.parsed > 0 && rest.stats.parsed < N, `${rest.stats.parsed} lines parsed: the rest`);
  fs.rmSync(indexDir(), { recursive: true });
  cut();
  // the live file parts from main's past the part that was read
  fs.writeFileSync(live(f), lines.map((l, i) => (i === N - 1 ? phase(i, 'here') : l)).join(''));
  const r = built();
  assert.ok(r.stats.parsed > 0 && r.stats.parsed < N, `${r.stats.parsed} lines parsed: the part that landed isn't read again`);
  same(whole(r.records.get(last)), whole(replay().objects.get(last)), 'main\'s line, though the live file has another');
  dropLogCache();
});

// The module's own SQLite, with a word in after each COMMIT: at(n), n counted from the smoke test's own
const atCommits = (at) => {
  let n = 0;
  return { DatabaseSync: class extends sqlite.DatabaseSync { exec(q) { if (q === 'COMMIT') at(n + 1, 'before'); super.exec(q); if (q === 'COMMIT') at(++n, 'after'); } } };
};

test('a long file read in parts: another process that goes on from a part is seen, and its index stays', { skip: NO_INDEX }, () => {
  // the other one lands the next part and is gone, which moves the file's place; reads the rest, which gives it its
  // stat too; or has only a last line with no newline to read, which gives the stat and leaves the place
  const f = 'kit-11-parts.jsonl', PART = 4000;
  const phase = (i) => line({ id: `h-20261203-${String(i).padStart(9, '0')}-kit-11-parts`, type: 'phase', op: 'new', at: '2026-12-03T00:00:00.000Z', by: 'kit-11-parts', ticket: 'kit-11-parts', from: 'build', to: 'build', note: `n${i}` });
  const other = `process.argv[1] = ${JSON.stringify(process.argv[1])};
    await (await import(${JSON.stringify(path.join(lib, 'state.mjs'))})).init();
    const { engineRead } = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))});
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const stops = { DatabaseSync: class extends DatabaseSync { exec(q) { super.exec(q); if (q === 'COMMIT' && this.location()?.endsWith('index.db') && this.prepare('SELECT lines FROM files WHERE name = ?').get(${JSON.stringify(f)})?.lines === ${2 * PART}) { process.stdout.write('a part'); process.exit(0); } } } };
    process.stdout.write(engineRead({ ids: ['h-none'] }, { sqlite: stops }).path);`;
  const lines = (n) => Array.from({ length: n }, (_, i) => phase(i)).join('');
  for (const [what, text, went, left] of [['the next part', lines(2 * PART + 5), 'a part', 5], ['the rest', lines(PART + 5), 'index', 0], ['a last line with no newline', lines(PART + 1).trimEnd(), 'index', 0]]) {
    indexed(`before: ${what}`);
    fs.writeFileSync(live(f), text);
    let ran = null;
    const place = () => { const d = new sqlite.DatabaseSync(db()); try { return d.prepare('SELECT lines, stat FROM files WHERE name = ?').get(f); } finally { d.close(); } };
    const inParts = atCommits((n, when) => {
      if (ran || when !== 'after' || place()?.lines !== PART) return;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', other, 'cli.mjs', 'answer'], { cwd: home, encoding: 'utf8', timeout: 60000 });
      ran = r.stdout || r.stderr;
    });
    const dir = indexDir();
    fallsBack('locked', { sqlite: inParts });
    assert.equal(ran, went, `${what}: the other process went on from the part`);
    assert.equal(indexDir(), dir, `${what}: the index it finished is still there`);
    assert.equal(indexed(`after: ${what}`).stats.parsed, left, `${what}: and has it all`);
    fs.rmSync(live(f));
    indexed(`${what}: gone again`);
  }
});

test('no index yet, and a caller that has no time to build one: no-index-yet, and none is begun', { skip: NO_INDEX }, () => {
  const engine = path.join(kitDir, 'run', 'cache', 'engine');
  fs.rmSync(engine, { recursive: true, force: true });
  fallsBack('no-index-yet', { build: false });
  assert.equal(fs.existsSync(engine), false);
  // one that was begun and never finished is none
  const cut = atCommits((n, when) => { if (n === 3 && when === 'before') throw new Error('cut off'); });
  fallsBack('error', { sqlite: cut });
  assert.ok(indexDir(), 'begun');
  fallsBack('no-index-yet', { build: false });
  indexed('built');
  assert.equal(engineRead(ask, { build: false }).path, 'index');
  dropLogCache();
  buildIndex();
  fs.rmSync(engine, { recursive: true });
  buildIndex();
  assert.equal(engineRead(ask, { build: false }).path, 'index', 'buildIndex builds it');
  // a damaged one is dropped, so that the build after it is whole
  for (const x of ['-wal', '-shm']) fs.rmSync(db() + x, { force: true });
  fs.writeFileSync(db(), 'not a database');
  buildIndex();
  buildIndex();
  assert.equal(engineRead(ask, { build: false }).path, 'index', 'a damaged index is built anew');
  // and a build that can't be made ends nothing: the reply has been sent
  fs.rmSync(engine, { recursive: true });
  fs.writeFileSync(engine, 'a file where the folder goes');
  assert.doesNotThrow(() => buildIndex());
  fs.rmSync(engine);
  dropLogCache();
});

test('two processes that know main by different commits: neither leaves the other a half of each', { skip: NO_INDEX }, () => {
  const N = 4000, phase = (t, i, note = 'n') => line({ id: `h-20261202-${String(i).padStart(9, '0')}-${t}`, type: 'phase', op: 'new', at: '2026-12-02T00:00:00.000Z', by: t, ticket: t, from: 'build', to: 'build', note });
  const [a, b, c] = ['kit-20-aaa', 'kit-21-bbb', 'kit-22-ccc'], file = (t) => `${t}.jsonl`;
  const id = (t, i) => `h-20261202-${String(i).padStart(9, '0')}-${t}`;
  const whole4000 = (t) => Array.from({ length: N }, (_, i) => phase(t, i)).join('');
  const mainAt = (sha) => { setMainRefCache(undefined); mainRef(); setMainShaCache(sha); dropLogCache(); };
  for (const cut of [true, false]) {
    for (const t of [a, b, c]) { fs.rmSync(live(file(t)), { force: true }); fs.rmSync(path.join(committed, file(t)), { force: true }); }
    land({ [file(b)]: whole4000(b), [file(c)]: phase(c, 0) });
    const older = mainSha();
    engineRead(ask);
    // the older process has a and b to read; the newer one's main has a line more of b and of c
    fs.writeFileSync(live(file(a)), whole4000(a));
    fs.writeFileSync(live(file(b)), phase(b, 0));
    land({ [file(b)]: whole4000(b) + phase(b, N, 'newer'), [file(c)]: phase(c, 0) + phase(c, 1, 'newer') }, { pulled: false });
    const newer = mainSha(), asked = { ids: [id(b, N), id(c, 1)] };
    let nested = null;
    const sqliteCut = atCommits((n, when) => {
      if (n === 3 && when === 'after') { mainAt(newer); nested = engineRead(asked); mainAt(older); }
      if (cut && n === 6 && when === 'before') throw new Error('cut off');
    });
    mainAt(older);
    const r = engineRead(asked, { sqlite: sqliteCut });
    assert.deepEqual([nested?.path, nested?.records.size], ['index', 2], 'the newer process has both lines');
    if (cut) assert.equal(r.reason, 'error', 'the older one was cut off after it wrote b');
    else { dropLogCache(); assert.deepEqual([r.path, r.records.size], ['index', asked.ids.filter((x) => readLog().objects.has(x)).length], 'the older one answers as its own full replay does'); }
    mainAt(newer);
    const after = engineRead(asked);
    assert.deepEqual([after.path, after.records.size], ['index', 2], 'and the newer one has them still');
  }
  setMainRefCache(undefined);
  dropLogCache();
});

test('main moves between an older process\'s look and its read: it answers as its own full replay does', { skip: NO_INDEX }, () => {
  const [b, c] = ['kit-31-bbb', 'kit-32-ccc'], file = (t) => `${t}.jsonl`;
  const id = (t, i) => `h-20261202-${String(i).padStart(9, '0')}-${t}`;
  const phase = (t, i) => line({ id: id(t, i), type: 'phase', op: 'new', at: '2026-12-02T00:00:00.000Z', by: t, ticket: t, from: 'build', to: 'build' });
  const mainAt = (sha) => { setMainRefCache(undefined); mainRef(); setMainShaCache(sha); dropLogCache(); };
  land({ [file(b)]: phase(b, 0), [file(c)]: phase(c, 0) });
  const older = mainSha();
  indexed('named for the older commit');
  land({ [file(b)]: phase(b, 0) + phase(b, 1), [file(c)]: phase(c, 0) + phase(c, 1) }, { pulled: false });
  const newer = mainSha(), asked = { ids: [id(b, 1), id(c, 1)] };
  let nested = null;
  const between = { DatabaseSync: class extends sqlite.DatabaseSync { exec(q) { if (q === 'BEGIN' && !nested) { nested = {}; mainAt(newer); nested = engineRead(asked); mainAt(older); } super.exec(q); } } };
  mainAt(older);
  assert.equal(readLog().objects.has(id(b, 1)), false, 'the older one\'s full replay has neither line');
  dropLogCache();
  const read = (options) => { const r = engineRead(asked, options); return [r.path, r.records.size]; };
  assert.deepEqual(read({ sqlite: between }), ['index', 0], 'the older one, passed on the way');
  assert.deepEqual([nested.path, nested.records.size], ['index', 2], 'the newer one, which passed it');
  assert.deepEqual(read(), ['index', 0], 'the older one again');
  mainAt(newer);
  assert.deepEqual(read(), ['index', 2], 'the newer one again');
  setMainRefCache(undefined);
  dropLogCache();
});

test('several processes that find no index at once: each has the answer, and one index is left in use', { skip: NO_INDEX }, async () => {
  fs.rmSync(path.join(kitDir, 'run', 'cache', 'engine'), { recursive: true, force: true });
  const src = `process.argv[1] = ${JSON.stringify(process.argv[1])};
    await (await import(${JSON.stringify(path.join(lib, 'state.mjs'))})).init();
    const { engineRead } = await import(${JSON.stringify(path.join(lib, 'engine', 'index.mjs'))});
    const r = engineRead({ ids: [${JSON.stringify(QUESTION)}] });
    process.stdout.write(JSON.stringify([r.path, r.reason, r.records.get(${JSON.stringify(QUESTION)})]));`;
  const one = () => new Promise((done, fail) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', src, 'cli.mjs', 'answer'], { cwd: home, stdio: ['ignore', 'pipe', 'pipe'] });
    let got = '', err = '';
    c.stdout.on('data', (d) => { got += d; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('error', fail);
    c.on('close', (code) => (code === 0 ? done(JSON.parse(got)) : fail(new Error(err))));
  });
  const want = JSON.parse(JSON.stringify(replay().objects.get(QUESTION)));
  for (const [by, reason, record] of await Promise.all([one(), one(), one()])) {
    assert.ok(by === 'index' || reason === 'locked', `${by}: ${reason}`);
    same(record, want, by);
  }
  const engine = path.dirname(indexDir()), kept = fs.readdirSync(engine);
  indexed('after them all');
  assert.deepEqual(fs.readdirSync(engine), kept, 'the next read uses the one that is there');
});

test('the folder is 0700 and its files 0600, git tracks none of it, and an old kit\'s index goes after a day', { skip: NO_INDEX }, () => {
  const engine = path.join(kitDir, 'run', 'cache', 'engine');
  fs.rmSync(engine, { recursive: true, force: true });
  const old = (name, ms) => { fs.mkdirSync(path.join(engine, name), { recursive: true }); const p = path.join(engine, name, 'index.db'); fs.writeFileSync(p, ''); for (const x of [p, path.dirname(p)]) fs.utimesSync(x, new Date(Date.now() - ms), new Date(Date.now() - ms)); };
  old('0123456789abcdef-01234567', 25 * 3600000);
  old('fedcba9876543210-01234567', 3600000);
  old('someone-elses', 25 * 3600000);
  old('.gone-1-0123456789ab', 25 * 3600000); // set aside, and never removed
  const umask = process.umask(0);
  let held;
  try {
    indexed('made with no umask');
    git('add', '-A');
    assert.doesNotMatch(git('ls-files'), /index\.db/, 'git tracks no index');
    assert.match(git('check-ignore', path.relative(home, db())), /run\/cache\/engine\//);
    // -wal and -shm are there while someone reads
    held = new sqlite.DatabaseSync(db());
    held.exec('BEGIN');
    held.prepare('SELECT count(*) FROM files').get();
    say();
    indexed('with another reader');
    const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);
    assert.deepEqual([mode(engine), mode(indexDir())], ['700', '700']);
    assert.deepEqual(fs.readdirSync(indexDir()).sort().map((x) => `${x} ${mode(path.join(indexDir(), x))}`), ['index.db 600', 'index.db-shm 600', 'index.db-wal 600']);
  } finally { process.umask(umask); held?.close(); }
  assert.deepEqual(fs.readdirSync(engine).sort(), [path.basename(indexDir()), 'fedcba9876543210-01234567', 'someone-elses'].sort());
});

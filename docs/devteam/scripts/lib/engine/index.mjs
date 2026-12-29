/* imports start */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { asList } from '../state.mjs';
import { dieThrows } from '../base.mjs';
import { durableLogDir } from '../log.mjs';
import { firstLine } from '../reviews.mjs';
import { fold } from '../log.mjs';
import { gitBatch } from '../base.mjs';
import { gitTreeIds } from '../base.mjs';
import { isObj } from '../canvas-command.mjs';
import { isPlanFile } from '../log.mjs';
import { ladder } from '../links.mjs';
import { liveLogDir } from '../log.mjs';
import { loadSettings } from '../settings.mjs';
import { mainRef } from '../log.mjs';
import { mainSha } from '../log.mjs';
import { mergeLogText } from '../log-sync.mjs';
import { parseLines } from '../log.mjs';
import { plannerQuestionsOutside } from '../log-sync.mjs';
import { projectInRepo } from '../state.mjs';
import { projectRel } from '../state.mjs';
import { readLog } from '../log-sync.mjs';
import { runDir } from '../state.mjs';
import { setDieThrows } from '../base.mjs';
import { sha256 } from '../lens.mjs';
import { subjectKey } from '../threads.mjs';
import { threadLinesKitKey } from '../log-sync.mjs';
import { writerClass } from '../log.mjs';
/* imports end */
// The log's index (log-engine@1 §7, test/contracts/log-engine.md): run/cache/engine/<generation>/index.db, a
// cache that may be deleted at any time. It keeps every line the full replay accepts, by id, as the log has it,
// and a place in each log file to read on from; a record is made by the kit's own fold over its lines. engineRead
// is the one way in: it answers from the index, or by the full replay with the reason why.

// The WAL-reset fix: 3.51.3, and the two releases it was carried back to.
export function sqliteHasFix(version) {
  const [a, b, c] = String(version).split('.').map(Number);
  if (a !== 3 || !Number.isInteger(b) || !Number.isInteger(c)) return a > 3;
  return b > 51 || (b === 51 && c >= 3) || (b === 50 && c >= 7) || (b === 44 && c >= 6);
}
// node:sqlite, or null where this Node has none (before 22.5, or behind its flag). Its one warning, that it is
// experimental, would land in every command's output, so it alone is left out as it loads.
export function loadSqlite() {
  const emit = process.emitWarning;
  process.emitWarning = function (w, ...more) { if (!/^SQLite is an experimental/.test(String(w?.message ?? w))) emit.call(process, w, ...more); };
  try { return process.getBuiltinModule?.('node:sqlite') ?? null; } catch { return null; } finally { process.emitWarning = emit; }
}
// Why the index can't be used, as one of the contract's words (§9)
const noIndex = (reason) => Object.assign(new Error(`the log's index: ${reason}`), { indexReason: reason });
// (SQLite's codes: 1 is a table or a column that isn't there and 19 two rows with one key, which only damage does,
// as only it leaves a number too big for JavaScript)
const whyNoIndex = (e) => e?.indexReason ?? (e?.code === 'ERR_OUT_OF_RANGE' ? 'corrupt' : null) ?? ({ 1: 'corrupt', 5: 'locked', 6: 'locked', 11: 'corrupt', 19: 'corrupt', 26: 'corrupt' })[(e?.errcode ?? 0) & 255] ?? 'error';

const TABLES = `
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, stat TEXT NOT NULL, blob TEXT NOT NULL, kind TEXT NOT NULL, read INTEGER NOT NULL, lines INTEGER NOT NULL, hash TEXT NOT NULL, last TEXT NOT NULL, young TEXT NOT NULL, sum TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lines(file INTEGER NOT NULL, line INTEGER NOT NULL, off INTEGER NOT NULL, len INTEGER NOT NULL, own INTEGER, text TEXT NOT NULL, PRIMARY KEY(file, line)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS keys(key TEXT NOT NULL, file INTEGER NOT NULL, line INTEGER NOT NULL, PRIMARY KEY(key, file, line)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS keys_line ON keys(file, line);
CREATE TABLE IF NOT EXISTS sums(key TEXT PRIMARY KEY, n INTEGER NOT NULL, sum TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS main(one INTEGER PRIMARY KEY, sha TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS copies(root TEXT NOT NULL, name TEXT NOT NULL, stat TEXT NOT NULL, blob TEXT NOT NULL, PRIMARY KEY(root, name)) WITHOUT ROWID;
`;
const BATCH = 4000; // lines in one write transaction
const ROUNDS = 5; // looks at a log that keeps moving, before the full replay
const YOUNG_MS = 2000; // a file changed this recently can change again and keep its size and times
const KEEP_MS = 24 * 3600000; // another key's index, since it was last written

const engineDir = () => path.join(runDir, 'cache', 'engine');
// What decides which lines are accepted: the kit's code and schema, and the constitution's owner_only list, which a
// lesson's scope is held to. Another of either is another index.
const indexKey = () => sha256(`${threadLinesKitKey()}\0${JSON.stringify(ownerOnlyClasses())}`).slice(0, 16);
// A constitution that is no JSON ends a command that reads it. The full replay may not need to, so here that is an
// error like any other, and so are the settings where the full replay needs none (engineRead).
function ownerOnlyClasses() {
  const was = dieThrows;
  setDieThrows(true);
  try { return ladder().owner_only; } finally { setDieThrows(was); }
}
// An index's folder: its key, and a part of its own. A new index never takes an old one's path: a
// process still opening the old one would join its database to the new one's -wal.
const INDEX_DIR = /^[0-9a-f]{16}-[0-9a-f]{8}$/, GONE_DIR = /^\.gone-\d+-[0-9a-f]{12}$/;
const indexDirs = (is = INDEX_DIR) => { try { return fs.readdirSync(engineDir()).filter((d) => is.test(d)).sort(); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
// The index of this key, or null: the first by name, so two made at once come down to one
export function indexDir() {
  const key = `${indexKey()}-`, d = indexDirs().find((x) => x.startsWith(key));
  return d ? path.join(engineDir(), d) : null;
}

// Set aside whole, then removed: a process still in it keeps its own open files. What can't be removed now goes
// with the old ones, a day later.
function dropIndex(dir) {
  const to = path.join(engineDir(), `.gone-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  try { fs.renameSync(dir, to); } catch { return; }
  try { fs.rmSync(to, { recursive: true, force: true }); } catch {}
}
function openIndex(sqlite, used, build) {
  if (!sqlite?.DatabaseSync) throw noIndex('no-sqlite');
  let smoke;
  try {
    smoke = new sqlite.DatabaseSync(':memory:');
    const { v } = smoke.prepare('SELECT sqlite_version() AS v').get();
    if (!sqliteHasFix(v)) throw noIndex('old-sqlite');
    smoke.exec('CREATE TABLE t(k TEXT PRIMARY KEY, n INTEGER) WITHOUT ROWID; BEGIN IMMEDIATE;');
    smoke.prepare('INSERT INTO t VALUES(?, ?)').run('é\u{1F642}', 2 ** 40);
    smoke.exec('COMMIT');
    if (smoke.prepare('SELECT n FROM t WHERE k = ?').get('é\u{1F642}')?.n !== 2 ** 40) throw noIndex('smoke-failed');
  } catch (e) { throw e.indexReason ? e : noIndex('smoke-failed'); } finally { try { smoke?.close(); } catch {} }
  if (!indexDir()) {
    if (!build) throw noIndex('no-index-yet');
    fs.mkdirSync(path.dirname(engineDir()), { recursive: true });
    fs.mkdirSync(path.join(engineDir(), `${indexKey()}-${crypto.randomBytes(4).toString('hex')}`), { recursive: true, mode: 0o700 });
    for (const g of [...indexDirs(), ...indexDirs(GONE_DIR)]) {
      const at = Math.max(...['.', 'index.db', 'index.db-wal'].map((f) => fs.statSync(path.join(engineDir(), g, f), { throwIfNoEntry: false })?.mtimeMs ?? 0));
      if (Date.now() - at > KEEP_MS) dropIndex(path.join(engineDir(), g));
    }
  }
  const dir = (used.dir = indexDir()), file = path.join(dir, 'index.db');
  // SQLite gives its -wal and -shm files the mode of the database
  for (const d of [engineDir(), dir]) fs.chmodSync(d, 0o700);
  fs.closeSync(fs.openSync(file, 'a', 0o600));
  fs.chmodSync(file, 0o600);
  const db = new sqlite.DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 2000; PRAGMA trusted_schema = OFF; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -65536;');
    if (db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode !== 'wal') throw noIndex('smoke-failed');
    if (!db.prepare("SELECT 1 AS y FROM sqlite_master WHERE name = 'copies'").get()) db.exec(`BEGIN IMMEDIATE; ${TABLES} COMMIT;`);
  } catch (e) { try { db.close(); } catch {} throw e; }
  return db;
}

// ---- the log's files, as the full replay reads them ----
const NO_COPY = '-'; // no live copy, or no copy on main
const statOf = (s) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
const jsonl = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
// A plain file's bytes and stat, the same before and after the read; null when there is none
function bytesOf(p) {
  for (let i = 0; i < ROUNDS; i++) {
    let fd;
    try { fd = fs.openSync(p, 'r'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    try {
      const was = fs.fstatSync(fd);
      if (!was.isFile()) return null;
      const bytes = fs.readFileSync(fd);
      if (statOf(fs.fstatSync(fd)) === statOf(was) && bytes.length === was.size) return { bytes, stat: statOf(was), young: Date.now() - was.ctimeMs < YOUNG_MS };
    } finally { fs.closeSync(fd); }
  }
  throw noIndex('locked');
}
const statAt = (p) => { const s = fs.statSync(p, { throwIfNoEntry: false }); return s?.isFile() ? statOf(s) : null; };
// What the index follows: the live files (a planner's plan file is read from committed copies only) and main's
function survey(db) {
  const live = new Map(), dir = `${liveLogDir()}${path.sep}`;
  for (const f of jsonl(liveLogDir())) { if (isPlanFile(f)) continue; const s = statAt(dir + f); if (s) live.set(f, s); }
  const main = new Map();
  const sha = projectInRepo && mainRef() ? mainSha() : NO_COPY;
  // caught up at this very commit: its rows say what main has
  if (db.prepare('SELECT sha FROM main').get()?.sha === sha) return { live, sha, main: null };
  if (sha !== NO_COPY) {
    const ids = gitTreeIds(sha, [`${projectRel}/log`]);
    if (!ids) throw noIndex('error');
    const at = `${projectRel}/log/`;
    for (const [p, e] of ids) { const f = p.slice(at.length); if (e.type === 'blob' && f.endsWith('.jsonl') && !f.includes('/')) main.set(f, e.oid); }
  }
  return { live, sha, main };
}
// Main's text of a file ends in one newline whether or not its blob does (durableText)
const asMain = (b) => (b.length && b[b.length - 1] === 10 ? b : Buffer.concat([b, Buffer.from('\n')]));
// (one that git answers it hasn't is damage when its id is the index's own word: kept)
function blobsOf(oids, kept = false) {
  const got = gitBatch([...new Set(oids)]);
  const blobs = new Map();
  for (const id of oids) { const o = got?.get(id); if (o?.type !== 'blob') throw noIndex(got && kept ? 'corrupt' : 'error'); blobs.set(id, asMain(o.bytes)); }
  return blobs;
}
const startsAs = (whole, part) => part.length <= whole.length && (!part.length || part[part.length - 1] < 0x80) && whole.subarray(0, part.length).equals(part);
// Where each line of a live file starts, for a file whose text isn't the live copy's
function placesIn(live) {
  const at = new Map();
  for (let from = 0; from < live.length;) {
    const nl = live.indexOf(10, from), to = nl === -1 ? live.length : nl, text = live.toString('utf8', from, to);
    if (!at.has(text)) at.set(text, from);
    from = to + 1;
  }
  return at;
}
// One file as mergeLogText makes it of its live copy and main's, and which of them that is
function lineTextOf(live, main) {
  if (!main) return { kind: 'live', bytes: live ?? Buffer.alloc(0) };
  if (!live) return { kind: 'main', bytes: main };
  if (startsAs(live, main)) return { kind: 'live', bytes: live };
  if (startsAs(main, live)) return { kind: 'main', bytes: main, live };
  return { kind: 'mixed', bytes: Buffer.from(mergeLogText(live.toString('utf8'), main.toString('utf8'))), live };
}

// ---- catching up ----
// (a subject as JSON writes it: SQLite makes one text of two that differ only in half a letter)
const subjectIn = (k) => `subject:${JSON.stringify(k)}`;
const keysOf = (o) => [`id:${o.id}`, ...(o.type === 'thread' && isObj(o.subject) ? [subjectIn(subjectKey(o.subject))] : []), ...(o.type === 'goal' && o.op === 'new' && o.kind === 'upkeep' ? ['upkeep'] : [])];
const lineSum = (name, line, text) => crypto.createHash('sha256').update(`${name}\0${line}\0${text}`).digest('hex').slice(0, 32);
// A file's own row is read on from, and rows are cut by it, so it has a sum too. Not of its times or
// its last line, since a wrong one only has the file read again, nor of young, which matters for one clock tick.
const rowSum = (r) => sha256(JSON.stringify([r.name, r.blob, r.kind, r.read, r.lines, r.hash])).slice(0, 32);
const xor = (a, b) => { if (!/^[0-9a-f]{32}$/.test(a)) throw noIndex('corrupt'); return (BigInt(`0x${a}`) ^ BigInt(`0x${b}`)).toString(16).padStart(32, '0'); };

function indexWriter(db, sha, stats) {
  const q = Object.fromEntries(Object.entries({
    file: 'SELECT * FROM files WHERE name = ?',
    put: 'INSERT INTO files(name, stat, blob, kind, read, lines, hash, last, young, sum) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET stat = excluded.stat, blob = excluded.blob, kind = excluded.kind, read = excluded.read, lines = excluded.lines, hash = excluded.hash, last = excluded.last, young = excluded.young, sum = excluded.sum',
    past: 'SELECT k.key, k.line, l.text FROM keys k JOIN lines l ON l.file = k.file AND l.line = k.line WHERE k.file = ? AND k.line > ?',
    cutLines: 'DELETE FROM lines WHERE file = ? AND line > ?',
    cutKeys: 'DELETE FROM keys WHERE file = ? AND line > ?',
    line: 'INSERT INTO lines VALUES(?, ?, ?, ?, ?, ?)',
    key: 'INSERT INTO keys VALUES(?, ?, ?)',
    sum: 'SELECT n, sum FROM sums WHERE key = ?',
    setSum: 'INSERT INTO sums VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET n = excluded.n, sum = excluded.sum',
    cutSum: 'DELETE FROM sums WHERE key = ?',
    cutFile: 'DELETE FROM files WHERE id = ?',
    unname: 'DELETE FROM main WHERE sha <> ?',
  }).map(([k, s]) => [k, db.prepare(s)]));
  const putRow = (name, stat, blob, kind, read, lines, hash, last, young) => q.put.run(name, stat, blob, kind, read, lines, hash, last, young, rowSum({ name, blob, kind, read, lines, hash }));
  const sound = (row) => { if (row && row.sum !== rowSum(row)) throw noIndex('mismatch'); return row; };
  let open = false, held = 0;
  const sums = new Map();
  const count = (key, n, sum) => { const s = sums.get(key) ?? { n: 0, sum: '0'.repeat(32) }; sums.set(key, { n: s.n + n, sum: xor(s.sum, sum) }); };
  const w = {
    // another process may have named its own commit between two of these
    begin() { if (!open) { db.exec('BEGIN IMMEDIATE'); open = true; held = 0; q.unname.run(sha); } },
    commit() {
      if (!open) return;
      for (const [k, s] of sums) {
        const was = q.sum.get(k) ?? { n: 0, sum: '0'.repeat(32) };
        if (was.n + s.n <= 0) q.cutSum.run(k); else q.setSum.run(k, was.n + s.n, xor(was.sum, s.sum));
      }
      sums.clear();
      db.exec('COMMIT');
      open = false;
    },
    undo() { sums.clear(); if (open) { open = false; try { db.exec('ROLLBACK'); } catch {} } },
    // the rows past line n go, and their keys' sums with them
    cut(row, n) {
      for (const r of q.past.all(row.id, n)) count(r.key, -1, lineSum(row.name, r.line, r.text));
      q.cutKeys.run(row.id, n);
      q.cutLines.run(row.id, n);
    },
    remove(name) { w.begin(); const row = sound(q.file.get(name)); if (row) { w.cut(row, 0); q.cutFile.run(row.id); } },
    // The file name, now with these bytes: read on from where the index stopped when what it read is still how
    // they start, else again from the top.
    advance(name, { bytes, kind, live }, stat, blob, young) {
      w.begin();
      let row = sound(q.file.get(name));
      const h = crypto.createHash('sha256');
      let at = 0, n = 0, last = '', lastAt = -1;
      if (row && row.read <= bytes.length) {
        const tail = Buffer.from(row.last), had = bytes.subarray(0, row.read);
        if (had.subarray(Math.max(0, had.length - tail.length)).equals(tail) && h.update(had).copy().digest('hex') === row.hash) ({ read: at, lines: n, last } = row);
      }
      const hash = at || !row ? h : crypto.createHash('sha256');
      if (row) w.cut(row, n);
      else { putRow(name, '', blob, kind, 0, 0, '', '', ''); row = q.file.get(name); }
      const lastLine = () => (lastAt < 0 ? last : bytes.toString('utf8', lastAt, at));
      let places = null;
      const ownPlace = (from, text) => (kind === 'live' ? from : live ? (places ??= placesIn(live)).get(text) ?? null : null);
      const take = (from, to) => {
        const text = bytes.toString('utf8', from, to);
        if (!text.trim()) return;
        stats.parsed++;
        const o = parseLines(text, name, { validate: false, firstLine: n }).lines[0];
        if (!o) return;
        q.line.run(row.id, n, from, to - from, ownPlace(from, text), text);
        const sum = lineSum(name, n, text);
        for (const k of new Set(keysOf(o))) { q.key.run(k, row.id, n); count(k, 1, sum); }
      };
      for (let nl; (nl = bytes.indexOf(10, at)) !== -1;) {
        n++;
        take(at, nl);
        lastAt = at;
        hash.update(bytes.subarray(at, nl + 1));
        at = nl + 1;
        // a long file lands in parts, each with its place and no stat, so no reader takes it for whole. Another
        // process may go on from there, or read a last line with no newline, which leaves the place and gives the stat
        if (++held >= BATCH && at < bytes.length) { putRow(name, '', blob, kind, at, n, hash.copy().digest('hex'), lastLine(), ''); w.commit(); w.begin(); const r = q.file.get(name); if (r?.read !== at || r.stat !== '') throw noIndex('locked'); }
      }
      const read = at, lines = n, end = lastLine();
      // a last line with no newline is read as the full replay reads it, and read again next time
      if (at < bytes.length) { n++; take(at, bytes.length); }
      putRow(name, stat, blob, kind, read, lines, hash.digest('hex'), end, young);
      if (held >= BATCH) w.commit();
    },
  };
  return w;
}
// Which files the index has as they are now. One read while it was young is known by its bytes, not its times.
function indexBehind(db, view) {
  const have = new Map(db.prepare('SELECT name, stat, blob, young FROM files').all().map((r) => [r.name, r]));
  view.kept = !view.main;
  view.main ??= new Map([...have.values()].filter((r) => r.blob !== NO_COPY).map((r) => [r.name, r.blob]));
  const names = new Set([...view.live.keys(), ...view.main.keys()]);
  const grown = [];
  const same = (f, r) => {
    if (!r || r.stat !== (view.live.get(f) ?? NO_COPY) || r.blob !== (view.main.get(f) ?? NO_COPY)) return false;
    if (!r.young) return true;
    const now = bytesOf(path.join(liveLogDir(), f));
    if (!now || now.stat !== r.stat || sha256(now.bytes) !== r.young) return false;
    if (!now.young) grown.push(r);
    return true;
  };
  return { stale: [...names].filter((f) => !same(f, have.get(f))), gone: [...have.keys()].filter((f) => !names.has(f)), moved: db.prepare('SELECT sha FROM main').get()?.sha !== view.sha, grown };
}
function indexCatchUp(db, view, { stale, gone }, stats) {
  const w = indexWriter(db, view.sha, stats);
  const later = [];
  const rowOf = db.prepare('SELECT stat, blob, kind, read, hash FROM files WHERE name = ?');
  const one = (f, main) => {
    w.begin();
    const live = view.live.has(f) ? bytesOf(path.join(liveLogDir(), f)) : null;
    if (live) view.live.set(f, live.stat); else view.live.delete(f);
    const blob = view.main.get(f) ?? NO_COPY;
    if (!main && blob !== NO_COPY) {
      // a live file read whole that held all of main's copy still does when it starts as it did: main's isn't asked for
      const r = rowOf.get(f);
      if (!live || !r || r.stat === '' || r.kind !== 'live' || r.blob !== blob || r.read > live.bytes.length || sha256(live.bytes.subarray(0, r.read)) !== r.hash) return void later.push(f);
    }
    w.advance(f, lineTextOf(live?.bytes ?? null, main), live?.stat ?? NO_COPY, blob, live?.young ? sha256(live.bytes) : '');
  };
  try {
    for (const f of gone) w.remove(f);
    for (const f of stale) one(f, null);
    w.commit();
    const blobs = later.length ? blobsOf(later.map((f) => view.main.get(f)), view.kept) : null;
    for (const f of later) one(f, blobs.get(view.main.get(f)));
    w.begin();
    // named only when every file is as this commit has it: another process may have brought some to a newer one
    const have = new Map(db.prepare('SELECT name, blob FROM files').all().map((r) => [r.name, r.blob]));
    if ([...have].every(([f, blob]) => blob === (view.main.get(f) ?? NO_COPY)) && [...view.main.keys()].every((f) => have.has(f))) db.prepare('INSERT OR REPLACE INTO main VALUES(1, ?)').run(view.sha);
    w.commit();
  } catch (e) { w.undo(); throw e; }
}
// This checkout's own copies: each is main's or an earlier state of it (kept by its stat and main's blob), or
// changes nothing the full replay reads here; else the index doesn't have its lines.
function checkoutCopies(db, view) {
  const dir = durableLogDir(), names = jsonl(dir), at = `${dir}${path.sep}`;
  const known = new Map(db.prepare('SELECT name, stat, blob FROM copies WHERE root = ?').all(dir).map((r) => [r.name, r]));
  const inside = [], differ = [];
  for (const f of names) {
    const s = statAt(at + f), k = known.get(f), oid = view.main.get(f);
    if (!s || (k && oid && k.stat === s && k.blob === oid)) continue;
    const c = bytesOf(path.join(dir, f));
    if (!c) continue;
    if (oid && crypto.createHash(oid.length === 64 ? 'sha256' : 'sha1').update(`blob ${c.bytes.length}\0`).update(c.bytes).digest('hex') === oid) inside.push([f, c, oid]);
    else differ.push([f, c, oid]);
  }
  const blobs = blobsOf(differ.map(([, , oid]) => oid).filter(Boolean), view.kept);
  for (const [f, c, oid] of differ) {
    const main = oid ? blobs.get(oid).toString('utf8') : null, own = c.bytes.toString('utf8');
    if (main?.startsWith(own)) { inside.push([f, c, oid]); continue; }
    const live = isPlanFile(f) ? null : bytesOf(path.join(liveLogDir(), f))?.bytes.toString('utf8') ?? null;
    if (mergeLogText(live, own) !== mergeLogText(live, main)) return { ahead: true };
  }
  return { ahead: false, dir, inside: inside.filter(([, c]) => !c.young), first: !known.size };
}
// What a read worked out, kept for the next: a try, for one that isn't kept is worked out again.
function keepFound(db, { dir, inside, first }, grown) {
  if (!inside.length && !grown.length) return;
  try {
    db.exec('PRAGMA busy_timeout = 0; BEGIN IMMEDIATE');
    if (first) for (const { root } of db.prepare('SELECT DISTINCT root FROM copies').all()) if (!fs.existsSync(root)) db.prepare('DELETE FROM copies WHERE root = ?').run(root);
    const put = db.prepare('INSERT OR REPLACE INTO copies VALUES(?, ?, ?, ?)');
    for (const [f, c, oid] of inside) put.run(dir, f, c.stat, oid);
    const old = db.prepare("UPDATE files SET young = '' WHERE name = ? AND stat = ? AND young = ?");
    for (const r of grown) old.run(r.name, r.stat, r.young);
    db.exec('COMMIT');
  } catch { try { db.exec('ROLLBACK'); } catch {} }
  db.exec('PRAGMA busy_timeout = 2000');
}

// ---- reading ----
// Whether a live file is not as it was at the look, or is new since
const movedSince = (view) => { const now = new Set(jsonl(liveLogDir())); return [...view.live].some(([f, s]) => !now.has(f) || statAt(path.join(liveLogDir(), f)) !== s) || [...now].some((f) => !isPlanFile(f) && !view.live.has(f) && statAt(path.join(liveLogDir(), f))); };
// The accepted lines under each key, checked against the key's own sum and against the log's bytes
function lineReader(db, view) {
  // the names the full replay reads here, a live plan file's too, whose text it takes from the committed copies
  const seen = new Set([...jsonl(liveLogDir()), ...jsonl(durableLogDir())]);
  const rows = db.prepare('SELECT f.name, f.kind, f.blob, f.stat, k.line, l.off, l.len, l.own, l.text FROM keys k LEFT JOIN lines l ON l.file = k.file AND l.line = k.line LEFT JOIN files f ON f.id = k.file WHERE k.key = ?');
  const total = db.prepare('SELECT n, sum FROM sums WHERE key = ?');
  const texts = new Map(), fds = new Map();
  const small = (name, off, len) => {
    if (!fds.has(name)) fds.set(name, fs.openSync(path.join(liveLogDir(), name), 'r'));
    const b = Buffer.alloc(len);
    return b.subarray(0, fs.readSync(fds.get(name), b, 0, len, off));
  };
  // A file's whole text again, for a line main has and the live file doesn't
  const text = (r) => {
    if (!texts.has(r.name)) {
      const main = blobsOf([r.blob], view.kept).get(r.blob);
      texts.set(r.name, r.kind === 'main' ? main : lineTextOf(bytesOf(path.join(liveLogDir(), r.name))?.bytes ?? null, main).bytes);
    }
    return texts.get(r.name);
  };
  // Whether the log has this row's text where the row says: a few bytes of the live file, or else of the whole text.
  // A file whose text is the live copy's now is read by the place in that text, whatever its rows were read from.
  const liveHas = (r, at) => at !== null && view.live.has(r.name) && small(r.name, at, r.len).toString('utf8') === r.text;
  const placed = (r) => Number.isSafeInteger(r.off) && Number.isSafeInteger(r.len) && r.len <= r.text.length * 4 && (r.own === null || Number.isSafeInteger(r.own));
  const inLog = (r) => placed(r) && (r.kind === 'live' ? liveHas(r, r.off) : liveHas(r, r.own) || text(r).toString('utf8', r.off, r.off + r.len) === r.text);
  return {
    of(key, stats) {
      const got = rows.all(key), want = total.get(key) ?? { n: 0, sum: '0'.repeat(32) };
      let sum = '0'.repeat(32);
      for (const r of got) {
        if (typeof r.text !== 'string' || typeof r.name !== 'string') throw noIndex('mismatch');
        sum = xor(sum, lineSum(r.name, r.line, r.text));
      }
      if (got.length !== want.n || sum !== want.sum) throw noIndex('mismatch');
      const kept = [];
      for (const r of got) {
        if (!inLog(r)) throw noIndex('mismatch');
        // main has a file this checkout doesn't: the full replay here reads it after the pull
        if (!seen.has(r.name)) continue;
        const o = parseLines(r.text, r.name, { validate: false, firstLine: r.line }).lines[0];
        if (!o || !keysOf(o).includes(key)) throw noIndex('mismatch');
        stats.replayed++;
        kept.push(o);
      }
      return kept;
    },
    close() { for (const fd of fds.values()) fs.closeSync(fd); },
  };
}
// What a planner's question names, which plannerQuestionScope judges it by
const namedBy = (q) => [...asList(q.links).filter(isObj).map((l) => String(l.ref ?? '').replace(/^refs\/heads\//, '')).filter((r) => r.startsWith('ticket/')).map((r) => r.slice('ticket/'.length)), q.ticket, ...asList(q.blocks), q.goal].filter((x) => typeof x === 'string');
// The objects of the ids asked for, folded with every line they depend on: a thread's moves rest on the turns
// they name, a planner's question on the tickets and the goal it names, and so on until nothing new is named.
function foldOf(read, ask, stats) {
  const lines = new Map(), done = new Set();
  const add = (ls) => { for (const l of ls) lines.set(`${l.__file}\0${l.__line}`, l); };
  const asked = new Set(ask.ids);
  for (const k of ask.subjects) for (const l of read.of(subjectIn(k), stats)) asked.add(l.id);
  let next = [...asked];
  for (;;) {
    for (const id of next) {
      done.add(id);
      const ls = read.of(`id:${id}`, stats);
      const goal = ls.some((l) => l.type === 'goal');
      // a goal is judged with the whole fleet's holds and the answers it cites: the full replay's
      if (goal && asked.has(id)) throw noIndex('not-plain');
      add(goal ? ls.filter((l) => l.type !== 'goal' || l.op === 'new') : ls);
      if (goal && !done.has('upkeep\0')) { done.add('upkeep\0'); add(read.of('upkeep', stats)); }
    }
    const all = [...lines.values()].sort((a, b) => (a.__file < b.__file ? -1 : a.__file > b.__file ? 1 : a.__line - b.__line));
    const { objects, ignored } = fold(all);
    const names = new Set();
    // an Upkeep line may be its goal's second one, which the fold passes over
    for (const l of all) if (l.type === 'goal') names.add(l.id);
    for (const l of all) if (l.type === 'thread' && typeof l.made_in === 'string') names.add(l.made_in);
    for (const o of objects.values()) if (o.type === 'question' && writerClass(o.created_by) === 'planner') for (const n of namedBy(o)) names.add(n);
    next = [...names].filter((n) => !done.has(n));
    if (!next.length) { plannerQuestionsOutside(all, objects, ignored); return objects; }
  }
}
// What was asked for, of a fold's objects: the same from the index's as from the full replay's
const indexAnswer = (objects, ask) => ({
  records: new Map(ask.ids.filter((id) => objects.has(id)).map((id) => [id, objects.get(id)])),
  threads: new Map(ask.subjects.map((k) => [k, [...objects.values()].filter((o) => o.type === 'thread' && isObj(o.subject) && subjectKey(o.subject) === k)])),
});
function fromIndex(ask, sqlite, stats, used, build) {
  const db = openIndex(sqlite, used, build);
  try {
    // No commit is named until a first build is whole, nor for the moment a catch-up takes from one commit to the
    // next. In that moment a whole index is passed over: the answer is as right, and slower.
    if (!build && !db.prepare('SELECT sha FROM main').get()) throw noIndex('no-index-yet');
    for (let round = 0; round < ROUNDS; round++) {
      const view = survey(db);
      let work, copies = null, read = null;
      db.exec('BEGIN');
      try {
        work = indexBehind(db, view);
        // named for this commit at the look and not now: main's files, taken from the rows, are another commit's
        if (view.kept && work.moved) continue;
        if (!work.stale.length && !work.gone.length && !work.moved) {
          copies = checkoutCopies(db, view);
          // a save copies the checkout's longer text into the live file: the copies were judged by that, the rows weren't
          if (movedSince(view)) continue;
          if (copies.ahead) throw noIndex('checkout-ahead');
          read = lineReader(db, view);
          return indexAnswer(foldOf(read, ask, stats), ask);
        }
      } catch (e) {
        // the log moved under the read: look again, and only one that stood still is a mismatch
        if (e.indexReason !== 'mismatch' || !movedSince(view)) throw e;
        continue;
      } finally { read?.close(); try { db.exec('COMMIT'); } catch {} if (copies?.inside) keepFound(db, copies, work.grown); }
      indexCatchUp(db, view, work, stats);
    }
    throw noIndex('locked');
  } finally { try { db.close(); } catch {} }
}
// The records of these ids, and the threads on these subjects (subjectKey), as the full replay gives them:
// { records: Map of id to object (one that isn't there is left out), threads: Map of subject to objects in the
// order they were made, path: 'index' | 'full', reason, stats: { parsed, replayed } }. On path 'full' reason says why,
// in the contract's words, and the records are the process's own fold (readLog): a caller that needs the log as
// it is now, and may have folded before, drops that first (dropLogCache).
// build: false reads only an index that has been built once, since building takes longer than the full replay.
export function engineRead({ ids = [], subjects = [] } = {}, { sqlite = loadSqlite(), build = true } = {}) {
  // The full replay of a project in a repo needs the settings: what they refuse is refused here as there, thrown or
  // said, and never taken for an index that failed.
  if (projectInRepo) loadSettings();
  const ask = { ids: [...new Set(ids)], subjects: [...new Set(subjects)] };
  const stats = { parsed: 0, replayed: 0 }, used = { dir: null };
  let reason;
  try { return { ...fromIndex(ask, sqlite, stats, used, build), path: 'index', reason: null, stats }; } catch (e) { reason = whyNoIndex(e); }
  if (used.dir && (reason === 'corrupt' || reason === 'mismatch')) dropIndex(used.dir);
  return { ...indexAnswer(readLog().objects, ask), path: 'full', reason, stats };
}
// Builds the index, or brings it up to the log, for the next read: after a command's reply, so nobody waits for it.
export function buildIndex() {
  const used = { dir: null };
  try { fromIndex({ ids: [], subjects: [] }, loadSqlite(), { parsed: 0, replayed: 0 }, used, true); } catch (e) {
    if (used.dir && ['corrupt', 'mismatch'].includes(whyNoIndex(e))) dropIndex(used.dir);
  }
}

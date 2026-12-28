// The error loop's measure (errors@1, test/contracts/errors.md §11): how many of the ten kinds of failure of the kit
// itself reach a finding. Prints one whole number and exits 0; when it can't tell, it says why and exits 1, with no
// number. It opens no browser, and takes under a minute.
//   node test/errors-measure.mjs         the number
//   node test/errors-measure.mjs --why   and on stderr, a line a kind: what it still lacks
//   node test/errors-measure.mjs --all   makes every error, whatever the browser tests say (for whoever builds a part)
// A kind counts when all of this holds:
//   1. its browser test is there, by the name below, and is not skipped (CI runs it);
//   2. the error is made where real use makes it: for a page's kinds, the page's own module (errors.ts), run here with
//      a stand-in window; for the others, a real request to a real server;
//   3. a started dashboard keeps it, and the errors sensor's poll writes its observation.
// Not yet: that a page error's frames map back to the kit's own files. No build has maps until kit-2144; kit-2146 adds
// the small stand-in build here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BROWSER_TESTS = 'test/errors-browser.test.mjs';
export const PAGE_MODULE = 'apps/dashboard/src/shared/errors.ts';
const named = (kind) => `errors@1 ${kind}: reaches a finding in a real browser`;
// by: what makes it, the page's module or the server; null for a kind a later milestone measures
export const KINDS = [
  { kind: 'page-error', milestone: 1, by: 'page', test: named('page-error') },
  { kind: 'unhandled-rejection', milestone: 1, by: 'page', test: named('unhandled-rejection') },
  { kind: 'failed-read', milestone: 1, by: 'page', test: named('failed-read') },
  { kind: 'gateway', milestone: 1, by: 'page', test: named('gateway') },
  { kind: 'failed-send', milestone: 1, by: 'server', test: named('failed-send') },
  { kind: 'server-error', milestone: 1, by: 'server', test: named('server-error') },
  { kind: 'upstream-pr', milestone: 2, by: null },
  { kind: 'command', milestone: 3, by: null },
  { kind: 'background-job', milestone: 3, by: null },
  { kind: 'kit-load', milestone: 3, by: null },
];
// The names of the tests a file runs: each test('…') at the start of a line, but one whose options, all that stands
// before its function, say skip or todo outright: true, or a text. A condition counts, since it holds in CI. A text and
// a comment are stepped over whole, so one that says => or function doesn't end the options.
const COMMENT = String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`;
const OPTIONS = new RegExp(String.raw`^(?:(['"\x60])(?:\\.|(?!\1)[^\\])*\1|${COMMENT}|(?!=>|\bfunction\b)[\s\S])*`);
const TEXT_OR_COMMENT = new RegExp(String.raw`(['"\x60])(?:\\.|(?!\1)[^\\])*\1|${COMMENT}`, 'g');
const SKIPPED = /(?<![\w$'"])(['"]?)(?:skip|todo)\1\s*:\s*(?:true|(['"`])(?:\\.|(?!\2)[^\\])+\2)\s*[,}]/;
export function testNames(text) {
  const names = new Set();
  for (const part of text.split(/^(?=test\()/m)) {
    const m = /^test\((['"`])((?:(?!\1)[^\\\n])+)\1\s*,/.exec(part);
    if (m && !SKIPPED.test(OPTIONS.exec(part.slice(m[0].length))[0].replace(TEXT_OR_COMMENT, (x, quote) => (quote ? x : ' ')))) names.add(m[2]);
  }
  return names;
}
// What each kind lacks, or null when it counts. tests: the names there are; found: the kinds whose error, made here,
// ended as an observation (null when none was made)
export function lacks(tests, found) {
  return KINDS.map((k) => [k.kind, !k.by ? `measured from milestone ${k.milestone}` : !tests.has(k.test) ? `no test named "${k.test}" in ${BROWSER_TESTS}` : !found?.has(k.kind) ? 'the error made here became no observation' : null]);
}
// The fingerprints of the errors a server kept, by kind: errors are the lines of its file, sends its failed sends. A
// line that is not a finding (a warning) gives none. E is failures.mjs.
export function kept(E, errors, sends) {
  const by = new Map();
  const add = (kind, fp) => { if (fp) by.set(kind, [...(by.get(kind) ?? []), fp]); };
  for (const r of errors) if (E.errorLevel(r) === 'error') add(r.kind, E.errorFingerprint(r));
  for (const r of sends) if (E.failedSendLevel(r) === 'error') add('failed-send', E.failedSendFingerprint(r, 'dashboard'));
  return by;
}
// the kinds with a kept fingerprint that the sensor made an observation of, by the log's text
export function reached(by, log) {
  const keys = [];
  for (const l of log.split('\n')) { try { const o = JSON.parse(l); if (o.type === 'observation' && String(o.source_key).startsWith('sensor:kit-errors:')) keys.push(o.source_key); } catch {} }
  return new Set([...by].filter(([, fps]) => fps.some((fp) => keys.some((x) => x.endsWith(`:${fp}`)))).map(([kind]) => kind));
}
// The kinds found, when the last poll can tell that the others were not: it throws when that poll was stopped, did not
// start, failed or was skipped. A failed run of the sensor exits 0 too: only its own ok says it worked. The kit having no sensor of kind errors yet is an answer.
export function told(found, { code, signal, said }) {
  if ((code === 0 && /^kit-errors: ok\b/m.test(said)) || /sensors\.kit-errors: kind is one of /.test(said)) return found;
  throw new Error(`the poll ${signal ? `was stopped (${signal})` : code === null ? 'did not start' : `failed (exit ${code})`}: ${said.slice(-300)}`);
}

// the versions of Node that run TypeScript as it is
export function runsTypeScript(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > 23 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18);
}

const LIMIT_MS = 50000;
// Each kind's error made for real on one started dashboard, then the sensor's poll: the kinds that became observations.
// sensor: its entry in the settings (a test gives one that can't work). By the deadline it has its answer or throws;
// what it started is stopped first.
export async function made(kinds, { say = () => {}, deadline = Date.now() + LIMIT_MS, sensor = { kind: 'errors', hub: true, link: 'devteam-kit' } } = {}) {
  const K = await import('./lib/kit.mjs');
  const E = await import(pathToFileURL(path.join(root, 'docs/devteam/scripts/lib/failures.mjs')).href);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'errors-measure-'));
  let dash = null;
  try {
    const home = path.join(base, 'home');
    fs.mkdirSync(home);
    const project = K.bareProject(base, 'measured');
    const settings = path.join(project, 'docs/devteam/project/settings.md');
    const text = fs.readFileSync(settings, 'utf8');
    const block = /```json devteam\s*\n([\s\S]*?)\n```/;
    const s = JSON.parse(block.exec(text)[1]);
    s.links = { ...s.links, 'devteam-kit': { kind: 'repo', title: 'the kit', remote: 'sanctuarycomputer/devteam', for: ['all'] } };
    s.sensors = { ...s.sensors, 'kit-errors': sensor };
    fs.writeFileSync(settings, text.replace(block, () => `\`\`\`json devteam\n${JSON.stringify(s, null, 2)}\n\`\`\``));
    // an origin that isn't there, for the send whose command fails
    execFileSync('git', ['remote', 'add', 'origin', path.join(base, 'gone.git')], { cwd: project });
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^DEVTEAM_/.test(k) || k === 'DEVTEAM_TEST_SHARED_TMP')), HOME: home, DEVTEAM_BOX: 'off', DEVTEAM_MEMORY_RECORD: 'off', DEVTEAM_HUB_PORT: String(K.PORTS + 50) };
    const left = () => Math.max(1000, deadline - Date.now());
    let port;
    for (let tries = 1; ; tries++) {
      port = await K.freePort();
      dash = K.startDashboard(project, env, ['--port', String(port)]);
      const ended = () => dash.p.exitCode !== null || dash.p.signalCode !== null;
      while (!/dashboard on http/.test(dash.out()) && !ended() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      if (/dashboard on http/.test(dash.out())) break;
      if (!ended()) throw new Error('the dashboard did not start in time');
      await dash.stop();
      if (!/EADDRINUSE/.test(dash.out()) || tries >= 5) throw new Error(`the dashboard ended: ${dash.out().slice(-300)}`);
    }
    const at = `http://127.0.0.1:${port}`;
    const own = { origin: at, 'content-type': 'application/json' };
    if (kinds.some((k) => k.by === 'page')) await pageErrors(at, own, say, left);
    // a real send whose command fails: a check of an origin that isn't there
    await fetch(`${at}/api/fleet-check`, { method: 'POST', headers: own, body: '{}', signal: AbortSignal.timeout(left()) }).then((r) => say(`failed-send: the dashboard answered ${r.status}`));
    // a request to a route that throws: git refuses a NUL in a path
    await fetch(`${at}/api/file?path=a%00b`, { signal: AbortSignal.timeout(left()) }).then((r) => say(`server-error: the dashboard answered ${r.status}`));
    const run = path.join(project, 'docs/devteam/run');
    const poll = () => new Promise((resolve) => {
      const p = spawn(process.execPath, [path.join(project, 'docs/devteam/scripts/devteam.mjs'), 'sensor', 'poll', '--name', 'kit-errors'], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: left() });
      let o = '';
      p.stdout.on('data', (b) => { o += b; });
      p.stderr.on('data', (b) => { o += b; });
      p.on('error', () => resolve({ code: null, signal: null, said: o.trim().slice(-300) }));
      p.on('close', (code, signal) => resolve({ code, signal, said: o.trim() }));
    });
    const logs = path.join(run, 'log');
    const log = () => (fs.existsSync(logs) ? fs.readdirSync(logs) : []).filter((f) => f.endsWith('.jsonl')).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('\n');
    const sends = path.join(run, 'action-failures.jsonl');
    // no poll before each kind asked for has its line, but for a last look (a kind may never get one)
    const look = Math.min(Date.now() + 10000, deadline - 30000);
    for (let polls = 0; ;) {
      const by = kept(E, E.readErrors(path.join(run, 'sensors/.errors.jsonl')), fs.existsSync(sends) ? fs.readFileSync(sends, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
      if (kinds.every((k) => by.has(k.kind)) || polls || Date.now() > look) {
        const p = await poll();
        polls++;
        const found = reached(by, log());
        if (kinds.every((k) => found.has(k.kind))) return found;
        if (polls >= 3 || Date.now() > deadline - 5000) {
          for (const k of kinds) if (!found.has(k.kind)) say(`${k.kind}: ${by.has(k.kind) ? 'its line is kept, and the poll wrote no observation for it' : 'no line was kept'}`);
          say(`the poll said: ${p.said.slice(-600)}`);
          return told(found, p);
        }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  } finally {
    await dash?.stop();
    fs.rmSync(base, { recursive: true, force: true });
  }
}
// The page's module, run as the dashboard's page runs it, in a stand-in window whose reads fail as each kind needs
async function pageErrors(at, own, say, left) {
  const file = path.join(root, PAGE_MODULE);
  if (!fs.existsSync(file)) return say(`the page's kinds: no ${PAGE_MODULE}`);
  if (!runsTypeScript(process.versions.node)) throw new Error(`Node ${process.versions.node} can't run ${PAGE_MODULE}: run this with Node 22.18 or later (of 23, 23.6)`);
  const win = new EventTarget();
  const store = new Map();
  const answers = {
    '/api/recent': () => new Response('{"error":"made by the measure"}', { status: 500, headers: { 'content-type': 'application/json' } }),
    '/api/threads': () => new Response('made by the measure', { status: 503, headers: { 'x-devteam-why': 'state-unreadable' } }),
  };
  Object.assign(win, {
    fetch: async (to, init = {}) => { const u = new URL(to, `${at}/`); return answers[u.pathname]?.() ?? fetch(u, { signal: AbortSignal.timeout(left()), ...init, headers: { ...init.headers, ...own } }); },
    location: new URL(`${at}/#overview`), navigator: { onLine: true },
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } },
    document: Object.assign(new EventTarget(), { visibilityState: 'visible', scripts: [], querySelectorAll: () => [] }), console,
  });
  win.window = win;
  for (const k of ['window', 'document', 'location', 'navigator', 'sessionStorage']) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
  await import(pathToFileURL(file).href);
  const tell = (type, more) => win.dispatchEvent(Object.assign(new Event(type), more));
  tell('error', { error: new TypeError("Cannot read properties of undefined (reading 'title')"), message: 'Uncaught TypeError' });
  tell('unhandledrejection', { reason: new RangeError('Invalid array length') });
  for (const p of Object.keys(answers)) await win.fetch(p).catch(() => {});
  // the module's reports go out on their own: a moment for them to arrive
  await new Promise((r) => setTimeout(r, 1500));
}

async function main(args) {
  const say = args.includes('--why') || args.includes('--all') ? (l) => process.stderr.write(`${l}\n`) : () => {};
  const file = path.join(root, BROWSER_TESTS);
  const tests = testNames(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  const kinds = KINDS.filter((k) => k.by && (args.includes('--all') || tests.has(k.test)));
  const found = kinds.length ? await made(kinds, { say }) : null;
  const all = lacks(tests, found);
  for (const [kind, why] of all) say(`${kind}: ${why ?? 'counts'}`);
  process.stdout.write(`${all.filter(([, why]) => why === null).length}\n`);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // its own work is done or it is not: nothing it started keeps it here
  main(process.argv.slice(2)).then(() => process.exit(0), (e) => { process.stderr.write(`errors-measure: ${e?.message ?? e}\n`); process.exit(1); });
}

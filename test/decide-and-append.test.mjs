// decideAndAppend of log-engine@1 (lib/engine/guard.mjs; test/contracts/log-engine.md §4): a decision is made again
// when what it rests on moved between its read and its write, and only then; a busy log delays it and never starves
// it; and it says what it saved. Each case is one process of the kit, and what lands meanwhile lands from inside its
// read, once the read is done: always after the look at the log's ends, always before the write.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fleetFixture } from './lib/kit.mjs';
import { kitProbe } from './lib/kit-code.mjs';
import { shapeErrors } from './lib/log-engine-fake.mjs';

const SUP = { DEVTEAM_ROLE: 'supervisor' };
let F, PROBE, RUN, LOG;
const CASES = `
  const note = (detail, more = {}) => ({ type: 'observation', source: 'supervisor', subject: 'project', kind: 'note', detail, ...more });
  const month = nowIso().slice(0, 7), base = process.env.BASE, artifact = path.join(base, 'artifact.json');
  let k = 0;
  // a line another process saved, on disk whole, in another writer's file
  const landed = (detail, file = path.join(runDir, 'log', 'owner-' + month + '.jsonl'), subject = 'project') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify({ v: 1, id: 'o-20260101-' + String(process.pid % 1000).padStart(3, '0') + String(++k).padStart(6, '0') + '-owner', type: 'observation', op: 'new', at: nowIso(), by: 'owner', channel: 'cli', source: 'owner', subject, kind: 'note', detail }) + '\\n'); };
  const text = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  const lineCount = () => fs.readdirSync(path.join(runDir, 'log')).filter((f) => f.endsWith('.jsonl')).reduce((n, f) => n + text(path.join(runDir, 'log', f)).split('\\n').length - 1, 0);
  const hold = () => { const d = path.join(runDir, 'log-guard'); const n = Math.max(0, ...fs.readdirSync(d).filter((f) => /^[0-9]+$/.test(f)).map(Number)); return fs.existsSync(path.join(d, n + '.free')) ? null : JSON.parse(text(path.join(d, String(n)))); };
  // one decision: during(n) runs at the end of its nth read; over: other parts; t: what is added to the time since boot
  function decide(during, over = {}) {
    const t = { up: 0, now: 0 }, seen = { reads: 0, holds: [], calls: [] };
    const io = { ...guardMachine, up: () => guardMachine.up() + t.up, now: () => Date.now() + t.now };
    const before = lineCount();
    const { io: own, ...parts } = typeof over === 'function' ? over(t) : over;
    Object.assign(io, own);
    let r;
    try {
      r = decideAndAppend({
        outside: () => [spawnSync('git', ['rev-parse', 'origin/main'], { cwd: mainRoot, encoding: 'utf8' }).stdout.trim(), text(path.join(kitDir, 'project', 'settings.md')), text(artifact)].join('|'),
        read: () => { seen.reads++; const h = hold(); seen.holds.push(h && h.long); const n = logObjects('observation').length; during?.(seen.reads, t); return { state: { n }, path: 'full', reason: 'no-index-yet' }; },
        check: (state) => ({ from: state.n }),
        watch: (l) => l.detail === 'watched',
        lines: (d, now, unchecked) => { seen.calls.push([d.from, unchecked]); return [note('decided')]; },
        by: 'supervisor', ...parts,
      }, io);
    } catch (e) { return { threw: e.message, code: e.code ?? null, cause: e.cause?.code ?? null, ...seen, added: lineCount() - before, inside: hold() !== null }; }
    return { rounds: r.rounds, path: r.path, reason: r.reason, written: r.written.map((l) => l.detail), missing: (r.missing ?? []).map((l) => (Array.isArray(l) ? l[0] : l).detail), why: r.why, ...seen, added: lineCount() - before, inside: hold() !== null };
  }
  // the guard held by a live process until 300 s have gone by for the waiter
  // (a wait is 5.001 s: the machine's uptime is a decimal, and one near 128 s plus 20 less itself can come to under 20)
  function heldBy(over) {
    const d = path.join(runDir, 'log-guard'), n = Math.max(...fs.readdirSync(d).filter((f) => /^[0-9]+$/.test(f)).map(Number)) + 1;
    fs.writeFileSync(path.join(d, String(n)), JSON.stringify({ v: 1, ...guardMachine.me(), up: guardMachine.up(), token: 't', at: nowIso(), command: 'kit', long: false }));
    const free = () => fs.writeFileSync(path.join(d, n + '.free'), '');
    let waited = 0;
    try { return { ...decide(null, (t) => ({ ...over, io: { wait: () => { t.up += 5.001; waited += 5; if (waited >= 300) free(); } } })), waited }; } finally { free(); }
  }
  // what fn left in the timings: the outcome of each hold
  const timed = (fn) => { const f = path.join(runDir, 'cache', 'saves.jsonl'), n = text(f).length; const r = fn(); return { ...r, outcomes: text(f).slice(n).trim().split('\\n').map((l) => JSON.parse(l)).filter((l) => l.part === 'guard').map((l) => l.outcome) }; };
  const alone = () => { try { appendLog(note('alone'), 'supervisor'); return null; } catch (e) { return e.code ?? e.message; } };
  // what the last hold's process should have let go, by hand, so a case that fails leaves nothing to the next
  const letGo = () => { const d = path.join(runDir, 'log-guard'), n = Math.max(...fs.readdirSync(d).filter((f) => /^[0-9]+$/.test(f)).map(Number)); if (hold()) fs.writeFileSync(path.join(d, n + '.free'), ''); };
  // fn, with letting go failing the first so many times it is tried
  const noFree = (times, fn) => { const l = fs.linkSync; let failed = 0; fs.linkSync = (a, b) => { if (failed < times && String(b).endsWith('.free') && !fs.existsSync(b)) { failed++; throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); } return l(a, b); }; try { return fn(); } finally { fs.linkSync = l; if (times !== 1) letGo(); } };
  const git = (...a) => { const r = spawnSync('git', a, { cwd: mainRoot, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
  const once = (f) => (n, t) => { if (n === 1) f(t); };
  const CASES = {
    still: () => decide(),
    line: () => { const n = logObjects('observation').length; const r = decide(once(() => landed('watched'))); return { ...r, was: n }; },
    outsideFile: () => decide(once(() => landed('watched', path.join(runDir, 'log', 'outside', 'ci.jsonl')))),
    planFile: () => decide(once(() => landed('watched', path.join(kitDir, 'project', 'log', 'plan-x.jsonl')))),
    folds: () => { const f = path.join(base, 'folds'); process.env.DEVTEAM_TEST_FOLD_TRACE = f; const count = () => text(f).split('\\n').length - 1; const at = []; const line = (d) => ({ ...note(d), get subject() { logObjects('observation'); at.push(count()); return 'project'; } });
      const r = decide(null, { lines: () => { at.push(count()); return [line('first'), line('second')]; } }); delete process.env.DEVTEAM_TEST_FOLD_TRACE; return { ...r, at }; },
    heldLong: () => heldBy({ keepWaiting: true }),
    heldShort: () => heldBy({}),
    freeOnce: () => { try { return noFree(1, () => decide()); } finally { letGo(); } },
    freeTwice: () => { let waited = 0; return noFree(2, () => { alone(); const left = hold() !== null; return { ...decide(null, (t) => ({ keepWaiting: true, io: { wait: () => { t.up += 5; waited += 5; if (waited > 300) throw new Error('it waits for itself'); } } })), waited, left }; }); },
    freeLater: async () => { const left = noFree(1, () => { alone(); return hold() !== null; }); let n = 0; while (hold() !== null && n++ < 200) await new Promise((r) => setTimeout(r, 50)); const freed = hold() === null; letGo(); return { left, freed }; },
    freeFails: () => noFree(Infinity, () => { const threw = alone(); return { ...decide(null, (t) => ({ io: { wait: () => { t.up += 5; } } })), aloneThrew: threw }; }),
    unrelated: () => decide(once(() => landed('something else'))),
    main: () => decide(once(() => { git('commit', '-q', '--allow-empty', '-m', 'another'); git('push', '-q', 'origin', 'HEAD:main'); })),
    // the owner's lower ceiling and a link's new entry reach main meanwhile: the trust ladder is made of the settings,
    // and kept, and so is when main last changed a link's entry
    ceiling: () => { const f = path.join(kitDir, 'project', 'settings.md'), was = text(f), first = ladder().classes['new-feature'].ceiling, linked = [];
      const land = (t) => { fs.writeFileSync(f, t); git('add', '-f', f); git('commit', '-q', '-m', 'settings'); git('push', '-q', 'origin', 'HEAD:main'); git('fetch', '-q', 'origin'); };
      try { return { ...decide(once(() => { ladder(); linkChangedOnMain('newly-linked'); land(was.replace(/"autonomy_ceilings": *[{][^}]*[}],?/, '').replace(/"links": *[{]/, '"links": { "newly-linked": { "path": "links/newly-linked" },').replace(/json devteam([^{]*)[{]/, (m) => m + ' "autonomy_ceilings": { "new-feature": 1 },' + (/"links": *[{]/.test(was) ? '' : ' "links": { "newly-linked": { "path": "links/newly-linked" } },'))); }), { check: () => { linked.push(linkChangedOnMain('newly-linked') !== null); return { from: ladder().classes['new-feature'].ceiling }; } }), first, linked }; } finally { land(was); } },
    // another machine's line reaches main, and this checkout fetches it; what decides asks the kit for main
    mainLine: () => { const n = logObjects('observation').length, commits = []; const r = decide(once(() => {
      mainLog(); // kept from here on
      const c = path.join(base, 'elsewhere'), url = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: mainRoot, encoding: 'utf8' }).stdout.trim();
      git('clone', '-q', '-b', 'main', url, c);
      landed('watched', path.join(c, path.relative(mainRoot, kitDir), 'project', 'log', 'owner-' + month + '.jsonl'));
      git('-C', c, 'add', '-A', '-f'); git('-C', c, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'log'); git('-C', c, 'push', '-q', 'origin', 'HEAD:main'); git('fetch', '-q', 'origin');
    }), { outside: () => String(mainSha()), check: (s) => { commits.push(spawnSync('git', ['rev-parse', 'origin/main'], { cwd: mainRoot, encoding: 'utf8' }).stdout.trim() === mainSha(), JSON.stringify(mainLog()).length); return { from: s.n }; } }); return { ...r, was: n, commits }; },
    settingsRead: () => { const f = path.join(kitDir, 'project', 'settings.md'), was = text(f); try { return decide(once(() => fs.writeFileSync(f, was.replace(/"stale_after_minutes": *[0-9]+,?/, '').replace(/json devteam([^{]*)[{]/, 'json devteam$1{ "stale_after_minutes": 777,'))), { check: () => ({ from: loadSettings().stale_after_minutes }) }); } finally { fs.writeFileSync(f, was); } },
    // the same edit, seen by a look outside that asks the kit for the setting
    settingsLook: () => { const f = path.join(kitDir, 'project', 'settings.md'), was = text(f); try { return decide(once(() => fs.writeFileSync(f, was.replace(/"stale_after_minutes": *[0-9]+,?/, '').replace(/json devteam([^{]*)[{]/, 'json devteam$1{ "stale_after_minutes": 778,'))), { outside: () => String(loadSettings().stale_after_minutes) }); } finally { fs.writeFileSync(f, was); } },
    settings: () => decide(once(() => fs.appendFileSync(path.join(kitDir, 'project', 'settings.md'), '\\n'))),
    artifact: () => decide(once(() => fs.writeFileSync(artifact, '{"version":2}'))),
    replaced: () => decide(once(() => { const f = path.join(runDir, 'log', 'owner-' + month + '.jsonl'); fs.writeFileSync(f + '.x', text(f)); fs.renameSync(f + '.x', f); })),
    deadline: () => { const by = Date.now() + 60000; return decide(once((t) => { t.now = 61000; }), { lines: (d, now) => { if (now >= by) die('its deadline has passed'); return [note('decided')]; } }); },
    busy3: () => decide((n) => { if (n <= 3) landed('watched'); }),
    busy4: () => decide(() => landed('watched')),
    // 80 s are added to the machine's own clock, which runs on while the log is read: 10 s of room under the limit of 90 s
    long80: () => decide((n, t) => { if (n <= 3) landed('watched'); else t.up += 80; }),
    // 88 s on a clock that stands still but for them, so a slow machine adds nothing and a limit 5 s lower fails it
    long88: () => { const at = guardMachine.up(); return decide((n, t) => { if (n <= 3) landed('watched'); else t.up += 88; }, (t) => ({ io: { up: () => at + t.up } })); },
    long90: () => decide((n, t) => { if (n <= 3) landed('watched'); else t.up += 90.001; }),
    moving: () => decide((n) => { landed('watched'); fs.writeFileSync(artifact, String(n)); }),
    acted: () => decide((n) => { landed('watched'); fs.writeFileSync(artifact, 'a' + n); }, { keepWaiting: true }),
    refused: () => decide(null, { check: () => die('not now') }),
    badFirst: () => timed(() => decide(null, { lines: () => [{ ...note('x'), nonsense: 1 }, note('second')] })),
    badSecond: () => timed(() => decide(null, { lines: () => [note('first'), { ...note('second'), nonsense: 1 }, note('third')] })),
    none: () => decide(null, { lines: () => [] }),
    two: () => decide(null, { lines: () => [note('first'), [note('second'), 'supervisor']] }),
    lostFirst: () => timed(() => decide(null, (t) => ({ lines: () => { t.up += 31; return [note('decided')]; } }))),
    lostSecond: () => timed(() => decide(null, (t) => ({ lines: () => [note('first'), { ...note('second'), get subject() { t.up += 31; return 'project'; } }] }))),
    lostAlone: () => timed(() => { const { up } = guardMachine; let said = null; setDieThrows(true); try { appendLog(note('part two'), 'supervisor', { unless: () => { guardMachine.up = () => up() + 31; return null; } }); } catch (e) { said = e.message; } finally { guardMachine.up = up; setDieThrows(false); } return { said }; }),
    lostActed: () => { let n = 0; const calls = []; const r = timed(() => decide(null, (t) => ({ keepWaiting: true, lines: (d, now, unchecked) => { calls.push([d.from, unchecked]); if (!n++) t.up += 31; return [note('decided')]; } }))); return { ...r, calls }; },
    // one that has acted loses its hold after the first of three lines
    lostMiddle: () => { let n = 0; return decide(null, (t) => ({ keepWaiting: true, lines: () => { n++; return [note('A' + n), { ...note('B' + n), get subject() { if (!t.lost) { t.lost = true; t.up += 31; } return 'project'; } }, note('C' + n)]; } })); },
    // the same, and then the guard can't be taken again
    nodeCode: () => decide(null, { lines: () => [note('first'), { ...note('second'), get subject() { throw Object.assign(new TypeError('not a string'), { code: 'ERR_INVALID_ARG_TYPE' }); } }] }),
    lostThenFull: () => { const o = fs.openSync; try { return decide(null, (t) => ({ keepWaiting: true, lines: () => [note('first'), { ...note('second'), get subject() { if (!t.lost) { t.lost = true; t.up += 31; fs.openSync = (f, ...a) => { if (String(f).includes('.tmp-')) throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); return o(f, ...a); }; } return 'project'; } }] })); } finally { fs.openSync = o; } },
    // how die ends once it is over: the process, as before, and no throw
    after: () => { dropLogCache(); const had = logObjects('observation').length; const r = decide(once(() => landed('something else')), { lines: () => [] }); const more = logObjects('observation').length - had, exit = process.exit; let ends = null; process.exit = () => { throw new Error('exits'); }; try { die('a refusal'); } catch (e) { ends = e.message; } finally { process.exit = exit; } return { ...r, ends, more }; },
    who: () => { const f = path.join(runDir, 'log', 'owner-' + month + '.jsonl'), n = text(f).length; const r = decide(null, { lines: () => [[{ ...note('theirs'), source: 'owner' }, 'owner']] }); return { ...r, theirs: text(f).slice(n).split('\\n').filter(Boolean).map((l) => JSON.parse(l)).map((l) => [l.by, l.detail]) }; },
    cut: () => { const f = path.join(runDir, 'log', 'owner-' + month + '.jsonl'); return decide(once(() => { const t = text(f); fs.truncateSync(f, Buffer.byteLength(t.slice(0, t.lastIndexOf('\\n', t.length - 2) + 1))); })); },
    nested: () => underGuard(() => decide(null, { keepWaiting: true })),
    checkLater: () => decide(null, { check: () => ({ then: () => {} }) }),
    readLater: () => decide(null, { read: () => ({ state: {}, path: 'full', reason: 'no-index-yet', then: () => {} }) }),
    // a read that keeps no fold: one is made before the guard, and none under it; it takes 1.5 s here, the read's time
    foldsNone: () => { const f = path.join(base, 'folds-none'), count = () => text(f).split('\\n').length - 1, at = []; process.env.DEVTEAM_TEST_FOLD_TRACE = f; const add = fs.appendFileSync; fs.appendFileSync = (p, ...a) => { if (p === f) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500); return add(p, ...a); }; try { const r = decide(null, { read: () => ({ state: {}, path: 'full', reason: 'no-index-yet' }), lines: () => { at.push(count()); return [{ ...note('first'), get subject() { logObjects('observation'); at.push(count()); return 'project'; } }]; } }); const took = text(path.join(runDir, 'cache', 'saves.jsonl')).trim().split('\\n').map((l) => JSON.parse(l)).filter((l) => l.part === 'decision').pop().read_ms; return { ...r, at, took }; } finally { fs.appendFileSync = add; delete process.env.DEVTEAM_TEST_FOLD_TRACE; } },
    broken: () => decide(null, { read: () => { throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }); } }),
  };
  const all = {};
  for (const c of process.env.CASES.split(',')) all[c] = await CASES[c]();
  out(JSON.stringify(all));
`;
let results;
const got = (name) => { assert.ok(results[name], `${name} ran`); return results[name]; };

before(() => {
  F = fleetFixture('decide-and-append', { home: true });
  RUN = path.join(F.old, 'docs/devteam/run'); LOG = path.join(RUN, 'log');
  PROBE = kitProbe(path.join(F.old, 'docs/devteam'), 'decide-probe.mjs', { names: ['appendLog', 'logObjects', 'decideAndAppend', 'guardMachine', 'nowIso', 'runDir', 'mainRoot', 'kitDir', 'die', 'out', 'setDieThrows', 'mainSha', 'mainLog', 'loadSettings', 'ladder', 'linkChangedOnMain', 'dropLogCache', 'underGuard'], body: `const { spawnSync } = await import('node:child_process');\n${CASES}` });
  F.ok(F.old, ['observe', '--subject', 'project', '--kind', 'note', '--detail', 'the first line'], SUP);
  const names = [...CASES.matchAll(/^ {4}(\w+): (?:async )?\(\) =>/gm)].map((m) => m[1]);
  assert.equal(names.length, 48);
  const r = spawnSync(process.execPath, [PROBE], { cwd: F.old, env: { ...F.env(SUP), DEVTEAM_OWN_KIT: '1', BASE: F.base, CASES: names.join(',') }, encoding: 'utf8', timeout: 200000, killSignal: 'SIGKILL' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  results = JSON.parse(r.stdout);
});
after(() => F?.done());

test('nothing moved: one read, before the guard, and one line', () => {
  assert.deepEqual(got('still'), { rounds: 1, path: 'full', reason: 'no-index-yet', written: ['decided'], missing: [], why: null, reads: 1, holds: [null], calls: [[got('still').calls[0][0], false]], added: 1, inside: false });
});

test('a watched line, a commit on main, a settings edit, a linked artifact\'s new version and a log file replaced or cut shorter, each landing between the read and the write, make it read and check again', () => {
  // landed: what of it lands in the files the count is taken over, the log's own folder
  for (const [name, landed] of [['line', 1], ['outsideFile', 0], ['planFile', 0], ['main', 0], ['settings', 0], ['artifact', 0], ['replaced', 0], ['cut', -1]]) {
    const r = got(name);
    assert.deepEqual([r.reads, r.rounds, r.written, r.added], [2, 2, ['decided'], 1 + landed], name);
    assert.deepEqual(r.holds, [null, null], `${name}: both reads before the guard`);
    assert.equal(r.calls.length, 1, `${name}: lines is called once, with what the second check returned`);
  }
  assert.equal(got('line').calls[0][0], got('line').was + 1, 'the second read sees the line that landed');
});

test('the second read and check see main and the settings as they are now, not as this process first saw them', () => {
  const r = got('mainLine');
  assert.deepEqual([r.rounds, r.written, r.calls], [2, ['decided'], [[r.was + 1, false]]], 'the line that reached main meanwhile');
  // what the kit keeps of main's history, read by the first check, is read again by the second
  assert.ok(r.commits[2] && r.commits[3] > r.commits[1], JSON.stringify(r.commits));
  assert.deepEqual([got('settingsRead').rounds, got('settingsRead').calls], [2, [[777, false]]], 'the setting that was edited meanwhile');
  assert.ok(got('ceiling').first > 1, `the ceiling was ${got('ceiling').first}`);
  assert.deepEqual([got('ceiling').rounds, got('ceiling').calls], [2, [[1, false]]], 'the ceiling the owner lowered meanwhile');
  assert.deepEqual(got('ceiling').linked, [false, true], 'the first check has what was kept from before, the second the link whose entry main changed meanwhile');
  assert.equal(got('settingsLook').rounds, 2, 'the look under the guard sees the edited setting');
});

test('an unrelated line causes no second read, and a deadline that passed meanwhile is seen', () => {
  assert.deepEqual([got('unrelated').reads, got('unrelated').rounds, got('unrelated').written], [1, 1, ['decided']]);
  const r = got('deadline');
  assert.deepEqual([r.threw, r.code, r.added, r.reads, r.inside], ['its deadline has passed', null, 0, 1, false]);
});

test('the log is folded for each read and never again under the guard', () => {
  const { at, written } = got('folds');
  assert.deepEqual(written, ['first', 'second']);
  assert.ok(at[0] > 0, 'the read folded it');
  assert.ok(at.length >= 3 && at.every((n) => n === at[0]), JSON.stringify(at));
  const none = got('foldsNone');
  assert.deepEqual(none.written, ['first']);
  assert.ok(none.at.length >= 2 && none.at.every((n) => n === 1), `after a read that kept none: ${JSON.stringify(none.at)}`);
  assert.ok(none.took >= 1400, `its time is the read's: ${none.took} ms`);
});

test('one that has acted waits for the guard however long it is held; any other gives up at 20 s', () => {
  const r = got('heldLong');
  assert.deepEqual([r.written, r.added, r.waited], [['decided'], 1, 300]);
  const s = got('heldShort');
  assert.deepEqual([s.code, s.added, s.waited], ['busy', 0, 20]);
});

test('a guard that can\'t be let go takes nothing back: the line is saved, and the next save goes through', () => {
  // appendLog alone does not throw; and while the disk stays full the next save finds the guard still held
  const r = got('freeFails');
  assert.equal(r.aloneThrew, null);
  assert.deepEqual([r.code, r.added], ['busy', 0]);
  assert.deepEqual([got('freeOnce').written, got('freeOnce').missing, got('freeOnce').added], [['decided'], [], 1]);
  assert.deepEqual(got('main').written, ['decided']);
});

test('a guard that could not be let go at first is let go as soon as it can be, by a process that waits or does something else', () => {
  // the process that left it takes the guard again, and never waits for itself
  const r = got('freeTwice');
  assert.deepEqual([r.left, r.threw ?? r.written, r.waited], [true, ['decided'], 5]);
  // one that saves nothing more lets it go all the same: others are waiting
  assert.deepEqual(got('freeLater'), { left: true, freed: true });
});

test('after three rounds the fourth reads under a long hold and saves', () => {
  for (const name of ['busy3', 'busy4']) {
    const r = got(name);
    assert.deepEqual([r.reads, r.rounds, r.written, r.inside], [4, 4, ['decided'], false], name);
    assert.deepEqual(r.holds, [null, null, null, true], `${name}: only the fourth is under a hold, and a long one`);
  }
});

test('a fourth read past 90 s, or one main or the settings moved under, stops with nothing written', () => {
  for (const name of ['long80', 'long88']) assert.deepEqual([got(name).written, got(name).reads], [['decided'], 4], name);
  const r = got('long90');
  assert.deepEqual([r.code, r.added, r.reads, r.calls, r.inside], ['busy', 3, 4, [], false], 'only the three that landed meanwhile');
  assert.match(r.threw, /nothing was saved, try again/);
  const m = got('moving');
  assert.deepEqual([m.code, m.added, m.reads, m.calls], ['busy', 4, 4, []]);
});

test('one that has acted records what it did after its fourth round, unchecked and under an ordinary hold', () => {
  const r = got('acted');
  assert.deepEqual([r.rounds, r.reads, r.written, r.missing, r.added], [5, 4, ['decided'], [], 5]);
  assert.deepEqual(r.calls.map(([, unchecked]) => unchecked), [true]);
});

test('it says what it saved: a refusal and a failure save nothing, and a later line that fails is named as missing', () => {
  const pick = (r) => [r.threw ?? r.written, r.threw ? r.code : r.missing, r.added, r.inside];
  assert.deepEqual(pick(got('refused')), ['not now', null, 0, false]);
  assert.match(got('badFirst').threw, /log line refused: .*nonsense/);
  assert.deepEqual([got('badFirst').code, got('badFirst').added], [null, 0]);
  assert.deepEqual(pick(got('badSecond')), [['first'], ['second', 'third'], 1, false]);
  assert.match(got('badSecond').why, /^log line refused: .*nonsense/, 'and says why');
  assert.deepEqual([got('nodeCode').written, got('nodeCode').missing.length, got('nodeCode').why], [['first'], 1, 'not a string'], 'a code of Node\'s own is no file error: its words are said');
  assert.deepEqual(pick(got('none')), [[], [], 0, false]);
  assert.deepEqual(pick(got('two')), [['first', 'second'], [], 2, false]);
  assert.deepEqual([got('broken').code, got('broken').cause, got('broken').added], ['failed', 'ENOSPC', 0]);
  assert.match(got('broken').threw, /^nothing was saved: no space left$/);
});

test('a hold lost before a line: the first, and nothing is saved; a later one, and it is missing; one that has acted takes another', () => {
  assert.deepEqual([got('lostFirst').code, got('lostFirst').added], ['busy', 0]);
  assert.deepEqual([got('lostSecond').written, got('lostSecond').missing, got('lostSecond').added], [['first'], ['second'], 1]);
  assert.equal(got('lostSecond').why, 'the hold on the log was lost');
  assert.deepEqual([got('lostActed').written, got('lostActed').missing, got('lostActed').why, got('lostActed').added], [['decided'], [], null, 1]);
  // before the first line it reads, checks and asks for its lines again; after it, only the rest are written
  assert.deepEqual([got('lostActed').reads, got('lostActed').calls.length], [2, 2]);
  const r = got('lostMiddle');
  assert.deepEqual([r.written, r.missing, r.added, r.reads, r.rounds], [['A1', 'B1', 'C1'], [], 3, 1, 2]);
  const f = got('lostThenFull');
  assert.deepEqual([f.threw ?? f.written, f.missing, f.why, f.added], [['first'], ['second'], 'ENOSPC', 1], 'what was saved is said, whatever came after');
});

test('it leaves nothing behind: no fold of before, no refusal that throws, and each line under its own writer', () => {
  const r = got('after');
  assert.deepEqual([r.written, r.ends, r.more], [[], 'exits', 1]);
  assert.deepEqual(got('who').theirs, [['owner', 'theirs']]);
});

test('made inside the guard, or with a read or a check that answers later, it saves nothing and says why', () => {
  for (const [name, why] of [['nested', /^nothing was saved: a decision is made before .*never inside it$/], ['checkLater', /^nothing was saved: check returned a promise$/], ['readLater', /^nothing was saved: read returned a promise$/]]) assert.deepEqual([got(name).code, got(name).added, got(name).reads, why.test(got(name).threw)], ['failed', 0, name === 'checkLater' ? 1 : 0, true], `${name}: ${got(name).threw}`);
});

test('a hold that was lost, or whose later line failed, is timed as failed, and a lone save that lost it is not told to try again', () => {
  assert.deepEqual(['lostFirst', 'lostSecond', 'lostAlone', 'lostActed', 'badSecond', 'badFirst'].map((n) => [n, got(n).outcomes]), [['lostFirst', ['failed']], ['lostSecond', ['failed']], ['lostAlone', ['failed']], ['lostActed', ['failed', 'saved']], ['badSecond', ['failed']], ['badFirst', ['nothing']]]);
  assert.match(got('lostAlone').said, /this line was not written$/);
  assert.doesNotMatch(got('lostAlone').said, /try again|nothing was saved/);
});

test('its times: a decision line beside its guard lines, under one save, and no words', () => {
  const all = fs.readFileSync(path.join(RUN, 'cache', 'saves.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  for (const s of all) assert.deepEqual(shapeErrors('timing', s), [], JSON.stringify(s));
  const decisions = all.filter((s) => s.part === 'decision');
  assert.ok(decisions.length >= 20, `${decisions.length} decisions`);
  const four = decisions.filter((s) => s.rounds === 4);
  assert.ok(four.length >= 3);
  for (const s of four) assert.equal(all.filter((x) => x.part === 'guard' && x.save === s.save).length, 4, 'a guard line a round');
  assert.ok(all.some((s) => s.part === 'guard' && s.long));
  assert.doesNotMatch(JSON.stringify(all), /decided|watched/);
  assert.ok(fs.existsSync(LOG));
});

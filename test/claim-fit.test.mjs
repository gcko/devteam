// claim-fit@1 (test/contracts/claim-fit.md): whether what a ticket claims still fits its repo's main.
// C-numbers are the spec's checks (kit-1702).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { eightStates, fn, iso, many, movingRepo, prose, times } from './lib/moving-repo.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const contract = () => fs.readFileSync(path.join(root, 'test/contracts/claim-fit.md'), 'utf8');
const STATES = ['fits', 'new', 'added', 'moved', 'split', 'unclear', 'gone', 'wide'];

// the cells of the rows under a table's header line, as written
function tableUnder(text, header) {
  const lines = text.split('\n'), i = lines.indexOf(header);
  assert.notEqual(i, -1, `the contract has the table ${header}`);
  const rows = [];
  for (let k = i + 2; lines[k]?.startsWith('|'); k++) rows.push(lines[k].slice(1, -1).split('|').map((c) => c.trim()));
  return rows;
}
const fakeOf = (text) => {
  const m = /^```json claim-fit-fake\n([^]*?)^```$/m.exec(text);
  assert.ok(m, 'the contract has a fenced block "json claim-fit-fake"');
  return JSON.parse(m[1]);
};

test('C1 the contract defines claim-fit@1', () => {
  const text = contract();
  assert.equal(text.split('\n')[0], '# claim-fit@1');
  for (const h of ['## The judged commit', '## What the read returns', '## Judging', '## Building', '## The fake']) assert.ok(text.split('\n').includes(h), `the contract has the heading ${h}`);
  for (const f of ['claimFits', 'claimFit', 'fitNames', 'mainShaAt', 'judgements', 'judgeKey']) assert.ok(text.includes(`\`${f}(`), `the contract names ${f}(…)`);

  const states = tableUnder(text, '| state | when | a consumer may |');
  assert.deepEqual(states.map((r) => r[0]), STATES.map((s) => `\`${s}\``));
  for (const r of states) { assert.equal(r.length, 3, `${r[0]} has three cells`); assert.ok(r[1] && r[2], `${r[0]} says when it holds and what a consumer may do`); }

  const section = (h) => text.split(`\n${h}\n`)[1].split('\n## ')[0];
  assert.match(section('## Building'), /building until it parks/);
  assert.match(section('## Building'), /never rewrites a building ticket's entries/);

  const fields = tableUnder(text, '| field | value |').map((r) => r[0].replaceAll('`', ''));
  const always = ['entry', 'state', 'at', 'to', 'certain', 'lost', 'short', 'why', 'warning'];
  assert.deepEqual([...fields].sort(), [...always, 'went'].sort());

  const fake = fakeOf(text);
  assert.equal(fake.ticket, 'w-01-states');
  assert.deepEqual(fake.touches, fake.rows.map((r) => r.entry));
  assert.deepEqual(fake.rows.map((r) => r.state), STATES, 'the fake has each state once');
  for (const r of fake.rows) assert.equal(r.certain, ['added', 'moved'].includes(r.state) && r.to.length === 1, `the fake's ${r.state} row is certain only as the contract says`);
  for (const r of fake.rows) assert.deepEqual(Object.keys(r).sort(), [...always, ...(r.state === 'split' ? ['went'] : [])].sort(), `the fake's ${r.state} row has the contract's fields`);
});

const once = (make) => { let v; return () => (v ??= make()); };
const kept = [];
after(() => { for (const M of kept) M.done(); });
const repoOf = (...args) => { const M = movingRepo(...args); kept.push(M); return M; };

test("the fixture's main has the dates and landings it is given", () => {
  const { M } = court();
  const log = M.F.g(['log', '--first-parent', '--format=%ct%x09%s'], M.root).split('\n').map((l) => l.split('\t'));
  const s = (day) => String(Date.parse(iso(day)) / 1000);
  assert.deepEqual(log.slice(0, 3), [[s(6), 'day 6'], [s(3), 'w-12-merged: landed'], [s(0), 'day 0']]);
  assert.ok(log.length > 3 && log.slice(3).every(([at]) => at === s(-5)), "the fixture's own commits are day -5's");
});

test('the git shim fails and counts the calls it is told to', () => {
  const { M } = court();
  const s = M.shim(), git = (...args) => spawnSync('git', args, { cwd: M.root, env: { ...process.env, ...s.env }, encoding: 'utf8' }).status;
  assert.equal(git('ls-tree', 'HEAD'), 0);
  assert.deepEqual(s.calls(), ['ls-tree HEAD']);
  s.fail('ls-tree');
  assert.equal(git('--version'), 0);
  assert.equal(git('ls-tree', 'HEAD'), 128);
  assert.deepEqual(s.calls(), ['ls-tree HEAD']);
  assert.deepEqual(s.calls(), [], 'each call is told once');
  s.fail('--diff-filter');
  assert.equal(git('log', '--diff-filter=AD'), 128, 'an option with a value is told by its name');
});

test("C8 two judgements both stand, and an entry and a document's name are apart", () => {
  const { M, head: b } = court(), a = M.F.g(['rev-parse', 'HEAD~2'], M.root);
  M.ticket(6, 'w-14-j', ['web/a.mjs']);
  M.judge(7, 'w-14-j', 'entry:web/a.mjs', a);
  const doc = M.judge(8, 'w-14-j', 'doc:web/a.mjs', b), last = M.judge(9, 'w-14-j', 'entry:web/a.mjs', b);
  assert.equal(M.compared({ judgements: 'w-14-j' }), 0, 'judgements are read from the log alone');
  assert.deepEqual(M.ask({ judgements: 'w-14-j' }), {
    'entry:web/a.mjs': { commit: b, why: 'right on day 9', when: last, by: 'supervisor' },
    'doc:web/a.mjs': { commit: b, why: 'right on day 8', when: doc, by: 'supervisor' },
  });
  assert.deepEqual(M.ask({ keys: [['web/a.mjs'], ['web/a.mjs', { doc: true }]] }), ['entry:web/a.mjs', 'doc:web/a.mjs']);
  // one on the ticket's own first line counts; one on a second first line, which the log drops, doesn't
  const made = M.ticket(6, 'w-15-made', ['web/a.mjs'], { judged: { 'entry:web/a.mjs': { at: a, why: 'when it was made' } } });
  M.put(9, { op: 'new', id: 'w-15-made', title: 'again', feature: 'chores', component: 'web', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['web/b.mjs'], done_when: ['x'], judged: { 'entry:web/b.mjs': { at: b, why: 'dropped' } } });
  assert.deepEqual(M.ask({ judgements: 'w-15-made' }), { 'entry:web/a.mjs': { commit: a, why: 'when it was made', when: made, by: 'supervisor' } });
  const may = JSON.parse(fs.readFileSync(path.join(root, 'docs/devteam/schema/log.schema.json'), 'utf8'))['x-authority'].set.ticket;
  assert.deepEqual(['supervisor', 'planner', 'owner'].map((w) => may[w].includes('judged')), [true, true, false], 'who may write one');
  const v = M.F.run(M.F.old, ['validate'], { DEVTEAM_ROLE: 'supervisor' });
  assert.doesNotMatch(v.out + v.err, /judged/, 'the schema knows the field');
});

// ---- the read ----
const NO_SHA = 'f'.repeat(40);
const list = (p, n) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const words = (word, n) => prose(n).replaceAll('line', word);
const lines = (text, from, to) => `${text.split('\n').slice(from, to).join('\n')}\n`;
const cacheDir = (M) => path.join(M.F.old, 'docs/devteam/run/cache/claim-fit');
const cold = (M) => fs.rmSync(cacheDir(M), { recursive: true, force: true });
const statesFile = (M) => { const d = cacheDir(M), f = fs.existsSync(d) ? fs.readdirSync(d).filter((x) => x.endsWith('-states.json')) : []; return f.length ? path.join(d, f[0]) : null; };
const short = (r) => [r.entry, r.state, r.to, r.certain];

let claims = 0;
const claimLine = (M, day, ticket, more) => { const id = `c-20261213-1200${String(++claims).padStart(5, '0')}-supervisor`; M.put(day, { type: 'claim', op: 'new', id, ticket, ...more }); return id; };

const states = once(() => { const s = eightStates(); kept.push(s.M); return { ...s, rows: s.M.ask({ fits: [s.id] })[s.id] }; });

test('C1 the fake is what the read says', () => {
  const { rows, asked } = states();
  assert.deepEqual(JSON.parse(JSON.stringify(rows).replaceAll(asked, '@asked')), fakeOf(contract()).rows);
});

test('C2 each state, its at, to and certain', () => {
  const { rows, asked } = states();
  assert.deepEqual(rows.map((r) => [r.entry, r.state, r.at, r.to, r.certain]), [
    ['web/keep.mjs#keep', 'fits', asked, [], false],
    ['web/later.mjs#+soon', 'new', asked, [], false],
    ['web/shared.mjs#+extra', 'added', asked, ['web/shared.mjs#extra'], true],
    ['web/mv.mjs#mover', 'moved', asked, ['web/mv2.mjs#mover'], true],
    ['web/big.mjs', 'split', asked, ['web/x1.mjs', 'web/x2.mjs'], false],
    ['web/two.mjs#twin', 'unclear', asked, ['web/twin1.mjs#twin', 'web/twin2.mjs#twin'], false],
    ['web/dead.mjs', 'gone', asked, [], false],
    ['web/dir', 'wide', asked, [], false],
  ]);
});

// One history for every rule that needs no repo of its own: what each file was on days 0 and 1, the
// tickets of day 2, the landings of days 4 and 5, and where everything went on days 6 to 8.
const world = once(() => {
  const M = repoOf('fit-world'), c = {};
  const bare = '# One\n\n## Top\n\ntext\n\n## Notes\n', six = Object.fromEntries(list('web/six', 6).map((f, i) => [`${f}.md`, `# Common\n\nother ${i}\n`]));
  c.first = M.commit(0, {
    'web/keep.mjs': fn('keep'), 'web/big.mjs': many(list('b', 8)) + fn('left'), 'web/mv.mjs': fn('mover') + fn('stay'), 'web/dead.mjs': fn('deadfn'), 'web/old.mjs': fn('oldfn'),
    // C4
    'web/two.mjs': fn('dup') + fn('stayb'), 'web/edit.mjs': fn('edited') + fn('stayc'), 'web/line.mjs': fn('crosser') + fn('stayd'), 'web/has.mjs': fn('inboth') + fn('staye'), 'web/hasto.mjs': fn('inboth') + fn('stayf'), 'web/n1.md': bare,
    'web/f2.mjs': fn('f2a'), 'web/fline.mjs': fn('flinea'), 'web/f3.mjs': fn('f3a'), 'web/f3copy.mjs': fn('f3a'), 'web/fedit.mjs': fn('feda') + fn('fedb'), 'web/empty.txt': '',
    // a twin already elsewhere, and a new copy to come
    'web/twin.mjs': fn('intwo') + fn('stayh'), 'web/twinold.mjs': fn('intwo') + fn('stayi'), 'web/f4.mjs': fn('f4a'), 'web/f4old.mjs': fn('f4a'),
    // C4b
    'web/s.mjs': fn('s1') + fn('s2'), 'web/cs.mjs': many(list('c', 8)), 'web/em.mjs': many(list('e', 8)), 'web/lost.mjs': fn('lostfn'),
    // C4c
    'web/fold/a.mjs': many(list('fa', 3)), 'web/fold/b.mjs': many(list('fb', 3)), 'web/huge.mjs': many(list('h', 30)), 'web/three.txt': words('entry', 45), 'web/common.md': '# Common\n\ntext\n\n## Rare\n\nmore\n',
    'web/docs/a.md': '# Common\n\ntext a\n', 'web/docs/b.mjs': fn('docb'), 'web/long.txt': words('verse', 40), 'web/plus.txt': words('stanza', 45),
    // C12b, C14
    'web/re.mjs': many(list('r', 8)), 'web/t.json': times(200, 3), 'web/prose.txt': prose(40), 'web/cut.txt': words('row', 40), 'web/plain.yml': words('key', 20),
    'web/marked.mjs': '// zone start\nrun(1);\nrun(2);\n// zone end\n', 'web/marked3.mjs': '// zone start\nrun(1);\n// zone end\n', 'web/marked.md': '<!-- zone start -->\nsome words here\nand some more\n<!-- zone end -->\n',
    // paths git would quote
    'web/é a.mjs': fn('accent') + fn('stayg'), 'web/ta\tb "q".mjs': fn('quoted'), 'web/ünmoved.mjs': fn('same'),
    'web/two\nlines.mjs': fn('two'), 'web/wide/a.mjs': fn('wa'), 'web/wide/b.mjs': fn('wb'),
  });
  c.asked = M.commit(1, { 'web/old.mjs': null });

  const deps = { depends_on: ['w-11-direct', 'w-14-pending'] };
  const added = ['web/s.mjs#+byDirect', 'web/s.mjs#+byDeep', 'web/s.mjs#+byOther', 'web/s.mjs#+movedOn', 'web/cs.mjs#+bz', 'web/em.mjs#+mz', 'web/s.mjs#+otherMoved', 'web/lost.mjs#+x'];
  M.ticket(2, 'w-12-deep', ['web/s.mjs#+byDeep']);
  M.ticket(2, 'w-11-direct', ['web/s.mjs', 'web/cs.mjs#+bz', 'web/em.mjs#+mz'], { depends_on: ['w-12-deep'] });
  M.ticket(2, 'w-13-other', ['web/s.mjs#+byOther', 'web/s.mjs#+otherMoved']);
  M.ticket(2, 'w-14-pending', ['web/dead.mjs', 'web/brandnew.mjs', 'web/s.mjs#+soon']);
  const T = {
    'w-20-c3': ['web/big.mjs', 'web/big.mjs#+extra', 'web/big.mjs#left'],
    'w-21-c4': ['web/two.mjs#dup', 'web/edit.mjs#edited', 'web/line.mjs#crosser', 'web/has.mjs#inboth', 'web/n1.md#notes', 'web/f2.mjs', 'web/fline.mjs', 'web/f3.mjs', 'web/fedit.mjs', 'web/empty.txt', 'web/twin.mjs#intwo', 'web/f4.mjs'],
    'w-23-c4c': ['web/fold', 'web/fold/**', 'web/huge.mjs', 'web/three.txt', 'web/common.md', 'web/docs', 'web/long.txt', 'web/plus.txt#+x', 'web/mv.mjs#mover', 'web/keep.mjs'],
    'w-24-c5': ['web/mv.mjs#mover', 'web/big.mjs', 'web/dead.mjs', 'web/keep.mjs'],
    'w-25-c6': ['web/old.mjs', 'web/old.mjs#oldfn', 'web/never.mjs'],
    'w-26-c12': ['web/later.mjs', 'web/later.mjs#+q', 'web/re.mjs', 'web/re.mjs#+n'],
    'w-27-c13': ['web/never.mjs#+n1', 'web/keep.mjs#+notyet'],
    'w-29-c14': ['web/t.json', 'web/prose.txt', 'web/cut.txt', 'web/plain.yml', 'web/marked.mjs', 'web/marked.md', 'web/marked3.mjs'],
    'w-31-quote': ['web/é a.mjs#accent', 'web/ta\tb "q".mjs', 'web/ünmoved.mjs'],
    'w-32-slash': ['web/wide', 'web/wide/', 'web/keep.mjs', './web/keep.mjs'],
  };
  for (const [id, touches] of Object.entries(T)) M.ticket(2, id, touches);
  M.ticket(2, 'w-22-c4b', added, deps);
  M.ticket(2, 'w-28-c4b-judged', added, deps);
  // judged at a commit main never had
  const lostSight = ['web/keep.mjs#+notyet', 'web/never.mjs#+n1', 'web/never.mjs', 'web/dead.mjs#inner', 'web/brandnew.mjs#inner', 'web/s.mjs#soon', 'web/keep.mjs', 'web/s.mjs#+byDirect'];
  M.ticket(2, 'w-30-unread', lostSight, deps);

  M.commit(4, { 'web/later.mjs': many(list('l', 8)) });
  M.land(4.1, 'w-12-deep', { 'web/s.mjs': fn('s1') + fn('s2') + fn('byDeep') });
  M.land(4.2, 'w-11-direct', { 'web/s.mjs': fn('s1') + fn('s2') + fn('byDeep') + fn('byDirect') + fn('movedOn'), 'web/cs.mjs': many(list('c', 8)) + fn('bz'), 'web/em.mjs': many(list('e', 8)) + fn('mz') });
  M.land(4.3, 'w-13-other', { 'web/s.mjs': fn('s1') + fn('s2') + fn('byDeep') + fn('byDirect') + fn('movedOn') + fn('byOther') + fn('otherMoved') });
  M.commit(6, {
    'web/big.mjs': fn('left'), 'web/x1.mjs': many(list('b', 4)), 'web/x2.mjs': many(list('b', 8).slice(4)), 'web/mv.mjs': fn('stay'), 'web/mv2.mjs': fn('mover'), 'web/dead.mjs': null,
    'web/two.mjs': fn('stayb'), 'web/two1.mjs': fn('dup'), 'web/two2.mjs': fn('dup'), 'web/edit.mjs': fn('stayc'), 'web/edit2.mjs': fn('edited', '2'), 'web/line.mjs': fn('stayd'), 'api/line2.mjs': fn('crosser'), 'web/has.mjs': fn('staye'), 'web/n1.md': '# One\n\n## Top\n\ntext\n', 'web/n2.md': '# Two\n\n## Notes\n',
    'web/f2.mjs': null, 'web/f2x.mjs': fn('f2a'), 'web/f2y.mjs': fn('f2a'), 'web/fline.mjs': null, 'api/fline.mjs': fn('flinea'), 'web/f3.mjs': null, 'web/fedit.mjs': null, 'web/feditnew.mjs': fn('feda') + fn('fedb', '2'), 'web/empty.txt': null, 'web/emptynew.txt': '',
    'web/twin.mjs': fn('stayh'), 'web/twinnew.mjs': fn('intwo'), 'web/f4.mjs': null, 'web/f4new.mjs': fn('f4a'),
    'web/s.mjs': fn('s1') + fn('s2') + fn('byDeep') + fn('byDirect') + fn('byOther'), 'web/else.mjs': fn('movedOn'), 'web/else2.mjs': fn('otherMoved'), 'web/cs.mjs': fn('bz'), 'web/cs2.mjs': many(list('c', 8)), 'web/em.mjs': '// emptied\n', 'web/em2.mjs': many(list('e', 8)) + fn('mz'), 'web/lost.mjs': null,
    'web/fold/a.mjs': null, 'web/fold/b.mjs': null, 'web/fold2/a.mjs': many(list('fa', 3)), 'web/fold2/b.mjs': many(list('fb', 3)) + fn('fbmore'), 'web/huge.mjs': '// moved\n', ...Object.fromEntries(list('h', 30).map((n) => [`web/h/${n}.mjs`, many([n])])),
    'web/three.txt': null, 'web/three1.txt': lines(words('entry', 45), 0, 15), 'web/three2.txt': lines(words('entry', 45), 15, 30), 'web/three3.txt': lines(words('entry', 45), 30, 45),
    'web/common.md': null, 'web/rare.md': '## Rare\n\nmore\n', ...six, 'web/docs/a.md': null, 'web/docs/b.mjs': null, 'web/docs2/b.mjs': fn('docb'),
    'web/long.txt': 'the rest\n', 'web/long2.txt': lines(words('verse', 40), 0, 30), 'web/plus.txt': null, 'web/plus2.txt': lines(words('stanza', 45), 0, 30),
    'web/later.mjs': '// gone\n', 'web/later2.mjs': many(list('l', 8)), 'web/re.mjs': null, 'web/re2.mjs': many(list('r', 8)),
    'web/t.json': times(200, 7), 'web/prose.txt': 'one line left here\n', 'web/prose2.txt': prose(40), 'web/cut.txt': lines(words('row', 40), 0, 10), 'web/plain.yml': `# zone start\n${words('key', 20)}# zone end\n`,
    'web/marked.mjs': 'run(1);\nrun(2);\n', 'web/marked3.mjs': 'run(1);\n', 'web/marked.md': 'some words here\nand some more\n',
    'web/é a.mjs': fn('stayg'), 'web/ü.mjs': fn('accent'), 'web/ta\tb "q".mjs': null,
  });
  c.last = M.commit(7, { 'web/re.mjs': "export * from './re2.mjs';\n" });
  for (const e of ['web/s.mjs#+movedOn', 'web/lost.mjs#+x']) M.judge(9, 'w-28-c4b-judged', `entry:${e}`, c.last);
  for (const e of lostSight) M.judge(9, 'w-30-unread', `entry:${e}`, NO_SHA);
  const all = M.ask({ fits: [...Object.keys(T), 'w-22-c4b', 'w-28-c4b-judged', 'w-30-unread'] });
  for (const rows of Object.values(all)) for (const r of rows) assert.equal(r.warning, null);
  return { M, c, all, added };
});

test('C3 a file emptied in place', () => {
  const [file, plus, left] = world().all['w-20-c3'];
  const went = Object.fromEntries(list('b', 8).map((n, i) => [`p${n}`, [i < 4 ? 'web/x1.mjs' : 'web/x2.mjs']]));
  assert.deepEqual([file.state, file.to, file.went, file.lost], ['split', ['web/x1.mjs', 'web/x2.mjs'], went, 8 / 9]);
  assert.deepEqual([plus.state, plus.to, plus.went], ['split', ['web/x1.mjs', 'web/x2.mjs'], went]);
  assert.deepEqual([left.state, left.to, left.went], ['fits', [], undefined]);
});

test('C4 when moved is not certain', () => {
  assert.deepEqual(world().all['w-21-c4'].map(short), [
    ['web/two.mjs#dup', 'unclear', ['web/two1.mjs#dup', 'web/two2.mjs#dup'], false],
    ['web/edit.mjs#edited', 'unclear', ['web/edit2.mjs#edited'], false],
    ['web/line.mjs#crosser', 'unclear', ['api/line2.mjs#crosser'], false],
    ['web/has.mjs#inboth', 'unclear', ['web/hasto.mjs#inboth'], false],
    ['web/n1.md#notes', 'unclear', ['web/n2.md#notes'], false],
    ['web/f2.mjs', 'unclear', ['web/f2x.mjs', 'web/f2y.mjs'], false],
    ['web/fline.mjs', 'unclear', ['api/fline.mjs'], false],
    ['web/f3.mjs', 'unclear', ['web/f3copy.mjs'], false],
    ['web/fedit.mjs', 'unclear', ['web/feditnew.mjs'], false],
    ['web/empty.txt', 'gone', [], false],
    ['web/twin.mjs#intwo', 'unclear', ['web/twinnew.mjs#intwo'], false],
    ['web/f4.mjs', 'unclear', ['web/f4new.mjs'], false],
  ]);
});

test('C4b who added a #+part', () => {
  const { all, added } = world();
  const want = [
    ['added', ['web/s.mjs#byDirect'], true],
    ['added', ['web/s.mjs#byDeep'], true],
    ['unclear', ['web/s.mjs#byOther'], false],
    ['unclear', ['web/else.mjs#movedOn'], false],
    ['added', ['web/cs.mjs#bz'], true],
    ['unclear', ['web/em2.mjs#mz'], false],
    ['new', [], false],
    ['unclear', [], false],
  ].map((w, i) => [added[i], ...w]);
  assert.deepEqual(all['w-22-c4b'].map(short), want);
  want[3] = [added[3], 'new', [], false];
  want[7] = [added[7], 'new', [], false];
  assert.deepEqual(all['w-28-c4b-judged'].map(short), want, 'a judgement after the part or its file left stands');
});

test('a dependency claimed a file only if its entry covers it', () => {
  // a glob that could go beneath web/tool, were it a folder, doesn't claim the file web/tool
  const M = repoOf('fit-claimed'), rg = (...names) => `base\n${names.map((n) => `# ${n} start\nrun ${n}\n# ${n} end\n`).join('')}`;
  M.commit(1, { 'web/tool': rg(), 'web/b.dart': rg(), 'web/s/d.mjs': fn('d') });
  const users = [['web/**/*.ts', ['web/tool#+x1', 'web/b.dart#+x2']], ['web/**', ['web/tool#+x3']], ['web/s/', ['web/s/d.mjs#+x4']]].map(([glob, parts], i) => {
    M.ticket(2, `w-0${i}-dep`, [glob]);
    M.ticket(2, `w-0${i}-user`, parts, { depends_on: [`w-0${i}-dep`] });
    return `w-0${i}-user`;
  });
  M.land(3, 'w-00-dep', { 'web/tool': rg('x1'), 'web/b.dart': rg('x2') });
  M.land(4, 'w-01-dep', { 'web/tool': rg('x1', 'x3') });
  M.land(5, 'w-02-dep', { 'web/s/d.mjs': fn('d') + fn('x4') });
  const rows = M.ask({ fits: users });
  assert.deepEqual(users.flatMap((id) => rows[id]).map((r) => [r.entry, r.state, r.certain]), [
    ['web/tool#+x1', 'unclear', false], ['web/b.dart#+x2', 'unclear', false],
    ['web/tool#+x3', 'added', true], ['web/s/d.mjs#+x4', 'added', true],
  ]);
});

test("C4c to is whole, and short says when it isn't", () => {
  const rows = world().all['w-23-c4c'], fold = ['web/fold2/a.mjs', 'web/fold2/b.mjs'];
  assert.deepEqual(rows.map((r) => [r.entry, r.state, r.to, r.short]), [
    ['web/fold', 'unclear', fold, false],
    ['web/fold/**', 'unclear', fold, false],
    ['web/huge.mjs', 'split', list('h', 30).map((n) => `web/h/${n}.mjs`).sort(), false],
    ['web/three.txt', 'unclear', ['web/three1.txt', 'web/three2.txt', 'web/three3.txt'], false],
    ['web/common.md', 'unclear', ['web/rare.md'], true],
    ['web/docs', 'unclear', ['web/docs2/b.mjs'], true],
    ['web/long.txt', 'split', ['web/long2.txt'], true],
    ['web/plus.txt#+x', 'unclear', ['web/plus2.txt'], true],
    ['web/mv.mjs#mover', 'moved', ['web/mv2.mjs#mover'], false],
    ['web/keep.mjs', 'fits', [], false],
  ]);
});

test("C5 one entry's change leaves the others", () => {
  const { M, all } = world(), id = 'w-24-c5', three = (rows) => JSON.stringify(rows.slice(0, 3));
  assert.deepEqual(all[id].map((r) => r.state), ['moved', 'split', 'gone', 'fits']);
  const [a, b, d] = all[id].map((r) => r.entry);
  for (const [day, touches] of [[10, [a, b, d, 'web/mv2.mjs']], [11, [a, b, d, 'web/mv2.mjs', 'web/ü.mjs']], [12, [a, b, d, 'web/x1.mjs#pb0', 'web/ü.mjs']]]) {
    M.put(day, { op: 'set', id, touches });
    assert.equal(three(M.ask({ fits: [id] })[id]), three(all[id]), `after the line of day ${day}`);
  }
});

test('C6 deleted before the entry was written', () => {
  const { all, c } = world();
  assert.deepEqual(all['w-25-c6'].map((r) => [r.entry, r.state, r.at]), [['web/old.mjs', 'gone', c.asked], ['web/old.mjs#oldfn', 'gone', c.asked], ['web/never.mjs', 'new', c.asked]]);
});

test('C12 a file made after the entry was written', () => {
  const { all, c } = world();
  for (const r of all['w-26-c12'].slice(0, 2)) assert.deepEqual([r.state, r.to, r.at], ['split', ['web/later2.mjs'], c.asked], r.entry);
});

test('C12b a file moved away and made again as a stub', () => {
  for (const r of world().all['w-26-c12'].slice(2)) assert.deepEqual([r.state, r.to], ['split', ['web/re2.mjs']], r.entry);
});

test('C13 a #+part in a file not at main', () => {
  const { all } = world();
  assert.deepEqual(all['w-27-c13'].map((r) => [r.entry, r.state]), [['web/never.mjs#+n1', 'new'], ['web/keep.mjs#+notyet', 'new']]);
  assert.deepEqual(all['w-30-unread'].slice(0, 2).map((r) => [r.entry, r.state, r.at]), [['web/keep.mjs#+notyet', 'new', null], ['web/never.mjs#+n1', 'unclear', null]], 'with a judged commit that can’t be read');
});

test('C14 a file with no parts', () => {
  assert.deepEqual(world().all['w-29-c14'].map((r) => [r.entry, r.state, r.to]), [
    ['web/t.json', 'fits', []],
    ['web/prose.txt', 'split', ['web/prose2.txt']],
    ['web/cut.txt', 'split', []],
    ['web/plain.yml', 'fits', []],
    ['web/marked.mjs', 'fits', []],
    ['web/marked.md', 'fits', []],
    ['web/marked3.mjs', 'fits', []],
  ]);
});

// Two linked repos. companion has no checkout. console has three, one at a time in its place: whole, with
// its last two commits only (shallow), and with no commit at all (empty).
const pair = once(() => {
  const M = repoOf('fit-linked', { link: true }), away = (which) => `${M.root}-${which}`;
  const at = M.commit(0, { 'src/a.mjs': fn('x') + fn('y'), 'src/keep.mjs': fn('keep'), 'src/lost.mjs': fn('lost'), 'src/lost2.mjs': fn('lost2') });
  M.commit(5, { 'src/a.mjs': fn('y'), 'src/b.mjs': fn('x'), 'src/lost.mjs': null, 'src/lost2.mjs': null });
  M.ticket(2, 'console-03-dep', ['src/keep.mjs', 'src/more.mjs']);
  M.ticket(2, 'console-04-after', ['src/keep.mjs#+keep', 'src/more.mjs#+more'], { depends_on: ['console-03-dep'] });
  M.land(6, 'console-03-dep', { 'src/more.mjs': fn('more') });
  const last = M.commit(7, { 'src/more2.mjs': fn('more2') });
  M.push();
  // home has console's path too, with the part still in it
  fs.mkdirSync(path.join(M.F.old, 'src'), { recursive: true });
  fs.writeFileSync(path.join(M.F.old, 'src/a.mjs'), fn('x'));
  for (const args of [['add', 'src/a.mjs'], ['commit', '-qm', 'home has one too'], ['push', '-q', 'origin', 'main']]) M.F.g(args, M.F.old);
  M.ticket(2, 'console-01-a', ['src/a.mjs#x']);
  M.ticket(2, 'console-02-shallow', ['src/lost.mjs', 'src/keep.mjs', 'src/lost2.mjs']);
  M.judge(9, 'console-02-shallow', 'entry:src/lost2.mjs', last);
  M.ticket(2, 'companion-01-blind', ['app/index.js', 'app/nowhere.js', 'app/index.js#+x'], { component: 'companion' });
  M.ticket(2, 'companion-02-building', ['README.md'], { component: 'companion' });
  claimLine(M, 3, 'companion-02-building', { event: 'new', parts: ['README.md'] });
  M.F.g(['clone', '-q', '--depth', '2', `file://${M.F.consoleOrigin}`, away('shallow')], M.F.base);
  M.F.g(['remote', 'set-url', 'origin', M.F.consoleOrigin], away('shallow')); // as the settings name it
  M.F.g(['init', '-q', '-b', 'trunk', away('empty')], M.F.base);
  M.F.g(['remote', 'add', 'origin', M.F.consoleOrigin], away('empty'));
  fs.renameSync(M.F.companion, `${M.F.companion}-away`);
  let here = 'whole';
  const use = (which) => { if (which !== here) { fs.renameSync(M.root, away(here)); fs.renameSync(away(which), M.root); here = which; } };
  return { M, at, last, use };
});
const linked = (which) => { const p = pair(); p.use(which); return p; };

test("C15 what can't be read", () => {
  // a judgement at a commit main never had: each row of the contract's table
  assert.deepEqual(world().all['w-30-unread'].slice(2).map((r) => [r.entry, r.state, r.at]), [
    ['web/never.mjs', 'unclear', null],
    ['web/dead.mjs#inner', 'unclear', null], // a dependency makes the file, but main had it and lost it
    ['web/brandnew.mjs#inner', 'new', null],
    ['web/s.mjs#soon', 'new', null],
    ['web/keep.mjs', 'fits', null],
    ['web/s.mjs#+byDirect', 'added', null],
  ]);

  const { M, last } = linked('shallow');
  const got = M.ask({ fits: ['console-02-shallow', 'console-04-after', 'companion-01-blind'] });
  // the landing is the clone's oldest commit, so what was there before it can't be seen
  assert.deepEqual(got['console-04-after'].map(short), [['src/keep.mjs#+keep', 'unclear', ['src/keep.mjs#keep'], false], ['src/more.mjs#+more', 'unclear', ['src/more.mjs#more'], false]]);
  assert.deepEqual(got['console-02-shallow'].map((r) => [r.entry, r.state, r.at, r.warning]), [
    ['src/lost.mjs', 'unclear', null, null],
    ['src/keep.mjs', 'fits', null, null],
    ['src/lost2.mjs', 'new', last, null], // judged later, at a commit the clone has
  ]);
  for (const r of got['companion-01-blind']) assert.ok(r.state === 'fits' && r.warning, `${r.entry} fits, with a warning`);
  assert.equal(got['companion-01-blind'].length, 3);
});

// forty tickets, each written after a commit of its own, and then every part moved
const forty = once(() => {
  const M = repoOf('fit-forty'), n = 40, id = (i) => `w-${100 + i}-one`;
  for (let i = 0; i < n; i++) {
    M.commit(i / 10, { [`web/f${i}.mjs`]: fn(`part${i}`) + fn(`rest${i}`) });
    M.ticket(i / 10 + 0.05, id(i), [`web/f${i}.mjs#part${i}`]);
  }
  M.commit(6, Object.fromEntries(list('', n).flatMap((i) => [[`web/f${i}.mjs`, fn(`rest${i}`)], [`web/g${i}.mjs`, fn(`part${i}`)]])));
  const ids = Array.from({ length: n }, (_, i) => id(i));
  const right = (rows) => { ids.forEach((t, i) => { if (rows[t]) assert.deepEqual(rows[t].map(short), [[`web/f${i}.mjs#part${i}`, 'moved', [`web/g${i}.mjs#part${i}`], true]]); }); return new Set(Object.values(rows).map((r) => r[0].at)).size; };
  return { M, ids, right };
});

test('C15b a git call that fails', async () => {
  const { M, ids, right } = forty(), few = ids.slice(0, 3);
  // the history alone first: a run that gets past it keeps it, and the next would not ask again
  for (const calls of [['--diff-filter'], ['ls-tree', '--batch-check', '--batch', 'grep']]) {
    cold(M);
    const got = await M.askAll(calls.map((call) => { const s = M.shim(); s.fail(call); return [{ fits: few }, { env: s.env }]; }));
    got.forEach((rows, i) => { for (const [r] of Object.values(rows)) assert.ok(r.state === 'fits' && r.warning, `${calls[i]}: ${r.entry} fits, with a warning`); });
    assert.equal(statesFile(M), null, `${calls.join(', ')}: nothing is kept`);
    assert.equal(right(M.ask({ fits: few })), 3, `${calls.join(', ')}: the next read is true`);
  }
});

test("C16 the calls don't grow, and the cache answers", () => {
  const { M, ids, right } = forty();
  cold(M);
  const ten = M.compared({ fits: ids.slice(0, 10) });
  cold(M);
  const all = M.compared({ fits: ids });
  assert.ok(ten > 0 && all <= ten && all <= 20, `${all} calls for 40 judged commits, ${ten} for 10`);
  assert.equal(M.compared({ fits: ids }), 0, 'a second process compares nothing');

  const f = statesFile(M), whole = fs.readFileSync(f, 'utf8');
  const altered = whole.replaceAll('its text unchanged', 'as the file says');
  assert.notEqual(altered, whole);
  fs.writeFileSync(f, altered);
  assert.match(M.ask({ fits: ids })[ids[0]][0].why, /as the file says/, 'the file answers');
  const other = JSON.parse(altered);
  other.head[0] = 0;
  for (const [what, text] of [['cut short', altered.slice(0, altered.length / 2)], ["another version's", JSON.stringify(other)]]) {
    fs.writeFileSync(f, text);
    const rows = M.ask({ fits: ids });
    assert.equal(right(rows), 40, 'forty judged commits');
    assert.doesNotMatch(rows[ids[0]][0].why, /as the file says/, `a file ${what} isn't read`);
  }
});

test('C16b any name, commit and earlier main', async () => {
  const { M, c } = world();
  const [day3, begin, bad] = M.ask({ at: [iso(3), iso(-30), 'nonsense'] });
  assert.deepEqual([day3, begin, bad], [c.asked, 'start', null]);
  const names = [{ name: 'web/mv.mjs#mover', at: c.first }, { name: 'web/s.mjs#+byDirect', at: c.first, ticket: 'w-22-c4b' }];
  const [then, now] = await M.askAll([{ names, main: day3 }, { names }]);
  assert.deepEqual(then.map(short), [['web/mv.mjs#mover', 'fits', [], false], ['web/s.mjs#+byDirect', 'new', [], false]]);
  assert.deepEqual(now.map(short), [['web/mv.mjs#mover', 'moved', ['web/mv2.mjs#mover'], true], ['web/s.mjs#+byDirect', 'added', ['web/s.mjs#byDirect'], true]]);
});

test("a linked repo's ticket is read in that repo", () => {
  assert.deepEqual(linked('whole').M.ask({ fits: ['console-04-after'] })['console-04-after'].map((x) => [x.entry, x.state]), [['src/keep.mjs#+keep', 'unclear'], ['src/more.mjs#+more', 'added']]);
  const { M, at } = linked('whole');
  assert.deepEqual(M.ask({ fits: ['console-01-a'] })['console-01-a'].map((r) => [...short(r), r.at]), [['src/a.mjs#x', 'moved', ['src/b.mjs#x'], true, at]]);
});

test('names git would quote', () => {
  assert.deepEqual(world().all['w-31-quote'].map(short), [
    ['web/é a.mjs#accent', 'moved', ['web/ü.mjs#accent'], true],
    ['web/ta\tb "q".mjs', 'gone', [], false],
    ['web/ünmoved.mjs', 'fits', [], false],
  ]);
});

test('an entry with a slash at its end or a dot at its start', () => {
  const { M, all } = world(), [bare, slash, keep, dot] = all['w-32-slash'];
  assert.equal(bare.state, 'wide');
  assert.deepEqual(slash, { ...bare, entry: 'web/wide/', why: slash.why });
  // the kit takes ./web/keep.mjs for another path than web/keep.mjs or for the same one: so does the read
  const same = M.ask({ overlap: ['./web/keep.mjs', 'web/keep.mjs'] });
  assert.deepEqual([keep.state, dot.state], ['fits', same ? 'fits' : 'new']);
});

test('two cold reads at once', async () => {
  const { M, ids, right } = forty();
  cold(M);
  for (const rows of await M.askAll([{ fits: ids }, { fits: ids }])) assert.equal(right(rows), 40);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(statesFile(M), 'utf8')).rows).length, 40, 'the file kept is whole');
});

test('symlinks and submodules', () => {
  const M = repoOf('fit-links'), git = (...args) => M.F.g(args, M.root);
  const link = (p, to) => { const at = path.join(M.root, p); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(to, at); git('add', '--', p); };
  const sub = (p, sha) => git('update-index', '--add', '--cacheinfo', `160000,${sha},${p}`);
  const first = M.commit(0, { 'web/keep.mjs': fn('keep'), 'web/away.mjs': fn('w1') + fn('w2'), 'web/tosub.mjs': fn('t1') + fn('t2') });
  link('web/link.mjs', 'keep.mjs');
  link('web/links/a.mjs', '../keep.mjs');
  link('web/links/b.mjs', '../away.mjs');
  link('web/old-link.mjs', 'dir/a.mjs');
  // commits git doesn't have, but for web/subhere's and web/twin's
  for (const [p, sha] of [['web/sub', '4'], ['web/subs/one', '5'], ['web/subgone', '1'], ['web/subold', '2'], ['web/subfile', '3']]) sub(p, sha.repeat(40));
  for (const p of ['web/subhere', 'web/twin']) sub(p, first);
  const asked = M.commit(1, { 'web/note.txt': 'links\n' });
  const want = {
    'web/link.mjs': ['fits', []], 'web/links': ['wide', []], 'web/links/**': ['wide', []], 'web/old-link.mjs': ['moved', ['web/new-link.mjs']],
    'web/away.mjs': ['split', ['web/away2.mjs']], 'web/away.mjs#w1': ['moved', ['web/away2.mjs#w1']],
    'web/sub': ['fits', []], 'web/subs': ['fits', []], 'web/tosub.mjs': ['split', []], 'web/subgone': ['gone', []], 'web/subold': ['moved', ['web/subnew']], 'web/subfile': ['fits', []], 'web/subhere': ['unclear', ['web/twin']],
  };
  M.ticket(2, 'w-01-links', Object.keys(want));
  git('mv', 'web/old-link.mjs', 'web/new-link.mjs');
  git('mv', 'web/away.mjs', 'web/away2.mjs');
  link('web/away.mjs', 'away2.mjs');
  git('rm', '-q', '--cached', 'web/subgone', 'web/subold', 'web/subfile', 'web/subhere', 'web/tosub.mjs');
  fs.unlinkSync(path.join(M.root, 'web/tosub.mjs'));
  sub('web/subnew', '2'.repeat(40));
  sub('web/tosub.mjs', '6'.repeat(40));
  M.commit(5, { 'web/subfile': 'a file now\n' });
  assert.deepEqual(M.ask({ fits: ['w-01-links'] })['w-01-links'].map((r) => [r.entry, r.state, r.to, r.at, r.warning]), Object.entries(want).map(([e, w]) => [e, ...w, asked, null]));
});

// what a repo may hold and seldom does
const rare = once(() => {
  const M = repoOf('fit-rare'), G = (day, ...args) => { const g = spawnSync('git', args, { cwd: M.root, env: { ...process.env, GIT_COMMITTER_DATE: iso(day), GIT_AUTHOR_DATE: iso(day) }, encoding: 'utf8' }); assert.equal(g.status, 0, g.stderr); };
  const verse = prose(30).replaceAll('line', 'verse'), zone = '// zone start\nrun(1);\n// zone end\n';
  M.commit(0, {
    'web/.gitattributes': '*.gen.mjs -diff\n', 'web/[id].mjs': fn('page') + fn('stay1'), 'web/tofold.mjs': fn('tf'),
    'web/b1.mjs': fn('inbuilt') + fn('stay2'), 'web/b2.mjs': fn('onlybuilt') + fn('stay3'), 'web/b3.mjs': fn('withnul') + fn('stay4'),
    'web/texts/a.txt': prose(30), 'web/texts/b.txt': verse, 'web/inner/a.txt': prose(30).replaceAll('line', 'inner'), 'web/inner/keep.txt': 'kept\n', 'web/mixed/a.txt': prose(30).replaceAll('line', 'mixed'), 'web/mixed/b.mjs': fn('mixedpart'),
    'web/data/a.json': times(100, 3), 'web/data/b.json': times(100, 5), 'web/zones/a.mjs': `${zone}${prose(9)}`, 'web/zones/b.mjs': 'run(2);\n',
    'web/h1.mjs': fn('hashed') + fn('stay5'), 'web/h2.mjs': fn('wholly'), 'web/h3.mjs': fn('globbed') + fn('stay6'),
    'web/tab.mjs': `export\tfunction\ttabbed() {}\n${fn('stay7')}`, 'web/fence.md': '# Setup\n\nwords\n\n# Rest\n\nmore\n', 'web/list.md': '# Listed\n\nwords\n\n# Rest\n\nmore\n',
    'web/readme/a.txt': words('readme', 30), 'web/module/a.txt': words('module', 30), 'web/marked/a.txt': words('marked', 30), 'web/shell.md': '# Install\n\nwords\n\n# Rest\n\nmore\n', 'web/swap/x.mjs': fn('swapped'), 'web/signs/a.mjs': `${zone}${words('signs', 30)}`,
    'web/was': 'a file\n', 'web/twice.mjs': fn('t1') + fn('t2'), 'web/older.mjs': fn('o1') + fn('o2'), 'web/older2.mjs': fn('o1') + fn('o2'), 'web/merged.mjs': fn('merged'),
  });
  M.commit(1, { 'web/was': null });
  const at = M.commit(1.5, { 'web/was/x.mjs': fn('wasx') });
  const T = {
    'w-01-parts': ['web/[id].mjs#page', 'web/[id].mjs#neverwas', 'web/[id].mjs#+soon', 'web/tofold.mjs#tf'],
    'w-02-built': ['web/b1.mjs#inbuilt', 'web/b2.mjs#onlybuilt', 'web/b3.mjs#withnul'],
    'w-03-folders': ['web/texts', 'web/texts/**', 'web/inner', 'web/mixed', 'web/data', 'web/zones', 'web/readme', 'web/module', 'web/marked', 'web/signs'],
    'w-08-later': ['web/later', 'web/later/**', 'web/emptied', 'web/emptied/**', 'web/swap', 'web/grown'],
    'w-09-early': ['web/later', 'web/emptied'],
    'w-04-hash': ['web/h1.mjs#hashed', 'web/h2.mjs', 'web/h3.mjs#globbed'],
    'w-05-odd': ['web/tab.mjs#tabbed', 'web/fence.md#setup', 'web/was', 'web/shell.md#install'],
    'w-06-went': ['web/twice.mjs', 'web/older.mjs'],
    'w-07-set': ['web/list.md#listed', 'web/merged.mjs', 'web/b1.mjs#inbuilt'],
  };
  for (const [id, touches] of Object.entries(T)) M.ticket(2, id, touches);
  for (const e of T['w-03-folders']) M.judge(2.5, 'w-03-folders', `entry:${e}`, at);
  for (const e of T['w-09-early']) M.judge(2.5, 'w-09-early', `entry:${e}`, at);
  G(3, 'checkout', '-qb', 'side');
  M.commit(3, { 'web/merged.mjs': null });
  G(3, 'checkout', '-q', 'main');
  M.commit(3.2, { 'web/swap/x.mjs': null });
  fs.rmSync(path.join(M.root, 'web/swap'), { recursive: true, force: true });
  M.commit(3.5, { 'web/later/n.mjs': fn('n1') + fn('n2'), 'web/emptied/e.mjs': many(list('q', 6)), 'web/swap': words('swap', 30), 'web/grown/e.mjs': many(list('g', 6)) });
  G(4, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  M.commit(5, { 'web/tofold.mjs': null, 'web/grown/e.mjs': '// emptied\n', 'web/grown/z.mjs': fn('latecomer'), 'web/grown2.mjs': many(list('g', 6)) });
  M.commit(6, {
    'web/[id].mjs': fn('stay1'), 'web/moved.mjs': fn('page'), 'web/tofold.mjs/index.mjs': fn('index'), 'web/tf2.mjs': fn('tf'),
    'web/b1.mjs': fn('stay2'), 'web/b1a.mjs': fn('inbuilt'), 'web/b1b.gen.mjs': fn('inbuilt'), 'web/b2.mjs': fn('stay3'), 'web/b2.gen.mjs': fn('onlybuilt'), 'web/b3.mjs': fn('stay4'), 'web/b3a.mjs': fn('withnul'), 'web/b3b.mjs': `const nul = '\0';\n${fn('withnul')}`,
    'web/texts/a.txt': 'stub\n', 'web/texts/b.txt': 'stub\n', 'web/else/a.txt': prose(30), 'web/else/b.txt': verse, 'web/inner/a.txt': 'stub\n', 'web/inner/a2.txt': prose(30).replaceAll('line', 'inner'), 'web/mixed/a.txt': 'stub\n', 'web/else/m.txt': prose(30).replaceAll('line', 'mixed'),
    'web/data/a.json': times(100, 7), 'web/data/b.json': times(100, 11), 'web/zones/a.mjs': `run(1);\n${prose(9)}`,
    'web/h1.mjs': fn('stay5'), 'web/c#/h.mjs': fn('hashed'), 'web/h2.mjs': null, 'web/h#2.mjs': fn('wholly'), 'web/h3.mjs': fn('stay6'), 'web/[h].mjs': fn('globbed'),
    'web/tab.mjs': fn('stay7'), 'web/tab2.mjs': 'export\tfunction\ttabbed() {}\n', 'web/fence.md': '# Rest\n\nmore\n', 'web/fence2.md': '# Other\n\n```\n# setup\n```\n', 'web/list.md': '# Rest\n\nmore\n', 'web/list2.md': '# Listed\n\nwords\n',
    'web/readme/a.txt': 'stub\n', 'web/readme/README.md': '# Moved\n\nSee ../else.\n', 'web/else/r.txt': words('readme', 30), 'web/module/a.txt': 'stub\n', 'web/module/index.mjs': fn('entrance'), 'web/else/mo.txt': words('module', 30), 'web/marked/a.txt': '# zone start\nstub\n# zone end\n', 'web/else/ma.txt': words('marked', 30),
    'web/later/n.mjs': null, 'web/after/n.mjs': fn('n1') + fn('n2'), 'web/emptied/e.mjs': '// emptied\n', 'web/emptied2.mjs': many(list('q', 6)), 'web/swap': 'stub\n', 'web/swap2': words('swap', 30),
    'web/signs/a.mjs': zone, 'web/else/s.mjs': words('signs', 30),
    'web/insa.md': '# Unclosed\n\n```\nto the end of the file\n', 'web/shell.md': '# Rest\n\nmore\n', 'web/inst.md': '# Install\n\nwords\n', ...Object.fromEntries(list('web/doc', 6).map((f, i) => [`${f}.md`, `# Doc ${i}\n\n~~~sh\n\`\`\`\n# install\n~~~\n`])),
    'web/was/x.mjs': null, 'web/is/x.mjs': fn('wasx'), 'web/twice.mjs': null, 'web/twice1.mjs': fn('t1') + fn('t2'), 'web/twice2.mjs': fn('t1') + fn('t2'), 'web/older.mjs': null,
  });
  return { M, all: M.ask({ fits: Object.keys(T) }) };
});

test('a part is judged by itself, whatever its path looks like', () => {
  assert.deepEqual(rare().all['w-01-parts'].map(short), [
    ['web/[id].mjs#page', 'moved', ['web/moved.mjs#page'], true],
    ['web/[id].mjs#neverwas', 'gone', [], false],
    ['web/[id].mjs#+soon', 'new', [], false],
    ['web/tofold.mjs#tf', 'moved', ['web/tf2.mjs#tf'], true],
  ]);
});

test('a part in a file git holds to be binary is still found', () => {
  assert.deepEqual(rare().all['w-02-built'].map(short), [
    ['web/b1.mjs#inbuilt', 'unclear', ['web/b1a.mjs#inbuilt', 'web/b1b.gen.mjs#inbuilt'], false],
    ['web/b2.mjs#onlybuilt', 'moved', ['web/b2.gen.mjs#onlybuilt'], true],
    ['web/b3.mjs#withnul', 'unclear', ['web/b3a.mjs#withnul', 'web/b3b.mjs#withnul'], false],
  ]);
});

test('a folder of files with no parts is compared by its lines', () => {
  assert.deepEqual(rare().all['w-03-folders'].map(short), [
    ['web/texts', 'split', ['web/else/a.txt', 'web/else/b.txt'], false],
    ['web/texts/**', 'split', ['web/else/a.txt', 'web/else/b.txt'], false],
    ['web/inner', 'fits', [], false], // what moved inside it hasn't left
    ['web/mixed', 'fits', [], false], // it has a part, and that is still there
    ['web/data', 'fits', [], false], // refreshed
    ['web/zones', 'fits', [], false], // a mark taken out
    // what it has now doesn't matter: a README left behind, a new module, a marked region
    ['web/readme', 'split', ['web/else/r.txt'], false],
    ['web/module', 'split', ['web/else/mo.txt'], false],
    ['web/marked', 'split', ['web/else/ma.txt'], false],
    ['web/signs', 'fits', [], false], // all it had was a marked region, and it still has it
  ]);
  assert.ok(rare().all['w-03-folders'][0].lost > 0.9);
});

test('a folder made after its entry was written is judged from its making', () => {
  const { all } = rare();
  assert.deepEqual(all['w-08-later'].map(short), [
    ['web/later', 'unclear', ['web/after/n.mjs'], false],
    ['web/later/**', 'unclear', ['web/after/n.mjs'], false],
    ['web/emptied', 'split', ['web/emptied2.mjs'], false],
    ['web/emptied/**', 'split', ['web/emptied2.mjs'], false],
    ['web/swap', 'split', ['web/swap2'], false], // a folder when it was written, then a file
    ['web/grown', 'split', ['web/grown2.mjs'], false], // from its first making, though a file came to it later
  ]);
  assert.deepEqual(all['w-09-early'].map(short), [
    ['web/later', 'unclear', ['web/after/n.mjs'], false],
    ['web/emptied', 'split', ['web/emptied2.mjs'], false],
  ]);
});

test("a place no entry could name isn't certain", () => {
  assert.deepEqual(rare().all['w-04-hash'].map(short), [
    ['web/h1.mjs#hashed', 'unclear', ['web/c#/h.mjs#hashed'], false],
    ['web/h2.mjs', 'unclear', ['web/h#2.mjs'], false],
    ['web/h3.mjs#globbed', 'unclear', ['web/[h].mjs#globbed'], false],
  ]);
});

test('tabs in a declaration, a # in a code fence, and a folder where a file was', () => {
  assert.deepEqual(rare().all['w-05-odd'].map(short), [
    ['web/tab.mjs#tabbed', 'moved', ['web/tab2.mjs#tabbed'], true],
    ['web/fence.md#setup', 'gone', [], false],
    ['web/was', 'unclear', ['web/is/x.mjs'], false],
    ['web/shell.md#install', 'moved', ['web/inst.md#install'], true], // six others say it in a code block
  ]);
});

test('a file that left main says where each part went, though its content is whole elsewhere', () => {
  const [twice, older] = rare().all['w-06-went'], both = ['web/twice1.mjs', 'web/twice2.mjs'];
  assert.deepEqual([twice.state, twice.to, twice.went], ['unclear', both, { t1: both, t2: both }]);
  assert.deepEqual([older.state, older.to, older.went], ['unclear', ['web/older2.mjs'], {}]); // they were there before
});

test("a person's git settings change no answer", () => {
  const { M, all } = rare(), id = 'w-07-set';
  assert.deepEqual(all[id].map((r) => r.state), ['moved', 'gone', 'unclear']);
  const set = { 'grep.lineNumber': 'true', 'grep.column': 'true', 'color.ui': 'always', 'log.diffMerges': 'dense-combined', 'submodule.recurse': 'true', 'diff.ignoreSubmodules': 'all', 'log.showSignature': 'true' };
  const env = { GIT_CONFIG_COUNT: String(Object.keys(set).length) };
  Object.entries(set).forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v; });
  cold(M);
  assert.deepEqual(M.ask({ fits: [id] }, { env })[id], all[id]);
});

test('kept rows give way to a newer main, a landing and changed component lines', () => {
  const M = repoOf('fit-kept'), id = 'w-02-asks', states = () => M.ask({ fits: [id] })[id].map((r) => r.state);
  M.commit(0, { 'web/a.mjs': fn('a') + fn('b'), 'web/gone.mjs': fn('g'), 'web/s.mjs': fn('s') });
  M.ticket(2, 'w-01-dep', ['web/s.mjs']);
  M.ticket(2, id, ['web/a.mjs#a', 'web/gone.mjs', 'web/s.mjs#+x'], { depends_on: ['w-01-dep'] });
  assert.deepEqual(states(), ['fits', 'fits', 'new']);
  M.commit(3, { 'web/a.mjs': fn('b'), 'web/a2.mjs': fn('a'), 'web/gone.mjs': null });
  const did = M.commit(4, { 'web/s.mjs': fn('s') + fn('x') });
  assert.deepEqual(states(), ['moved', 'gone', 'unclear']);
  // main stays, and the ticket this one waits on is said to have landed
  M.put(5, { op: 'set', id: 'w-01-dep', done_elsewhere: { commit: did, pr: null, why: 'landed with another', landed_at: iso(4) } });
  assert.deepEqual(states(), ['moved', 'gone', 'added']);

  // a linked repo's main stays while home changes whose line its files are in
  const { M: L } = linked('whole'), place = () => L.ask({ fits: ['console-01-a'] })['console-01-a'].map((r) => r.state);
  assert.deepEqual(place(), ['moved']);
  L.F.edit((j) => { j.components.console = { link: 'console', owns: ['src/a.mjs'] }; j.components.other = { link: 'console', owns: ['src/b.mjs'] }; });
  L.F.g(['commit', '-qam', 'two lines'], L.F.old);
  L.F.g(['push', '-q', 'origin', 'main'], L.F.old);
  assert.deepEqual(place(), ['unclear']);
});

test('edges', async () => {
  const { M, c } = world();
  M.ticket(2, 'w-40-none', null);
  M.ticket(2, 'w-41-odd', ['web/mv.mjs#mover', 'web/mv.mjs#mover', 'web/two\nlines.mjs', 'web/never.mjs']);
  M.put(9, { op: 'set', id: 'w-41-odd', judged: { 'entry:web/never.mjs': { why: 'no commit named' } } });
  const names = [{ name: 'web/dead.mjs', at: c.first }];
  const [none, got, nowhere, notOne] = await M.askAll([{ fits: [] }, { fits: ['w-40-none', 'w-41-odd'] }, { names, repo: 'nowhere' }, { names, main: NO_SHA }]);
  assert.deepEqual(none, {});
  assert.deepEqual(got['w-40-none'], []);
  const [a, b, newline, unnamed] = got['w-41-odd'];
  assert.deepEqual(a, b);
  assert.equal(a.state, 'moved');
  assert.equal(newline.state, 'new');
  assert.deepEqual([unnamed.state, unnamed.at], ['unclear', null]);
  for (const [r] of [nowhere, notOne]) assert.ok(r.state === 'fits' && r.warning);
  assert.throws(() => M.ask({ names: [{ name: 5, at: c.first }] }), /TypeError/);
});

// ---- ticket judge ----
const SUP = { DEVTEAM_ROLE: 'supervisor' }, planner = (feature) => ({ DEVTEAM_ROLE: 'planner', DEVTEAM_FEATURE: feature }), worker = (id) => ({ DEVTEAM_ROLE: 'worker', DEVTEAM_TICKET: id });
const did = async (M, args, role) => { const r = await M.run(args, role).done; assert.equal(r.code, 0, `${args.join(' ')}: ${r.stderr}`); };
const judging = async (M, args, role = SUP, opts = {}) => { const r = await M.run(['ticket', 'judge', ...args], role, opts).done; return { code: r.code, text: `${r.stdout}\n${r.stderr}` }; };
const judged = async (M, args, role) => { const r = await judging(M, args, role); assert.equal(r.code, 0, `${args.join(' ')}: ${r.text}`); return r.text; };
// each [args, words, role, opts] is refused with those words and nothing is written: asked side by side
const refused = async (M, cases) => {
  const before = M.logBytes();
  const got = await Promise.all(cases.map(([args, , role, opts]) => judging(M, args, role, opts)));
  cases.forEach(([args, words], i) => { assert.equal(got[i].code, 1, `${args.join(' ')}: ${got[i].text}`); assert.match(got[i].text.trim(), /^devteam: /, 'said, not thrown'); assert.ok(got[i].text.includes(words), `${args.join(' ')} says "${words}": ${got[i].text}`); });
  assert.deepEqual(M.logBytes(), before, 'nothing is written');
};
const logged = (M, want) => {
  const d = path.join(M.F.old, 'docs/devteam/run/log');
  return fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')).sort().flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter(want);
};
const WHY = ['--why', 'looked at it'];

const court = once(() => {
  const M = repoOf('fit-court');
  M.commit(0, { 'web/big.mjs': many(list('b', 8)), 'web/wide/a.mjs': fn('wa'), 'web/wide/b.mjs': fn('wb'), 'web/dead.mjs': fn('deadfn'), 'web/mv.mjs': fn('mover') + fn('stay'), 'web/keep.mjs': fn('keep'), 'web/own.mjs': fn('own'), 'web/late.mjs': fn('late') });
  M.ticket(2, 'w-01-judge', ['web/big.mjs', 'web/wide', 'web/dead.mjs']);
  M.ticket(2, 'w-02-parts', ['web/dead.mjs#deadfn', 'web/mv.mjs#mover', 'web/keep.mjs#+keep', 'web/keep.mjs#+soon']);
  M.ticket(2, 'w-03-claimed', ['web/keep.mjs']);
  M.ticket(2, 'w-04-built', ['web/big.mjs']);
  M.ticket(2, 'w-05-planned', ['web/wide']);
  M.ticket(2, 'w-06-doc', ['web/mv.mjs#mover']);
  M.ticket(2, 'w-07-building', ['web/own.mjs']);
  M.ticket(2, 'w-08-waits', ['web/late.mjs']);
  M.ticket(2, 'w-09-loses', ['web/mv.mjs', 'web/keep.mjs']);
  M.ticket(2, 'w-10-other', ['web/keep.mjs'], { feature: 'other' });
  M.ticket(2, 'w-11-superseded', ['web/keep.mjs'], { superseded_by: 'w-01-judge' });
  M.ticket(2, 'w-12-merged', ['web/keep.mjs']);
  const did = M.land(3, 'w-12-merged', { 'web/note.txt': 'merged\n' });
  M.ticket(4, 'w-13-elsewhere', ['web/keep.mjs'], { done_elsewhere: { commit: did, pr: null, why: 'landed with another', landed_at: iso(3) } });
  M.commit(6, { 'web/big.mjs': '// moved\n', 'web/x1.mjs': many(list('b', 8)), 'web/dead.mjs': null, 'web/mv.mjs': fn('stay'), 'web/mv2.mjs': fn('mover') });
  M.push();
  claimLine(M, 7, 'w-07-building', { event: 'new', parts: ['web/own.mjs'] });
  return { M, head: M.F.g(['rev-parse', 'origin/main'], M.root) };
});

test('C7 the supervisor judges an entry', async () => {
  const { M, head } = court(), id = 'w-01-judge', T = ['web/big.mjs', 'web/wide', 'web/dead.mjs'];
  const states = () => M.ask({ fits: [id] })[id].map((r) => [r.entry, r.state]);
  assert.deepEqual(states(), [[T[0], 'split'], [T[1], 'wide'], [T[2], 'gone']]);
  // at once: three lines, and each stands
  const said = await Promise.all(T.map((e) => judged(M, [id, e, ...WHY])));
  said.forEach((text, i) => assert.ok(text.includes(`judged entry:${T[i]} of ${id} right at ${head}`), text));
  assert.deepEqual(logged(M, (l) => l.type === 'ticket' && l.op === 'set' && l.id === id).map((l) => l.judged).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    [...T].sort().map((e) => ({ [`entry:${e}`]: { at: head, why: 'looked at it' } })));
  assert.deepEqual(logged(M, (l) => l.type === 'act' && l.refs?.includes(id)).map((a) => [a.class, a.reversible, a.refs, a.what]).sort(),
    T.map((e) => ['replan-within-feature', true, [id], `judged "${e}" of ticket ${id} right at ${head.slice(0, 12)}: looked at it`]).sort());
  assert.deepEqual(states(), [[T[0], 'fits'], [T[1], 'fits'], [T[2], 'new']]);
});

test('C8 a document’s name judged leaves the entry of that name as it was', async () => {
  const { M, head } = court(), id = 'w-06-doc', rows = () => JSON.stringify(M.ask({ fits: [id] })[id]);
  const was = rows();
  assert.match(was, /"moved"/);
  assert.match(await judged(M, [id, 'web/mv.mjs#mover', ...WHY, '--doc']), new RegExp(`judged doc:web/mv.mjs#mover of ${id} right at ${head}`));
  assert.equal(rows(), was);
});

test("C9 a part that isn't at main, and a building ticket", async () => {
  const { M } = court();
  await refused(M, [
    [['w-02-parts', 'web/dead.mjs#deadfn', ...WHY], "web/dead.mjs#deadfn isn't at main: name its new place, or #+deadfn if the ticket adds it"],
    [['w-02-parts', 'web/mv.mjs#mover', ...WHY], 'web/mv2.mjs#mover'],
    [['w-02-parts', 'web/keep.mjs#+keep', ...WHY], 'main has it: name it without +'],
  ]);
  // one that claimed its parts and builds, one that builds with no claim line, one that claimed at its launch and plans
  const three = [['w-03-claimed', 'web/keep.mjs'], ['w-04-built', 'web/big.mjs'], ['w-05-planned', 'web/wide']];
  const phases = (...to) => Promise.all(three.map(([id], i) => did(M, ['phase', to[i]], worker(id))));
  await phases('build', 'build', 'plan');
  const a = claimLine(M, 8, 'w-03-claimed', { event: 'new', parts: ['web/keep.mjs'] }), b = claimLine(M, 8, 'w-05-planned', { event: 'new', parts: ['web/wide'] });
  await refused(M, three.map(([id, e]) => [[id, e, ...WHY], `${id} is building: judging "${e}" now would drop its hold on where that code went. Park it first`]));
  await phases('parked', 'parked', 'parked');
  // no phase ends a claim's line yet (endClaim has no caller): these are the lines parking will write
  claimLine(M, 9, 'w-03-claimed', { event: 'end', of: a, cause: 'parked' });
  claimLine(M, 9, 'w-05-planned', { event: 'end', of: b, cause: 'parked' });
  await Promise.all(three.map(([id, e]) => judged(M, [id, e, ...WHY])));
});

test('C10 who may judge', async () => {
  const { M } = court(), mine = planner('chores'), body = JSON.stringify({ title: 'a new one', feature: 'chores', component: 'web', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['web/wide'], done_when: ['the whole of it is done'] });
  await Promise.all(['w-20-mine', 'w-21-started', 'w-22-ruled'].map((id) => did(M, ['ticket', 'add', id, '--json', body], mine)));
  M.F.ok(M.F.old, ['phase', 'spec'], worker('w-21-started'));
  await judged(M, ['w-22-ruled', 'web/wide', ...WHY]);
  const acts = () => logged(M, (l) => l.type === 'act').length, was = acts();
  await judged(M, ['w-20-mine', 'web/wide', ...WHY], mine);
  assert.equal(acts(), was, 'a planner writes no act');
  assert.equal(M.ask({ judgements: 'w-20-mine' })['entry:web/wide'].by, 'plan-chores');
  await refused(M, [
    [['w-10-other', 'web/keep.mjs', ...WHY], 'plan-chores may only change the feature "chores" and its tickets', mine],
    [['w-06-doc', 'web/mv.mjs', ...WHY], 'w-06-doc was made by the supervisor', mine],
    [['w-21-started', 'web/wide', ...WHY], 'w-21-started has a worker that started', mine],
    [['w-22-ruled', 'web/wide', ...WHY], 'the supervisor has judged names of w-22-ruled', mine],
    [['w-20-mine', 'web/wide', ...WHY], 'tickets are written by the supervisor or a planner (plan-<feature>)', worker('w-20-mine')],
  ]);
});

test('C11 judged is not written by hand', async () => {
  const { M } = court(), before = M.logBytes();
  const cases = [{ 'entry:web/big.mjs': { at: NO_SHA, why: 'x' } }, null].flatMap((v, i) => ['add', 'set'].flatMap((sub) => {
    const body = JSON.stringify({ title: 't', feature: 'chores', component: 'web', kind: 'build', size: 'S', risk: 'normal', serves: [], depends_on: [], touches: ['web/keep.mjs'], done_when: ['the whole of it is done'], judged: v });
    const file = path.join(M.F.base, `body-${i}.json`), id = sub === 'add' ? 'w-30-hand' : 'w-01-judge';
    fs.writeFileSync(file, body);
    return [['ticket', sub, id, '--json', body], ['ticket', sub, id, '--file', file]];
  }));
  for (const [i, r] of (await Promise.all(cases.map((args) => M.run(args, SUP).done))).entries()) {
    assert.equal(r.code, 1, cases[i].join(' '));
    assert.match(r.stderr, /ticket judge/);
  }
  assert.deepEqual(M.logBytes(), before);
});

test('with --doc a building ticket and an unclaimed name are no reason to refuse', async () => {
  const { M, head } = court();
  assert.match(await judged(M, ['w-07-building', ...WHY, '--doc', 'web/nowhere.mjs#x']), new RegExp(`judged doc:web/nowhere.mjs#x of w-07-building right at ${head}`));
  assert.equal(M.ask({ judgements: 'w-07-building' })['doc:web/nowhere.mjs#x'].commit, head);
});

test('each refusal says its own words', async () => {
  const { M } = court(), usage = 'usage: ticket judge <id> "<name>" --why "<why>" [--doc]', needs = 'ticket judge needs --why "<why>" (1 to 300 characters)', long = 'a name is one line of at most 300 characters';
  await refused(M, [
    [[], usage],
    [['w-01-judge', ...WHY], usage],
    [['w-01-judge', 'web/big.mjs', ...WHY, '--doc', 'web/wide'], usage], // two names: which one?
    [['w-99-none', 'web/keep.mjs', ...WHY], 'no ticket w-99-none'],
    [['w-11-superseded', 'web/keep.mjs', ...WHY], 'w-11-superseded is superseded: nothing to judge'],
    [['w-12-merged', 'web/keep.mjs', ...WHY], 'w-12-merged is merged: nothing to judge'],
    [['w-13-elsewhere', 'web/keep.mjs', ...WHY], 'w-13-elsewhere is done elsewhere: nothing to judge'],
    [['w-01-judge', 'web/big.mjs'], needs],
    [['w-01-judge', 'web/big.mjs', '--why', '  '], needs],
    [['w-01-judge', 'web/big.mjs', '--why', 'x'.repeat(301)], needs],
    [['w-01-judge', 'x'.repeat(301), ...WHY], long],
    [['w-01-judge', 'web/big.mjs\nweb/x', ...WHY], long],
    [['w-01-judge', 'web/big', ...WHY], 'w-01-judge doesn\'t claim "web/big": it claims web/big.mjs, web/wide, web/dead.mjs'],
  ]);
  const U = linked('empty').M, blind = "or its main can't be read";
  await refused(U, [['companion-01-blind', 'app/index.js'], ['console-01-a', 'src/a.mjs#x']].flatMap(([id, e]) => [[[id, e, ...WHY], blind], [[id, e, ...WHY, '--doc'], blind]]));
});

test('a git call that fails is no answer', async () => {
  const { M } = court();
  const blind = (call) => {
    const s = M.shim();
    s.fail(call);
    return refused(M, ['web/dead.mjs#deadfn', 'web/keep.mjs#+soon'].map((e) => [['w-02-parts', e, ...WHY], "or its main can't be read", SUP, { env: s.env }]));
  };
  for (const call of ['--diff-filter', 'ls-tree', 'grep']) {
    cold(M);
    await blind(call);
  }
  cold(M);
  await blind('--batch-check'); // read for the ticket's own row alone: main has the file as it was asked
  // with that row kept, only the question about main fails
  for (const call of ['ls-tree', 'grep']) {
    cold(M);
    M.ask({ fits: ['w-02-parts'] });
    await blind(call);
  }
});

test("the refusals come in the spec's order", async () => {
  const { M } = court();
  await refused(M, [
    [[], 'usage: ticket judge', worker('w-01-judge')], // 1 before 2
    [['w-99-none', 'web/keep.mjs', ...WHY], 'tickets are written by', worker('w-01-judge')], // 2 before 3
    [['w-11-superseded', 'web/keep.mjs', ...WHY], 'is superseded: nothing to judge', planner('other')], // 3 before 4
    [['w-10-other', 'web/keep.mjs'], 'may only change the feature "chores"', planner('chores')], // 4 before 5
    [['w-01-judge', 'web/unclaimed.mjs'], 'ticket judge needs --why'], // 5 before 7
    [['w-07-building', 'web/unclaimed.mjs', ...WHY], 'doesn\'t claim "web/unclaimed.mjs"'], // 7 before 8
  ]);
  await refused(linked('empty').M, [[['companion-02-building', 'README.md', ...WHY], 'is building']]); // 8 before 9
});

test('a claim taken while the command waits stops it', async () => {
  const { M } = court();
  const t0 = Date.now();
  await judged(M, ['w-09-loses', 'web/mv.mjs', ...WHY]);
  const enough = Math.max(3000, 3 * (Date.now() - t0));
  const h = await M.hold(path.join(M.F.base, 'held'));
  const two = [M.run(['ticket', 'judge', 'w-08-waits', 'web/late.mjs', ...WHY], SUP), M.run(['ticket', 'judge', 'w-09-loses', 'web/keep.mjs', ...WHY], SUP)];
  const first = await Promise.race([...two.map((r) => r.done), new Promise((res) => { setTimeout(res, enough, 'waiting'); })]);
  assert.equal(first, 'waiting', 'neither ends while the lock is held');
  claimLine(M, 10, 'w-08-waits', { event: 'new', parts: ['web/late.mjs'] });
  M.put(10, { op: 'set', id: 'w-09-loses', touches: ['web/mv.mjs'] });
  const before = M.logBytes();
  await h.letGo();
  const [claimed, dropped] = await Promise.all(two.map((r) => r.done));
  assert.deepEqual([claimed.code, dropped.code], [1, 1]);
  assert.match(claimed.stderr, /w-08-waits is building/);
  assert.match(dropped.stderr, /w-09-loses doesn't claim "web\/keep\.mjs"/);
  assert.deepEqual(M.logBytes(), before);
});

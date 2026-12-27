// globsOverlap (lib/graph.mjs) decides whether two tickets' touches can meet on one path, so whether
// one waits for the other. It may report an overlap that isn't real; it misses one only for a folder
// named like a file (next.js) and written with no slash, which O2 therefore leaves out.
//   O1 a folder and a glob that goes beneath it by a wildcard, both ways round
//   O2 no generated pair has a path both match and no overlap reported (fixed seed, printed)
//   O3 pairs in the shapes real tickets use that share no path stay apart, so nothing new waits
//   O4 what counts as a file: a name only files go by, unless it is written with a slash
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globsOverlap, hasWild, pathMatches, touchPath } from '../docs/devteam/scripts/lib/graph.mjs';

const both = (a, b, want, why = '') => {
  assert.equal(globsOverlap(a, b), want, `globsOverlap('${a}', '${b}')${why}`);
  assert.equal(globsOverlap(b, a), want, `globsOverlap('${b}', '${a}')${why}`);
};

// [folder, glob, a path both match]
const BENEATH = [
  ['src/a', 'src/*/x.js', 'src/a/x.js'],
  ['src/a', 'src/**/x.js', 'src/a/b/x.js'],
  ['src/a', 'src/*/*.js', 'src/a/x.js'],
  ['src/a', '*/a/x.js', 'src/a/x.js'],
  ['src/a', '**/x.js', 'src/a/x.js'],
  ['src/a', 'src/**.js', 'src/a/x.js'],
  ['src/a', 'src/*/**/', 'src/a/x.js'],
  ['src/a/', 'src/*/x.js', 'src/a/x.js'],
  ['src/a/b', 'src/*/b/*/x.js', 'src/a/b/c/x.js'],
  ['src/a', 'src/?/x.js', 'src/a/x.js'],
  ['src/a', 'src/{a,b}/x.js', 'src/a/x.js'],
  ['src/a', 'src/{a/x,b}.js', 'src/a/x.js'],
  ['src/a', 'src/{b,a/c/x}.js', 'src/a/c/x.js'],
  ['src/a/c', 'src/{b,a/c/x}.js', 'src/a/c/x.js'],
  ['.github', '*/workflows/x.yml', '.github/workflows/x.yml'],
  ['pkg/1.0.0', 'pkg/*/x.js', 'pkg/1.0.0/x.js'],
  ['site.nyc', '*/package.json', 'site.nyc/package.json'],
];
for (const [dir, glob, p] of BENEATH) {
  test(`O1 ${dir} and ${glob} overlap: both match ${p}`, () => {
    assert.ok(pathMatches(dir, p) && pathMatches(glob, p), `both match ${p}`);
    both(dir, glob, true);
  });
}

const SEED = 1701, PAIRS = 12000;
test(`O2 no pair of ${PAIRS} generated ones shares a path and is reported apart (seed ${SEED})`, (t) => {
  t.diagnostic(`seed ${SEED}`);
  let s = SEED;
  const rnd = (n) => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) % n; };
  const pick = (xs) => xs[rnd(xs.length)];
  const DIRS = ['a', 'b', 'ab', '.c', '1.0', 'b.nyc'], FILES = ['a', 'b', 'x.js', 'ax.js', 'x.ts'];
  // every path of up to four names: folders, then a file
  let dirs = [''];
  const paths = [];
  for (let depth = 0; depth < 4; depth++) { for (const d of dirs) for (const f of FILES) paths.push(d + f); dirs = dirs.flatMap((d) => DIRS.map((n) => `${d}${n}/`)); }
  const folder = () => Array.from({ length: 1 + rnd(3) }, () => pick(DIRS)).join('/');
  const seg = () => pick([...DIRS, ...DIRS, '*', '*', '**', '?', 'a*', '*b', '{a,b}', '{a/b,.c}', '{ab,b/a/b}']);
  const last = () => pick(['*', '**', '**/', '*.js', '**.js', 'x.*', '?', 'x.js', '*x.js', '{x,ax}.js', '{x.js,a/x.ts}', 'a']);
  const glob = () => { for (;;) { const g = [...Array.from({ length: rnd(4) }, seg), last()].join('/'); if (hasWild(g)) return g; } };
  const KINDS = {
    folder: () => folder() + pick(['', '', '/']),
    file: () => `${pick(['', `${folder()}/`])}${pick(FILES)}`,
    part: () => touchPath(`${folder()}/${pick(['x.js', 'ax.js'])}#${pick(['', '+'])}fn`),
    glob,
  };
  const seen = new Map();
  const matched = (e) => { if (!seen.has(e)) seen.set(e, new Set(paths.filter((p) => pathMatches(e, p)))); return seen.get(e); };
  let shared = 0, beneath = 0;
  for (let i = 0; i < PAIRS; i++) {
    const ka = pick(Object.keys(KINDS)), kb = pick([...Object.keys(KINDS), 'glob', 'glob']), a = KINDS[ka](), b = KINDS[kb]();
    const mb = matched(b), p = [...matched(a)].find((x) => mb.has(x));
    if (p === undefined) continue;
    shared++;
    if (ka === 'folder' && kb === 'glob' && !pathMatches(b, a.replace(/\/$/, ''))) beneath++;
    both(a, b, true, `: both match ${p} (seed ${SEED}, pair ${i})`);
  }
  t.diagnostic(`${shared} pairs share a path; ${beneath} are a folder and a glob that meets it only beneath`);
  assert.ok(shared >= 1200 && beneath >= 150, `the pairs are worth checking: ${shared} share a path, ${beneath} beneath a folder`);
});

// Shapes from real touches: files, parts' files, folders, a folder's **, name families, brace lists.
const APART = [
  ['app/src/views/canvas/index.tsx', 'app/src/views/canvas/**/index.ts'],
  ['app/src/views/canvas/core/page.ts', 'app/src/views/canvas/**/index.ts'],
  ['app/src/views/canvas/core/canvas.css', 'app/src/views/canvas/**/index.ts'],
  ['app/src/views/canvas/panels/layers.ts', 'app/src/views/canvas/**/index.ts'],
  ['app/src/views/board', 'app/src/views/canvas/**/index.ts'],
  ['docs/kit/scripts/lib/graph.mjs', 'test/**'],
  ['docs/kit/scripts/lib/graph.mjs', 'docs/kit/scripts/*.mjs'],
  ['docs/kit/scripts/lib/graph.mjs', 'docs/**/*.md'],
  ['docs/kit/process/worker.md', 'docs/kit/scripts/**'],
  ['docs/kit/scripts', 'docs/kit/*.mjs'],
  ['docs/kit/scripts', 'docs/kit/process/**'],
  ['docs/kit/scripts', 'docs/*/process/*.md'],
  ['test/lib', 'test/*.test.mjs'],
  ['test/lib', 'test/dashboard.*.test.mjs'],
  ['test/lib/cli.mjs', 'test/lib/chrome-*.mjs'],
  ['test/fixtures', 'test/kit.*.test.mjs'],
  ['test/fixtures/app-build', 'test/fixtures/box-*/**'],
  ['test/fixtures/app-build/', 'test/fixtures/alpha-build/**'],
  ['test/fixtures/canvas/a.json', 'test/fixtures/canvas/golden-*'],
  ['test/split/overlay', 'test/split/ledger/**'],
  ['test/split/overlay/apps', 'test/split/*/tests/*.json'],
  ['test/timings.json', 'test/**/*.test.mjs'],
  ['test/cli-modules.test.mjs', 'test/*/lib/*.mjs'],
  ['app/public/fonts', 'app/src/**'],
  ['app/src/lib/shell-nav.ts', 'app/src/lib/board-*.ts'],
  ['app/src/shared/flash', 'app/src/{views,lib}/**'],
  ['app/src/shared/flash', 'app/{lib/flash,views/shared}/*.ts'],
  ['.github/workflows/', 'docs/**/*.yml'],
  ['.github/workflows/test.yml', '.github/*/release-*.yml'],
  ['cloud/Dockerfile', 'cloud/*.sh'],
  ['cloud/Dockerfile', 'cloud/**/*.sh'],
  ['server/Gemfile', 'server/**/*.rb'],
  ['server/Gemfile.lock', 'server/**/*.rb'],
  ['server/.gitignore', 'server/**/*.rb'],
  ['server/.node-version', 'server/**/*.rb'],
  ['LICENSE', '**/*.md'],
  ['package.json', 'apps/*/package.json'],
  ['test/dashboard.viewer.test.mjs', 'test/dashboard-*.test.mjs'],
  ['docs/kit/scripts/lib/graph.mjs', 'docs/kit/scripts/lib/reviews.mjs'],
  ['test/split', 'test/split-guard'],
  ['test/split/overlay/a/**', 'test/split/ledger/**'],
  ['test/kit.*.test.mjs', 'test/machine.*.test.mjs'],
];
test(`O3 ${APART.length} pairs in the shapes real tickets use share no path and stay apart`, () => {
  assert.ok(APART.length >= 30);
  for (const [a, b] of APART) both(a, b, false);
});

test('O4 a name only files go by has nothing beneath; written with a slash, or not known, it is a folder', () => {
  for (const f of ['x.js', 'x.test.mjs', 'README.MD', 'intro.mp4', 'Gemfile', '.gitignore', '.node-version', '.env.example', 'go.mod']) both(`web/${f}`, 'web/**/*.rb', false);
  both('Gemfile', '**/*.rb', false);
  for (const d of ['next.js/', 'conf.d', 'site.nyc', '.config', '.github', 'Profile', 'OLDREADME', 'bin']) both(`web/${d}`, 'web/*/x.rb', true);
  both('web/next.js', 'web/next.js/*.rb', true, ': the glob itself names it as a folder');
  both('web/x.js', 'web/**/*.js', true, ': the glob matches the file');
  for (const g of ['src/*/', 'src/*/b/', '**/b/']) both('src/a', g, false, ': a glob that ends in a slash matches no path');
});

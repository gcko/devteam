// kit-2297: test.yml's build-apps restores the apps' build from a cache instead of building it. A cached
// build is only right while its key covers everything the build reads, so this file finds what that is from
// the apps themselves (each app's own folder, its build script's files, what its imports, stylesheets and
// configs lead to outside it, and the configs above it that build tools look up) and fails, naming the file and what led there, when the key leaves one out.
// Nothing here is a list of folders. The release checks build afresh: no other workflow may use the cache.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const TEST_YML = '.github/workflows/test.yml';
const posix = (p) => p.split(path.sep).join('/');
// The files git tracks under root, as the key's own list has them: another test may be writing beside them
// (test/lib/ui-forms.mjs compiles into apps/dashboard/.ui-forms-<pid>/), and a checkout has none of that.
const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8', timeout: 30000, maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, `git ${args[0]}: ${r.stderr || r.error}`);
  return r.stdout;
};
const tracked = (root) => git(root, 'ls-files', '-z').split('\0').filter(Boolean).map((f) => path.join(root, f));
const isFile = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() ?? false;
const isDir = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() ?? false;

// ---- the workflow ----
const workflow = (name) => fs.readFileSync(path.join(WORKFLOWS, name), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l));
const buildJob = (lines) => {
  const at = lines.indexOf('  build-apps:');
  assert.ok(at !== -1, 'test.yml has a build-apps job');
  const end = lines.findIndex((l, i) => i > at && /^  \S/.test(l));
  return lines.slice(at, end === -1 ? undefined : end);
};
// its steps in order, each { text, field(name) } with a field's value (a | block's lines as an array)
function buildSteps(job) {
  const steps = [];
  for (const l of job.slice(job.indexOf('    steps:') + 1)) {
    if (/^      - /.test(l)) steps.push([`        ${l.slice(8)}`]);
    else if (l.trim()) steps.at(-1).push(l);
  }
  return steps.map((ls) => ({
    text: ls.join('\n'),
    field(name) {
      const i = ls.findIndex((l) => l.trimStart().startsWith(`${name}:`));
      if (i === -1) return undefined;
      const v = ls[i].trim().slice(name.length + 1).trim();
      if (v !== '|') return v;
      const indent = ls[i].search(/\S/);
      const block = ls.slice(i + 1);
      const stop = block.findIndex((l) => l.search(/\S/) <= indent);
      return block.slice(0, stop === -1 ? undefined : stop).map((l) => l.trim());
    },
  }));
}
const job = buildJob(workflow('test.yml'));
const steps = buildSteps(job);
const using = (action) => {
  const found = steps.filter((s) => s.field('uses')?.startsWith(`${action}@`));
  assert.equal(found.length, 1, `build-apps uses ${action} once`);
  return found[0];
};
const cache = () => using('actions/cache');
const build = () => {
  const found = steps.filter((s) => /npm run build/.test(s.text));
  assert.equal(found.length, 1, 'build-apps has one build step');
  return found[0];
};
// the step that hashes what the apps are built from, and the paths it hands git: files, or folders whole
const from = () => {
  const found = steps.filter((s) => s.field('id') === 'from');
  assert.equal(found.length, 1, 'build-apps has one step with id from');
  return found[0];
};
function keyPaths() {
  const lists = [...from().text.matchAll(/git ls-tree -r HEAD -- ([^|]+?) \| sha256sum/g)];
  assert.equal(lists.length, 1, `one git ls-tree, hashed whole: ${from().text}`);
  const paths = lists[0][1].split(' ');
  for (const p of paths) assert.match(p, /^[\w.][\w./-]*$/, `a plain path: ${p}`);
  return paths;
}
const within = (paths) => (file) => paths.some((p) => file === p || file.startsWith(`${p}/`));

// ---- what the builds read ----
// what browserslist and PostCSS look for in every folder from the app up
const UPWARD = /^(?:package\.json|\.?browserslist(?:rc)?|\.?postcss(?:rc|\.config)(?:\.\w+)?)$/;
const SOURCE = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/;
// comments blanked; a quote's string is kept whole, so a // in an address is no comment, but one with a quote
// in it (code a script writes out) is blanked: no path has one
const uncomment = (t) => t.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '/' ? ' ' : /['"]/.test(m.slice(1, -1)) ? '""' : m));
const json = (f) => JSON.parse(uncomment(fs.readFileSync(f, 'utf8')).replace(/,(\s*[}\]])/g, '$1'));
const up = (dir, ref) => path.resolve(dir, ref);
// a glob's folder: what comes before its first *
const base = (glob) => (glob.includes('*') ? glob.slice(0, glob.indexOf('*')).replace(/[^/]*$/, '') : glob);

/**
 * Every file of the repo at `root` the apps' builds read: a Map of its path from root to what led there.
 * An app is a folder the build command builds (apps/<app>/ with a package.json), and all of it counts but what
 * its .gitignore names; a folder's files are the ones git tracks. A file or folder outside the app counts when the app's build script, a tsconfig, an
 * import or a stylesheet names it, and is followed in turn; and so does a browserslist or PostCSS config in a
 * folder above it, the root package.json among them: a browserslist there changes both apps' output. A reference that leads to no file fails.
 */
function buildReads(root) {
  const reads = new Map();
  const files = tracked(root);
  const apps = fs.readdirSync(path.join(root, 'apps')).map((a) => path.join(root, 'apps', a)).filter((d) => isFile(path.join(d, 'package.json')));
  const made = new Set(['node_modules', ...apps.flatMap((d) => (isFile(path.join(d, '.gitignore'))
    ? fs.readFileSync(path.join(d, '.gitignore'), 'utf8').split('\n').filter(Boolean).map((l) => path.join(d, l)) : []))]);
  const isMade = (f) => { for (let d = f; d !== root && d !== path.dirname(d); d = path.dirname(d)) if (made.has(d) || made.has(`${d}/`) || path.basename(d) === 'node_modules') return true; return false; };
  const aliases = new Map();
  const todo = [];
  const add = (f, why) => {
    if (isMade(f)) return;
    // git's list, and so the key, holds where a link points and nothing of what is there
    assert.ok(!fs.lstatSync(f).isSymbolicLink(), `${posix(path.relative(root, f))} is a symlink, whose target the key can't hold (${why})`);
    if (isDir(f)) { for (const e of files) if (e.startsWith(f + path.sep)) add(e, why); return; }
    const rel = posix(path.relative(root, f));
    assert.ok(!rel.startsWith('../'), `${why} leads outside the repo: ${f}`);
    if (reads.has(rel)) return;
    reads.set(rel, why);
    todo.push(f);
  };
  // a reference: a file as it is or with a source's extension, a folder, or something the build makes
  const follow = (target, why) => {
    const hit = ['', '.ts', '.tsx', '.mjs', '.js', '.css', '.json', '/index.ts', '/index.tsx', '/index.js'].map((x) => target + x).find(isFile);
    if (hit) return add(hit, why);
    if (isMade(target) || isMade(`${target}.ts`)) return undefined;
    assert.ok(isDir(target), `${why} leads to no file: ${posix(path.relative(root, target))}`);
    return add(target, why);
  };
  for (const d of apps) {
    const name = posix(path.relative(root, d));
    add(d, `${name} is built`);
    for (let above = path.dirname(d); ; above = path.dirname(above)) {
      for (const f of fs.readdirSync(above).filter((x) => UPWARD.test(x))) add(path.join(above, f), `${name}'s build tools look for it in the folders above`);
      if (above === root) break;
    }
    const { scripts = {}, ...pkg } = json(path.join(d, 'package.json'));
    for (const [dep, v] of ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((k) => Object.entries(pkg[k] ?? {}))) {
      const local = /^(?:file|link):(.+)$/.exec(v);
      if (local) follow(up(d, local[1]), `${name}/package.json's ${dep}`);
    }
    for (const s of ['prebuild', 'build', 'postbuild']) {
      for (const [ref] of (scripts[s] ?? '').matchAll(/(?<![^\s'"=])\.{1,2}\/[^\s'";&|]+/g)) follow(up(d, ref), `${name}/package.json's ${s} script`);
    }
    for (const f of fs.readdirSync(d).filter((x) => /^tsconfig.*\.json$/.test(x))) {
      const why = `${name}/${f}`;
      const { extends: from = [], include = [], files: named = [], compilerOptions: o = {} } = json(path.join(d, f));
      for (const ref of [from].flat().filter((x) => x.startsWith('.'))) follow(up(d, ref), why);
      for (const ref of [...include, ...named, ...(o.typeRoots ?? [])]) if (fs.existsSync(up(d, base(ref)))) follow(up(d, base(ref)), why);
      for (const [alias, to] of Object.entries(o.paths ?? {})) {
        aliases.set(`${d}\0${alias}`, to.map((t) => up(up(d, o.baseUrl ?? '.'), t)));
        for (const t of to) if (!isMade(up(d, base(t)))) follow(up(d, base(t)), why);
      }
    }
  }
  while (todo.length) {
    const f = todo.pop();
    const rel = posix(path.relative(root, f));
    // public/ is copied as it is, never compiled
    if (/^apps\/[^/]+\/public\//.test(rel)) continue;
    const dir = path.dirname(f);
    if (f.endsWith('.css')) {
      const t = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
      for (const m of t.matchAll(/@import\s+(?:url\(\s*)?['"]?(\.{1,2}\/[^'")\s;]+)|url\(\s*['"]?(\.{1,2}\/[^'")\s#?]+)/g)) follow(up(dir, m[1] ?? m[2]), `${rel}'s ${m[0].slice(0, 80)}`);
    } else if (SOURCE.test(f)) {
      const t = uncomment(fs.readFileSync(f, 'utf8'));
      for (const m of t.matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*['"]([^'"\n]+)['"]/g)) {
        if (/^\.{1,2}(?:\/|$)/.test(m[1])) { follow(up(dir, m[1]), `${rel}'s import of ${m[1]}`); continue; }
        for (const [k, to] of aliases) {
          const [app, alias] = k.split('\0');
          if (!f.startsWith(app + path.sep) || !alias.endsWith('*') || !m[1].startsWith(alias.slice(0, -1))) continue;
          follow(to[0].replace('*', m[1].slice(alias.length - 1)), `${rel}'s import of ${m[1]}`);
        }
      }
      // a build script or a config outside src/ reads files by path (new URL(…), path.join(here, …)): any string
      // there that leads up to something that exists, from the file's folder or from an app's (where the build runs
      // it), but for a folder that holds the file itself (a root, not something read)
      if (/^apps\/[^/]+\/src\//.test(rel)) continue;
      for (const [, ref] of t.matchAll(/['"`](\.\.\/[^'"`$\n]*)['"`]/g)) {
        // from an app's folder the same words can lead out of the repo: then they weren't meant from there
        for (const to of new Set([up(dir, ref), ...apps.map((d) => up(d, ref)).filter((x) => x.startsWith(root + path.sep))])) {
          if (fs.existsSync(to) && !`${dir}${path.sep}`.startsWith(`${to}${path.sep}`)) follow(to, `${rel}'s '${ref}'`);
        }
      }
    }
  }
  return reads;
}
// the files the builds read that the paths leave out, each with what led there
const missed = (root, paths) => {
  const covered = within(paths);
  return [...buildReads(root)].filter(([f]) => !covered(f)).map(([f, why]) => `${f} (${why})`);
};

const MISS = "steps.apps.outputs.cache-hit != 'true'";

test('C1: build-apps asks the cache for the folders it uploads, before anything is installed or built', () => {
  const c = cache();
  assert.equal(c.field('id'), 'apps');
  assert.equal(c.field('if'), undefined, 'on every run');
  assert.deepEqual(c.field('path'), ['apps/*/out', 'apps/*/lib-dist'], 'each out/ and lib-dist/');
  assert.deepEqual(using('actions/upload-artifact').field('path'), c.field('path'), "the upload's folders");
  assert.ok(steps.indexOf(using('actions/checkout')) < steps.indexOf(from()) && steps.indexOf(from()) < steps.indexOf(c), 'after the checkout and the hash of its files');
  assert.ok(steps.indexOf(c) < steps.indexOf(using('actions/setup-node')) && steps.indexOf(c) < steps.indexOf(build()), 'before Node, the install and the build');
  assert.doesNotMatch(c.text, /restore-keys|save-always|lookup-only|fail-on-cache-miss/, 'an exact key only: no older build is restored, no failed one saved');
});

test('C2: a hit skips Node, npm ci and the build; a miss runs them; both upload apps-build', () => {
  assert.equal(using('actions/setup-node').field('if'), MISS, 'setup-node on a miss only');
  assert.equal(build().field('if'), MISS, 'the build on a miss only');
  assert.match(build().text, /npm ci --ignore-scripts && DEVTEAM_BASE_PATH= npm run build/, 'the install is in the build step');
  const upload = using('actions/upload-artifact');
  assert.equal(upload.field('if'), undefined, 'the upload runs either way');
  assert.equal(upload.field('name'), 'apps-build');
  assert.equal(upload.field('if-no-files-found'), 'error', 'an empty build fails');
  assert.ok(!job.some((l) => l.includes('continue-on-error')), 'a failed step ends the job, so a half-made build is never saved');
  assert.equal(steps.length, 6, 'checkout, hash, cache, Node, build, upload: no other step');
});

test("C3: the key holds the Node version the build runs on, and the hash of what the apps are built from, test.yml's build command included", () => {
  const key = cache().field('key');
  const node = using('actions/setup-node').field('node-version');
  assert.match(node, /^\d+$/);
  assert.equal(key, `apps-build-node${node}-\${{ steps.from.outputs.hash }}`, `the key names Node ${node} and the hash`);
  assert.equal(from().field('if'), undefined, 'hashed on every run');
  assert.ok(within(keyPaths())(TEST_YML), `the hash takes in ${TEST_YML}: ${keyPaths()}`);
});

test("C4: the key covers every file the apps' builds read, found from their imports and configs", () => {
  assert.deepEqual(missed(ROOT, keyPaths()), []);
});

test('C5: a key that leaves out a folder one app builds from is caught, and says what leads there', () => {
  // the hub is built from the dashboard's shared code and its build scripts
  const out = missed(ROOT, ['apps/hub']);
  assert.ok(out.some((l) => l.startsWith('apps/dashboard/src/shared/')) && out.some((l) => l.startsWith('apps/dashboard/scripts/')), `${out.length} files missed`);
  for (const gone of ['apps/dashboard/src/shared', 'apps/dashboard/scripts']) {
    const left = missed(ROOT, [...buildReads(ROOT).keys()].filter((f) => !f.startsWith(`${gone}/`)));
    assert.ok(left.length > 0 && left.every((l) => l.startsWith(`${gone}/`)), `a key without ${gone}: ${left.slice(0, 3)}`);
  }
});

// one app that leads outside apps/ by every route a build has, each to a file of its own
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-build-cache-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
function repoWith(files) {
  const root = fs.mkdtempSync(path.join(tmp, 'r-'));
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), typeof t === 'string' ? t : JSON.stringify(t)); }
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  return root;
}
const APP = { 'apps/a/package.json': { scripts: { build: 'next build' } }, 'apps/a/.gitignore': 'node_modules/\nout/\nsrc/gen.ts\n', 'apps/a/src/page.tsx': "import g from './gen';\nimport react from 'react';\n" };
for (const [route, files, leads] of [
  ['a browserslist in the root package.json', { 'package.json': { browserslist: ['chrome 60'] } }, ['package.json']],
  ['a .browserslistrc', { '.browserslistrc': 'chrome 60\n' }, ['.browserslistrc']],
  ['an import', { 'apps/a/src/x.ts': "import {\n  y,\n} from '../../../lib/y';\n", 'lib/y.ts': "export * from './z.mjs';\n", 'lib/z.mjs': '' }, ['lib/y.ts', 'lib/z.mjs']],
  ['an import()', { 'apps/a/src/x.ts': "const y = await import('../../../lib/y.js');\n", 'lib/y.js': '' }, ['lib/y.js']],
  ['a tsconfig path', { 'apps/a/tsconfig.json': { compilerOptions: { paths: { '@lib/*': ['../../lib/*'] } } }, 'lib/y.ts': '' }, ['lib/y.ts']],
  ["a tsconfig's extends and include", { 'apps/a/tsconfig.json': { extends: '../../base.json', include: ['../../types/**/*.ts'] }, 'base.json': {}, 'types/t.ts': '' }, ['base.json', 'types/t.ts']],
  ['a stylesheet', { 'apps/a/src/x.css': "@import '../../../css/y.css';\n", 'css/y.css': "a { background: url('./dot.png'); }", 'css/dot.png': '' }, ['css/dot.png', 'css/y.css']],
  ['a build script', { 'apps/a/package.json': { scripts: { build: 'node ../../tools/make.mjs && next build' } }, 'tools/make.mjs': "import './part.mjs';\n", 'tools/part.mjs': '' }, ['tools/make.mjs', 'tools/part.mjs']],
  ["a package.json's file: dependency", { 'apps/a/package.json': { scripts: { build: 'next build' }, dependencies: { y: 'file:../../lib' } }, 'lib/index.js': '' }, ['lib/index.js']],
  ["a build script's path", { 'apps/a/package.json': { scripts: { build: 'node ./scripts/make.mjs' } }, 'apps/a/scripts/make.mjs': "const here = '.';\nconst f = path.resolve(here, '../../../docs/y.json'), g = path.resolve(here, `../../../docs/w.json`), root = path.join(here, '../../..');\n", 'docs/w.json': {}, 'docs/y.json': {}, 'docs/z.json': {} }, ['docs/w.json', 'docs/y.json']],
  ["a build script's path from the app's folder", { 'apps/a/package.json': { scripts: { build: 'node ./scripts/make.mjs' } }, 'apps/a/scripts/make.mjs': "const f = fs.readFileSync('../../docs/y.json');\n", 'docs/y.json': {} }, ['docs/y.json']],
  ["a config's new URL", { 'apps/a/next.config.mjs': "const here = new URL('.', import.meta.url), f = new URL('../../data.json', import.meta.url);\n", 'data.json': {} }, ['data.json']],
]) {
  test(`C6: ${route} that leads outside apps/ is found, and a key of apps/ alone is caught leaving it out`, () => {
    const root = repoWith({ ...APP, ...files });
    assert.deepEqual(missed(root, ['apps']).map((l) => l.split(' (')[0]).sort(), leads);
    assert.deepEqual(missed(root, ['apps', ...leads]), []);
    assert.ok(!buildReads(root).has('apps/a/src/gen.ts'), 'what the build makes is not read');
  });
}

test('C7: an import that leads to no file fails, so a file the scan cannot find is never passed over', () => {
  const root = repoWith({ ...APP, 'apps/a/src/x.ts': "import '../../../lib/gone';\n" });
  assert.throws(() => buildReads(root), /apps\/a\/src\/x\.ts's import of \.\.\/\.\.\/\.\.\/lib\/gone leads to no file: lib\/gone/);
});

test('C7: a symlink under apps/ fails, since the key would hold where it points and not what is there', () => {
  const root = repoWith({ ...APP, 'lib/y.ts': '' });
  fs.symlinkSync('../../../lib', path.join(root, 'apps/a/src/lib'));
  git(root, 'add', '-A');
  assert.throws(() => buildReads(root), /apps\/a\/src\/lib is a symlink/);
});

test('C7: a folder another test makes under apps/ while this one reads is no file of the apps', () => {
  const root = repoWith(APP);
  fs.mkdirSync(path.join(root, 'apps/a/.ui-forms-1'));
  fs.writeFileSync(path.join(root, 'apps/a/.ui-forms-1/x.js'), "import './gone.css';\n");
  assert.deepEqual(missed(root, ['apps']), []);
  assert.ok(![...buildReads(root).keys()].some((f) => f.includes('.ui-forms-1')));
});

test("C7: a build script's path is not followed out of the repo from the app's folder, only from its own", () => {
  const outer = repoWith({ 'package.json': {}, 'r/package.json': {}, ...Object.fromEntries(Object.entries(APP).map(([f, t]) => [`r/${f}`, t])),
    'r/apps/a/package.json': { scripts: { build: 'node ./scripts/make.mjs' } }, 'r/apps/a/scripts/make.mjs': "const f = new URL('../../../package.json', import.meta.url);\n" });
  assert.deepEqual(missed(path.join(outer, 'r'), ['apps']).map((l) => l.split(' (')[0]), ['package.json']);
});

// the hash step's own script, run in a small repo, once per change to it
test('C8: the hash changes with a file built from, its contents or its name, and with nothing else', () => {
  const root = repoWith({ ...APP, [TEST_YML]: 'on: push\n', 'package.json': {}, 'docs/x.md': 'x\n', 'apps/a/src/app/browser/page.tsx': 'export default 1;\n' });
  const env = { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' };
  const run = (cmd, args, more = {}) => {
    const r = spawnSync(cmd, args, { cwd: root, env: { ...env, ...more }, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, `${cmd} ${args[0]}: ${r.stderr}`);
  };
  const script = from().field('run').join('\n');
  let n = 0;
  const hash = () => {
    run('git', ['add', '-A']);
    run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x']);
    const out = path.join(tmp, `output-${++n}`);
    run('bash', ['-c', script], { GITHUB_OUTPUT: out });
    const [, h] = /^hash=([0-9a-f]{64})\n$/.exec(fs.readFileSync(out, 'utf8')) ?? assert.fail('the step writes hash=<sha256>');
    return h;
  };
  const at = (f) => path.join(root, f);
  run('git', ['init', '-q']);
  const first = hash();
  fs.writeFileSync(at('docs/x.md'), 'y\n');
  assert.equal(hash(), first, 'a file no build reads leaves it');
  const seen = [first];
  for (const [what, change] of [
    ['a route renamed, its contents the same', () => fs.renameSync(at('apps/a/src/app/browser'), at('apps/a/src/app/browse'))],
    ["an app file's contents", () => fs.appendFileSync(at('apps/a/src/page.tsx'), '// more\n')],
    ['the workflow', () => fs.appendFileSync(at(TEST_YML), 'jobs:\n')],
    ['the root package.json', () => fs.writeFileSync(at('package.json'), '{ "browserslist": ["chrome 60"] }')],
    ['a file added', () => fs.writeFileSync(at('apps/a/new.txt'), '')],
  ]) {
    change();
    const h = hash();
    assert.ok(!seen.includes(h), `${what} changes the hash`);
    seen.push(h);
  }
});

test("C9: test.yml's token only reads, and no other workflow uses a cached build", () => {
  const lines = workflow('test.yml');
  const at = lines.indexOf('permissions:');
  assert.deepEqual(lines.slice(at, at + 3).map((l) => l.trimEnd()), ['permissions:', '  contents: read', 'concurrency:'], 'contents: read and nothing else');
  assert.equal(lines.filter((l) => /^\s*permissions:/.test(l)).length, 1, 'no job asks for more');
  for (const f of fs.readdirSync(WORKFLOWS).filter((x) => x !== 'test.yml')) assert.ok(!workflow(f).some((l) => /uses:\s*['"]?actions\/cache/.test(l)), `${f} uses no cache`);
  const release = workflow('test-stress.yml').join('\n');
  assert.match(release, /npm ci --ignore-scripts && DEVTEAM_BASE_PATH= npm run build/, "the release check's build-apps builds");
});

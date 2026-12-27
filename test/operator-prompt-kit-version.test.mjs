// The operator's prompt and its commands are one kit's (kit-1810). A laptop's hub runs from an install of its
// own (~/.devteam/hub), which can be newer than the kit of the project it runs in; DEVTEAM_KIT is then the
// project's, so the prompt has to be too. The hub's install here is this kit with one more command in its
// operator.md. Real tmux on this file's own server, with a stand-in claude.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { hasTmux, kit, until, write } from './lib/kit.mjs';
import { cliRead } from './lib/cli-source.mjs';
import { bin, machine, nowhere, tmuxSh } from './lib/operator-threads-fixture.mjs';

const NEWER = '- `node "$DEVTEAM_KIT" newer-only`: a command only the hub\'s newer kit has.';
const HEAD = '## On a laptop\n';
const read = (f) => cliRead(fs.readFileSync, fs, f, 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const docAt = (script) => path.join(path.dirname(script), '..', 'process', 'operator.md');

// the hub's install, as the install step lays it out: in no repo, a newer version than the project's kit
function hubInstall(home) {
  const pkg = path.join(home, '.devteam', 'hub', '9.0.0-0123456789ab', 'node_modules', '@sanctuarycomputer', 'devteam');
  fs.cpSync(kit, path.join(pkg, 'docs', 'devteam'), { recursive: true, filter: (p) => !/[\\/](project|run|\.kit)([\\/]|$)/.test(p.slice(kit.length)) });
  const cli = path.join(pkg, 'docs', 'devteam', 'scripts', 'cli.mjs');
  const text = read(docAt(cli));
  assert.equal(text.split(HEAD).length, 2, 'operator.md has one laptop section');
  write(docAt(cli), text.replace(HEAD, `${HEAD}${NEWER}\n`));
  return cli;
}
// the operator as `cli` starts it from `cwd`: its DEVTEAM_KIT, and all it was told
async function started(M, cli, cwd, extra = {}) {
  const record = path.join(M.dir, '.claude-calls');
  const r = spawnSync(process.execPath, [cli, 'operator-thread', 'start'], { cwd, env: { ...M.env, ...extra }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^started fresh/);
  const line = () => (fs.existsSync(record) ? /^operator\|([^|]*)\|(.*)\n$/.exec(read(record)) : null);
  await until(line, "the operator's agent");
  const [, script, told] = line();
  return { script, told: flat(told) };
}
// the kit commands a prompt names, and those a kit's own help lists
const named = (told) => [...new Set([...told.matchAll(/node "\$DEVTEAM_KIT" ([a-z][a-z-]*)/g)].map((m) => m[1]))].sort();
const missing = (told, script, env) => {
  const h = spawnSync(process.execPath, [script, 'help'], { cwd: nowhere, env, encoding: 'utf8' });
  assert.equal(h.status, 0, h.stderr);
  return named(told).filter((c) => !new RegExp(`^\\s+${c}\\b`, 'm').test(h.stdout));
};
const rootOf = (script) => path.resolve(path.dirname(script), '..', '..', '..');
const end = (M) => tmuxSh(['kill-session', '-t', `=${M.session}`]);

test("a newer hub starts the operator in a project on an older kit: the prompt is that kit's operator.md, and names only commands it has", { skip: !hasTmux }, async () => {
  const M = machine({ project: true });
  try {
    const { script, told } = await started(M, hubInstall(M.home), rootOf(M.kit));
    assert.equal(fs.realpathSync(script), fs.realpathSync(M.kit), "DEVTEAM_KIT is the project's");
    assert.ok(named(told).includes('machine') && named(told).includes('recover'), 'the prompt names the laptop commands');
    assert.deepEqual(missing(told, script, M.env), [], "every command the prompt names is in that kit's help");
    assert.ok(told.includes(flat(read(docAt(script)))), "the prompt is the operator.md beside DEVTEAM_KIT, whole");
  } finally { end(M); }
});

test("another agent than Claude Code gets the same operator.md at the head of its first prompt", { skip: !hasTmux }, async () => {
  const M = machine({ project: true });
  const other = path.join(bin, 'codexish');
  fs.copyFileSync(path.join(bin, 'claude'), other);
  fs.chmodSync(other, 0o755);
  try {
    const { script, told } = await started(M, hubInstall(M.home), rootOf(M.kit), { DEVTEAM_OPERATOR_COMMAND: 'codexish' });
    assert.ok(told.startsWith(flat(read(docAt(script)))), "it opens with the operator.md beside DEVTEAM_KIT");
    assert.ok(!told.includes("newer-only"), "nothing of the hub's newer operator.md");
  } finally { end(M); }
});

test("where there is no project, the hub's own kit gives both the commands and the prompt", { skip: !hasTmux }, async () => {
  const M = machine();
  const cli = hubInstall(M.home);
  try {
    const { script, told } = await started(M, cli, nowhere, { DEVTEAM_OPERATOR_COMMAND: 'claude' });
    assert.equal(script, path.join(path.dirname(cli), 'devteam.mjs'), "DEVTEAM_KIT is the hub's");
    assert.ok(told.includes(NEWER) && told.includes(flat(read(docAt(script)))), "the prompt is the hub's operator.md");
  } finally { end(M); }
});

test("a project whose kit has no operator.md: the hub's own, never an empty prompt", { skip: !hasTmux }, async () => {
  const M = machine({ project: true });
  const doc = docAt(M.kit);
  const kept = read(doc);
  fs.rmSync(doc);
  try {
    const { script, told } = await started(M, hubInstall(M.home), rootOf(M.kit));
    assert.equal(fs.realpathSync(script), fs.realpathSync(M.kit), "DEVTEAM_KIT is still the project's");
    assert.ok(told.includes("# You are this machine's operator"), 'it is told who it is');
  } finally { end(M); write(doc, kept); }
});

test("operator.md says whose its commands and its own text are, as the code has it", () => {
  const laptop = read(path.join(kit, 'process', 'operator.md')).split(HEAD)[1].split('\n## ')[0];
  const line = laptop.split('\n').find((l) => l.startsWith('Your commands'));
  assert.match(line, /run by `\$DEVTEAM_KIT`: in a project, the kit that project pins, which can be older than the hub's; where there is no project, the hub's own\./);
  assert.match(line, /This prompt is the `operator\.md` in the same `docs\/devteam` folder as that script \(the hub's, if that folder has none\), read when you started\./);
  assert.match(line, /That folder can be behind the project's pin, and the project can sync while you run, so when a command is refused as unknown, go by that kit's own `help`/);
  assert.doesNotMatch(laptop, /the kit that started you/);
});

// a file that is there but gives no text: unreadable (root reads anything, so not as root), a folder, empty
const useless = {
  unreadable: (doc) => fs.chmodSync(doc, 0o000),
  'a folder': (doc) => { fs.rmSync(doc); fs.mkdirSync(doc); },
  empty: (doc) => fs.writeFileSync(doc, '\n'),
};
for (const [what, spoil] of Object.entries(useless)) {
  test(`a project whose operator.md is ${what}: the hub's own, for either kind of agent`, { skip: !hasTmux ? 'needs tmux' : what === 'unreadable' && process.getuid?.() === 0 ? 'root reads any file' : false }, async () => {
    const other = path.join(bin, 'codexish');
    fs.copyFileSync(path.join(bin, 'claude'), other);
    fs.chmodSync(other, 0o755);
    for (const agent of ['claude', 'codexish']) {
      const M = machine({ project: true });
      const doc = docAt(M.kit);
      const kept = read(doc);
      spoil(doc);
      try {
        const { script, told } = await started(M, hubInstall(M.home), rootOf(M.kit), { DEVTEAM_OPERATOR_COMMAND: agent });
        assert.equal(fs.realpathSync(script), fs.realpathSync(M.kit), "DEVTEAM_KIT is still the project's");
        assert.ok(told.includes("# You are this machine's operator") && told.includes(NEWER), `${agent} is told who it is, from the hub's operator.md`);
      } finally { end(M); fs.rmSync(doc, { recursive: true, force: true }); write(doc, kept); }
    }
  });
}

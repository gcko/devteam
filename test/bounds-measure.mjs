// The measure of session-bounds@1 (test/contracts/session-bounds.md): how many of the four kinds of runaway are
// bounded or stopped. Prints one whole number, 0 to 4, and exits 0. It takes under a minute.
//   node test/bounds-measure.mjs                    the number
//   node test/bounds-measure.mjs --why              and on stderr, a line a case: bounded, or what it lacks
//   node test/bounds-measure.mjs --cases <folder>   other case files (its own test)
//   node test/bounds-measure.mjs --limit <seconds>  each case's time, 45 at most
// A case is test/fixtures/session-bounds/case-<name>.mjs. It counts when it exits 0 and its last line is "bounded";
// a missing, failing, silent or slow one is 0. The four run at once, each with a HOME and a temp folder of its own and no
// DEVTEAM_ variable, in a process group that is killed when it ends.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CASES = ['processes', 'memory', 'temp', 'failing'];
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const dir = path.resolve(option('--cases') ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'session-bounds'));
const limit = Math.min(45, Number(option('--limit') ?? 45) || 45);
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-'));
const groups = new Set();
const kill = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch {} };
// what a case made so that it can't be removed is said, and costs no number
const clean = () => { for (const g of groups) kill(g); try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { process.stderr.write(`left behind: ${base} (${e.code})\n`); } };

function run(name) {
  const file = path.join(dir, `case-${name}.mjs`);
  if (!fs.existsSync(file)) return Promise.resolve('there is no such case yet');
  const home = path.join(base, name), tmp = path.join(home, 't');
  fs.mkdirSync(tmp, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DEVTEAM_|NODE_TEST_CONTEXT$|TMUX)/.test(k)));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { env: { ...env, HOME: home, TMPDIR: tmp }, detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
    let last = '', late = false;
    if (child.pid) groups.add(child.pid);
    const timer = setTimeout(() => { late = true; kill(child.pid); }, limit * 1000);
    child.stdout.on('data', (b) => { last = (last + b).slice(-1000); });
    child.on('error', (e) => { clearTimeout(timer); resolve(e.message); });
    // exit, not close: something it left running can hold its output open
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      // now, while the group is still its own, and never again: its number may be another's later
      if (child.pid) { kill(child.pid); groups.delete(child.pid); }
      setImmediate(() => { child.stdout.destroy(); resolve(late ? `not done in ${limit} s` : code !== 0 ? `exit ${code ?? signal}` : last.trimEnd().split('\n').at(-1) === 'bounded' ? 'bounded' : 'it did not say it was bounded'); });
    });
  });
}

for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { clean(); process.exit(1); });
const said = await Promise.all(CASES.map(run));
clean();
if (args.includes('--why')) CASES.forEach((c, i) => process.stderr.write(`${c}: ${said[i]}\n`));
process.stdout.write(`${said.filter((s) => s === 'bounded').length}\n`);

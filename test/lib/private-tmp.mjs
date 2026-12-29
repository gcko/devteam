// A test file run on its own (node --test <file>, as a worker often does) gets what test/run.mjs
// gives each file it runs: a scratch TMPDIR of its own, and DEVTEAM_TEST_SHARED_TMP naming the shared
// temp dir for the port locks and kit.mjs's tmux shim (which must outlive the file). Without it, each
// file's dt-tmux-, dt-cli-, fixture and browser folders were left in the machine's temp folder
// whenever it ended unclean: thousands a day on a busy machine. The scratch folder is a dtr- folder in
// the shared temp dir or, where that path is too long for tmux's socket paths, in its nearest short
// ancestor, then /tmp (scratchParent). lib/kit.mjs imports this first and removes the folder as the
// process exits, after its tmux server; a file killed outright leaves it, and a later file run on
// its own there removes it, once it is an hour old (sweep). Under the runner
// (DEVTEAM_TEST_SHARED_TMP set) it does nothing.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// <dir>/dtr-XXXXXX/dt-tmux-XXXXXX/tmux-<uid>/default must stay under the ~104-byte socket limit
const SHORT = 48;
const writable = (dir) => { try { fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK); return fs.statSync(dir).isDirectory(); } catch { return false; } };

// Where the scratch folder goes. The climb stops at a git checkout and at the home folder: neither,
// nor anything above it, is a place for scratch. macOS keeps /tmp, as its long temp dir always had.
export function scratchParent(shared, { platform = process.platform, home = os.homedir(), ok = writable } = {}) {
  if (shared.length <= SHORT) return shared;
  if (platform !== 'darwin') {
    for (let d = shared; d !== path.dirname(d); d = path.dirname(d)) {
      if (`${path.resolve(home)}/`.startsWith(`${d}/`) || fs.existsSync(path.join(d, '.git'))) break;
      if (d.length <= SHORT && ok(d)) return d;
    }
  }
  return ok('/tmp') ? '/tmp' : shared;
}

// Who made a scratch folder: its pid and, on Linux, when that process started, since pids are reused.
export const OWNER = '.dtr-owner';
const HOUR = 3600e3;
const DAY = 24 * HOUR;
// [state, start time] from /proc/<pid>/stat, past the command's name, which may hold spaces
const statOf = (pid) => { try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return [f[0], f[19]]; } catch { return null; } };
export const ownerLine = (pid) => `${pid} ${statOf(pid)?.[1] ?? ''}`.trim();
function ownerLives(line) {
  const [pid, start] = line.split(' ');
  try { process.kill(Number(pid), 0); } catch (e) { return e.code !== 'ESRCH'; }
  const now = statOf(pid);
  // a killed process nobody has reaped yet is gone; so is one whose pid another process has now
  return !now || (now[0] !== 'Z' && (!start || start === now[1]));
}
// The folders in dir that a process of this user was started with as its TMPDIR, or works in; null
// where that can't be read (macOS).
function named(dir) {
  const found = new Set();
  // dir by its real path too, which is how /proc gives a working folder
  const roots = [dir];
  try { roots.push(fs.realpathSync(dir)); } catch {}
  const add = (p) => { for (const r of roots) if (p?.startsWith(`${r}/`)) found.add(p.slice(r.length + 1).split('/')[0]); };
  let pids;
  try { pids = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n)); } catch { return null; }
  if (!pids.length) return null;
  for (const pid of pids) {
    try { add(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find((l) => l.startsWith('TMPDIR='))?.slice(7)); } catch {}
    try { add(fs.readlinkSync(`/proc/${pid}/cwd`)); } catch {}
  }
  return found;
}

// Ends the tmux servers a killed run left, each by its own socket where kit.mjs makes one
// (<folder>/dt-tmux-XXXXXX/tmux-<uid>/<name>): with its folder gone nothing could reach it again, machine
// prune included. A link, soft or hard, is never followed: it could lead to a live server's socket, and
// ending the wrong server takes down every session on it. So each level is a real one of this user's, and
// the socket's real path is in the folder. False unless tmux ended each or says it isn't running, and the
// folder is left.
const mine = (p, is) => { const st = fs.lstatSync(p); return is(st) && st.uid === process.getuid(); };
const isDir = (p) => mine(p, (st) => st.isDirectory());
const isSocket = (p) => mine(p, (st) => st.isSocket() && st.nlink === 1);
function endTmux(d) {
  const real = fs.realpathSync(d);
  const uid = `tmux-${process.getuid()}`;
  for (const t of fs.readdirSync(d).filter((n) => n.startsWith('dt-tmux-'))) {
    const root = path.join(d, t), socks = path.join(root, uid);
    if (!isDir(root) || !fs.existsSync(socks) || !isDir(socks)) continue;
    for (const s of fs.readdirSync(socks)) {
      const sock = path.join(socks, s);
      if (!isSocket(sock) || fs.realpathSync(sock) !== path.join(real, t, uid, s)) continue;
      // TMUX_TMPDIR, for a shim first on PATH: it runs tmux only with one of these named
      const env = { ...process.env, TMUX_TMPDIR: root };
      delete env.TMUX;
      const r = spawnSync('tmux', ['-S', sock, 'kill-server'], { env, encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: 2000 });
      if (r.status !== 0 && !/no server running/.test(r.stderr ?? '')) return false;
    }
  }
  return true;
}

// Removes the scratch folders killed runs left in dir: this user's dtr- folders untouched for an hour
// whose owner is gone. One with no owner written (the runner's, an older kit's) goes after a day, and
// only where no process names it. It stops after budget ms, so a big backlog never holds a test up:
// the next run carries on. It never throws.
export function sweep(dir, { budget = 2000 } = {}) {
  const until = Date.now() + budget;
  let names = [], inUse;
  try { names = fs.readdirSync(dir).filter((n) => /^dtr-[A-Za-z0-9]{6}$/.test(n)); } catch {}
  for (const n of names) {
    if (Date.now() >= until) return;
    const d = path.join(dir, n);
    try {
      const st = fs.lstatSync(d);
      const age = Date.now() - st.mtimeMs;
      if (!st.isDirectory() || st.uid !== process.getuid?.() || age < HOUR) continue;
      let owner = '';
      try { owner = fs.readFileSync(path.join(d, OWNER), 'utf8').trim(); } catch (e) { if (e.code !== 'ENOENT') continue; }
      if (/^\d+( \d+)?$/.test(owner)) { if (ownerLives(owner)) continue; } else {
        if (age < DAY) continue;
        if (inUse === undefined) inUse = named(dir);
        if (!inUse || inUse.has(n)) continue;
      }
      if (endTmux(d)) fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
}

export let privateTmp = null;
if (!process.env.DEVTEAM_TEST_SHARED_TMP) {
  const shared = os.tmpdir();
  const parent = scratchParent(shared);
  sweep(parent);
  privateTmp = fs.mkdtempSync(path.join(parent, 'dtr-'));
  try { fs.writeFileSync(path.join(privateTmp, OWNER), ownerLine(process.pid)); } catch {}
  process.env.DEVTEAM_TEST_SHARED_TMP = shared;
  process.env.TMPDIR = privateTmp;
}

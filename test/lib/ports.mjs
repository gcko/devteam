// Each test process owns a block of 100 ports between 20000 and 32699 (below 32768, where Linux
// starts handing out ephemeral ports; macOS starts at 49152). A block is claimed with a lock file in
// the shared temp dir (DEVTEAM_TEST_SHARED_TMP, else the temp dir; less a session's own part of it,
// sharedRoot below), so the suite's files running
// side by side, and another checkout's suite, never share one. The lock goes when the process
// exits; one left by a process that died is cleared once it is an hour old.
//
// Inside a block, a test names a hub port and an instance base. Only a dashboard that picks its own
// port, or a hub asked for its list (/instances.json), scans base..base+24, so such a base must be
// +75 or lower to stay in the block. A test that pins its dashboard with --port, and never asks the
// hub's list, scans nothing: only its hub port is bound, and that must be in the block.
// Each file claims its own block, and tests in one file run one at a time, so their offsets may
// overlap, but a port one test binds is one no test before it in that file can still be holding.
// A test file's own offsets live in that file, in a "// Ports:" line at its top or where it sets them: before a
// shared module takes a new one, grep PORTS in the files that load it. Listed here are the offsets of the modules
// that test files share, and of the test files that import this one themselves. "+2/3" is a hub at +2 and an
// instance base at +3, scanned to +27 where the rule above says so.
// - +0/1, +2/3 lib/kit.mjs: every file's default hub and base; peekFixture's
// - +0/1 lib/dashboard-goals-reorder-fixture.mjs
// - +0, +1, +2 lib/permalinks-e2e-fixture.mjs: the hub and two dashboards
// - +0, +1..25 lib/kit-1206-artifact-close-ask.mjs: the hub, and a dashboard on the first free one
// - +0, +6 lib/kit-1207-people-page.mjs: the hub and a stand-in instance
// - +0 lib/presence-relay-fixture.mjs: the hub
// - +0, +40 lib/org-access-fixture.mjs: the hub, and a preview's record (never bound)
// - +0/1, +30/31 lib/kit-1205-presence-changed.mjs
// - +2/3 lib/dashboard-inbox-panel-fixture.mjs, lib/dashboard-pages-fixture.mjs, lib/dashboard-peek-fixture.mjs,
//   lib/kit-1208-question-thread.mjs, lib/kit-1208-thread-asks.mjs
// - +3 lib/copy-link-fixture.mjs: a base alone
// - +40, +41 lib/kit-1211-gateway-paste.mjs: the gateway and its terminal
// - +41/42 lib/kit-1204-package-sync-e2e.mjs, lib/kit-1204-watch-install.mjs
// - +48/49 lib/dashboard-overview-goals-fixture.mjs
// - +50..75 lib/kit-1211-gateway.mjs: the gateway tests' hub (+50) and instance block (+51..75)
// - +76..99 gateway.test.mjs's dev server on ::1 alone (devServerV6), beside that block
// - +52/53 lib/kit-2299-progress-changelog.mjs
// - +60 and up lib/canvas-saving-fixture.mjs: a hub for each project a file makes
// - +62..79 fixtures/artifact-viewer/harness.mjs: the preview relays
// - +66/67 lib/dashboard-library-fixture.mjs
// - +0, +70 lib/accounts-fixture.mjs: two hubs' claim files (accounts.rotation.test.mjs binds +70/71..95)
// - +74/75 fixtures/recurring-e2e/story.mjs
// - +81 and up lib/operator-threads-fixture.mjs: a hub for each machine a file makes
// - +86..95 lib/browser-view-fixture.mjs: the preview relays
// The test files that import this one themselves:
// - +5, +6 box-health-command.test.mjs: a hub, and a port nothing listens on
// - +7 box-health-max-workers.test.mjs: a hub
// - +10, +20, +50, +51 browser-guard.test.mjs: the box's own ports, named to be refused
// - +30/31, +32, +33, +60 split-apps-serve.test.mjs: the hub and base, the dashboard, two browser views
// Kept here by glob, true for any split of those files:
// - +10/11 next-step*.test.mjs: its dashboard (pinned)
// lib/attachments-fixture.mjs takes none: its ports are below 20000, outside every block.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cliRead } from './cli-source.mjs';

// test/run.mjs runs each file with a TMPDIR of its own and names the real temp dir in
// DEVTEAM_TEST_SHARED_TMP: the locks must be where every file sees them.
// A session's own temp folder is <temp>/dt/<8 hex> (session-bounds@1 §8): the locks go in <temp>, which
// every session on the machine has in common. The same line is in cli-runner.mjs and run.mjs
// (shared-temp.test.mjs holds the three alike).
const sharedRoot = (dir) => dir.replace(/(\/dt\/[0-9a-f]{8})+\/*$/, '') || '/';
export const LOCK_DIR = path.join(sharedRoot(process.env.DEVTEAM_TEST_SHARED_TMP || os.tmpdir()), 'devteam-kit-ports');
const dir = LOCK_DIR;
const BLOCKS = 127;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function claim() {
  fs.mkdirSync(dir, { recursive: true });
  for (let k = 0; k < BLOCKS; k++) {
    const block = (process.pid + k) % BLOCKS;
    const f = path.join(dir, `${block}.lock`);
    try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return { block, f }; } catch {}
    try {
      const owner = Number(cliRead(fs.readFileSync, fs, f, 'utf8'));
      if (!alive(owner) && Date.now() - fs.statSync(f).mtimeMs > 3600000) fs.rmSync(f);
    } catch {}
  }
  throw new Error(`no free block of ports: ${dir} holds a lock for every one`);
}
const { block, f } = claim();
process.on('exit', () => { try { if (cliRead(fs.readFileSync, fs, f, 'utf8') === String(process.pid)) fs.rmSync(f); } catch {} });
export const PORTS = 20000 + block * 100;

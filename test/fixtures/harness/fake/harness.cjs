// The fake harness's entry (harness@1, test/contracts/harness.md §7): what DEVTEAM_TEST_HARNESS names.
// Its program is bin/fake-harness beside this file; a test puts that folder first on the PATH.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = () => process.env.FAKE_HARNESS_HOME || path.join(os.homedir(), '.fake-harness');
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
// what a test wrote in <home>/<name>: yes, no or unknown; no when it wrote nothing
const said = (name) => { try { const w = fs.readFileSync(path.join(home(), name), 'utf8').trim(); return w === 'yes' || w === 'no' ? w : 'unknown'; } catch { return 'no'; } };
// §3's refusals
const text = (p) => { if (typeof p !== 'string' || !p.trim() || p.startsWith('-') || p.includes('\0')) throw new TypeError('not a pointer'); return p; };
const known = (id) => { if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) throw new TypeError('not a session id'); return id; };

module.exports = {
  name: 'fake',
  entry: {
    bin: 'fake-harness',
    version: { args: ['--version'], read: (text) => /^fake-harness (\S+)$/m.exec(String(text))?.[1] ?? null },
    start: (pointer) => ['--yes', text(pointer)],
    resume: (id, pointer) => ['--resume', known(id), '--yes', text(pointer)],
    sessionId: (worktree, since) => {
      if (typeof worktree !== 'string' || !worktree.trim()) return null;
      const from = typeof since === 'number' ? since : Date.parse(since);
      let names = [];
      try { names = fs.readdirSync(path.join(home(), 'sessions')); } catch {}
      // one whose first line isn't whole yet might be the first
      const begun = names.map((n) => { try { return JSON.parse(fs.readFileSync(path.join(home(), 'sessions', n), 'utf8').split('\n')[0]); } catch { return null; } });
      if (begun.includes(null)) return null;
      return begun.filter((s) => !s.script && Date.parse(s.at) >= from && real(s.cwd) === real(worktree))
        .sort((a, b) => a.at.localeCompare(b.at))[0]?.id ?? null;
    },
    env: { FAKE_HARNESS_UPDATES: 'off' },
    process: { name: 'fake-harness', helpers: [] },
    usage: null,
    accounts: null,
    signedIn: () => said('signed-in'),
    skills: () => said('skills'),
  },
};

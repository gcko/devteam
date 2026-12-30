// kit-2285's shared parts for test/session-delivery-stuck*.test.mjs: a thread session (harness.mjs) whose
// screen is drawn with a given input box, and the kit's record of the last line it typed there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { sessionHarness, until } from './harness.mjs';
import { cliRead } from '../../lib/cli-source.mjs';

const RULE = '─'.repeat(100);
// a session's screen, 100 columns, its input box holding text wrapped as Claude Code wraps a draft
export const box = (text = '', above = ['● Done.']) => {
  const lines = [];
  for (let s = text; s; s = s.slice(96)) lines.push(`${lines.length ? '  ' : '❯ '}${s.slice(0, 96)}`);
  return [...above, '', RULE, ...(lines.length ? lines : ['❯']), RULE, '  ⏵⏵ bypass permissions on (shift+tab to cycle)'];
};
// a screen with no bare "> " under it, which the stand-in agent draws below any other: the sequence left open takes it
export const bare = (screen) => [...screen.slice(0, -1), `${screen.at(-1)}\x1b]`];
const rows = (lines) => lines.map((l) => l.replace(/\x1b\]$/, '').trim()).filter((l) => l && l !== '>').join('\n');
export const stuckSession = (t, name) => {
  const H = sessionHarness(t, name);
  H.setSettings((j) => { j.session_idle_minutes = 600; });
  H.show(box());
  const T = H.ok(['thread', 'new', '--title', 'Stuck', '--', 'first words']).split('\n')[0];
  H.up(T);
  const key = () => H.tmux(['display-message', '-p', '-t', H.windowOf(T), '#S:#W']).stdout.trim();
  const sentFile = path.join(H.F.old, 'docs/devteam/run/sent', `${encodeURIComponent(key())}.json`);
  const sent = () => JSON.parse(cliRead(fs.readFileSync, fs, sentFile, 'utf8'));
  assert.ok(until(() => /first words/.test(H.keys()), 60000), 'its first turn typed');
  // the owner's turn with files of theirs (dropped as on a box, whose folder the environment names)
  const uploads = path.join(H.F.base, 'uploads');
  const sayWith = (words, ...names) => {
    const files = names.map((name) => {
      const file = path.join(uploads, `2026-12-29-${'a'.repeat(24)}`, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'a file');
      return { name, path: fs.realpathSync(file), bytes: 6 };
    });
    H.ok(['thread', 'say', T, '--files', JSON.stringify(files), '--', words], { DEVTEAM_GATEWAY: '1', DEVTEAM_UPLOADS_DIR: uploads });
    return files.map((f) => f.path).join(' ');
  };
  // a tmux whose one command fails, as a server too busy to answer does
  const noTmux = (command) => {
    const dir = path.join(H.F.base, `no-${command}`);
    const was = H.F.env({}).PATH ?? process.env.PATH;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'tmux'), `#!/bin/sh\nif [ "$1" = ${command} ]; then echo 'lost server' >&2; exit 1; fi\nPATH='${was}' exec tmux "$@"\n`, { mode: 0o755 });
    return { ...H.sup, PATH: `${dir}:${was}` };
  };
  // session restart on its own, while the test goes on
  const restarting = () => new Promise((resolve) => execFile(process.execPath, [path.join(H.F.old, 'docs/devteam/scripts/devteam.mjs'), 'session', 'restart', '--thread', T], { cwd: H.F.old, env: H.F.env({ ...H.sup, DEVTEAM_CGROUP: '/nonexistent-devteam-test-path', DEVTEAM_MEMINFO: '/nonexistent-devteam-test-path' }), encoding: 'utf8', timeout: 120000 }, (e, out, err) => resolve({ status: e ? e.code ?? 1 : 0, out, err })));
  const heldDir = path.join(H.F.old, 'docs/devteam/run/held', encodeURIComponent(key()));
  // a message whose name says it was held 11 minutes ago, put there now
  const holdOld = (words) => {
    fs.mkdirSync(heldDir, { recursive: true });
    const at = Date.now() - 11 * 60000;
    const file = path.join(heldDir, `${String(at).padStart(15, '0')}-00000001-00001.json`);
    fs.writeFileSync(file, JSON.stringify({ line: `[devteam info m-20261229-000000000-supervisor from supervisor] ${words}`, target: 'gone', at: new Date().toISOString() }));
    return file;
  };
  return {
    ...H, holdOld, sayWith, noTmux, restarting, heldDir, T, key: key(), sentFile, name: `session-${T}`, sent,
    // the kit's last line, or its last press, a while ago
    age: (s = 40) => fs.writeFileSync(sentFile, JSON.stringify({ ...sent(), at: new Date(Date.now() - s * 1000).toISOString() })),
    // drawn, and quiet past the 10 s silence rule, so the session is not at work
    drawn: (screen, quiet = false) => {
      const since = Math.floor(Date.now() / 1000) * 1000;
      // tmux asked first, the clock read after: never earlier than the pane's last output
      const drawnAt = () => { const quietFor = H.quietMs(T); return Date.now() - quietFor; };
      H.show(screen);
      // the whole of it, and drawn since: a screen like the last one is drawn again too, and that is output
      assert.ok(until(() => rows(H.screenOf(T).split('\n')) === rows(screen) && drawnAt() >= since && (!quiet || H.quietMs(T) > 12000), 60000), `drawn: ${H.screenOf(T)}`);
    },
    enters: () => H.keys().split('\n').length - 1,
    tick: () => H.ok(['accounts-tick'], H.sup),
    unsent: () => JSON.parse(H.ok(['metrics', '--json'], H.sup)).findings.filter((f) => f.kind === 'delivery-unsent'),
    status: () => H.ok(['status'], H.sup).split('\n').find((l) => l.includes(`session-${T}`)) ?? '',
  };
};
